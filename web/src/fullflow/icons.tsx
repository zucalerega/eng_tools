import type { ReactElement } from "react";

// Each of FullFlow's parts as a glyph, drawn in a 24-unit square around (0, 0) in the current color: in a node's circle,
// an edge's box, and the parts library. A part of a kind with no glyph of its own (one the catalog adds later) is drawn
// as a dot in a circle, or a plain bar.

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
};

const FALLBACK = <circle cx={0} cy={0} r={3} className="ff-glyph-fill" />;

/** A part's glyph, as SVG drawn around (0, 0), `size` units across. */
export function PartGlyph({ type, size = 24 }: { type: string; size?: number }) {
    return (
        <g className="ff-glyph" transform={size === 24 ? undefined : `scale(${size / 24})`}>
            {GLYPHS[type] ?? FALLBACK}
        </g>
    );
}

/** A part's glyph on its own, for the parts library: in a circle for a node, a box for an edge. */
export function PartIcon({ type, kind }: { type: string; kind: "node" | "edge" }) {
    return (
        <svg className="ff-part-icon" width={36} height={36} viewBox="-18 -18 36 36" aria-hidden="true">
            {kind === "node" ? (
                <circle className="ff-icon-frame" cx={0} cy={0} r={16} />
            ) : (
                <rect className="ff-icon-frame" x={-17} y={-11} width={34} height={22} rx={3} />
            )}
            <PartGlyph type={type} size={kind === "node" ? 22 : 20} />
        </svg>
    );
}
