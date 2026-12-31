// What's typed into an analysis, as the mesher and the solver take it: models from before, mesh controls, and each kind
// of load and support, in the solver's units.
import { describe, expect, it } from "vitest";
import type { Materials } from "../src/yansys/api";
import type { Problem } from "../src/yansys/fea/deck";
import { shapeFrom } from "../src/yansys/fea/shape";
import { curveOf, stressAt, ticksTo } from "../src/yansys/curves";
import { freshName, modelFrom, removeItem, renamed, type Load, type Model, type Support } from "../src/yansys/model";
import { check, meshJob, meshKey, study } from "../src/yansys/resolve";

const PROPERTIES = {
    youngs_modulus: 70e9,
    poissons_ratio: 0.33,
    density: 2700,
    yield_strength: 276e6,
    ultimate_strength: 310e6,
    elongation: 0.12,
    thermal_expansion: 24e-6,
    conductivity: null,
};
const ALL: Materials = { library: [{ key: "al", name: "Aluminum", properties: PROPERTIES, source: "" }], cards: [] };

/** A box, 30 x 20 x 10 mm from the origin: its faces are -x, +x, -y, +y, -z, +z. */
const QUADS = [
    [0, 4, 6, 2],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 2, 3, 1],
    [4, 5, 7, 6],
] as const;
const BOX = shapeFrom({
    positions: new Float32Array(
        [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? 30 : 0, i & 2 ? 20 : 0, i & 4 ? 10 : 0]),
    ),
    indices: new Uint32Array(QUADS.flatMap(([a, b, c, d]) => [a, b, c, a, c, d])),
    faces: QUADS.map((_, i) => ({ first: 2 * i, count: 2 })),
});
const on = (...faces: number[]) => faces.map((face) => ({ face, area: 1, at: [0, 0, 0] as [number, number, number] }));

const MODEL = (more: Partial<Model> = {}): Model =>
    modelFrom({
        part: { file: 1, version: 1, path: "Box.step", configuration: "", body: 0 },
        material: { from: "library:al" },
        supports: [{ id: "s", name: "Fixed support", type: "fixed", faces: on(0) }],
        loads: [{ id: "f", name: "Force", type: "force", faces: on(1), x: "1" }],
        cases: [{ id: "c", name: "Case", type: "static", loads: [{ load: "f", factor: "1" }] }],
        ...more,
    });
/** What the solver's given of a load, twice over, or a support; or what's wrong with it. */
function solved(of: { load?: Partial<Load>; support?: Partial<Support> }, units: Model["units"] = "SI") {
    const model = MODEL({
        units,
        ...(of.load && {
            loads: [{ id: "f", name: "Load", faces: on(1), type: "force", ...of.load }],
            cases: [{ id: "c", name: "Case", type: "static", loads: [{ load: "f", factor: "2" }] }],
        }),
        ...(of.support && { supports: [{ id: "s", name: "Support", faces: on(0), type: "fixed", ...of.support }] }),
    });
    const { problems, problem } = study(model, ALL, []).cases.get("c")!;
    const made = problem?.(BOX) as Problem;
    return { problems, load: made?.loads[0], support: made?.supports[0] };
}

describe("a model from before", () => {
    it("has its finer faces as face sizings, once", () => {
        const old = { size: "4", curvature: 8, faces: [{ faces: on(2), size: "1.5" }] };
        const model = modelFrom({ mesh: old });
        expect(model.controls).toMatchObject([{ name: "Face sizing", type: "face", size: "1.5", faces: on(2) }]);
        expect(model.mesh).toEqual({ size: "4", curvature: 8 });
        expect(modelFrom(model as unknown as Record<string, unknown>).controls).toHaveLength(1);
    });
});

describe("names", () => {
    it("follow the type, until someone gives one", () => {
        const all = [{ name: "Force" }, { name: "Force 2" }, { name: "MEOP" }];
        expect(freshName("Force", all)).toBe("Force 3");
        expect(renamed(all[1]!, "Force", "Pressure", all)).toBe("Pressure");
        expect(renamed(all[2]!, "Force", "Pressure", all)).toBe("MEOP");
    });
});

describe("loads", () => {
    it("are in the solver's units, times their factor", () => {
        expect(solved({ load: { type: "remote_force", x: "1 kN", px: "50 mm" } }).load).toMatchObject({
            force: [2000, 0, 0],
            at: [50, 10, 5], // the rest of its place is its faces' own middle
        });
        const { load: fluid } = solved({ load: { type: "hydrostatic", density: "1", level: "50 mm", axis: "-z" } });
        expect(fluid).toMatchObject({ type: "hydrostatic", up: [0, 0, 1], level: 50 });
        expect((fluid as { gradient: number }).gradient).toBeCloseTo(2 * 9.80665e-6, 10); // MPa/mm of water, twice
        // Gravity pulling up: what's below the surface is above it.
        expect(solved({ load: { type: "hydrostatic", density: "1", level: "5 mm", axis: "+z" } }).load).toMatchObject({
            up: [0, 0, -1],
            level: -5,
        });
        const { load: spun } = solved({ load: { type: "rotation", z: "600", px: "15" } });
        expect(spun).toMatchObject({ center: [15, 0, 0], faces: [] });
        expect((spun as { velocity: number[] }).velocity[2]).toBeCloseTo(2 * 20 * Math.PI, 6); // rpm
        expect(
            (solved({ load: { type: "mass", magnitude: "1.5 kg" } }).load as { mass: number } | undefined)?.mass,
        ).toBe(
            undefined, // a mass alone doesn't push
        );
        const { load: weight } = solved({ load: { type: "gravity", axis: "-y" } });
        expect((weight as { acceleration: number[] }).acceleration[1]).toBeCloseTo(2 * 9806.65, 3);
    });

    it("say what's missing, by the field's own name", () => {
        const wrong = (load: Partial<Load>) => solved({ load }).problems.join("\n");
        expect(wrong({ type: "hydrostatic", level: "5" })).toContain("Load: Fluid density:");
        expect(wrong({ type: "rotation", z: "50 Hz" })).toContain("use rpm or rad/s, not Hz");
        expect(wrong({ type: "force" })).toContain("say how much");
        expect(wrong({ type: "pressure", magnitude: "1", faces: [] })).toContain("pick its faces");
    });

    it("that push nothing are left out of a modal load case, and masses aren't", () => {
        const model = MODEL({
            loads: [
                { id: "f", name: "Force", type: "force", faces: on(1), x: "1" },
                { id: "m", name: "Distributed mass", type: "mass", faces: on(1), magnitude: "2 kg" },
            ],
            cases: [
                {
                    id: "c",
                    name: "Modal",
                    type: "modal",
                    loads: [
                        { load: "f", factor: "1" },
                        { load: "m", factor: "1" },
                    ],
                },
            ],
        });
        const { problems, problem } = study(model, ALL, []).cases.get("c")!;
        expect(problems).toEqual([]);
        expect(problem!(BOX).loads).toEqual([{ name: "Distributed mass", type: "mass", faces: [1], mass: 2e-3 }]);
    });
});

describe("supports", () => {
    it("are in the solver's units", () => {
        const { support: remote } = solved({ support: { type: "remote", x: "1", ry: "90" } });
        expect(remote).toMatchObject({ by: [1, null, null], at: [0, 10, 5] });
        expect((remote as { turn: (number | null)[] }).turn[1]).toBeCloseTo(Math.PI / 2, 9);
        expect(
            (solved({ support: { type: "elastic", stiffness: "10" } }).support as { stiffness: number }).stiffness,
        ).toBeCloseTo(10, 9);
    });

    it("say what's missing", () => {
        const wrong = (support: Partial<Support>) => solved({ support }).problems.join("\n");
        expect(wrong({ type: "remote" })).toContain("set at least one component");
        expect(wrong({ type: "cylindrical" })).toContain("fix at least one direction");
        expect(wrong({ type: "elastic", stiffness: "0" })).toContain("more than 0");
    });
});

describe("the mesh's controls", () => {
    const controls: Model["controls"] = [
        { id: "a", name: "Face sizing", type: "face", faces: on(1), size: "2" },
        { id: "b", name: "Edge sizing", type: "edge", faces: on(1, 5), divisions: 12 },
        { id: "c", name: "Refinement", type: "refinement", faces: on(5), level: 2 },
        { id: "d", name: "Sphere", type: "body", faces: [], px: "15", radius: "4", size: "0.5" },
    ];
    const job = (model: Model, finer?: number) => meshJob(model, study(model, ALL, []).book, BOX, finer);

    it("are put together, face by face", () => {
        const made = job(MODEL({ controls, mesh: { size: "5", curvature: 16 } }));
        expect(made.size).toBeCloseTo(5, 9);
        expect(made.faces.get(1)).toMatchObject({ divisions: 12 });
        expect(made.faces.get(1)!.size).toBeCloseTo(2, 9);
        expect(made.faces.get(5)).toMatchObject({ divisions: 12, level: 2 });
        expect(made.spheres[0]!.at[0]).toBeCloseTo(15, 9);
        const finer = job(MODEL({ controls, mesh: { size: "5", curvature: 16 } }), 0.5);
        expect(finer.size).toBeCloseTo(2.5, 9);
        expect(finer.faces.get(1)!.divisions).toBe(24);
    });

    it("make a result old, and only when the mesh is another", () => {
        const model = MODEL({ mesh: { size: "5", curvature: 16 } });
        const key = (of: Model) => study(of, ALL, []).cases.get("c")!.key;
        const refined = { ...model, controls };
        expect(key(refined)).not.toBe(key(model));
        expect(key(removeItem({ ...model, controls: [controls[0]!] }, "controls", "a"))).toBe(key(model));
        expect(key({ ...refined, controls: controls.map((one) => ({ ...one, note: "Why" })) })).toBe(key(refined));
        expect(meshKey(refined, job(refined))).not.toBe(meshKey(model, job(model)));
    });

    it("can't take out a face a load or a support is on", () => {
        const model = MODEL({ controls: [{ id: "x", name: "Suppress faces", type: "suppress", faces: on(1) }] });
        const [problem] = study(model, ALL, []).cases.get("c")!.problems;
        expect(problem).toBe("Force: face 2 is suppressed in the mesh");
    });
});

describe("a stress-strain curve", () => {
    it("is Ramberg-Osgood's, through the yield strength at 0.2% offset, and the ultimate", () => {
        const curve = curveOf(PROPERTIES)!;
        expect(curve.approximate).toBe(true);
        const [yields, ultimate] = curve.marks;
        expect(yields!.strain).toBeCloseTo(276e6 / 70e9 + 0.002, 9);
        expect(ultimate!.strain).toBeCloseTo(310e6 / 70e9 + 0.12, 9);
        expect(stressAt(curve, yields!.strain)! / 276e6).toBeCloseTo(1, 2);
        expect(stressAt(curve, 0.001)! / (70e9 * 0.001)).toBeCloseTo(1, 1); // Hooke's, at the start
        expect(stressAt(curve, 0.5)).toBeNull();
    });
    it("stops at yield where the card says no more, and isn't there without one", () => {
        expect(curveOf({ ...PROPERTIES, elongation: null })).toMatchObject({ approximate: false });
        expect(curveOf({ ...PROPERTIES, elongation: null })!.points.at(-1)![1]).toBe(276e6);
        expect(curveOf({ ...PROPERTIES, yield_strength: null })).toBeNull();
    });
    it("has round numbers on its axes", () => {
        expect(ticksTo(310)).toEqual([0, 100, 200, 300, 400]);
        expect(ticksTo(1, 4)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    });
});

it("a requirement on a modal load case reads its first frequency", () => {
    const model = MODEL({ cases: [{ id: "c", name: "Modal", type: "modal", loads: [] }] });
    const { key } = study(model, ALL, []).cases.get("c")!;
    const all = study(model, ALL, [{ case: "c", inputs: key, values: { first_frequency: 107 }, mesh: {} } as never]);
    const requirement = {
        id: "r",
        name: "R",
        text: "",
        check: { type: "result" as const, case: "c", measure: "first_frequency" },
        op: ">=" as const,
        limit: "80 Hz",
    };
    expect(check(requirement, all).met).toBe(true);
    expect(check({ ...requirement, limit: "120 Hz" }, all).met).toBe(false);
});
