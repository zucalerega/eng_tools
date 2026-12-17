import { toWorld, type Box, type Point } from "../diagram/geometry";
import {
    isEdge,
    PORTS,
    type Attach,
    type Network,
    type NetworkEdge,
    type NetworkNode,
    type Note,
    type Part,
    type Port,
} from "./network";

// Where a network's parts are drawn, and where their points are: a node is a box BOX across (a boundary node's has a
// box inside it), an edge a circle two thirds as wide, and each has 8 points, at its sides' middles and its corners (an
// edge's, on its circle), turned and flipped with it.

export const BOX = 40;
export const HALF = BOX / 2;
export const RADIUS = BOX / 3; // an edge's circle: two thirds of a node's width across
const DIAGONAL = Math.SQRT1_2;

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

/** A point of a part, in its own frame (unturned, around its middle). */
export function portLocal(part: Part, port: Port): Point {
    const unit = UNIT[port];
    if (!isEdge(part)) {
        return { x: unit.x * HALF, y: unit.y * HALF };
    }
    const scale = unit.x !== 0 && unit.y !== 0 ? RADIUS * DIAGONAL : RADIUS;
    return { x: unit.x * scale, y: unit.y * scale };
}

/** A point of a part, on the drawing. */
export const portPoint = (part: Part, port: Port): Point => toWorld(part, portLocal(part, port));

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

/** The point of a part nearest another point. */
export function nearestPort(part: Part, to: Point): Port {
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

/** How an edge would be connected to a node, picked in the inspector: at the node's point nearest the edge, from the
 * edge's point nearest the node. */
export function nearestAttach(edge: NetworkEdge, node: NetworkNode): Attach {
    return { node: node.id, port: nearestPort(node, edge), at: nearestPort(edge, node) };
}

/** The node an edge's end is connected to. */
export const endNode = (network: Network, attach: Attach | null): NetworkNode | undefined =>
    attach === null ? undefined : network.nodes.find((one) => one.id === attach.node);
