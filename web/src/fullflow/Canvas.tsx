import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type DragEvent,
    type MouseEvent,
    type PointerEvent,
} from "react";
import { placeMenuAt } from "../components";
import { MenuHelp } from "../MenuHelp";
import { GRID, grow, inBox, partTransform, snapPoint, snapToGrid, type Box, type Point } from "../diagram/geometry";
import type { Size, View } from "../diagram/view";
import { piperLink, type PiperSymbolOf } from "../piperLink";
import { paneKeys, piperSplit, type PiperSent } from "../split";
import type { PartKind } from "../systemModels";
import { glyphSize, NoteShape, PartGlyph, PartShape } from "./icons";
import {
    isEdge,
    PORTS,
    type Block,
    type End,
    type Network,
    type NoteKind,
    type Part,
    type Port,
    type Hook,
    type NetworkNode,
    wireKey,
    wireOf,
} from "./network";
import { clumpsOf, wholeOf, wholesOf } from "./segments";
import { sequenceBox, SequenceLayer, SequenceLines } from "./SequenceLayer";
import { Gem, GEM, gemOutline, gemPoint, JoinLayer, nearestGemPort } from "./SuperLayer";
import { joinOf } from "./supers";
import { sharedMove, type JoinFrom, type Sequence, type SequenceKind } from "./sequences";
import {
    BOX,
    endHandle,
    HALF,
    nearestPort,
    noteBox,
    outlineOf,
    PORT_LABELS,
    portLocal,
    portOn,
    portPoint,
    RADIUS,
    SIDES,
    sidePoint,
    sideToward,
} from "./shapes";

// The network drawn, all in black: its nodes as boxes (a boundary node's, a box in a box) and its edges as circles,
// nodes empty, an edge with its type's glyph once it has one, each with its name under it; the wires from each edge to the nodes it's
// connected to, straight from a node's point to the edge's middle at any angle, a small arrowhead where the flow
// leaves it; and the notes (text and
// shapes) under them. A part that keeps the network from running has a red dot at its top right. The network's spread out
// (segments.ts): a segmentized node is its segments, numbered, in a dotted box with its name over it, as are the edges to
// them. A segment is selected by a click, and has its own name then; its box, or a drag from any of it, is the whole.
//
// The pointer: a click selects (Shift, Ctrl, or ⌘ adds to what's selected), dragging what's selected moves it on the
// grid, and dragging on nothing selects what's in the box. A node's 8 points, and an edge's free ends, show on hover:
// a wire dragged from a node's point to an edge (or from an edge's free end to a node) connects them, the wire running
// from the node's point to the edge's middle, under its circle; dragged from a node's point to another node, it puts a
// new edge between them; and let go on nothing, a new node there and an edge to it. In the box around a node's segments but
// on none of them, it connects to them all, as one drawn from the middle of one of the box's sides does (its points, shown
// once it's selected). A click on a wire selects it, to delete. Space or the middle button drags the view; the wheel scrolls it, and zooms with Ctrl
// or ⌘. A block or a shape from the library dropped on the canvas is put there. A right-click opens a menu.
//
// The network's sequences are drawn over its parts (SequenceLayer.tsx), and move and are selected with them: a line from one
// of a sequence's points connects it to the part it's let go on, if it can,
// and a click on that line selects it, to delete, as a wire's does.
//
// So are its supernodes (SuperLayer.tsx, supers.ts): a line from anything to one's gem, or from one of
// its points to anything, connects it to what's in there, and a double-click opens it; what's dragged onto one goes in it. In one, what's connected to it from outside is drawn dashed.

const CATCH = 10; // how near a point a wire's let go to connect there
const CATCH_SEGMENT = 5; // and a segment's: past it, what's in the box around them all is all of them
const NEW_NODE = 2.5 * BOX; // how far from its node a wire's let go on nothing to put a new node there

export const BLOCK_DRAG = "application/x-fullflow-block"; // a library block: "fluid:interior"
export const NOTE_DRAG = "application/x-fullflow-note"; // a note's kind: "text", "rect", ...

export const SUPER_DRAG = "application/x-fullflow-supernode";
export const SEQUENCE_DRAG = "application/x-fullflow-sequence"; // a sequence's kind: "timer", "link", "stop"

export const blockData = (block: Block): string => `${block.domain}:${block.place}`;
export function readBlock(data: string): Block | null {
    const [domain, place] = data.split(":");
    const domains = ["fluid", "thermal", "electrical", "custom"];
    const places = ["interior", "boundary", "edge"];
    return domains.includes(domain ?? "") && places.includes(place ?? "") ? ({ domain, place } as Block) : null;
}

type Drag =
    | { kind: "move"; start: Point; ids: Set<string>; moved: boolean }
    | { kind: "wire"; from: Hook; start: Point }
    | { kind: "join"; from: JoinFrom; start: Point } // a sequence's line
    | { kind: "marquee"; start: Point; before: string[] }
    | { kind: "pan"; client: Point; view: View };

export interface CanvasMenu {
    at: { left: number; top: number }; // in the window
    point: Point; // on the drawing
    items: number; // what's selected, which it's for: 0 for the drawing
    wire?: boolean; // it's for a wire: only Delete
    gem?: string; // it's for a supernode alone, by its id: Open too
}

/** The places a wire is drawn on: an edge's end, as its points are now. */
interface Wire {
    id: string;
    key: string; // what it's selected by
    points: Point[];
    outlet: boolean;
}

const NONE: ReadonlyMap<string, string> = new Map();
const NO_GUESTS: ReadonlyMap<string, End | null> = new Map();

/** The sequences drawn over the network. */
export interface Sequencing {
    sequences: readonly Sequence[]; // as the network keeps them
    idle: ReadonlyMap<string, string>; // those that never move their valve, and why
    canJoin: (from: JoinFrom, to: string) => boolean; // whether a line between two would connect anything
    onJoin: (from: JoinFrom, to: string) => void;
}

export function Canvas({
    network,
    names,
    kinds,
    problems,
    unset = NONE,
    selection,
    view,
    readOnly,
    onSelect,
    onMove,
    onWire,
    onWireNew,
    onView,
    onSize,
    onDropBlock,
    onDropNote,
    onMenu,
    results,
    gauges,
    links,
    onDropPiper,
    sequencing,
    onDropSequence,
    whole,
    level = "",
    guests = NO_GUESTS,
    onDropSuper,
    onInto,
    onOpen,
}: {
    network: Network; // spread out (segments.ts)
    names: ReadonlyMap<string, string>; // each segmentized part's, by its id
    kinds: ReadonlyMap<string, PartKind>;
    problems: ReadonlyMap<string, string>; // what keeps each part from running (its red dot: underdefined)
    unset?: ReadonlyMap<string, string>; // what keeps each part from reading Yorg (its orange dot)
    selection: ReadonlySet<string>;
    view: View;
    readOnly: boolean;
    onSelect: (ids: string[]) => void;
    onMove: (ids: ReadonlySet<string>, dx: number, dy: number) => void;
    onWire: (from: Hook, to: Hook) => void;
    onWireNew: (from: Hook, at: Point) => void; // let go on nothing: a new node there, and an edge to it
    onView: (view: View) => void;
    onSize: (size: Size) => void;
    onDropBlock: (block: Block, at: Point, gem: string | null) => void; // gem: the supernode it's dropped on
    onDropNote: (kind: NoteKind, at: Point, gem: string | null) => void;
    onMenu: (menu: CanvasMenu) => void;
    results?: ReadonlyMap<string, string[]>; // a steady run's values beside each part, by its id
    gauges?: ReadonlyMap<string, "measured" | "anchored">; // the parts the picked test config measures
    links?: ReadonlyMap<string, LinkMark>; // the parts taken from Piper: their dots, and their Piper symbols
    onDropPiper?: (sent: PiperSent, at: Point) => void; // Piper's parts dragged in from beside it (split.ts)
    sequencing: Sequencing;
    onDropSequence?: (kind: SequenceKind, at: Point, on: string | null) => void; // on: the part it's dropped on
    whole: Network; // all of the network, whichever of its supernodes is open: what the lines to them stand for
    level?: string; // the one that's open
    guests?: ReadonlyMap<string, End | null>; // in a supernode, what's drawn from outside it, and an edge's end to connect
    onDropSuper?: (at: Point, on: string | null) => void;
    onInto?: (ids: ReadonlySet<string>, gem: string) => void; // items dragged onto a supernode
    onOpen?: (id: string) => void; // a supernode
}) {
    const svg = useRef<SVGSVGElement>(null);
    const drag = useRef<Drag | null>(null);
    const [offset, setOffset] = useState<Point | null>(null); // what's being moved, how far, before it's let go
    const [wiring, setWiring] = useState<{ from: Point; at: Point; to: Hook | null; fresh: Point | null } | null>(null);
    const [joining, setJoining] = useState<{ from: Point; at: Point; to: string | null } | null>(null);
    const [into, setInto] = useState<string | null>(null); // the supernode what's dragged would go in, let go now
    const [marquee, setMarquee] = useState<Box | null>(null);
    const [space, setSpace] = useState(false);
    const viewRef = useRef(view);
    viewRef.current = view;

    // The canvas's size, for zooming around its middle and fitting.
    useLayoutEffect(() => {
        const element = svg.current?.parentElement;
        if (!element) {
            return;
        }
        const measure = () => {
            const rect = element.getBoundingClientRect();
            onSize({ width: Math.max(1, rect.width), height: Math.max(1, rect.height) });
        };
        measure();
        if (typeof ResizeObserver === "undefined") {
            return;
        }
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, [onSize]);

    // The wheel scrolls, and zooms with Ctrl or ⌘ (a trackpad's pinch is one), as Piper's does.
    useEffect(() => {
        const element = svg.current;
        if (!element) {
            return;
        }
        const wheel = (event: WheelEvent) => {
            event.preventDefault();
            const now = viewRef.current;
            if (event.ctrlKey || event.metaKey) {
                const rect = element.getBoundingClientRect();
                const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0015));
                const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
                const zoom = Math.min(4, Math.max(0.2, now.zoom * factor));
                const point = { x: now.x + at.x / now.zoom, y: now.y + at.y / now.zoom };
                onView({ x: point.x - at.x / zoom, y: point.y - at.y / zoom, zoom });
            } else {
                const lines = event.deltaMode === 1 ? 16 : 1;
                const [dx, dy] =
                    event.shiftKey && event.deltaX === 0 ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
                onView({ ...now, x: now.x + (dx * lines) / now.zoom, y: now.y + (dy * lines) / now.zoom });
            }
        };
        element.addEventListener("wheel", wheel, { passive: false });
        return () => element.removeEventListener("wheel", wheel);
    }, [onView]);

    // Space held: dragging moves the view. Not while a field or a button has the keys.
    useEffect(() => {
        const typing = (target: EventTarget | null) =>
            target instanceof Element && !!target.closest("input, textarea, select, button, a, .dialog-backdrop");
        const down = (event: KeyboardEvent) => {
            if (event.key === " " && !typing(event.target)) {
                event.preventDefault();
                setSpace(true);
            }
        };
        const up = (event: KeyboardEvent) => {
            if (event.key === " ") {
                setSpace(false);
            }
        };
        window.addEventListener("keydown", down);
        window.addEventListener("keyup", up);
        return () => {
            window.removeEventListener("keydown", down);
            window.removeEventListener("keyup", up);
        };
    }, []);

    const pointAt = (event: { clientX: number; clientY: number }): Point => {
        const rect = svg.current?.getBoundingClientRect();
        return {
            x: view.x + (event.clientX - (rect?.left ?? 0)) / view.zoom,
            y: view.y + (event.clientY - (rect?.top ?? 0)) / view.zoom,
        };
    };

    // Piper's parts let go over it, from beside it (split.ts), go there; the keys are then the network's.
    const dropPiper = useRef<(sent: PiperSent, client: Point) => void>(() => undefined);
    dropPiper.current = (sent, client) => {
        const rect = svg.current?.getBoundingClientRect();
        const inside =
            rect !== undefined &&
            client.x >= rect.left &&
            client.x <= rect.right &&
            client.y >= rect.top &&
            client.y <= rect.bottom;
        if (inside && !readOnly) {
            paneKeys.take(svg.current);
            onDropPiper?.(sent, snapPoint(pointAt({ clientX: client.x, clientY: client.y })));
        }
    };
    useEffect(() => piperSplit.onDrop((sent, client) => dropPiper.current(sent, client)), []);

    const parts: Part[] = useMemo(() => [...network.nodes, ...network.edges], [network]);

    // Where each part and note is drawn, moved by the drag under way.
    const moving = offset && drag.current?.kind === "move" ? drag.current.ids : null;
    const shown = <T extends { id: string; x: number; y: number }>(one: T): T =>
        moving?.has(wholeOf(one.id).whole) && offset ? { ...one, x: one.x + offset.x, y: one.y + offset.y } : one;

    const sequences: Sequence[] = sequencing.sequences.map((one) => {
        const share = moving && offset ? sharedMove(one, moving) : 0;
        return share === 0 ? one : { ...one, x: one.x + offset!.x * share, y: one.y + offset!.y * share };
    });

    const gems = network.supers.map(shown);

    /** The supernode at a point, for what's dragged there to go in: not one that's dragged, nor for what's only joined here. */
    function gemAt(at: Point, dragged: ReadonlySet<string> | null = null): string | null {
        const can = dragged === null || [...dragged].some((id) => !guests.has(id));
        const gem = gems.find((one) => !dragged?.has(one.id) && inBox(at, grow(gemOutline(one), 4)));
        return (can && gem?.id) || null;
    }

    /** What a sequence's line is over at a point: a sequence, or a part (all of a node's segments, in the box around them). */
    function joinAt(at: Point): string | null {
        const block = [...sequences].reverse().find((one) => inBox(at, sequenceBox(one, network.units)));
        const under = (among: readonly Part[]) => among.find((one) => inBox(at, grow(outlineOf(one), 5)));
        return (
            block?.id ??
            gems.find((one) => inBox(at, gemOutline(one)))?.id ??
            under(network.edges)?.id ??
            under(network.nodes)?.id ??
            clumpsOf(parts).find((one) => inBox(at, one.box))?.whole ??
            null
        );
    }
    /** And what it would connect to there: null, nothing. */
    const joinTo = (at: Point, from: JoinFrom): string | null => {
        const to = joinAt(at);
        return to !== null && sequencing.canJoin(from, to) ? to : null;
    };

    /** What a wire let go at `at` connects to: from a node, the edge it's on, or else another node's point within
     * reach, or the nearest point of the node it's on; from an edge, a node's point or node in the same way. */
    function hookNear(at: Point, from: Hook, start: Point): Hook | null {
        const gem = gems.find((one) => one.id !== from.part && inBox(at, grow(gemOutline(one), 6)));
        if (gem) {
            return { part: gem.id, port: nearestGemPort(gem, start) };
        }
        if (gems.some((one) => one.id === from.part)) {
            const block = [...sequences].reverse().find((one) => inBox(at, sequenceBox(one, network.units)));
            const pieces = clumpsOf(network.edges).find((one) => inBox(at, one.box));
            if (block || pieces) {
                return { part: block?.id ?? pieces!.whole, end: null };
            }
        }
        if ("port" in from) {
            const edge = network.edges.find((one) => !one.segment && inBox(at, grow(outlineOf(shown(one)), 6)));
            if (edge) {
                return { part: edge.id, end: null };
            }
        }
        const nodes = network.nodes.map(shown).filter((node) => wholeOf(node.id).whole !== wholeOf(from.part).whole);
        let best: Hook | null = null;
        let least = CATCH;
        for (const node of nodes) {
            for (const port of PORTS) {
                const point = portPoint(node, port);
                const far = Math.hypot(point.x - at.x, point.y - at.y);
                if (far <= Math.min(least, node.segment ? CATCH_SEGMENT : CATCH)) {
                    least = far;
                    best = { part: node.id, port };
                }
            }
        }
        if (best) {
            return best;
        }
        const on = nodes.find((node) => inBox(at, grow(outlineOf(node), node.segment ? 1 : 6)));
        if (on) {
            return { part: on.id, port: nearestPort(on, at) };
        }
        const around = clumpsOf(nodes).find((one) => inBox(at, one.box));
        const first = around && nodes.find((node) => node.segment?.of === around.whole);
        return first ? { part: around.whole, port: portOn(first, sideToward(around.box, start)), all: true } : null;
    }

    /** Where a wire let go at `at`, on nothing, puts a new node: null, too near its own node, or from an edge. */
    function newNodeAt(at: Point, from: Hook): Point | null {
        const nodes = network.nodes.filter((one) => wholeOf(one.id).whole === wholeOf(from.part).whole);
        const clear = nodes.every((one) => Math.hypot(one.x - at.x, one.y - at.y) >= NEW_NODE);
        const gem = gems.some((one) => one.id === from.part);
        return "port" in from && clear && !gem ? snapPoint(at) : null;
    }

    function onPointerDown(event: PointerEvent<SVGSVGElement>) {
        if (event.button === 2) {
            return;
        }
        const at = pointAt(event);
        svg.current?.setPointerCapture?.(event.pointerId);
        if (event.button === 1 || space) {
            drag.current = { kind: "pan", client: { x: event.clientX, y: event.clientY }, view };
            return;
        }
        const target = event.target instanceof Element ? event.target : null;
        const hook = target?.closest("[data-port], [data-end]");
        if (hook && !readOnly) {
            const [part, which] = (hook.getAttribute("data-port") ?? hook.getAttribute("data-end") ?? "").split(":");
            const node = network.nodes.find((one) => one.id === part);
            const edge = network.edges.find((one) => one.id === part);
            const gem = gems.find((one) => one.id === part);
            if (gem) {
                drag.current = { kind: "wire", from: { part: gem.id, port: which as Port }, start: at };
                setWiring({ from: gemPoint(gem, which as Port), at, to: null, fresh: null });
                return;
            }
            const area = SIDES.find((one) => one === hook.getAttribute("data-side"));
            const around = area && clumpsOf(network.nodes).find((one) => one.whole === part);
            if (area && around) {
                const first = network.nodes.find((one) => one.segment?.of === part)!;
                const from = { part: around.whole, port: portOn(first, area), all: true };
                drag.current = { kind: "wire", from, start: at };
                setWiring({ from: sidePoint(around.box, area), at, to: null, fresh: null });
                return;
            }
            if (node && hook.hasAttribute("data-port")) {
                drag.current = { kind: "wire", from: { part: node.id, port: which as Port }, start: at };
                setWiring({ from: portPoint(node, which as Port), at, to: null, fresh: null });
                return;
            }
            if (edge) {
                drag.current = { kind: "wire", from: { part: edge.id, end: which as End }, start: at };
                setWiring({ from: { x: edge.x, y: edge.y }, at, to: null, fresh: null }); // from its middle
                return;
            }
        }
        const hit = target?.closest("[data-item]")?.getAttribute("data-item");
        const additive = event.shiftKey || event.ctrlKey || event.metaKey;
        const [sequence, end] = (target?.closest("[data-join]")?.getAttribute("data-join") ?? "").split(":");
        if (!readOnly && sequence && (end === "source" || end === "target")) {
            // From a sequence's point: a line, not a move.
            drag.current = { kind: "join", from: { sequence, end }, start: at };
            setJoining({ from: at, at, to: null });
            onSelect([sequence]);
            return;
        }
        if (hit && lineOf(hit)) {
            onSelect([hit]); // a wire: selected on its own, not moved
            return;
        }
        if (!hit) {
            drag.current = { kind: "marquee", start: at, before: additive ? [...selection] : [] };
            if (!additive) {
                onSelect([]);
            }
            return;
        }
        let chosen = new Set(selection);
        const whole = wholeOf(hit).whole;
        if (!additive && chosen.size > 1 && chosen.has(whole)) {
            // A segment of one of several selected: they're dragged together.
        } else if (additive) {
            if (chosen.has(hit)) {
                chosen.delete(hit);
            } else {
                chosen.add(hit);
            }
            onSelect([...chosen]);
        } else if (!chosen.has(hit)) {
            chosen = new Set([hit]);
            onSelect([hit]);
        }
        if (!readOnly && (chosen.has(hit) || chosen.has(whole))) {
            drag.current = { kind: "move", start: at, ids: wholesOf(chosen), moved: false };
        }
    }

    function onPointerMove(event: PointerEvent<SVGSVGElement>) {
        const now = drag.current;
        if (!now) {
            return;
        }
        if (now.kind === "pan") {
            onView({
                ...now.view,
                x: now.view.x - (event.clientX - now.client.x) / now.view.zoom,
                y: now.view.y - (event.clientY - now.client.y) / now.view.zoom,
            });
            return;
        }
        const at = pointAt(event);
        if (now.kind === "move") {
            const dx = snapToGrid(at.x - now.start.x);
            const dy = snapToGrid(at.y - now.start.y);
            now.moved = now.moved || dx !== 0 || dy !== 0;
            setOffset({ x: dx, y: dy });
            setInto(now.moved && onInto ? gemAt(at, now.ids) : null);
        } else if (now.kind === "join") {
            setJoining({ from: now.start, at, to: joinTo(at, now.from) });
        } else if (now.kind === "wire") {
            const to = hookNear(at, now.from, now.start);
            setWiring((wire) => wire && { ...wire, at, to, fresh: to ? null : newNodeAt(at, now.from) });
        } else {
            const box = {
                x0: Math.min(now.start.x, at.x),
                y0: Math.min(now.start.y, at.y),
                x1: Math.max(now.start.x, at.x),
                y1: Math.max(now.start.y, at.y),
            };
            setMarquee(box);
            const inside = [...network.notes, ...parts, ...sequences, ...gems]
                .filter((one) => one.x >= box.x0 && one.x <= box.x1 && one.y >= box.y0 && one.y <= box.y1)
                .map((one) => wholeOf(one.id).whole);
            onSelect([...new Set([...now.before, ...inside])]);
        }
    }

    function onPointerUp(event: PointerEvent<SVGSVGElement>) {
        const now = drag.current;
        drag.current = null;
        const gem =
            now?.kind === "move" && now.moved && event.type === "pointerup" ? gemAt(pointAt(event), now.ids) : null;
        if (now?.kind === "move" && gem !== null && onInto) {
            onInto(now.ids, gem);
        } else if (now?.kind === "move" && now.moved && offset && (offset.x !== 0 || offset.y !== 0)) {
            onMove(now.ids, offset.x, offset.y);
        } else if (now?.kind === "join") {
            const at = pointAt(event);
            const to = Math.hypot(at.x - now.start.x, at.y - now.start.y) < 3 ? null : joinTo(at, now.from);
            if (to !== null) {
                sequencing.onJoin(now.from, to);
            }
        } else if (now?.kind === "wire") {
            const at = pointAt(event);
            if (Math.hypot(at.x - now.start.x, at.y - now.start.y) < 3) {
                onSelect([now.from.part]); // a click on a point: its part
            } else {
                const to = hookNear(at, now.from, now.start);
                const fresh = to ? null : newNodeAt(at, now.from);
                if (to) {
                    onWire(now.from, to);
                } else if (fresh) {
                    onWireNew(now.from, fresh);
                }
            }
        }
        setOffset(null);
        setInto(null);
        setWiring(null);
        setJoining(null);
        setMarquee(null);
    }

    function onContextMenu(event: MouseEvent<SVGSVGElement>) {
        event.preventDefault();
        const target = event.target instanceof Element ? event.target : null;
        const hit = target?.closest("[data-item]")?.getAttribute("data-item");
        let chosen = [...selection];
        if (hit && lineOf(hit)) {
            chosen = [hit];
            onSelect(chosen);
        } else if (hit && !selection.has(hit) && !(selection.size > 1 && selection.has(wholeOf(hit).whole))) {
            chosen = [hit];
            onSelect(chosen);
        } else if (!hit) {
            chosen = [];
            onSelect([]);
        }
        onMenu({
            at: { left: event.clientX, top: event.clientY },
            point: snapPoint(pointAt(event)),
            items: chosen.length,
            wire: hit !== null && hit !== undefined && lineOf(hit),
            gem: chosen.length === 1 ? gems.find((one) => one.id === chosen[0])?.id : undefined,
        });
    }

    const dropped = (event: DragEvent) =>
        [BLOCK_DRAG, NOTE_DRAG, SEQUENCE_DRAG, SUPER_DRAG].some((one) => event.dataTransfer.types.includes(one));

    // The wires, straight from an edge's point to a node's, from where the parts are drawn.
    const placed = parts.map(shown);
    const laid = { ...network, nodes: network.nodes.map(shown), edges: network.edges.map(shown) };
    const wires = useMemo(() => {
        const byId = new Map(placed.map((one) => [one.id, one] as const));
        const drawn: Wire[] = [];
        for (const edge of placed) {
            if (!isEdge(edge)) {
                continue;
            }
            for (const end of ["source", "target"] as End[]) {
                const attach = edge[end];
                const node = attach ? byId.get(attach.node) : undefined;
                if (!attach || !node) {
                    continue;
                }
                const at = { x: edge.x, y: edge.y }; // its middle: the circle's drawn over it
                const there = portPoint(node as NetworkNode, attach.port);
                const points = end === "target" ? [at, there] : [there, at];
                drawn.push({
                    id: wireKey(edge.id, end),
                    // Between two segments, it's the edge's; of the edges to a node's segments, all theirs together.
                    key: edge.segment?.kind === "edge" ? edge.id : wireKey(wholeOf(edge.id).whole, end),
                    points,
                    outlet: end === "target",
                });
            }
        }
        return drawn;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- placed is the network, moved by offset
    }, [network, offset, moving]);

    // A node's 8 points, and an edge's free ends (its inlet's on its left, its outlet's on its right), to draw wires
    // from: shown on hover, on what's selected, and while a wire's drawn.
    const ports = (part: Part) => {
        if (readOnly) {
            return null;
        }
        if (isEdge(part)) {
            // Joined to the supernode by one of its ends, it's that one that's connected in here.
            const wanted = guests.get(part.id) ?? null;
            const free = (["source", "target"] as End[]).filter(
                (end) => part[end] === null && (wanted === null || wanted === end),
            );
            return free.map((end) => {
                const at = endHandle(end);
                return (
                    <g key={end} data-end={`${part.id}:${end}`} className="ff-port-hit">
                        <title>{`${part.name}, its ${end === "source" ? "inlet" : "outlet"}: drag to a node`}</title>
                        <circle className="ff-port-catch" cx={at.x} cy={at.y} r={7} />
                        <circle className="ff-port" cx={at.x} cy={at.y} r={3} />
                    </g>
                );
            });
        }
        return PORTS.map((port) => {
            const at = portLocal(port);
            const target = wiring?.to?.part === part.id && "port" in wiring.to && wiring.to.port === port;
            return (
                <g key={port} data-port={`${part.id}:${port}`} className="ff-port-hit">
                    <title>{`${part.name}, ${PORT_LABELS[port]}: drag to a node or an edge, or to nothing for a new node`}</title>
                    <circle className="ff-port-catch" cx={at.x} cy={at.y} r={7} />
                    <circle className={`ff-port${target ? " ff-port-target" : ""}`} cx={at.x} cy={at.y} r={3} />
                </g>
            );
        });
    };

    const clumps = clumpsOf(placed);
    const grid = GRID * view.zoom;
    return (
        <svg
            ref={svg}
            className={`ff-canvas${space || drag.current?.kind === "pan" ? " ff-panning" : ""}${wiring ? " ff-wiring" : ""}${into !== null && moving ? " ff-into" : ""}`}
            role="application"
            aria-label="Network"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onContextMenu={onContextMenu}
            onDoubleClick={(event) => {
                // Not what the click was on: the pointer's captured by the drawing, so that's all it's on.
                const at = pointAt(event);
                const gem = gems.find((one) => inBox(at, gemOutline(one)));
                if (gem) {
                    onOpen?.(gem.id);
                }
            }}
            onDragOver={(event) => {
                if (dropped(event) && !readOnly) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "copy";
                    setInto(gemAt(pointAt(event)));
                }
            }}
            onDragLeave={() => setInto(null)}
            onDrop={(event) => {
                if (!dropped(event) || readOnly) {
                    return;
                }
                event.preventDefault();
                setInto(null);
                const at = snapPoint(pointAt(event));
                const gem = gemAt(pointAt(event));
                const block = readBlock(event.dataTransfer.getData(BLOCK_DRAG));
                const note = event.dataTransfer.getData(NOTE_DRAG) as NoteKind;
                const sequence = event.dataTransfer.getData(SEQUENCE_DRAG) as SequenceKind | "";
                if (event.dataTransfer.types.includes(SUPER_DRAG)) {
                    onDropSuper?.(at, gem ?? joinAt(pointAt(event)));
                } else if (sequence) {
                    onDropSequence?.(sequence, at, joinAt(pointAt(event)));
                } else if (block) {
                    onDropBlock(block, at, gem);
                } else if (note) {
                    onDropNote(note, at, gem);
                }
            }}
        >
            <defs>
                <pattern
                    id="ff-grid"
                    width={grid * 2}
                    height={grid * 2}
                    patternUnits="userSpaceOnUse"
                    x={(-view.x * view.zoom) % (grid * 2)}
                    y={(-view.y * view.zoom) % (grid * 2)}
                >
                    <circle cx={1} cy={1} r={1} className="ff-grid-dot" />
                </pattern>
                <marker
                    id="ff-arrow"
                    viewBox="0 0 10 10"
                    refX="10"
                    refY="5"
                    markerWidth="4.5"
                    markerHeight="4.5"
                    orient="auto"
                >
                    <path d="M0 1.5L10 5L0 8.5z" className="ff-arrow" />
                </marker>
                <marker
                    id="ff-sequence-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto"
                >
                    <path d="M0 1L10 5L0 9z" className="ff-sequence-arrow" />
                </marker>
                <marker
                    id="ff-note-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="4"
                    markerHeight="4"
                    orient="auto-start-reverse"
                >
                    <path d="M0 1.5L10 5L0 8.5z" className="ff-arrow" />
                </marker>
            </defs>
            <rect width="100%" height="100%" fill="url(#ff-grid)" />
            <g transform={`scale(${view.zoom}) translate(${-view.x} ${-view.y})`}>
                {network.notes.map((raw) => {
                    const note = shown(raw);
                    const box = noteBox(note);
                    const chosen = selection.has(note.id);
                    return (
                        <g key={note.id} data-item={note.id} className={`ff-note${chosen ? " ff-selected" : ""}`}>
                            <rect
                                className={chosen ? "ff-note-box" : "ff-note-hit"}
                                x={box.x0}
                                y={box.y0}
                                width={box.x1 - box.x0}
                                height={box.y1 - box.y0}
                            />
                            <g transform={partTransform(note)}>
                                <NoteShape note={note} />
                            </g>
                        </g>
                    );
                })}
                {clumps.map(({ whole, edges, box }) => (
                    <g
                        key={whole}
                        data-item={whole}
                        className={`ff-clump${edges ? " ff-clump-edges" : ""}${selection.has(whole) ? " ff-selected" : ""}${
                            wiring?.to?.part === whole || joining?.to === whole ? " ff-clump-target" : ""
                        }`}
                        role="img"
                        aria-label={`${names.get(whole) ?? ""}, its segments`}
                    >
                        <title>{[names.get(whole), problems.get(whole)].filter(Boolean).join(": ")}</title>
                        <rect
                            className="ff-clump-box"
                            x={box.x0}
                            y={box.y0}
                            width={box.x1 - box.x0}
                            height={box.y1 - box.y0}
                            rx={6}
                        />
                    </g>
                ))}
                {wires.map((one) => {
                    const points = one.points.map((point) => `${point.x},${point.y}`).join(" ");
                    return (
                        <g
                            key={one.id}
                            data-item={one.key}
                            className={`ff-wire${selection.has(one.key) ? " ff-selected" : ""}`}
                        >
                            <polyline className="ff-wire-hit" points={points} />
                            <polyline
                                className="ff-line"
                                points={points}
                                markerEnd={one.outlet ? "url(#ff-arrow)" : undefined}
                            />
                        </g>
                    );
                })}
                {gems.length > 0 && (
                    <JoinLayer
                        whole={whole}
                        level={level}
                        drawn={{
                            ...network,
                            nodes: network.nodes.map(shown),
                            edges: network.edges.map(shown),
                            sequences,
                            supers: gems,
                        }}
                        selection={selection}
                    />
                )}
                <SequenceLines network={laid} sequences={sequences} idle={sequencing.idle} selection={selection} />
                {wiring && (
                    <line
                        className="ff-line ff-line-live"
                        x1={wiring.from.x}
                        y1={wiring.from.y}
                        x2={wiring.at.x}
                        y2={wiring.at.y}
                    />
                )}
                {wiring?.fresh && (
                    // What letting go here makes: a node, and an edge halfway to it.
                    <g className="ff-fresh" aria-hidden="true">
                        <rect x={wiring.fresh.x - HALF} y={wiring.fresh.y - HALF} width={BOX} height={BOX} />
                        <circle
                            cx={(wiring.from.x + wiring.fresh.x) / 2}
                            cy={(wiring.from.y + wiring.fresh.y) / 2}
                            r={RADIUS}
                        />
                    </g>
                )}
                {gems.map((one) => {
                    const said = [problems.get(one.id), unset.get(one.id)].filter(Boolean).join("; ");
                    const target = wiring?.to?.part === one.id || joining?.to === one.id || into === one.id;
                    return (
                        <g
                            key={one.id}
                            data-item={one.id}
                            className={`ff-part ff-super${selection.has(one.id) ? " ff-selected" : ""}${target ? " ff-super-target" : ""}`}
                            role="img"
                            aria-label={`${one.name}, supernode`}
                        >
                            <title>{said ? `${one.name}: ${said}` : `${one.name}: double-click to open it`}</title>
                            <g transform={`translate(${one.x} ${one.y})`}>
                                <Gem />
                                {!readOnly &&
                                    PORTS.map((port) => {
                                        const at = gemPoint({ x: 0, y: 0 }, port);
                                        return (
                                            <g key={port} data-port={`${one.id}:${port}`} className="ff-port-hit">
                                                <title>{`${one.name}: drag to what connects to it`}</title>
                                                <circle className="ff-port-catch" cx={at.x} cy={at.y} r={6} />
                                                <circle className="ff-port" cx={at.x} cy={at.y} r={3} />
                                            </g>
                                        );
                                    })}
                            </g>
                            <text className="ff-label" x={one.x} y={gemOutline(one).y1 + 14}>
                                {one.name}
                            </text>
                            {problems.has(one.id) && (
                                <circle className="ff-problem" cx={one.x + GEM * 0.8} cy={one.y - 17} r={3.5} />
                            )}
                            {unset.has(one.id) && (
                                <circle
                                    className="ff-unset"
                                    cx={one.x + GEM * 0.8 - (problems.has(one.id) ? 9 : 0)}
                                    cy={one.y - 17}
                                    r={3.5}
                                />
                            )}
                        </g>
                    );
                })}
                {placed.map((part) => {
                    const place = isEdge(part) ? "edge" : part.role;
                    const half = isEdge(part) ? RADIUS : HALF;
                    const problem = problems.get(part.id);
                    const unread = unset.get(part.id);
                    const said = [problem, unread].filter(Boolean).join("; ");
                    const kind = kinds.get(part.type);
                    const { segment } = part;
                    const chosen = selection.has(part.id);
                    // The edges between segments have their values over them: under, they'd run into the segments'.
                    const over = segment?.kind === "edge";
                    const symbol = links?.get(part.id)?.symbol; // its Piper part's, in place of its own
                    return (
                        <g
                            key={part.id}
                            data-item={part.id}
                            className={`ff-part${chosen ? " ff-selected" : ""}${
                                guests.has(wholeOf(part.id).whole) ? " ff-guest" : ""
                            }${
                                (wiring?.to?.part === part.id && "end" in wiring.to) || joining?.to === part.id
                                    ? " ff-wire-target"
                                    : ""
                            }`}
                            role="img"
                            aria-label={`${part.name}, ${kind?.label ?? "no type yet"}`}
                        >
                            <title>{said ? `${part.name}: ${said}` : part.name}</title>
                            <g transform={partTransform(part)}>
                                <PartShape domain={part.domain} place={place} />
                                {isEdge(part) && !symbol && <PartGlyph type={part.type} size={glyphSize(place)} />}
                                {ports(part)}
                            </g>
                            {segment && !isEdge(part) && (
                                <text className="ff-segment-number" x={part.x} y={part.y + 4}>
                                    {segment.index}
                                </text>
                            )}
                            {(!segment || chosen) && (
                                <text className="ff-label" x={part.x} y={over ? part.y - half - 6 : part.y + half + 14}>
                                    {part.name}
                                </text>
                            )}
                            {results?.get(part.id)?.map((line, index, lines) => (
                                <text
                                    key={index}
                                    className="ff-label ff-result"
                                    x={part.x}
                                    y={
                                        over
                                            ? part.y - half - (chosen ? 19 : 6) - (lines.length - 1 - index) * 12
                                            : part.y + half + (segment && !chosen ? 14 : 27) + index * 12
                                    }
                                >
                                    {line}
                                </text>
                            ))}
                            {gauges?.has(part.id) && (
                                <g
                                    className={`ff-gauge ff-gauge-${gauges.get(part.id)}`}
                                    transform={`translate(${part.x - half * 0.8} ${part.y - half * 0.8})`}
                                    aria-hidden="true"
                                >
                                    <title>
                                        {gauges.get(part.id) === "anchored"
                                            ? "Anchored to a test's channel"
                                            : "Measured by a test's channel"}
                                    </title>
                                    <path d="M-4 1.5a4 4 0 1 1 8 0z" />
                                    <line x1={0} y1={1.5} x2={2.2} y2={-1.6} />
                                </g>
                            )}
                            {links?.has(part.id) && (
                                <PiperMark
                                    x={part.x}
                                    y={part.y}
                                    size={isEdge(part) ? 22 : part.role === "boundary" ? 28 : 36}
                                    right={part.x + half}
                                    top={part.y - half}
                                    mark={links.get(part.id)!}
                                />
                            )}
                            {problem && (
                                <circle
                                    className="ff-problem"
                                    cx={part.x + half * 0.8}
                                    cy={part.y - half * 0.8}
                                    r={3.5}
                                />
                            )}
                            {unread && (
                                <circle
                                    className="ff-unset"
                                    cx={part.x + half * 0.8 - (problem ? 9 : 0)}
                                    cy={part.y - half * 0.8}
                                    r={3.5}
                                />
                            )}
                        </g>
                    );
                })}
                {clumps.map(({ whole, edges, box }) => {
                    const middle = (box.x0 + box.x1) / 2;
                    const mark = links?.get(whole);
                    const dots = [
                        ...(problems.has(whole) ? ["ff-problem"] : []),
                        ...(unset.has(whole) ? ["ff-unset"] : []),
                    ];
                    return (
                        <g key={whole} className={`ff-clump-name${selection.has(whole) ? " ff-selected" : ""}`}>
                            <text
                                className="ff-label"
                                x={edges ? box.x1 + 6 : box.x0 + 2}
                                y={edges ? (box.y0 + box.y1) / 2 + 4 : box.y0 - 6}
                            >
                                {names.get(whole)}
                            </text>
                            {!edges &&
                                !readOnly &&
                                (selection.has(whole) || wiring?.to?.part === whole) &&
                                SIDES.map((side) => {
                                    const at = sidePoint(box, side);
                                    return (
                                        <g
                                            key={side}
                                            data-port={`${whole}:${side}`}
                                            data-side={side}
                                            className="ff-area-port"
                                        >
                                            <title>{`${names.get(whole) ?? ""}, all its segments: drag to a node or an edge, or to nothing for a new node`}</title>
                                            <circle className="ff-port-catch" cx={at.x} cy={at.y} r={6} />
                                            <circle className="ff-port" cx={at.x} cy={at.y} r={3} />
                                        </g>
                                    );
                                })}
                            {mark && (
                                <PiperMark
                                    x={middle}
                                    y={box.y0 - 13}
                                    size={20}
                                    right={box.x1}
                                    top={box.y0}
                                    mark={mark}
                                />
                            )}
                            {dots.map((dot, index) => (
                                <circle key={dot} className={dot} cx={box.x1 - 3 - index * 9} cy={box.y0 + 1} r={3.5} />
                            ))}
                        </g>
                    );
                })}
                <SequenceLayer
                    network={laid}
                    sequences={sequences}
                    problems={problems}
                    idle={sequencing.idle}
                    selection={selection}
                    readOnly={readOnly}
                    guests={guests}
                />
                {joining && (
                    <line
                        className="ff-sequence-line ff-sequence-live"
                        x1={joining.from.x}
                        y1={joining.from.y}
                        x2={joining.at.x}
                        y2={joining.at.y}
                        markerEnd="url(#ff-sequence-arrow)"
                    />
                )}
                {marquee && (
                    <rect
                        className="ff-marquee"
                        x={marquee.x0}
                        y={marquee.y0}
                        width={marquee.x1 - marquee.x0}
                        height={marquee.y1 - marquee.y0}
                    />
                )}
            </g>
        </svg>
    );
}

/** How a part taken from Piper is marked: its dot (PiperLinks.tsx linkLook), and its Piper part's symbol. */
export interface LinkMark {
    look: "linked" | "edited" | "changed" | "broken";
    said: string;
    symbol: PiperSymbolOf | null;
}

/** A part taken from Piper: its Piper symbol, in its middle (over the box around one in segments, which has their numbers), and
 * a dot just off its top right corner. */
function PiperMark({
    x,
    y,
    size,
    right,
    top,
    mark,
}: {
    x: number; // the symbol's middle
    y: number;
    size: number; // the circle it fits in, across
    right: number;
    top: number;
    mark: LinkMark;
}) {
    return (
        <g className="ff-linked">
            {mark.symbol && (
                <g className="ff-piper-symbol" transform={`translate(${x} ${y})`} aria-hidden="true">
                    {piperLink.symbol(mark.symbol, size)}
                </g>
            )}
            <circle className={`ff-link-dot ff-link-${mark.look}`} cx={right + 4} cy={top - 4} r={3}>
                <title>{mark.said}</title>
            </circle>
        </g>
    );
}

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? "⌘" : "Ctrl+";
const DELETE = MAC ? "⌫" : "Del";

/** Whether an item's key is a line's: a wire's, or one to a supernode. */
const lineOf = (key: string): boolean => wireOf(key) !== null || joinOf(key) !== null;

export type MenuCommand =
    | "gather"
    | "open"
    | "cut"
    | "copy"
    | "paste"
    | "duplicate"
    | "rotate"
    | "flip"
    | "front"
    | "back"
    | "delete"
    | "zoomTo"
    | "fit"
    | "selectAll";

/** The menu a right-click opens, as Piper's is: for what's selected, or for the network on nothing. What can't be done
 * there is grayed out, and a network only looked at has only what doesn't change it. */
export function CanvasContextMenu({
    menu,
    readOnly,
    canPaste,
    canGather,
    close,
    run,
}: {
    menu: CanvasMenu;
    readOnly: boolean;
    canPaste: boolean;
    canGather: boolean; // what's selected can go in a new supernode
    close: () => void;
    run: (command: MenuCommand) => void;
}) {
    const element = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (element.current) {
            placeMenuAt(element.current, menu.at.left, menu.at.top);
        }
    }, [menu]);
    useEffect(() => {
        const away = (event: Event) => {
            if (event.target instanceof Element && event.target.closest("[data-menu-help]")) {
                return;
            }
            if (!(event.target instanceof Node && element.current?.contains(event.target))) {
                close();
            }
        };
        const key = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                close();
            }
        };
        document.addEventListener("mousedown", away, true);
        document.addEventListener("wheel", away, true);
        document.addEventListener("keydown", key, true);
        window.addEventListener("blur", close);
        window.addEventListener("resize", close);
        return () => {
            document.removeEventListener("mousedown", away, true);
            document.removeEventListener("wheel", away, true);
            document.removeEventListener("keydown", key, true);
            window.removeEventListener("blur", close);
            window.removeEventListener("resize", close);
        };
    }, [close]);
    const some = menu.items > 0;
    const what = menu.wire
        ? "a connection"
        : menu.items === 0
          ? "the network"
          : menu.items === 1
            ? "1 item"
            : `${menu.items} items`;
    const item = (name: string, command: MenuCommand, can: boolean, hint?: string, danger = false) => (
        <button
            type="button"
            className={`menu-item${danger ? " ff-menu-danger" : ""}`}
            role="menuitem"
            disabled={!can}
            onClick={() => {
                close();
                run(command);
            }}
        >
            <span>{name}</span>
            {hint && (
                <kbd className="ff-menu-hint" aria-hidden="true">
                    {hint}
                </kbd>
            )}
        </button>
    );
    const contextHelp = (
        <MenuHelp
            label="Canvas menu"
            title="Canvas actions & shortcuts"
            bullets={[
                `Cut (${MOD}X), Copy (${MOD}C), Paste (${MOD}V), Duplicate (${MOD}D), Delete (${DELETE}).`,
                "Transform: Rotate (R), Flip (F), Bring to front (]), Send to back ([).",
                `View: Fit all (0), Select all (${MOD}A), Find (Ctrl+F), Undo (Ctrl+Z).`,
                "Create supernode groups selected parts into a gem without changing physics.",
            ]}
            moreTo="/fullflow/help"
        />
    );
    const withHelp = (first: ReturnType<typeof item>) => (
        <div className="menu-top-row">
            {first}
            {contextHelp}
        </div>
    );
    return (
        <div
            className="menu ff-menu"
            role="menu"
            aria-label={`Right-click menu: ${what}`}
            ref={element}
            onContextMenu={(event) => event.preventDefault()}
        >
            {menu.wire ? (
                withHelp(item("Delete", "delete", !readOnly, DELETE, true))
            ) : readOnly ? (
                <>
                    {menu.gem ? (
                        <>
                            {withHelp(item("Open", "open", true, "Enter"))}
                            {item("Copy", "copy", some, `${MOD}C`)}
                        </>
                    ) : (
                        withHelp(item("Copy", "copy", some, `${MOD}C`))
                    )}
                    <hr />
                    {item("Zoom to", "zoomTo", some)}
                    {item("Fit all", "fit", true, "0")}
                    {item("Select all", "selectAll", true, `${MOD}A`)}
                </>
            ) : (
                <>
                    {menu.gem ? (
                        <>
                            {withHelp(item("Open", "open", true, "Enter"))}
                            <hr />
                            {item("Cut", "cut", some, `${MOD}X`)}
                        </>
                    ) : (
                        withHelp(item("Cut", "cut", some, `${MOD}X`))
                    )}
                    {item("Copy", "copy", some, `${MOD}C`)}
                    {item("Paste", "paste", canPaste, `${MOD}V`)}
                    {item("Duplicate", "duplicate", some, `${MOD}D`)}
                    <hr />
                    {item("Rotate", "rotate", some, "R")}
                    {item("Flip", "flip", some, "F")}
                    {item("Bring to front", "front", some, "]")}
                    {item("Send to back", "back", some, "[")}
                    <hr />
                    {item("Create supernode", "gather", some && canGather)}
                    <hr />
                    {item("Zoom to", "zoomTo", some)}
                    {item("Fit all", "fit", true, "0")}
                    {item("Select all", "selectAll", true, `${MOD}A`)}
                    <hr />
                    {item("Delete", "delete", some, DELETE, true)}
                </>
            )}
        </div>
    );
}
