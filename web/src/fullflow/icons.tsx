import type { ReactElement } from "react";
import type { Domain, Note, NoteKind, Role } from "./network";
import { BOX, HALF, RADIUS } from "./shapes";
import { HEAT_GLYPHS } from "./solids";

// How FullFlow's parts look, all in black: a node is a box (a boundary node, a box in a box), an edge a circle, and
// the domain is in its outline: a fluid part's is plain, a thermal one's three times as thick, an electrical one's box
// has shaded corners, and a custom boundary node is one thick box. Once a part's type is picked, its glyph is drawn in
// it. Notes (text and shapes) are drawn as they are.

const INNER = HALF - 5; // a boundary node's inner box, half across

/** A part's outline, drawn around (0, 0): a node's box (or boxes) or an edge's circle. */
export function PartShape({ domain, place }: { domain: Domain; place: Role | "edge" }) {
    const stroke = `ff-shape ff-stroke-${domain}`;
    if (place === "edge") {
        return <circle className={stroke} r={RADIUS} />;
    }
    const corners = (half: number) =>
        domain === "electrical" && (
            <path
                className="ff-corners"
                d={[
                    [-1, -1],
                    [1, -1],
                    [1, 1],
                    [-1, 1],
                ]
                    .map(([sx, sy]) => {
                        const x = sx! * half;
                        const y = sy! * half;
                        return `M${x} ${y}h${-sx! * 7}L${x} ${y - sy! * 7}z`;
                    })
                    .join("")}
            />
        );
    if (place === "interior") {
        return (
            <>
                <rect className={stroke} x={-HALF} y={-HALF} width={BOX} height={BOX} />
                {corners(HALF)}
            </>
        );
    }
    if (domain === "custom") {
        return <rect className="ff-shape ff-stroke-custom-boundary" x={-HALF} y={-HALF} width={BOX} height={BOX} />;
    }
    return (
        <>
            <rect className="ff-shape ff-stroke-fluid" x={-HALF} y={-HALF} width={BOX} height={BOX} />
            <rect className={stroke} x={-INNER} y={-INNER} width={INNER * 2} height={INNER * 2} />
            {corners(INNER)}
        </>
    );
}

/** How big a part's glyph is drawn in it. */
export const glyphSize = (place: Role | "edge"): number => (place === "edge" ? 16 : place === "boundary" ? 20 : 24);

const GLYPHS: Record<string, ReactElement> = {
    // A propellant tank: a capsule with its liquid level.
    tank: (
        <>
            <rect x={-6} y={-10} width={12} height={20} rx={6} />
            <path d="M-6 1h12" />
        </>
    ),
    // A gas supply: a bottle with its valve.
    source: (
        <>
            <rect x={-5} y={-6} width={10} height={16} rx={5} />
            <path d="M-2 -6v-3h4v3M-4 -9h8" />
        </>
    ),
    // A liquid junction: a tee.
    junction: (
        <>
            <path d="M-9 0h18M0 0v8" />
            <circle cx={0} cy={0} r={2.5} className="ff-glyph-fill" />
        </>
    ),
    // A gas junction: a tee holding a volume of gas.
    gas_junction: (
        <>
            <path d="M-9 0h5M4 0h5M0 4v5" />
            <circle cx={0} cy={0} r={4} />
        </>
    ),
    // An outlet: flow leaving to the atmosphere or a chamber.
    outlet: (
        <>
            <path d="M-8 0h12" />
            <path d="M1 -5l5 5l-5 5" />
            <path d="M8 -8v16" />
        </>
    ),
    // A line: tubing.
    line: <path d="M-10 -3h20M-10 3h20" />,
    // A valve: a bowtie.
    valve: <path d="M-9 -6v12l18 -12v12z" />,
    // An orifice: a plate with a hole.
    orifice: <path d="M-9 0h6M3 0h6M-2 -8v5M-2 3v5M2 -8v5M2 3v5" />,
    // A cavitating venturi: converging, then diverging.
    venturi: <path d="M-10 -6l7 4h6l7 -4M-10 6l7 -4h6l7 4" />,
    // A gas valve: a bowtie.
    gas_valve: <path d="M-9 -6v12l18 -12v12z" />,
    // A gas orifice: a plate with a hole.
    gas_orifice: <path d="M-9 0h6M3 0h6M-2 -8v5M-2 3v5M2 -8v5M2 3v5" />,
    // A regulator: a bowtie under a diaphragm.
    regulator: (
        <>
            <path d="M-9 -2v10l18 -10v10z" />
            <path d="M0 3v-8M-5 -5a5 4 0 0 1 10 0z" />
        </>
    ),
    // A relief valve: a bowtie, held shut by its spring.
    relief_valve: (
        <>
            <path d="M-9 -2v10l18 -10v10z" />
            <path d="M0 3v-3.5l-4 -2l8 -3l-8 -3l4 -2M-5 -11h10" />
        </>
    ),
    // A pump: a circle, its flow leaving at the top.
    pump: (
        <>
            <circle cx={0} cy={0} r={8} />
            <path d="M0 -8h9M-4 4l4 -8l4 8" />
        </>
    ),
    // A gas line: tubing, its gas dotted through it.
    gas_line: (
        <>
            <path d="M-10 -3h20M-10 3h20" />
            <circle cx={-5} cy={0} r={1} className="ff-glyph-fill" />
            <circle cx={0} cy={0} r={1} className="ff-glyph-fill" />
            <circle cx={5} cy={0} r={1} className="ff-glyph-fill" />
        </>
    ),
    // A gas turbine: a trapezoid widening as the gas expands, its shaft out the side.
    turbine: <path d="M-7 -4l14 -5v18l-14 -5zM-7 0h-4" />,
    // A nozzle: converging, then diverging, and its plume.
    nozzle: <path d="M-10 -7l7 5v4l-7 5M-3 -2l13 -7M-3 2l13 7" />,
    // Heat edges: what moves the heat, in letters (solids.ts).
    ...Object.fromEntries(
        Object.entries(HEAT_GLYPHS).map(([type, letters]) => [
            type,
            <text x={0} y={0} className="ff-glyph-text" textAnchor="middle" dominantBaseline="central">
                {letters}
            </text>,
        ]),
    ),
};

const FALLBACK = <circle cx={0} cy={0} r={3} className="ff-glyph-fill" />;

/** A part's glyph, drawn around (0, 0), `size` units across; nothing for a part with no type yet. */
export function PartGlyph({ type, size = 24 }: { type: string; size?: number }) {
    if (!type) {
        return null;
    }
    return (
        <g className="ff-glyph" transform={size === 24 ? undefined : `scale(${size / 24})`}>
            {GLYPHS[type] ?? FALLBACK}
        </g>
    );
}

/** A block of the library: a part's outline, small, an edge's with the stubs it's connected by. */
export function BlockIcon({ domain, place }: { domain: Domain; place: Role | "edge" }) {
    return (
        <svg className="ff-block-icon" width={30} height={30} viewBox="-25 -25 50 50" aria-hidden="true">
            {place === "edge" && <path className="ff-shape ff-stroke-fluid" d={`M0 ${-RADIUS}V-24M0 ${RADIUS}V24`} />}
            <PartShape domain={domain} place={place} />
        </svg>
    );
}

/** A note drawn in its own frame, around (0, 0). */
export function NoteShape({ note }: { note: Note }) {
    const { w, h } = note;
    switch (note.kind) {
        case "text":
            return (
                <text className="ff-note-text" dominantBaseline="central">
                    {note.text || " "}
                </text>
            );
        case "rect":
            return <rect className="ff-note-shape" x={-w / 2} y={-h / 2} width={w} height={h} />;
        case "ellipse":
            return <ellipse className="ff-note-shape" rx={w / 2} ry={h / 2} />;
        case "triangle":
            return <path className="ff-note-shape" d={`M0 ${-h / 2}L${w / 2} ${h / 2}H${-w / 2}z`} />;
        default:
            return (
                <line
                    className="ff-note-shape"
                    x1={-w / 2}
                    y1={-h / 2}
                    x2={w / 2}
                    y2={h / 2}
                    markerEnd={note.kind === "line" ? undefined : "url(#ff-note-arrow)"}
                    markerStart={note.kind === "double" ? "url(#ff-note-arrow)" : undefined}
                />
            );
    }
}

/** A shape of the library's pop-up, small. */
export function ShapeIcon({ kind }: { kind: NoteKind }) {
    const lines = { line: "M4 18L24 2", arrow: "M4 18L24 2M17 3h7v7", double: "M4 18L24 2M17 3h7v7M11 17H4v-7" };
    return (
        <svg className="ff-shape-icon" width={28} height={20} viewBox="0 0 28 20" aria-hidden="true">
            {kind === "rect" && <rect x={3} y={3} width={22} height={14} />}
            {kind === "ellipse" && <ellipse cx={14} cy={10} rx={11} ry={7} />}
            {kind === "triangle" && <path d="M14 2L25 18H3z" />}
            {kind === "text" && <path d="M7 4h14M14 4v13" />}
            {(kind === "line" || kind === "arrow" || kind === "double") && <path d={lines[kind]} />}
        </svg>
    );
}
