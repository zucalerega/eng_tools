import { Bytes, request, requestBytes } from "../api";
import { applies, defaultsOf, type Link, type PartKind, type Quantity } from "../systemModels";
import {
    activeTest,
    ATMOSPHERE,
    isEdge,
    MOST_ROWS,
    partsOf,
    type BoundaryInput,
    type Network,
    type NetworkUnits,
    type Part,
    type Values,
} from "./network";
import { spread } from "./segments";
import { holdsTarget, quantityOf, withCommands } from "./sequences";
import { fromShown } from "./units";

// A network's boundary values: what a boundary node follows (a gas supply's, an outlet's, a fixed tank's pressure and
// temperature) and a valve's command, each a constant (its setting) or a value over time (a table, a CSV file, or a
// Yorg test's channel). When the network runs, those over time are sent as series (SI units, seconds from the run's
// start), as the server's runs take them (server: fullflow/runs.py). A Yorg channel is read as any client of Yorg's API
// reads one: FullFlow imports none of Yorg's code.

/** A value a part follows, as its inspector shows it: the catalog's link, and the setting that's its constant. */
export interface Followed {
    link: Link;
    setting: string; // the setting its constant is: a pressure's, or a valve's position
    label: string;
    quantity: Quantity; // of its constant and of its rows: a valve's is its position, a ratio
}

/** The values a part follows, that can change over time: a boundary node's (pressure, temperature) and a valve's
 * command, as its type is set up. */
export function followedOf(part: Part, kind: PartKind | undefined): Followed[] {
    // A fluid part's: a boundary node's, and an edge's command; a solid's: a solid node's heat source, and a solid
    // boundary's temperature (solids.ts).
    const solid = part.domain === "thermal" && !isEdge(part);
    if (!kind || !(solid || (part.domain === "fluid" && (isEdge(part) || part.role === "boundary")))) {
        return [];
    }
    const settings: Values = {
        ...defaultsOf(kind),
        ...part.settings,
    };
    const keys = new Set(kind.settings.map((one) => one.key));
    return kind.links
        .filter((link) => applies(link.only_when, settings))
        .filter(
            (link) =>
                (applies(link.start_when, settings) ? "start" : link.role) === (isEdge(part) ? "command" : "boundary"),
        )
        .map((link) =>
            link.role === "command"
                ? { link, setting: "position", label: "Position", quantity: "ratio" as Quantity }
                : { link, setting: link.key, label: link.label, quantity: link.quantity },
        )
        .filter((one) => keys.has(one.setting));
}

/** The settings a part's followed values hide from its plain settings (they're shown with their own fields). */
export const followedSettings = (part: Part, kind: PartKind | undefined): Set<string> =>
    new Set(followedOf(part, kind).map((one) => one.setting));

// --- CSV files -----------------------------------------------------------------------------------------------------

/**
 * A CSV file's rows: two columns, time (s) and the value in the field's unit (as the network shows it), with a header
 * row or not; its values in SI. Or what's wrong with it.
 */
export function readCsv(
    text: string,
    quantity: Quantity,
    units: NetworkUnits,
): { rows: [number, number][] } | { problem: string } {
    const lines = text
        .replace(/^\uFEFF/, "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "");
    const rows: [number, number][] = [];
    for (const [index, line] of lines.entries()) {
        const cells = line.split(/[,;\t]/).map((cell) => cell.trim());
        const t = Number(cells[0]);
        const v = Number(cells[1]);
        if (cells.length < 2 || cells[0] === "" || cells[1] === "" || !Number.isFinite(t) || !Number.isFinite(v)) {
            if (index === 0) {
                continue; // its header
            }
            return { problem: `Row ${index + 1} isn't two numbers: a time (s), then a value` };
        }
        if (rows.length > 0 && t < rows.at(-1)![0]) {
            return { problem: `Row ${index + 1}'s time is before the row above's: times have to go up` };
        }
        rows.push([t, Number(fromShown(quantity, v, units).toPrecision(12))]);
    }
    if (rows.length === 0) {
        return { problem: "There are no rows in it: two columns, a time (s), then a value" };
    }
    if (rows.length > MOST_ROWS) {
        return { problem: `It has ${rows.length} rows: the most a network keeps is ${MOST_ROWS}` };
    }
    return { rows };
}

// --- Yorg's tests --------------------------------------------------------------------------------------------------

/** A test as Yorg lists it (one of its datasets), and its folders. */
export interface YorgTest {
    id: number;
    folder_id?: number | null;
    name: string;
    status: "reading" | "ready" | "failed";
    created_at: string;
    t_min: number | null;
    t_max: number | null;
    deleted_at: string | null;
}

export interface YorgChannel {
    name: string;
    unit: string;
    kind: "number" | "state";
    time: string; // its arrays, in the test's data
    values: string;
}

export interface YorgTestDetail extends YorgTest {
    data_version: string | null;
    channels: YorgChannel[];
}

export interface YorgFolder {
    id: number;
    parent_id: number | null;
    name: string;
}

export const yorg = {
    tests: () => request<YorgTest[]>("GET", "/api/yorg/datasets"),
    folders: () => request<YorgFolder[]>("GET", "/api/yorg/folders"),
    addFolder: (name: string, parent: number | null) =>
        request<YorgFolder>("POST", "/api/yorg/folders", { name, parent_id: parent }),
    /** A run's results, as a CSV file, added to Yorg as a test in a folder, as Yorg's own upload adds one. */
    upload: (csv: string, name: string, folder: number) =>
        request<YorgTestDetail>(
            "POST",
            `/api/yorg/datasets?${new URLSearchParams({ filename: `${name}.csv`, name, folder: String(folder) }).toString()}`,
            new Bytes(new TextEncoder().encode(csv) as Uint8Array<ArrayBuffer>),
        ),
    /** Tests deleted, as Yorg deletes them: each can be restored from Yorg's deleted tests. */
    remove: (ids: number[]) => request<unknown>("POST", "/api/yorg/datasets/delete", { datasets: ids }),
    test: (id: number) => request<YorgTestDetail>("GET", `/api/yorg/datasets/${id}`),
    async samples(detail: YorgTestDetail, channel: YorgChannel): Promise<{ t: Float64Array; v: Float64Array }> {
        const base = `/api/yorg/datasets/${detail.id}/data/${detail.data_version}/`;
        const [t, v] = await Promise.all([requestBytes(base + channel.time), requestBytes(base + channel.values)]);
        return { t: new Float64Array(t), v: new Float64Array(v) };
    },
};

/**
 * Where this browser's Yorg puts T0 in a test (seconds in its file), or null: Yorg keeps it in the browser, with the
 * rest of a test's layout ("yorg.layout.<id>"), not on the server, so it's read where Yorg leaves it.
 */
export function yorgT0(id: number): number | null {
    try {
        const stored = window.localStorage.getItem(`yorg.layout.${id}`);
        const t0: unknown = stored ? (JSON.parse(stored) as { t0?: unknown }).t0 : null;
        return typeof t0 === "number" && Number.isFinite(t0) ? t0 : null;
    } catch {
        return null; // storage blocked, or something unreadable in it
    }
}

const PSI = 6894.757293168;
const PRESSURE: Record<string, number> = {
    pa: 1,
    kpa: 1e3,
    mpa: 1e6,
    bar: 1e5,
    mbar: 100,
    psi: PSI,
    ksi: 1000 * PSI,
    atm: 101325,
    torr: 133.322,
    mmhg: 133.322,
    inhg: 3386.39,
};

const MASS_FLOW: Record<string, number> = {
    "kg/s": 1,
    "g/s": 1e-3,
    "kg/min": 1 / 60,
    "lb/s": 0.45359237,
    "lbm/s": 0.45359237,
    "lbs/s": 0.45359237,
    "lb/min": 0.45359237 / 60,
    "lbm/min": 0.45359237 / 60,
};

const unitKey = (unit: string) => unit.toLowerCase().replace(/[\s°º]|deg/g, "");

/**
 * A channel's values in SI, from its unit (PT-1 (psig): psig), as Yorg's runs read them: psig, psia, barg, bara (plain
 * psi and bar gauge, as transducers read; a channel with no unit as the network shows pressures, absolute); K, C, F, R;
 * kg/s, g/s, lbm/s, lbm/min
 * (a flow with no unit, as the network shows flows); a command as it is.
 */
export function channelToSI(quantity: Quantity, unit: string, value: number, units: NetworkUnits): number {
    let key = unitKey(unit);
    if (quantity === "pressure") {
        let gauge = true;
        if ((key.endsWith("g") || key.endsWith("a")) && key.slice(0, -1) in PRESSURE) {
            gauge = key.endsWith("g");
            key = key.slice(0, -1);
        }
        if (!(key in PRESSURE)) {
            return fromShown(quantity, value, units);
        }
        return value * PRESSURE[key]! + (gauge ? ATMOSPHERE : 0);
    }
    if (quantity === "temperature") {
        switch (key) {
            case "k":
                return value;
            case "c":
                return value + 273.15;
            case "f":
                return ((value - 32) * 5) / 9 + 273.15;
            case "r":
                return (value * 5) / 9;
            default:
                return fromShown(quantity, value, units);
        }
    }
    if (quantity === "mass_flow") {
        const scale = MASS_FLOW[key];
        return scale === undefined ? fromShown(quantity, value, units) : value * scale;
    }
    return value;
}

const MOST_POINTS = 100_000; // in one series, as the server takes

/**
 * A channel's samples over a run: from the last one before its start to the first after its end (so its edges have
 * values), on the run's clock (its start, in the test's, is 0), in SI, those with no value left out; thinned evenly to
 * the most a series has.
 */
export function windowOf(
    samples: { t: Float64Array; v: Float64Array },
    start: number,
    length: number,
    toSI: (value: number) => number,
): { t: number[]; v: number[] } {
    const { t, v } = samples;
    let first = 0;
    while (first + 1 < t.length && t[first + 1]! <= start) {
        first++;
    }
    let last = first;
    while (last + 1 < t.length && t[last]! < start + length) {
        last++;
    }
    const count = last - first + 1;
    const every = Math.max(1, Math.ceil(count / MOST_POINTS));
    const out = { t: [] as number[], v: [] as number[] };
    for (let index = first; index <= last; index += every) {
        if (Number.isFinite(v[index]!) && Number.isFinite(t[index]!)) {
            out.t.push(t[index]! - start);
            out.v.push(toSI(v[index]!));
        }
    }
    if ((last - first) % every !== 0 && Number.isFinite(v[last]!)) {
        out.t.push(t[last]! - start);
        out.v.push(toSI(v[last]!));
    }
    return out;
}

// --- a run's series ------------------------------------------------------------------------------------------------

/** A series as the server's runs take it: what it is (for the script to say), its times and SI values. */
export interface Series {
    name: string;
    t: number[];
    v: number[];
}

/** A valve's position (0 closed, 1 open) as its command (its closed value to its open one), as the server follows it. */
const commandOf = (settings: Values, kind: PartKind, position: number) => {
    const value = (key: string, otherwise: number) => {
        const one = settings[key] ?? kind.settings.find((setting) => setting.key === key)?.default;
        return typeof one === "number" ? one : otherwise;
    };
    const closed = value("closed_value", 0);
    return closed + position * (value("open_value", 1) - closed);
};

/** A command's rows as samples that step from each to the next: a valve stays as one row says until the next row's time.
 * (Sent as they are, a run would take each value as what the valve was told since the row before.) */
function stepped(rows: readonly [number, number][]): [number, number][] {
    return rows.flatMap((row, at) => (at === 0 ? [row] : [[row[0], rows[at - 1]![1]] as [number, number], row]));
}

/** What an input is called, as the inspector and the script say it. */
export function inputName(input: BoundaryInput): string {
    switch (input.source) {
        case "table":
            return "Table";
        case "csv":
            return input.file;
        case "yorg":
            return `${input.test}: ${input.channel}`;
    }
}

/** Where a boundary value linked to Yorg reads its channel: in the picked test config's test, from its start (the
 * channel it follows there, or the one it was linked to, by name), or, with no config (or none of its test picked), as
 * it was linked. */
export function followedIn(
    network: Network,
    key: string,
    input: Extract<BoundaryInput, { source: "yorg" }>,
): Extract<BoundaryInput, { source: "yorg" }> {
    const test = activeTest(network);
    if (!test || test.dataset === null) {
        return input;
    }
    return {
        ...input,
        dataset: test.dataset,
        test: test.test,
        channel: test.follows[key] ?? input.channel,
        start: test.start,
    };
}

/**
 * A network's values over time, as a run's series by part.link (a valve's timer is its command; steady, valves stay at
 * their fixed positions, so none is sent), and a controller's target by its sequence's id: tables and CSV files as they're kept, Yorg channels
 * read from their tests (each test read once; the picked test config's, when there is one), over the run. A channel
 * that isn't in its test any more says so.
 */
export async function seriesOf(
    whole: Network,
    kinds: ReadonlyMap<string, PartKind>,
    channels = true, // false: a Yorg channel as one point, for the script (its data doesn't change it), reading no test
): Promise<Record<string, Series>> {
    const steady = whole.run.mode === "steady";
    const network = spread(steady ? whole : withCommands(whole));
    const series: Record<string, Series> = {};
    const tests = new Map<number, Promise<YorgTestDetail>>();
    const length = steady ? network.run.dt : network.run.length;
    /** A Yorg channel over the run, in SI. */
    const read = async (
        input: Extract<BoundaryInput, { source: "yorg" }>,
        quantity: Quantity,
        whose: string,
        share = 1,
    ): Promise<Pick<Series, "t" | "v">> => {
        if (!channels) {
            return { t: [0], v: [0] };
        }
        if (!tests.has(input.dataset)) {
            tests.set(input.dataset, yorg.test(input.dataset));
        }
        const detail = await tests.get(input.dataset)!;
        const channel = detail.channels.find((one) => one.name === input.channel);
        if (!channel || !detail.data_version) {
            throw new Error(`${whose}: ${detail.name} has no channel ${input.channel}`);
        }
        const found = windowOf(
            await yorg.samples(detail, channel),
            input.start,
            length,
            (value) => channelToSI(quantity, channel.unit, value, network.units) * share,
        );
        if (found.t.length === 0) {
            throw new Error(`${whose}: ${input.channel} has no values then`);
        }
        return found;
    };
    for (const part of partsOf(network)) {
        const kind = kinds.get(part.type);
        // A segmentized node's heat source is shared between its segments.
        const share = (quantity: Quantity) => (part.segment && quantity === "power" ? 1 / part.segment.count : 1);
        for (const followed of followedOf(part, kind)) {
            const key = `${part.id}.${followed.link.key}`;
            const kept = part.inputs[followed.link.key];
            if (!kept || !kind) {
                continue;
            }
            const input = kept.source === "yorg" ? followedIn(network, key, kept) : kept;
            const command = followed.link.role === "command";
            if (input.source !== "yorg") {
                if (input.rows.length < 2 && input.source === "table" && !command) {
                    continue; // one row is its constant
                }
                // A throttle valve travels from row to row; a simple one is told to open or close at each.
                const throttle = isEdge(part) && part.throttle !== null;
                const rows = command && !throttle ? stepped(input.rows) : input.rows;
                series[key] = {
                    name: inputName(input),
                    t: rows.map((row) => row[0]),
                    v: rows.map((row) =>
                        command ? commandOf(part.settings, kind, row[1]) : row[1] * share(followed.link.quantity),
                    ),
                };
                continue;
            }
            const whose = `${part.name}'s ${followed.label.toLowerCase()}`;
            series[key] = {
                name: inputName(input),
                ...(await read(input, followed.link.quantity, whose, share(followed.link.quantity))),
            };
        }
    }
    for (const one of steady ? [] : network.sequences.filter((each) => holdsTarget(each) && each.input !== null)) {
        const key = `${one.id}.target`;
        const kept = one.input!;
        const input = kept.source === "yorg" ? followedIn(network, key, kept) : kept;
        series[key] = {
            name: inputName(input),
            ...(input.source === "yorg"
                ? await read(input, quantityOf(one), `${one.name}'s target`)
                : { t: input.rows.map((row) => row[0]), v: input.rows.map((row) => row[1]) }),
        };
    }
    return series;
}
