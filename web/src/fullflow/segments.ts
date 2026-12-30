import { toLocal, toWorld, type Box, type Point } from "../diagram/geometry";
import type { Network, NetworkEdge, NetworkNode, Part, TestConfig, Values } from "./network";
import { settleSequences, spreadSequences } from "./sequences";
import { HALF, RADIUS } from "./shapes";

// Auto Segmentize: an interior node cut into segments, in a row, as a long tube or its wall is modeled. The network keeps
// the node whole (`segments`, how many), with its totals (volume, mass, heat source) and its length, and every change to a
// network is to the whole. What's drawn, run, written as a script, measured, and plotted is the network spread out (spread):
// each segmentized node as its segments ("Line-segment-1", ...) and the edges between them ("Line-edge-1", ...).
// - A fluid node's segments share its volume, and are joined by lines: together its length long, as wide as its volume and
//   length make it, with its roughness. What flows in from outside goes to the first segment, and what flows out leaves
//   the last, unless a wire's drawn to another, or to all of them.
// - A solid node's segments share its mass, and are joined by conduction: each its share of the length from the next, through
//   the solid's own section (its volume over its length).
// - An edge's end is at one segment (the wire was drawn to it), or at all of them (drawn to the dotted box around them: a
//   heat edge's usual one). An edge with an end at all of a node's segments is one edge to each: to the segment of the same
//   number where its other end is at all of a segmentized node's too, else each to the one node or segment that end is at. A
//   heat edge's area is shared between them; everything else about one, and a fluid edge's settings, is each one's own.
// Two nodes joined all to all have the same number of segments: changing one changes the other, and as they're joined, the
// one the wire's drawn from decides. Nothing else segmentizes a node, or puts it back, but its own checkbox.

export const FEWEST_SEGMENTS = 2;
export const MOST_SEGMENTS = 100;
export const MANY_SEGMENTS = 15; // past these, a run over time slows down (said beside the count)
export const DEFAULT_SEGMENTS = 5;
export const PITCH = 100; // between the middles of two segments, on the drawing

/** Which segment (or edge between two) of a whole a part spread out is: of which part, from 1, and out of how many. */
export interface SegmentOf {
    of: string;
    kind: "segment" | "edge";
    index: number;
    count: number; // the whole's segments
}

const isEdge = (part: Part): part is NetworkEdge => "source" in part;

const segmentId = (whole: string, index: number) => `${whole}-s${index}`;
const innerId = (whole: string, index: number) => `${whole}-e${index}`;

/** The whole a part's id is of, and which segment it is; the id itself for a part that isn't one's. */
export function wholeOf(id: string): { whole: string; kind: SegmentOf["kind"] | null; index: number } {
    const found = /^(.+)-([se])(\d+)$/.exec(id);
    return found
        ? { whole: found[1]!, kind: found[2] === "s" ? "segment" : "edge", index: Number(found[3]) }
        : { whole: id, kind: null, index: 0 };
}

/** The wholes of parts, by id: what a change to them changes. */
export const wholesOf = (ids: Iterable<string>): Set<string> => new Set([...ids].map((id) => wholeOf(id).whole));

/** Whether a node can be cut into segments, or why not. */
export function segmentsBlocked(node: NetworkNode): string | null {
    if (node.role !== "interior") {
        return "Only a node inside the network can be cut into segments";
    }
    if (node.type === "tank") {
        return "A node with a liquid and a gas can't be cut into segments yet";
    }
    return null;
}

/** Whether a node could have segments at all: a fluid or solid one, inside the network. */
const canHave = (node: NetworkNode): boolean =>
    node.role === "interior" && (node.domain === "fluid" || node.domain === "thermal");
export const segmentable = (part: Part): part is NetworkNode => !isEdge(part) && canHave(part);

type Ends = [NetworkNode | undefined, NetworkNode | undefined];
const endsOf = (nodes: ReadonlyMap<string, NetworkNode>, edge: NetworkEdge): Ends => [
    edge.source ? nodes.get(edge.source.node) : undefined,
    edge.target ? nodes.get(edge.target.node) : undefined,
];
const byId = (network: Network) => new Map(network.nodes.map((one) => [one.id, one] as const));

/** Whether an edge's end is at all of its node's segments: a heat edge's is, unless a wire was drawn to one of them, and a
 * fluid edge's where it was drawn to all of them. */
export function atAll(edge: NetworkEdge, end: "source" | "target", node: NetworkNode | undefined): boolean {
    const picked = edge[end]?.segment;
    return (
        !!node && node.segments !== null && (picked === "all" || (edge.domain === "thermal" && picked === undefined))
    );
}

/** How many edges an edge is run as: one for each segment of a node it's connected to all of (null: just itself). */
function edgesIn(nodes: ReadonlyMap<string, NetworkNode>, edge: NetworkEdge): number | null {
    const [source, target] = endsOf(nodes, edge);
    if (!source || !target) {
        return null;
    }
    return atAll(edge, "source", source) ? source.segments : atAll(edge, "target", target) ? target.segments : null;
}

/** How many segments a part is in (an edge: how many it's run as), or null for one in one piece. */
export function countOf(network: Network, part: Part): number | null {
    return isEdge(part) ? edgesIn(byId(network), part) : part.segments;
}

/** The names a part's segments, and the edges between them, have. */
export function namesWithin(network: Network, part: Part, name = part.name): string[] {
    const count = countOf(network, part);
    if (count === null) {
        return [];
    }
    const upTo = (most: number, named: (index: number) => string) =>
        Array.from({ length: most }, (_, at) => named(at + 1));
    return isEdge(part)
        ? upTo(count, (index) => `${name}-${index}`)
        : [
              ...upTo(count, (index) => `${name}-segment-${index}`),
              ...upTo(count - 1, (index) => `${name}-edge-${index}`),
          ];
}

const numberOf = (value: number | string | undefined): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;

/** How wide a segmentized fluid node's lines are: as its volume and its length make them (null: one isn't set). */
export function diameterOf(settings: Values): number | null {
    const volume = numberOf(settings.volume);
    const length = numberOf(settings.length);
    return volume !== null && length !== null && volume > 0 && length > 0
        ? Math.sqrt((4 * volume) / (Math.PI * length))
        : null;
}

/** Settings with a whole's totals divided between its segments. */
function shared(settings: Values, totals: readonly string[], count: number, drop: readonly string[] = []): Values {
    return Object.fromEntries(
        Object.entries(settings)
            .filter(([key]) => !drop.includes(key))
            .map(([key, value]) => [key, totals.includes(key) && typeof value === "number" ? value / count : value]),
    );
}

const defined = (from: Record<string, number | string | null | undefined>): Values =>
    Object.fromEntries(
        Object.entries(from).filter(
            (entry): entry is [string, number | string] => entry[1] !== null && entry[1] !== undefined,
        ),
    );

const TOTALS = ["volume", "mass", "heat"] as const; // of a node, shared between its segments
const ALONG = ["length", "roughness"] as const; // what a node has only when it's segmentized

/** Where a segment of a node is on the drawing (or, halfway, the edge between two). */
const placeAlong = (node: NetworkNode, at: number, count: number): Point =>
    toWorld(node, { x: (at - (count + 1) / 2) * PITCH, y: 0 });

function spreadNode(node: NetworkNode, count: number): { nodes: NetworkNode[]; edges: NetworkEdge[] } {
    const plain = { piper: null, links: {}, fitted: {}, caliper: {}, description: "" };
    const fluid = node.domain === "fluid";
    const nodes = Array.from({ length: count }, (_, at): NetworkNode => ({
        ...node,
        ...plain,
        ...placeAlong(node, at + 1, count),
        id: segmentId(node.id, at + 1),
        name: `${node.name}-segment-${at + 1}`,
        settings: shared(node.settings, TOTALS, count, ALONG),
        segments: null,
        segment: { of: node.id, kind: "segment", index: at + 1, count },
        vault: null,
    }));
    const length = numberOf(node.settings.length);
    const type = !fluid
        ? "conduction"
        : node.type === "junction"
          ? "line"
          : node.type === "gas_junction"
            ? "gas_line"
            : "";
    const settings: Values = fluid
        ? defined({
              length: length === null ? null : length / (count - 1),
              diameter: diameterOf(node.settings),
              roughness: node.settings.roughness,
              loss_coefficient: type === "" ? null : 0, // a fitting is an edge of its own, between nodes
          })
        : defined({ length: length === null ? null : length / count, through: "solid" }); // its area: the server's
    const edges = Array.from({ length: count - 1 }, (_, at): NetworkEdge => ({
        ...plain,
        ...placeAlong(node, at + 1.5, count),
        id: innerId(node.id, at + 1),
        name: `${node.name}-edge-${at + 1}`,
        domain: node.domain,
        type,
        rotation: node.rotation,
        flip: node.flip,
        settings,
        fields: [],
        inputs: {},
        mix: null,
        throttle: null,
        segment: { of: node.id, kind: "edge", index: at + 1, count },
        source: { node: segmentId(node.id, at + 1), port: "e" },
        target: { node: segmentId(node.id, at + 2), port: "w" },
    }));
    return { nodes, edges };
}

/** Which segment of a node an edge's end is at, where it's at one: the one its wire was drawn to, or the first for what flows
 * in, and the last for what flows out. */
export function segmentAt(edge: NetworkEdge, end: "source" | "target", count: number): number {
    const picked = edge[end]?.segment;
    return typeof picked === "number" ? Math.min(picked, count) : end === "source" ? count : 1;
}

/** What a node an edge's end is at is called: the segment it's at, where it's at one. */
export const nameAt = (edge: NetworkEdge, end: "source" | "target", node: NetworkNode): string =>
    node.segments === null || atAll(edge, end, node)
        ? node.name
        : `${node.name}-segment-${segmentAt(edge, end, node.segments)}`;

const middleOf = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function spreadEdge(nodes: ReadonlyMap<string, NetworkNode>, edge: NetworkEdge): NetworkEdge[] {
    const [source, target] = endsOf(nodes, edge);
    const count = edgesIn(nodes, edge);
    if (count === null || !source || !target) {
        const at = (end: "source" | "target", node: NetworkNode | undefined) =>
            node?.segments && edge[end]
                ? { node: segmentId(node.id, segmentAt(edge, end, node.segments)), port: edge[end].port }
                : edge[end];
        return source?.segments || target?.segments
            ? [{ ...edge, source: at("source", source), target: at("target", target) }]
            : [edge];
    }
    // Where each of them is at an end: the segment of its number, or the one the end's at.
    const indexAt = (end: "source" | "target", node: NetworkNode, index: number): number | null =>
        node.segments === null
            ? null
            : atAll(edge, end, node)
              ? Math.min(index, node.segments)
              : segmentAt(edge, end, node.segments);
    const idAt = (end: "source" | "target", node: NetworkNode, index: number) => {
        const at = indexAt(end, node, index);
        return at === null ? node.id : segmentId(node.id, at);
    };
    const placed = (end: "source" | "target", node: NetworkNode, index: number): Point => {
        const at = indexAt(end, node, index);
        return at === null ? node : placeAlong(node, at, node.segments!);
    };
    // They're drawn between their nodes, as far from halfway as the whole's been moved from it.
    const halfway = middleOf(source, target);
    const off = { x: edge.x - halfway.x, y: edge.y - halfway.y };
    return Array.from({ length: count }, (_, at): NetworkEdge => {
        const middle = middleOf(placed("source", source, at + 1), placed("target", target, at + 1));
        return {
            ...edge,
            x: middle.x + off.x,
            y: middle.y + off.y,
            id: segmentId(edge.id, at + 1),
            name: `${edge.name}-${at + 1}`,
            settings: edge.domain === "thermal" ? shared(edge.settings, ["area"], count) : edge.settings,
            fitted: {},
            caliper: {},
            description: "",
            segment: { of: edge.id, kind: "segment", index: at + 1, count },
            source: { node: idAt("source", source, at + 1), port: edge.source!.port },
            target: { node: idAt("target", target, at + 1), port: edge.target!.port },
        };
    });
}

const spreads = new WeakMap<Network, Network>();

/** A network as it's drawn and run: each segmentized node as its segments and the edges between them, and each edge to all of
 * one's as an edge to each; a network with none is itself. A segment's boundary value is its whole's (a heat source over time is
 * shared between them as it's read: inputs.ts). */
export function spread(network: Network): Network {
    if (!network.nodes.some((one) => one.segments !== null)) {
        return network;
    }
    const known = spreads.get(network);
    if (known) {
        return known;
    }
    const nodes = byId(network);
    const cut = network.nodes.map((node) =>
        node.segments === null ? { nodes: [node], edges: [] } : spreadNode(node, node.segments),
    );
    const countIn = (id: string) => {
        const edge = network.edges.find((one) => one.id === id);
        return nodes.get(id)?.segments ?? (edge ? edgesIn(nodes, edge) : null);
    };
    const follows = (test: TestConfig): TestConfig["follows"] =>
        Object.fromEntries(
            Object.entries(test.follows).flatMap(([key, channel]) => {
                const [part = "", link = ""] = key.split(".", 2);
                const target = network.sequences.find((one) => one.id === part)?.target;
                const count = countIn(target ?? part);
                return count === null
                    ? [[key, channel]]
                    : Array.from({ length: count }, (_, at) => [`${segmentId(part, at + 1)}.${link}`, channel]);
            }),
        );
    const made: Network = {
        ...network,
        nodes: cut.flatMap((one) => one.nodes),
        edges: [...network.edges.flatMap((edge) => spreadEdge(nodes, edge)), ...cut.flatMap((one) => one.edges)],
        sequences: spreadSequences(settleSequences(network, countIn).sequences, countIn),
        tests: network.tests.map((test) => ({ ...test, follows: follows(test) })),
    };
    spreads.set(network, made);
    return made;
}

/** The parts a whole is drawn as, on a network spread out: itself, for one in one piece. */
export const membersOf = (spreadOut: Network, whole: string): Part[] =>
    [...spreadOut.nodes, ...spreadOut.edges].filter((one) => one.id === whole || one.segment?.of === whole);

/** The dotted boxes among the parts of a network spread out, each around a segmentized node's, or around the edges to one's
 * segments. */
export function clumpsOf(parts: readonly Part[]): { whole: string; edges: boolean; box: Box }[] {
    const boxes = new Map<string, { whole: string; edges: boolean; box: Box }>();
    for (const part of parts) {
        if (!part.segment) {
            continue;
        }
        const half = isEdge(part) ? RADIUS + 6 : HALF + 8;
        const box = { x0: part.x - half, y0: part.y - half, x1: part.x + half, y1: part.y + half };
        const had = boxes.get(part.segment.of);
        boxes.set(part.segment.of, {
            whole: part.segment.of,
            edges: had?.edges ?? isEdge(part),
            box: had
                ? {
                      x0: Math.min(had.box.x0, box.x0),
                      y0: Math.min(had.box.y0, box.y0),
                      x1: Math.max(had.box.x1, box.x1),
                      y1: Math.max(had.box.y1, box.y1),
                  }
                : box,
        });
    }
    return [...boxes.values()];
}

// --- how many ------------------------------------------------------------------------------------------------------

/** The segmentized nodes a node's joined to all to all, through one another, itself included (as if it were segmentized): those
 * with as many segments as it. */
function linkedTo(network: Network, id: string): Set<string> {
    const nodes = byId(network);
    const cut = (node: NetworkNode | undefined) => (node?.id === id ? { ...node, segments: node.segments ?? 1 } : node);
    const links = network.edges.flatMap((edge) => {
        const [a, b] = endsOf(nodes, edge).map(cut);
        return a && b && atAll(edge, "source", a) && atAll(edge, "target", b) ? [[a, b] as const] : [];
    });
    const found = new Set([id]);
    for (const at of found) {
        for (const [a, b] of links) {
            if (a.id === at || b.id === at) {
                found.add(a.id === at ? b.id : a.id); // a set's walk takes in what's added to it
            }
        }
    }
    return found;
}

/** How many segments a node would have, segmentized: as many as what it'd be joined to all to all. */
export function defaultCount(network: Network, id: string): number {
    const linked = linkedTo(network, id);
    return network.nodes.find((one) => one.id !== id && linked.has(one.id))?.segments ?? DEFAULT_SEGMENTS;
}

/** Everything past the ends of a node's row moved out (or in) by what it grew (or shrank) by, so it has room. */
function makeRoom(network: Network, node: NetworkNode, before: number, after: number): Network {
    const by = ((after - before) * PITCH) / 2;
    const end = ((before - 1) * PITCH) / 2 + HALF;
    if (by === 0) {
        return network;
    }
    const move = <T extends Point>(one: T): T => {
        const at = toLocal(node, one);
        return Math.abs(at.x) <= end ? one : { ...one, ...toWorld(node, { x: at.x + Math.sign(at.x) * by, y: at.y }) };
    };
    return {
        ...network,
        nodes: network.nodes.map(move),
        edges: network.edges.map(move),
        notes: network.notes.map(move),
        sequences: network.sequences.map(move),
    };
}

function withCounts(network: Network, ids: ReadonlySet<string>, count: number | null): Network {
    return {
        ...network,
        nodes: network.nodes.map((node) => {
            if (!ids.has(node.id) || node.segments === count) {
                return node;
            }
            const drop = count === null ? (ALONG as readonly string[]) : [];
            const keep = <T>(from: Record<string, T>) =>
                Object.fromEntries(Object.entries(from).filter(([key]) => !drop.includes(key)));
            return { ...node, segments: count, settings: keep(node.settings), fitted: keep(node.fitted) };
        }),
    };
}

/** A node cut into so many segments (null: back in one piece, itself alone), and what's joined to it all to all with it. */
export function setSegments(network: Network, id: string, count: number | null): Network {
    const node = network.nodes.find((one) => one.id === id);
    if (!node || node.segments === count) {
        return network;
    }
    if (count === null) {
        return makeRoom(withCounts(network, new Set([id]), null), node, node.segments!, 1);
    }
    return makeRoom(withCounts(network, linkedTo(network, id), count), node, node.segments ?? 1, count);
}

/** An edge just connected: of two segmentized nodes it joins all to all, with different numbers of segments, the one it was
 * drawn from (its first) decides. */
export function uniteEnds(network: Network, edgeId: string): Network {
    const edge = network.edges.find((one) => one.id === edgeId);
    const [a, b] = edge ? endsOf(byId(network), edge) : [];
    return edge && a && b && atAll(edge, "source", a) && atAll(edge, "target", b) && a.segments !== b.segments
        ? setSegments(network, b.id, a.segments)
        : network;
}

/** The network with its segments as they must be, as every change is settled: none on a node that can't have them, what's joined
 * all to all with the same number, no wire to a segment that isn't there, and what the tests measure on parts that are:
 * what one piece was measured by is its first segment's, and the first segment's is the piece's once it's put back. */
export function settleSegments(network: Network): Network {
    let next = network;
    if (next.nodes.some((one) => one.segments !== null && !canHave(one))) {
        next = { ...next, nodes: next.nodes.map((one) => (canHave(one) ? one : { ...one, segments: null })) };
    }
    for (const edge of next.nodes.some((one) => one.segments !== null) ? network.edges : []) {
        next = uniteEnds(next, edge.id);
    }
    const nodes = byId(next);
    const picked = (edge: NetworkEdge, end: "source" | "target"): NetworkEdge => {
        const attach = edge[end];
        if (!attach?.segment) {
            return edge;
        }
        const count = nodes.get(attach.node)?.segments ?? null;
        const { segment, ...rest } = attach;
        const usual = edge.domain === "thermal" ? "all" : end === "source" ? count : 1;
        if (count === null || segment === usual) {
            return { ...edge, [end]: rest };
        }
        if (segment === "all" || segment <= count) {
            return edge;
        }
        // Its segment's gone: it's at the last.
        const last = end === "source" && edge.domain !== "thermal" ? rest : { ...rest, segment: count };
        return { ...edge, [end]: last };
    };
    const edges = next.edges.map((edge) => picked(picked(edge, "source"), "target"));
    if (edges.some((edge, at) => edge !== next.edges[at])) {
        next = { ...next, edges };
    }
    const pieces = new Map(next.edges.map((edge) => [edge.id, edgesIn(nodes, edge)] as const));
    const countIn = (id: string) => nodes.get(id)?.segments ?? pieces.get(id) ?? null;
    next = settleSequences(next, countIn);
    const tests = next.tests.map((test) => {
        const measured = settleMeasured(countIn, test.measured);
        return measured === test.measured ? test : { ...test, measured };
    });
    return tests.some((test, at) => test !== next.tests[at]) ? { ...next, tests } : next;
}

function settleMeasured(
    countIn: (id: string) => number | null, // how many a whole is in
    measured: TestConfig["measured"],
): TestConfig["measured"] {
    let changed = false;
    const kept: TestConfig["measured"] = {};
    for (const [key, one] of Object.entries(measured)) {
        const [part = "", link = ""] = key.split(".", 2);
        const { whole, kind, index } = wholeOf(part);
        const count = countIn(whole);
        let now: string | null = key;
        if (kind === null && count !== null) {
            now = `${segmentId(whole, 1)}.${link}`;
        } else if (kind !== null && count === null) {
            now = kind === "segment" && index === 1 ? `${whole}.${link}` : null;
        } else if (kind !== null && count !== null && index > (kind === "edge" ? count - 1 : count)) {
            now = null;
        }
        if (now !== null && now !== key && measured[now] !== undefined) {
            now = null; // it's measured there already
        }
        changed ||= now !== key;
        if (now !== null) {
            kept[now] = one;
        }
    }
    return changed ? kept : measured;
}

/** The parts' segments a change would leave without the test channels they're measured by, by name. */
export function channelsLost(before: Network, after: Network): string[] {
    const wholes = new Set([...after.nodes, ...after.edges].map((one) => one.id));
    const names = new Map([...spread(before).nodes, ...spread(before).edges].map((one) => [one.id, one.name]));
    const lost = new Set<string>();
    for (const test of before.tests) {
        const then = after.tests.find((one) => one.id === test.id);
        for (const key of Object.keys(test.measured)) {
            const part = key.split(".", 1)[0]!;
            const { whole, kind, index } = wholeOf(part);
            const back = kind === "segment" && index === 1; // the first segment's goes with the whole, put back in one piece
            if (then && kind !== null && wholes.has(whole) && then.measured[key] === undefined && !back) {
                lost.add(names.get(part) ?? part);
            }
        }
    }
    return [...lost];
}

/** What keeps a segmentized node from running, past what would in one piece: what its segments and the edges between them need. */
export function segmentsProblem(node: NetworkNode): string | null {
    if (node.segments === null) {
        return null;
    }
    const blocked = segmentsBlocked(node);
    if (blocked) {
        return `${blocked}: turn Auto Segmentize off`;
    }
    const length = numberOf(node.settings.length);
    if (length === null) {
        return "Set its length, to segmentize it";
    }
    if (length <= 0) {
        return "Its length has to be more than 0";
    }
    if (node.domain !== "fluid") {
        return null;
    }
    const roughness = numberOf(node.settings.roughness);
    if (roughness === null) {
        return "Set its absolute roughness, to segmentize it";
    }
    if (roughness < 0 || roughness > 0.01) {
        return "Its absolute roughness has to be from 0 to 10 mm";
    }
    // The limits of a line's length and diameter (server: simulation/catalog.py), in the segments' terms.
    const each = length / (node.segments - 1);
    if (each < 0.001 || each > 1000) {
        return "Its segments are too short, or too long: each has to be from 1 mm to 1 km";
    }
    const diameter = diameterOf(node.settings);
    return diameter !== null && (diameter < 0.0001 || diameter > 2)
        ? "Its volume and its length make a line 0.1 mm across at least, and 2 m at most: check them"
        : null;
}
