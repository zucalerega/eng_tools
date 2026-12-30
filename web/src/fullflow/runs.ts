import { request } from "../api";
import { fullflow, type Assumptions, type RunDetails, type RunRecord } from "./api";
import { formatNumber } from "../diagram/units";
import type { Output, PartKind, Quantity } from "../systemModels";
import { seriesOf, yorg, type Series } from "./inputs";
import { comparedOutput, errorsOf, measuredName, measuredOf, measuredSeries, outputOf } from "./measured";
import type { SplitPlot } from "../split";
import { activeTest, isEdge, partById, partsOf, type Network } from "./network";
import { spread } from "./segments";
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
    anchored?: Record<string, (number | null)[]>; // each anchored knob's value (part.key), at its times
    anchors?: AnchorFound[];
    fit?: FitFound;
    gains?: GainsFound; // of a controller's, in place of all the rest
    peaks?: Record<string, Peak>; // each node of compressed liquid's, by part
    // The node whose liquid fell to boiling, or whose fluid got as cold as it freezes (why), ending it, and when (s).
    stopped?: { part: string; at: number; why?: "freezing" | "emptied" | "sequence" | null };
}

/** An LQR controller's gains (SI, of the valve's travel), and around where they were found. */
export interface GainsFound {
    proportional: number;
    integral: number;
    raises: boolean;
    position: number;
    reading: number;
}

/** A node's highest and lowest pressure (Pa) at any step of a run, though its results keep fewer, and when (s). */
export interface Peak {
    high: number;
    high_at: number;
    low: number;
    low_at: number;
}

/** What an anchor found: its knob (part.key) where it held it, the median over its span (null: it never matched), and
 * the 10th and 90th percentiles; share, of its span where it held it. */
export interface AnchorFound {
    part: string;
    key: string;
    sensor: string;
    link: string;
    start: number;
    value: number | null;
    low: number | null;
    high: number | null;
    share: number;
}

/** What a fit found: each knob where it started and where it ended, and how far the model was from each channel it's
 * compared with (output, by part.output, SI), before and after. */
export interface FitFound {
    knobs: { part: string; key: string; start: number; value: number }[];
    compared: { output: string; rms_start: number | null; rms: number | null }[];
    cost_start: number;
    cost: number;
    tries: number;
    stopped: boolean;
}

/** A fit's progress: its tries so far, and the best it's found (each knob's value, in the order asked). */
export interface FitProgress {
    tries?: number;
    cost_start?: number;
    cost?: number;
    values?: number[] | null;
    elapsed?: number;
}

/** An anchor as a run's sent: a measured link (part.link) held over a span (s in the run; null: its start, its end). */
export interface AnchorIn {
    part: string;
    link: string;
    start: number | null;
    end: number | null;
}

/** A transient run's results so far (asked for with since): its outputs (part.output) and its steps from since on, each
 * its time and their values (SI); count, its steps so far. */
export interface RunLive {
    names: string[];
    rows: (number | null)[][];
    count: number;
}

export type RunStatus =
    | { state: "running"; elapsed: number; done: number; duration: number; live?: RunLive; progress?: FitProgress }
    | { state: "done"; elapsed: number; duration: number; result: RunResult; progress?: FitProgress }
    | { state: "failed"; elapsed: number; duration: number; message: string; progress?: FitProgress };

/** A run (or a fit) started: its id, and what it takes for granted, kept with it in the history. */
export interface Started {
    id: string;
    assumptions: Assumptions;
    warnings: string[]; // those of them to say as it starts (a node run as lossless between its segments)
}

// Each takes the network as it's kept, or spread out already: what's run, and what a run gave, is by segment (segments.ts).

const BASE = "/api/fullflow";

export const runsApi = {
    start: (network: Network, series: Record<string, Series>, anchors: AnchorIn[] = []) =>
        request<Started>("POST", `${BASE}/runs`, { network: spread(network), series, anchors }),
    /** A fit of knobs (part.key, settings marked tunable) to what the network's measured by, its anchors held. */
    fit: (
        network: Network,
        series: Record<string, Series>,
        anchors: AnchorIn[],
        knobs: { part: string; key: string; also?: string[] }[],
    ) => request<Started>("POST", `${BASE}/fits`, { network: spread(network), series, anchors, knobs }),
    /** An LQR controller's gains, worked out from two short runs: its result has them (RunResult's gains). */
    gains: (network: Network, series: Record<string, Series>, sequence: string) => {
        const run = spread(network);
        // One that moves an edge run as several is a copy for each: they're alike, so the first's gains are all theirs.
        const first = run.sequences.find((one) => one.id === sequence || one.id === `${sequence}-s1`);
        return request<{ id: string }>("POST", `${BASE}/gains`, {
            network: run,
            series,
            sequence: first?.id ?? sequence,
        });
    },
    status: (id: string, since?: number) =>
        request<RunStatus>("GET", `${BASE}/runs/${id}${since === undefined ? "" : `?since=${since}`}`),
    stop: (id: string) => request<void>("DELETE", `${BASE}/runs/${id}`),
    /** The script a run runs on the server; or, standalone, one that runs anywhere, with its data in it. */
    script: (network: Network, series: Record<string, Series>, anchors: AnchorIn[] = [], standalone = false) =>
        request<{ script: string }>("POST", `${BASE}/script`, {
            network: spread(network),
            series,
            anchors,
            standalone,
        }),
};

/** The series a run's sent: every value over time, and what the picked test config measured, Yorg's channels read from
 * their tests; or, for its script, a channel as one point (reading no test). */
export async function runSeries(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    channels = true,
): Promise<Record<string, Series>> {
    const followed = await seriesOf(network, kinds, channels);
    if (!channels) {
        const measured = measuredOf(network, kinds).map((one) => [
            one.key,
            { name: one.measured.channel, t: [0], v: [0] },
        ]);
        return { ...Object.fromEntries(measured), ...followed };
    }
    return { ...(await measuredSeries(network, kinds)), ...followed };
}

/** The measured series of a run's series (those that aren't what it follows), by part.link. */
export function measuredPart(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    series: Record<string, Series>,
): Record<string, Series> {
    const keys = new Set(measuredOf(network, kinds).map((one) => one.key));
    return Object.fromEntries(Object.entries(series).filter(([key]) => keys.has(key)));
}

/** What a part's outputs are, in the order they're shown: a node's pressure and temperature, an edge's mass flow. */
function shownOutputs(kind: PartKind, edge: boolean): { key: string; quantity: Quantity; short: string }[] {
    const wanted = edge ? ["mass_flow", "heat_rate"] : ["pressure", "temperature", "gas_temperature"];
    return kind.outputs
        .filter((one) => wanted.includes(one.key))
        .map((one) => ({
            key: one.key,
            quantity: one.quantity,
            short: one.key === "mass_flow" ? "ṁ" : one.key === "heat_rate" ? "Q" : one.key === "pressure" ? "P" : "T",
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
    for (const part of partsOf(spread(network))) {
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

/** A run going, as it's come so far (its outputs, and its steps: each its time and their values, SI), as channels for
 * a plot that follows it: named and in units as its Yorg test's will be. */
export function liveColumns(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    names: readonly string[],
    rows: readonly (number | null)[][],
    measured: Record<string, Series> = {},
): { times: number[]; columns: { name: string; unit: string; values: (number | null)[] }[] } {
    const parts = new Map(partsOf(spread(network)).map((part) => [part.id, part]));
    const columns = names.flatMap((name, index) => {
        const [partId = "", key = ""] = name.split(".", 2);
        const part = parts.get(partId);
        const output = part ? outputsOf(kinds.get(part.type)).find((one) => one.key === key) : undefined;
        if (!part || !output) {
            return [];
        }
        return [
            {
                name: channelName(part, output),
                unit: unitLabel(output.quantity, network.units),
                values: rows.map((row) => {
                    const value = row[index + 1];
                    return typeof value === "number" ? toShown(output.quantity, value, network.units) : null;
                }),
            },
        ];
    });
    const times = rows.map((row) => row[0] ?? 0);
    // What the test measured, beside them, as the run's test will have it.
    for (const [key, series] of Object.entries(measured)) {
        const [partId = "", linkKey = ""] = key.split(".", 2);
        const part = parts.get(partId);
        const kind = part && kinds.get(part.type);
        const link = kind?.links.find((one) => one.key === linkKey);
        const output = link && comparedOutput(kind, link);
        if (part && link && output) {
            columns.push({
                name: measuredName(part, kind, link),
                unit: unitLabel(output.quantity, network.units),
                values: times.map((t) => {
                    const value = within(series.t, series.v, t);
                    return value === null ? null : toShown(output.quantity, value, network.units);
                }),
            });
        }
    }
    return { times, columns };
}

/** The plots Yorg beside the network starts with: its nodes' pressures, and its edges' flows, with what the picked
 * test config measured of each (drawn dashed); and its ΔPs and temperatures, where they're measured. */
export function starterPlots(network: Network, kinds: ReadonlyMap<string, PartKind>): SplitPlot[] {
    const measured = measuredOf(network, kinds);
    const plots: Record<"pressure" | "flow" | "drop" | "temperature", string[]> = {
        pressure: [],
        flow: [],
        drop: [],
        temperature: [],
    };
    for (const part of partsOf(spread(network))) {
        const kind = kinds.get(part.type);
        if (!kind || part.domain !== "fluid") {
            continue;
        }
        // Of a node's segments, and the edges between them, only the first and the last: the rest are there to pick.
        const { index = 1, count = 1, kind: place } = part.segment ?? {};
        const ends = index === 1 || index === (place === "edge" ? count - 1 : count);
        if (!ends && !measured.some((one) => one.part.id === part.id)) {
            continue;
        }
        const output = (key: string) => outputsOf(kind).find((one) => one.key === key);
        const add = (plot: keyof typeof plots, key: string) => {
            const found = output(key);
            if (found) {
                plots[plot].push(channelName(part, found));
            }
            for (const one of measured.filter((each) => each.part.id === part.id && outputOf(each.link.link) === key)) {
                plots[plot].push(measuredName(part, kind, one.link.link));
            }
        };
        if (isEdge(part)) {
            add("flow", "mass_flow");
            if (measured.some((one) => one.part.id === part.id && one.link.link.key === "pressure_drop")) {
                add("drop", "pressure_drop");
            }
        } else {
            add("pressure", "pressure");
            for (const key of ["temperature", "gas_temperature"]) {
                if (measured.some((one) => one.part.id === part.id && outputOf(one.link.link) === key)) {
                    add("temperature", key);
                }
            }
        }
    }
    return [
        { title: "Pressures", channels: plots.pressure },
        { title: "Flows", channels: plots.flow },
        { title: "ΔP", channels: plots.drop },
        { title: "Temperatures", channels: plots.temperature },
    ].filter((one) => one.channels.length > 0);
}

/** Everything a run reports of a part: its outputs, then what else a FullFlow network's run works out (its details). */
export const outputsOf = (kind: PartKind | undefined): Output[] =>
    kind ? [...kind.outputs, ...(kind.details ?? [])] : [];

/** The name of a part's output as a column of a run's CSV file, and so as a channel in Yorg: "LOX tank · Pressure",
 * which Yorg groups by part. An edge's flow is its mass flow, beside its volume flow. */
export const channelName = (part: { name: string }, output: { key: string; label: string }): string =>
    `${part.name} · ${output.key === "mass_flow" ? "Mass flow" : output.label}`;

/** Each channel a run of the network writes, by name, and the part it's of (its id). */
export function channelsOf(network: Network, kinds: ReadonlyMap<string, PartKind>): Map<string, string> {
    const channels = new Map<string, string>();
    for (const part of partsOf(spread(network))) {
        for (const output of outputsOf(kinds.get(part.type))) {
            channels.set(channelName(part, output), part.id);
        }
    }
    return channels;
}

/** What a run's CSV file has besides its outputs: what it was measured by (by part.link, SI, at their own times),
 * written as "Injector · Mass flow (measured)", ramped onto the run's times. */
export interface RunExtras {
    measured: Record<string, Series>;
}

/** A value of samples at t, ramped between them; null outside them. */
function within(t: readonly number[], v: readonly number[], when: number): number | null {
    if (t.length === 0 || when < t[0]! - 1e-9 || when > t.at(-1)! + 1e-9) {
        return null;
    }
    let index = 1;
    while (index < t.length && t[index]! < when) {
        index++;
    }
    if (index >= t.length) {
        return v.at(-1)!;
    }
    const share = (when - t[index - 1]!) / (t[index]! - t[index - 1]! || 1);
    return v[index - 1]! + Math.min(1, Math.max(0, share)) * (v[index]! - v[index - 1]!);
}

/** A run's result as a CSV file: its time (s), then each part's outputs, named and in the network's units; then each
 * anchored knob's value ("Injector · CdA (anchored)"), and what the run was measured by. */
export function resultCsv(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    result: RunResult,
    extras: RunExtras = { measured: {} },
): string {
    const columns: { title: string; values: (number | null)[]; quantity: Quantity }[] = [];
    const titled = (name: string, quantity: Quantity) => {
        const unit = unitLabel(quantity, network.units);
        return `${name}${unit ? ` (${unit})` : ""}`;
    };
    for (const part of partsOf(spread(network))) {
        for (const output of outputsOf(kinds.get(part.type))) {
            const values = result.series[`${part.id}.${output.key}`];
            if (values) {
                columns.push({
                    title: titled(channelName(part, output), output.quantity),
                    values,
                    quantity: output.quantity,
                });
            }
        }
    }
    for (const [knob, values] of Object.entries(result.anchored ?? {})) {
        const [partId = "", key = ""] = knob.split(".", 2);
        const part = partById(spread(network), partId);
        const setting = part && kinds.get(part.type)?.settings.find((one) => one.key === key);
        if (part && setting) {
            columns.push({
                title: titled(`${part.name} · ${setting.label} (anchored)`, setting.quantity),
                values,
                quantity: setting.quantity,
            });
        }
    }
    for (const [key, series] of Object.entries(extras.measured)) {
        const [partId = "", linkKey = ""] = key.split(".", 2);
        const part = partById(spread(network), partId);
        const kind = part && kinds.get(part.type);
        const link = kind?.links.find((one) => one.key === linkKey);
        const output = link && comparedOutput(kind, link);
        if (part && link && output) {
            columns.push({
                title: titled(measuredName(part, kind, link), output.quantity),
                values: result.times.map((t) => within(series.t, series.v, t)),
                quantity: output.quantity,
            });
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

/** What a run found and how far it was from what it was measured by, as its history keeps them. */
export function detailsOf(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    result: RunResult,
    measured: Record<string, Series>,
    assumptions?: Assumptions,
): RunDetails {
    const found: NonNullable<RunDetails["found"]> = [
        ...(result.anchors ?? []).map((one) => ({
            part: one.part,
            key: one.key,
            value: one.value,
            start: one.start,
            how: "anchor" as const,
        })),
        ...(result.fit?.knobs ?? []).map((one) => ({ ...one, how: "fit" as const })),
    ];
    const before = new Map((result.fit?.compared ?? []).map((one) => [one.output, one.rms_start]));
    const errors = Object.entries(errorsOf(measured, result, network, kinds)).map(([key, rms]) => {
        const [partId = "", linkKey = ""] = key.split(".", 2);
        const part = partById(spread(network), partId);
        const kind = part && kinds.get(part.type);
        const link = kind?.links.find((one) => one.key === linkKey);
        const output = link && comparedOutput(kind, link);
        return {
            name: part && link ? measuredName(part, kind, link) : key,
            key,
            rms,
            rms_start: (output && before.get(`${partId}.${output.key}`)) ?? null,
        };
    });
    const nameOf = (id: string) => partById(spread(network), id)?.name ?? id;
    const peaks = Object.entries(result.peaks ?? {}).map(([part, peak]) => ({ part, name: nameOf(part), ...peak }));
    const stopped = result.stopped && { ...result.stopped, name: nameOf(result.stopped.part) };
    return {
        found,
        errors,
        ...(assumptions ? { assumptions } : {}),
        ...(peaks.length > 0 ? { peaks } : {}),
        ...(stopped ? { stopped } : {}),
    };
}

/**
 * A run, done, kept: a steady run's values in the network's history; a transient run's results written to its Yorg
 * folder as a test, named for the network and the run ("Feed system run 3"; a fit's best run, "Feed system run 4 ·
 * fit"), with what it was measured by and its anchored knobs, then the run in the history, with what it found. Over
 * the last run, the test it wrote is replaced: a new one, with its name, and the old one deleted in Yorg (where it can
 * be restored from), as Yorg keeps a test's file as it was uploaded. An example's run is every copy's, so its test stays.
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
    measured: Record<string, Series> = {},
    assumptions?: Assumptions,
): Promise<RunRecord> {
    const { mode, length, dt, rtol } = network.run;
    const method = result.fit ? "fit" : "run";
    const over = as === "overwrite" ? lastOf(history, mode) : null;
    const kept = { mode, length, dt, rtol, revision, notes: result.notes.slice(0, 50), steps: result.steps };
    const base = {
        ...kept,
        method,
        test_name: Object.keys(measured).length > 0 ? (activeTest(network)?.name ?? "") : "",
        details: detailsOf(network, kinds, result, measured, assumptions),
        elapsed: result.elapsed,
        overwrite: as === "overwrite",
    } as const;
    if (mode === "steady") {
        return fullflow.record(id, { ...base, values: lastValues(result), yorg_dataset_id: null, yorg_name: "" });
    }
    if (folder === null) {
        throw new Error("Set the Yorg folder its runs go to first: Export > Set Yorg path");
    }
    const next = Math.max(0, ...history.map((one) => one.number)) + 1;
    const testName = over?.yorg_name || `${name} run ${over?.number ?? next}${method === "fit" ? " · fit" : ""}`;
    const test = await yorg.upload(resultCsv(network, kinds, result, { measured }), testName.slice(0, 200), folder);
    const record = await fullflow.record(id, { ...base, values: {}, yorg_dataset_id: test.id, yorg_name: test.name });
    if (over?.yorg_dataset_id != null && over.yorg_dataset_id !== test.id && !over.details.example) {
        await yorg.remove([over.yorg_dataset_id]).catch(() => undefined); // gone already, or not yours: it stays
    }
    return record;
}
