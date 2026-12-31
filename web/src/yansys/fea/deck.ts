// A load case as CalculiX's input deck: the mesh, the material, and the supports and loads worked out at each node.
// Everything is in mm, N, MPa, and tonnes (so densities are t/mm³ and frequencies come out in Hz).
//
// The loads go in as forces at nodes, worked out here the way the elements would (each node's share of a load over its
// triangle or its element), so what the supports push back with is what CalculiX finds at each node less what was put
// there. The supports go in as rules on nodes' movements: a node on several supports has all their rules, made
// independent of each other first (reduce), as CalculiX takes a movement in one rule only.

import { elementCount, facingOf, nodeCount, nodesOf, samplesOf, trianglesOf, volumeOf, type Mesh } from "./mesh";
import { add, corner, cross, dot, norm, scale, sub, unit, type Face, type Vec } from "./shape";

/** A support or a load with its fields worked out, in mm, N, and MPa. */
export type SolvedSupport = { name: string; faces: number[] } & (
    | { type: "fixed" }
    | { type: "frictionless" }
    | { type: "cylindrical"; axis: Vec; center: Vec; radial: boolean; axial: boolean; tangential: boolean }
    | { type: "displacement"; by: [number | null, number | null, number | null] }
);
export type SolvedLoad = { name: string; faces: number[] } & (
    | { type: "force"; force: Vec }
    | { type: "push"; force: number } // straight into its faces, in all
    | { type: "pressure"; pressure: number }
    | { type: "moment"; moment: Vec } // N·mm
    | { type: "bearing"; force: Vec }
    | { type: "acceleration"; acceleration: Vec } // mm/s²
    | { type: "temperature"; change: number } // K, from where it's free of stress
);

export interface SolvedMaterial {
    modulus: number; // MPa
    poisson: number;
    density: number; // t/mm³
    expansion: number | null; // 1/K
}

export interface Problem {
    type: "static" | "modal" | "buckling";
    material: SolvedMaterial;
    supports: SolvedSupport[];
    loads: SolvedLoad[];
    modes: number;
}

export class CannotSolve extends Error {}

export interface Deck {
    text: string;
    applied: Float64Array; // the force put at each node, N
    held: Uint8Array; // 1 where a node's on a support
}

// --- loads --------------------------------------------------------------------------------------------------------

/** Every load's force at each node. A temperature isn't a force: CalculiX works its strain out. */
export function forcesOf(mesh: Mesh, loads: SolvedLoad[], density: number): Float64Array {
    const forces = new Float64Array(mesh.nodes.length);
    const put = (node: number, force: Vec) => {
        for (let k = 0; k < 3; k++) forces[3 * node + k]! += force[k]!;
    };
    for (const load of loads) {
        if (load.type === "temperature") continue;
        if (load.type === "acceleration") {
            // Its own weight resists: a force at every point, the other way. A 10-node tetrahedron's middles carry a
            // fifth of it each, and its corners a twentieth, the other way.
            for (let e = 0; e < mesh.elements.length; e += 10) {
                const force = scale(load.acceleration, -density * volumeOf(mesh, e));
                for (let k = 0; k < 10; k++) put(mesh.elements[e + k]!, scale(force, k < 4 ? -0.05 : 0.2));
            }
            continue;
        }
        const triangles = trianglesOf(mesh, new Set(load.faces)).map((at) => samplesOf(mesh, at));
        const samples = triangles.flatMap((one) => one.samples);
        if (!samples.length) throw new CannotSolve(`${load.name} isn't on any face of the mesh: pick its faces again`);
        const traction = tractionOf(load, samples);
        for (const triangle of triangles)
            for (const sample of triangle.samples) {
                const force = traction(sample.at, sample.area);
                triangle.nodes.forEach((node, k) => put(node, scale(force, sample.share[k]!)));
            }
    }
    return forces;
}

type Spread = (at: Vec, area: Vec) => Vec; // the force on a piece of the faces

function tractionOf(
    load: Exclude<SolvedLoad, { type: "acceleration" | "temperature" }>,
    samples: { at: Vec; area: Vec }[],
): Spread {
    const total = samples.reduce((sum, one) => sum + norm(one.area), 0);
    switch (load.type) {
        case "pressure":
            return (_, area) => scale(area, -load.pressure);
        case "push": {
            // Into the faces, whose pushes can't all cancel: around a whole hole there's no one way that's in.
            const out = norm(samples.reduce((sum, one) => add(sum, one.area), [0, 0, 0] as Vec));
            if (out < 1e-3 * total)
                throw new CannotSolve(
                    `${load.name}'s faces face every way, so nothing's straight into them: give it x, y, and z`,
                );
            return (_, area) => scale(area, -load.force / out);
        }
        case "force":
            return (_, area) => scale(load.force, norm(area) / total);
        case "moment": {
            // Each point is pushed sideways, more the further it is from the middle: turn x arm, with the turn that
            // makes the whole of it the moment asked for.
            const middle = scale(
                samples.reduce((sum, one) => add(sum, scale(one.at, norm(one.area))), [0, 0, 0] as Vec),
                1 / total,
            );
            const inertia = [0, 1, 2].map((i) =>
                [0, 1, 2].map((j) =>
                    samples.reduce((sum, one) => {
                        const arm = sub(one.at, middle);
                        return sum + norm(one.area) * ((i === j ? dot(arm, arm) : 0) - arm[i]! * arm[j]!);
                    }, 0),
                ),
            );
            const turn = solve3(inertia, load.moment);
            return (at, area) => scale(cross(turn, sub(at, middle)), norm(area));
        }
        case "bearing": {
            // Pressed on the side it's pushed to, most where it's square on, as a pin with a little room does.
            const way = unit(load.force);
            const pressed = (area: Vec) => Math.max(0, -dot(unit(area), way));
            const whole = samples.reduce((sum, one) => sum + pressed(one.area) * -dot(one.area, way), 0);
            if (!(whole > 1e-3 * total))
                throw new CannotSolve(`${load.name} pushes away from its faces: turn it around`);
            const press = (area: Vec) => scale(area, (-norm(load.force) * pressed(area)) / whole);
            // A mesh isn't quite the same on both sides of the pin, which leaves a little of it going sideways: that's
            // taken off again, over the same faces.
            const over = samples.reduce((sum, one) => sum + pressed(one.area) * norm(one.area), 0);
            const aside = sub(
                samples.reduce((sum, one) => add(sum, press(one.area)), [0, 0, 0] as Vec),
                load.force,
            );
            return (_, area) => sub(press(area), scale(aside, (pressed(area) * norm(area)) / over));
        }
    }
}

function solve3(matrix: number[][], right: Vec): Vec {
    const [a, b, c] = matrix as [Vec, Vec, Vec]; // symmetric: its rows are its columns
    const whole = dot(a, cross(b, c));
    if (Math.abs(whole) < 1e-30) throw new CannotSolve("A moment needs faces with some width to turn");
    return [dot(right, cross(b, c)) / whole, dot(a, cross(right, c)) / whole, dot(a, cross(b, right)) / whole];
}

// --- supports -----------------------------------------------------------------------------------------------------

/** A rule on a node: how far it moves along `way` is `by`. */
interface Rule {
    way: Vec;
    by: number;
}

const AXES: Vec[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
];

export function rulesOf(mesh: Mesh, supports: SolvedSupport[]): Map<number, Rule[]> {
    const rules = new Map<number, Rule[]>();
    const rule = (node: number, way: Vec, by = 0) => {
        const own = rules.get(node);
        if (own) own.push({ way, by });
        else rules.set(node, [{ way, by }]);
    };
    for (const support of supports) {
        const nodes = nodesOf(mesh, new Set(support.faces));
        if (!nodes.size) throw new CannotSolve(`${support.name} isn't on any face of the mesh: pick its faces again`);
        switch (support.type) {
            case "fixed":
                for (const node of nodes) AXES.forEach((way) => rule(node, way));
                break;
            case "displacement":
                for (const node of nodes)
                    AXES.forEach((way, k) => support.by[k] !== null && rule(node, way, support.by[k]!));
                break;
            case "frictionless":
                // Each face its own: a node where two flat ones meet is held in both their ways.
                for (const face of new Set(support.faces))
                    for (const [node, way] of normalsOf(mesh, face)) rule(node, way);
                break;
            case "cylindrical":
                for (const node of nodes) {
                    const arm = sub(corner(mesh.nodes, node), support.center);
                    const out = unit(sub(arm, scale(support.axis, dot(arm, support.axis))));
                    if (support.radial) rule(node, out);
                    if (support.axial) rule(node, support.axis);
                    if (support.tangential) rule(node, cross(support.axis, out));
                }
        }
    }
    return new Map([...rules].map(([node, own]) => [node, reduce(own, node)]));
}

const AT_NODES = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0.5, 0.5, 0],
    [0, 0.5, 0.5],
    [0.5, 0, 0.5],
] as const;

/** Which way a face faces at each of its nodes: the average of its triangles' there. */
function normalsOf(mesh: Mesh, face: number): Map<number, Vec> {
    const found = new Map<number, Vec>();
    for (const at of trianglesOf(mesh, new Set([face]))) {
        const nodes = Array.from(mesh.boundary.subarray(at + 3, at + 9));
        const points = nodes.map((node) => corner(mesh.nodes, node));
        nodes.forEach((node, k) => found.set(node, add(found.get(node) ?? [0, 0, 0], facingOf(points, AT_NODES[k]!))));
    }
    return new Map([...found].map(([node, way]) => [node, unit(way)]));
}

/** A node's rules, as few as say the same, each led by a movement no other has (Gauss-Jordan). Two that can't both be
 * are refused. Ways within a degree or so of each other are one: two triangles' normals across a curve. */
function reduce(rules: Rule[], node: number): Rule[] {
    // First to square ways (Gram-Schmidt), where how much is new in each can be told.
    const square: Rule[] = [];
    for (const { way, by } of rules) {
        let [left, rest] = [way, by];
        for (const one of square) {
            const along = dot(left, one.way);
            left = sub(left, scale(one.way, along));
            rest -= one.by * along;
        }
        const size = norm(left);
        if (size > 0.03) square.push({ way: scale(left, 1 / size), by: rest / size });
        else if (Math.abs(rest) > 1e-6 + 0.04 * Math.abs(by))
            throw new CannotSolve(`Two supports move the same place differently (node ${node + 1})`);
    }
    if (square.length === 3) {
        // Held every way: say so plainly.
        return AXES.map((way, k) => ({ way, by: square.reduce((sum, one) => sum + one.way[k]! * one.by, 0) }));
    }
    const rows = square.map((one) => [...one.way, one.by]);
    const led: number[] = [];
    rows.forEach((row, r) => {
        const lead = [0, 1, 2]
            .filter((k) => !led.includes(k))
            .sort((a, b) => Math.abs(row[b]!) - Math.abs(row[a]!))[0]!;
        led.push(lead);
        const by = row[lead]!;
        for (let k = 0; k < 4; k++) row[k]! /= by;
        rows.forEach((other, o) => {
            if (o === r) return;
            const times = other[lead]!;
            for (let k = 0; k < 4; k++) other[k]! -= times * row[k]!;
        });
    });
    return rows.map((row) => ({ way: row.slice(0, 3).map((x) => (Math.abs(x) < 1e-9 ? 0 : x)) as Vec, by: row[3]! }));
}

/** How the part can still move as a whole, in words; null if it can't. Checked before a solve, as one of a part that's
 * loose has no answer, or a huge one. */
export function looseness(mesh: Mesh, rules: Map<number, Rule[]>): string | null {
    const count = nodeCount(mesh);
    const middle: Vec = [0, 0, 0];
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) middle[k]! += mesh.nodes[3 * i + k]! / count;
    let across = 0;
    for (let i = 0; i < count; i++) across = Math.max(across, norm(sub(corner(mesh.nodes, i), middle)));
    // Each rule against the six ways a whole part moves (three along, three around, scaled alike).
    const gram = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    let total = 0;
    for (const [node, own] of rules) {
        const arm = scale(sub(corner(mesh.nodes, node), middle), 1 / across);
        for (const { way } of own) {
            const against = [...way, ...cross(arm, way)];
            total++;
            for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) gram[i]![j]! += against[i]! * against[j]!;
        }
    }
    const loose = nullWays(gram, 1e-7 * Math.max(total, 1));
    if (!loose.length) return null;
    const names = ["along x", "along y", "along z", "around x", "around y", "around z"];
    const said = names.filter((_, i) => loose.some((way) => Math.abs(way[i]!) > 0.3));
    return `Nothing stops the part moving ${said.join(", ").replace(/, ([^,]*)$/, " or $1") || "as a whole"}: add a support`;
}

/** The ways a symmetric matrix does nothing to, by Jacobi's rotations. */
function nullWays(matrix: number[][], least: number): number[][] {
    const n = matrix.length;
    const a = matrix.map((row) => [...row]);
    const v = a.map((_, i) => a.map((__, j): number => (i === j ? 1 : 0)));
    for (let sweep = 0; sweep < 60; sweep++)
        for (let p = 0; p < n; p++)
            for (let q = p + 1; q < n; q++) {
                if (Math.abs(a[p]![q]!) < 1e-15) continue;
                const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
                const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.hypot(theta, 1));
                const c = 1 / Math.hypot(t, 1);
                const s = t * c;
                for (let k = 0; k < n; k++) {
                    const [x, y] = [a[k]![p]!, a[k]![q]!];
                    [a[k]![p], a[k]![q]] = [c * x - s * y, s * x + c * y];
                }
                for (let k = 0; k < n; k++) {
                    const [x, y] = [a[p]![k]!, a[q]![k]!];
                    [a[p]![k], a[q]![k]] = [c * x - s * y, s * x + c * y];
                }
                for (let k = 0; k < n; k++) {
                    const [x, y] = [v[k]![p]!, v[k]![q]!];
                    [v[k]![p], v[k]![q]] = [c * x - s * y, s * x + c * y];
                }
            }
    return a.flatMap((row, i) => (row[i]! < least ? [v.map((one) => one[i]!)] : []));
}

// --- the deck -----------------------------------------------------------------------------------------------------

const number = (value: number): string => {
    const text = value.toExponential(11); // CalculiX reads 20 characters
    return text.includes(".") ? text : text.replace("e", ".e");
};

export function deckOf(mesh: Mesh, problem: Problem): Deck {
    const { material, type } = problem;
    const rules = rulesOf(mesh, problem.supports);
    if (type !== "modal") {
        const loose = looseness(mesh, rules);
        if (loose) throw new CannotSolve(loose);
        if (!problem.loads.length && ![...rules.values()].some((own) => own.some((rule) => rule.by !== 0)))
            throw new CannotSolve("It has no loads: add one to the load case");
    }
    const temperatures = problem.loads.filter((load) => load.type === "temperature");
    const change = temperatures.reduce((sum, load) => sum + load.change, 0);
    if (temperatures.length && material.expansion === null)
        throw new CannotSolve("The material has no thermal expansion, which a temperature needs: add it to its card");
    const applied =
        type === "modal" ? new Float64Array(mesh.nodes.length) : forcesOf(mesh, problem.loads, material.density);
    const lines: string[] = ["*NODE, NSET=ALL"];
    const count = nodeCount(mesh);
    for (let i = 0; i < count; i++)
        lines.push(
            `${i + 1},${number(mesh.nodes[3 * i]!)},${number(mesh.nodes[3 * i + 1]!)},${number(mesh.nodes[3 * i + 2]!)}`,
        );
    const held = new Uint8Array(count);
    const fixes: string[] = [];
    const equations: string[] = [];
    let extra = count; // nodes that aren't the part's, each carrying a movement a slanted rule asks for
    for (const [node, own] of rules) {
        held[node] = 1;
        for (const { way, by } of own) {
            const terms = way.flatMap((x, k) => (x === 0 ? [] : [[k + 1, x] as const]));
            // Led by the largest, which is 1, as CalculiX takes the first out of the sums.
            terms.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
            const lead = terms.findIndex(([, x]) => x === 1);
            terms.unshift(...terms.splice(Math.max(lead, 0), 1));
            if (terms.length === 1) {
                fixes.push(`${node + 1},${terms[0]![0]},${terms[0]![0]},${number(by / terms[0]![1])}`);
                continue;
            }
            const all = terms.map(([k, x]) => `${node + 1},${k},${number(x)}`);
            if (by !== 0) {
                extra++;
                lines.push(`${extra},0.,0.,0.`);
                fixes.push(`${extra},1,1,${number(by)}`);
                all.push(`${extra},1,-1.`);
            }
            equations.push("*EQUATION", String(all.length), all.join(","));
        }
    }
    lines.push("*ELEMENT, TYPE=C3D10, ELSET=PART");
    for (let e = 0; e < elementCount(mesh); e++) {
        const nodes = Array.from(mesh.elements.subarray(10 * e, 10 * e + 10), (node) => node + 1);
        lines.push(`${e + 1},${nodes.join(",")}`);
    }
    lines.push(...equations);
    if (fixes.length && type !== "static") lines.push("*BOUNDARY", ...fixes);
    lines.push("*MATERIAL, NAME=PART", "*ELASTIC", `${number(material.modulus)},${number(material.poisson)}`);
    lines.push("*DENSITY", number(material.density));
    if (temperatures.length) lines.push("*EXPANSION, ZERO=0.", number(material.expansion!));
    lines.push("*SOLID SECTION, ELSET=PART, MATERIAL=PART");
    if (temperatures.length) lines.push("*INITIAL CONDITIONS, TYPE=TEMPERATURE", "ALL,0.");
    lines.push("*STEP");
    if (type === "static") lines.push("*STATIC, SOLVER=SPOOLES");
    if (type === "modal") lines.push("*FREQUENCY, SOLVER=SPOOLES", String(problem.modes));
    if (type === "buckling") lines.push("*BUCKLE, SOLVER=SPOOLES", `${problem.modes},1.e-3`);
    if (fixes.length && type === "static") lines.push("*BOUNDARY", ...fixes);
    if (type !== "modal") {
        const forces: string[] = [];
        for (let i = 0; i < applied.length; i++)
            if (applied[i] !== 0) forces.push(`${Math.floor(i / 3) + 1},${(i % 3) + 1},${number(applied[i]!)}`);
        if (forces.length) lines.push("*CLOAD", ...forces);
        if (temperatures.length) lines.push("*TEMPERATURE", `ALL,${number(change)}`);
    }
    lines.push("*NODE FILE", type === "static" ? "U,RF" : "U");
    if (type === "static") lines.push("*EL FILE", "S");
    lines.push("*END STEP", "");
    return { text: lines.join("\n"), applied, held };
}

/** The axis a cylindrical support turns about: its first face's, which has to be round. */
export function axisOf(name: string, faces: Face[]): { axis: Vec; center: Vec } {
    const [first] = faces;
    if (!first || faces.some((face) => face.kind !== "round"))
        throw new CannotSolve(`${name} is cylindrical, so its faces have to be a hole's or a shaft's`);
    return { axis: first.axis!, center: first.center! };
}
