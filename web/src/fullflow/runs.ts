import { request } from "../api";
import { fullflow, type RunRecord } from "./api";
import { formatNumber } from "../diagram/units";
import type { PartKind, Quantity } from "../systemModels";
import { seriesOf, yorg, type Series } from "./inputs";
import { isEdge, partsOf, type Network } from "./network";
import { toShown, unitLabel } from "./units";

// Running a network on the server (server: fullflow/runs.py): its fluid parts, as its Properties say, with its values
// over time as series. A run's status says how it's going, and its result when it's done: each output's values by
// part.output, at its times. A steady run's last values are shown beside each part, and kept in the network's run
// history; a transient run's are written to its Yorg folder as a test (as a CSV file, through Yorg's API), and its
// history names the test. Any run's can be saved as a CSV file too.

export interface RunResult {
    times: number[];
    series: Record<string, (number | null)[]>;
    notes: string[];
    steps: number;
    elapsed: number;
}

export type RunStatus =
    | { state: "running"; elapsed: number; done: number; duration: number }
    | { state: "done"; elapsed: number; duration: number; result: RunResult }
    | { state: "failed"; elapsed: number; duration: number; message: string };

const BASE = "/api/fullflow";

export const runsApi = {
    start: (network: Network, series: Record<string, Series>) =>
        request<{ id: string }>("POST", `${BASE}/runs`, { network, series }),
    status: (id: string) => request<RunStatus>("GET", `${BASE}/runs/${id}`),
    stop: (id: string) => request<void>("DELETE", `${BASE}/runs/${id}`),
    script: (network: Network, series: Record<string, Series>) =>
        request<{ script: string }>("POST", `${BASE}/script`, { network, series }),
};

/** The series a run's sent: every value over time, Yorg's channels read from their tests; or, for its script, a channel
 * as one point (reading no test). */
export const runSeries = (network: Network, kinds: ReadonlyMap<string, PartKind>, channels = true) =>
    seriesOf(network, kinds, channels);

/** What a part's outputs are, in the order they're shown: a node's pressure and temperature, an edge's mass flow. */
function shownOutputs(kind: PartKind, edge: boolean): { key: string; quantity: Quantity; short: string }[] {
    const wanted = edge ? ["mass_flow"] : ["pressure", "temperature", "gas_temperature"];
    return kind.outputs
        .filter((one) => wanted.includes(one.key))
        .map((one) => ({
            key: one.key,
            quantity: one.quantity,
            short: one.key === "mass_flow" ? "ṁ" : one.key === "pressure" ? "P" : "T",
        }));
}

/** A steady run's values beside each part, by its id: "P 300 psig", "T 520 R", "ṁ 0.42 lbm/s". */
export function steadyLabels(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    result: RunResult,
): Map<string, string[]> {
    const labels = new Map<string, string[]>();
    const last = result.times.length - 1;
    for (const part of partsOf(network)) {
        const kind = kinds.get(part.type);
        if (!kind || last < 0) {
            continue;
        }
        const lines: string[] = [];
        for (const output of shownOutputs(kind, isEdge(part))) {
            const value = result.series[`${part.id}.${output.key}`]?.[last];
            if (typeof value === "number") {
                const unit = unitLabel(output.quantity, network.units);
                lines.push(
                    `${output.short} ${formatNumber(Number(toShown(output.quantity, value, network.units).toPrecision(4)))} ${unit}`.trim(),
                );
            }
        }
        if (lines.length > 0) {
            labels.set(part.id, lines);
        }
    }
    return labels;
}

const quoted = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** The name of a part's output as a column of a run's CSV file, and so as a channel in Yorg: "LOX tank pressure". */
export const channelName = (part: { name: string }, output: { label: string }): string =>
    `${part.name} ${output.label.toLowerCase()}`;

/** Each channel a run of the network writes, by name, and the part it's of (its id). */
export function channelsOf(network: Network, kinds: ReadonlyMap<string, PartKind>): Map<string, string> {
    const channels = new Map<string, string>();
    for (const part of partsOf(network)) {
        for (const output of kinds.get(part.type)?.outputs ?? []) {
            channels.set(channelName(part, output), part.id);
        }
    }
    return channels;
}

/** A run's result as a CSV file: its time (s), then each part's outputs, named and in the network's units. */
export function resultCsv(network: Network, kinds: ReadonlyMap<string, PartKind>, result: RunResult): string {
    const columns: { title: string; values: (number | null)[]; quantity: Quantity }[] = [];
    for (const part of partsOf(network)) {
        const kind = kinds.get(part.type);
        for (const output of kind?.outputs ?? []) {
            const values = result.series[`${part.id}.${output.key}`];
            if (values) {
                const unit = unitLabel(output.quantity, network.units);
                columns.push({
                    title: `${channelName(part, output)}${unit ? ` (${unit})` : ""}`,
                    values,
                    quantity: output.quantity,
                });
            }
        }
    }
    const lines = [["Time (s)", ...columns.map((one) => one.title)].map(quoted).join(",")];
    result.times.forEach((t, index) => {
        const cells = columns.map((one) => {
            const value = one.values[index];
            return typeof value === "number"
                ? String(Number(toShown(one.quantity, value, network.units).toPrecision(10)))
                : "";
        });
        lines.push([String(t), ...cells].join(","));
    });
    return `${lines.join("\n")}\n`;
}

/** A file saved from the page, as a download. */
export function download(name: string, text: string, type: string): void {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** How a run is kept: as a new run (in a new Yorg test, if it's transient), or over the last run of its mode. */
export type RunAs = "new" | "overwrite";

/** A history's last run of a mode, the one "Overwrite last run file" runs over (the history is the last first). */
export const lastOf = (history: readonly RunRecord[], mode: RunRecord["mode"]): RunRecord | null =>
    history.find((one) => one.mode === mode) ?? null;

/** A steady run's values as its history keeps them: each output's last value, by part.output, in SI. */
export function lastValues(result: RunResult): Record<string, number | null> {
    const last = result.times.length - 1;
    return Object.fromEntries(Object.entries(result.series).map(([key, values]) => [key, values[last] ?? null]));
}

/** A steady run kept in the history, as a result of one point, to show beside each part. */
export const resultOfValues = (values: Record<string, number | null>): RunResult => ({
    times: [0],
    series: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, [value]])),
    notes: [],
    steps: 1,
    elapsed: 0,
});

/**
 * A run, done, kept: a steady run's values in the network's history; a transient run's results written to its Yorg
 * folder as a test, named for the network and the run ("Feed system run 3"), then the run in the history. Over the
 * last run, the test it wrote is replaced: a new one, with its name, and the old one deleted in Yorg (where it can be
 * restored from), as Yorg keeps a test's file as it was uploaded.
 */
export async function keepRun(
    {
        id,
        name,
        revision,
        folder,
        history,
    }: { id: number; name: string; revision: number; folder: number | null; history: readonly RunRecord[] },
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    result: RunResult,
    as: RunAs,
): Promise<RunRecord> {
    const { mode, length, dt, rtol } = network.run;
    const over = as === "overwrite" ? lastOf(history, mode) : null;
    const kept = { mode, length, dt, rtol, revision, notes: result.notes.slice(0, 50), steps: result.steps };
    const base = { ...kept, elapsed: result.elapsed, overwrite: as === "overwrite" };
    if (mode === "steady") {
        return fullflow.record(id, { ...base, values: lastValues(result), yorg_dataset_id: null, yorg_name: "" });
    }
    if (folder === null) {
        throw new Error("Set the Yorg folder its runs go to first: Export > Set Yorg path");
    }
    const next = Math.max(0, ...history.map((one) => one.number)) + 1;
    const testName = over?.yorg_name || `${name} run ${over?.number ?? next}`;
    const test = await yorg.upload(resultCsv(network, kinds, result), testName.slice(0, 200), folder);
    const record = await fullflow.record(id, { ...base, values: {}, yorg_dataset_id: test.id, yorg_name: test.name });
    if (over?.yorg_dataset_id != null && over.yorg_dataset_id !== test.id) {
        await yorg.remove([over.yorg_dataset_id]).catch(() => undefined); // gone already, or not yours: it stays
    }
    return record;
}
