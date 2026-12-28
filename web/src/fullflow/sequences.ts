import type { Point } from "../diagram/geometry";
import type { Quantity } from "../systemModels";
import {
    isEdge,
    partById,
    partsOf,
    withinOf,
    type BoundaryInput,
    type Network,
    type NetworkEdge,
    type NetworkUnits,
    type Part,
} from "./network";
import { wholeOf } from "./segments";
import { toShown, unitLabel } from "./units";

// A network's sequences: what moves its valves while a run goes, and what ends it early (server: fullflow/sequences.py,
// which runs them; docs/fullflow.md, "Sequences"). They're drawn over the network (SequenceLayer.tsx), and set in the
// inspector (SequencePanel.tsx).
// - A timer opens and closes a valve over time, or moves a throttle valve: rows, a CSV file, or a Yorg channel.
// - A link reads a value at a node or an edge, and moves its valve by it: any valve opens and closes as the reading crosses
//   values (switch), or is held while it's past one (hold); a throttle valve can besides hold the reading at a target (pid,
//   lqr), or take a position for each reading (follow).
// - A stop ends the run when a reading crosses a value.
// A valve can have several: they're ranked as they come in the network's list, and the first with something to say moves
// it. Every value's in SI, a position or a share of travel from 0 to 1.

export type SequenceKind = "timer" | "link" | "stop";
export type Does = "switch" | "hold" | "pid" | "lqr" | "follow";
export type Way = "above" | "below";
export type Reads =
    | ""
    | "pressure"
    | "temperature"
    | "liquid_temperature"
    | "gas_temperature"
    | "liquid_volume"
    | "mass_flow"
    | "pressure_drop"
    | "position";

export interface Sequence {
    id: string;
    kind: SequenceKind;
    name: string;
    x: number; // its middle, on the drawing
    y: number;
    within?: string; // the supernode it's drawn in (supers.ts)
    source: string | null; // the part it reads (a segmentized node's or edge's: one of its segments, "p3-s2")
    reads: Reads;
    target: string | null; // the valve it moves
    does: Does;
    // switch: each blank (null) for one it doesn't do
    open_way: Way;
    open_at: number | null;
    open_delay: number;
    close_way: Way;
    close_at: number | null;
    close_delay: number;
    cancels: boolean; // a reading that crosses back before its delay is up calls it off
    // hold, and a stop
    way: Way;
    at: number | null;
    until: number | null; // a hold's: where it lets go (null: where it took hold)
    position: number;
    delay: number; // a timer's too: how much later than its rows say
    until_delay: number;
    // pid and lqr
    setpoint: number | null;
    proportional: number | null; // of the valve's travel, for each Pa (K, kg/s) it's off by
    integral: number | null; // and each second that adds up
    derivative: number | null; // and each Pa/s it changes by
    rate: number; // updates a second
    raises: boolean; // opening the valve raises the reading
    tight: number | null; // lqr: how far off the reading may be
    effort: number; // and how far the valve may move for that
    measured: { position: number; reading: number } | null; // lqr: where the valve and the reading were as its gains were found
    // follow
    rows: [number, number][];
    input: BoundaryInput | null; // a timer's positions, or a controller's target, over time
}

export const KIND_LABELS: Record<SequenceKind, string> = { timer: "Timer", link: "Control link", stop: "Abort run" };
export const KIND_HELP: Record<SequenceKind, string> = {
    timer: "Opens and closes a valve at times you set, or moves a throttle valve",
    link: "Moves a valve by what's read at a node or an edge",
    stop: "Ends the run when a reading crosses a value",
};
export const DOES_LABELS: Record<Does, string> = {
    switch: "Bang bang control loop",
    hold: "Fixed position control",
    pid: "PID control loop",
    lqr: "LQR control loop",
    follow: "Fixed schedule",
};
// Their fields' hints: what of each a run takes for granted is in its Assumptions too (server: fullflow/assumptions.py).
export const DOES_HELP: Record<Does, string> = {
    switch: "Opens and closes the valve as the reading crosses values. Before the first crossing, what's under it in Priority controls the valve, or its fixed position",
    hold: "Keeps the valve at a position while the reading's past a value. Otherwise what's under it in Priority controls the valve, or its fixed position",
    pid: "Holds the reading at a target, moving the valve around its fixed position",
    lqr: "Holds the reading at a target, with gains worked out from the network, moving the valve around its fixed position",
    follow: "Sets the valve's position by the reading: straight lines between rows, and the end rows' positions past them",
};
export const THROTTLED: Does[] = ["pid", "lqr", "follow"]; // what only a throttle valve can do
export const holdsTarget = (one: Sequence): boolean =>
    one.kind === "link" && (one.does === "pid" || one.does === "lqr");

export const READINGS: Record<Exclude<Reads, "">, { label: string; quantity: Quantity }> = {
    pressure: { label: "Pressure", quantity: "pressure" },
    temperature: { label: "Temperature", quantity: "temperature" },
    liquid_temperature: { label: "Liquid temperature", quantity: "temperature" },
    gas_temperature: { label: "Gas temperature", quantity: "temperature" },
    liquid_volume: { label: "Liquid volume", quantity: "volume" },
    mass_flow: { label: "Mass flow", quantity: "mass_flow" },
    pressure_drop: { label: "ΔP", quantity: "pressure_drop" },
    position: { label: "Position", quantity: "percent" },
};

export const quantityOf = (one: Sequence): Quantity => (one.reads === "" ? "number" : READINGS[one.reads].quantity);

export const VALVES = ["valve", "gas_valve"];
export const isValve = (part: Part | undefined): part is NetworkEdge =>
    part !== undefined && isEdge(part) && VALVES.includes(part.type);

/** What a run can read of a part as it goes, the usual one first (server: fullflow/sequences.py, _reads). */
export function readingsOf(part: Part | undefined): Exclude<Reads, "">[] {
    if (!part) {
        return [];
    }
    if (isEdge(part)) {
        if (part.domain !== "fluid") {
            return [];
        }
        const moves = [...VALVES, "regulator", "relief_valve"].includes(part.type);
        return ["mass_flow", "pressure_drop", ...(moves ? (["position"] as const) : [])];
    }
    if (part.domain === "thermal") {
        return ["temperature"];
    }
    if (part.domain !== "fluid") {
        return [];
    }
    return part.type === "tank" && part.settings.mode === "ullage"
        ? ["pressure", "liquid_temperature", "gas_temperature", "liquid_volume"]
        : ["pressure", "temperature"];
}

/** What a run can read at a source: a part, one of its segments, or the edge between two of a node's. */
export function readingsAt(network: Network, source: string): Exclude<Reads, "">[] {
    const { whole, kind } = wholeOf(source);
    const part = partById(network, whole);
    if (part && !isEdge(part) && kind === "edge") {
        return part.domain === "fluid" ? ["mass_flow", "pressure_drop"] : [];
    }
    return readingsOf(part);
}

// --- reading -------------------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const BLANK: Omit<Sequence, "id" | "kind" | "name" | "x" | "y"> = {
    source: null,
    reads: "",
    target: null,
    does: "switch",
    open_way: "below",
    open_at: null,
    open_delay: 0,
    close_way: "above",
    close_at: null,
    close_delay: 0,
    cancels: false,
    way: "above",
    at: null,
    until: null,
    position: 0,
    delay: 0,
    until_delay: 0,
    setpoint: null,
    proportional: null,
    integral: null,
    derivative: null,
    rate: 100,
    raises: true,
    tight: null,
    effort: 0.1,
    measured: null,
    rows: [],
    input: null,
};

/** A network's sequences as they're saved, with anything missing at its default. */
export function readSequences(
    value: unknown,
    readInput: (value: unknown) => BoundaryInput | null,
    readRows: (value: unknown) => [number, number][],
): Sequence[] {
    return (Array.isArray(value) ? value : []).filter(isRecord).flatMap((one) => {
        const { id, kind } = one;
        if (typeof id !== "string" || (kind !== "timer" && kind !== "link" && kind !== "stop")) {
            return [];
        }
        const text = (key: keyof Sequence) => (typeof one[key] === "string" ? one[key] : null);
        const number = (key: keyof Sequence) =>
            typeof one[key] === "number" && Number.isFinite(one[key]) ? one[key] : null;
        const way = (key: keyof Sequence, otherwise: Way): Way =>
            one[key] === "above" || one[key] === "below" ? one[key] : otherwise;
        const reads = text("reads") ?? "";
        const does = text("does") ?? "";
        const measured = isRecord(one.measured) ? one.measured : null;
        return [
            {
                id,
                kind,
                name: text("name") ?? KIND_LABELS[kind],
                x: number("x") ?? 0,
                y: number("y") ?? 0,
                source: text("source"),
                reads: reads in READINGS ? (reads as Reads) : "",
                target: text("target"),
                does: does in DOES_LABELS ? (does as Does) : BLANK.does,
                open_way: way("open_way", BLANK.open_way),
                open_at: number("open_at"),
                open_delay: number("open_delay") ?? 0,
                close_way: way("close_way", BLANK.close_way),
                close_at: number("close_at"),
                close_delay: number("close_delay") ?? 0,
                cancels: one.cancels === true,
                way: way("way", BLANK.way),
                at: number("at"),
                until: number("until"),
                position: number("position") ?? 0,
                delay: number("delay") ?? 0,
                until_delay: number("until_delay") ?? 0,
                setpoint: number("setpoint"),
                proportional: number("proportional"),
                integral: number("integral"),
                derivative: number("derivative"),
                rate: number("rate") ?? BLANK.rate,
                raises: one.raises !== false,
                tight: number("tight"),
                effort: number("effort") ?? BLANK.effort,
                measured:
                    typeof measured?.position === "number" && typeof measured.reading === "number"
                        ? { position: measured.position, reading: measured.reading }
                        : null,
                rows: readRows(one.rows),
                input: readInput(one.input),
                ...withinOf(one),
            },
        ];
    });
}

/** A throttle valve's CdA by position as it's made one, to change: in proportion. */
export const THROTTLE_START: [number, number][] = [
    [0, 0],
    [0.5, 0.5],
    [1, 1],
];

/** The CdA of a valve by its position, as it's saved: null for a simple valve. */
export function readThrottle(
    value: unknown,
    readRows: (value: unknown) => [number, number][],
): NetworkEdge["throttle"] {
    if (!isRecord(value)) {
        return null;
    }
    const curve = readRows(value.curve);
    return { curve: curve.length > 0 ? curve : THROTTLE_START };
}

/** A valve's command over time, as networks from before sequences kept it (in its inputs), made a timer of its own. */
export function commandsAsTimers(network: Network): Network {
    if (!network.edges.some((one) => one.inputs.command)) {
        return network;
    }
    let sequences = network.sequences;
    const edges = network.edges.map((edge) => {
        const { command, ...inputs } = edge.inputs;
        if (!command) {
            return edge;
        }
        if (isValve(edge) && !sequences.some((one) => one.kind === "timer" && one.target === edge.id)) {
            sequences = [
                ...sequences,
                {
                    ...BLANK,
                    id: nextSequenceId(sequences),
                    kind: "timer",
                    name: `${edge.name} timer`.slice(0, 100),
                    ...clearOf(sequences, partsOf(network), { x: edge.x, y: edge.y - 60 }),
                    target: edge.id,
                    input: command,
                },
            ];
        }
        return { ...edge, inputs };
    });
    return { ...network, edges, sequences };
}

// --- finding -------------------------------------------------------------------------------------------------------

export const sequenceById = (network: Network, id: string): Sequence | undefined =>
    network.sequences.find((one) => one.id === id);

/** What moves a valve, ranked: the first with something to say does. */
export const rankedFor = (network: Network, valve: string): Sequence[] =>
    network.sequences.filter((one) => one.kind !== "stop" && one.target === valve);

/** Whether a sequence always has something to say, so nothing ranked under it ever moves the valve. */
export const alwaysActs = (one: Sequence): boolean =>
    one.kind === "timer" || (one.kind === "link" && THROTTLED.includes(one.does));

/** The sequence ranked over another that keeps it from ever moving its valve, if there's one. */
export function keptOutBy(network: Network, sequence: Sequence): Sequence | null {
    if (sequence.kind === "stop" || sequence.target === null) {
        return null;
    }
    const ranked = rankedFor(network, sequence.target);
    return ranked.slice(0, ranked.indexOf(sequence)).find(alwaysActs) ?? null;
}

/** Where a sequence's drawn while parts are moved, as a share of how far they are: with both of its ends, all the way;
 * with one of two, halfway, so it stays between them. */
export function sharedMove(one: Sequence, ids: ReadonlySet<string>): number {
    if (ids.has(one.id)) {
        return 1;
    }
    const ends = [one.source, one.target].filter((end) => end !== null);
    return ends.length === 0 ? 0 : ends.filter((end) => ids.has(wholeOf(end).whole)).length / ends.length;
}

// --- changes -------------------------------------------------------------------------------------------------------

/** An id no sequence has: s1, s2, ... */
export function nextSequenceId(sequences: readonly Sequence[], taken: ReadonlySet<string> = new Set()): string {
    const numbers = [...sequences.map((one) => one.id), ...taken].map((id) => Number(/^s(\d+)$/.exec(id)?.[1] ?? 0));
    return `s${Math.max(0, ...numbers) + 1}`;
}

const NAMES: Record<SequenceKind, string> = { timer: "Timer", link: "Link", stop: "Abort" };

export function freeSequenceName(sequences: readonly Sequence[], wanted: string): string {
    const names = new Set(sequences.map((one) => one.name));
    const base = wanted.replace(/\s+\d+$/, "");
    for (let number = 1; ; number++) {
        if (!names.has(`${base} ${number}`)) {
            return `${base} ${number}`;
        }
    }
}

const APART = 50; // up, between two that would be drawn on each other
const ACROSS = 220; // how near two are across to be: the most of their blocks are narrower

/** A point, or the first one up from it that no sequence is at, nor a part or its name under it. */
function clearOf(sequences: readonly Sequence[], parts: readonly Point[], at: Point): Point {
    let y = at.y;
    while (
        sequences.some((one) => Math.abs(one.x - at.x) < ACROSS && Math.abs(one.y - y) < APART - 6) ||
        parts.some((one) => Math.abs(one.x - at.x) < 90 && y - one.y > -40 && y - one.y < 55)
    ) {
        y -= APART;
    }
    return { x: at.x, y };
}

// A timer as it's put on: closed, then open from 1 s, to change.
const FIRST_ROWS: [number, number][] = [
    [0, 0],
    [1, 1],
];

/** A sequence put on the network at a point: the network with it, and its id. */
export function addSequence(network: Network, kind: SequenceKind, at: Point): { network: Network; id: string } {
    const id = nextSequenceId(network.sequences);
    const made: Sequence = {
        ...BLANK,
        id,
        kind,
        name: freeSequenceName(network.sequences, NAMES[kind]),
        ...clearOf(network.sequences, partsOf(network), at),
        input: kind === "timer" ? { source: "table", rows: FIRST_ROWS } : null,
    };
    return { network: { ...network, sequences: [...network.sequences, made] }, id };
}

export const changeSequence = (network: Network, id: string, change: Partial<Sequence>): Network => ({
    ...network,
    sequences: network.sequences.map((one) => (one.id === id ? { ...one, ...change } : one)),
});

/** What of a sequence is in its reading's units, or worked out from it: let go when it reads something else. */
const UNREAD: Partial<Sequence> = {
    open_at: null,
    close_at: null,
    at: null,
    until: null,
    setpoint: null,
    proportional: null,
    integral: null,
    derivative: null,
    tight: null,
    measured: null,
    rows: [],
};
/** And an LQR's gains, which are for one reading and one valve. */
const UNFOUND: Partial<Sequence> = { proportional: null, integral: null, measured: null };

/** What a sequence reads: a part (null: none), and which of its values; the values set for another quantity are let go. */
export function setSource(network: Network, id: string, source: string | null, reads?: Reads): Network {
    const one = sequenceById(network, id);
    if (!one || one.kind === "timer") {
        return network;
    }
    const can = source === null ? [] : readingsAt(network, source);
    if (source !== null && can.length === 0) {
        return network;
    }
    const now: Reads = reads ?? one.reads;
    const next: Reads = source === null ? one.reads : now !== "" && can.includes(now) ? now : can[0]!;
    if (source === one.source && next === one.reads) {
        return network;
    }
    const was = one.reads === "" ? null : READINGS[one.reads].quantity;
    const same = next !== "" && was === READINGS[next].quantity;
    const input = holdsTarget(one) && !same ? null : one.input;
    return changeSequence(network, id, {
        ...(same || was === null ? {} : UNREAD),
        ...(one.does === "lqr" ? UNFOUND : {}),
        source,
        reads: next,
        input,
    });
}

/** The valve a sequence moves (null: none). One new to a valve is ranked over the first that always has something to say
 * there (a timer, a controller), if it doesn't itself: under it, it would never move the valve. */
export function setTarget(network: Network, id: string, target: string | null): Network {
    const one = sequenceById(network, id);
    if (!one || one.kind === "stop" || one.target === target) {
        return network;
    }
    if (target !== null && !isValve(partById(network, target))) {
        return network;
    }
    const next: Sequence = { ...one, ...(one.does === "lqr" ? UNFOUND : {}), target };
    const others = network.sequences.filter((each) => each.id !== id);
    return rankedOver({ ...network, sequences: [...others, next] }, next);
}

/** The network with a sequence moved over the first that keeps it from ever moving its valve, if one does and it doesn't always
 * have something to say itself; else as it is. */
function rankedOver(network: Network, one: Sequence): Network {
    const over = alwaysActs(one) ? null : keptOutBy(network, one);
    if (!over) {
        return network;
    }
    const others = network.sequences.filter((each) => each !== one);
    const at = others.indexOf(over);
    return { ...network, sequences: [...others.slice(0, at), one, ...others.slice(at)] };
}

/** A link put between two parts, from one to a valve: what it does is a throttle valve's usual (a PID), or a simple one's (it opens and
 * closes). The network with it, and its id; or null, if one can't be drawn there. */
export function linkParts(network: Network, from: string, to: string): { network: Network; id: string } | null {
    const source = partById(network, wholeOf(from).whole);
    const target = partById(network, wholeOf(to).whole);
    if (!source || !isValve(target) || readingsAt(network, from).length === 0) {
        return null;
    }
    const middle =
        source === target
            ? { x: target.x, y: target.y - 60 }
            : { x: Math.round((source.x + target.x) / 2), y: Math.round((source.y + target.y) / 2) };
    // Off the wires, where the two are on one: over them.
    const level = Math.abs(source.y - target.y) < 40 && source !== target;
    const made = addSequence(network, "link", level ? { x: middle.x, y: middle.y - 60 } : middle);
    const kind = target.throttle ? changeSequence(made.network, made.id, { does: "pid" }) : made.network;
    return { network: setTarget(setSource(kind, made.id, from), made.id, target.id), id: made.id };
}

/** Where a line's drawn from: one of a sequence's ends (what it reads, or what it moves). */
export interface JoinFrom {
    sequence: string;
    end: "source" | "target";
}

/** A line drawn from a sequence's end to a part: what it reads, or the valve it moves. The network then, and the sequence to
 * select; or null, if it would change nothing. */
export function joined(network: Network, from: JoinFrom, to: string): { network: Network; id: string } | null {
    if (sequenceById(network, to)) {
        return null;
    }
    const id = from.sequence;
    const next = from.end === "source" ? setSource(network, id, to) : setTarget(network, id, wholeOf(to).whole);
    return next === network ? null : { network: next, id };
}

/** One of a valve's sequences moved up or down its ranking, by one. */
export function moveRank(network: Network, id: string, up: boolean): Network {
    const one = sequenceById(network, id);
    const ranked = one?.target ? rankedFor(network, one.target) : [];
    const other = one && ranked[ranked.indexOf(one) + (up ? -1 : 1)];
    if (!one || !other) {
        return network;
    }
    return {
        ...network,
        sequences: network.sequences.map((each) => (each === one ? other : each === other ? one : each)),
    };
}

/** What a link does to its valve. One that no longer always has something to say (a controller made a hold) goes over the
 * first that does, as one new to the valve would: under it, it would never move the valve. */
export function setDoes(network: Network, id: string, does: Does): Network {
    const was = sequenceById(network, id);
    const next = changeSequence(network, id, {
        does,
        ...UNFOUND,
        ...(does === "pid" || does === "lqr" ? {} : { input: null }),
    });
    const now = sequenceById(next, id);
    return was && now && alwaysActs(was) && !alwaysActs(now) ? rankedOver(next, now) : next;
}

/** A valve made a throttle valve, with its CdA by position, or a simple one again (null), which is open or closed: its fixed
 * position goes to the nearer of the two. */
export const setThrottle = (network: Network, id: string, throttle: NetworkEdge["throttle"]): Network => ({
    ...network,
    edges: network.edges.map((one) => {
        if (one.id !== id) {
            return one;
        }
        const { position } = one.settings;
        const between = throttle === null && typeof position === "number" && position > 0 && position < 1;
        return {
            ...one,
            throttle,
            ...(between ? { settings: { ...one.settings, position: position < 0.5 ? 0 : 1 } } : {}),
        };
    }),
});

/** The network with its sequences as they must be, as every change is settled: each reads a part that's there, a segment of
 * one that has them, and what it can read of it; and moves an edge that's there. */
export function settleSequences(network: Network, countIn: (id: string) => number | null): Network {
    let changed = false;
    const sequences = network.sequences.map((one) => {
        let { source, reads, target } = one;
        if (source !== null) {
            const { whole, index, kind } = wholeOf(source);
            const part = partById(network, whole);
            const count = countIn(whole);
            const inner = kind === "edge" && count !== null && index < count; // an edge between two segments
            source = !part
                ? null
                : inner
                  ? source
                  : count === null
                    ? whole
                    : `${whole}-s${Math.min(Math.max(index, 1), count)}`;
            const can = source === null ? [] : readingsAt(network, source);
            if (can.length > 0 && (reads === "" || !can.includes(reads))) {
                // A tank that's lost its gas has one temperature, as its liquid's was.
                const alike = can.find((each) => reads !== "" && READINGS[each].quantity === READINGS[reads].quantity);
                reads = alike ?? "";
            }
        }
        if (target !== null && !network.edges.some((edge) => edge.id === target)) {
            target = null;
        }
        if (source === one.source && reads === one.reads && target === one.target) {
            return one;
        }
        changed = true;
        return { ...one, source, reads, target };
    });
    return changed ? { ...network, sequences } : network;
}

/** The sequences of a network spread out (segments.ts), as it's run: one that moves an edge run as several moves each of
 * them, by a copy of its own. */
export function spreadSequences(sequences: readonly Sequence[], countIn: (id: string) => number | null): Sequence[] {
    return sequences.flatMap((one) => {
        const count = one.target === null ? null : countIn(one.target);
        return count === null
            ? [one]
            : Array.from({ length: count }, (_, at) => ({
                  ...one,
                  id: `${one.id}-s${at + 1}`,
                  name: `${one.name}-${at + 1}`.slice(-100),
                  target: `${one.target}-s${at + 1}`,
              }));
    });
}

/** The network with each valve's timer as its command (its input `command`), as a run's sent it (inputs.ts). */
export function withCommands(network: Network): Network {
    const timers = new Map(
        network.sequences.flatMap((one) =>
            one.kind === "timer" && one.target !== null && one.input !== null ? [[one.target, one.input]] : [],
        ),
    );
    return timers.size === 0
        ? network
        : {
              ...network,
              edges: network.edges.map((one) => {
                  const command = timers.get(one.id);
                  return command ? { ...one, inputs: { ...one.inputs, command } } : one;
              }),
          };
}

// --- what's wrong --------------------------------------------------------------------------------------------------

function switchProblem(one: Sequence): string | null {
    if (one.open_at === null && one.close_at === null) {
        return "Set the value it opens its valve at, or closes it at";
    }
    if (one.open_at !== null && one.close_at !== null) {
        const [above, below] = one.open_way === "above" ? [one.open_at, one.close_at] : [one.close_at, one.open_at];
        const both = one.open_way === one.close_way ? one.open_at === one.close_at : above <= below;
        if (both) {
            return "It would open and close its valve at the same readings: leave a gap between the two";
        }
    }
    return null;
}

const risingProblem = (rows: readonly [number, number][], what: string): string | null =>
    rows.length < 2
        ? "Its table needs two rows or more"
        : rows.some((row, at) => at > 0 && row[0] <= rows[at - 1]![0])
          ? `Its table's ${what} have to go up, row by row`
          : null;

/** What keeps a sequence from running, if anything (the server checks the same: fullflow/sequences.py). */
export function sequenceProblem(network: Network, one: Sequence): string | null {
    if (one.kind !== "timer") {
        const part = one.source === null ? undefined : partById(network, wholeOf(one.source).whole);
        if (!part) {
            return "Connect it to the node or edge it reads";
        }
        if (one.reads === "") {
            return `Pick what it reads of ${part.name}`;
        }
    }
    if (one.kind === "stop") {
        return one.at === null ? "Set the value it ends the run at" : null;
    }
    const valve = one.target === null ? undefined : partById(network, one.target);
    if (!valve) {
        return "Connect it to the valve it moves";
    }
    if (!isValve(valve)) {
        return `${valve.name} isn't a valve: connect it to one`;
    }
    if (one.kind === "timer") {
        const first = rankedFor(network, valve.id).find((each) => each.kind === "timer");
        return one.input === null
            ? "Give it its times"
            : first !== one
              ? `${valve.name} has another timer: only the first would ever move it. Delete one`
              : null;
    }
    if (THROTTLED.includes(one.does) && !valve.throttle) {
        return `It moves its valve part way, and ${valve.name} only opens and closes: switch it to Throttle`;
    }
    switch (one.does) {
        case "switch":
            return switchProblem(one);
        case "hold": {
            if (one.at === null) {
                return "Set the value it holds its valve past";
            }
            const wrong = one.until !== null && (one.way === "above" ? one.until > one.at : one.until < one.at);
            return wrong
                ? `It lets go where the reading's back ${one.way === "above" ? "below" : "above"} a value: that has to be ${
                      one.way === "above" ? "lower" : "higher"
                  } than where it takes hold, or the same`
                : null;
        }
        case "follow":
            return risingProblem(one.rows, "readings");
        case "lqr":
            if (one.setpoint === null && one.input === null) {
                return "Set the target it holds";
            }
            return one.proportional === null || one.integral === null
                ? "Work out its gains first (Work out gains)"
                : null;
        case "pid":
            if (one.setpoint === null && one.input === null) {
                return "Set the target it holds";
            }
            return !one.proportional && !one.integral && !one.derivative
                ? "Set its gains: with none, it never moves its valve"
                : null;
    }
}

/** What keeps the network's sequences from running, by id, and a throttle valve whose table's wrong. Steady, they don't act,
 * so they can be unfinished. */
export function sequenceProblems(network: Network): Map<string, string> {
    const problems = new Map<string, string>();
    for (const edge of network.edges) {
        const wrong = isValve(edge) && edge.throttle?.curve ? risingProblem(edge.throttle.curve, "positions") : null;
        if (wrong) {
            problems.set(edge.id, `CdA by position: ${wrong.toLowerCase()}`);
        }
    }
    if (network.run.mode === "steady") {
        return problems;
    }
    for (const one of network.sequences) {
        const wrong = sequenceProblem(network, one);
        if (wrong) {
            problems.set(one.id, wrong);
        }
    }
    return problems;
}

// --- in words ------------------------------------------------------------------------------------------------------

const seconds = (value: number): string => `${Number(value.toPrecision(4))} s`;
const after = (delay: number): string => (delay > 0 ? ` after ${seconds(delay)}` : "");

const at = (position: number): string =>
    position === 0 ? "closed" : position === 1 ? "open" : `${Number((position * 100).toPrecision(3))}%`;

/** A reading's value, short: "565 psia". */
export const readingText = (one: Sequence, value: number, units: NetworkUnits): string => {
    const quantity = quantityOf(one);
    const shown = Number(toShown(quantity, value, units).toPrecision(4));
    return `${shown.toLocaleString("en-US")} ${unitLabel(quantity, units)}`.trim();
};

const past = (one: Sequence, way: Way, value: number, units: NetworkUnits): string =>
    `${way === "above" ? ">" : "<"} ${readingText(one, value, units)}`;

/** What a sequence does, in a few words, as its block says it. */
export function summaryOf(one: Sequence, units: NetworkUnits): string {
    if (one.kind === "timer") {
        const { input } = one;
        const late = one.delay > 0 ? `, ${seconds(one.delay)} late` : "";
        if (input === null) {
            return "No times yet";
        }
        if (input.source !== "table") {
            return `${input.source === "csv" ? input.file : input.channel || "A Yorg channel"}${late}`;
        }
        const rows = input.rows.map(([t, v], index) => (index === 0 && t <= 0 ? at(v) : `${at(v)} ${seconds(t)}`));
        const said = rows.length > 3 ? `${rows.slice(0, 2).join(", ")}, …` : rows.join(", ");
        return said[0]!.toUpperCase() + said.slice(1) + late;
    }
    if (one.kind === "stop") {
        return one.at === null ? "No value yet" : `End ${past(one, one.way, one.at, units)}${after(one.delay)}`;
    }
    switch (one.does) {
        case "switch": {
            const rules = [
                one.open_at === null
                    ? []
                    : [`open ${past(one, one.open_way, one.open_at, units)}${after(one.open_delay)}`],
                one.close_at === null
                    ? []
                    : [`close ${past(one, one.close_way, one.close_at, units)}${after(one.close_delay)}`],
            ].flat();
            const said = rules.join(", ");
            return said ? said[0]!.toUpperCase() + said.slice(1) : "No values yet";
        }
        case "hold":
            return one.at === null
                ? "No value yet"
                : `Keep ${at(one.position)} ${past(one, one.way, one.at, units)}${after(one.delay)}`;
        case "pid":
        case "lqr": {
            const name = one.does.toUpperCase();
            return one.input
                ? `${name} to a target over time`
                : one.setpoint === null
                  ? `${name}, no target yet`
                  : `${name} to ${readingText(one, one.setpoint, units)}`;
        }
        case "follow":
            return one.reads === "" ? "Schedule by reading" : `Schedule by ${READINGS[one.reads].label.toLowerCase()}`;
    }
}

/** A gain in the network's units, and what it's in: % of the valve's travel for each unit the reading's off by (for an
 * integral, each second of it too; for a derivative, each unit a second it changes by). */
export function gainScale(one: Sequence, units: NetworkUnits): { scale: number; unit: string } {
    const quantity = quantityOf(one);
    const each = toShown(quantity, 1, units) - toShown(quantity, 0, units);
    // A difference's unit: a pressure's without its "a".
    const unit = unitLabel(quantity === "pressure" ? "pressure_drop" : quantity, units);
    return { scale: 100 / each, unit };
}
