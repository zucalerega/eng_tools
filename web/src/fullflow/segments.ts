import { toLocal, toWorld, type Box, type Point } from "../diagram/geometry";
import type { Network, NetworkEdge, NetworkNode, Part, TestConfig, Values } from "./network";
import { HALF, RADIUS } from "./shapes";

// Auto Segmentize: an interior node cut into segments, in a row, as a long tube or its wall is modeled. The network keeps
// the node whole (`segments`, how many), with its totals (volume, mass, heat source) and its length, and every change to a
// network is to the whole. What's drawn, run, written as a script, measured, and plotted is the network spread out (spread):
// each segmentized node as its segments ("Line-segment-1", ...) and the edges between them ("Line-edge-1", ...).
// - A fluid node's segments share its volume, and are joined by lines: together its length long, as wide as its volume and
//   length make it, with its friction factor. What flows in from outside goes to the first segment, and what flows out leaves
//   the last, unless a wire's drawn to another.
// - A solid node's segments share its mass, and are joined by conduction: each its share of the length from the next, through
//   the solid's own section (its volume over its length).
// - A heat edge to a segmentized node is one edge to each of its segments, with its area shared between them: to the segment
//   of the same number where both its nodes are segmentized, and to the one node where the other isn't (a solid boundary).
// Nodes linked by heat edges have the same number of segments: changing one changes them all. A plain solid connected to a
// segmentized fluid node is segmentized with it, and of two segmentized nodes, the one a wire's drawn from decides.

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

/** How many edges a heat edge is run as: one for each segment of the nodes it's connected to (null: just itself). */
function edgesIn(nodes: ReadonlyMap<string, NetworkNode>, edge: NetworkEdge): number | null {
    const ends = endsOf(nodes, edge);
    return edge.domain === "thermal" && ends[0] && ends[1] ? (ends[0].segments ?? ends[1].segments) : null;
}

/** How many segments a part is in (a heat edge: those of the nodes it's connected to), or null for one in one piece. */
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
const ALONG = ["length", "friction_factor"] as const; // what a node has only when it's segmentized

/** Where a segment of a node is on the drawing (or, halfway, the edge between two). */
const placeAlong = (node: NetworkNode, at: number, count: number): Point =>
    toWorld(node, { x: (at - (count + 1) / 2) * PITCH, y: 0 });

function spreadNode(node: NetworkNode, count: number): { nodes: NetworkNode[]; edges: NetworkEdge[] } {
    const plain = { piper: null, links: {}, fitted: {}, description: "" };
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
              friction_factor: node.settings.friction_factor,
              loss_coefficient: type === "line" ? 0 : null, // a fitting is an edge of its own, between nodes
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
        segment: { of: node.id, kind: "edge", index: at + 1, count },
        source: { node: segmentId(node.id, at + 1), port: "e" },
        target: { node: segmentId(node.id, at + 2), port: "w" },
    }));
    return { nodes, edges };
}

/** Which segment of a node an edge's end is at: the one its wire was drawn to, or the first for what flows in, and the last
 * for what flows out. */
export function segmentAt(edge: NetworkEdge, end: "source" | "target", count: number): number {
    const picked = edge[end]?.segment;
    return picked ? Math.min(picked, count) : end === "source" ? count : 1;
}

/** What a node an edge's end is at is called: the segment it's at, for a segmentized one. */
export const nameAt = (edge: NetworkEdge, end: "source" | "target", node: NetworkNode): string =>
    node.segments === null || edge.domain === "thermal"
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
    const nodeAt = (node: NetworkNode, index: number) =>
        node.segments === null ? node.id : segmentId(node.id, Math.min(index, node.segments));
    const placed = (node: NetworkNode, index: number): Point =>
        node.segments === null ? node : placeAlong(node, Math.min(index, node.segments), node.segments);
    // They're drawn between their nodes, as far from halfway as the whole's been moved from it.
    const halfway = middleOf(source, target);
    const off = { x: edge.x - halfway.x, y: edge.y - halfway.y };
    return Array.from({ length: count }, (_, at): NetworkEdge => {
        const middle = middleOf(placed(source, at + 1), placed(target, at + 1));
        return {
            ...edge,
            x: middle.x + off.x,
            y: middle.y + off.y,
            id: segmentId(edge.id, at + 1),
            name: `${edge.name}-${at + 1}`,
            settings: shared(edge.settings, ["area"], count),
            fitted: {},
            description: "",
            segment: { of: edge.id, kind: "segment", index: at + 1, count },
            source: { node: nodeAt(source, at + 1), port: edge.source!.port },
            target: { node: nodeAt(target, at + 1), port: edge.target!.port },
        };
    });
}

const spreads = new WeakMap<Network, Network>();

/** A network as it's drawn and run: each segmentized node as its segments and the edges between them, and each heat edge to one
 * as an edge to each; a network with none is itself. A segment's boundary value is its whole's (a heat source over time is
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
    const follows = (test: TestConfig): TestConfig["follows"] =>
        Object.fromEntries(
            Object.entries(test.follows).flatMap(([key, channel]) => {
                const [part = "", link = ""] = key.split(".", 2);
                const count = nodes.get(part)?.segments ?? null;
                return count === null
                    ? [[key, channel]]
                    : Array.from({ length: count }, (_, at) => [`${segmentId(part, at + 1)}.${link}`, channel]);
            }),
        );
    const made: Network = {
        ...network,
        nodes: cut.flatMap((one) => one.nodes),
        edges: [...network.edges.flatMap((edge) => spreadEdge(nodes, edge)), ...cut.flatMap((one) => one.edges)],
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

/** The heat edges between two of a network's nodes, as pairs of them. */
function heatLinks(network: Network): [NetworkNode, NetworkNode][] {
    const nodes = byId(network);
    return network.edges.flatMap((edge) => {
        const [a, b] = endsOf(nodes, edge);
        return edge.domain === "thermal" && a && b ? [[a, b]] : [];
    });
}

/** The segmentized nodes a node's linked to by heat edges, through one another, itself included. */
function linkedTo(network: Network, id: string): Set<string> {
    const links = heatLinks(network);
    const found = new Set([id]);
    for (const at of found) {
        for (const [a, b] of links) {
            const other = a.id === at ? b : b.id === at ? a : undefined;
            if (other && other.segments !== null) {
                found.add(other.id); // a set's walk takes in what's added to it
            }
        }
    }
    return found;
}

/** How many segments a node would have, segmentized: as many as what it's linked to. */
export function defaultCount(network: Network, id: string): number {
    const links = heatLinks(network).filter((pair) => pair.some((one) => one.id === id));
    return links.flat().find((one) => one.id !== id && one.segments !== null)?.segments ?? DEFAULT_SEGMENTS;
}

/** Everything past the ends of a node's row moved out (or in) by what it grew (or shrank) by, so it has room; or, beside, only
 * what's level with it. */
function makeRoom(network: Network, node: NetworkNode, before: number, after: number, beside = false): Network {
    const by = ((after - before) * PITCH) / 2;
    const end = ((before - 1) * PITCH) / 2 + HALF;
    if (by === 0) {
        return network;
    }
    const move = <T extends Point>(one: T): T => {
        const at = toLocal(node, one);
        const stays = Math.abs(at.x) <= end || (beside && Math.abs(at.y) > PITCH / 2);
        return stays ? one : { ...one, ...toWorld(node, { x: at.x + Math.sign(at.x) * by, y: at.y }) };
    };
    return {
        ...network,
        nodes: network.nodes.map(move),
        edges: network.edges.map(move),
        notes: network.notes.map(move),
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

/** The plain solids inside the network that heat edges connect a fluid node to: those segmentized with it. */
const plainSolidsOf = (network: Network, id: string): NetworkNode[] =>
    heatLinks(network).flatMap(([a, b]) => {
        const other = a.id === id ? b : b.id === id ? a : undefined;
        return other && other.domain === "thermal" && other.role === "interior" && other.segments === null
            ? [other]
            : [];
    });

/** A node cut into so many segments (null: back in one piece), and what's linked to it by heat edges with it: every segmentized
 * node takes the same number, and a fluid node's plain solids are segmentized too. A fluid node put back in one piece puts
 * back the solids no other segmentized fluid node is linked to; a solid is put back alone. */
export function setSegments(network: Network, id: string, count: number | null): Network {
    const node = network.nodes.find((one) => one.id === id);
    if (!node || node.segments === count) {
        return network;
    }
    const of = byId(network);
    if (count === null) {
        const back = new Set([id]);
        if (node.domain === "fluid") {
            const links = heatLinks(network);
            for (const one of linkedTo(network, id)) {
                const others = links.flatMap(([a, b]) => (a.id === one ? [b] : b.id === one ? [a] : []));
                if (
                    of.get(one)!.domain === "thermal" &&
                    others.some((other) => other.id === id) &&
                    !others.some((other) => other.id !== id && other.domain === "fluid" && other.segments !== null)
                ) {
                    back.add(one);
                }
            }
        }
        return makeRoom(withCounts(network, back, null), node, node.segments!, 1);
    }
    const group = linkedTo(network, id);
    const joining = node.domain === "fluid" && node.segments === null ? plainSolidsOf(network, id) : [];
    const all = new Set([...group, ...joining.map((one) => one.id)]);
    const roomy = makeRoom(withCounts(network, all, count), node, node.segments ?? 1, count);
    return lineUp(network, roomy, id, new Set(joining.map((one) => one.id)));
}

/** Solids just segmentized with a fluid node, turned as it is and level with it, so each segment's across from its own, and the
 * heat edges between them as far from halfway as they were (before). */
function lineUp(before: Network, network: Network, id: string, solids: ReadonlySet<string>): Network {
    const node = network.nodes.find((one) => one.id === id)!;
    const nodes = network.nodes.map((one) =>
        solids.has(one.id)
            ? {
                  ...one,
                  ...toWorld(node, { x: 0, y: toLocal(node, one).y }),
                  rotation: node.rotation,
                  flip: node.flip,
              }
            : one,
    );
    const was = byId(before);
    const now = new Map(nodes.map((one) => [one.id, one] as const));
    const edges = network.edges.map((edge) => {
        const [a, b] = endsOf(was, edge);
        if (!a || !b || !((a.id === id && solids.has(b.id)) || (b.id === id && solids.has(a.id)))) {
            return edge;
        }
        const drawn = before.edges.find((one) => one.id === edge.id) ?? edge;
        const from = middleOf(a, b);
        const to = middleOf(now.get(a.id)!, now.get(b.id)!);
        return { ...edge, x: drawn.x + to.x - from.x, y: drawn.y + to.y - from.y };
    });
    return { ...network, nodes, edges };
}

/** A heat edge just connected: a plain solid it connects to a segmentized fluid node is segmentized with it, and of two
 * segmentized nodes with different numbers, the one it was drawn from (its first) decides. */
export function uniteEnds(network: Network, edgeId: string): Network {
    const edge = network.edges.find((one) => one.id === edgeId);
    if (!edge || edge.domain !== "thermal") {
        return network;
    }
    const [a, b] = endsOf(byId(network), edge);
    if (!a || !b) {
        return network;
    }
    if (a.segments !== null && b.segments !== null) {
        return a.segments === b.segments ? network : setSegments(network, b.id, a.segments);
    }
    const [cut, whole] = a.segments !== null ? [a, b] : [b, a];
    if (cut.segments === null || cut.domain !== "fluid" || whole.domain !== "thermal" || whole.role !== "interior") {
        return network;
    }
    const joined = withCounts(makeRoom(network, whole, 1, cut.segments, true), new Set([whole.id]), cut.segments);
    return lineUp(network, joined, cut.id, new Set([whole.id]));
}

/** The network with its segments as they must be, as every change is settled: none on a node that can't have them, what's linked
 * by heat edges with the same number, no wire to a segment that isn't there, and what the tests measure on parts that are:
 * what one piece was measured by is its first segment's, and the first segment's is the piece's once it's put back. */
export function settleSegments(network: Network): Network {
    let next = network;
    if (next.nodes.some((one) => one.segments !== null && !canHave(one))) {
        next = { ...next, nodes: next.nodes.map((one) => (canHave(one) ? one : { ...one, segments: null })) };
    }
    for (const edge of next.nodes.some((one) => one.segments !== null) ? network.edges : []) {
        const [a, b] = endsOf(byId(next), edge);
        if (edge.domain === "thermal" && a?.segments && b?.segments && a.segments !== b.segments) {
            next = setSegments(next, b.id, a.segments);
        }
    }
    const nodes = byId(next);
    const picked = (edge: NetworkEdge, end: "source" | "target"): NetworkEdge => {
        const attach = edge[end];
        if (!attach?.segment) {
            return edge;
        }
        const count = nodes.get(attach.node)?.segments ?? null;
        const usual = end === "source" ? count : 1;
        if (count !== null && edge.domain !== "thermal" && attach.segment <= count && attach.segment !== usual) {
            return edge;
        }
        const { segment, ...rest } = attach;
        const kept = count !== null && edge.domain !== "thermal" && end === "target" && segment > count;
        return { ...edge, [end]: kept ? { ...rest, segment: count } : rest };
    };
    const edges = next.edges.map((edge) => picked(picked(edge, "source"), "target"));
    if (edges.some((edge, at) => edge !== next.edges[at])) {
        next = { ...next, edges };
    }
    const tests = next.tests.map((test) => {
        const measured = settleMeasured(nodes, test.measured);
        return measured === test.measured ? test : { ...test, measured };
    });
    return tests.some((test, at) => test !== next.tests[at]) ? { ...next, tests } : next;
}

function settleMeasured(
    nodes: ReadonlyMap<string, NetworkNode>,
    measured: TestConfig["measured"],
): TestConfig["measured"] {
    let changed = false;
    const kept: TestConfig["measured"] = {};
    for (const [key, one] of Object.entries(measured)) {
        const [part = "", link = ""] = key.split(".", 2);
        const { whole, kind, index } = wholeOf(part);
        const count = nodes.get(whole)?.segments ?? null;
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
    const factor = numberOf(node.settings.friction_factor);
    if (factor === null) {
        return "Set its friction factor, to segmentize it";
    }
    if (factor < 0 || factor > 1) {
        return "Its friction factor has to be from 0 to 1";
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
