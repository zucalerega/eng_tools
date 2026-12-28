import type { ReactNode } from "react";
import type { Catalog } from "./systemModels";

// Piper's P&IDs as FullFlow takes them: what each part of a diagram is in a FullFlow model, as plain data. The apps
// don't import each other (CLAUDE.md), so Piper offers it here, and App.tsx, which puts the apps together, hands it
// over (provide). FullFlow asks for a diagram's model to make a network of it, to add its parts to one, and to see
// whether the parts it took from it have changed since; and for a Piper part's symbol, drawn small, to mark a part
// that came from one.

/** A part of a diagram's model: a node (a tank, a supply, an outlet, or a point lines meet at) or an edge (a valve, an
 * orifice, a line modeled as one, a pump), as the catalog has it, with its settings in SI. */
export interface PiperModelPart {
    id: string; // the model's: stable while the P&ID's parts and lines are (made of their ids)
    place: "node" | "edge";
    type: string; // the catalog's (tank, junction, valve, ...)
    name: string;
    settings: Record<string, number | string>;
    source: string | null; // an edge's inlet and outlet, by their nodes' ids
    target: string | null;
    x: number; // where it is on the P&ID (its pages side by side)
    y: number;
    from: string[]; // the Piper parts and lines it's made of, by their ids
    symbol: PiperSymbolOf | null; // its Piper part, to draw (null: a point between parts, or a line)
    links: Record<string, string>; // the test channels it's linked to, by the catalog link's key (as Piper names them)
}

/** What draws a Piper part's symbol: its kind and the properties that change how it's drawn. */
export interface PiperSymbolOf {
    kind: string;
    props: Record<string, string>;
}

/** A diagram's model: its parts, at the version of the drawing it was made from, and what it couldn't make of the
 * P&ID, as text. */
export interface PiperModel {
    diagram: number;
    name: string;
    version: number;
    parts: PiperModelPart[];
    findings: string[];
    left: string[]; // what's set in Piper that FullFlow doesn't take, as text
}

/** What Piper offers: a diagram's model (the latest saved drawing), and a part's symbol, in black: in an
 * svg, centered on its origin, as large as fits in a circle `size` across. */
export interface PiperLinker {
    model: (diagram: number, catalog: Catalog) => Promise<PiperModel>;
    symbol: (of: PiperSymbolOf, size: number) => ReactNode;
}

let linker: PiperLinker | null = null;

export const piperLink = {
    provide(given: PiperLinker) {
        linker = given;
    },
    /** A diagram's model: refused if Piper isn't here (a site put together without it). */
    model(diagram: number, catalog: Catalog): Promise<PiperModel> {
        return linker ? linker.model(diagram, catalog) : Promise.reject(new Error("Piper isn't on this site"));
    },
    symbol(of: PiperSymbolOf, size: number): ReactNode {
        return linker ? linker.symbol(of, size) : null;
    },
};
