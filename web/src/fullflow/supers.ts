import { snapToGrid, type Point } from "../diagram/geometry";
import {
    addPart,
    freeEnd,
    partById,
    PORTS,
    type Attach,
    type Copied,
    type End,
    type Hook,
    type Network,
    type NetworkEdge,
    type Part,
    type Port,
} from "./network";
import { wholeOf } from "./segments";
import type { Sequence } from "./sequences";

// Supernodes: what gathers parts out of the main diagram's way. One is drawn as a gem; opened, it's a diagram of its own, with
// nodes, edges, sequences, and notes in it (each says which it's in: `within`). It's only how a network's drawn: every
// part stays in the network's own lists, an edge's end is at the node it's really connected to wherever that's drawn, and
// a run, a script, a fit, and Yorg never see a supernode. There's one level of them: none is put in another.
//
// What's connected across one (a join) is an item on the main diagram, drawn there with a line to the gem, and in the
// supernode as itself, dashed, where it's connected to what's in there as anything is. A line drawn to the gem makes a join with
// nothing connected yet; a connection made across any other way (an end picked in the inspector) makes one too
// (settleSupers); and one taken out takes every connection it stands for with it.
//
// The editor changes a network as it's drawn in the supernode that's open: enter gives it that way (what's joined is where it's
// drawn in there), and leave takes the change back.

export interface Join {
    item: string; // the node, edge, or sequence outside it
    port: Port | null; // the point of a node its line's drawn from
    at: Port; // and the gem's point it's drawn to
    end: End | null; // which end of an edge is to be connected in there; null: either
    x: number; // where the item's drawn in the supernode
    y: number;
}

export interface Supernode {
    id: string; // g1, g2, ...
    name: string;
    x: number; // its middle, on the main diagram
    y: number;
    joins: Join[];
}

type Inside = { id: string; within?: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const portOr = <T>(value: unknown, otherwise: T): Port | T =>
    PORTS.includes(value as Port) ? (value as Port) : otherwise;

/** A network's supernodes as saved. */
export function readSupers(value: unknown): Supernode[] {
    const list = Array.isArray(value) ? value.filter(isRecord) : [];
    return list.flatMap((one) =>
        typeof one.id !== "string" || !one.id
            ? []
            : [
                  {
                      id: one.id,
                      name: typeof one.name === "string" ? one.name : "",
                      x: finite(one.x),
                      y: finite(one.y),
                      joins: (Array.isArray(one.joins) ? one.joins.filter(isRecord) : []).flatMap((join) =>
                          typeof join.item === "string"
                              ? [
                                    {
                                        item: join.item,
                                        port: portOr(join.port, null),
                                        at: portOr(join.at, "w" as const),
                                        end: join.end === "source" || join.end === "target" ? join.end : null,
                                        x: finite(join.x),
                                        y: finite(join.y),
                                    },
                                ]
                              : [],
                      ),
                  },
              ],
    );
}

// --- finding -------------------------------------------------------------------------------------------------------

export const superById = (network: Network, id: string): Supernode | undefined =>
    network.supers.find((one) => one.id === id);

/** An id no supernode has. */
export function nextSuperId(supers: readonly { id: string }[]): string {
    return `g${Math.max(0, ...supers.map((one) => Number(/^g(\d+)$/.exec(one.id)?.[1] ?? 0))) + 1}`;
}

const insides = (network: Network): Inside[] => [
    ...network.nodes,
    ...network.edges,
    ...network.sequences,
    ...network.notes,
];

/** Which supernode an item's in, by its id (a segment's: its whole's): "" on the main diagram. */
export function levelOf(network: Network, id: string): string {
    const { whole } = wholeOf(id);
    return insides(network).find((one) => one.id === whole)?.within ?? "";
}

/** Items picked, with what's in the supernodes among them. */
export function withContents(network: Network, ids: ReadonlySet<string>): ReadonlySet<string> {
    if (!network.supers.some((one) => ids.has(one.id))) {
        return ids;
    }
    const contents = insides(network).filter((one) => one.within !== undefined && ids.has(one.within));
    return new Set([...ids, ...contents.map((one) => one.id)]);
}

/** The key a join's line is selected by. */
export const joinKey = (superId: string, item: string): string => `${superId}~${item}`;

/** The supernode and item a selected line's key is of, or null for anything else's id. */
export function joinOf(key: string): { super: string; item: string } | null {
    const at = key.indexOf("~");
    return at > 0 ? { super: key.slice(0, at), item: key.slice(at + 1) } : null;
}

/** What's connected across supernodes: each pair of a part in one and an item that isn't in it, and how. */
interface Crossing {
    super: string;
    inner: string;
    item: string;
    how: "flow" | "sequence";
    into: boolean; // it goes into the supernode: an edge's flow, a reading, or what moves a valve
    port: Port | null; // the item's point, for a node
}

function crossingsOf(network: Network): Crossing[] {
    const found: Crossing[] = [];
    if (network.supers.length === 0) {
        return found;
    }
    const at = new Map(insides(network).map((one) => [one.id, one.within ?? ""] as const));
    const cross = (from: string, to: string, how: Crossing["how"], port: { from: Port | null; to: Port | null }) => {
        const [a, b] = [at.get(from), at.get(to)];
        if (a === undefined || b === undefined || a === b) {
            return;
        }
        if (a !== "") {
            found.push({ super: a, inner: from, item: to, how, into: false, port: port.to });
        }
        if (b !== "") {
            found.push({ super: b, inner: to, item: from, how, into: true, port: port.from });
        }
    };
    for (const edge of network.edges) {
        if (edge.source) {
            cross(edge.source.node, edge.id, "flow", { from: edge.source.port, to: null });
        }
        if (edge.target) {
            cross(edge.id, edge.target.node, "flow", { from: null, to: edge.target.port });
        }
    }
    for (const one of network.sequences) {
        if (one.source !== null) {
            cross(wholeOf(one.source).whole, one.id, "sequence", { from: null, to: null });
        }
        if (one.target !== null) {
            cross(one.id, one.target, "sequence", { from: null, to: null });
        }
    }
    return found;
}

/** A join's line, as it's drawn on the main diagram: what it stands for (open: nothing's connected in there yet), and which
 * way it goes (null: both). */
export interface JoinLine {
    key: string;
    super: Supernode;
    join: Join;
    how: "flow" | "sequence" | "open";
    into: boolean | null;
}

export function joinLines(network: Network): JoinLine[] {
    const crossings = crossingsOf(network);
    const order = new Map(network.supers.map((one, index) => [one.id, index] as const));
    return network.supers.flatMap((one) =>
        one.joins.flatMap((join): JoinLine[] => {
            const other = order.get(levelOf(network, join.item));
            if (other !== undefined && other < order.get(one.id)!) {
                return []; // two supernodes' parts connected: one line, the first's
            }
            const all = crossings.filter((each) => each.super === one.id && each.item === join.item);
            const how = all.some((each) => each.how === "flow") ? "flow" : all.length > 0 ? "sequence" : "open";
            const ways = new Set(all.filter((each) => each.how === how).map((each) => each.into));
            return [
                {
                    key: joinKey(one.id, join.item),
                    super: one,
                    join,
                    how,
                    into: ways.size === 1 ? [...ways][0]! : null,
                },
            ];
        }),
    );
}

// --- what's drawn --------------------------------------------------------------------------------------------------

/** A network as it's drawn on the main diagram (level ""), or in a supernode: what's in it, and, there, what's joined to it. An
 * edge's end at a node drawn elsewhere stays as it is, with no wire. A network with no supernodes is itself. */
export function seen(network: Network, level: string): Network {
    if (network.supers.length === 0) {
        return network;
    }
    const joined = new Map(superById(network, level)?.joins.map((one) => [one.item, one] as const));
    const drawn = <T extends Inside & Point>(list: T[]): T[] =>
        list.flatMap((one) => {
            const join = joined.get(one.id);
            return join ? [{ ...one, x: join.x, y: join.y }] : (one.within ?? "") === level ? [one] : [];
        });
    return {
        ...network,
        nodes: drawn(network.nodes),
        edges: drawn(network.edges),
        sequences: drawn(network.sequences),
        notes: drawn(network.notes),
        supers: level === "" ? network.supers : [],
    };
}

/** The items drawn in a supernode that aren't in it, and which end of an edge is to be connected there. */
export const guestsOf = (network: Network, level: string): Map<string, End | null> =>
    new Map(superById(network, level)?.joins.map((one) => [one.item, one.end] as const));

/** A network to change as it's drawn in a supernode: what's joined to it is where it's drawn in there. */
export function enter(network: Network, level: string): Network {
    const joins = superById(network, level)?.joins ?? [];
    if (joins.length === 0) {
        return network;
    }
    const joined = new Map(joins.map((one) => [one.item, one] as const));
    const put = <T extends Inside & Point>(one: T): T => {
        const join = joined.get(one.id);
        return join ? { ...one, x: join.x, y: join.y } : one;
    };
    return {
        ...network,
        nodes: network.nodes.map(put),
        edges: network.edges.map(put),
        sequences: network.sequences.map(put),
    };
}

/** A change made to a network as it's drawn at a level (enter), taken back: what's new is in it (what came in a supernode of its
 * own stays there), what's joined to it was moved only in there, and nothing drawn elsewhere has moved. */
export function leave(network: Network, level: string, changed: Network): Network {
    if (changed === network || (level === "" && changed.supers.length === 0)) {
        return changed;
    }
    const had = new Map([...insides(network), ...network.supers].map((one) => [one.id, one as Inside & Point]));
    const joined = new Set(superById(network, level)?.joins.map((one) => one.item));
    const moved = new Map<string, Point>();
    const settled = <T extends Inside & Point>(one: T): T => {
        const was = had.get(one.id);
        if (!was) {
            if (one.within !== undefined && superById(changed, one.within) && !had.has(one.within)) {
                return one;
            }
            const { within: _was, ...rest } = one;
            return (level === "" ? rest : { ...rest, within: level }) as T;
        }
        const guest = joined.has(one.id);
        if (!guest && (was.within ?? "") === level) {
            return one;
        }
        if (guest) {
            moved.set(one.id, { x: one.x, y: one.y });
        }
        const turned = was as Inside & Point & Partial<Pick<Part, "rotation" | "flip">>;
        return {
            ...one,
            x: was.x,
            y: was.y,
            ...(turned.rotation === undefined ? {} : { rotation: turned.rotation, flip: turned.flip }),
        };
    };
    return {
        ...changed,
        nodes: changed.nodes.map(settled),
        edges: changed.edges.map(settled),
        sequences: changed.sequences.map(settled),
        notes: changed.notes.map(settled),
        supers: changed.supers.map((one) =>
            one.id === level ? { ...one, joins: one.joins.map((join) => ({ ...join, ...moved.get(join.item) })) } : one,
        ),
    };
}

/** What's copied, to paste in a supernode, which can't have another in it: what was in one, on its own. */
export function flattened(copied: Copied): Copied {
    if (copied.supers.length === 0) {
        return copied;
    }
    const out = <T extends { within?: string }>(list: T[]): T[] =>
        list.map((one) => {
            const { within: _was, ...rest } = one;
            return rest as T;
        });
    return {
        nodes: out(copied.nodes),
        edges: out(copied.edges),
        sequences: out(copied.sequences),
        notes: out(copied.notes),
        supers: [],
    };
}

// --- changes -------------------------------------------------------------------------------------------------------

/** A new supernode at a point on the main diagram: the network with it, and its id. */
export function addSuper(network: Network, at: Point): { network: Network; id: string } {
    const id = nextSuperId(network.supers);
    const names = new Set(network.supers.map((one) => one.name));
    let number = 1;
    while (names.has(`Supernode ${number}`)) {
        number++;
    }
    const made: Supernode = { id, name: `Supernode ${number}`, x: at.x, y: at.y, joins: [] };
    return { network: { ...network, supers: [...network.supers, made] }, id };
}

const changeSuper = (network: Network, id: string, change: (one: Supernode) => Supernode): Network => ({
    ...network,
    supers: network.supers.map((one) => (one.id === id ? change(one) : one)),
});

export const renameSuper = (network: Network, id: string, name: string): Network =>
    changeSuper(network, id, (one) => ({ ...one, name: name.trim() }));

const ROW = 80; // between items put one under another

/** Where an item joined to a supernode is first drawn in it: beside what's there, on the side it's on out here, under any
 * there already. */
function placeIn(network: Network, one: Supernode, from: Point): Point {
    const inner = insides(network).filter((each) => each.within === one.id) as (Inside & Point)[];
    const right = from.x > one.x;
    const xs = inner.map((each) => each.x);
    const ys = inner.map((each) => each.y);
    const x = xs.length === 0 ? (right ? 160 : -160) : right ? Math.max(...xs) + 160 : Math.min(...xs) - 160;
    const middle = ys.length === 0 ? 0 : (Math.min(...ys) + Math.max(...ys)) / 2;
    const at = { x: snapToGrid(x), y: snapToGrid(middle) };
    while (one.joins.some((join) => Math.abs(join.x - at.x) < ROW && Math.abs(join.y - at.y) < ROW)) {
        at.y += ROW;
    }
    return at;
}

/** The gem's point that faces somewhere. */
function facing(from: Point, to: Point): Port {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? "e" : "w") : dy > 0 ? "s" : "n";
}

const itemAt = (network: Network, id: string): (Inside & Point) | undefined =>
    ([...network.nodes, ...network.edges, ...network.sequences] as (Inside & Point)[]).find((one) => one.id === id);

/** An item joined to a supernode, or its line there drawn again from another point. Either end of an edge, drawn to it by one
 * and then the other. */
function withJoin(network: Network, id: string, join: Pick<Join, "item" | "port" | "at" | "end">): Network {
    const from = itemAt(network, join.item);
    return from
        ? changeSuper(network, id, (one) => {
              const had = one.joins.find((each) => each.item === join.item);
              return {
                  ...one,
                  joins: had
                      ? one.joins.map((each) =>
                            each === had ? { ...each, ...join, end: had.end === join.end ? had.end : null } : each,
                        )
                      : [...one.joins, { ...join, ...placeIn(network, one, from) }],
              };
          })
        : network;
}

/** A line drawn between a supernode's gem and something else on the main diagram: that's joined to it. Between two gems, a
 * new edge halfway, to be connected in each. The network, and what to select; null, if it would change nothing. */
export function joinTo(network: Network, from: Hook, to: Hook): { network: Network; id: string } | null {
    const first = superById(network, from.part) ? from : to;
    const second = first === from ? to : from;
    const gem = superById(network, first.part);
    if (!gem || first.part === second.part) {
        return null;
    }
    const portOf = (hook: Hook, otherwise: Port): Port => ("port" in hook ? hook.port : otherwise);
    const other = superById(network, second.part);
    if (other) {
        const at = { x: snapToGrid((gem.x + other.x) / 2), y: snapToGrid((gem.y + other.y) / 2) };
        const made = addPart(network, { domain: "fluid", place: "edge" }, at);
        const join = (hook: Hook, one: Supernode, end: End) => ({
            item: made.id,
            port: null,
            at: portOf(hook, facing(one, at)),
            end,
        });
        const inlet = withJoin(made.network, gem.id, join(first, gem, "source"));
        return { network: withJoin(inlet, other.id, join(second, other, "target")), id: made.id };
    }
    const item = wholeOf(second.part).whole;
    const there = itemAt(network, item);
    if (!there) {
        return null;
    }
    const node = network.nodes.some((one) => one.id === item);
    const joined = withJoin(network, gem.id, {
        item,
        port: node ? portOf(second, facing(there, gem)) : null,
        at: portOf(first, facing(gem, there)),
        end: "end" in second ? second.end : null,
    });
    return { network: joined, id: joinKey(gem.id, item) };
}

/** A join taken out: its line, the item drawn in there, and every connection between the two. */
export function unjoin(network: Network, id: string, item: string): Network {
    const inner = new Set(
        insides(network)
            .filter((one) => one.within === id)
            .map((one) => one.id),
    );
    const across = (a: string, b: string) => (inner.has(a) && b === item) || (inner.has(b) && a === item);
    const cut = (edge: NetworkEdge, attach: Attach | null) =>
        attach !== null && across(edge.id, attach.node) ? null : attach;
    const read = (one: Sequence) => one.source !== null && across(one.id, wholeOf(one.source).whole);
    const moves = (one: Sequence) => one.target !== null && across(one.id, one.target);
    return {
        ...changeSuper(network, id, (one) => ({ ...one, joins: one.joins.filter((join) => join.item !== item) })),
        edges: network.edges.map((one) => {
            const [source, target] = [cut(one, one.source), cut(one, one.target)];
            return source === one.source && target === one.target ? one : { ...one, source, target };
        }),
        sequences: network.sequences.map((one) =>
            read(one) || moves(one)
                ? { ...one, source: read(one) ? null : one.source, target: moves(one) ? null : one.target }
                : one,
        ),
    };
}

/** What Delete takes out at a level: joins, by their lines or by the items drawn in the supernode; the rest of what's picked is left
 * to take out as it is (removeItems). */
export function unjoined(
    network: Network,
    level: string,
    ids: ReadonlySet<string>,
): { network: Network; rest: Set<string> } {
    const guests = guestsOf(network, level);
    const rest = new Set<string>();
    let next = network;
    for (const id of ids) {
        const join = joinOf(id);
        if (join) {
            next = unjoin(next, join.super, join.item);
        } else if (guests.has(id)) {
            next = unjoin(next, level, id);
        } else {
            rest.add(id);
        }
    }
    return { network: next, rest };
}

/** A wire drawn in a supernode to an edge that's joined to it, or from it: to the end of it that's to be connected in there. */
export function endWanted(network: Network, level: string, hook: Hook): Hook {
    if (!("end" in hook) || hook.end !== null) {
        return hook;
    }
    const end = guestsOf(network, level).get(hook.part) ?? null;
    const edge = network.edges.find((one) => one.id === hook.part);
    return edge && end !== null ? { ...hook, end: edge[end] === null ? end : freeEnd(edge) } : hook;
}

/** An edge with no type yet that joins two supernodes made a heat edge, once it's connected to a solid: it was made before
 * what it's between was known. */
export function domainsAcross(network: Network): Network {
    const joined = new Set(network.supers.flatMap((one) => one.joins.map((join) => join.item)));
    const solid = new Set(network.nodes.filter((one) => one.domain === "thermal").map((one) => one.id));
    const wrong = (one: NetworkEdge) =>
        joined.has(one.id) &&
        one.domain === "fluid" &&
        one.type === "" &&
        [one.source, one.target].some((end) => end !== null && solid.has(end.node));
    return network.edges.some(wrong)
        ? { ...network, edges: network.edges.map((one) => (wrong(one) ? { ...one, domain: "thermal" } : one)) }
        : network;
}

const CLEAR = 60; // how far what's put on the main diagram is kept from what's there

/** A supernode's contents put on the main diagram, as they were laid out in it, around where it was or as near as there's room,
 * and the supernode gone. What was connected across it is connected as any parts are. The network, and what was put there. */
export function expel(network: Network, id: string): { network: Network; ids: Set<string> } {
    const gem = superById(network, id);
    const inner = insides(network).filter((one) => one.within === id) as (Inside & Point)[];
    const without = { ...network, supers: network.supers.filter((one) => one.id !== id) };
    if (!gem || inner.length === 0) {
        return { network: without, ids: new Set() };
    }
    const reach = (one: Inside & Point) => {
        if ("kind" in one && "target" in one) {
            return { x: 100, y: 0 }; // a sequence's block, about as wide as one gets
        }
        const { segments, rotation, w, h } = one as Partial<{
            segments: number | null;
            rotation: number;
            w: number;
            h: number;
        }>;
        const row = ((segments ?? 1) - 1) * 50; // a segmentized node's row, half of it
        const upright = rotation === 90 || rotation === 270;
        const across = Math.max(row, Math.abs(w ?? 0) / 2);
        const down = Math.abs(h ?? 0) / 2;
        return upright ? { x: down, y: across } : { x: across, y: down };
    };
    const boxOf = (one: Inside & Point) => {
        const { x, y } = reach(one);
        return { x0: one.x - x, y0: one.y - y, x1: one.x + x, y1: one.y + y };
    };
    const boxes = inner.map(boxOf);
    const box = {
        x0: Math.min(...boxes.map((one) => one.x0)),
        y0: Math.min(...boxes.map((one) => one.y0)),
        x1: Math.max(...boxes.map((one) => one.x1)),
        y1: Math.max(...boxes.map((one) => one.y1)),
    };
    const there = ([...insides(without), ...without.supers] as (Inside & Point)[])
        .filter((one) => one.within === undefined)
        .map(boxOf);
    const start = { x: gem.x - (box.x0 + box.x1) / 2, y: gem.y - (box.y0 + box.y1) / 2 };
    const clear = (by: Point) =>
        there.every(
            (one) =>
                one.x1 < box.x0 + by.x - CLEAR ||
                one.x0 > box.x1 + by.x + CLEAR ||
                one.y1 < box.y0 + by.y - CLEAR ||
                one.y0 > box.y1 + by.y + CLEAR,
        );
    // Around it, further and further out: down first, as a diagram is wider than it's high.
    let by = start;
    for (let ring = 0; ring < 200 && !clear(by); ring++) {
        const far = (ring + 1) * 40;
        const tries = [
            { x: 0, y: far },
            { x: 0, y: -far },
            { x: far, y: 0 },
            { x: -far, y: 0 },
        ].map((one) => ({ x: start.x + one.x, y: start.y + one.y }));
        by = tries.find(clear) ?? by;
    }
    const shift = { x: snapToGrid(by.x), y: snapToGrid(by.y) };
    const out = <T extends Inside & Point>(list: T[]): T[] =>
        list.map((one) => {
            if (one.within !== id) {
                return one;
            }
            const { within: _was, ...rest } = one;
            return { ...(rest as T), x: one.x + shift.x, y: one.y + shift.y };
        });
    return {
        network: {
            ...without,
            nodes: out(network.nodes),
            edges: out(network.edges),
            sequences: out(network.sequences),
            notes: out(network.notes),
        },
        ids: new Set(inner.map((one) => one.id)),
    };
}

/** The network with its supernodes as they must be, as every change is settled: everything in one that's there, or on the main
 * diagram; and a join for everything connected across one, and for nothing that's gone or in it. */
export function settleSupers(network: Network): Network {
    const ids = new Set(network.supers.map((one) => one.id));
    const lost = (one: Inside) => one.within !== undefined && !ids.has(one.within);
    let next = network;
    if (insides(network).some(lost)) {
        const back = <T extends Inside>(list: T[]): T[] =>
            list.map((one) => {
                if (!lost(one)) {
                    return one;
                }
                const { within: _gone, ...rest } = one;
                return rest as T;
            });
        next = {
            ...network,
            nodes: back(network.nodes),
            edges: back(network.edges),
            sequences: back(network.sequences),
            notes: back(network.notes),
        };
    }
    if (ids.size === 0) {
        return next;
    }
    const crossings = crossingsOf(next);
    for (const { id } of network.supers) {
        const mine = crossings.filter((one) => one.super === id);
        const real = new Set(mine.map((one) => one.item));
        const kept = superById(next, id)!.joins.filter((join) => {
            const item = itemAt(next, join.item);
            return item !== undefined && item.within !== id && (item.within === undefined || real.has(join.item));
        });
        if (kept.length < superById(next, id)!.joins.length) {
            next = changeSuper(next, id, (one) => ({ ...one, joins: kept }));
        }
        for (const item of real) {
            const gem = superById(next, id)!;
            if (gem.joins.some((join) => join.item === item)) {
                continue;
            }
            const there = itemAt(next, item)!;
            const from = superById(next, there.within ?? "") ?? there; // in another supernode: where that is
            const port = mine.find((one) => one.item === item && one.port !== null)?.port ?? null;
            const join: Join = { item, port, at: facing(gem, from), end: null, ...placeIn(next, gem, from) };
            next = changeSuper(next, id, (one) => ({ ...one, joins: [...one.joins, join] }));
        }
    }
    return next;
}

/** What's said of a supernode for what's said of the parts in it (their red dots, or their orange ones): the first, and how many
 * more. */
export function saidOfSupers(network: Network, said: ReadonlyMap<string, string>): Map<string, string> {
    const found = new Map<string, string>();
    for (const { id } of network.supers) {
        const all = [...said].filter(([key]) => key !== "" && levelOf(network, key) === id);
        const [first] = all;
        if (first) {
            const { whole } = wholeOf(first[0]);
            const name =
                (partById(network, whole) ?? network.sequences.find((one) => one.id === whole))?.name ?? first[0];
            found.set(id, `${name}: ${first[1]}${all.length > 1 ? ` (and ${all.length - 1} more)` : ""}`);
        }
    }
    return found;
}
