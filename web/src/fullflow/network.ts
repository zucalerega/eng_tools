import { readSetup, STANDARD_SETUP, type UnitSetup } from "../diagram/units";
import type { Point } from "../diagram/geometry";
import type { PartKind } from "../systemModels";

// A FullFlow network as it's saved (server: fullflow/schemas.py): its nodes, where fluid is (tanks, junctions, gas
// supplies, outlets), and its edges, what fluid goes through from one node to another (lines, valves, orifices,
// regulators), each one of Yorg's system models' parts (systemModels.ts), with its settings in SI units. That's the
// shape of a model Yorg runs, so a network is run as it is. Every change to one is a function here, which gives back a
// new network and leaves the one it was given as it was: the editor keeps the old ones, to undo to.

export type Values = Record<string, number | string>;

interface PartBase {
    id: string;
    type: string; // the catalog's: tank, valve, ...
    name: string; // what FullFlow knows it by: no two share one
    x: number; // where it's drawn: a node's middle, an edge's box's middle
    y: number;
    settings: Values; // in SI; one that isn't here is at its default
    links: Record<string, string>; // a link's key: the test channel's name (later milestones)
}

export type NetworkNode = PartBase;

export interface NetworkEdge extends PartBase {
    source: string | null; // the node fluid goes from, by id; null: not connected yet
    target: string | null; // and to
}

/** How a network's values are shown: in a unit setup, with pressures gauge (above `ambient`, Pa) or absolute. */
export interface NetworkUnits {
    setup: UnitSetup;
    gauge: boolean;
    ambient: number;
}

export interface Network {
    format: 1;
    nodes: NetworkNode[];
    edges: NetworkEdge[];
    units: NetworkUnits;
}

export type End = "source" | "target";

export const ATMOSPHERE = 101325;
export const STANDARD_UNITS: NetworkUnits = { setup: STANDARD_SETUP, gauge: true, ambient: ATMOSPHERE };

export const emptyNetwork = (): Network => ({ format: 1, nodes: [], edges: [], units: STANDARD_UNITS });

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, otherwise = ""): string => (typeof value === "string" ? value : otherwise);
const finite = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

function values(value: unknown): Values {
    const read: Values = {};
    if (isRecord(value)) {
        for (const [key, one] of Object.entries(value)) {
            if (typeof one === "string" || (typeof one === "number" && Number.isFinite(one))) {
                read[key] = one;
            }
        }
    }
    return read;
}

function readPart(value: Record<string, unknown>): PartBase {
    const links: Record<string, string> = {};
    if (isRecord(value.links)) {
        for (const [key, one] of Object.entries(value.links)) {
            if (typeof one === "string") {
                links[key] = one;
            }
        }
    }
    return {
        id: text(value.id),
        type: text(value.type),
        name: text(value.name),
        x: finite(value.x),
        y: finite(value.y),
        settings: values(value.settings),
        links,
    };
}

/** A network as the server sent it, with anything missing at its default. The fields it doesn't know of are dropped: a
 * newer format is refused by the server when it's saved, so a tab this old doesn't save over one. */
export function readNetwork(raw: unknown): Network {
    const found = isRecord(raw) ? raw : {};
    const listed = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);
    const units = isRecord(found.units) ? found.units : {};
    return {
        format: 1,
        nodes: listed(found.nodes).map(readPart),
        edges: listed(found.edges).map((one) => ({
            ...readPart(one),
            source: typeof one.source === "string" ? one.source : null,
            target: typeof one.target === "string" ? one.target : null,
        })),
        units: {
            setup: readSetup(units.setup) ?? STANDARD_SETUP,
            gauge: units.gauge !== false,
            ambient: typeof units.ambient === "number" && units.ambient > 0 ? units.ambient : ATMOSPHERE,
        },
    };
}

export const partsOf = (network: Network): PartBase[] => [...network.nodes, ...network.edges];

export const partById = (network: Network, id: string): NetworkNode | NetworkEdge | undefined =>
    network.nodes.find((one) => one.id === id) ?? network.edges.find((one) => one.id === id);

export const isEdge = (part: PartBase): part is NetworkEdge => "source" in part;

/** An id no part has: p1, p2, ... */
function nextId(network: Network, taken: Set<string> = new Set()): string {
    let most = 0;
    for (const id of [...partsOf(network).map((one) => one.id), ...taken]) {
        const number = /^p(\d+)$/.exec(id);
        if (number) {
            most = Math.max(most, Number(number[1]));
        }
    }
    return `p${most + 1}`;
}

/** A name no part has, as FullFlow needs: "Tank 1", "Tank 2", ...; or the name itself, if it's free. */
export function freeName(
    network: Network,
    wanted: string,
    taken: Set<string> = new Set(),
    skip: ReadonlySet<string> = new Set(), // parts whose names don't count, by id
): string {
    const names = new Set([
        ...partsOf(network)
            .filter((one) => !skip.has(one.id))
            .map((one) => one.name),
        ...taken,
    ]);
    if (wanted && !names.has(wanted)) {
        return wanted;
    }
    const base = wanted.replace(/\s+\d+$/, "") || "Part";
    for (let number = 1; ; number++) {
        const name = `${base} ${number}`;
        if (!names.has(name)) {
            return name;
        }
    }
}

/** A new part of a kind at a point, named after its kind: the network with it, and its id. */
export function addPart(network: Network, kind: PartKind, at: Point): { network: Network; id: string } {
    const id = nextId(network);
    const part: PartBase = {
        id,
        type: kind.type,
        name: freeName(network, `${kind.label} 1`),
        x: at.x,
        y: at.y,
        settings: {},
        links: {},
    };
    if (kind.kind === "edge") {
        return { network: { ...network, edges: [...network.edges, { ...part, source: null, target: null }] }, id };
    }
    return { network: { ...network, nodes: [...network.nodes, part] }, id };
}

function changeParts(network: Network, ids: ReadonlySet<string>, change: <T extends PartBase>(part: T) => T): Network {
    return {
        ...network,
        nodes: network.nodes.map((one) => (ids.has(one.id) ? change(one) : one)),
        edges: network.edges.map((one) => (ids.has(one.id) ? change(one) : one)),
    };
}

/** Parts moved by (dx, dy). */
export const moveParts = (network: Network, ids: ReadonlySet<string>, dx: number, dy: number): Network =>
    changeParts(network, ids, (part) => ({ ...part, x: part.x + dx, y: part.y + dy }));

/** Parts put where `at` says, by id. */
export const placeParts = (network: Network, at: ReadonlyMap<string, Point>): Network =>
    changeParts(network, new Set(at.keys()), (part) => ({ ...part, ...at.get(part.id)! }));

/** An edge's end connected to a node (null: not connected). The other end can't be the same node: it's let go. */
export function connect(network: Network, edgeId: string, end: End, nodeId: string | null): Network {
    const other: End = end === "source" ? "target" : "source";
    return {
        ...network,
        edges: network.edges.map((one) =>
            one.id !== edgeId
                ? one
                : { ...one, [end]: nodeId, [other]: nodeId !== null && one[other] === nodeId ? null : one[other] },
        ),
    };
}

/** An edge turned around: fluid goes the other way through it. */
export const reverse = (network: Network, edgeId: string): Network => ({
    ...network,
    edges: network.edges.map((one) => (one.id === edgeId ? { ...one, source: one.target, target: one.source } : one)),
});

/** Why a part can't have a name, or null if it can. */
export function nameProblem(network: Network, id: string, name: string): string | null {
    const wanted = name.trim();
    if (!wanted) {
        return "A part needs a name";
    }
    if (wanted.length > 100) {
        return "A part's name can be up to 100 characters";
    }
    const taken = partsOf(network).find((one) => one.id !== id && one.name === wanted);
    return taken ? `Another part is called ${wanted}: FullFlow needs each part's name to be its own` : null;
}

/** A part renamed (checked first, with nameProblem). */
export const rename = (network: Network, id: string, name: string): Network =>
    changeParts(network, new Set([id]), (part) => ({ ...part, name: name.trim() }));

/** A part's setting set (in SI), or put back to its default (undefined). */
export function setSetting(network: Network, id: string, key: string, value: number | string | undefined): Network {
    return changeParts(network, new Set([id]), (part) => {
        const settings = { ...part.settings };
        if (value === undefined) {
            delete settings[key];
        } else {
            settings[key] = value;
        }
        return { ...part, settings };
    });
}

/** A part's settings all back at their defaults. */
export const resetSettings = (network: Network, id: string): Network =>
    changeParts(network, new Set([id]), (part) => ({ ...part, settings: {} }));

/** Parts taken out: an edge that went to a node taken out isn't connected there any more. */
export function removeParts(network: Network, ids: ReadonlySet<string>): Network {
    const gone = (end: string | null) => (end !== null && ids.has(end) ? null : end);
    return {
        ...network,
        nodes: network.nodes.filter((one) => !ids.has(one.id)),
        edges: network.edges
            .filter((one) => !ids.has(one.id))
            .map((one) => ({ ...one, source: gone(one.source), target: gone(one.target) })),
    };
}

/** Copies of parts, `by` from them, each with an id and a name of its own: an edge copied with the nodes it goes to
 * goes to their copies, and to the same node where only it was copied. The network with them, and their ids. */
export function duplicateParts(
    network: Network,
    ids: ReadonlySet<string>,
    by: Point,
    skip: ReadonlySet<string> = new Set(), // parts whose names the copies can take, by id: those pasteParts takes out
): { network: Network; ids: Set<string> } {
    const newIds = new Map<string, string>();
    const takenIds = new Set<string>();
    const takenNames = new Set<string>();
    const copy = <T extends PartBase>(part: T): T => {
        const id = nextId(network, takenIds);
        takenIds.add(id);
        newIds.set(part.id, id);
        const name = freeName(network, part.name, takenNames, skip);
        takenNames.add(name);
        return { ...part, id, name, x: part.x + by.x, y: part.y + by.y };
    };
    const nodes = network.nodes.filter((one) => ids.has(one.id)).map(copy);
    const edges = network.edges
        .filter((one) => ids.has(one.id))
        .map(copy)
        .map((one) => ({
            ...one,
            source: one.source === null ? null : (newIds.get(one.source) ?? one.source),
            target: one.target === null ? null : (newIds.get(one.target) ?? one.target),
        }))
        .map((one) => (one.source !== null && one.source === one.target ? { ...one, target: null } : one));
    return {
        network: { ...network, nodes: [...network.nodes, ...nodes], edges: [...network.edges, ...edges] },
        ids: new Set(newIds.values()),
    };
}

/** What keeps a network from being run, part by part: an edge that isn't connected at both ends, a part of a kind the
 * catalog doesn't have. Shown as a red dot on each (and what it says, on hover and in the inspector). */
export function problemsOf(network: Network, kinds: ReadonlyMap<string, PartKind>): Map<string, string> {
    const problems = new Map<string, string>();
    for (const part of partsOf(network)) {
        if (!kinds.has(part.type)) {
            problems.set(part.id, `FullFlow has no part called ${part.type}`);
        }
    }
    for (const edge of network.edges) {
        if (edge.source === null || edge.target === null) {
            const missing =
                edge.source === null && edge.target === null
                    ? "either end"
                    : edge.source === null
                      ? "its inlet"
                      : "its outlet";
            problems.set(edge.id, problems.get(edge.id) ?? `Not connected at ${missing}`);
        }
    }
    return problems;
}

/** Parts copied, to paste: as they were, with the nodes their edges went to. */
export interface Copied {
    nodes: NetworkNode[];
    edges: NetworkEdge[];
}

/** The selected parts, copied. */
export const copyParts = (network: Network, ids: ReadonlySet<string>): Copied => ({
    nodes: network.nodes.filter((one) => ids.has(one.id)),
    edges: network.edges.filter((one) => ids.has(one.id)),
});

/** Parts copied put in a network, their middle at `at`, each with an id and a name of its own, as duplicateParts
 * does: an edge goes to the copy of a node pasted with it, or to the node itself if it's still in the network. */
export function pasteParts(network: Network, copied: Copied, at: Point): { network: Network; ids: Set<string> } {
    const all = [...copied.nodes, ...copied.edges];
    if (all.length === 0) {
        return { network, ids: new Set() };
    }
    const middle = {
        x: (Math.min(...all.map((one) => one.x)) + Math.max(...all.map((one) => one.x))) / 2,
        y: (Math.min(...all.map((one) => one.y)) + Math.max(...all.map((one) => one.y))) / 2,
    };
    // The copies, given ids and names in the network they're pasted in, by duplicating them there: an edge copied
    // without its nodes keeps going to them, if they're still there.
    const present = new Set(network.nodes.map((one) => one.id));
    const withCopied: Network = {
        ...network,
        nodes: [...network.nodes, ...copied.nodes.map((one) => ({ ...one, id: `\u0000${one.id}` }))],
        edges: [
            ...network.edges,
            ...copied.edges.map((one) => ({
                ...one,
                id: `\u0000${one.id}`,
                source: copied.nodes.some((node) => node.id === one.source)
                    ? `\u0000${one.source}`
                    : one.source !== null && present.has(one.source)
                      ? one.source
                      : null,
                target: copied.nodes.some((node) => node.id === one.target)
                    ? `\u0000${one.target}`
                    : one.target !== null && present.has(one.target)
                      ? one.target
                      : null,
            })),
        ],
    };
    const temporary = new Set(all.map((one) => `\u0000${one.id}`));
    const pasted = duplicateParts(withCopied, temporary, { x: at.x - middle.x, y: at.y - middle.y }, temporary);
    return { network: removeParts(pasted.network, temporary), ids: pasted.ids };
}
