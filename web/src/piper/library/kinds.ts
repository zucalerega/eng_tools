import type { ReactNode } from "react";
import { CONNECTION_SIZES, type Drawing, type Part } from "../drawing";
import type { Dir } from "../../diagram/geometry";
import type { ValveState } from "../testdata";
import type { Dimension } from "../../diagram/units";

// What a kind of part is: how it's drawn (in its own frame, centered, unturned), where lines connect to it, what's
// known about it, and how it behaves on a line. Kinds are drawn as the ISA (5.1) and ISO (10628, 1219) standards draw
// them, at the size of a 10-unit grid that their ports sit on.

export type Category = "valves" | "vessels" | "flow" | "instruments" | "equipment" | "fittings" | "notes" | "shapes";

export const CATEGORIES: { id: Category; name: string }[] = [
    { id: "valves", name: "Valves" },
    { id: "vessels", name: "Tanks and vessels" },
    { id: "flow", name: "Flow elements" },
    { id: "instruments", name: "Instruments" },
    { id: "equipment", name: "Equipment" },
    { id: "fittings", name: "Fittings" },
    { id: "notes", name: "Notes" },
    { id: "shapes", name: "Shapes" },
];

/** Where lines connect to a part: a point of its frame, on the grid, and the way a line leaves it. */
export interface Port {
    id: string;
    x: number;
    y: number;
    dir: Dir | null; // null: any way (a junction's)
    inset: number; // how far in from the port the symbol's outline is: its lines are drawn on to it
    many?: boolean; // takes any number of lines, as a junction does
    // A line on it carries a signal, not what flows through the part: a pneumatic actuator's air. A run's fluid doesn't
    // reach it, and Simulation mode leaves its lines out.
    signal?: boolean;
}

export interface Option {
    value: string;
    label: string;
    short?: string; // how it reads on the drawing ("NC")
}

/** Something known about a part: text, with its units, as people write them. */
export interface Field {
    key: string;
    label: string;
    type: "text" | "select" | "fluid" | "channel" | "long" | "color";
    options?: Option[];
    placeholder?: string; // an example, with its unit
    prefix?: string; // how it reads under the tag: "Cv " for "Cv 1.2"
    swatch?: string; // a color's: what its picker starts at while it's not set (its placeholder says what that means)
    // A value with a unit: kept as one number in SI, typed in the diagram's unit for its dimension and shown with that
    // unit beside it (units.ts). Its placeholder is an example with a unit ("3000 psi"), shown in the diagram's.
    quantity?: Dimension;
    // Fields that are one value on the drawing and one row in the inspector: a range's two ends, a probe's diameter and
    // length. Neighbors with the same id are the group; join is what stands between its values on the drawing.
    group?: { id: string; label: string; join: string };
}

/** What a part needs to know to draw itself, besides itself. */
export interface DrawContext {
    ink: string; // lines and letters
    paper: string; // behind: what fills a symbol so lines under it don't show through
    muted: string;
    fill: string | null; // its state's color (a valve's NO or NC, or what a test says it is), if it has one
    // And that state: open (a test's, or normally open), closed (or normally closed), or other (a test's neither, or
    // failing in place). An ISO valve shows it as the position it puts the valve in. Left out: none.
    state?: ValveState | null;
    fluid: string | null; // the color of what it holds (a tank's fluid), if anything
    fluidLabel: string;
    gas: boolean; // what it holds is a gas: a tank's all of it, not its lower part
    pipe: string | null; // the color of a line on it: a hose is drawn as the pipe it is
    states: { no: string; nc: string; fip: string }; // the colors of valves' normal states, for a legend
    lines: number; // how many lines meet it: a junction shows its dot where three or more do
    drawing: Drawing;
    meta: DiagramMeta;
}

/** The diagram's own particulars, for a title block. */
export interface DiagramMeta {
    name: string;
    // Its revision as a title block writes it: a released one's letter ("B"), else its number ("7"), and after a
    // release, which release it follows ("7 (after B)"). "": none.
    revision: string;
    savedAt: string | null; // ISO time of its last save
    by: string; // who made it
    sheet?: string; // which page of how many it is, as a title block says it: "2 OF 3" (left out: "1 OF 1")
}

export interface Kind {
    id: string;
    name: string;
    /** Around everything it draws, in its frame: left, top, right, bottom. */
    box: (part: Part, drawing: Drawing) => readonly [number, number, number, number];
    ports: (part: Part) => Port[];
    fields: Field[]; // every field a part of it can have
    // The fields a part of it has, if not all of them: an instrument's, by what it measures (a thermocouple's type and
    // probe, a pressure transducer's output and MAWP). Left out, all of them.
    fieldsOf?: (part: Part) => Field[];
    draw: (part: Part, context: DrawContext) => ReactNode;
    /** What it's called on the drawing's lists, if more than its kind (a valve's body and actuation). */
    title?: (part: Part) => string;
    state?: boolean; // it has a normal state, NO or NC, which colors it
    reads?: "value" | "state"; // a test's channel shows its value, or its state
    // Where its tag's drawn: beside it (under it, or beside it in a line going down), at its side (an instrument's),
    // in it, or not at all.
    tag: "beside" | "side" | "inside" | "none";
    // Its tag under it, however tall it is, at this point across its frame, while it isn't turned on its side: a
    // pump's under its base, a directional valve's under its solenoid's end, clear of the lines from its ports.
    tagX?: number;
    inline?: readonly [string, string]; // two ports facing apart: it can be dropped into a line
    through?: boolean; // what flows in flows out: a line's fluid carries on through it
    resizable?: boolean; // a region or a box: dragged to a size
    // The steps it's sized in, and its least size; and the shape it keeps, if it has one (a picture's): width over
    // height.
    resize?: { step: number; least: readonly [number, number]; aspect?: (part: Part) => number | null };
    // Stretched wider or taller by its handles, as a tank or a manifold is: drawn to its width and height (Part.w and
    // Part.h, its box's, before it's sized), its own size until they're set. Sized in steps from its own size, so its
    // ports stay on the grid, and no smaller than its least.
    stretch?: {
        step: number;
        own: (part: Part) => readonly [number, number];
        least: (part: Part) => readonly [number, number];
    };
    behind?: boolean; // drawn under everything else
    // Drawn on the drawing, not part of the system (a shape, an arrow): lines route through it and labels sit on it, as
    // they do on what's behind, and the parts list, the legend, and Find leave it out.
    aside?: boolean;
    // Where a click lands on it, if not anywhere in its box: SVG path data, in its frame, near which a click is on it
    // (an arrow's line, so what's beside it can be clicked).
    hit?: (part: Part) => string;
    text?: string; // what its words are called, if it has them (a note's Text, a region's Title)
}

/** An entry in the library: a kind, set up as one of the team's parts is (a solenoid valve: a valve, NC). */
export interface Preset {
    id: string;
    kind: string;
    name: string;
    category: Category;
    prefix: string; // a new one's tag: "SV" for SV-1, SV-2...; "" for none
    keywords: string; // other names it's searched by
    props?: Record<string, string>;
    shown?: string[];
    text?: string;
    w?: number;
    h?: number;
}

// --- fields many kinds have ----------------------------------------------------------------------------------------

export const NORMAL: Field = {
    key: "normal",
    label: "Normal state",
    type: "select",
    options: [
        { value: "", label: "Not set" },
        { value: "NO", label: "Normally open", short: "NO" },
        { value: "NC", label: "Normally closed", short: "NC" },
        { value: "FIP", label: "Fails in place (double-acting)", short: "FIP" },
    ],
};

export const SIZE: Field = { key: "size", label: "Size", type: "text", placeholder: "1/2 in" };
/** A tube's size (a line's, a flex hose's), of those fittings come in. What was typed before stays until it's changed. */
export const TUBE_SIZE: Field = {
    key: "size",
    label: "Size",
    type: "select",
    options: [
        { value: "", label: "Not set" },
        ...CONNECTION_SIZES.map((size) => ({ value: `${size} in`, label: `${size} in` })),
    ],
};
export const CV: Field = {
    key: "cv",
    label: "Flow coefficient",
    type: "text",
    placeholder: "1.2 Cv",
    prefix: "",
    quantity: "flowCoef",
};
/** The most pressure it's rated to hold, as each component (and line) on a P&ID lists it: a tank's MEOP is beside. */
/** What a part, a line, or a fitting weighs (mass.ts adds them up), in kilograms. */
export const MASS: Field = { key: "mass", label: "Mass", type: "text", placeholder: "2.5 lbm", quantity: "mass" };

export const MAWP: Field = {
    key: "mawp",
    label: "MAWP",
    type: "text",
    placeholder: "3000 psi",
    prefix: "MAWP ",
    quantity: "pressure",
};
export const MODEL: Field = { key: "model", label: "Model", type: "text", placeholder: "Swagelok SS-45S8" };
export const MATERIAL: Field = { key: "material", label: "Material", type: "text", placeholder: "316 SS" };
export const NOTES: Field = { key: "notes", label: "Notes", type: "long" };
export const CHANNEL: Field = { key: "channel", label: "Test channel", type: "channel" };
export const DAQ: Field = { key: "daq", label: "DAQ channel", type: "text", placeholder: "AI3" };
/** A range written as text with its units, for what isn't known to measure one thing (an instrument of no type). */
export const RANGE: Field = { key: "range", label: "Range", type: "text", placeholder: "0-1000 psi" };
const RANGE_GROUP = { id: "range", label: "Range", join: "–" };
/** A range of a dimension (a gauge's pressures, a flow meter's flows): its two ends, with examples like "0 psi". */
export const rangeOf = (quantity: Dimension, low: string, high: string): Field[] => [
    { key: "rangeLow", label: "Range min", type: "text", placeholder: low, quantity, group: RANGE_GROUP },
    { key: "rangeHigh", label: "Range max", type: "text", placeholder: high, quantity, group: RANGE_GROUP },
];
/** A sensor's output as it was written before outputs were a signal and its range ("0.5-4.5 V"): kept while it can't
 * be read as them. */
export const OUTPUT: Field = { key: "output", label: "Output", type: "text", placeholder: "0.5-4.5 V" };
export const HOLDS: Field = { key: "fluid", label: "Holds", type: "fluid" };
export const VOLUME: Field = { key: "volume", label: "Volume", type: "text", placeholder: "10 L", quantity: "volume" };
export const MEOP: Field = {
    key: "meop",
    label: "MEOP",
    type: "text",
    placeholder: "750 psi",
    prefix: "MEOP ",
    quantity: "pressure",
};
export const SET: Field = {
    key: "set",
    label: "Set pressure",
    type: "text",
    placeholder: "500 psi",
    prefix: "Set ",
    quantity: "pressure",
};

export const ACTUATION: Field = {
    key: "actuation",
    label: "Actuation",
    type: "select",
    options: [
        { value: "", label: "None shown" },
        { value: "manual", label: "Manual (handle)" },
        { value: "solenoid", label: "Solenoid" },
        { value: "pneumatic", label: "Pneumatic" },
        { value: "motor", label: "Motor" },
    ],
};

/** A part's ports, two facing apart across its middle: the ones a valve, an orifice, or a filter has. */
export const inlinePorts = (inset: number, half = 20): Port[] => [
    { id: "a", x: -half, y: 0, dir: "left", inset },
    { id: "b", x: half, y: 0, dir: "right", inset },
];

/**
 * A stretched part's width and height: as they're set (Part.w, Part.h), else its own; never less than `least` (a
 * manifold's own, which grows with its ports).
 */
export function stretchedSize(part: Part, own: readonly [number, number], least = own): [number, number] {
    return [Math.max(least[0], part.w > 0 ? part.w : own[0]), Math.max(least[1], part.h > 0 ? part.h : own[1])];
}
