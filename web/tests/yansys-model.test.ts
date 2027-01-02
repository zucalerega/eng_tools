// What's typed into an analysis, as the mesher and the solver take it: models from before, mesh controls, and each kind
// of load and support, in the solver's units.
import { describe, expect, it } from "vitest";
import type { Materials } from "../src/yansys/api";
import type { Problem } from "../src/yansys/fea/deck";
import { shapeFrom } from "../src/yansys/fea/shape";
import { curveOf, stressAt, ticksTo } from "../src/yansys/curves";
import {
    copyItem,
    duplicateItem,
    freshName,
    modelFrom,
    nextCopyName,
    pasteItem,
    readClip,
    removeItem,
    renamed,
    toggleSuppressed,
    type Load,
    type MaterialProperties,
    type Model,
    type Support,
} from "../src/yansys/model";
import { COLORS, lookOf } from "../src/yansys/looks";
import { expansionOver, materialAt, materialOf, propertyAt } from "../src/yansys/cards";
import { heldToUltimate, readRows, withData, withValue, writeRows } from "../src/yansys/MaterialPanels";
import { strengthOf } from "../src/yansys/pictures";
import { check, materialSaid, meshJob, meshKey, study } from "../src/yansys/resolve";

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

/** Made up, with round numbers: colder is stiffer and stronger. */
const TABLED = {
    ...PROPERTIES,
    tables: {
        youngs_modulus: [
            [93.15, 80e9],
            [293.15, 70e9],
            [393.15, 60e9],
        ],
        yield_strength: [
            [193.15, 300e6],
            [293.15, 276e6],
        ],
        thermal_expansion: [
            [93.15, 20e-6],
            [293.15, 24e-6],
            [393.15, 25e-6],
        ],
    } as Record<string, [number, number][]>,
};
const COLD: Materials = { library: [{ key: "al", name: "Alloy", properties: TABLED, source: "" }], cards: [] };

describe("a material by temperature", () => {
    const at = (magnitude: string, more: Partial<Load> = {}, all = COLD, type: "static" | "modal" = "static") => {
        const model = MODEL({
            loads: [{ id: "t", name: "Chill", type: "temperature", faces: [], magnitude, ...more }],
            cases: [{ id: "c", name: "Case", type, loads: [{ load: "t", factor: "1" }] }],
        });
        const its = study(model, all, []);
        return { ...its.cases.get("c")!, study: its, one: model.cases[0]! };
    };

    it("is on a line between its table's rows, and isn't known outside them", () => {
        expect(propertyAt(TABLED, "youngs_modulus", 193.15)).toBeCloseTo(75e9, 0);
        expect(propertyAt(TABLED, "youngs_modulus", 93.15)).toBe(80e9);
        expect(propertyAt(TABLED, "youngs_modulus", 90)).toBeNull();
        expect(propertyAt(TABLED, "poissons_ratio", 90)).toBe(0.33); // no table: its one value
    });

    it("is known at its table's ends, whatever unit they're typed in", () => {
        expect(at("-180").problems).toEqual([]);
        expect(at("-292 degF").problems).toEqual([]); // -180 °C
        expect(at("120").problems).toEqual([]);
    });

    it("grows by its mean expansions from 20 °C, whatever it's measured from", () => {
        expect(expansionOver(TABLED, 293.15, 93.15)).toBeCloseTo(20e-6, 12);
        const [cold, warm] = [20e-6 * -200, 25e-6 * 100]; // each strain from 20 °C
        expect(expansionOver(TABLED, 93.15, 393.15)! * 300).toBeCloseTo((warm - cold) / (1 + cold), 12);
        expect(expansionOver(PROPERTIES, 93.15, 393.15)).toBe(24e-6);
    });

    it("is what a load case with a thermal condition is solved with", () => {
        const { problems, problem, temperature, material, study: its, one } = at("-100");
        expect(problems).toEqual([]);
        expect(temperature).toBeCloseTo(173.15, 9);
        const made = problem!(BOX).material;
        expect(made.modulus).toBeCloseTo(76e3, 6);
        expect(made.expansion).toBeCloseTo(21.6e-6, 12);
        expect(material!.yield_strength).toBeNull(); // its table stops at -80 °C
        expect(strengthOf(its, one)).toBeNull();
        expect(at("-80").material!.yield_strength).toBeCloseTo(300e6, 3);
        expect(strengthOf(at("-80").study, one)).toBeCloseTo(300, 6);
        expect(materialSaid(at("-80").study, one)).toContain("Material at −80 °C: Young's modulus 75 GPa");
    });

    it("is at 20 °C without one, table or not, so a table alone makes no result old", () => {
        const key = (all: Materials) => study(MODEL(), all, []).cases.get("c")!;
        expect(key(COLD).key).toBe(key(ALL).key);
        expect(key(COLD).temperature).toBeNull();
        expect(at("-100").key).not.toBe(at("-90").key);
    });

    it("is colder with nothing pulled, where a thermal condition's reference is its own temperature", () => {
        const { problem, problems } = at("-100", { reference: "-100" });
        expect(problems).toEqual([]);
        const made = problem!(BOX);
        expect(made.loads).toMatchObject([{ change: 0 }]);
        expect(made.material.modulus).toBeCloseTo(76e3, 6);
    });

    it("rings by its modulus there, in a modal load case", () => {
        const { problem, problems } = at("-100", {}, COLD, "modal");
        expect(problems).toEqual([]);
        expect(problem!(BOX).material.modulus).toBeCloseTo(76e3, 6);
    });

    it("says what isn't known there, and what's taken as at 20 °C", () => {
        expect(at("-190").problems.join()).toContain(
            "Alloy's Young's modulus isn't known at −190 °C: its card has −180 °C to 120 °C. Type one in Material, or add it to the card",
        );
        expect(at("-300").problems.join()).toContain("below absolute zero");
        const cautions = at("-100").cautions.join("\n");
        expect(cautions).toContain("Alloy's tensile yield strength isn't known at −100 °C");
        expect(cautions).toContain("Poisson's ratio, tensile ultimate strength are taken as at 20 °C");
        expect(at("30", {}, ALL).cautions).toEqual([]); // near enough to 20 °C
        expect(at("-100", {}, ALL).cautions.join()).toContain("its card has no table");
    });

    it("is one value at every temperature where an analysis has its own", () => {
        const own = materialOf({ from: "library:al", overrides: { yield_strength: 250e6 } }, COLD)!;
        expect(own.changed).toEqual(["yield_strength"]);
        expect(own.properties.tables!.yield_strength).toBeUndefined();
        expect(materialAt(own.properties, 193.15)).toMatchObject({ yield_strength: 250e6, youngs_modulus: 75e9 });
    });

    it("is there for sheets, by name and temperature", () => {
        const cell = (text: string) => {
            const model = MODEL({ sheets: [{ id: "h", name: "S", cells: { A1: { text } } }] });
            const { book } = study(model, COLD, []);
            const found = book.cell(model.sheets[0]!, "A1");
            return found.error ?? (typeof found.value === "object" ? found.value.value : found.value);
        };
        expect(cell('=material("youngs_modulus", -100 °C)')).toBeCloseTo(76e9, 0);
        expect(cell('=material("youngs_modulus", 193.15 K)')).toBeCloseTo(75e9, 0);
        expect(cell("=material.youngs_modulus")).toBe(70e9);
        expect(cell('=material("youngs_modulus", 80 K)')).toContain("is known from −180 °C to 120 °C alone");
        expect(cell('=material("hardness", 80 K)')).toContain("no property called hardness");
        expect(cell('=material("youngs_modulus", 80 mm)')).toContain("a temperature");
    });

    it("is typed as rows, in the units shown", () => {
        const read = readRows("yield_strength", "20\t276\n-196, 330\n\n", "SI") as { rows: [number, number][] };
        expect(read.rows).toEqual([
            [77.15, 330e6],
            [293.15, 276e6],
        ]);
        expect(readRows("yield_strength", writeRows("yield_strength", read.rows, "US"), "US")).toEqual({
            rows: read.rows.map(([kelvin, value]) => [
                expect.closeTo(kelvin, 1),
                expect.closeTo(value, -3) as unknown as number,
            ]),
        });
        expect(readRows("yield_strength", "20 276\nhot 3", "SI")).toEqual({
            error: "Line 2: it takes a temperature and a value",
        });
        expect(readRows("yield_strength", "20 276\n20 277", "SI")).toEqual({ error: "A temperature's there twice" });
        const made = withData(PROPERTIES, "yield_strength", { rows: read.rows, source: " Tested " });
        expect(made).toMatchObject({ yield_strength: 276e6, sources: { yield_strength: "Tested" } });
        expect(withData(made, "yield_strength", { rows: null }).tables).toEqual({});
    });

    it("scales a table to a new value at 20 °C, and its source says so", () => {
        const card = {
            ...PROPERTIES,
            yield_strength: 240e6,
            ultimate_strength: 300e6,
            tables: {
                yield_strength: [
                    [77, 288e6],
                    [293.15, 240e6],
                    [500, 180e6],
                ],
                ultimate_strength: [
                    [77, 390e6],
                    [293.15, 300e6],
                    [500, 198e6],
                ],
            } as MaterialProperties["tables"],
            sources: { yield_strength: "Handbook, p. 3", ultimate_strength: "Handbook, p. 4", density: "p. 5" },
        };
        const once = withValue(card, "yield_strength", 270e6, "SI");
        expect(once.tables!.yield_strength!.map(([, value]) => value / 1e6)).toEqual([324, 270, 202.5]);
        expect(once.sources!.yield_strength).toBe("Scaled to 270 MPa at 20 °C. Handbook, p. 3");
        const twice = withValue(once, "yield_strength", 288e6, "SI");
        expect(twice.sources!.yield_strength).toBe("Scaled to 288 MPa at 20 °C. Handbook, p. 3");
        // Scaled apart, yield would pass ultimate when it's hot: it's held to it as the card's saved.
        const held = heldToUltimate(twice);
        expect(held.tables!.yield_strength!.map(([, value]) => value / 1e6)).toEqual([345.6, 288, 198]);
        expect(held.sources!.yield_strength).toBe(
            "Scaled to 288 MPa at 20 °C, and held to the ultimate strength. Handbook, p. 3",
        );
        expect(withValue(held, "yield_strength", 240e6, "SI").sources).toEqual({
            ...card.sources,
            yield_strength: "Scaled to 240 MPa at 20 °C. Handbook, p. 3",
        });
        expect(heldToUltimate(card)).toBe(card); // what wasn't scaled is as it was typed
        // A value with no table isn't its old source's; a blank one has no table either.
        expect(withValue(card, "density", 2800, "SI").sources).not.toHaveProperty("density");
        expect(withValue(card, "yield_strength", null, "SI").tables).not.toHaveProperty("yield_strength");
        expect(withValue(card, "yield_strength", 240e6, "SI")).toBe(card);
    });
});

describe("copy, paste, duplicate, and suppress", () => {
    it("increments copied names cleanly and doesn't auto-add pasted loads to load cases", () => {
        const all = [{ name: "Force" }, { name: "Force 2" }, { name: "Bolt 1" }, { name: "MEOP" }];
        expect(nextCopyName("Force", all)).toBe("Force 3");
        expect(nextCopyName("Force 2", all)).toBe("Force 3");
        expect(nextCopyName("Bolt 1", all)).toBe("Bolt 2");
        expect(nextCopyName("MEOP", all)).toBe("MEOP 2");

        const model = MODEL();
        const clip = copyItem(model, "loads", "f")!;
        expect(readClip(JSON.stringify(clip))).toEqual(clip);
        expect(readClip("not json")).toBeNull();
        expect(readClip(JSON.stringify({ yansys: 1, kind: "bogus", item: { id: "a", name: "b" } }))).toBeNull();

        const pasted = pasteItem(model, clip);
        expect(pasted.kind).toBe("loads");
        expect(pasted.id).not.toBe("f");
        expect(pasted.model.loads).toHaveLength(2);
        expect(pasted.model.loads[1]).toMatchObject({ id: pasted.id, name: "Force 2", x: "1" });
        // Pasted loads must not be automatically added to existing load cases.
        expect(pasted.model.cases[0]!.loads).toEqual([{ load: "f", factor: "1" }]);

        const dup = duplicateItem(pasted.model, "loads", pasted.id)!;
        expect(dup.model.loads).toHaveLength(3);
        expect(dup.model.loads[2]!.name).toBe("Force 3");
        expect(dup.model.cases[0]!.loads).toEqual([{ load: "f", factor: "1" }]);
    });

    it("skips suppressed mesh controls, supports, and loads, and restores the exact key when unsuppressed", () => {
        const model = MODEL({
            controls: [{ id: "m1", name: "Face sizing", type: "face", faces: on(2), size: "2" }],
            loads: [
                { id: "f", name: "Force", type: "force", faces: on(1), x: "1" },
                { id: "t", name: "Heat", type: "temperature", faces: [], magnitude: "80" },
            ],
            cases: [
                {
                    id: "c",
                    name: "Case",
                    type: "static",
                    loads: [
                        { load: "f", factor: "1" },
                        { load: "t", factor: "1" },
                    ],
                },
            ],
        });
        const base = study(model, ALL, []);
        const baseKey = base.cases.get("c")!.key;
        const baseMeshKey = meshKey(model, meshJob(model, base.book, BOX));

        // Suppressing a mesh control changes the mesh key and case key; unsuppressing restores both.
        const noControl = toggleSuppressed(model, "controls", "m1");
        const sNoControl = study(noControl, ALL, []);
        expect(meshJob(noControl, sNoControl.book, BOX).faces.size).toBe(0);
        expect(meshKey(noControl, meshJob(noControl, sNoControl.book, BOX))).not.toBe(baseMeshKey);
        expect(sNoControl.cases.get("c")!.key).not.toBe(baseKey);
        const restoredControl = toggleSuppressed(noControl, "controls", "m1");
        expect(study(restoredControl, ALL, []).cases.get("c")!.key).toBe(baseKey);
        expect(restoredControl.controls[0]).not.toHaveProperty("suppressed");

        // Suppressing a load skips it (including thermal loads) while keeping it ticked in the load case.
        const noTemp = toggleSuppressed(model, "loads", "t");
        const sNoTemp = study(noTemp, ALL, []);
        expect(sNoTemp.cases.get("c")!.temperature).toBeNull();
        expect(noTemp.cases[0]!.loads).toHaveLength(2);
        expect(sNoTemp.cases.get("c")!.key).not.toBe(baseKey);
        expect(study(toggleSuppressed(noTemp, "loads", "t"), ALL, []).cases.get("c")!.key).toBe(baseKey);

        // Suppressing a support leaves the static case missing a support; unsuppressing restores the exact key.
        const noSupport = toggleSuppressed(model, "supports", "s");
        const sNoSupport = study(noSupport, ALL, []);
        expect(sNoSupport.cases.get("c")!.problems).toContain("Add a support");
        expect(study(toggleSuppressed(noSupport, "supports", "s"), ALL, []).cases.get("c")!.key).toBe(baseKey);

        // Suppressing a "Suppress faces" mesh control re-allows loads on that face.
        const withSuppressFaces = MODEL({
            controls: [{ id: "sf", name: "Suppress faces", type: "suppress", faces: on(1) }],
        });
        expect(study(withSuppressFaces, ALL, []).cases.get("c")!.problems).toContain(
            "Force: face 2 is suppressed in the mesh",
        );
        expect(study(toggleSuppressed(withSuppressFaces, "controls", "sf"), ALL, []).cases.get("c")!.problems).toEqual(
            [],
        );

        // Look: unselected suppressed items are hidden; selected ones show in gray without arrows.
        const noForce = toggleSuppressed(model, "loads", "f");
        const sNoForce = study(noForce, ALL, []);
        expect(lookOf(sNoForce, BOX, { kind: "part" }).faces.has(1)).toBe(false);
        expect(lookOf(sNoForce, BOX, { kind: "part" }).arrows).toHaveLength(0);
        const selectedLook = lookOf(sNoForce, BOX, { kind: "load", id: "f" });
        expect(selectedLook.faces.get(1)).toBe(COLORS.gone);
        expect(selectedLook.arrows).toHaveLength(0);
    });
});
