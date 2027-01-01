// A piece of a symmetric part, solved in place of the whole: the cut itself, and that the piece comes to what the whole
// part does.
import { readFile } from "node:fs/promises";
import { ShapeUtils, Vector2 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { cutShape, pieceOf, type Piece } from "../src/yansys/fea/cut";
import { deckOf, type Problem, type SolvedLoad, type SolvedSupport } from "../src/yansys/fea/deck";
import { kernelsFrom, runCcx, runMesher } from "../src/yansys/fea/kernels";
import { elementNodes, nodesOf, wholeVolume, type Mesh } from "../src/yansys/fea/mesh";
import { fieldsFrom, measure, vonMises } from "../src/yansys/fea/results";
import { sectioned, skinOf, type Skin } from "../src/yansys/fea/section";
import { add, corner, cross, norm, scale, shapeFrom, sub, type Shape, type Vec } from "../src/yansys/fea/shape";
import { centerOf, cutAway, onPiece, planesOf, type Cut } from "../src/yansys/fea/symmetry";

beforeAll(() => {
    kernelsFrom(async (kernel) => (await readFile(`src/yansys/kernels/${kernel}.wasm`)).buffer as ArrayBuffer);
});

/** A flat ring along z with holes around it, as a flange has: its bore, outside, bottom, top, and then each hole.
 * `skip` leaves holes out. Its flat faces' triangles are what CAD makes: nothing like the same on every side. */
function flange(holes: number, skip: number[] = []): Shape {
    const [bore, outer, at, hole, thick] = [20, 50, 36, 5, 10];
    const rounds = Array.from({ length: holes }, (_, i) => i)
        .filter((i) => !skip.includes(i))
        .map((i) => ({
            x: at * Math.cos((2 * Math.PI * i) / holes),
            y: at * Math.sin((2 * Math.PI * i) / holes),
            r: hole,
            n: 24,
        }));
    const circles = [{ x: 0, y: 0, r: bore, n: 72 }, { x: 0, y: 0, r: outer, n: 72 }, ...rounds];
    const positions: number[] = [];
    const rings = circles.map(({ x, y, r, n }) =>
        Array.from({ length: n }, (_, i) => {
            const angle = (2 * Math.PI * (i + 0.5)) / n;
            for (const z of [0, thick]) positions.push(x + r * Math.cos(angle), y + r * Math.sin(angle), z);
            return positions.length / 3 - 2;
        }),
    );
    const faces: number[][] = rings.map((ring, c) =>
        ring.flatMap((p, i) => {
            const q = ring[(i + 1) % ring.length]!;
            return c === 1 ? [p, q, q + 1, p, q + 1, p + 1] : [p, p + 1, q + 1, p, q + 1, q];
        }),
    );
    const flat = (ring: number[]) => ring.map((p) => new Vector2(positions[3 * p]!, positions[3 * p + 1]!));
    const [inner, edge, ...others] = rings as [number[], number[], ...number[][]];
    const order = [edge, inner, ...others].flat();
    const made = ShapeUtils.triangulateShape(flat(edge), [inner, ...others].map(flat));
    const bottom = made.flatMap(([a, b, c]) => [order[a!]!, order[c!]!, order[b!]!]);
    const top = made.flatMap(([a, b, c]) => [order[a!]! + 1, order[b!]! + 1, order[c!]! + 1]);
    faces.splice(2, 0, bottom, top);
    let first = 0;
    return shapeFrom({
        positions: new Float32Array(positions),
        indices: new Uint32Array(faces.flat()),
        faces: faces.map((one) => ({ first: (first += one.length / 3) - one.length / 3, count: one.length / 3 })),
    });
}
const [BORE, OUTSIDE, BOTTOM, TOP, FIRST_HOLE] = [0, 1, 2, 3, 4];

function box([x, y, z]: Vec): Shape {
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0]);
    const quads = [
        [0, 4, 6, 2],
        [1, 3, 7, 5],
        [0, 1, 5, 4],
        [2, 6, 7, 3],
        [0, 2, 3, 1],
        [4, 5, 7, 6],
    ] as const;
    return shapeFrom({
        positions: new Float32Array(corners),
        indices: new Uint32Array(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d])),
        faces: quads.map((_, i) => ({ first: 2 * i, count: 2 })),
    });
}

/** How many of a shape's sides only one triangle has: none, where it's closed. */
function openSides({ positions, indices }: Shape): number {
    const sides = new Set<string>();
    const name = (i: number) => positions.subarray(3 * i, 3 * i + 3).join();
    for (let t = 0; t < indices.length; t += 3)
        for (let k = 0; k < 3; k++) {
            const [a, b] = [name(indices[t + k]!), name(indices[t + ((k + 1) % 3)]!)];
            if (!sides.delete(`${b}|${a}`)) sides.add(`${a}|${b}`);
        }
    return sides.size;
}

const half = (axis: 0 | 1 | 2, keep: 1 | -1 = 1, at: number | null = null): Cut => ({ type: "half", axis, keep, at });
const sector = (count: number, more: Partial<Extract<Cut, { type: "sector" }>> = {}): Cut => ({
    type: "sector",
    axis: 2,
    count,
    middle: 0,
    through: null,
    center: [null, null, null],
    ...more,
});
const cut = (shape: Shape, how: Cut): Piece => pieceOf(shape, planesOf(how, shape));

const STEEL = { modulus: 200e3, poisson: 0.3, density: 7.85e-9, expansion: 12e-6 };
const CARD = {
    youngs_modulus: 200e9,
    poissons_ratio: 0.3,
    density: 7850,
    yield_strength: 250e6,
    ultimate_strength: 400e6,
    elongation: null,
    thermal_expansion: null,
    conductivity: null,
};
async function solve(shape: Shape, size: number, supports: SolvedSupport[], loads: SolvedLoad[]) {
    const mesh = await runMesher({ shape, size, curvature: 24, method: "tetrahedra" });
    const all: Problem = { type: "static", material: STEEL, supports, loads, modes: 3 };
    const deck = deckOf(mesh, "cut" in shape ? onPiece(shape, (shape as Piece).cut, all) : all);
    const { frd, dat } = await runCcx(deck.text);
    const fields = fieldsFrom("static", mesh, frd, dat, deck);
    return { mesh, deck, fields, values: measure("static", mesh, fields, deck.held, CARD) };
}
const near = (value: unknown, wanted: unknown, share: number) =>
    expect(Math.abs((value as number) / (wanted as number) - 1), `${String(value)} for ${String(wanted)}`).toBeLessThan(
        share,
    );
const applied = (forces: Float64Array, k: number) => forces.reduce((sum, x, i) => (i % 3 === k ? sum + x : sum), 0);

describe("cutting a part", () => {
    it("closes it again over the cut, and keeps its faces' numbers", () => {
        const whole = flange(8);
        for (const [how, share, caps] of [
            [half(0), 2, 4],
            [half(1, -1), 2, 4],
            [sector(8), 8, 2],
            [sector(8, { middle: Math.PI / 8 }), 8, 4],
            [sector(16, { middle: Math.PI / 16 }), 16, 3],
            [sector(4, { middle: 0.3 }), 4, 2],
            [sector(2), 2, 4],
        ] as const) {
            const piece = cut(whole, how);
            expect(openSides(piece)).toBe(0);
            near(piece.volume, whole.volume / share, 0.002);
            expect(piece.faces.length).toBe(whole.faces.length + piece.cut.caps.length);
            expect(piece.cut.caps.length).toBe(caps); // across the ring, each side of its bore, and of a hole in the way
        }
        const piece = cut(whole, sector(8));
        near(piece.faces[FIRST_HOLE]!.area, whole.faces[FIRST_HOLE]!.area, 1e-4); // all of the hole in its middle
        expect(piece.faces[FIRST_HOLE + 4]!.area).toBe(0);
        expect(piece.faces[BORE]!.kind).toBe("round");
    });

    it("turns the sector to a face, about the part's bore", () => {
        const whole = flange(8);
        expect(Math.hypot(...centerOf(whole, 2).slice(0, 2))).toBeLessThan(1e-3);
        const piece = cut(whole, sector(8, { through: FIRST_HOLE + 2 }));
        near(piece.faces[FIRST_HOLE + 2]!.area, whole.faces[FIRST_HOLE + 2]!.area, 1e-4);
        expect(() => cut(whole, sector(8, { through: BORE }))).toThrow("is on its axis");
    });

    it("knows whether the part's the same on both sides", () => {
        const whole = flange(8);
        expect(cut(whole, sector(8)).cut.mirrored).toBe(true);
        expect(cut(whole, sector(8, { middle: 0.2 })).cut.mirrored).toBe(false); // not at a bolt, nor between two
        expect(cut(whole, half(0, 1, 5)).cut.mirrored).toBe(false);
        expect(cut(flange(8, [3]), half(0)).cut.mirrored).toBe(false); // a hole missing on one side
        expect(cut(flange(5), half(1)).cut.mirrored).toBe(true);
        expect(cut(flange(5), half(0)).cut.mirrored).toBe(false);
    });

    it("leaves the part's own face be where the plane's along it, and says when it misses", () => {
        const block = box([10, 10, 10]);
        expect(() => cut(block, half(0, 1, 0))).toThrow("misses the part");
        expect(() => cut(block, half(0, 1, 10))).toThrow("leaves nothing");
        expect(cutShape(block, [{ at: [5, 5, 5], way: [1, 0, 0] }]).shape.volume).toBeCloseTo(500, 3);
    });

    it("refuses one that leaves the part in pieces", () => {
        // Above a flange's middle there's all of it; a slab beyond its bore, past the side, is two arcs' ends.
        const ring = flange(0);
        const planes = [
            { at: [0, 0, 0] as Vec, way: [0, 1, 0] as Vec },
            { at: [0, 15, 0] as Vec, way: [0, -1, 0] as Vec },
        ];
        expect(() => cutShape(ring, planes)).toThrow("more than one piece");
        expect(cutShape(ring, planes, true).shape.volume).toBeGreaterThan(0); // to look at, it's fine
    });
});

describe("a part whose triangles are what CAD makes of it", () => {
    it("is meshed from its own surface, flat triangles and all", async () => {
        const whole = flange(8);
        const thinnest = (t: number) => {
            const [a, b, c] = [0, 1, 2].map((k) => corner(whole.positions, whole.indices[3 * t + k]!)) as [
                Vec,
                Vec,
                Vec,
            ];
            return norm(cross(sub(b, a), sub(c, a)));
        };
        expect([...whole.faceOf].some((_, t) => thinnest(t) < 1e-4)).toBe(true); // three points along a line
        const mesh = await runMesher({ shape: whole, size: 8, curvature: 24, method: "tetrahedra" });
        expect(mesh.fallback).toBe(false);
        near(wholeVolume(mesh), whole.volume, 0.01);
    });
});

describe("a piece comes to what the whole part does", () => {
    it("half a cantilever, pushed down its middle", async () => {
        const whole = box([100, 10, 20]);
        const held: SolvedSupport[] = [{ name: "Wall", type: "fixed", faces: [0] }];
        const tip: SolvedLoad[] = [{ name: "Tip", type: "force", faces: [1], force: [0, 0, -1000] }];
        const [all, one] = await Promise.all([solve(whole, 4, held, tip), solve(cut(whole, half(1)), 4, held, tip)]);
        near(applied(one.deck.applied, 2), -500, 1e-6); // the whole part's load was typed
        near(one.values.max_displacement, all.values.max_displacement, 0.005);
        near(one.values.max_von_mises_away, all.values.max_von_mises_away, 0.03);
        near(one.values.reaction_z, 500, 1e-3);
    });

    it("an eighth of a bolted flange, pushed on by its bolts and by pressure", async () => {
        const whole = flange(8);
        const holes = Array.from({ length: 8 }, (_, i) => FIRST_HOLE + i);
        const held: SolvedSupport[] = [
            { name: "Bolts", type: "fixed", faces: holes },
            { name: "Face", type: "frictionless", faces: [BOTTOM] },
        ];
        const loads: SolvedLoad[] = [
            { name: "Bore", type: "pressure", faces: [BORE], pressure: 20 },
            { name: "Lid", type: "force", faces: [TOP], force: [0, 0, 8000] },
        ];
        const [all, one] = await Promise.all([
            solve(whole, 5, held, loads),
            solve(cut(whole, sector(8, { through: FIRST_HOLE + 1 })), 5, held, loads),
        ]);
        near(applied(one.deck.applied, 2), 1000, 1e-4);
        near(one.values.max_displacement, all.values.max_displacement, 0.02);
        near(one.values.max_von_mises, all.values.max_von_mises, 0.05);
        // Along a cut the ring's pulled around as it is inside: its faces aren't a support, so they aren't left out.
        const onCut = nodesOf(one.mesh, new Set([whole.faces.length]));
        expect([...onCut].some((node) => !one.deck.held[node] && vonMises(one.fields.stress!, node) > 1)).toBe(true);
    });

    it("its share of a remote force, a moment, a bearing load, and a mass", async () => {
        const whole = flange(8);
        const piece = cut(whole, half(1));
        const mesh: Mesh = await runMesher({ shape: piece, size: 6, curvature: 24, method: "tetrahedra" });
        near(wholeVolume(mesh), whole.volume / 2, 0.01);
        const on = (...loads: SolvedLoad[]) => {
            const all: Problem = {
                type: "static",
                material: STEEL,
                supports: [{ name: "Edge", type: "fixed", faces: [OUTSIDE] }],
                loads,
                modes: 1,
            };
            return deckOf(mesh, onPiece(piece, piece.cut, all)).applied;
        };
        const turning = (forces: Float64Array) => {
            let sum = 0; // about Y, through the flange's middle
            for (let i = 0; i < forces.length / 3; i++)
                sum += mesh.nodes[3 * i + 2]! * forces[3 * i]! - mesh.nodes[3 * i]! * forces[3 * i + 2]!;
            return sum;
        };
        near(turning(on({ name: "M", type: "moment", faces: [TOP], moment: [0, 9000, 0] })), 4500, 0.01);
        const offset = on({ name: "R", type: "remote_force", faces: [TOP], force: [0, 0, -100], at: [30, 0, 40] });
        near(applied(offset, 2), -50, 1e-3);
        near(turning(offset), 1500, 0.01);
        near(applied(on({ name: "B", type: "bearing", faces: [BORE], force: [400, 0, 0] }), 0), 200, 0.01);
        const shaken = on(
            { name: "Mass", type: "mass", faces: [TOP], mass: 1e-3 },
            { name: "Shock", type: "acceleration", faces: [], acceleration: [0, 0, 1e4] },
        );
        near(applied(shaken, 2), -(0.5e-3 * 1e4 + wholeVolume(mesh) * 7.85e-9 * 1e4), 0.01);
    });
});

describe("a mesh cut open", () => {
    /** Where a skin's corners are, and how much of its triangles is on the plane x = 7. */
    const read = (mesh: Mesh, { triangles, elements }: Skin) => {
        const node = (i: number): Vec => corner(mesh.nodes, i);
        const at = triangles.a.map((a, i) =>
            add(node(a), scale(sub(node(triangles.b[i]!), node(a)), triangles.to[i]!)),
        );
        let onPlane = 0;
        elements.forEach((_, t) => {
            const [a, b, c] = at.slice(3 * t, 3 * t + 3) as [Vec, Vec, Vec];
            if ([a, b, c].every(([x]) => Math.abs(x - 7) < 1e-6)) onPlane += norm(cross(sub(b, a), sub(c, a))) / 2;
        });
        return { at, onPlane };
    };
    it.each(["tetrahedra", "sweep"] as const)("shows all of its inside there, of %s", async (method) => {
        for (const linear of [false, true])
            for (const fan of ["tri", "quad"] as const) {
                const mesh = await runMesher({ shape: box([20, 10, 6]), size: 4, curvature: 0, method, fan, linear });
                const skin = skinOf(mesh);
                const open = sectioned(mesh, skin, { at: [7, 0, 0], way: [-1, 0, 0] });
                const { at, onPlane } = read(mesh, open);
                expect(onPlane).toBeCloseTo(60, 3);
                expect(Math.max(...at.map(([x]) => x))).toBeLessThan(7 + 1e-6);
                expect(open.triangles.a.length).toBe(3 * open.elements.length);
                expect(read(mesh, skin).onPlane).toBe(0);
                // Every corner on the cut is between two nodes of one element, so a result there is between theirs.
                open.triangles.a.forEach((a, i) => {
                    if (!open.triangles.to[i]) return;
                    const nodes = elementNodes(mesh, open.elements[Math.floor(i / 3)]!);
                    expect(nodes.includes(a) && nodes.includes(open.triangles.b[i]!)).toBe(true);
                });
            }
    });
});

describe("what isn't the same on both sides of the cut is refused", () => {
    const whole = flange(8);
    const piece = cut(whole, sector(8));
    const on = (supports: SolvedSupport[], loads: SolvedLoad[], of = piece) =>
        onPiece(of, of.cut, { type: "static", material: STEEL, supports, loads, modes: 1 });
    const wrong = "isn't the same on both sides of the cut: solve the whole part";

    it("loads that push across it", () => {
        expect(() => on([], [{ name: "Side", type: "force", faces: [TOP], force: [10, 0, 0] }])).toThrow(
            `Side ${wrong}`,
        );
        expect(() => on([], [{ name: "Twist", type: "moment", faces: [TOP], moment: [0, 0, 10] }])).toThrow(wrong);
        expect(() => on([], [{ name: "Shock", type: "acceleration", faces: [], acceleration: [1, 0, 0] }])).toThrow(
            wrong,
        );
        expect(() =>
            on([], [{ name: "Spin up", type: "spin", faces: [], acceleration: [0, 0, 9], center: [0, 0, 0] }]),
        ).toThrow(wrong);
        // About its axis, a steady turn pulls every sector out alike; about another, it doesn't.
        const turn = (center: Vec): SolvedLoad[] => [
            { name: "Turn", type: "rotation", faces: [], velocity: [0, 0, 100], center },
        ];
        expect(on([], turn([0, 0, 0])).loads).toHaveLength(1);
        expect(() => on([], turn([5, 0, 0]))).toThrow(wrong);
    });

    it("displacements that hold one side another way", () => {
        const by = (...ways: [number | null, number | null, number | null]): SolvedSupport[] => [
            { name: "Slide", type: "displacement", faces: [TOP], by: ways },
        ];
        expect(on(by(null, null, 0.1), []).supports).toHaveLength(3);
        expect(on(by(0, 0, 0), []).supports).toHaveLength(3);
        expect(() => on(by(0, null, 0), [])).toThrow(wrong); // free along Y, which isn't along either cut
        expect(() => on(by(0.1, 0, 0), [])).toThrow(wrong);
        const halved = cut(whole, half(0));
        expect(on(by(0, null, 0), [], halved).supports).toHaveLength(2);
        expect(() => on(by(0.1, null, 0), [], halved)).toThrow(wrong);
    });

    it("faces that are on both sides, and not alike", () => {
        const some: SolvedSupport[] = [
            { name: "Three bolts", type: "fixed", faces: [0, 1, 4].map((i) => FIRST_HOLE + i) },
        ];
        expect(() => on(some, [])).toThrow(`Three bolts ${wrong}`);
        // One bolt alone is every sector's, whichever way it's pushed along the cuts' middle.
        const one: SolvedLoad[] = [{ name: "Shear", type: "bearing", faces: [FIRST_HOLE], force: [100, 0, 0] }];
        expect(on([], one).loads[0]!.whole!.kept).toBeCloseTo(whole.faces[FIRST_HOLE]!.area, 1);
    });

    it("and what's only on the part cut away is the rest of it's", () => {
        const far: SolvedSupport = { name: "Far bolt", type: "fixed", faces: [FIRST_HOLE + 4] };
        expect(cutAway(piece, [far])).toEqual([far]);
        expect(on([far], []).supports.map((each) => each.name)).toEqual(["Symmetry", "Symmetry"]);
    });
});
