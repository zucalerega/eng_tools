// Yansys's examples (the demo's, server/src/yjsp_server/demo/analyses), solved as a browser does: they're on the faces
// they say, nothing in them is left to fix, and they come to what their own hand calculations and notes say.
import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { beforeAll, expect, it } from "vitest";
import { bodiesOfCad, readCadFile, wasmFrom } from "../src/vault/caliper/step";
import type { CaseResult, Materials } from "../src/yansys/api";
import { kernelsFrom } from "../src/yansys/fea/kernels";
import { answer, type Solution } from "../src/yansys/fea/run";
import type { Mesh } from "../src/yansys/fea/mesh";
import { faceRef, shapeFrom } from "../src/yansys/fea/shape";
import { modelFrom, type FaceRef, type Model } from "../src/yansys/model";
import { assumedOf, check, meshJob, solvedOf, study } from "../src/yansys/resolve";

const DEMO = "../server/src/yjsp_server/demo";
beforeAll(() => {
    const bytes = async (path: string) => (await readFile(path)).buffer as ArrayBuffer;
    wasmFrom(() => bytes("node_modules/occt-import-js/dist/occt-import-js.wasm"));
    kernelsFrom((kernel) => bytes(`src/yansys/kernels/${kernel}.wasm`));
});

const ALL: Materials = {
    library: JSON.parse(readFileSync("../server/src/yjsp_server/yansys/library.json", "utf8")) as Materials["library"],
    cards: [],
};

async function example(slug: string) {
    const read = JSON.parse(await readFile(`${DEMO}/analyses/${slug}.json`, "utf8")) as { part: string; model: object };
    const model: Model = modelFrom({
        ...read.model,
        part: { file: 1, version: 1, path: read.part, configuration: "", body: 0 },
    });
    const file = await readCadFile(await readFile(`${DEMO}/files/${read.part.split("/").at(-1)}`), "step", "fine");
    return { model, shape: shapeFrom(bodiesOfCad(file)[0]!) };
}

/** Every load case solved, and each requirement's verdict: true, false, or null where it's someone's to say. */
async function solve(slug: string, change: Partial<Model> = {}) {
    const { model: read, shape } = await example(slug);
    const model = { ...read, ...change };
    const on = [...model.supports, ...model.loads, ...model.controls].flatMap((one): FaceRef[] => one.faces);
    for (const ref of [...on, ...(model.symmetry?.middle ? [model.symmetry.middle] : [])]) {
        const there = faceRef(shape, ref.face);
        expect(ref.area / there.area).toBeCloseTo(1, 4);
        ref.at.forEach((at, k) => expect(at).toBeCloseTo(there.at[k]!, 2));
    }
    const first = study(model, ALL, []);
    const piece = solvedOf(model, first.book, shape);
    const mesh = (await answer({ mesh: meshJob(model, first.book, piece) }, () => undefined)).answer as Mesh;
    const kept: CaseResult[] = [];
    for (const one of model.cases) {
        const { problems, problem, key } = first.cases.get(one.id)!;
        expect(problems).toEqual([]);
        const material = first.material!.properties;
        const made = (await answer({ solve: { mesh, problem: problem!(piece), material } }, () => undefined))
            .answer as Solution;
        kept.push({ case: one.id, inputs: key, values: made.values } as CaseResult);
    }
    const all = study(model, ALL, kept);
    const cells = Object.keys(model.sheets[0]!.cells).map((cell) => all.book.cell(model.sheets[0]!, cell));
    expect(cells.filter((cell) => cell.error)).toEqual([]);
    return Object.fromEntries(model.requirements.map((one) => [one.name, check(one, all)]));
}
const met = (all: Awaited<ReturnType<typeof solve>>) => Object.values(all).map((one) => one.met);

it("has a test for each", async () => {
    expect((await readdir(`${DEMO}/analyses`)).sort()).toEqual([
        "airbrake-pushrod.json",
        "fuel-tank-lid.json",
        "regulator-housing.json",
        "valve-bracket.json",
    ]);
});

it("the valve's bracket misses its margin in 6061, and has it in 7075, as its note says", async () => {
    expect(met(await solve("valve-bracket"))).toEqual([false, true, true]);
    expect(met(await solve("valve-bracket", { material: { from: "library:al-7075-t6" } }))).toEqual([true, true, true]);
}, 120_000);

it("the regulator's housing holds, and agrees with Lamé", async () => {
    expect(met(await solve("regulator-housing"))).toEqual([true, true, true, null]);
}, 120_000);

it("the airbrake's pushrod holds, and agrees with Euler", async () => {
    expect(met(await solve("airbrake-pushrod"))).toEqual([true, true, true]);
}, 120_000);

it("the fuel tank's lid holds, solved by an eighth of it", async () => {
    const eighth = await solve("fuel-tank-lid");
    expect(met(eighth)).toEqual([true, true, true]);
}, 120_000);

it("a piece says what it takes for granted of the rest of the part", async () => {
    const { model, shape } = await example("fuel-tank-lid");
    const said = (next: Partial<Model>) => {
        const now = { ...model, ...next };
        return assumedOf(now, solvedOf(now, study(now, ALL, []).book, shape)).map((one) => one.said);
    };
    expect(said({})).toEqual([]); // the bolts are around it all, and the pressure's over it all
    const [bolts] = model.supports;
    const bolt = (face: number) => ({
        ...bolts!,
        id: `b${face}`,
        name: `Bolt ${face}`,
        faces: bolts!.faces.filter((ref) => ref.face === face),
    });
    expect(said({ supports: [bolt(8), bolt(6)] })).toEqual([
        "Bolt 8 is on the kept piece alone, and is solved as if the rest of the part had it too",
        "Bolt 6 is on the part cut away, and is left out: the kept piece has to have its like",
    ]);
    // A fifth of eight bolts isn't a mirror's image of the next.
    expect(said({ symmetry: { ...model.symmetry!, count: 5 } })).toContain(
        "The part isn't the same on both sides of the cut, and this piece is solved as if it were",
    );
    expect(said({ symmetry: null })).toEqual([]);
}, 60_000);

it("an eighth of the lid comes to what all of it does", async () => {
    const { model } = await example("fuel-tank-lid");
    const outside = { face: 0, area: 6031.1689, at: [0, 0, 6] as [number, number, number] };
    const coarse = { mesh: { size: "9 mm", curvature: 8 }, cases: model.cases.slice(0, 1) };
    const eighth = await solve("fuel-tank-lid", coarse);
    const whole = await solve("fuel-tank-lid", {
        ...coarse,
        symmetry: null,
        // All of it needs holding from drifting, as the eighth's cuts do.
        supports: [
            ...model.supports,
            { id: "center", name: "Centered", type: "cylindrical", tangential: true, faces: [outside] },
        ],
    });
    expect(whole["LID-01"]!.value!.value / eighth["LID-01"]!.value!.value).toBeCloseTo(1, 1);
    // Its eight bolts push back with eight times what the eighth's one does.
    expect(eighth["LID-03"]!.value!.value).toBeCloseTo(0, 2);
    expect((whole["LID-03"]!.value!.value + 1) / 8).toBeCloseTo(1, 2);
}, 120_000);
