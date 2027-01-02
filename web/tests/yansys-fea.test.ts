// Yansys's analysis, end to end: a part meshed and solved with the kernels the browser runs, against what hand
// calculations say.
import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import {
    deckOf,
    forcesOf,
    looseness,
    rulesOf,
    type Problem,
    type SolvedLoad,
    type SolvedSupport,
} from "../src/yansys/fea/deck";
import { canSolve, kernelsFrom, runCcx, runMesher } from "../src/yansys/fea/kernels";
import { answer, type Solution } from "../src/yansys/fea/run";
import {
    elementCount,
    kindsOf,
    nodeCount,
    nodesOf,
    qualityOf,
    samplesOf,
    sideCount,
    sideFace,
    sideNodes,
    wholeVolume,
    type Mesh,
    type MeshJob,
} from "../src/yansys/fea/mesh";
import { fieldsFrom, measure, principals, vonMises } from "../src/yansys/fea/results";
import { rematch, faceRef, shapeFrom, suggestedSize, type Shape, type Vec } from "../src/yansys/fea/shape";
import { materialAt } from "../src/yansys/cards";
import type { MaterialProperties } from "../src/yansys/model";

beforeAll(() => {
    kernelsFrom(async (kernel) => (await readFile(`src/yansys/kernels/${kernel}.wasm`)).buffer as ArrayBuffer);
});

/** A box from the origin: its faces are -x, +x, -y, +y, -z, +z, in that order. */
function box([x, y, z]: Vec, at: Vec = [0, 0, 0]): Shape {
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [
        at[0] + (i & 1 ? x : 0),
        at[1] + (i & 2 ? y : 0),
        at[2] + (i & 4 ? z : 0),
    ]);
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

/** A tube along z: its bore, outside, bottom, and top, in that order. */
function tube(inner: number, outer: number, length: number, around = 48): Shape {
    const positions: number[] = [];
    for (let i = 0; i < around; i++) {
        const angle = (2 * Math.PI * i) / around;
        for (const [r, z] of [
            [inner, 0],
            [inner, length],
            [outer, 0],
            [outer, length],
        ] as const)
            positions.push(r * Math.cos(angle), r * Math.sin(angle), z);
    }
    const quad = (a: number, b: number, c: number, d: number) => [a, b, c, a, c, d];
    const sides: number[][] = [[], [], [], []];
    for (let i = 0; i < around; i++) {
        const [p, q] = [4 * i, 4 * ((i + 1) % around)];
        sides[0]!.push(...quad(p, p + 1, q + 1, q));
        sides[1]!.push(...quad(p + 2, q + 2, q + 3, p + 3));
        sides[2]!.push(...quad(p, q, q + 2, p + 2));
        sides[3]!.push(...quad(p + 1, p + 3, q + 3, q + 1));
    }
    return shapeFrom({
        positions: new Float32Array(positions),
        indices: new Uint32Array(sides.flat()),
        faces: sides.map((_, i) => ({ first: 2 * around * i, count: 2 * around })),
    });
}

/** An outline in x and z, drawn out along y. Its faces are the outline's sides, in order, then its ends. Every corner has
 * to be in sight of the first. */
function extruded(outline: readonly (readonly [number, number])[], depth: number): Shape {
    const n = outline.length;
    const fan = Array.from({ length: n - 2 }, (_, i) => [0, i + 1, i + 2] as const);
    const faces = [
        ...outline.map((_, i) => {
            const j = (i + 1) % n;
            return [i, j + n, j, i, i + n, j + n];
        }),
        fan.flat(),
        fan.flatMap(([a, b, c]) => [a + n, c + n, b + n]),
    ];
    let first = 0;
    return shapeFrom({
        positions: new Float32Array([0, depth].flatMap((y) => outline.flatMap(([x, z]) => [x, y, z]))),
        indices: new Uint32Array(faces.flat()),
        faces: faces.map((one) => {
            const count = one.length / 3;
            first += count;
            return { first: first - count, count };
        }),
    });
}

/** A block on a wider one, 20 mm wide and high, drawn out 20 mm: its section along z changes on the way. */
const stepped = (): Shape =>
    extruded(
        [
            [0, 0],
            [20, 0],
            [20, 10],
            [10, 10],
            [10, 20],
            [0, 20],
        ],
        20,
    );

/** A plate 40 x 40 x 6 mm with a 4 mm hole through its middle: its bore, its four sides as one face, bottom, and top. */
function drilled(): Shape {
    const around = 32;
    const positions: number[] = [];
    for (let i = 0; i < around; i++) {
        const [x, y] = [Math.cos((2 * Math.PI * i) / around), Math.sin((2 * Math.PI * i) / around)];
        const out = 20 / Math.max(Math.abs(x), Math.abs(y));
        for (const r of [2, out]) positions.push(r * x, r * y, 0, r * x, r * y, 6);
    }
    const quad = (a: number, b: number, c: number, d: number) => [a, b, c, a, c, d];
    const sides: number[][] = [[], [], [], []];
    for (let i = 0; i < around; i++) {
        const [p, q] = [4 * i, 4 * ((i + 1) % around)];
        sides[0]!.push(...quad(p, p + 1, q + 1, q));
        sides[1]!.push(...quad(p + 2, q + 2, q + 3, p + 3));
        sides[2]!.push(...quad(p, q, q + 2, p + 2));
        sides[3]!.push(...quad(p + 1, p + 3, q + 3, q + 1));
    }
    return shapeFrom({
        positions: new Float32Array(positions),
        indices: new Uint32Array(sides.flat()),
        faces: sides.map((_, i) => ({ first: 2 * around * i, count: 2 * around })),
    });
}

const STEEL: MaterialProperties = {
    youngs_modulus: 200e9,
    poissons_ratio: 0.3,
    density: 7850,
    yield_strength: 250e6,
    ultimate_strength: 400e6,
    elongation: 0.2,
    thermal_expansion: 12e-6,
    conductivity: null,
};
const solved = { modulus: 200e3, poisson: 0.3, density: 7.85e-9, expansion: 12e-6 };

const meshed = (shape: Shape, size: number, curvature = 0, more: Partial<MeshJob> = {}): Promise<Mesh> =>
    runMesher({ shape, size, curvature, method: "tetrahedra", ...more });

async function solve(mesh: Mesh, problem: Partial<Problem>) {
    const deck = deckOf(mesh, { type: "static", material: solved, supports: [], loads: [], modes: 3, ...problem });
    const { frd, dat } = await runCcx(deck.text);
    const type = problem.type ?? "static";
    const fields = fieldsFrom(type, mesh, frd, dat, deck);
    return { fields, deck, values: measure(type, mesh, fields, deck.held, STEEL) };
}

const fixed = (...faces: number[]): SolvedSupport => ({ name: "Fixed", type: "fixed", faces });
const near = (value: unknown, wanted: number, share: number) =>
    expect(Math.abs((value as number) / wanted - 1), `${String(value)} against ${wanted}`).toBeLessThan(share);

const total = (forces: Float64Array): Vec => {
    const sum: Vec = [0, 0, 0];
    forces.forEach((force, i) => (sum[i % 3]! += force));
    return sum;
};

describe("a cantilever, 100 x 10 x 10 mm of steel", () => {
    const shape = box([100, 10, 10]);
    let mesh: Mesh;
    beforeAll(async () => {
        mesh = await meshed(shape, 4);
    });

    it("is meshed whole, with every face's triangles on it", () => {
        expect(wholeVolume(mesh)).toBeCloseTo(10_000, 3);
        expect(qualityOf(mesh).min).toBeGreaterThan(0.03);
        for (let i = 0; i < sideCount(mesh); i++) {
            const x = mesh.nodes[3 * sideNodes(mesh, i)[0]!]!;
            if (sideFace(mesh, i) === 0) expect(x).toBeCloseTo(0, 6);
            if (sideFace(mesh, i) === 1) expect(x).toBeCloseTo(100, 6);
        }
    });

    it("bends as beam theory says, and its support pushes back as hard as it's pushed", async () => {
        const { values } = await solve(mesh, {
            supports: [fixed(0)],
            loads: [{ name: "Tip", type: "force", faces: [1], force: [0, 0, -1000] }],
        });
        near(values.max_displacement, 2.0e-3, 0.01); // PL³/3EI = 2.000 mm, and 0.6% more in shear
        near(values.reaction_z, 1000, 1e-3);
        expect(Math.abs(values.reaction_x as number)).toBeLessThan(0.5);
        expect(values.max_von_mises as number).toBeGreaterThan(550e6); // 6PL/bh² = 600 MPa at the wall
        expect(values.max_von_mises_away as number).toBeLessThan(values.max_von_mises as number);
        near(values.yield_factor, 250e6 / (values.max_von_mises as number), 1e-6);
    });

    it("rings at beam theory's first frequency", async () => {
        const { values, fields } = await solve(mesh, { type: "modal", supports: [fixed(0)], modes: 4 });
        near(values.first_frequency, 815.4, 0.01); // 1.8751² / 2π · √(EI / ρAL⁴)
        expect(fields.modes).toHaveLength(4);
        expect(fields.modes[0]!.factor).toBe(fields.frequencies![0]);
    });

    it("buckles at Euler's load", async () => {
        const { values } = await solve(mesh, {
            type: "buckling",
            supports: [fixed(0)],
            loads: [{ name: "Squeeze", type: "force", faces: [1], force: [-10_000, 0, 0] }],
        });
        near(values.buckling_factor, 4.112, 0.015); // π²EI / 4L² = 41.1 kN
    });

    it("stretches evenly when pulled on frictionless faces: F/A, with nothing at the corners", async () => {
        const { values, fields } = await solve(mesh, {
            supports: [
                { name: "x", type: "frictionless", faces: [0] },
                { name: "y", type: "frictionless", faces: [2] },
                { name: "z", type: "frictionless", faces: [4] },
            ],
            loads: [{ name: "Pull", type: "pressure", faces: [1], pressure: -100 }],
        });
        near(values.max_von_mises, 100e6, 1e-4);
        near(values.max_principal, 100e6, 1e-4);
        near(
            fields.modes[0]!.displacement.reduce((a, b) => Math.max(a, b), 0),
            0.05,
            1e-4,
        ); // FL/AE
    });

    it("grows when it's hot, and pushes when it can't", async () => {
        const hot: SolvedLoad = { name: "Hot", type: "temperature", faces: [], change: 100 };
        const free: SolvedSupport[] = [0, 2, 4].map((face) => ({ name: "", type: "frictionless", faces: [face] }));
        const loose = await solve(mesh, { supports: free, loads: [hot] });
        near(
            loose.fields.modes[0]!.displacement.reduce((a, b) => Math.max(a, b), 0),
            0.12,
            1e-3,
        ); // αΔTL
        expect(loose.values.max_von_mises as number).toBeLessThan(1e5);
        const stuck = await solve(mesh, {
            supports: [...free, { name: "", type: "frictionless", faces: [1] }],
            loads: [hot],
        });
        near(stuck.values.max_von_mises, 240e6, 1e-3); // EαΔT
    });

    it("shrinks and pulls by its properties at the temperature it's at", async () => {
        // 24 µm/m·K from 20 °C to -180 °C is 4.8 mm/m shorter; held, that's 80 GPa of it.
        const cold = materialAt(
            {
                ...STEEL,
                tables: {
                    youngs_modulus: [
                        [93.15, 80e9],
                        [293.15, 70e9],
                    ],
                    thermal_expansion: [
                        [93.15, 24e-6],
                        [293.15, 30e-6],
                    ],
                },
            },
            93.15,
        );
        const { values } = await solve(mesh, {
            material: { ...solved, modulus: cold.youngs_modulus / 1e6, expansion: cold.thermal_expansion! },
            supports: [0, 1, 2, 4].map((face) => ({ name: "", type: "frictionless", faces: [face] })),
            loads: [{ name: "Chill", type: "temperature", faces: [], change: -200 }],
        });
        near(values.max_von_mises, 80e9 * 24e-6 * 200, 1e-3);
    });

    it("moves as far as it's told to", async () => {
        const { values } = await solve(mesh, {
            supports: [fixed(0), { name: "Push", type: "displacement", faces: [1], by: [null, null, 0.5] }],
        });
        near(values.max_displacement, 0.5e-3, 0.02);
        // What one end's pushed with, the other pushes back.
        expect(Math.abs(values.reaction_z as number)).toBeLessThan(1);
    });
});

describe("supports and loads, against what's known of each", () => {
    const beam = box([100, 10, 10]);
    const block = box([30, 20, 10]);
    const rails = (...faces: number[]): SolvedSupport[] =>
        faces.map((face) => ({ name: "", type: "frictionless", faces: [face] }));
    const most = (all: Float32Array) => all.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    let mesh: Mesh;
    let solid: Mesh;
    beforeAll(async () => {
        [mesh, solid] = await Promise.all([meshed(beam, 4), meshed(block, 4)]);
    });

    it("a remote displacement turns a beam's end: Eθc/L, and θL/2 at its tip", async () => {
        const { values, fields } = await solve(mesh, {
            supports: [
                fixed(0),
                {
                    name: "",
                    type: "remote",
                    faces: [1],
                    at: [100, 5, 5],
                    by: [null, null, null],
                    turn: [null, 0.01, null],
                },
            ],
        });
        near(values.max_displacement, 0.5e-3, 0.02);
        const top = [...nodesOf(mesh, new Set([5]))].filter((node) => Math.abs(mesh.nodes[3 * node]! - 50) < 25);
        const worst = top.map((node) => Math.max(...principals(fields.stress!, node).map(Math.abs)));
        near(worst.reduce((a, b) => a + b, 0) / worst.length, 100, 0.01);
    });

    it("an elastic support gives by p/k", async () => {
        const { values, fields } = await solve(solid, {
            supports: [...rails(0, 2), { name: "", type: "elastic", faces: [4], stiffness: 10 }],
            loads: [{ name: "", type: "pressure", faces: [5], pressure: 1 }],
        });
        near(most(fields.modes[0]!.displacement), 0.1 + (1 * 10) / 200e3, 0.002);
        near(values.reaction_z, 600, 0.005);
    });

    it("a block bounces on an elastic support at √(kA/m)", async () => {
        const { values } = await solve(solid, {
            type: "modal",
            supports: [...rails(0, 2), { name: "", type: "elastic", faces: [4], stiffness: 10 }],
        });
        near(values.first_frequency, Math.sqrt((10 * 600) / (7.85e-9 * 6000)) / 2 / Math.PI, 0.005);
    });

    it("a compression only support pushes, and lets what's pulled lift off", async () => {
        const run = async (loads: SolvedLoad[]) => {
            const supports = [...rails(0, 2), { name: "Table", type: "compression" as const, faces: [4] }];
            const problem: Problem = { type: "static", material: solved, supports, loads, modes: 1 };
            const made = await answer({ solve: { mesh: solid, problem, material: STEEL } }, () => undefined);
            return made.answer as Solution;
        };
        const press: SolvedLoad = { name: "", type: "force", faces: [5], force: [0, 0, -600] };
        near((await run([press])).values.reaction_z, 600, 0.005);
        // 600 N, moved 10 mm along x by the moment: past its middle third, so one end's off the table.
        const tipped = await run([press, { name: "", type: "moment", faces: [5], moment: [0, 6000, 0] }]);
        near(tipped.values.reaction_z, 600, 0.005);
        const lifted = [...nodesOf(solid, new Set([4]))].filter(
            (node) => tipped.fields.modes[0]!.displacement[3 * node + 2]! > 1e-7,
        );
        expect(lifted.length).toBeGreaterThan(5);
        lifted.forEach((node) => expect(solid.nodes[3 * node]!).toBeLessThan(20));
        await expect(run([{ ...press, force: [0, 0, 600] }])).rejects.toThrow();
    });

    it("a spinning bar's pulled by ρω²L²/2 at its axis", async () => {
        const { values } = await solve(mesh, {
            supports: rails(0, 2, 4),
            loads: [{ name: "", type: "rotation", faces: [], velocity: [0, 0, 1000], center: [0, 0, 0] }],
        });
        near(values.max_principal, 39.25e6, 0.02);
        near(values.reaction_x, -7.85e-9 * 1e4 * 1e6 * 50, 0.002); // mω²L/2
    });

    it("a mass on a beam's end lowers how fast it rings", async () => {
        const { values } = await solve(mesh, {
            type: "modal",
            supports: [fixed(0)],
            loads: [{ name: "", type: "mass", faces: [1], mass: 1e-3 }],
        });
        near(values.first_frequency, 111.5, 0.015); // √(3EI / L³(M + 0.236 m)) / 2π
    });

    it("a mass weighs, and drags as the part's sped up", async () => {
        const { values } = await solve(mesh, {
            supports: [fixed(0)],
            loads: [
                { name: "", type: "mass", faces: [1], mass: 1e-3 },
                { name: "", type: "acceleration", faces: [], acceleration: [0, 0, 9806.65] },
            ],
        });
        near(values.reaction_z, (1e-3 + 7.85e-5) * 9806.65, 1e-3);
    });
});

describe("a load worked out at the nodes", () => {
    it("adds up to what was asked for, whatever kind it is", async () => {
        const mesh = await meshed(box([30, 20, 10]), 5);
        const force = (load: SolvedLoad) => forcesOf(mesh, [load], 7.85e-9);
        const about = (forces: Float64Array, at: Vec): Vec => {
            const sum: Vec = [0, 0, 0];
            for (let i = 0; i < nodeCount(mesh); i++) {
                const [x, y, z] = [0, 1, 2].map((k) => mesh.nodes[3 * i + k]! - at[k]!) as Vec;
                const [fx, fy, fz] = [0, 1, 2].map((k) => forces[3 * i + k]!) as Vec;
                sum[0] += y * fz - z * fy;
                sum[1] += z * fx - x * fz;
                sum[2] += x * fy - y * fx;
            }
            return sum;
        };
        const close = (found: Vec, wanted: Vec) => found.forEach((x, k) => expect(x).toBeCloseTo(wanted[k]!, 5));
        close(total(force({ name: "", type: "force", faces: [1], force: [1, 2, 3] })), [1, 2, 3]);
        close(total(force({ name: "", type: "push", faces: [5], force: 50 })), [0, 0, -50]);
        close(total(force({ name: "", type: "pressure", faces: [1], pressure: 2 })), [-400, 0, 0]);
        // Standing on Earth: its weight, down.
        const weight = 7.85e-9 * 6000 * 9806.65;
        close(total(force({ name: "", type: "acceleration", faces: [], acceleration: [0, 0, 9806.65] })), [
            0,
            0,
            -weight,
        ]);
        // A fluid 12 deep at the bottom of a 10 tall face: γ times the depth of its middle, times its area.
        const fluid = { name: "", type: "hydrostatic" as const, faces: [0], gradient: 0.01, up: [0, 0, 1] as Vec };
        close(total(force({ ...fluid, level: 12 })), [14, 0, 0]);
        close(total(force({ ...fluid, level: -1 })), [0, 0, 0]);
        const far = force({ name: "", type: "remote_force", faces: [1], force: [10, -20, 30], at: [80, 5, -40] });
        close(total(far), [10, -20, 30]);
        close(about(far, [80, 5, -40]), [0, 0, 0]);
        // Turned faster and faster about z: each bit is dragged by how far it is from the axis.
        const spun = force({ name: "", type: "spin", faces: [], acceleration: [0, 0, 1e6], center: [0, 0, 0] });
        close(total(spun), [7.85e-9 * 6000 * 1e6 * 10, -7.85e-9 * 6000 * 1e6 * 15, 0]);
        const twist = force({ name: "", type: "moment", faces: [1], moment: [100, 20, -30] });
        close(total(twist), [0, 0, 0]);
        close(about(twist, [7, 8, 9]), [100, 20, -30]);
    });

    it("a bearing load presses one side of a hole, and adds up", async () => {
        const mesh = await meshed(tube(5, 10, 10), 2, 16);
        const forces = forcesOf(mesh, [{ name: "Pin", type: "bearing", faces: [0], force: [100, 0, 0] }], 0);
        const sum = total(forces);
        expect(sum[0]).toBeCloseTo(100, 3);
        expect(Math.abs(sum[1])).toBeLessThan(1e-9);
        for (let i = 0; i < nodeCount(mesh); i++)
            if (mesh.nodes[3 * i]! < -2) expect(Math.abs(forces[3 * i]!)).toBeLessThan(0.05);
    });

    it("says what can't be", async () => {
        const mesh = await meshed(tube(5, 10, 10), 3, 12);
        const force = (load: SolvedLoad) => () => forcesOf(mesh, [load], 0);
        expect(force({ name: "Push", type: "push", faces: [0], force: 1 })).toThrow("face every way");
        expect(force({ name: "Gone", type: "pressure", faces: [99], pressure: 1 })).toThrow("pick its faces again");
    });
});

describe("a pressurized tube", () => {
    it("has Lamé's hoop stress at its bore, held only by frictionless ends and what keeps it from drifting", async () => {
        const shape = tube(20, 30, 20, 96);
        expect(shape.faces[0]).toMatchObject({ kind: "round", inside: true });
        expect(shape.faces[0]!.radius).toBeCloseTo(20, 4);
        const { axis, center } = shape.faces[1]!;
        const mesh = await meshed(shape, 4, 48);
        const { values, fields } = await solve(mesh, {
            supports: [
                { name: "Ends", type: "frictionless", faces: [2, 3] },
                {
                    name: "Spin",
                    type: "cylindrical",
                    faces: [1],
                    axis: axis!,
                    center: center!,
                    radial: false,
                    axial: false,
                    tangential: true,
                },
            ],
            loads: [{ name: "P", type: "pressure", faces: [0], pressure: 10 }],
        });
        const bore = [...nodesOf(mesh, new Set([0]))].map((node) => principals(fields.stress!, node)[0]);
        near(bore.reduce((a, b) => a + b, 0) / bore.length, 26, 0.005); // p(b² + a²)/(b² - a²)
        near(values.max_principal, 26e6, 0.06); // its worst node: less as the mesh gets finer (1.8% at 60,000 nodes)
        near(values.min_principal, -10e6, 0.12); // the pressure itself, at the bore
    }, 60_000);
});

describe("a tube, its mesh as coarse as 12 elements around", () => {
    it("is as round as the part, not an octagon", async () => {
        const part = tube(5, 10, 80, 96);
        const mesh = await meshed(part, 8, 12);
        // With straight sides, a 12-sided one's: 4% under.
        expect(wholeVolume(mesh) / part.volume).toBeCloseTo(1, 2);
        expect(qualityOf(mesh).min).toBeGreaterThan(0.02);
    });
});

describe("supports", () => {
    it("that leave a part loose are refused, saying which way", async () => {
        const mesh = await meshed(box([30, 20, 10]), 6);
        const loose = (...supports: SolvedSupport[]) => looseness(mesh, rulesOf(mesh, supports));
        expect(loose(fixed(0))).toBeNull();
        expect(loose({ name: "", type: "frictionless", faces: [4] })).toBe(
            "Nothing stops the part moving along x, along y or around z: add a support",
        );
        expect(loose({ name: "", type: "frictionless", faces: [0, 2, 4] })).toBeNull();
        expect(() =>
            deckOf(mesh, { type: "static", material: solved, supports: [fixed(0)], loads: [], modes: 1 }),
        ).toThrow("It has no loads");
    });

    it("on the same nodes are put together, and refused where they can't both be", async () => {
        const mesh = await meshed(box([30, 20, 10]), 6);
        const rules = rulesOf(mesh, [fixed(0), { name: "", type: "frictionless", faces: [2] }]);
        for (const own of rules.values()) expect(own.length === 3 || own.length === 1).toBe(true);
        expect(() =>
            rulesOf(mesh, [fixed(0), { name: "", type: "displacement", faces: [2], by: [null, 0.1, null] }]),
        ).toThrow("move the same place differently");
    });
});

describe("the next version of a part", () => {
    it("keeps a load on the face it was put on, and drops it where that's gone", () => {
        const [old, now] = [box([30, 20, 10]), box([30, 20, 10.02])];
        expect(rematch([faceRef(old, 1)], now)).toMatchObject({ found: [{ face: 1 }], lost: [] });
        const longer = box([45, 20, 10]);
        expect(rematch([faceRef(old, 1), faceRef(old, 0)], longer)).toMatchObject({
            found: [{ face: 0 }],
            lost: [{ face: 1 }],
        });
    });
});

it("works out principal stresses and von Mises", () => {
    const stress = Float32Array.of(80, 20, 0, 40, 0, 0);
    expect(principals(stress, 0)[0]).toBeCloseTo(100, 3);
    expect(principals(stress, 0)[1]).toBeCloseTo(0, 3);
    expect(vonMises(Float32Array.of(0, 0, 0, 10, 0, 0), 0)).toBeCloseTo(17.3205, 3);
    expect(principals(Float32Array.of(5, 5, 5, 0, 0, 0), 0)).toEqual([5, 5]);
});

it("suggests a size that suits the part", async () => {
    const shape = box([100, 50, 2]);
    const mesh = await meshed(shape, suggestedSize(shape));
    expect(elementCount(mesh)).toBeGreaterThan(1000);
    expect(elementCount(mesh)).toBeLessThan(60_000);
});

it("knows this computer can solve", () => expect(canSolve()).toBe(true));

it("says a part whose surface isn't closed can't be meshed", async () => {
    const whole = box([10, 10, 10]);
    const open = { ...whole, indices: whole.indices.slice(0, 30), faceOf: whole.faceOf.slice(0, 30) };
    await expect(meshed(open, 3)).rejects.toThrow("isn't closed (4 open edges)");
});

/** What anyone can check of a mesh: it's closed, its elements fill what its outside bounds, and each face is as big as
 * the part's. */
function sound(mesh: Mesh, shape: Shape) {
    const [flux, areas]: [Vec, number[]] = [[0, 0, 0], shape.faces.map(() => 0)];
    let inside = 0;
    for (let i = 0; i < sideCount(mesh); i++)
        for (const { at, area } of samplesOf(mesh, i).samples) {
            area.forEach((x, k) => (flux[k]! += x));
            inside += (at[0] * area[0] + at[1] * area[1] + at[2] * area[2]) / 3;
            areas[sideFace(mesh, i)]! += Math.hypot(...area);
        }
    expect(Math.hypot(...flux)).toBeLessThan(1e-6);
    expect(inside / wholeVolume(mesh)).toBeCloseTo(1, 9);
    expect(qualityOf(mesh, "jacobian").max).toBeLessThan(100);
    return areas;
}

describe("meshing", () => {
    const beam = box([100, 10, 10]);
    const tip: SolvedLoad = { name: "Tip", type: "force", faces: [1], force: [0, 0, -1000] };

    it.each([
        ["quad_tri", false, "Hex20,Wedge15", 0.01],
        ["tri", false, "Wedge15", 0.01],
        ["quad", false, "Hex20", 0.01],
        ["quad", true, "Hex8", 0.03],
    ] as const)("sweeps a beam in %s (linear: %s), which bends as theory says", async (fan, linear, kinds, within) => {
        const mesh = await meshed(beam, linear ? 2 : 4, 0, { method: "sweep", fan, linear, source: 0 });
        expect(mesh.swept).toBe(true);
        const names = kindsOf(mesh).map(([name]) => name);
        expect(names.sort().join()).toBe(kinds);
        sound(mesh, beam).forEach((area, face) => expect(area).toBeCloseTo(beam.faces[face]!.area, 3));
        const { values } = await solve(mesh, { supports: [fixed(0)], loads: [tip] });
        near(values.max_displacement, 2.012e-3, within);
        near(values.reaction_z, 1000, 1e-3);
        const { values: rung } = await solve(mesh, { type: "modal", supports: [fixed(0)], modes: 2 });
        near(rung.first_frequency, 815.4, within);
    });

    it("sweeps what it can by itself, into as many layers as it's told, and says when it can't", async () => {
        const part = tube(5, 10, 40, 96);
        const mesh = await meshed(part, 3, 16, { method: "automatic", divisions: 7 });
        expect(mesh.swept).toBe(true);
        sound(mesh, part);
        const levels = new Set([...nodesOf(mesh, new Set([1]))].map((n) => mesh.nodes[3 * n + 2]!.toFixed(3)));
        expect(levels.size).toBe(15); // each layer's ends, and its middle
        expect(wholeVolume(mesh) / (Math.PI * 75 * 40)).toBeCloseTo(1, 2);
        const block = stepped();
        expect((await meshed(block, 4, 0, { method: "automatic", source: 0 })).swept).toBe(false);
        await expect(meshed(block, 4, 0, { method: "sweep", source: 0 })).rejects.toThrow(
            "can't be swept from that face",
        );
    });

    it("makes first-order tetrahedra of the same shape, with nodes at corners alone", async () => {
        const mesh = await meshed(beam, 4, 0, { linear: true });
        expect(kindsOf(mesh).map(([name]) => name)).toEqual(["Tet4"]);
        sound(mesh, beam);
        const { values } = await solve(mesh, { supports: [fixed(0)], loads: [tip] });
        expect(values.max_displacement as number).toBeLessThan(1.8e-3); // too stiff, as they are
        expect(values.max_displacement as number).toBeGreaterThan(1.0e-3);
    });

    it("is finer where it's asked to be: on a face, along its edges, in a sphere, and where the part's thin", async () => {
        const plate = box([60, 60, 4]);
        const edges = (mesh: Mesh, face: number) =>
            [...Array(sideCount(mesh)).keys()].filter((i) => sideFace(mesh, i) === face).length;
        const plain = await meshed(plate, 8);
        const on = (more: Partial<MeshJob>) => meshed(plate, 8, 0, more);
        const sized = await on({ faces: new Map([[5, { size: 2 }]]) });
        // An equilateral triangle of 2 mm is 1.73 mm²: about 2,100 on 3,600 mm².
        expect(edges(sized, 5)).toBeGreaterThan(1500);
        expect(edges(sized, 5)).toBeLessThan(3500);
        const refined = await on({ faces: new Map([[5, { level: 1 }]]) });
        expect(edges(refined, 5) / edges(plain, 5)).toBeGreaterThan(2.5);
        const cut = await on({ faces: new Map([[0, { divisions: 40 }]]) });
        const along = [...nodesOf(cut, new Set([0]))].filter((n) => Math.abs(cut.nodes[3 * n + 2]! - 4) < 1e-6);
        expect((along.length - 1) / 2).toBeGreaterThan(30); // each piece has a middle node too
        expect((along.length - 1) / 2).toBeLessThan(54);
        const ball = await on({ spheres: [{ at: [30, 30, 2], radius: 5, size: 1 }] });
        const within = (mesh: Mesh, r: number) =>
            [...Array(nodeCount(mesh)).keys()].filter(
                (n) => Math.hypot(mesh.nodes[3 * n]! - 30, mesh.nodes[3 * n + 1]! - 30) < r,
            ).length;
        expect(within(ball, 5)).toBeGreaterThan(10 * Math.max(1, within(plain, 5)));
        const thin = await on({ gap: 2 });
        expect(elementCount(thin)).toBeGreaterThan(3 * elementCount(plain));
        const slow = await on({ faces: new Map([[5, { size: 1 }]]), growth: 1.2 });
        const fast = await on({ faces: new Map([[5, { size: 1 }]]), growth: 2 });
        expect(elementCount(slow)).toBeGreaterThan(1.2 * elementCount(fast));
        for (const mesh of [plain, sized, refined, cut, ball, thin, slow, fast]) sound(mesh, plate);
    });

    it("takes a hole off, and closes the part over it; a face too small to matter goes by itself", async () => {
        const part = drilled();
        const off = await meshed(part, 5, 16, { faces: new Map([[0, { suppress: true }]]) });
        expect(wholeVolume(off)).toBeCloseTo(40 * 40 * 6, 2);
        expect([...off.became]).toEqual([1, 0, 0, 0]);
        const small = await meshed(part, 5, 16, { defeature: 5 });
        expect(small.became[0]).toBe(1);
        // Not where a load's on it, nor where it's bigger than the size to forget.
        const kept = await meshed(part, 5, 16, { defeature: 5, faces: new Map([[0, { keep: true }]]) });
        expect(kept.became[0]).toBe(0);
        expect((await meshed(part, 5, 16, { defeature: 3 })).became[0]).toBe(0);
        await expect(meshed(box([10, 10, 10]), 3, 0, { faces: new Map([[2, { suppress: true }]]) })).rejects.toThrow(
            "The part can't be closed over face 3",
        );
    });

    it("measures its elements as Ansys does", async () => {
        const mesh = await meshed(box([10, 10, 10]), 5, 0, { method: "sweep", fan: "quad", divisions: 2 });
        const by = (metric: "quality" | "aspect" | "jacobian" | "skewness") => qualityOf(mesh, metric);
        expect(by("quality").max).toBeLessThanOrEqual(1.0001);
        for (const one of ["quality", "aspect", "jacobian", "skewness"] as const) {
            const { of, min, max, average } = by(one);
            expect(of).toHaveLength(elementCount(mesh));
            expect(min).toBeLessThanOrEqual(average);
            expect(max).toBeGreaterThanOrEqual(average);
        }
        // One cube is as good as an element can be.
        const cube: Mesh = {
            ...mesh,
            nodes: Float64Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]),
            elements: Int32Array.from([0, 1, 2, 3, 4, 5, 6, 7]),
            starts: Int32Array.of(0, 8),
        };
        expect(qualityOf(cube).min).toBeCloseTo(1, 6);
        expect(qualityOf(cube, "aspect").max).toBeCloseTo(1, 6);
        expect(qualityOf(cube, "jacobian").max).toBeCloseTo(1, 6);
        expect(qualityOf(cube, "skewness").max).toBeCloseTo(0, 6);
    });
});

/** A plate of unit cubes, one thick: its faces are its bottom, then its top. */
function plateOf(along: number, across: number): Mesh {
    const node = (i: number, j: number, k: number) => k * (along + 1) * (across + 1) + j * (along + 1) + i;
    const nodes = new Float64Array(3 * node(0, 0, 2));
    for (let k = 0; k < 2; k++)
        for (let j = 0; j <= across; j++) for (let i = 0; i <= along; i++) nodes.set([i, j, k], 3 * node(i, j, k));
    const count = along * across;
    const elements = new Int32Array(8 * count);
    const boundary = new Int32Array(10 * 2 * count).fill(-1);
    for (let j = 0; j < across; j++)
        for (let i = 0; i < along; i++) {
            const element = j * along + i;
            const [bottom, top] = [0, 1].map((k) => [
                node(i, j, k),
                node(i + 1, j, k),
                node(i + 1, j + 1, k),
                node(i, j + 1, k),
            ]) as [number[], number[]];
            elements.set([...bottom, ...top], 8 * element);
            boundary.set([0, element, ...bottom.reverse()], 20 * element);
            boundary.set([1, element, ...top], 20 * element + 10);
        }
    return {
        nodes,
        elements,
        starts: Int32Array.from({ length: count + 1 }, (_, i) => 8 * i),
        boundary,
        became: new Int32Array(2),
        size: 1,
        swept: true,
        fallback: false,
    };
}

it("writes the deck of a mesh with more of everything than a function takes arguments", () => {
    const mesh = plateOf(400, 400);
    const { text } = deckOf(mesh, {
        type: "static",
        material: solved,
        supports: [fixed(0), { name: "Pad", type: "elastic", faces: [1], stiffness: 1 }],
        loads: [
            { name: "Shock", type: "acceleration", faces: [], acceleration: [1e3, 2e3, 3e3] },
            { name: "Lid", type: "mass", faces: [1], mass: 1 },
        ],
        modes: 1,
    });
    const rows = new Map<string, number>();
    let card = "";
    for (const line of text.split("\n"))
        if (line.startsWith("*")) card = line.split(",").slice(0, 2).join(",");
        else if (line) rows.set(card, (rows.get(card) ?? 0) + 1);
    const face = 401 * 401; // the nodes on either face
    expect(rows.get("*ELEMENT, TYPE=C3D8I")).toBe(400 * 400);
    expect(rows.get("*ELEMENT, TYPE=SPRINGA")).toBe(face);
    expect(rows.get("*ELEMENT, TYPE=MASS")).toBe(face);
    expect(rows.get("*BOUNDARY")).toBe(3 * face + face); // each fixed node each way, and each spring's far end
    expect(rows.get("*CLOAD")).toBe(3 * 2 * face);
});
