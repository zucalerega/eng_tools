import type { Point } from "../diagram/geometry";
import type { PiperModel, PiperModelPart, PiperSymbolOf } from "../piperLink";
import type { Catalog } from "../systemModels";
import { piper } from "./api";
import { LIGHT } from "./colors";
import { newPart, readDocument, type Document, type Line, type Part } from "./drawing";
import { PartIcon } from "./icons";
import { pathOf } from "./ports";
import { buildModel } from "./sim/model";
import { upgradeUnits } from "./upgrade";

// A diagram's P&ID as FullFlow takes it (piperLink.ts): Simulation mode's model of it (sim/model.ts), with pumps, and
// where each of its nodes and edges is on the drawing, its pages side by side, so a network made of it is laid out as
// the P&ID is. A node that's a point between parts (lines meeting) sits halfway along its longest line, and so does a
// line modeled as one.

const PAGE_GAP = 200; // between pages laid side by side

/** Where each page goes, side by side: how far its parts move right, so none overlaps another's. */
function pageShifts(document: Document): number[] {
    const shifts: number[] = [];
    let right = -Infinity;
    for (const page of document.pages) {
        const xs = [
            ...page.parts.flatMap((part) => [part.x - 40, part.x + 40]),
            ...page.lines.flatMap((line) => line.points.map((point) => point.x)),
        ];
        if (xs.length === 0) {
            shifts.push(0);
            continue;
        }
        const left = Math.min(...xs);
        const shift = right === -Infinity ? 0 : right + PAGE_GAP - left;
        shifts.push(shift);
        right = Math.max(...xs) + shift;
    }
    return shifts;
}

/** The point halfway along a run of points. */
function middleOf(points: Point[]): Point | null {
    if (points.length === 0) {
        return null;
    }
    const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y));
    let left = lengths.reduce((sum, one) => sum + one, 0) / 2;
    for (let i = 0; i < lengths.length; i++) {
        if (left <= lengths[i]! && lengths[i]! > 0) {
            const t = left / lengths[i]!;
            return {
                x: points[i]!.x + (points[i + 1]!.x - points[i]!.x) * t,
                y: points[i]!.y + (points[i + 1]!.y - points[i]!.y) * t,
            };
        }
        left -= lengths[i]!;
    }
    return points[0]!;
}

const runLength = (points: Point[]) =>
    points.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y), 0);

/** The properties that change how a part's drawn, small: whether a valve's normally open or closed. */
const symbolOf = (part: Part): PiperSymbolOf => ({
    kind: part.kind,
    props: Object.fromEntries(Object.entries(part.props).filter(([key]) => key === "normal" || key === "type")),
});

/** A drawing's model, as FullFlow takes it. */
export function modelOf(document: Document, catalog: Catalog, diagram: { id: number; name: string; version: number }) {
    const built = buildModel(document, catalog, null, { pumps: true });
    const shifts = pageShifts(document);
    const partAt = new Map<string, { part: Part; shift: number }>();
    const lineAt = new Map<string, { path: Point[] }>();
    document.pages.forEach((page, index) => {
        const shift = shifts[index] ?? 0;
        const byId = new Map(page.parts.map((part) => [part.id, part]));
        for (const part of page.parts) {
            partAt.set(part.id, { part, shift });
        }
        for (const line of page.lines) {
            const path = pathOf(byId, line as Line).map((point) => ({ x: point.x + shift, y: point.y }));
            lineAt.set(line.id, { path });
        }
    });
    const links = new Map<string, Record<string, string>>();
    for (const use of built.links) {
        links.set(use.model, { ...links.get(use.model), [use.key]: use.channel });
    }
    // An outlet with lines at more than one port is a node for each: side by side, under it.
    const seen = new Map<string, number>();
    const place = (id: string): { x: number; y: number; symbol: PiperSymbolOf | null } => {
        const origin = built.origins.get(id);
        const own = origin?.part ? partAt.get(origin.part) : undefined;
        if (own) {
            const count = seen.get(own.part.id) ?? 0;
            seen.set(own.part.id, count + 1);
            return { x: own.part.x + own.shift + count * 60, y: own.part.y + count * 60, symbol: symbolOf(own.part) };
        }
        const paths = (origin?.lines ?? []).map((line) => lineAt.get(line)?.path ?? []);
        const longest = paths.reduce<Point[]>((best, path) => (runLength(path) > runLength(best) ? path : best), []);
        const middle = middleOf(longest) ?? { x: 0, y: 0 };
        return { x: middle.x, y: middle.y, symbol: null };
    };
    const fromOf = (id: string): string[] => {
        const origin = built.origins.get(id);
        return [...(origin?.part ? [origin.part] : []), ...(origin?.lines ?? [])];
    };
    const parts: PiperModelPart[] = [
        ...built.model.nodes.map((node) => ({
            id: node.id,
            place: "node" as const,
            type: node.type,
            name: node.name,
            settings: { ...node.settings },
            source: null,
            target: null,
            ...place(node.id),
            from: fromOf(node.id),
            links: { ...node.links, ...links.get(node.id) },
        })),
        ...built.model.edges.map((edge) => ({
            id: edge.id,
            place: "edge" as const,
            type: edge.type,
            name: edge.name,
            settings: { ...edge.settings },
            source: edge.source,
            target: edge.target,
            ...place(edge.id),
            from: fromOf(edge.id),
            links: { ...edge.links, ...links.get(edge.id) },
        })),
    ];
    const model: PiperModel = {
        diagram: diagram.id,
        name: diagram.name,
        version: diagram.version,
        parts,
        findings: built.findings.filter((one) => one.problem).map((one) => one.text),
    };
    return model;
}

/** A part's symbol, small, in black on white: as FullFlow draws everything. */
export function Symbol({ of, size }: { of: PiperSymbolOf; size: number }) {
    const part = newPart(of.kind, { x: 0, y: 0 }, { id: "symbol", props: { ...of.props } });
    return <PartIcon part={part} palette={LIGHT} size={size} />;
}

/** A diagram's model, from its latest saved drawing. */
export async function diagramModel(id: number, catalog: Catalog): Promise<PiperModel> {
    const found = await piper.diagram(id);
    return modelOf(upgradeUnits(readDocument(found.drawing)), catalog, found);
}
