// Yansys's examples (the demo's, server/src/yjsp_server/demo/analyses), solved as a browser does: they're on the faces
// they say, nothing in them is left to fix, and they come to what their own hand calculations and notes say.
import { readdir, readFile } from "node:fs/promises";
import { beforeAll, expect, it } from "vitest";
import { bodiesOfCad, readCadFile, wasmFrom } from "../src/vault/caliper/step";
import type { CaseResult, Materials } from "../src/yansys/api";
import { kernelsFrom } from "../src/yansys/fea/kernels";
import { answer, type Solution } from "../src/yansys/fea/run";
import type { Mesh } from "../src/yansys/fea/mesh";
import { faceRef, shapeFrom } from "../src/yansys/fea/shape";
import { modelFrom, type FaceRef, type Model } from "../src/yansys/model";
import { check, meshJob, study } from "../src/yansys/resolve";

const DEMO = "../server/src/yjsp_server/demo";
beforeAll(() => {
    const bytes = async (path: string) => (await readFile(path)).buffer as ArrayBuffer;
    wasmFrom(() => bytes("node_modules/occt-import-js/dist/occt-import-js.wasm"));
    kernelsFrom((kernel) => bytes(`src/yansys/kernels/${kernel}.wasm`));
});

const card = (key: string, name: string, yields: number, ultimate: number) => ({
    key,
    name,
    source: "",
    properties: {
        youngs_modulus: key === "al-7075-t6" ? 71.7e9 : 68.9e9,
        poissons_ratio: 0.33,
        density: 2700,
        yield_strength: yields,
        ultimate_strength: ultimate,
        thermal_expansion: 23.6e-6,
        conductivity: 167,
        elongation: 0.12,
    },
});
const ALL: Materials = {
    library: [card("al-6061-t6", "6061", 276e6, 310e6), card("al-7075-t6", "7075", 503e6, 572e6)],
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
async function solve(slug: string, material?: string) {
    const { model: read, shape } = await example(slug);
    const model = material ? { ...read, material: { from: material } } : read;
    for (const ref of [...model.supports, ...model.loads, ...model.controls].flatMap((one): FaceRef[] => one.faces)) {
        const there = faceRef(shape, ref.face);
        expect(ref.area / there.area).toBeCloseTo(1, 4);
        ref.at.forEach((at, k) => expect(at).toBeCloseTo(there.at[k]!, 2));
    }
    const first = study(model, ALL, []);
    const mesh = (await answer({ mesh: meshJob(model, first.book, shape) }, () => undefined)).answer as Mesh;
    const kept: CaseResult[] = [];
    for (const one of model.cases) {
        const { problems, problem, key } = first.cases.get(one.id)!;
        expect(problems).toEqual([]);
        const material = first.material!.properties;
        const made = (await answer({ solve: { mesh, problem: problem!(shape), material } }, () => undefined))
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
        "regulator-housing.json",
        "valve-bracket.json",
    ]);
});

it("the valve's bracket misses its margin in 6061, and has it in 7075, as its note says", async () => {
    expect(met(await solve("valve-bracket"))).toEqual([false, true, true]);
    expect(met(await solve("valve-bracket", "library:al-7075-t6"))).toEqual([true, true, true]);
}, 120_000);

it("the regulator's housing holds, and agrees with Lamé", async () => {
    expect(met(await solve("regulator-housing"))).toEqual([true, true, true, null]);
}, 120_000);

it("the airbrake's pushrod holds, and agrees with Euler", async () => {
    expect(met(await solve("airbrake-pushrod"))).toEqual([true, true, true]);
}, 120_000);
