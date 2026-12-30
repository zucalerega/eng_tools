import type { Box, Point } from "../diagram/geometry";
import { wireKey, type End, type Network } from "./network";
import { clumpsOf } from "./segments";
import { KIND_LABELS, summaryOf, type Sequence, type SequenceKind } from "./sequences";
import { outlineOf, RADIUS } from "./shapes";

// The sequences drawn on the network (Canvas.tsx has the pointer): each a block with its name and what it does in a few words, a dashed line to it from what it reads, and one from it to its
// valve, with an arrowhead there. Where a valve has several, each says its rank. A block's two points are what its lines
// are drawn from again: its left, to what it reads; its right, to its valve.

export const BLOCK_HEIGHT = 34;
const WIDEST = 320;
const LETTER = 5.9; // about how wide a letter of a block's text is
const SIDE = 26; // its icon's, at its left

/** A block's width, from what it says. */
export function blockWidth(one: Sequence, said: string): number {
    const letters = Math.max(one.name.length * 1.06, said.length);
    return Math.round(Math.min(Math.max(letters * LETTER + SIDE + 14, 96), WIDEST));
}

/** Where a sequence's block is, on the drawing. */
export function sequenceBox(one: Sequence, units: Network["units"]): Box {
    const half = blockWidth(one, summaryOf(one, units)) / 2;
    return { x0: one.x - half, y0: one.y - BLOCK_HEIGHT / 2, x1: one.x + half, y1: one.y + BLOCK_HEIGHT / 2 };
}

/** The box a part's drawn in, by its id, on a network spread out: a whole's, the one around its segments. */
export function placeOfPart(network: Network, id: string): Box | null {
    const part = network.nodes.find((one) => one.id === id) ?? network.edges.find((one) => one.id === id);
    if (part) {
        return outlineOf(part);
    }
    const pieces = [...network.nodes, ...network.edges].filter((one) => one.segment?.of === id);
    return clumpsOf(pieces)[0]?.box ?? null;
}

/** Where a line from a box's middle to a point leaves the box. */
export function leaving(box: Box, to: Point): Point {
    const middle = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
    const dx = to.x - middle.x;
    const dy = to.y - middle.y;
    const share = Math.min(
        dx === 0 ? Infinity : (box.x1 - box.x0) / 2 / Math.abs(dx),
        dy === 0 ? Infinity : (box.y1 - box.y0) / 2 / Math.abs(dy),
        1,
    );
    return { x: middle.x + dx * share, y: middle.y + dy * share };
}

export const middleOf = (box: Box): Point => ({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 });

/** A kind's icon, 16 across, around its middle: a clock, a link with an arrow, or a stop sign. */
export function SequenceIcon({ kind }: { kind: SequenceKind }) {
    return (
        <g className="ff-sequence-icon">
            {kind === "timer" && (
                <>
                    <circle r={6.5} />
                    <path d="M0 -3.8V0L2.8 1.8" />
                </>
            )}
            {kind === "link" && (
                <>
                    <circle cx={-5} r={2} />
                    <path d="M-3 0H6M3 -3L6 0L3 3" />
                </>
            )}
            {kind === "stop" && (
                <>
                    <path d="M-2.7 -6.5H2.7L6.5 -2.7V2.7L2.7 6.5H-2.7L-6.5 2.7V-2.7Z" />
                    <path d="M-3 0H3" />
                </>
            )}
        </g>
    );
}

const shortened = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

/** The sequences' lines, under the parts as an edge's wires are: each is selected on its own, to delete. */
export function SequenceLines({
    network,
    sequences,
    idle,
    selection,
}: {
    network: Network; // spread out, its parts where they're drawn
    sequences: readonly Sequence[]; // as the network keeps them, where they're drawn
    idle: ReadonlyMap<string, string>; // those that never move their valve, and why
    selection: ReadonlySet<string>;
}) {
    return (
        <g className="ff-sequence-lines">
            {sequences.map((one) => {
                const box = sequenceBox(one, network.units);
                const from = one.source === null ? null : placeOfPart(network, one.source);
                const to = one.target === null ? null : placeOfPart(network, one.target);
                const lines: { key: End; a: Point; b: Point; arrow: boolean }[] = [];
                if (from) {
                    const b = leaving(box, middleOf(from));
                    lines.push({ key: "source", a: leaving(from, b), b, arrow: false });
                }
                if (to) {
                    const a = leaving(box, middleOf(to));
                    const middle = middleOf(to);
                    const far = Math.hypot(a.x - middle.x, a.y - middle.y) || 1;
                    const single = to.x1 - to.x0 <= 2 * RADIUS + 1; // a circle: the line ends on it
                    const b = single
                        ? {
                              x: middle.x + ((a.x - middle.x) * (RADIUS + 2)) / far,
                              y: middle.y + ((a.y - middle.y) * (RADIUS + 2)) / far,
                          }
                        : leaving(to, a);
                    lines.push({ key: "target", a, b, arrow: true });
                }
                return lines.map((line) => {
                    const key = wireKey(one.id, line.key);
                    const at = { x1: line.a.x, y1: line.a.y, x2: line.b.x, y2: line.b.y };
                    const chosen = selection.has(one.id) || selection.has(key);
                    return (
                        <g key={key} data-item={key} className={`ff-sequence-wire${chosen ? " ff-selected" : ""}`}>
                            <line className="ff-wire-hit" {...at} />
                            <line
                                className={`ff-sequence-line${idle.has(one.id) ? " ff-sequence-idle" : ""}`}
                                {...at}
                                markerEnd={line.arrow ? "url(#ff-sequence-arrow)" : undefined}
                            />
                        </g>
                    );
                });
            })}
        </g>
    );
}

/** The sequences' blocks, over the parts. */
export function SequenceLayer({
    network,
    sequences,
    problems,
    idle,
    selection,
    readOnly,
    guests,
}: {
    network: Network; // spread out, its parts where they're drawn
    sequences: readonly Sequence[]; // as the network keeps them, where they're drawn
    problems: ReadonlyMap<string, string>;
    idle: ReadonlyMap<string, string>; // those that never move their valve, and why
    selection: ReadonlySet<string>;
    readOnly: boolean;
    guests: ReadonlyMap<string, unknown>; // those drawn in a supernode from outside it
}) {
    const drawn = sequences.map((one) => ({ one, said: summaryOf(one, network.units) }));
    return (
        <g className="ff-sequences">
            {drawn.map(({ one, said }) => {
                const width = blockWidth(one, said);
                const letters = width < WIDEST ? Infinity : Math.floor((WIDEST - SIDE - 14) / LETTER);
                const ranked = sequences.filter((each) => each.kind !== "stop" && each.target === one.target);
                const rank = one.target !== null && ranked.length > 1 ? ranked.indexOf(one) : -1;
                const problem = problems.get(one.id);
                const why = problem ?? idle.get(one.id);
                return (
                    <g
                        key={one.id}
                        data-item={one.id}
                        className={`ff-sequence${selection.has(one.id) ? " ff-selected" : ""}${idle.has(one.id) ? " ff-sequence-idle" : ""}${guests.has(one.id) ? " ff-guest" : ""}`}
                        role="img"
                        aria-label={`${one.name}, ${KIND_LABELS[one.kind]}: ${said}`}
                        transform={`translate(${one.x} ${one.y})`}
                    >
                        <title>{why ? `${one.name}: ${why}` : `${one.name}: ${said}`}</title>
                        <rect
                            className="ff-sequence-box"
                            x={-width / 2}
                            y={-BLOCK_HEIGHT / 2}
                            width={width}
                            height={BLOCK_HEIGHT}
                            rx={8}
                        />
                        <g transform={`translate(${-width / 2 + 15} 0)`}>
                            <SequenceIcon kind={one.kind} />
                        </g>
                        <text className="ff-sequence-name" x={-width / 2 + SIDE} y={-3}>
                            {shortened(one.name, Math.floor(letters / 1.06))}
                        </text>
                        <text className="ff-sequence-said" x={-width / 2 + SIDE} y={10}>
                            {shortened(said, letters)}
                        </text>
                        {!readOnly && one.kind !== "timer" && (
                            <Handle one={one} end="source" at={-width / 2} said="drag to the node or edge it reads" />
                        )}
                        {!readOnly && one.kind !== "stop" && (
                            <Handle one={one} end="target" at={width / 2} said="drag to the valve it moves" />
                        )}
                        {rank >= 0 && (
                            <g transform={`translate(${-width / 2 + 4} ${-BLOCK_HEIGHT / 2})`} className="ff-rank">
                                <circle r={7} />
                                <text y={3.5}>{rank + 1}</text>
                            </g>
                        )}
                        {problem && (
                            <circle className="ff-problem" cx={width / 2 - 4} cy={-BLOCK_HEIGHT / 2 + 1} r={3.5} />
                        )}
                    </g>
                );
            })}
        </g>
    );
}

function Handle({ one, end, at, said }: { one: Sequence; end: "source" | "target"; at: number; said: string }) {
    return (
        <g data-join={`${one.id}:${end}`} className="ff-sequence-handle">
            <title>{`${one.name}: ${said}`}</title>
            <circle className="ff-port-catch" cx={at} cy={0} r={8} />
            <circle className="ff-port" cx={at} cy={0} r={3.5} />
        </g>
    );
}
