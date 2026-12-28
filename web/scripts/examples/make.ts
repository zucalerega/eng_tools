import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { fullflow, type RunRecord, type SweepDetail } from "../../src/fullflow/api";
import { fluidsOf } from "../../src/fullflow/fluids";
import { yorg } from "../../src/fullflow/inputs";
import { readNetwork, settle, type Network } from "../../src/fullflow/network";
import { keepRun, measuredPart, resultCsv, runSeries, runsApi, type RunResult } from "../../src/fullflow/runs";
import { spread } from "../../src/fullflow/segments";
import { withSolids } from "../../src/fullflow/solids";
import { gather } from "../../src/fullflow/supers";
import { axisOf, changesOf, partsNamed, settingsOf, stepped, sweepPoints } from "../../src/fullflow/sweeps";
import { unitLabel } from "../../src/fullflow/units";
import { unitOf } from "../../src/diagram/units";
import type { PartKind } from "../../src/systemModels";
import { EXAMPLES, type Example } from "./networks";

// Each example, run and written to a file of its own, for the server to hand out (server: fullflow/examples.py). What's
// only known as a network's made from one (its material's reference, its tests' ids in Yorg) has a stand-in:
// "example:material", and "example:<a file's name>".

const OUT = fileURLToPath(new URL("../../../server/src/yjsp_server/fullflow/examples/", import.meta.url));
const ASK = 500; // ms between asking how a run's going
const DIGITS = 6; // what the results are kept to: far more than they're good to

const wait = () => new Promise((resolve) => setTimeout(resolve, ASK));
const rounded = (value: number): number => Number(value.toPrecision(DIGITS));

interface File {
    file: string;
    name: string; // the test's, in Yorg
    csv: string;
}

type Kinds = Map<string, PartKind>;

export async function make(keys: string[]): Promise<void> {
    mkdirSync(OUT, { recursive: true });
    const catalog = await fullflow.catalog();
    const kinds: Kinds = withSolids(catalog.parts);
    const folders = await yorg.folders();
    const folder = folders.find((one) => one.name === "Examples made") ?? (await yorg.addFolder("Examples made", null));
    for (const example of EXAMPLES.filter((one) => keys.length === 0 || keys.includes(one.key))) {
        const made = await makeOne(example, kinds, folder.id);
        const zipped = gzipSync(JSON.stringify(made), { level: 9 });
        writeFileSync(`${OUT}${example.key}.json.gz`, zipped);
        console.log(`${example.key}: ${Math.round(zipped.length / 1024)} KB`);
    }
}

async function makeOne(example: Example, kinds: Kinds, folder: number): Promise<Record<string, unknown>> {
    const stands = new Map<string, string | number>(); // what each stand-in is, on this server
    if (example.material) {
        const { name, properties } = example.material;
        const had = (await fullflow.library()).entries.find((one) => one.name === name);
        const entry =
            had ??
            (await fullflow.addEntry({
                kind: "material",
                name,
                properties: properties as (typeof had & {})["properties"],
            }));
        stands.set("example:material", `user:${entry.id}`);
    }
    const fluids = fluidsOf(await fullflow.library());
    let network = settle(readNetwork(filled({ format: 1, ...example.network }, stands)), fluids, kinds);
    if (example.gather) {
        const gathered = gather(network, "", new Set(example.gather.ids));
        if (!gathered) {
            throw new Error(`${example.key}: nothing to gather`);
        }
        const { name } = example.gather;
        network = {
            ...gathered.network,
            supers: gathered.network.supers.map((one) => (one.id === gathered.id ? { ...one, name } : one)),
        };
    }
    const files: File[] = [];
    if (example.test) {
        const file = `${example.key}.test.csv`;
        const csv = await madeUpTest(network, example.test, kinds);
        const test = await yorg.upload(csv, example.test.name, folder);
        files.push({ file, name: example.test.name, csv });
        stands.set(`example:${file}`, test.id);
        const measured = { channel: example.test.channel, less: "", anchor: false, from: null, to: null };
        const config = { id: "t1", name: example.test.name, dataset: test.id, test: example.test.name, start: 0 };
        network = readNetwork({
            ...network,
            tests: [{ ...config, measured: { [example.test.measures]: measured }, follows: {} }],
            test: "t1",
        });
    }

    const { id, revision } = await fullflow.create({ name: example.name, folder_id: null, network });
    const ran = await run(network, kinds);
    const kept = await keepRun(
        { id, name: example.name, revision, folder, history: [] },
        network,
        kinds,
        ran.result,
        "new",
        ran.measured,
        ran.assumptions,
    );
    let file: string | null = null;
    if (kept.mode === "transient") {
        file = `${example.key}.run.csv`;
        const csv = trimmed(resultCsv(network, kinds, ran.result, { measured: ran.measured }));
        files.push({ file, name: kept.yorg_name, csv });
    }
    const sweep = example.sweep ? await swept(id, revision, network, example.sweep, kinds) : null;
    return {
        key: example.key,
        label: example.label,
        name: example.name,
        description: example.description,
        material: example.material ?? null,
        network: standing(network, stands),
        files,
        runs: [{ ...recordOf(kept), file }],
        sweep,
    };
}

/** A network run, and its result, once it's done. */
async function run(network: Network, kinds: Kinds) {
    const series = await runSeries(network, kinds);
    const started = await runsApi.start(network, series);
    for (;;) {
        await wait();
        const status = await runsApi.status(started.id);
        if (status.state === "failed") {
            throw new Error(status.message);
        }
        if (status.state === "done") {
            const { result }: { result: RunResult } = status;
            return { result, assumptions: started.assumptions, measured: measuredPart(network, kinds, series) };
        }
    }
}

/** A made-up test: the network run with what the test had in place of what the network guesses, and what one of its
 * sensors would have read of it, with noise (the same each time it's made). */
async function madeUpTest(network: Network, test: NonNullable<Example["test"]>, kinds: Kinds): Promise<string> {
    const changed = (part: string) =>
        Object.fromEntries(test.changes.filter(([of]) => of === part).map(([, key, value]) => [key, value]));
    const had = readNetwork({
        ...network,
        nodes: network.nodes.map((one) => ({
            ...one,
            settings: { ...one.settings, ...changed(one.id) },
        })),
        edges: network.edges.map((one) => ({
            ...one,
            settings: { ...one.settings, ...changed(one.id) },
        })),
    });
    const { result } = await run(had, kinds);
    const unit = unitOf("pressure", network.units.setup);
    const noise = normal(380); // one that starts near 0: a run compared with a test starts from its first reading
    const read = result.series[test.measures] ?? [];
    const rows = result.times.map((t, at) => {
        const value = (read[at] ?? 0) + test.noise * noise();
        return `${rounded(t)},${unit.fromSI(value).toFixed(1)}`;
    });
    return [`Time (s),${test.channel} (${unitLabel("pressure", network.units)})`, ...rows, ""].join("\n");
}

/** Normally spread numbers, one standard deviation at 1, always the same ones for a seed. */
function normal(seed: number): () => number {
    let state = seed;
    const even = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return (state + 0.5) / 2 ** 32;
    };
    return () => Math.sqrt(-2 * Math.log(even())) * Math.cos(2 * Math.PI * even());
}

/** One setting swept, as the web app's New sweep does it, and everything it came to. */
async function swept(
    id: number,
    revision: number,
    network: Network,
    asked: NonNullable<Example["sweep"]>,
    kinds: Kinds,
): Promise<Record<string, unknown>> {
    const fluids = fluidsOf(await fullflow.library());
    const setting = settingsOf(network, kinds, fluids).find(
        (one) => one.part === asked.where && one.key.endsWith(asked.key),
    );
    if (!setting) {
        throw new Error(`No ${asked.where}.${asked.key} to sweep`);
    }
    const axes = [axisOf(setting, stepped(asked.from, asked.to, asked.count).map(rounded))];
    const points = sweepPoints(axes, [setting], network.run.mode === "steady");
    const { number } = await fullflow.startSweep(id, {
        name: asked.name,
        kind: "sweep",
        revision,
        network: spread(network),
        series: await runSeries(network, kinds),
        anchors: [],
        setup: { format: 1, axes, points, parts: partsNamed(network) },
        points: changesOf(network, [setting], axes, points, kinds, fluids),
    });
    let sweep: SweepDetail;
    do {
        await wait();
        sweep = await fullflow.sweep(id, number);
    } while (sweep.state === "running");
    if (sweep.state !== "done") {
        throw new Error(`The sweep ${sweep.state}: ${sweep.message}`);
    }
    const traces: Record<string, Record<string, (number | null)[]>> = {};
    for (const name of sweep.names) {
        const read = await fullflow.sweepTraces(id, number, name);
        traces[name] = Object.fromEntries(
            Object.entries(read.traces).map(([point, values]) => [
                point,
                values.map((value) => (value === null ? null : rounded(value))),
            ]),
        );
    }
    const { name, kind, mode, length, setup, samples, assumptions, warnings, elapsed, names, records } = sweep;
    const about = { name, kind, mode, length, setup, points: sweep.points, samples, assumptions, warnings, elapsed };
    return { ...about, names, records, traces };
}

/** What a run's record says, less what's the server's that made it. */
function recordOf(kept: RunRecord) {
    const { mode, length, dt, rtol, yorg_name, values, notes, steps, elapsed, method, test_name, details } = kept;
    return { mode, length, dt, rtol, yorg_name, values, notes, steps, elapsed, method, test_name, details };
}

/** A CSV file's numbers, to the digits worth keeping. */
const trimmed = (csv: string): string =>
    csv
        .split("\n")
        .map((line, at) =>
            at === 0
                ? line
                : line
                      .split(",")
                      .map((cell) => (cell.trim() === "" || Number.isNaN(Number(cell)) ? cell : rounded(Number(cell))))
                      .join(","),
        )
        .join("\n");

/** A copy of something, with each stand-in filled in; and the other way about. */
function filled(value: unknown, stands: ReadonlyMap<string, string | number>): unknown {
    return replaced(value, (one) => (typeof one === "string" ? (stands.get(one) ?? one) : one));
}

function standing(network: Network, stands: ReadonlyMap<string, string | number>): unknown {
    const back = new Map([...stands].map(([stand, is]) => [is, stand]));
    const drawn = replaced(network, (one) => (typeof one === "string" ? (back.get(one) ?? one) : one));
    const { tests } = drawn as Network;
    return {
        ...(drawn as Network),
        tests: tests.map((one) => ({ ...one, dataset: one.dataset === null ? null : (back.get(one.dataset) ?? null) })),
    };
}

function replaced(value: unknown, by: (one: unknown) => unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((one) => replaced(one, by));
    }
    if (typeof value === "object" && value !== null) {
        return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, replaced(one, by)]));
    }
    return by(value);
}
