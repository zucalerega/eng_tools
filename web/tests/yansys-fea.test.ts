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
import { elementCount, nodeCount, nodesOf, qualityOf, type Mesh } from "../src/yansys/fea/mesh";
import { fieldsFrom, measure, principals, vonMises } from "../src/yansys/fea/results";
import { rematch, faceRef, shapeFrom, suggestedSize, type Shape, type Vec } from "../src/yansys/fea/shape";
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

const STEEL: MaterialProperties = {
    youngs_modulus: 200e9,
    poissons_ratio: 0.3,
    density: 7850,
    yield_strength: 250e6,
    ultimate_strength: 400e6,
    thermal_expansion: 12e-6,
    conductivity: null,
};
const solved = { modulus: 200e3, poisson: 0.3, density: 7.85e-9, expansion: 12e-6 };

const meshed = (shape: Shape, size: number, curvature = 0): Promise<Mesh> =>
    runMesher({ shape, size, curvature, faceSizes: new Float64Array(shape.faces.length) });

async function solve(mesh: Mesh, problem: Partial<Problem>) {
    const deck = deckOf(mesh, { type: "static", material: solved, supports: [], loads: [], modes: 3, ...problem });
    const { frd, dat } = await runCcx(deck.text);
    const type = problem.type ?? "static";
    const fields = fieldsFrom(type, mesh, frd, dat, deck.applied);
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
        expect(qualityOf(mesh).volume).toBeCloseTo(10_000, 3);
        expect(qualityOf(mesh).worst).toBeGreaterThan(0.1);
        for (let i = 0; i < mesh.boundary.length; i += 9) {
            const x = mesh.nodes[3 * mesh.boundary[i + 3]!]!;
            if (mesh.boundary[i] === 0) expect(x).toBeCloseTo(0, 6);
            if (mesh.boundary[i] === 1) expect(x).toBeCloseTo(100, 6);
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

    it("moves as far as it's told to", async () => {
        const { values } = await solve(mesh, {
            supports: [fixed(0), { name: "Push", type: "displacement", faces: [1], by: [null, null, 0.5] }],
        });
        near(values.max_displacement, 0.5e-3, 0.02);
        // What one end's pushed with, the other pushes back.
        expect(Math.abs(values.reaction_z as number)).toBeLessThan(1);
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
        const mesh = await runMesher({
            shape: { positions: part.positions, indices: part.indices, faceOf: part.faceOf },
            size: 8,
            faceSizes: new Float64Array(4),
            curvature: 12,
        });
        // With straight sides, a 12-sided one's: 4% under.
        expect(qualityOf(mesh).volume / part.volume).toBeCloseTo(1, 2);
        expect(qualityOf(mesh).worst).toBeGreaterThan(0.05);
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
