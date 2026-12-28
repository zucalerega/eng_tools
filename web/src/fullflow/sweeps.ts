import { formatNumber, parseNumber } from "../diagram/units";
import { applies, defaultsOf, type Output, type PartKind, type Quantity } from "../systemModels";
import type { SweepDetail, SweepRecord } from "./api";
import { phaseOf, type FluidInfo } from "./fluids";
import { followedOf } from "./inputs";
import { anchorsOf, edgeKnob } from "./measured";
import {
    cdOf,
    isEdge,
    partById,
    partsOf,
    setCd,
    setMix,
    setSetting,
    settingsRun,
    settle,
    type Network,
    type NetworkUnits,
    type Part,
    type Values,
} from "./network";
import { channelName, outputsOf } from "./runs";
import { spread } from "./segments";
import {
    changeSequence,
    gainScale,
    holdsTarget,
    isValve,
    quantityOf,
    rankedFor,
    type Reads,
    type Sequence,
} from "./sequences";
import { heatFields, pastWhole, type HeatKind } from "./solids";
import { shownText, toShown, typedValue, unitLabel } from "./units";

// Sweeps (docs/fullflow.md, "Sweeps"): the network run again and again with a setting or two stepped through values, or,
// for a sensitivity, each of many settings moved a little to either side. This is what can be swept (settingsOf), what
// each run changes of the network (pointsOf: the server runs what it's sent, as it would with that typed in), and what a
// sweep's results are read as. SweepDialog.tsx sets one up, and SweepViewer.tsx plots it beside the network.

/** A setting that can be swept: whose, what it's called, its value now and its limits (SI), and the network with it set. */
export interface Sweepable {
    key: string; // "p2.cda", kept with a sweep to find it again
    part: string; // the part's id, or the sequence's
    name: string; // and its name
    label: string;
    quantity: Quantity;
    gain?: Gain; // a controller's gain, shown per what it reads
    value: number;
    least: number | null;
    most: number | null;
    set: (network: Network, value: number) => Network;
}

/** A controller's gain: of the reading's unit, and whether it's per second of it, or per how fast it changes. */
interface Gain {
    reads: Reads;
    by: "" | "·s" | "/s";
}

/** One of a sweep's settings, as it's kept with the sweep: what it was, and the values it took (SI; none: a sensitivity's). */
export type Axis = Pick<Sweepable, "key" | "part" | "name" | "label" | "quantity" | "gain" | "value"> & {
    values: number[];
};

/** What one of a sweep's runs is: the network as it was (base), a setting moved a little to one side (side, to value), or
 * a point of the sweep, at the values its settings have there (at: which of each axis's). */
export type PointRole =
    { role: "base" } | { role: "side"; axis: number; value: number } | { role: "grid"; at: number[] };

/** What's kept with a sweep, to plot it by: its settings, its runs, and the parts its results are of. */
export interface SweepSetup {
    format: 1;
    axes: Axis[];
    points: PointRole[];
    parts: Record<string, { name: string; type: string }>;
}

/** One change to the network at a point, as the server takes it (server: fullflow/sweeps.py ChangeIn). */
export interface Change {
    where: "nodes" | "edges" | "sequences" | "run";
    id?: string;
    path: (string | number)[];
    value?: unknown;
    gone?: boolean;
}

export const MOST_POINTS = 400; // the server's
export const MOST_VALUES = 101; // of one setting
export const SIDE = 0.005; // how far a slope's runs are to each side, as a share of the setting
const TIGHT = 1e-9; // and how closely they're solved: a difference that small mustn't be the solver's
const CURVED = 0.25; // how far apart a slope's two sides are before it's said to be curved there

// --- what can be swept ---------------------------------------------------------------------------------------------

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

type Fluids = ReadonlyMap<string, FluidInfo>;
type Kinds = ReadonlyMap<string, PartKind>;

/** Every setting of a network a sweep can step through, part by part, then its sequences': its numbers, but those that
 * follow a series over time, those an anchor moves, and those that do nothing as it runs (steady: a node's starting
 * pressure, and every sequence's). */
export function settingsOf(network: Network, kinds: Kinds, fluids: Fluids): Sweepable[] {
    const steady = network.run.mode === "steady";
    const anchored = new Set(
        anchorsOf(network, kinds).flatMap((one) => {
            const part = partById(network, one.part);
            return part && isEdge(part) ? [`${part.id}.${edgeKnob(part.type)}`] : [];
        }),
    );
    const found = partsOf(network).flatMap((part) =>
        part.domain === "thermal"
            ? solidSettings(network, part, kinds)
            : part.domain === "fluid"
              ? fluidSettings(network, part, kinds, fluids, steady, anchored)
              : [],
    );
    return steady ? found : [...found, ...network.sequences.flatMap(sequenceSettings)];
}

/** A plain setting of a part, if it has a number. */
function plain(
    part: Part,
    key: string,
    label: string,
    quantity: Quantity,
    more: { least?: number | null; most?: number | null; otherwise?: number | null } = {},
): Sweepable[] {
    const value = num(part.settings[key]) ?? more.otherwise ?? null;
    return value === null
        ? []
        : [
              {
                  key: `${part.id}.${key}`,
                  part: part.id,
                  name: part.name,
                  label,
                  quantity,
                  value,
                  least: more.least ?? null,
                  most: more.most ?? null,
                  set: (network, to) => setSetting(network, part.id, key, to),
              },
          ];
}

/** Whether a value a part follows is over time (rows, a file, a channel), so it has no one value to sweep. */
const overTime = (part: Part, link: string): boolean => {
    const input = part.inputs[link];
    return !!input && (input.source !== "table" || input.rows.length > 1);
};

function fluidSettings(
    network: Network,
    part: Part,
    kinds: Kinds,
    fluids: Fluids,
    steady: boolean,
    anchored: ReadonlySet<string>,
): Sweepable[] {
    const kind = kinds.get(part.type);
    if (!kind) {
        return [];
    }
    const all: Values = { ...defaultsOf(kind), ...settingsRun(part, network.run) };
    const skip = new Set(
        followedOf(part, kind)
            .filter((one) => overTime(part, one.link.key))
            .map((one) => one.setting),
    );
    if (!isEdge(part)) {
        const inside = part.role === "interior";
        // Steady, only a tank's own pressure and temperature hold: any other node's are worked out from what's around it.
        const holds = !inside || !steady || part.type === "tank";
        const values = [
            ...(inside && (!steady || part.segments !== null)
                ? plain(part, "volume", "Volume", "volume", { least: 0 })
                : []),
            ...(holds && !skip.has("pressure") ? plain(part, "pressure", "Pressure", "pressure", { least: 0 }) : []),
            ...(holds && !skip.has("temperature")
                ? plain(part, "temperature", "Temperature", "temperature", { least: 0 })
                : []),
            ...(part.segments !== null
                ? [
                      ...plain(part, "length", "Length", "length", { least: 0 }),
                      ...plain(part, "roughness", "Absolute roughness", "roughness", { least: 0, most: 0.01 }),
                  ]
                : []),
            ...(inside && !steady ? fillOf(part, fluids) : []),
        ];
        const shown = kind.settings.filter(
            (one) =>
                !["volume", "pressure", "temperature", "density", "viscosity", "vapor_pressure"].includes(one.key) &&
                !["liquid_volume", "gas_temperature"].includes(one.key) &&
                one.quantity !== "choice" &&
                applies(one.only_when, all) &&
                !(one.key === "collapse_factor" && (all.mixing === "apart" || steady)),
        );
        return [
            ...values,
            ...shown.flatMap((one) =>
                plain(part, one.key, one.label, one.quantity, {
                    least: one.minimum,
                    most: one.maximum,
                    otherwise: num(one.default),
                }),
            ),
        ];
    }
    return kind.settings.flatMap((one) => {
        const limits = { least: one.minimum, most: one.maximum, otherwise: num(one.default) };
        if (
            one.quantity === "choice" ||
            ["closed_value", "open_value", "cd", "bore"].includes(one.key) ||
            anchored.has(`${part.id}.${one.key}`) ||
            !applies(one.only_when, all)
        ) {
            return [];
        }
        if (one.key === "position") {
            // Anywhere from closed (0) to open (1), while nothing else moves it.
            const moved = !steady && rankedFor(network, part.id).length > 0;
            return isValve(part) && !moved
                ? plain(part, "position", "Fixed position", one.quantity, { ...limits, least: 0, most: 1 })
                : [];
        }
        if (one.key === "opening_time" && (steady || rankedFor(network, part.id).length === 0)) {
            return [];
        }
        if (one.key === "cda" && all.size_by === "cd") {
            const cd = cdOf(part.settings);
            const bore = num(part.settings.bore);
            return cd === null || bore === null
                ? []
                : [
                      {
                          ...plain(part, "cda", "Cd", "ratio", limits)[0]!,
                          key: `${part.id}.cd`,
                          value: Number(cd.toPrecision(12)),
                          most: 2,
                          set: (from: Network, to: number) => setCd(from, part.id, { cd: to }),
                      },
                      {
                          ...plain(part, "bore", "Orifice diameter", "diameter", { least: 1e-6, most: 10 })[0]!,
                          set: (from: Network, to: number) => setCd(from, part.id, { bore: to }),
                      },
                  ];
        }
        if (one.key === "cda" && all.size_by === "cv") {
            return plain(part, "cda", "Flow coefficient", "flow_coefficient", limits);
        }
        return plain(part, one.key, one.label, one.quantity, limits);
    });
}

/** How full a tank starts: its liquid's share, with its gas's the rest. */
function fillOf(part: Part, fluids: Fluids): Sweepable[] {
    const rows = isEdge(part) ? [] : (part.mix?.rows ?? []);
    const liquid = rows.findIndex((one) => phaseOf(one.fluid, fluids) === "liquid");
    const gas = rows.findIndex((one) => phaseOf(one.fluid, fluids) === "gas");
    const x = rows[liquid]?.x;
    if (isEdge(part) || !part.mix || rows.length !== 2 || liquid < 0 || gas < 0 || typeof x !== "number") {
        return [];
    }
    const mix = part.mix;
    return [
        {
            key: `${part.id}.mix`,
            part: part.id,
            name: part.name,
            label: mix.basis === "volume" ? "Liquid, by volume" : "Liquid, by mass",
            quantity: "percent",
            value: x,
            least: 0,
            most: 1,
            set: (network, to) =>
                setMix(network, part.id, {
                    ...mix,
                    rows: mix.rows.map((one, at) => ({ ...one, x: at === liquid ? to : Number((1 - to).toFixed(12)) })),
                }),
        },
    ];
}

function solidSettings(network: Network, part: Part, kinds: Kinds): Sweepable[] {
    if (isEdge(part)) {
        return part.type
            ? heatFields(part.type as HeatKind, part.settings, pastWhole(network, part)).flatMap((one) =>
                  plain(part, one.key, one.label, one.quantity, {
                      least: 0,
                      most: one.most ?? null,
                      otherwise: one.otherwise ?? null,
                  }),
              )
            : [];
    }
    const followed = followedOf(part, kinds.get(part.type));
    const varies = new Set(followed.filter((one) => overTime(part, one.link.key)).map((one) => one.setting));
    return [
        ...(varies.has("temperature") ? [] : plain(part, "temperature", "Temperature", "temperature", { least: 0 })),
        ...plain(part, "mass", "Mass", "mass", { least: 0 }),
        ...plain(part, "volume", "Volume", "volume", { least: 0 }),
        ...(part.segments !== null ? plain(part, "length", "Length", "length", { least: 0 }) : []),
        ...followed
            .filter((one) => one.setting !== "temperature" && !varies.has(one.setting))
            .flatMap((one) => plain(part, one.setting, one.label, one.quantity)),
    ];
}

function sequenceSettings(one: Sequence): Sweepable[] {
    const reading = quantityOf(one);
    const at = (key: keyof Sequence, label: string, quantity: Quantity, more: Partial<Sweepable> = {}): Sweepable[] => {
        const value = num(one[key]);
        return value === null
            ? []
            : [
                  {
                      key: `${one.id}.${key}`,
                      part: one.id,
                      name: one.name,
                      label,
                      quantity,
                      value,
                      least: null,
                      most: null,
                      set: (network, to) => changeSequence(network, one.id, { [key]: to }),
                      ...more,
                  },
              ];
    };
    const delay = (key: keyof Sequence, label = "Delay") => at(key, label, "time", { least: 0 });
    if (one.kind === "timer") {
        return delay("delay");
    }
    if (one.kind === "stop") {
        return [...at("at", "Ends the run at", reading), ...delay("delay")];
    }
    if (one.does === "switch") {
        return (["open", "close"] as const).flatMap((way) =>
            one[`${way}_at`] === null
                ? []
                : [
                      ...at(`${way}_at`, way === "open" ? "Open at" : "Close at", reading),
                      ...delay(`${way}_delay`, way === "open" ? "Open delay" : "Close delay"),
                  ],
        );
    }
    if (one.does === "hold") {
        return [
            ...at("at", "While past", reading),
            ...at("until", "Until", reading),
            ...at("position", "Kept at", "percent", { least: 0, most: 1 }),
            ...delay("delay"),
            ...delay("until_delay", "Delay until let go"),
        ];
    }
    if (!holdsTarget(one)) {
        return [];
    }
    const gain = (key: "proportional" | "integral" | "derivative", label: string, by: Gain["by"]) =>
        at(key, label, "number", { least: 0, gain: { reads: one.reads, by } });
    return [
        ...(one.input ? [] : at("setpoint", "Target", reading)),
        ...gain("proportional", "Proportional", ""),
        ...gain("integral", "Integral", "·s"),
        ...gain("derivative", "Derivative", "/s"),
    ];
}

// --- values, as they're shown --------------------------------------------------------------------------------------

type Shown = Pick<Axis, "quantity" | "gain">;
const gainOf = (gain: Gain, units: NetworkUnits) => gainScale({ reads: gain.reads } as Sequence, units);

/** A setting's value in the network's units, its unit, and back. */
export const shownValue = (of: Shown, si: number, units: NetworkUnits): number =>
    of.gain ? si * gainOf(of.gain, units).scale : toShown(of.quantity, si, units);
export const shownUnit = (of: Shown, units: NetworkUnits): string =>
    of.gain ? `% per ${gainOf(of.gain, units).unit || "unit"}${of.gain.by}` : unitLabel(of.quantity, units);
export function readValue(of: Shown, typed: string, units: NetworkUnits): number | null {
    if (!of.gain) {
        return typedValue(of.quantity, typed, units);
    }
    const number = parseNumber(typed);
    return number === null ? null : Number((number / gainOf(of.gain, units).scale).toPrecision(12));
}
/** A number to a few digits: "0.0213". */
export const brief = (value: number, digits = 4): string => formatNumber(Number(value.toPrecision(digits)));
export const settingText = (of: Shown, si: number, units: NetworkUnits, digits = 5): string =>
    `${brief(shownValue(of, si, units), digits)} ${shownUnit(of, units)}`.trim();
export const boxText = (of: Shown, si: number, units: NetworkUnits): string =>
    of.gain ? formatNumber(shownValue(of, si, units)) : shownText(of.quantity, si, units);
export const axisName = (axis: Pick<Axis, "name" | "label">): string => `${axis.name} · ${axis.label}`;

// --- a sweep's runs ------------------------------------------------------------------------------------------------

/** Values evenly spaced from one to another. */
export const stepped = (from: number, to: number, count: number): number[] =>
    Array.from({ length: count }, (_, at) =>
        at === count - 1 ? to : Number((from + ((to - from) * at) / (count - 1)).toPrecision(12)),
    );

/** Where a setting's sweep starts out: 20% to each side of its value (5% for a temperature, whose 20% is a different
 * fluid), within its limits; null for one that's 0, which has no share to go by. */
export function usualRange(of: Sweepable): [number, number] | null {
    if (of.value === 0) {
        return null;
    }
    const share = of.quantity === "temperature" ? 0.05 : 0.2;
    const ends = [of.value * (1 - share), of.value * (1 + share)].map((one) =>
        Number(Math.min(of.most ?? Infinity, Math.max(of.least ?? -Infinity, one)).toPrecision(6)),
    );
    return [Math.min(...ends), Math.max(...ends)];
}

/** 0 to count - 1, the ends first, then halfway between, and so on: a sweep's whole range shows early, and one that's
 * stopped has covered it. */
export function coarseFirst(count: number): number[] {
    const order = count === 1 ? [0] : [0, count - 1];
    const taken = new Set(order);
    for (let step = count - 1; taken.size < count; step /= 2) {
        for (let at = step / 2; at < count - 1; at += step) {
            const index = Math.round(at);
            if (!taken.has(index)) {
                taken.add(index);
                order.push(index);
            }
        }
    }
    return order;
}

/** A sweep's runs, in the order they're made: the network as it is, for a steady one-setting sweep a little to each side
 * of that (the slope there), then its points. */
export function sweepPoints(axes: readonly Axis[], swept: readonly Sweepable[], steady: boolean): PointRole[] {
    const orders = axes.map((one) => coarseFirst(one.values.length));
    const [first = [], second] = orders;
    const grid = second
        ? first
              .flatMap((a, i) => second.map((b, j) => ({ at: [a, b], late: Math.max(i, j) })))
              .sort((a, b) => a.late - b.late)
              .map((one) => one.at)
        : first.map((a) => [a]);
    return [
        { role: "base" },
        ...(steady && swept.length === 1 ? sidesOf(swept[0]!, 0) : []),
        ...grid.map((at): PointRole => ({ role: "grid", at })),
    ];
}

/** A little to each side of a setting's value (one side, where the other's past its limits; none, where it's 0). */
export const sidesOf = (one: Sweepable, axis: number): PointRole[] =>
    one.value === 0
        ? []
        : [1, -1]
              .map((side) => Number((one.value * (1 + side * SIDE)).toPrecision(12)))
              .filter((value) => (one.most === null || value <= one.most) && (one.least === null || value >= one.least))
              .map((value) => ({ role: "side", axis, value }));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What's different between two of the same part's (or sequence's) settings, as changes to the first. */
function differences(
    where: Change["where"],
    id: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    path: string[],
): Change[] {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key): Change[] => {
        const [was, is] = [before[key], after[key]];
        if (is === was || same(was, is)) {
            return [];
        }
        if (is === undefined) {
            return [{ where, id, path: [...path, key], gone: true }];
        }
        const plainObject = (one: unknown): one is Record<string, unknown> =>
            typeof one === "object" && one !== null && !Array.isArray(one);
        return plainObject(was) && plainObject(is)
            ? differences(where, id, was, is, [...path, key])
            : [{ where, id, path: [...path, key], value: is }];
    });
}

const RUN_BY = ["settings", "mix", "type"] as const; // what of a part a run reads that a setting changes

/** What a changed network runs differently, segment by segment, as the server's told. */
export function changesBetween(before: Network, after: Network): Change[] {
    const [was, is] = [spread(before), spread(after)];
    const of = (where: "nodes" | "edges") => {
        const then = new Map((was[where] as Part[]).map((one) => [one.id, one]));
        return (is[where] as Part[]).flatMap((one) => {
            const old = then.get(one.id);
            return !old || old === one
                ? []
                : RUN_BY.flatMap((key) => differences(where, one.id, { [key]: old[key] }, { [key]: one[key] }, []));
        });
    };
    const then = new Map(was.sequences.map((one) => [one.id, one]));
    return [
        ...of("nodes"),
        ...of("edges"),
        ...is.sequences.flatMap((one) => {
            const old = then.get(one.id);
            return old ? differences("sequences", one.id, { ...old }, { ...one }, []) : [];
        }),
    ];
}

/** The network with a point's settings. */
export function networkAt(
    network: Network,
    swept: readonly Sweepable[],
    axes: readonly Axis[],
    point: PointRole,
): Network {
    if (point.role === "base") {
        return network;
    }
    if (point.role === "side") {
        return swept[point.axis]!.set(network, point.value);
    }
    return swept.reduce((now, one, axis) => one.set(now, axes[axis]!.values[point.at[axis]!]!), network);
}

/** Each point's changes to the network, for the server. The runs slopes are made of are solved closer than the network
 * asks. */
export function changesOf(
    network: Network,
    swept: readonly Sweepable[],
    axes: readonly Axis[],
    points: readonly PointRole[],
    kinds: Kinds,
    fluids: Fluids,
): { changes: Change[] }[] {
    const slopes = points.some((one) => one.role === "side");
    const rtol = Math.min(network.run.rtol, network.run.mode === "steady" ? TIGHT : 1e-7);
    const base = settle(network, fluids, kinds);
    return points.map((point) => ({
        changes: [
            ...(slopes && point.role !== "grid" && rtol !== network.run.rtol
                ? [{ where: "run" as const, path: ["rtol"], value: rtol }]
                : []),
            ...changesBetween(base, settle(networkAt(network, swept, axes, point), fluids, kinds)),
        ],
    }));
}

export const axisOf = ({ key, part, name, label, quantity, gain, value }: Sweepable, values: number[] = []): Axis => ({
    ...{ key, part, name, label, quantity, value, values },
    ...(gain ? { gain } : {}),
});

/** The parts a network's results are of, by id, as a sweep keeps them: a part renamed or deleted since is still named. */
export const partsNamed = (network: Network): SweepSetup["parts"] =>
    Object.fromEntries(partsOf(spread(network)).map((one) => [one.id, { name: one.name, type: one.type }]));

// --- its results ----------------------------------------------------------------------------------------------------

export type Read = "last" | "high" | "low" | "mean";
export const READS: Record<Read, string> = { last: "Final", high: "Highest", low: "Lowest", mean: "Average" };

/** One of a sweep's outputs: its key ("p2.mass_flow"), whose it is, and what it is. */
export interface Result {
    key: string;
    part: string;
    name: string; // "Injector · Mass flow"
    output: Output;
    main: boolean; // one of a part's own (P, T, ṁ), not its details
}

/** A sweep, as it's read: its settings and runs, and what's come of them so far. */
export interface Sweep extends Omit<SweepDetail, "setup" | "records"> {
    setup: SweepSetup;
    records: Map<number, SweepRecord>; // by its point
}

/** A setup as the server kept it, or null for one this page can't read. */
export const readSetup = (raw: Record<string, unknown>): SweepSetup | null =>
    raw.format === 1 && Array.isArray(raw.axes) && Array.isArray(raw.points) ? (raw as unknown as SweepSetup) : null;

/** What a sweep's runs reported that this page can name, part by part. */
export function resultsOf(sweep: Pick<Sweep, "names" | "setup">, kinds: Kinds): Result[] {
    return sweep.names.flatMap((key) => {
        const dot = key.indexOf(".");
        const id = key.slice(0, dot);
        const part = sweep.setup.parts[id];
        const kind = part && kinds.get(part.type);
        const output = kind && outputsOf(kind).find((one) => one.key === key.slice(dot + 1));
        return part && kind && output
            ? [{ key, part: id, name: channelName(part, output), output, main: kind.outputs.includes(output) }]
            : [];
    });
}

/** The result to plot first: the selected part's own, or a swept part's, or the first flow there is. A swept node that's
 * held (any steady, or a boundary) is what it's swept to, so not its own; nor is a setting swept plotted against itself. */
export function usualResult(
    results: readonly Result[],
    prefer: Iterable<string>,
    sweep: SweepSetup,
    steady: boolean,
): string | null {
    const held = (id: string) => steady || ["source", "outlet"].includes(sweep.parts[id]?.type ?? "");
    const swept = new Set(sweep.axes.filter((one) => held(one.part)).map((one) => one.key));
    const own = (id: string) => results.filter((one) => one.part === id && one.main && !swept.has(one.key));
    const flowIn = (mine: readonly Result[]) => mine.find((one) => one.output.key === "mass_flow");
    for (const id of prefer) {
        const found = flowIn(own(id)) ?? own(id)[0];
        if (found) {
            return found.key;
        }
    }
    // A sensitivity's settings are every part's, so none of them is the one to look at.
    for (const { part } of sweep.axes.length <= 2 ? sweep.axes : []) {
        const found = flowIn(own(part)) ?? (held(part) ? undefined : own(part)[0]);
        if (found) {
            return found.key;
        }
    }
    return (flowIn(results) ?? results[0])?.key ?? null;
}

/** A run's reading of a result (SI), or null: it failed, or hasn't one. */
export function readingOf(sweep: Sweep, point: number, key: string, read: Read): number | null {
    const at = sweep.names.indexOf(key);
    return at < 0 ? null : (sweep.records.get(point)?.[read]?.[at] ?? null);
}

/** What a setting does to a result where the network is: the slope (SI per SI), and how the result moves for 1% more of
 * the setting, as a share of itself (null: it's 0, so it has none). curved: the slopes to each side are far apart, so it's
 * the average of the two. */
export interface Slope {
    axis: number;
    slope: number;
    share: number | null;
    curved: boolean;
}

/** Each setting's slope, from its runs a little to each side; or why it has none. */
export function slopesOf(sweep: Sweep, key: string, read: Read): { slopes: Slope[]; failed: Map<number, string> } {
    const base = sweep.setup.points.findIndex((one) => one.role === "base");
    const here = readingOf(sweep, base, key, read);
    const slopes: Slope[] = [];
    const failed = new Map<number, string>();
    sweep.setup.axes.forEach((axis, index) => {
        const sides = sweep.setup.points.flatMap((point, at) =>
            point.role === "side" && point.axis === index
                ? [{ value: point.value, reading: readingOf(sweep, at, key, read), record: sweep.records.get(at) }]
                : [],
        );
        const there = sides.flatMap((one) => (one.reading === null ? [] : [{ ...one, reading: one.reading }]));
        const each = there.flatMap((one) => (here === null ? [] : [(one.reading - here) / (one.value - axis.value)]));
        const wrong = sides.find((one) => one.record?.failed)?.record?.failed;
        if (there.length === 2) {
            const [up, down] = there as [(typeof there)[number], (typeof there)[number]];
            const slope = (up.reading - down.reading) / (up.value - down.value);
            const noise = here === null ? 0 : (1e-6 * Math.abs(here)) / Math.abs(up.value - axis.value);
            slopes.push({
                axis: index,
                slope,
                share: here === null || here === 0 ? null : (slope * axis.value) / here,
                curved:
                    each.length === 2 &&
                    Math.abs(each[0]! - each[1]!) >
                        Math.max(CURVED * Math.max(Math.abs(each[0]!), Math.abs(each[1]!)), noise),
            });
        } else if (each.length === 1 && (sides.length === 1 || wrong)) {
            slopes.push({
                axis: index,
                slope: each[0]!,
                share: here === null || here === 0 ? null : (each[0]! * axis.value) / here,
                curved: false,
            });
        } else if (wrong) {
            failed.set(index, wrong);
        }
    });
    return { slopes, failed };
}

/** The smallest share of a result a slope's runs can tell from none: they're solved to TIGHT over a step of SIDE. */
export const NO_EFFECT = 1e-5;

/** What a point of a sweep is, in words: "Vent · CdA 0.02 in², Tank · Pressure 300 psia". */
export function pointWords(setup: SweepSetup, point: PointRole, units: NetworkUnits): string {
    if (point.role === "base") {
        return "As the network was";
    }
    if (point.role === "side") {
        const axis = setup.axes[point.axis]!;
        return `${axisName(axis)} ${settingText(axis, point.value, units)}`;
    }
    return setup.axes
        .map((axis, at) => `${axisName(axis)} ${settingText(axis, axis.values[point.at[at]!]!, units)}`)
        .join(", ");
}

/** The network with the settings one of a sweep's points had, or null where one of them isn't there to set any more. */
export function usePoint(
    network: Network,
    setup: SweepSetup,
    point: PointRole,
    now: readonly Sweepable[],
): Network | null {
    const wanted =
        point.role === "side"
            ? [[setup.axes[point.axis]!, point.value] as const]
            : setup.axes.map(
                  (axis, at) => [axis, point.role === "base" ? axis.value : axis.values[point.at[at]!]!] as const,
              );
    let made = network;
    for (const [axis, value] of wanted) {
        const setting = now.find((one) => one.key === axis.key);
        if (!setting) {
            return null;
        }
        made = setting.set(made, value);
    }
    return made;
}

const quoted = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** A sweep as a CSV file: a row for each run, with its settings, why it failed, and every result (over time, each of its
 * final, highest, lowest, and average), in the network's units. */
export function sweepCsv(sweep: Sweep, kinds: Kinds, units: NetworkUnits): string {
    const { axes, points } = sweep.setup;
    const results = resultsOf(sweep, kinds);
    const reads: Read[] = sweep.mode === "steady" ? ["last"] : ["last", "high", "low", "mean"];
    const titled = (name: string, unit: string) => `${name}${unit ? ` (${unit})` : ""}`;
    const head = [
        "Run",
        ...axes.map((axis) => titled(axisName(axis), shownUnit(axis, units))),
        ...results.flatMap((one) =>
            reads.map((read) =>
                titled(
                    `${one.name}${sweep.mode === "steady" ? "" : `, ${READS[read].toLowerCase()}`}`,
                    unitLabel(one.output.quantity, units),
                ),
            ),
        ),
        "Notes",
    ];
    const rows = points.flatMap((point, at) => {
        const record = sweep.records.get(at);
        if (!record) {
            return [];
        }
        const valueOn = (axis: Axis, index: number) =>
            point.role === "grid"
                ? axis.values[point.at[index]!]!
                : point.role === "side" && point.axis === index
                  ? point.value
                  : axis.value;
        return [
            [
                String(at + 1),
                ...axes.map((axis, index) => formatNumber(shownValue(axis, valueOn(axis, index), units))),
                ...results.flatMap((one) =>
                    reads.map((read) => {
                        const value = readingOf(sweep, at, one.key, read);
                        return value === null ? "" : formatNumber(toShown(one.output.quantity, value, units));
                    }),
                ),
                [record.failed ? `Failed: ${record.failed}` : "", ...record.notes].filter(Boolean).join(" "),
            ],
        ];
    });
    return [head, ...rows].map((row) => row.map(quoted).join(",")).join("\n") + "\n";
}
