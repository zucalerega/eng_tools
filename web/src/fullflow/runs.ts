import { request } from "../api";
import { formatNumber } from "../diagram/units";
import type { PartKind, Quantity } from "../systemModels";
import { seriesOf, type Series } from "./inputs";
import { isEdge, partsOf, type Network } from "./network";
import { toShown, unitLabel } from "./units";

// Running a network on the server (server: fullflow/runs.py): its fluid parts, as its Properties say, with its values
// over time as series. A run's status says how it's going, and its result when it's done: each output's values by
// part.output, at its times. A steady run's last values are shown beside each part; any run's can be saved as a CSV
// file (transient results are for Yorg, later, not shown here).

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
                    title: `${part.name} ${output.label.toLowerCase()}${unit ? ` (${unit})` : ""}`,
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
