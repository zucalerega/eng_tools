import type { Box, Point } from "../diagram/geometry";
import { PORTS, type Network, type Port } from "./network";
import { leaving, middleOf, placeOfPart, sequenceBox } from "./SequenceLayer";
import { portPoint, RADIUS } from "./shapes";
import { joinLines, levelOf } from "./supers";

// The supernodes drawn on the main diagram (Canvas.tsx has the pointer): each a gem with its name under it, and a line to it from
// everything connected to what's in it, from the item's point to the gem's: plain where something flows (an arrowhead where it
// goes), dashed for a sequence's, and dotted while nothing's connected in there yet. A gem has 8 points to draw them from.

const TOP = -20; // the gem's flat top, its widest line, and its tip, from its middle
const WAIST = -6;
const TIP = 26;
const TABLE = 16; // half its top, across
export const GEM = 28; // and half its widest

const POINTS: Record<Port, Point> = {
    n: { x: 0, y: TOP },
    ne: { x: TABLE, y: TOP },
    e: { x: GEM, y: WAIST },
    se: { x: GEM / 2, y: (WAIST + TIP) / 2 },
    s: { x: 0, y: TIP },
    sw: { x: -GEM / 2, y: (WAIST + TIP) / 2 },
    w: { x: -GEM, y: WAIST },
    nw: { x: -TABLE, y: TOP },
};

/** A supernode's point, on the drawing. */
export const gemPoint = (one: Point, port: Port): Point => ({ x: one.x + POINTS[port].x, y: one.y + POINTS[port].y });

export const gemOutline = (one: Point): Box => ({
    x0: one.x - GEM,
    y0: one.y + TOP,
    x1: one.x + GEM,
    y1: one.y + TIP,
});

/** Its box, its name and all: what fitting and zooming to it frame. */
export const gemBox = (one: Point): Box => ({
    x0: one.x - GEM - 6,
    y0: one.y + TOP - 6,
    x1: one.x + GEM + 6,
    y1: one.y + TIP + 22,
});

export function nearestGemPort(one: Point, to: Point): Port {
    const far = (port: Port) => {
        const at = gemPoint(one, port);
        return Math.hypot(at.x - to.x, at.y - to.y);
    };
    return PORTS.reduce((best, port) => (far(port) < far(best) - 1e-9 ? port : best));
}

/** A cut diamond from the side: a flat top, its crown out to its widest, and down to its tip, with its facets. */
export function Gem() {
    return (
        <g className="ff-gem">
            <path
                className="ff-gem-outline"
                d={`M${-TABLE} ${TOP}H${TABLE}L${GEM} ${WAIST}L0 ${TIP}L${-GEM} ${WAIST}Z`}
            />
            <path
                className="ff-gem-facets"
                d={`M${-GEM} ${WAIST}H${GEM}M${-TABLE} ${TOP}L-9 ${WAIST}L0 ${TOP}L9 ${WAIST}L${TABLE} ${TOP}M-9 ${WAIST}L0 ${TIP}L9 ${WAIST}`}
            />
        </g>
    );
}

export function GemIcon() {
    return (
        <svg className="ff-block-icon" width={32} height={28} viewBox="-31 -24 62 54" aria-hidden="true">
            <Gem />
        </svg>
    );
}

/** Where a line to an edge's middle meets its circle. */
function offCircle(middle: Point, from: Point): Point {
    const far = Math.hypot(from.x - middle.x, from.y - middle.y) || 1;
    const share = (RADIUS + 2) / far;
    return { x: middle.x + (from.x - middle.x) * share, y: middle.y + (from.y - middle.y) * share };
}

const HOW = { flow: "", sequence: " ff-join-sequence", open: " ff-join-open" };

/** The lines to them, under the parts. */
export function JoinLayer({
    whole,
    drawn,
    selection,
}: {
    whole: Network; // all of it
    drawn: Network; // the main diagram, spread out, its parts and supernodes where they're drawn
    selection: ReadonlySet<string>;
}) {
    const nameOf = (id: string) =>
        [...whole.nodes, ...whole.edges, ...whole.sequences].find((one) => one.id === id)?.name ?? "";
    return (
        <>
            {joinLines(whole).map(({ key, super: { id, name }, join, how, into }) => {
                const gem = drawn.supers.find((one) => one.id === id);
                const other = drawn.supers.find((one) => one.id === levelOf(whole, join.item));
                if (!gem) {
                    return null;
                }
                const end = gemPoint(gem, join.at);
                const node = drawn.nodes.find((one) => one.id === join.item);
                const sequence = drawn.sequences.find((one) => one.id === join.item);
                const box = sequence ? sequenceBox(sequence, whole.units) : placeOfPart(drawn, join.item);
                const edge = drawn.edges.some((one) => one.id === join.item);
                const start =
                    node && join.port
                        ? portPoint(node, join.port)
                        : box
                          ? edge
                              ? middleOf(box) // under its circle
                              : leaving(box, end)
                          : other
                            ? gemPoint(other, nearestGemPort(other, end))
                            : null;
                if (!start) {
                    return null;
                }
                // Into an edge, the flow has no arrowhead, as on its own wires: it's where it leaves it.
                const arrow = into === null || how === "open" || (!into && edge && how === "flow") ? null : into;
                const [a, b] = arrow === false ? [end, edge ? offCircle(start, end) : start] : [start, end];
                const marker = how === "sequence" ? "url(#ff-sequence-arrow)" : "url(#ff-arrow)";
                const said =
                    how === "open"
                        ? `${nameOf(join.item)} to ${name}: nothing's connected to it in there yet`
                        : `${nameOf(join.item)} to ${name}`;
                return (
                    <g
                        key={key}
                        data-item={key}
                        className={`ff-wire ff-join${HOW[how]}${selection.has(key) ? " ff-selected" : ""}`}
                        role="img"
                        aria-label={said}
                    >
                        <title>{said}</title>
                        <line className="ff-wire-hit" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                        <line
                            className="ff-line"
                            x1={a.x}
                            y1={a.y}
                            x2={b.x}
                            y2={b.y}
                            markerEnd={arrow === null ? undefined : marker}
                        />
                    </g>
                );
            })}
        </>
    );
}
