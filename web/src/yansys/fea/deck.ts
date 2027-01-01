// A load case as CalculiX's input deck: the mesh, the material, and the supports and loads worked out at each node.
// Everything is in mm, N, MPa, and tonnes (so densities are t/mm³ and frequencies come out in Hz).
//
// The loads go in as forces at nodes, worked out here the way the elements would (each node's share of a load over its
// triangle or its element), so what the supports push back with is what CalculiX finds at each node less what was put
// there. The supports go in as rules on nodes' movements: a node on several supports has all their rules, made
// independent of each other first (reduce), as CalculiX takes a movement in one rule only.

import { sideFacing } from "./elements";
import {
    areasOf,
    elementCount,
    elementNodes,
    insideOf,
    kindOf,
    nodeCount,
    nodesOf,
    samplesOf,
    sideNodes,
    sidesOf,
    type Mesh,
} from "./mesh";
import { add, corner, cross, dot, norm, scale, sub, unit, type Face, type Vec } from "./shape";

type Way = number | null; // how far it's moved; null: free
/** A support or a load with its fields worked out, in mm, N, and MPa. */
export type SolvedSupport = { name: string; faces: number[] } & (
    | { type: "fixed" }
    | { type: "frictionless" }
    | { type: "compression" } // it only pushes: the faces may lift off
    | { type: "elastic"; stiffness: number } // N/mm³, into the faces
    | { type: "cylindrical"; axis: Vec; center: Vec; radial: boolean; axial: boolean; tangential: boolean }
    | { type: "displacement"; by: [Way, Way, Way] }
    | { type: "remote"; at: Vec; by: [Way, Way, Way]; turn: [Way, Way, Way] } // the faces, rigid, about a point; rad
    | { type: "symmetry"; way: Vec } // a cut's faces, which stay in its plane (symmetry.ts)
);
/** `whole`: of a piece of a part, what the load's spread over on all of it, and the area of it this piece has, mm². */
export type SolvedLoad = { name: string; faces: number[]; whole?: { over: Pieces; kept: number } } & (
    | { type: "force"; force: Vec }
    | { type: "remote_force"; force: Vec; at: Vec }
    | { type: "push"; force: number } // straight into its faces, in all
    | { type: "pressure"; pressure: number }
    | { type: "hydrostatic"; gradient: number; up: Vec; level: number } // MPa/mm below a level, which way is up, and mm
    | { type: "moment"; moment: Vec } // N·mm
    | { type: "bearing"; force: Vec }
    | { type: "acceleration"; acceleration: Vec } // mm/s²
    | { type: "rotation"; velocity: Vec; center: Vec } // rad/s
    | { type: "spin"; acceleration: Vec; center: Vec } // rad/s²
    | { type: "mass"; mass: number } // t, spread over its faces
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

/** A place a compression-only support touches the part: a node, and which way is out of the part there. */
export interface Touch {
    node: number;
    out: Vec;
}
interface Spring extends Touch {
    stiffness: number; // N/mm
}
export interface Deck {
    text: string;
    applied: Float64Array; // the force put at each node, N
    held: Uint8Array; // 1 where a node's on a support, 2 where the support's elastic
    springs: Spring[];
    touching: Touch[]; // every place compression-only supports may, whether or not they do
}

// --- loads --------------------------------------------------------------------------------------------------------

/** How the part's being sped up at a place, which its mass resists. */
export function accelerationAt(loads: SolvedLoad[]): ((at: Vec) => Vec) | null {
    const parts = loads.flatMap((load): ((at: Vec) => Vec)[] => {
        if (load.type === "acceleration") return [() => load.acceleration];
        if (load.type === "rotation") return [(at) => cross(load.velocity, cross(load.velocity, sub(at, load.center)))]; // in, to its axis
        if (load.type === "spin") return [(at) => cross(load.acceleration, sub(at, load.center))];
        return [];
    });
    return parts.length ? (at) => parts.reduce<Vec>((sum, part) => add(sum, part(at)), [0, 0, 0]) : null;
}

/** The mass each node carries, for loads that are masses, t. */
function massesOf(mesh: Mesh, loads: SolvedLoad[]): Map<number, number> {
    const found = new Map<number, number>();
    for (const load of loads) {
        if (load.type !== "mass") continue;
        const areas = areasOn(mesh, load);
        const whole = [...areas.values()].reduce((sum, one) => sum + one.area, 0);
        const mass = load.mass * (load.whole ? load.whole.kept / areaOf(load.whole.over) : 1);
        for (const [node, { area }] of areas) found.set(node, (found.get(node) ?? 0) + (mass * area) / whole);
    }
    return found;
}
function areasOn(mesh: Mesh, on: { name: string; faces: number[] }): ReturnType<typeof areasOf> {
    const found = areasOf(mesh, new Set(on.faces));
    if (!found.size) throw new CannotSolve(`${on.name} isn't on any face of the mesh: pick its faces again`);
    return found;
}

/** Every load's force at each node. A temperature isn't a force: CalculiX works its strain out. */
export function forcesOf(mesh: Mesh, loads: SolvedLoad[], density: number): Float64Array {
    const forces = new Float64Array(mesh.nodes.length);
    const put = (node: number, force: Vec) => {
        for (let k = 0; k < 3; k++) forces[3 * node + k]! += force[k]!;
    };
    const resisted = accelerationAt(loads);
    if (resisted) {
        for (let e = 0; e < elementCount(mesh); e++) {
            const nodes = elementNodes(mesh, e);
            for (const { at, volume, share } of insideOf(mesh, e)) {
                const force = scale(resisted(at), -density * volume);
                for (let k = 0; k < nodes.length; k++) put(nodes[k]!, scale(force, share[k]!));
            }
        }
        for (const [node, mass] of massesOf(mesh, loads)) put(node, scale(resisted(corner(mesh.nodes, node)), -mass));
    }
    for (const load of loads) {
        if (!isTraction(load)) continue;
        const sides = sidesOf(mesh, new Set(load.faces)).map((side) => samplesOf(mesh, side));
        const samples = sides.flatMap((one) => one.samples);
        if (!samples.length) throw new CannotSolve(`${load.name} isn't on any face of the mesh: pick its faces again`);
        const traction = tractionOf(load, load.whole?.over ?? samples);
        // A piece's own share, to the part: its mesh's faces aren't quite as big as the part's where they curve.
        const fit =
            load.whole && load.type !== "pressure" && load.type !== "hydrostatic"
                ? load.whole.kept / areaOf(samples)
                : 1;
        for (const side of sides)
            for (const sample of side.samples) {
                const force = scale(traction(sample.at, sample.area), fit);
                side.nodes.forEach((node, k) => put(node, scale(force, sample.share[k]!)));
            }
    }
    return forces;
}

type Traction = Extract<
    SolvedLoad,
    { type: "force" | "remote_force" | "push" | "pressure" | "hydrostatic" | "moment" | "bearing" }
>;
export const isTraction = (load: SolvedLoad): load is Traction =>
    !["acceleration", "rotation", "spin", "mass", "temperature"].includes(load.type);
type Spread = (at: Vec, area: Vec) => Vec; // the force on a piece of the faces
type Pieces = { at: Vec; area: Vec }[];
const areaOf = (pieces: Pieces): number => pieces.reduce((sum, one) => sum + norm(one.area), 0);

const middleOf = (samples: Pieces, total: number): Vec =>
    scale(
        samples.reduce<Vec>((sum, one) => add(sum, scale(one.at, norm(one.area))), [0, 0, 0]),
        1 / total,
    );

/** A moment on the faces: each point is pushed sideways, more the further it is from the middle: turn x arm, with the
 * turn that makes the whole of it the moment asked for. */
function twist(moment: Vec, samples: Pieces, total: number): Spread {
    const middle = middleOf(samples, total);
    const inertia = [0, 1, 2].map((i) =>
        [0, 1, 2].map((j) =>
            samples.reduce((sum, one) => {
                const arm = sub(one.at, middle);
                return sum + norm(one.area) * ((i === j ? dot(arm, arm) : 0) - arm[i]! * arm[j]!);
            }, 0),
        ),
    );
    const turn = solve3(inertia, moment);
    return (at, area) => scale(cross(turn, sub(at, middle)), norm(area));
}

export function tractionOf(load: Traction, samples: Pieces): Spread {
    const total = areaOf(samples);
    switch (load.type) {
        case "pressure":
            return (_, area) => scale(area, -load.pressure);
        case "hydrostatic":
            return (at, area) => scale(area, -load.gradient * Math.max(0, load.level - dot(at, load.up)));
        case "push": {
            // Into the faces, whose pushes can't all cancel: around a whole hole there's no one way that's in.
            const out = norm(samples.reduce((sum, one) => add(sum, one.area), [0, 0, 0] as Vec));
            if (out < 1e-3 * total)
                throw new CannotSolve(
                    `${load.name}'s faces face every way, so nothing's normal to them all: define it by components`,
                );
            return (_, area) => scale(area, -load.force / out);
        }
        case "force":
            return (_, area) => scale(load.force, norm(area) / total);
        case "remote_force": {
            // As if by a stiff arm that lets the faces bend: the force over them, and the moment it has about them.
            const turned = twist(cross(sub(load.at, middleOf(samples, total)), load.force), samples, total);
            return (at, area) => add(scale(load.force, norm(area) / total), turned(at, area));
        }
        case "moment":
            return twist(load.moment, samples, total);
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

/** What each node's supports hold it to. `lifted`: the places (numbers in `touchesOf`) a compression-only support has
 * let go of. */
export function rulesOf(
    mesh: Mesh,
    supports: SolvedSupport[],
    touching: Touch[] = touchesOf(mesh, supports),
    lifted: ReadonlySet<number> = new Set(),
): Map<number, Rule[]> {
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
            case "symmetry":
                for (const node of nodes) rule(node, support.way);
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
    touching.forEach(({ node, out }, i) => lifted.has(i) || rule(node, out));
    return new Map([...rules].map(([node, own]) => [node, reduce(own, node)]));
}

/** Every place compression-only supports may touch, a node once for each face it's on. */
export const touchesOf = (mesh: Mesh, supports: SolvedSupport[]): Touch[] =>
    supports
        .filter((one) => one.type === "compression")
        .flatMap((one) => [...new Set(one.faces)])
        .flatMap((face) => [...normalsOf(mesh, face)].map(([node, out]) => ({ node, out })));

const springsOf = (mesh: Mesh, supports: SolvedSupport[]): Spring[] =>
    supports.flatMap((one) =>
        one.type === "elastic"
            ? [...areasOn(mesh, one)].map(([node, { area, out }]) => ({ node, out, stiffness: one.stiffness * area }))
            : [],
    );

type Remote = Extract<SolvedSupport, { type: "remote" }>;
const remotesOf = (supports: SolvedSupport[]) => supports.filter((one): one is Remote => one.type === "remote");

/** Which way a face faces at each of its nodes: the average of its sides' there. */
function normalsOf(mesh: Mesh, face: number): Map<number, Vec> {
    const found = new Map<number, Vec>();
    for (const side of sidesOf(mesh, new Set([face]))) {
        const nodes = sideNodes(mesh, side);
        const facing = sideFacing(nodes.map((node) => corner(mesh.nodes, node)));
        nodes.forEach((node, k) => found.set(node, add(found.get(node) ?? [0, 0, 0], facing[k]!)));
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
export function looseness(
    mesh: Mesh,
    rules: Map<number, Rule[]>,
    { springs = [], remotes = [] }: { springs?: Spring[]; remotes?: Remote[] } = {},
): string | null {
    const count = nodeCount(mesh);
    const middle: Vec = [0, 0, 0];
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) middle[k]! += mesh.nodes[3 * i + k]! / count;
    let across = 0;
    for (let i = 0; i < count; i++) across = Math.max(across, norm(sub(corner(mesh.nodes, i), middle)));
    // Each rule against the six ways a whole part moves (three along, three around, scaled alike).
    const gram = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    let total = 0;
    const against = (way: number[]) => {
        total++;
        for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) gram[i]![j]! += way[i]! * way[j]!;
    };
    const holds = (at: Vec, way: Vec) => against([...way, ...cross(scale(sub(at, middle), 1 / across), way)]);
    for (const [node, own] of rules) for (const { way } of own) holds(corner(mesh.nodes, node), way);
    for (const { node, out } of springs) holds(corner(mesh.nodes, node), out);
    for (const remote of remotes)
        AXES.forEach((way, k) => {
            // As much as many nodes would: it holds all of its faces'.
            if (remote.by[k] !== null) for (let i = 0; i < 10; i++) holds(remote.at, way);
            if (remote.turn[k] !== null) for (let i = 0; i < 10; i++) against([0, 0, 0, ...way]);
        });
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

/** Add to a list, one at a time: `push(...rows)` passes each as an argument, and a big mesh has more than the stack has
 * room for (in Chrome's workers, about 60,000). */
export function append<T>(list: T[], rows: Iterable<T>): void {
    for (const row of rows) list.push(row);
}

/** Elements' rows in groups of nearly the same size, as CalculiX takes a spring's stiffness or a mass by the group: each
 * group's is its own things' average, so they come to what they did. */
function alike(things: { row: string; size: number }[]): { rows: string[]; size: number }[] {
    const found = new Map<string, { rows: string[]; sum: number }>();
    for (const { row, size } of things) {
        const key = size.toPrecision(2);
        const group = found.get(key) ?? { rows: [], sum: 0 };
        group.rows.push(row);
        group.sum += size;
        found.set(key, group);
    }
    return [...found.values()].map(({ rows, sum }) => ({ rows, size: sum / rows.length }));
}

export function deckOf(mesh: Mesh, problem: Problem, lifted: ReadonlySet<number> = new Set()): Deck {
    const { material, type } = problem;
    const touching = touchesOf(mesh, problem.supports);
    if (touching.length && type !== "static")
        throw new CannotSolve("A compression only support works in static load cases alone: use a frictionless one");
    const rules = rulesOf(mesh, problem.supports, touching, lifted);
    const springs = springsOf(mesh, problem.supports);
    const remotes = remotesOf(problem.supports);
    if (type !== "modal") {
        const loose = looseness(mesh, rules, { springs, remotes });
        if (loose)
            throw new CannotSolve(lifted.size ? `The part lifts off its compression only supports. ${loose}` : loose);
        const moved = [...rules.values()].some((own) => own.some((rule) => rule.by !== 0));
        const turned = remotes.some((one) => [...one.by, ...one.turn].some((each) => each));
        if (!problem.loads.some((load) => load.type !== "mass") && !moved && !turned)
            throw new CannotSolve("It has no loads: add one to the load case");
    }
    // A modal load case's says what its material's like, and nothing else; so does one that changes nothing.
    const temperatures = problem.loads.filter(
        (load) => load.type === "temperature" && load.change !== 0 && type !== "modal",
    ) as Extract<SolvedLoad, { type: "temperature" }>[];
    const change = temperatures.reduce((sum, load) => sum + load.change, 0);
    if (temperatures.length && material.expansion === null)
        throw new CannotSolve("The material has no thermal expansion, which a temperature needs: add it to its card");
    const applied =
        type === "modal" ? new Float64Array(mesh.nodes.length) : forcesOf(mesh, problem.loads, material.density);
    const count = nodeCount(mesh);
    const nodes: string[] = [];
    for (let i = 0; i < count; i++)
        nodes.push(
            `${i + 1},${number(mesh.nodes[3 * i]!)},${number(mesh.nodes[3 * i + 1]!)},${number(mesh.nodes[3 * i + 2]!)}`,
        );
    const held = new Uint8Array(count);
    // A cut's faces aren't a support's: nothing's there for the part to push on, or to be stiff against.
    const supports = problem.supports.filter((one) => one.type !== "symmetry");
    const own = supports.length < problem.supports.length ? rulesOf(mesh, supports, touching, lifted) : rules;
    for (const node of own.keys()) held[node] = 1;
    const fixes: string[] = [];
    const equations: string[] = [];
    // Nodes that aren't the part's: each carries a movement a rule asks for, holds a spring, or is a remote point.
    let extra = count;
    const another = (at: Vec = [0, 0, 0]) => {
        nodes.push(`${++extra},${at.map(number).join(",")}`);
        return extra;
    };
    type Term = [node: number, way: number, times: number];
    const equation = (terms: Term[]) =>
        equations.push(
            `*EQUATION\n${terms.length}`,
            ...terms.map(([node, way, times]) => `${node},${way},${number(times)}`),
        );
    for (const [node, its] of rules) {
        for (const { way, by } of its) {
            const terms = way.flatMap((x, k): Term[] => (x === 0 ? [] : [[node + 1, k + 1, x]]));
            // Led by the largest, which is 1, as CalculiX takes the first out of the sums.
            terms.sort((a, b) => Math.abs(b[2]) - Math.abs(a[2]));
            const lead = terms.findIndex(([, , x]) => x === 1);
            terms.unshift(...terms.splice(Math.max(lead, 0), 1));
            if (terms.length === 1) {
                fixes.push(`${node + 1},${terms[0]![1]},${terms[0]![1]},${number(by / terms[0]![2])}`);
                continue;
            }
            if (by !== 0) {
                const carries = another();
                fixes.push(`${carries},1,1,${number(by)}`);
                terms.push([carries, 1, -1]);
            }
            equation(terms);
        }
    }
    for (const remote of remotes) {
        const [point, turning] = [another(), another()];
        for (const [node, by] of [
            [point, remote.by],
            [turning, remote.turn],
        ] as const)
            by.forEach((each, k) => each !== null && fixes.push(`${node},${k + 1},${k + 1},${number(each)}`));
        for (const node of nodesOf(mesh, new Set(remote.faces))) {
            if (held[node] || rules.has(node))
                throw new CannotSolve(`${remote.name} shares an edge with another support: only one can hold it`);
            held[node] = 1;
            const arm = sub(corner(mesh.nodes, node), remote.at);
            // Each moves as the point does, and by the turn x its arm.
            for (let k = 0; k < 3; k++) {
                const [a, b] = [(k + 1) % 3, (k + 2) % 3];
                const terms: Term[] = [
                    [node + 1, k + 1, 1],
                    [point, k + 1, -1],
                    [turning, a + 1, -arm[b]!],
                    [turning, b + 1, arm[a]!],
                ];
                equation(terms.filter(([, , times]) => times !== 0));
            }
        }
    }
    const others: string[] = []; // springs and masses, elements of their own
    let element = elementCount(mesh);
    const inGroups = (type: string, card: string, things: { row: string; size: number }[]) =>
        alike(things).forEach((group, i) => {
            const set = `${type}G${i + 1}`;
            others.push(`*ELEMENT, TYPE=${type}, ELSET=${set}`);
            for (const row of group.rows) others.push(`${++element},${row}`);
            others.push(`*${card}, ELSET=${set}`, ...(card === "SPRING" ? [""] : []), number(group.size));
        });
    // A spring's from its node to one held a millimeter out of the part, so it acts that way alone.
    inGroups(
        "SPRINGA",
        "SPRING",
        springs.map(({ node, out, stiffness }) => {
            held[node] ||= 2;
            const anchor = another(add(corner(mesh.nodes, node), out));
            fixes.push(`${anchor},1,3,0.`);
            return { row: `${node + 1},${anchor}`, size: stiffness };
        }),
    );
    inGroups(
        "MASS",
        "MASS",
        [...massesOf(mesh, problem.loads)].map(([node, mass]) => ({ row: String(node + 1), size: mass })),
    );
    const lines: string[] = ["*NODE, NSET=ALL", ...nodes];
    const byKind = new Map<string, string[]>();
    for (let e = 0; e < elementCount(mesh); e++) {
        const { code } = kindOf(mesh, e);
        const row = [e + 1, ...Array.from(elementNodes(mesh, e), (node) => node + 1)];
        // At most 16 numbers to a line.
        const text = row.length > 16 ? `${row.slice(0, 16).join(",")},\n${row.slice(16).join(",")}` : row.join(",");
        const rows = byKind.get(code);
        if (rows) rows.push(text);
        else byKind.set(code, [text]);
    }
    for (const [code, rows] of byKind) append(lines, [`*ELEMENT, TYPE=${code}, ELSET=PART`, ...rows]);
    append(lines, others);
    append(lines, equations);
    if (fixes.length && type !== "static") append(lines, ["*BOUNDARY", ...fixes]);
    lines.push("*MATERIAL, NAME=PART", "*ELASTIC", `${number(material.modulus)},${number(material.poisson)}`);
    lines.push("*DENSITY", number(material.density));
    if (temperatures.length) lines.push("*EXPANSION, ZERO=0.", number(material.expansion!));
    lines.push("*SOLID SECTION, ELSET=PART, MATERIAL=PART");
    if (temperatures.length) lines.push("*INITIAL CONDITIONS, TYPE=TEMPERATURE", "ALL,0.");
    lines.push("*STEP");
    if (type === "static") lines.push("*STATIC, SOLVER=SPOOLES");
    if (type === "modal") lines.push("*FREQUENCY, SOLVER=SPOOLES", String(problem.modes));
    if (type === "buckling") lines.push("*BUCKLE, SOLVER=SPOOLES", `${problem.modes},1.e-3`);
    if (fixes.length && type === "static") append(lines, ["*BOUNDARY", ...fixes]);
    if (type !== "modal") {
        const forces: string[] = [];
        for (let i = 0; i < applied.length; i++)
            if (applied[i] !== 0) forces.push(`${Math.floor(i / 3) + 1},${(i % 3) + 1},${number(applied[i]!)}`);
        if (forces.length) append(lines, ["*CLOAD", ...forces]);
        if (temperatures.length) lines.push("*TEMPERATURE", `ALL,${number(change)}`);
    }
    lines.push("*NODE FILE", type === "static" ? "U,RF" : "U");
    if (type === "static") lines.push("*EL FILE", "S");
    lines.push("*END STEP", "");
    return { text: lines.join("\n"), applied, held, springs, touching };
}

/** Which places a compression-only support lets go of next: those it would have to pull at, less those that have come
 * back to it. */
export function liftedNext(
    { touching }: Deck,
    lifted: ReadonlySet<number>,
    { stress, moved }: { stress: Float32Array; moved: Float32Array },
): Set<number> {
    // Into the support is less than 0. By the stress, as a second-order element's corners push back the wrong way.
    const pressed = touching.map(({ node, out: [x, y, z] }) => {
        const [xx, yy, zz, xy, yz, zx] = stress.subarray(6 * node, 6 * node + 6) as unknown as number[];
        return xx! * x * x + yy! * y * y + zz! * z * z + 2 * (xy! * x * y + yz! * y * z + zx! * z * x);
    });
    const most = pressed.reduce((sum, one, i) => (lifted.has(i) ? sum : Math.max(sum, -one)), 0);
    const furthest = moved.reduce((sum, one) => Math.max(sum, Math.abs(one)), 0);
    const next = new Set<number>();
    touching.forEach(({ node, out }, i) => {
        const through = dot(out, [moved[3 * node]!, moved[3 * node + 1]!, moved[3 * node + 2]!]);
        if (lifted.has(i) ? through < 1e-6 * furthest : pressed[i]! > 1e-3 * most) next.add(i);
    });
    return next;
}

/** The axis a cylindrical support turns about: its first face's, which has to be round. */
export function axisOf(name: string, faces: Face[]): { axis: Vec; center: Vec } {
    const [first] = faces;
    if (!first || faces.some((face) => face.kind !== "round"))
        throw new CannotSolve(`${name} is cylindrical, so its faces have to be a hole's or a shaft's`);
    return { axis: first.axis!, center: first.center! };
}
