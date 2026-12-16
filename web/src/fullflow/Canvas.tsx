import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type DragEvent,
    type MouseEvent,
    type PointerEvent,
} from "react";
import { placeMenuAt } from "../components";
import { GRID, snapPoint, snapToGrid, type Box, type Point } from "../diagram/geometry";
import type { Size, View } from "../diagram/view";
import type { PartKind } from "../systemModels";
import { PartGlyph } from "./icons";
import { isEdge, type End, type Network, type NetworkEdge, type NetworkNode } from "./network";

// The network drawn: its nodes as circles and its edges (components) as boxes, each with its kind's glyph and its name
// under it, and the lines from each edge's inlet and outlet to the nodes it goes from and to. A part that keeps the
// network from running (an edge not connected at both ends) has a red dot at its top right.
//
// The pointer: a click selects (Shift, Ctrl, or ⌘ adds to what's selected), dragging what's selected moves it on the
// grid, dragging on nothing selects what's in the box, and dragging an edge's inlet or outlet connects it to the node
// it's let go on (or, let go on nothing, disconnects it). Space or the middle button drags the view; the wheel scrolls
// it, and zooms with Ctrl or ⌘. A part of the library dropped on the canvas is put there. A right-click opens a menu.

export const NODE_RADIUS = 22;
export const BOX_WIDTH = 60;
export const BOX_HEIGHT = 34;
const PORT_RADIUS = 5;
const CATCH = 10; // how near a node a wire's let go to connect to it, beyond its circle

export const LIBRARY_DRAG = "application/x-fullflow-part"; // a part kind's type, dragged from the library

/** Where an edge's inlet (source) or outlet (target) is: on the left and right of its box. */
export const portOf = (edge: NetworkEdge, end: End): Point => ({
    x: edge.x + (end === "source" ? -BOX_WIDTH / 2 : BOX_WIDTH / 2),
    y: edge.y,
});

/** A part's box, on the drawing, label and all. */
export function boxOf(part: NetworkNode | NetworkEdge): Box {
    const [w, h] = isEdge(part) ? [BOX_WIDTH / 2, BOX_HEIGHT / 2] : [NODE_RADIUS, NODE_RADIUS];
    return { x0: part.x - w - 6, y0: part.y - h - 6, x1: part.x + w + 6, y1: part.y + h + 22 };
}

/** The point `by` from a toward b (a itself, if they're the same point). */
function toward(a: Point, b: Point, by: number): Point {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return length < 1e-9 ? a : { x: a.x + ((b.x - a.x) / length) * by, y: a.y + ((b.y - a.y) / length) * by };
}

type Drag =
    | { kind: "move"; start: Point; ids: Set<string>; moved: boolean }
    | { kind: "wire"; edge: string; end: End }
    | { kind: "marquee"; start: Point; before: string[] }
    | { kind: "pan"; client: Point; view: View };

export interface CanvasMenu {
    at: { left: number; top: number }; // in the window
    point: Point; // on the drawing
    items: number; // what's selected, which it's for: 0 for the drawing
}

export function Canvas({
    network,
    kinds,
    problems,
    selection,
    view,
    readOnly,
    onSelect,
    onMove,
    onConnect,
    onView,
    onSize,
    onDropKind,
    onMenu,
}: {
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    problems: ReadonlyMap<string, string>;
    selection: ReadonlySet<string>;
    view: View;
    readOnly: boolean;
    onSelect: (ids: string[]) => void;
    onMove: (ids: ReadonlySet<string>, dx: number, dy: number) => void;
    onConnect: (edge: string, end: End, node: string | null) => void;
    onView: (view: View) => void;
    onSize: (size: Size) => void;
    onDropKind: (type: string, at: Point) => void;
    onMenu: (menu: CanvasMenu) => void;
}) {
    const svg = useRef<SVGSVGElement>(null);
    const drag = useRef<Drag | null>(null);
    const [offset, setOffset] = useState<Point | null>(null); // what's being moved, how far, before it's let go
    const [wire, setWire] = useState<{ edge: string; end: End; at: Point } | null>(null);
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
    const nodeAt = (at: Point): NetworkNode | undefined =>
        network.nodes.find((one) => Math.hypot(one.x - at.x, one.y - at.y) <= NODE_RADIUS + CATCH);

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
        const port = target?.closest("[data-port]")?.getAttribute("data-port");
        if (port && !readOnly) {
            const [edge, end] = port.split(":") as [string, End];
            drag.current = { kind: "wire", edge, end };
            setWire({ edge, end, at });
            return;
        }
        const hit = target?.closest("[data-part]")?.getAttribute("data-part");
        const additive = event.shiftKey || event.ctrlKey || event.metaKey;
        if (!hit) {
            drag.current = { kind: "marquee", start: at, before: additive ? [...selection] : [] };
            if (!additive) {
                onSelect([]);
            }
            return;
        }
        let chosen = new Set(selection);
        if (additive) {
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
        if (!readOnly && chosen.has(hit)) {
            drag.current = { kind: "move", start: at, ids: chosen, moved: false };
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
        } else if (now.kind === "wire") {
            setWire({ edge: now.edge, end: now.end, at });
        } else {
            const box = {
                x0: Math.min(now.start.x, at.x),
                y0: Math.min(now.start.y, at.y),
                x1: Math.max(now.start.x, at.x),
                y1: Math.max(now.start.y, at.y),
            };
            setMarquee(box);
            const inside = [...network.nodes, ...network.edges]
                .filter((one) => one.x >= box.x0 && one.x <= box.x1 && one.y >= box.y0 && one.y <= box.y1)
                .map((one) => one.id);
            onSelect([...new Set([...now.before, ...inside])]);
        }
    }

    function onPointerUp(event: PointerEvent<SVGSVGElement>) {
        const now = drag.current;
        drag.current = null;
        if (now?.kind === "move" && now.moved && offset && (offset.x !== 0 || offset.y !== 0)) {
            onMove(now.ids, offset.x, offset.y);
        } else if (now?.kind === "wire") {
            onConnect(now.edge, now.end, nodeAt(pointAt(event))?.id ?? null);
        }
        setOffset(null);
        setWire(null);
        setMarquee(null);
    }

    function onContextMenu(event: MouseEvent<SVGSVGElement>) {
        event.preventDefault();
        const target = event.target instanceof Element ? event.target : null;
        const hit = target?.closest("[data-part]")?.getAttribute("data-part");
        let chosen = [...selection];
        if (hit && !selection.has(hit)) {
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
        });
    }

    const kindOfDrag = (event: DragEvent) => event.dataTransfer.types.includes(LIBRARY_DRAG);

    // Where each part is drawn, moved by the drag under way.
    const shown = (part: NetworkNode | NetworkEdge): Point =>
        offset && drag.current?.kind === "move" && drag.current.ids.has(part.id)
            ? { x: part.x + offset.x, y: part.y + offset.y }
            : { x: part.x, y: part.y };
    const nodesById = new Map(network.nodes.map((one) => [one.id, one] as const));
    const phaseOf = (type: string) => kinds.get(type)?.phase ?? "any";

    const lines = network.edges.flatMap((edge) => {
        const at = shown(edge);
        const placed = { ...edge, ...at };
        return (["source", "target"] as End[]).flatMap((end) => {
            const port = portOf(placed, end);
            const loose = wire?.edge === edge.id && wire.end === end;
            const id = edge[end];
            const node = id === null ? undefined : nodesById.get(id);
            if (loose) {
                return [
                    { key: `${edge.id}:${end}`, from: port, to: wire.at, end, phase: phaseOf(edge.type), live: true },
                ];
            }
            if (!node) {
                return [];
            }
            const center = shown(node);
            return [
                {
                    key: `${edge.id}:${end}`,
                    from: port,
                    to: toward(center, port, NODE_RADIUS),
                    end,
                    phase: phaseOf(edge.type),
                    live: false,
                },
            ];
        });
    });

    const grid = GRID * view.zoom;
    return (
        <svg
            ref={svg}
            className={`ff-canvas${space || drag.current?.kind === "pan" ? " ff-panning" : ""}`}
            role="application"
            aria-label="Network"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onContextMenu={onContextMenu}
            onDragOver={(event) => {
                if (kindOfDrag(event) && !readOnly) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "copy";
                }
            }}
            onDrop={(event) => {
                if (kindOfDrag(event) && !readOnly) {
                    event.preventDefault();
                    onDropKind(event.dataTransfer.getData(LIBRARY_DRAG), snapPoint(pointAt(event)));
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
                    refX="9"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                >
                    <path d="M0 1L9 5L0 9z" className="ff-arrow" />
                </marker>
            </defs>
            <rect width="100%" height="100%" fill="url(#ff-grid)" />
            <g transform={`scale(${view.zoom}) translate(${-view.x} ${-view.y})`}>
                {lines.map((line) => (
                    <line
                        key={line.key}
                        className={`ff-line ff-phase-${line.phase}${line.live ? " ff-line-live" : ""}`}
                        x1={line.from.x}
                        y1={line.from.y}
                        x2={line.to.x}
                        y2={line.to.y}
                        markerEnd={line.end === "target" && !line.live ? "url(#ff-arrow)" : undefined}
                    />
                ))}
                {network.nodes.map((node) => {
                    const at = shown(node);
                    const problem = problems.get(node.id);
                    return (
                        <g
                            key={node.id}
                            data-part={node.id}
                            className={`ff-node ff-phase-${phaseOf(node.type)}${selection.has(node.id) ? " ff-selected" : ""}`}
                            transform={`translate(${at.x} ${at.y})`}
                            role="img"
                            aria-label={`${node.name}, ${kinds.get(node.type)?.label ?? node.type}`}
                        >
                            <title>{problem ? `${node.name}: ${problem}` : node.name}</title>
                            <circle className="ff-shape" r={NODE_RADIUS} />
                            <PartGlyph type={node.type} size={26} />
                            <text className="ff-label" y={NODE_RADIUS + 14}>
                                {node.name}
                            </text>
                            {problem && (
                                <circle className="ff-problem" cx={NODE_RADIUS * 0.72} cy={-NODE_RADIUS * 0.72} r={4} />
                            )}
                        </g>
                    );
                })}
                {network.edges.map((edge) => {
                    const at = shown(edge);
                    const problem = problems.get(edge.id);
                    return (
                        <g
                            key={edge.id}
                            data-part={edge.id}
                            className={`ff-edge ff-phase-${phaseOf(edge.type)}${selection.has(edge.id) ? " ff-selected" : ""}`}
                            transform={`translate(${at.x} ${at.y})`}
                            role="img"
                            aria-label={`${edge.name}, ${kinds.get(edge.type)?.label ?? edge.type}`}
                        >
                            <title>{problem ? `${edge.name}: ${problem}` : edge.name}</title>
                            <rect
                                className="ff-shape"
                                x={-BOX_WIDTH / 2}
                                y={-BOX_HEIGHT / 2}
                                width={BOX_WIDTH}
                                height={BOX_HEIGHT}
                                rx={4}
                            />
                            <PartGlyph type={edge.type} size={24} />
                            <text className="ff-label" y={BOX_HEIGHT / 2 + 14}>
                                {edge.name}
                            </text>
                            {(["source", "target"] as End[]).map((end) => (
                                <circle
                                    key={end}
                                    data-port={`${edge.id}:${end}`}
                                    className={`ff-port${edge[end] === null ? " ff-port-loose" : ""}`}
                                    cx={end === "source" ? -BOX_WIDTH / 2 : BOX_WIDTH / 2}
                                    cy={0}
                                    r={PORT_RADIUS}
                                >
                                    <title>
                                        {end === "source" ? "Inlet" : "Outlet"}: drag to the node fluid goes{" "}
                                        {end === "source" ? "from" : "to"}
                                    </title>
                                </circle>
                            ))}
                            {problem && (
                                <circle className="ff-problem" cx={BOX_WIDTH / 2 - 2} cy={-BOX_HEIGHT / 2 + 2} r={4} />
                            )}
                        </g>
                    );
                })}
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

/** The menu a right-click opens: for what's selected, or for the network on nothing. */
export function CanvasContextMenu({
    menu,
    readOnly,
    canPaste,
    close,
    run,
}: {
    menu: CanvasMenu;
    readOnly: boolean;
    canPaste: boolean;
    close: () => void;
    run: (command: "cut" | "copy" | "paste" | "duplicate" | "delete" | "zoomTo" | "fit" | "selectAll") => void;
}) {
    const element = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (element.current) {
            placeMenuAt(element.current, menu.at.left, menu.at.top);
        }
    }, [menu]);
    useEffect(() => {
        const away = (event: Event) => {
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
        return () => {
            document.removeEventListener("mousedown", away, true);
            document.removeEventListener("wheel", away, true);
            document.removeEventListener("keydown", key, true);
            window.removeEventListener("blur", close);
        };
    }, [close]);
    const some = menu.items > 0;
    const item = (name: string, command: Parameters<typeof run>[0], can: boolean, danger = false) => (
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
            {name}
        </button>
    );
    return (
        <div
            className="menu ff-menu"
            role="menu"
            aria-label={`Right-click menu: ${menu.items === 0 ? "the network" : menu.items === 1 ? "1 part" : `${menu.items} parts`}`}
            ref={element}
            onContextMenu={(event) => event.preventDefault()}
        >
            {!readOnly && item("Cut", "cut", some)}
            {item("Copy", "copy", some)}
            {!readOnly && item("Paste", "paste", canPaste)}
            {!readOnly && item("Duplicate", "duplicate", some)}
            <hr />
            {item("Zoom to", "zoomTo", some)}
            {item("Fit all", "fit", true)}
            {item("Select all", "selectAll", true)}
            {!readOnly && (
                <>
                    <hr />
                    {item("Delete", "delete", some, true)}
                </>
            )}
        </div>
    );
}
