import { snapToGrid, union, type Box, type Point } from "../diagram/geometry";
import {
    addPart,
    freeEnd,
    partById,
    PORTS,
    type Attach,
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
// a run, a script, a fit, and Yorg never see a supernode. One can be in another, as anything can: a level is the one that's
// open, by its id, or "" for the main diagram.
//
// What's connected across one (a join) is an item outside it, drawn beside the gem with a line to it, and in the
// supernode as itself, dashed, where it's connected to what's in there as anything is. A line drawn to the gem makes a join with
// nothing connected yet; a connection made across any other way (an end picked in the inspector) makes one too
// (settleSupers); and one taken out takes every connection it stands for with it. What's in a supernode in another and connected to an
// item outside both is joined to both, as the item's drawn in each.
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
    x: number; // its middle, where it's drawn
    y: number;
    within?: string; // the supernode it's in itself; left out, on the main diagram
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
    const supers = list.flatMap((one): Supernode[] =>
        typeof one.id !== "string" || !one.id
            ? []
            : [
                  {
                      id: one.id,
                      name: typeof one.name === "string" ? one.name : "",
                      x: finite(one.x),
                      y: finite(one.y),
                      ...(typeof one.within === "string" && one.within ? { within: one.within } : {}),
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
    for (const one of supers) {
        if (outward(supers, one.within).includes(one.id)) {
            delete one.within; // in itself, however far round: on the main diagram
        }
    }
    return supers;
}

/** The supernodes something's in, by the one it's in itself: that, the one that's in, and so on out. */
function outward(supers: readonly Supernode[], within: string | undefined): string[] {
    const found: string[] = [];
    let at = within;
    while (at !== undefined && !found.includes(at)) {
        found.push(at);
        const next = supers.find((one) => one.id === at);
        at = next?.within;
    }
    return found;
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
    ...network.supers,
];

/** Something put at a level: in the supernode that's its id, or on the main diagram. */
function putAt<T extends { within?: string }>(one: T, level: string): T {
    const { within: _was, ...rest } = one;
    return (level === "" ? rest : { ...rest, within: level }) as T;
}

/** Which supernode an item's in, by its id (a segment's: its whole's): "" on the main diagram. */
export function levelOf(network: Network, id: string): string {
    const { whole } = wholeOf(id);
    return insides(network).find((one) => one.id === whole)?.within ?? "";
}

/** Every supernode an item's in, from the one it's drawn in out. */
export const levelsOf = (network: Network, id: string): string[] =>
    outward(network.supers, levelOf(network, id) || undefined);

/** Whether an item's in a supernode, or in one that is. */
const holds = (network: Network, superId: string, id: string): boolean => levelsOf(network, id).includes(superId);

/** The supernode drawn at a level that an item's in, however far in: undefined for what isn't in one there. */
const gemAround = (network: Network, level: string, id: string): Supernode | undefined =>
    levelsOf(network, id)
        .map((one) => superById(network, one))
        .find((one) => one !== undefined && (one.within ?? "") === level);

/** Items picked, with what's in the supernodes among them, however far in. */
export function withContents(network: Network, ids: ReadonlySet<string>): ReadonlySet<string> {
    if (!network.supers.some((one) => ids.has(one.id))) {
        return ids;
    }
    const contents = insides(network).filter((one) =>
        outward(network.supers, one.within).some((level) => ids.has(level)),
    );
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
    const at = new Map(insides(network).map((one) => [one.id, outward(network.supers, one.within)] as const));
    const cross = (from: string, to: string, how: Crossing["how"], port: { from: Port | null; to: Port | null }) => {
        const [a, b] = [at.get(from), at.get(to)];
        if (a === undefined || b === undefined) {
            return;
        }
        for (const one of a.filter((each) => !b.includes(each))) {
            found.push({ super: one, inner: from, item: to, how, into: false, port: port.to });
        }
        for (const one of b.filter((each) => !a.includes(each))) {
            found.push({ super: one, inner: to, item: from, how, into: true, port: port.from });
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

/** A join's line, as it's drawn beside the gem: what it stands for (open: nothing's connected in there yet), and which
 * way it goes (null: both). */
export interface JoinLine {
    key: string;
    super: Supernode;
    join: Join;
    how: "flow" | "sequence" | "open";
    into: boolean | null;
}

/** The lines to the supernodes drawn at a level. */
export function joinLines(network: Network, level = ""): JoinLine[] {
    const crossings = crossingsOf(network);
    const order = new Map(network.supers.map((one, index) => [one.id, index] as const));
    const here = network.supers.filter((one) => (one.within ?? "") === level);
    return here.flatMap((one) =>
        one.joins.flatMap((join): JoinLine[] => {
            const other = gemAround(network, level, join.item);
            if (other && order.get(other.id)! < order.get(one.id)!) {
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
        supers: drawn(network.supers),
    };
}

/** Where an item's drawn at a level: itself, what's joined there, or the supernode it's in. */
function drawnAt(network: Network, level: string, id: string): Point | undefined {
    const one = insides(network).find((each) => each.id === id) as (Inside & Point) | undefined;
    return one === undefined || (one.within ?? "") === level
        ? one
        : (superById(network, level)?.joins.find((join) => join.item === id) ?? gemAround(network, level, id));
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
            return putAt(one, level);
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
        supers: changed.supers
            .map(settled)
            .map((one) =>
                one.id === level
                    ? { ...one, joins: one.joins.map((join) => ({ ...join, ...moved.get(join.item) })) }
                    : one,
            ),
    };
}

// --- changes -------------------------------------------------------------------------------------------------------

/** A new supernode at a point of the main diagram, or of the supernode that's open: the network with it, and its id. */
export function addSuper(network: Network, at: Point, level = ""): { network: Network; id: string } {
    const id = nextSuperId(network.supers);
    const names = new Set(network.supers.map((one) => one.name));
    let number = 1;
    while (names.has(`Supernode ${number}`)) {
        number++;
    }
    const made = putAt<Supernode>({ id, name: `Supernode ${number}`, x: at.x, y: at.y, joins: [] }, level);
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
    const from = drawnAt(network, levelOf(network, id), join.item);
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

/** A line drawn between a supernode's gem and something else drawn beside it: that's joined to it. Between two gems, a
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
    const level = levelOf(network, gem.id);
    if (other) {
        const at = { x: snapToGrid((gem.x + other.x) / 2), y: snapToGrid((gem.y + other.y) / 2) };
        const made = addPart(network, { domain: "fluid", place: "edge" }, at);
        const join = (hook: Hook, one: Supernode, end: End) => ({
            item: made.id,
            port: null,
            at: portOf(hook, facing(one, at)),
            end,
        });
        const there = {
            ...made.network,
            edges: made.network.edges.map((one) => (one.id === made.id ? putAt(one, level) : one)),
        };
        const inlet = withJoin(there, gem.id, join(first, gem, "source"));
        return { network: withJoin(inlet, other.id, join(second, other, "target")), id: made.id };
    }
    const item = wholeOf(second.part).whole;
    const there = drawnAt(network, level, item);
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

/** A join taken out: its line, the item drawn in there (and in the supernodes in it), and every connection between the two. */
export function unjoin(network: Network, id: string, item: string): Network {
    const inner = withContents(network, new Set([id]));
    const across = (a: string, b: string) => (inner.has(a) && b === item) || (inner.has(b) && a === item);
    const cut = (edge: NetworkEdge, attach: Attach | null) =>
        attach !== null && across(edge.id, attach.node) ? null : attach;
    const read = (one: Sequence) => one.source !== null && across(one.id, wholeOf(one.source).whole);
    const moves = (one: Sequence) => one.target !== null && across(one.id, one.target);
    return {
        ...network,
        supers: network.supers.map((one) =>
            inner.has(one.id) ? { ...one, joins: one.joins.filter((join) => join.item !== item) } : one,
        ),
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

const CLEAR = 60; // how far what's put at another level is kept from what's there

/** About how much room an item takes, around its middle. */
function boxAround(one: Inside & Point): Box {
    const reach = () => {
        if ("joins" in one) {
            return { x: 30, y: 26 }; // a gem
        }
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
    const { x, y } = reach();
    return { x0: one.x - x, y0: one.y - y, x1: one.x + x, y1: one.y + y };
}

const middleOf = (box: Box): Point => ({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 });

const allDrawn = (drawn: Network): (Inside & Point)[] => insides(drawn) as (Inside & Point)[];

/** How far to move what's in a box to put it at `start` from where it is, or as near that as it's clear of what's there. */
function clearOf(there: readonly Box[], box: Box, start: Point, clear = CLEAR): Point {
    const isClear = (by: Point) =>
        there.every(
            (one) =>
                one.x1 < box.x0 + by.x - clear ||
                one.x0 > box.x1 + by.x + clear ||
                one.y1 < box.y0 + by.y - clear ||
                one.y0 > box.y1 + by.y + clear,
        );
    // Around it, further and further out: down first, as a diagram is wider than it's high.
    let by = start;
    for (let ring = 0; ring < 200 && !isClear(by); ring++) {
        const far = (ring + 1) * 40;
        const tries = [
            { x: 0, y: far },
            { x: 0, y: -far },
            { x: far, y: 0 },
            { x: -far, y: 0 },
        ].map((one) => ({ x: start.x + one.x, y: start.y + one.y }));
        by = tries.find(isClear) ?? by;
    }
    return { x: snapToGrid(by.x), y: snapToGrid(by.y) };
}

/** Items put at another level, moved by `by`. */
function movedTo(network: Network, ids: ReadonlySet<string>, level: string, by: Point): Network {
    const move = <T extends Inside & Point>(list: T[]): T[] =>
        list.map((one) => (ids.has(one.id) ? { ...putAt(one, level), x: one.x + by.x, y: one.y + by.y } : one));
    return {
        ...network,
        nodes: move(network.nodes),
        edges: move(network.edges),
        sequences: move(network.sequences),
        notes: move(network.notes),
        supers: move(network.supers),
    };
}

/** A supernode's contents put where it is, as they were laid out in it, around where it was or as near as there's room,
 * and the supernode gone. What was connected across it is connected as any parts are. The network, and what was put there. */
export function expel(network: Network, id: string): { network: Network; ids: Set<string> } {
    const gem = superById(network, id);
    const inner = allDrawn(network).filter((one) => one.within === id);
    const without = { ...network, supers: network.supers.filter((one) => one.id !== id) };
    if (!gem || inner.length === 0) {
        return { network: without, ids: new Set() };
    }
    const level = gem.within ?? "";
    const box = union(inner.map(boxAround))!;
    const middle = middleOf(box);
    const there = allDrawn(seen(without, level)).filter((one) => one.within !== id);
    const by = clearOf(there.map(boxAround), box, { x: gem.x - middle.x, y: gem.y - middle.y });
    const ids = new Set(inner.map((one) => one.id));
    return { network: movedTo(without, ids, level, by), ids };
}

/** What of the items picked can be put in a supernode that's drawn where they are: not what's only joined there. An edge between
 * two of them, or between one and what's in the supernode already, goes with them, and so does a sequence. */
function going(network: Network, level: string, ids: ReadonlySet<string>, into: string | null): Set<string> {
    const here = (one: Inside) => (one.within ?? "") === level && one.id !== into;
    const found = new Set(
        insides(network)
            .filter((one) => here(one) && ids.has(one.id))
            .map((one) => one.id),
    );
    const goes = (id: string) => found.has(id) || levelsOf(network, id).some((one) => found.has(one));
    const between = (a: string, b: string) =>
        (goes(a) || goes(b)) && [a, b].every((one) => goes(one) || (into !== null && holds(network, into, one)));
    for (const one of network.edges.filter(here)) {
        if (one.source && one.target && between(one.source.node, one.target.node)) {
            found.add(one.id);
        }
    }
    for (const one of network.sequences.filter(here)) {
        if (one.source !== null && one.target !== null && between(wholeOf(one.source).whole, one.target)) {
            found.add(one.id);
        }
    }
    return found;
}

/** Items put in a supernode that's just been given them: what they're connected to that isn't in it joined to it, and what was joined to
 * a supernode among them. As far from them as it was (`by`: how far they were moved), if that's given. */
function joinedAround(network: Network, id: string, moved: ReadonlySet<string>, by: Point | null): Network {
    const level = levelOf(network, id);
    const wanted: Pick<Join, "item" | "port" | "end">[] = [
        ...crossingsOf(network)
            .filter((one) => one.super === id)
            .map(({ item, port }) => ({ item, port, end: null })),
        ...network.supers.filter((one) => moved.has(one.id)).flatMap((one) => one.joins),
    ];
    let next = network;
    for (const { item, port, end } of wanted) {
        const gem = superById(next, id)!;
        const from = drawnAt(next, level, item);
        if (!from || holds(next, id, item) || gem.joins.some((join) => join.item === item)) {
            continue;
        }
        next = withJoin(next, id, { item, port, at: facing(gem, from), end });
        if (by && !gemAround(next, level, item)) {
            next = changeSuper(next, id, (one) => ({
                ...one,
                joins: one.joins.map((join) =>
                    join.item === item ? { ...join, x: from.x + by.x, y: from.y + by.y } : join,
                ),
            }));
        }
    }
    return next;
}

/** Items put in a supernode that's drawn where they are, laid out as they were: one that was joined to it where it was drawn
 * in there, and otherwise beside what's there, on the side they're on out here. Null, if none of them can be. */
export function putIn(network: Network, id: string, ids: ReadonlySet<string>): Network | null {
    const gem = superById(network, id);
    const level = gem?.within ?? "";
    const goes = gem ? going(network, level, ids, id) : new Set<string>();
    if (!gem || goes.size === 0) {
        return null;
    }
    const items = allDrawn(network).filter((one) => goes.has(one.id));
    const box = union(items.map(boxAround))!;
    const middle = middleOf(box);
    const there = union(
        allDrawn(seen(network, id))
            .filter((one) => !goes.has(one.id))
            .map(boxAround),
    );
    const join = gem.joins.find((one) => goes.has(one.item));
    const was = join && items.find((one) => one.id === join.item);
    const beside = there && {
        x: middle.x > gem.x ? there.x1 + 100 - box.x0 : there.x0 - 100 - box.x1,
        y: middleOf(there).y - middle.y,
    };
    const start = join && was ? { x: join.x - was.x, y: join.y - was.y } : beside;
    const boxes = allDrawn(seen(network, id))
        .filter((one) => !goes.has(one.id))
        .map(boxAround);
    const by = clearOf(boxes, box, start ?? { x: -middle.x, y: -middle.y });
    return joinedAround(movedTo(network, goes, id, by), id, goes, null);
}

/** Items gathered in a new supernode, at a point or in the middle of where they were: laid out in it as they were, with what
 * they're connected to around them. The network with it, and its id; null, if none of them can be. */
export function gather(
    network: Network,
    level: string,
    ids: ReadonlySet<string>,
    at: Point | null = null,
): { network: Network; id: string } | null {
    const goes = going(network, level, ids, null);
    if (goes.size === 0) {
        return null;
    }
    const box = union(
        allDrawn(network)
            .filter((one) => goes.has(one.id))
            .map(boxAround),
    )!;
    const middle = middleOf(box);
    const by = { x: snapToGrid(-middle.x), y: snapToGrid(-middle.y) };
    const inside = nextSuperId(network.supers);
    const left = seen(movedTo(network, goes, inside, by), level); // the rest, that the gem's kept clear of
    const zero = boxAround({ id: "", x: 0, y: 0, joins: [] } as Inside & Point);
    const made = addSuper(network, at ?? clearOf(allDrawn(left).map(boxAround), zero, middle, 30), level);
    return { network: joinedAround(movedTo(made.network, goes, made.id, by), made.id, goes, by), id: made.id };
}

/** The network with its supernodes as they must be, as every change is settled: everything in one that's there, or on the main
 * diagram; and a join for everything connected across one, and for nothing that's gone, in it, or not drawn beside it. */
export function settleSupers(network: Network): Network {
    const ids = new Set(network.supers.map((one) => one.id));
    const lost = (one: Inside) => one.within !== undefined && !ids.has(one.within);
    let next = network;
    if (insides(network).some(lost)) {
        const back = <T extends Inside>(list: T[]): T[] => list.map((one) => (lost(one) ? putAt(one, "") : one));
        next = {
            ...network,
            nodes: back(network.nodes),
            edges: back(network.edges),
            sequences: back(network.sequences),
            notes: back(network.notes),
            supers: back(network.supers),
        };
    }
    if (ids.size === 0) {
        return next;
    }
    const crossings = crossingsOf(next);
    const depth = (id: string) => levelsOf(next, id).length;
    // From the main diagram in: what's drawn beside one is what's settled of the one it's in.
    for (const { id } of [...next.supers].sort((a, b) => depth(a.id) - depth(b.id))) {
        const mine = crossings.filter((one) => one.super === id);
        const real = new Set(mine.map((one) => one.item));
        const level = levelOf(next, id);
        const guests = guestsOf(next, level);
        const beside = (item: string) => levelOf(next, item) === level || guests.has(item);
        const kept = superById(next, id)!.joins.filter(
            ({ item }) =>
                itemAt(next, item) !== undefined && !holds(next, id, item) && (real.has(item) || beside(item)),
        );
        if (kept.length < superById(next, id)!.joins.length) {
            next = changeSuper(next, id, (one) => ({ ...one, joins: kept }));
        }
        for (const item of real) {
            const gem = superById(next, id)!;
            if (gem.joins.some((join) => join.item === item)) {
                continue;
            }
            const port = mine.find((one) => one.item === item && one.port !== null)?.port ?? null;
            const at = facing(gem, drawnAt(next, level, item)!);
            next = withJoin(next, id, { item, port, at, end: null });
        }
    }
    return next;
}

/** What's said of a supernode for what's said of the parts in it (their red dots, or their orange ones): the first, and how many
 * more. */
export function saidOfSupers(network: Network, said: ReadonlyMap<string, string>): Map<string, string> {
    const found = new Map<string, string>();
    for (const { id } of network.supers) {
        const all = [...said].filter(([key]) => key !== "" && holds(network, id, key));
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
