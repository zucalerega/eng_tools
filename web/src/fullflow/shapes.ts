import { toWorld, type Box, type Point } from "../diagram/geometry";
import {
    isEdge,
    PORTS,
    type Attach,
    type End,
    type Network,
    type NetworkEdge,
    type NetworkNode,
    type Note,
    type Part,
    type Port,
} from "./network";

// Where a network's parts are drawn, and where their points are: a node is a box BOX across (a boundary node's has a
// box inside it), with 8 points, at its sides' middles and its corners, turned and flipped with it; an edge is a circle
// two thirds as wide, its wires running to its middle.

export const BOX = 40;
export const HALF = BOX / 2;
export const RADIUS = BOX / 3; // an edge's circle: two thirds of a node's width across

const UNIT: Record<Port, Point> = {
    n: { x: 0, y: -1 },
    ne: { x: 1, y: -1 },
    e: { x: 1, y: 0 },
    se: { x: 1, y: 1 },
    s: { x: 0, y: 1 },
    sw: { x: -1, y: 1 },
    w: { x: -1, y: 0 },
    nw: { x: -1, y: -1 },
};

export const PORT_LABELS: Record<Port, string> = {
    n: "top",
    ne: "top right",
    e: "right",
    se: "bottom right",
    s: "bottom",
    sw: "bottom left",
    w: "left",
    nw: "top left",
};

/** A point of a node, in its own frame (unturned, around its middle). */
export const portLocal = (port: Port): Point => ({ x: UNIT[port].x * HALF, y: UNIT[port].y * HALF });

/** A point of a node, on the drawing. */
export const portPoint = (node: NetworkNode, port: Port): Point => toWorld(node, portLocal(port));

/** A part's own outline, on the drawing: its box, or the box around its circle. */
export function outlineOf(part: Part): Box {
    const half = isEdge(part) ? RADIUS : HALF;
    return { x0: part.x - half, y0: part.y - half, x1: part.x + half, y1: part.y + half };
}

/** A note's outline: its box, turned with it. */
export function noteBox(note: Note): Box {
    const turned = note.rotation === 90 || note.rotation === 270;
    const [w, h] = turned ? [Math.abs(note.h), Math.abs(note.w)] : [Math.abs(note.w), Math.abs(note.h)];
    return { x0: note.x - w / 2 - 4, y0: note.y - h / 2 - 4, x1: note.x + w / 2 + 4, y1: note.y + h / 2 + 4 };
}

/** A part's box on the drawing, its name under it and all: what fitting and zooming to it frame. */
export function boxOf(part: Part): Box {
    const half = isEdge(part) ? RADIUS : HALF;
    return { x0: part.x - half - 6, y0: part.y - half - 6, x1: part.x + half + 6, y1: part.y + half + 22 };
}

/** The point of a node nearest another point. */
export function nearestPort(part: NetworkNode, to: Point): Port {
    let best: Port = "n";
    let least = Infinity;
    for (const port of PORTS) {
        const at = portPoint(part, port);
        const far = Math.hypot(at.x - to.x, at.y - to.y);
        if (far < least - 1e-9) {
            least = far;
            best = port;
        }
    }
    return best;
}

/** How an edge would be connected to a node, picked in the inspector: at the node's point nearest the edge. */
export function nearestAttach(edge: NetworkEdge, node: NetworkNode): Attach {
    return { node: node.id, port: nearestPort(node, edge) };
}

// The sides of the box around a node's segments, as it's drawn, and which way each faces.
export type Side = "top" | "right" | "bottom" | "left";
const FACING: Record<Side, Point> = {
    top: { x: 0, y: -1 },
    right: { x: 1, y: 0 },
    bottom: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
};
export const SIDES = Object.keys(FACING) as Side[];

/** The middle of a box's side. */
export const sidePoint = (box: Box, side: Side): Point => ({
    x: (box.x0 + box.x1 + FACING[side].x * (box.x1 - box.x0)) / 2,
    y: (box.y0 + box.y1 + FACING[side].y * (box.y1 - box.y0)) / 2,
});

/** The side of a box that faces a point. */
export function sideToward(box: Box, to: Point): Side {
    const off = {
        x: (2 * to.x - box.x0 - box.x1) / (box.x1 - box.x0),
        y: (2 * to.y - box.y0 - box.y1) / (box.y1 - box.y0),
    };
    return Math.abs(off.x) > Math.abs(off.y) ? (off.x > 0 ? "right" : "left") : off.y > 0 ? "bottom" : "top";
}

/** The point of a node, turned and flipped as it is, on a side of it as it's drawn. */
export function portOn(node: NetworkNode, side: Side): Port {
    const facing = (port: Port) => {
        const at = portPoint(node, port);
        return (at.x - node.x) * FACING[side].x + (at.y - node.y) * FACING[side].y;
    };
    return (["n", "e", "s", "w"] as const).reduce((best, port) => (facing(port) > facing(best) ? port : best));
}

/** Where an edge's free end's handle is drawn, in its own frame: its inlet's on its left, its outlet's on its right. */
export const endHandle = (end: End): Point => ({ x: end === "source" ? -RADIUS : RADIUS, y: 0 });

/** The node an edge's end is connected to. */
export const endNode = (network: Network, attach: Attach | null): NetworkNode | undefined =>
    attach === null ? undefined : network.nodes.find((one) => one.id === attach.node);
