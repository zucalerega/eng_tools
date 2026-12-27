import { applies, defaultsOf, type Link, type Output, type PartKind, type Quantity } from "../systemModels";
import { channelToSI, windowOf, yorg, type Series, type YorgTestDetail } from "./inputs";
import {
    activeTest,
    isEdge,
    partById,
    partsOf,
    type Measured,
    type Network,
    type NetworkEdge,
    type Part,
    type TestConfig,
    type Values,
} from "./network";
import { outputsOf } from "./runs";
import { spread } from "./segments";

/** The setting an anchored edge moves (server: runs.EDGE_KNOB), and what it's called: its CdA, but for those that have
 * none (a line's fittings' K, a pump's shutoff head, a turbine's flow parameter, a nozzle's throat area). */
export const EDGE_KNOBS: Record<string, [string, string]> = {
    line: ["loss_coefficient", "fittings' K"],
    gas_line: ["loss_coefficient", "fittings' K"],
    pump: ["shutoff_head", "shutoff head"],
    turbine: ["flow_parameter", "flow parameter"],
    nozzle: ["throat_area", "throat area"],
};

/** The setting an anchored edge of a type moves. */
export const edgeKnob = (type: string): string => EDGE_KNOBS[type]?.[0] ?? "cda";

// What a test measured, against the network (its test configs, network.ts): each part's "Measured by" rows, the
// channels they read from the picked config's Yorg test (sent with a run, by part id.link, as the server's runs take
// them: server fullflow/runs.py), and the anchors among them, which hold the model to what was measured. The rules for
// what can be anchored, and what holds the model too tight, are the server's (runs.anchored); they're said here too,
// as the red dot, so a run isn't started only to be refused.

/** A link a part can be measured by, as its inspector shows it. */
export interface MeasuredLink {
    link: Link;
    label: string;
    quantity: Quantity;
    anchorable: boolean;
    note: string; // what anchoring it does, or why it can't be
}

const settingsOf = (part: Part, kind: PartKind): Values => ({
    ...defaultsOf(kind),
    ...part.settings,
});

/** The output a measured link is compared with: an edge's flow (its mass flow), or the part's value of its name. */
export const outputOf = (link: Link): string => (link.quantity === "mass_flow" ? "mass_flow" : link.key);

/**
 * What a part can be measured by, as its type is set up: what the catalog compares with a test (a junction's pressure,
 * an edge's flow or ΔP, a tank's pressure and temperatures), and an ullage tank's liquid temperature, which its liquid
 * follows. An edge's flow or ΔP anchors its CdA (a line's, its fittings' K); a node's pressure, and a gas's
 * temperature with it, anchors as a pin.
 */
export function measuredLinksOf(part: Part, kind: PartKind | undefined): MeasuredLink[] {
    if (!kind || (part.domain !== "fluid" && (part.domain !== "thermal" || isEdge(part)))) {
        return [];
    }
    const settings = settingsOf(part, kind);
    const edge = isEdge(part);
    const knob = EDGE_KNOBS[part.type]?.[1] ?? "CdA";
    return kind.links.flatMap((link): MeasuredLink[] => {
        if (!applies(link.only_when, settings)) {
            return [];
        }
        const role = applies(link.start_when, settings) ? "start" : link.role;
        const liquid = part.type === "tank" && link.key === "temperature" && settings.mode === "ullage";
        if (role !== "start" && role !== "sensor" && !liquid) {
            return [];
        }
        const base = { link, label: link.key === "pressure_drop" ? "ΔP" : link.label, quantity: link.quantity };
        if (part.domain === "thermal") {
            return [{ ...base, anchorable: false, note: "Compared with the model, and fitted to" }];
        }
        if (part.segment?.kind === "segment") {
            return [
                { ...base, anchorable: false, note: "One of the edges to a node's segments: compared, not anchored" },
            ];
        }
        if (part.segment) {
            return [{ ...base, anchorable: false, note: "Between two segments: compared, not anchored" }];
        }
        if (edge) {
            return [
                {
                    ...base,
                    anchorable: true,
                    note: `Anchored, its ${knob} moves until its ${base.label === "ΔP" ? "ΔP" : "flow"} is what was measured`,
                },
            ];
        }
        if (liquid) {
            return [{ ...base, anchorable: false, note: "Its liquid follows it, anchored or not" }];
        }
        if (part.type === "outlet") {
            return [
                { ...base, anchorable: false, note: "Compared with the model, and fitted to: it can't be anchored" },
            ];
        }
        if (part.type === "junction" && link.key === "temperature") {
            return [
                {
                    ...base,
                    anchorable: false,
                    note: "Its temperature follows what flows in: compared, not anchored",
                },
            ];
        }
        return [
            {
                ...base,
                anchorable: true,
                note:
                    link.key === "pressure"
                        ? "Anchored, its pressure is held to what was measured, as a boundary's is"
                        : "Anchored with its pressure, its gas's temperature is held to what was measured",
            },
        ];
    });
}

/** What a part's measured link is called, as a channel of a run's Yorg test: "Injector · Mass flow (measured)". */
export function measuredName(part: Part, kind: PartKind | undefined, link: Link): string {
    const output = outputsOf(kind).find((one) => one.key === outputOf(link));
    const label = output ? (output.key === "mass_flow" ? "Mass flow" : output.label) : link.label;
    return `${part.name} · ${label} (measured)`;
}

/** The output a measured link is compared with, if the part reports it. */
export const comparedOutput = (kind: PartKind | undefined, link: Link): Output | undefined =>
    outputsOf(kind).find((one) => one.key === outputOf(link));

/** Each measured link of the picked test config that a part can be measured by now (it's there, typed so, and has a
 * channel), with its part and link. */
export function measuredOf(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    test: TestConfig | undefined = activeTest(network),
): { key: string; part: Part; link: MeasuredLink; measured: Measured }[] {
    if (!test) {
        return [];
    }
    const found = [];
    for (const [key, measured] of Object.entries(test.measured)) {
        const [partId = "", linkKey = ""] = key.split(".", 2);
        const part = partById(spread(network), partId);
        const link = part && measuredLinksOf(part, kinds.get(part.type)).find((one) => one.link.key === linkKey);
        if (part && link && measured.channel) {
            found.push({ key, part, link, measured });
        }
    }
    return found;
}

/** The anchors a run's sent: each anchored link of the picked test config, over its span. */
export function anchorsOf(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
): { part: string; link: string; start: number | null; end: number | null }[] {
    return measuredOf(network, kinds)
        .filter((one) => one.measured.anchor && one.link.anchorable)
        .map((one) => ({ part: one.part.id, link: one.link.link.key, start: one.measured.from, end: one.measured.to }));
}

/** A value of samples at t, ramped between them (held past their ends). */
function at(t: readonly number[], v: readonly number[], when: number): number {
    if (when <= t[0]!) {
        return v[0]!;
    }
    for (let index = 1; index < t.length; index++) {
        if (when <= t[index]!) {
            const share = (when - t[index - 1]!) / (t[index]! - t[index - 1]! || 1);
            return v[index - 1]! + share * (v[index]! - v[index - 1]!);
        }
    }
    return v.at(-1)!;
}

/** A difference's channel unit in SI: a pressure's scale without its gauge offset (a ΔP of psi, bar, kPa). */
const dropToSI = (unit: string, value: number, network: Network): number =>
    channelToSI("pressure", unit, value, network.units) - channelToSI("pressure", unit, 0, network.units);

/**
 * What the picked test config's parts are measured by, as a run's series by part.link: each channel read from its
 * test over the run (from the config's start), in SI; a ΔP from two pressures, the first less the second, at the
 * first's times. Steady, the run's one time step.
 */
export async function measuredSeries(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    read: (dataset: number) => Promise<YorgTestDetail> = cachedTests(),
): Promise<Record<string, Series>> {
    const test = activeTest(network);
    const found = measuredOf(network, kinds, test);
    if (!test || found.length === 0) {
        return {};
    }
    if (test.dataset === null) {
        throw new Error(`Pick the Yorg test ${test.name} is of: Test > ${test.name}`);
    }
    const detail = await read(test.dataset);
    const length = network.run.mode === "steady" ? network.run.dt : network.run.length;
    const channel = async (name: string, quantity: Quantity, said: string) => {
        const one = detail.channels.find((each) => each.name === name);
        if (!one || !detail.data_version) {
            throw new Error(`${said}: ${detail.name} has no channel ${name}`);
        }
        const window = windowOf(await yorg.samples(detail, one), test.start, length, (value) =>
            quantity === "pressure_drop"
                ? dropToSI(one.unit, value, network)
                : channelToSI(quantity, one.unit, value, network.units),
        );
        if (window.t.length === 0) {
            throw new Error(`${said}: ${name} has no values then`);
        }
        return window;
    };
    const series: Record<string, Series> = {};
    for (const { key, part, link, measured } of found) {
        const said = `${part.name}'s ${link.label === "ΔP" ? "ΔP" : link.label.toLowerCase()}`;
        if (link.link.key === "pressure_drop" && measured.less) {
            const inlet = await channel(measured.channel, "pressure", said);
            const outlet = await channel(measured.less, "pressure", said);
            series[key] = {
                name: `${measured.channel} − ${measured.less}`,
                t: inlet.t,
                v: inlet.t.map((t, index) => inlet.v[index]! - at(outlet.t, outlet.v, t)),
            };
        } else {
            series[key] = { name: measured.channel, ...(await channel(measured.channel, link.quantity, said)) };
        }
    }
    return series;
}

/** Yorg's tests, each read once. */
export function cachedTests(): (dataset: number) => Promise<YorgTestDetail> {
    const tests = new Map<number, Promise<YorgTestDetail>>();
    return (dataset) => {
        if (!tests.has(dataset)) {
            tests.set(dataset, yorg.test(dataset));
        }
        return tests.get(dataset)!;
    };
}

/** A run's error against each measured channel: the root mean square of its output less what was measured, at the
 * measured times within the run (SI; a steady run's, at its end), by part.link. */
export function errorsOf(
    measured: Record<string, Series>,
    result: { times: number[]; series: Record<string, (number | null)[]> },
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
): Record<string, number> {
    const errors: Record<string, number> = {};
    const end = result.times.at(-1) ?? 0;
    for (const [key, one] of Object.entries(measured)) {
        const [partId = "", linkKey = ""] = key.split(".", 2);
        const part = partById(spread(network), partId);
        const link = part && kinds.get(part.type)?.links.find((each) => each.key === linkKey);
        const modeled = link && result.series[`${partId}.${outputOf(link)}`];
        if (!modeled || result.times.length === 0) {
            continue;
        }
        const pairs = result.times.flatMap((t, index) => {
            const value = modeled[index];
            return typeof value === "number" ? [[t, value] as const] : [];
        });
        if (pairs.length === 0) {
            continue;
        }
        const times = pairs.map(([t]) => t);
        const values = pairs.map(([, value]) => value);
        const within = one.t
            .map((t, index) => [t, one.v[index]!] as const)
            .filter(([t]) => t >= (result.times[0] ?? 0) - 1e-9 && t <= end + 1e-9);
        // A steady run (one time step): its operating point at its end, as the server's fit compares it; its start is
        // only where it started from.
        const compared =
            network.run.mode === "steady" || within.length === 0 ? [[end, at(one.t, one.v, end)] as const] : within;
        const squares = compared.map(([t, value]) => (at(times, values, t) - value) ** 2);
        errors[key] = Math.sqrt(squares.reduce((sum, square) => sum + square, 0) / squares.length);
    }
    return errors;
}

const NAMED: Record<string, string> = { flow: "flow", pressure_drop: "ΔP" };

/**
 * What holds the model tighter than it can be, part by part (the red dot), as the server's runs refuse it: a gas's
 * temperature anchored without its pressure; a ΔP anchored between two nodes that hold their pressures, which no CdA
 * moves; a junction (any node that balances, in a steady run) whose every edge's flow is anchored, as what flows in has
 * to flow out. And an anchor whose span ends before it starts. A segment's is said of the segment (segments.ts).
 */
export function overConstrainedOf(whole: Network, kinds: ReadonlyMap<string, PartKind>): Map<string, string> {
    const network = spread(whole);
    const problems = new Map<string, string>();
    const anchored = measuredOf(network, kinds).filter((one) => one.measured.anchor && one.link.anchorable);
    const steady = network.run.mode === "steady";
    const end = steady ? network.run.dt : network.run.length;
    const pins = new Set(
        anchored.filter((one) => !isEdge(one.part)).map((one) => `${one.part.id}.${one.link.link.key}`),
    );
    const held = (nodeId: string): boolean => {
        const node = network.nodes.find((one) => one.id === nodeId);
        const kind = node && kinds.get(node.type);
        if (!node || !kind) {
            return false;
        }
        const settings = settingsOf(node, kind);
        if (node.type === "source" || node.type === "outlet" || (node.type === "tank" && settings.mode !== "ullage")) {
            return true;
        }
        if (pins.has(`${node.id}.pressure`)) {
            return true;
        }
        const measuredPressure = Boolean(activeTest(network)?.measured[`${node.id}.pressure`]?.channel);
        return steady && (node.type === "tank" || (node.type === "gas_junction" && measuredPressure));
    };
    for (const { part, link, measured } of anchored) {
        const from = measured.from ?? 0;
        const to = measured.to ?? end;
        if (isEdge(part) && Math.min(to, end) <= Math.max(from, 0)) {
            problems.set(part.id, `Its anchor ends before it starts, or outside the run`);
            continue;
        }
        if (!isEdge(part) && link.link.key !== "pressure" && !pins.has(`${part.id}.pressure`)) {
            problems.set(part.id, "Anchor its pressure too: a gas's temperature can only be held with its pressure");
        }
        if (isEdge(part) && link.link.key === "pressure_drop") {
            const edge = part as NetworkEdge;
            if (edge.source && edge.target && held(edge.source.node) && held(edge.target.node)) {
                problems.set(
                    part.id,
                    "Its ΔP is held by the pressures at both its ends, so no CdA moves it: anchor its flow instead",
                );
            }
        }
    }
    const flows = new Set(
        anchored.filter((one) => isEdge(one.part) && one.link.link.key === "flow").map((one) => one.part.id),
    );
    for (const node of network.nodes) {
        const balances = node.type === "junction" || (steady && node.type === "gas_junction");
        if (!balances || held(node.id)) {
            continue;
        }
        const around = network.edges.filter(
            (edge) => edge.domain === "fluid" && (edge.source?.node === node.id || edge.target?.node === node.id),
        );
        if (around.length > 0 && around.every((edge) => flows.has(edge.id))) {
            problems.set(
                node.id,
                "Every flow through it is anchored, but what flows in has to flow out: anchor one fewer, or anchor its pressure",
            );
        }
    }
    return problems;
}

/**
 * What keeps the picked test config from being read, part by part (the orange dot): a measured link with no channel
 * picked, or one its test doesn't have (channels: the test's, once read; null: not known yet); a boundary following a
 * channel the test doesn't have. And the config itself, with no test picked, under "" (said on Run).
 */
export function testUnsetOf(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    channels: ReadonlySet<string> | null,
): Map<string, string> {
    const unset = new Map<string, string>();
    const test = activeTest(network);
    if (!test) {
        return unset;
    }
    for (const [key, measured] of Object.entries(test.measured)) {
        const [partId = "", linkKey = ""] = key.split(".", 2);
        const part = partById(spread(network), partId);
        const link = part && measuredLinksOf(part, kinds.get(part.type)).find((one) => one.link.key === linkKey);
        if (!part || !link) {
            continue;
        }
        const said = link.label === "ΔP" ? "ΔP" : link.label.toLowerCase();
        if (!measured.channel) {
            unset.set(part.id, `Pick the channel its ${said} is measured by in ${test.name}`);
        } else if (channels !== null) {
            const missing = [measured.channel, measured.less].find((one) => one && !channels.has(one));
            if (missing) {
                unset.set(part.id, `${test.test || test.name} has no channel ${missing}: pick another`);
            }
        }
    }
    if (channels !== null) {
        for (const part of partsOf(network)) {
            for (const [link, input] of Object.entries(part.inputs)) {
                const followed = input.source === "yorg" ? (test.follows[`${part.id}.${link}`] ?? input.channel) : "";
                if (followed && !channels.has(followed)) {
                    unset.set(
                        part.id,
                        `${test.test || test.name} has no channel ${followed}, which its ${link} follows`,
                    );
                }
            }
        }
    }
    if (
        test.dataset === null &&
        (Object.keys(test.measured).length > 0 ||
            partsOf(network).some((part) => Object.values(part.inputs).some((one) => one.source === "yorg")))
    ) {
        unset.set("", `Pick the Yorg test ${test.name} is of`);
    }
    return unset;
}

export const linkWords = (link: MeasuredLink): string => NAMED[link.link.key] ?? link.label.toLowerCase();

/**
 * What Piper's instruments read, as the parts taken from a diagram keep it (a part's links: the catalog link's key, and
 * the channel as the P&ID names it), put in the picked test config as what each part's measured by, where it doesn't
 * say yet. Only the parts named (the ones just taken), or every one. Without a test config, it's kept on the parts
 * until one's added.
 */
export function measuredFromPiper(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    only: ReadonlySet<string> | null = null,
): Network {
    const test = activeTest(network);
    if (!test) {
        return network;
    }
    const measured = { ...test.measured };
    let changed = false;
    for (const part of partsOf(network).filter((one) => one.piper && (only === null || only.has(one.id)))) {
        const can = new Set(measuredLinksOf(part, kinds.get(part.type)).map((one) => one.link.key));
        for (const [key, channel] of Object.entries(part.links)) {
            if (channel && can.has(key) && measured[`${part.id}.${key}`] === undefined) {
                measured[`${part.id}.${key}`] = { channel, less: "", anchor: false, from: null, to: null };
                changed = true;
            }
        }
    }
    return changed
        ? { ...network, tests: network.tests.map((one) => (one.id === test.id ? { ...one, measured } : one)) }
        : network;
}
