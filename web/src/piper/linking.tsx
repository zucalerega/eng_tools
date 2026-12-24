import type { Point } from "../diagram/geometry";
import type { PiperModel, PiperModelPart, PiperSymbolOf } from "../piperLink";
import type { Catalog } from "../systemModels";
import { piper } from "./api";
import { LIGHT } from "./colors";
import { newPart, readDocument, type Document, type Line, type Part, type SimValues } from "./drawing";
import { PartIcon } from "./icons";
import { pathOf } from "./ports";
import { buildModel, shownSettings, withDefaults } from "./sim/model";
import { upgradeUnits } from "./upgrade";

// A diagram's P&ID as FullFlow takes it (piperLink.ts): Simulation mode's model of it (sim/model.ts), with pumps, and
// where each of its nodes and edges is on the drawing, its pages side by side, so a network made of it is laid out as
// the P&ID is, spread out a little. A node that's a point between parts (lines meeting), or a line modeled as one, sits
// along its lines where it's clear of the other parts, as near the middle of what it connects as that allows.

const PAGE_GAP = 200; // between pages laid side by side
// FullFlow draws a point between parts as a box, and a line modeled as one as a circle, where Piper drew neither, so
// the P&ID is spread out a little and no two parts are nearer than a part and its name take.
const SPREAD = 1.5;
const CLEAR = 80;
// Where a point between parts may go along one of its lines, best first: halfway, then nearer either end.
const ALONG = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9];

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

/** The point a fraction of the way along a run of points. */
function pointAlong(points: Point[], fraction: number): Point | null {
    if (points.length === 0) {
        return null;
    }
    const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y));
    let left = lengths.reduce((sum, one) => sum + one, 0) * fraction;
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

// What a P&ID can set of a node that a FullFlow network's node doesn't have: a tank's wall, and a gas model of its own.
const WALL = ["wall", "wall_mass", "wall_specific_heat", "wall_temperature", "heat_transfer"];
const GAS_MODEL = "gas_model";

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
    // Each Piper part's own where it is (an outlet with lines at more than one port is a node for each: side by side,
    // under it). The rest then go where they're clear of what's placed, as near the middle of what they connect as
    // that allows: first the points between parts that no line of their own makes (as between a line modeled as one
    // and the valve it runs into), along their edges' lines; then the lines modeled as one, along their own; then the
    // points lines meet at, along their lines, the longest first.
    const placed = new Map<string, { x: number; y: number; symbol: PiperSymbolOf | null }>();
    const seen = new Map<string, number>();
    const linesOf = (id: string): Point[][] =>
        (built.origins.get(id)?.lines ?? [])
            .map((line) =>
                (lineAt.get(line)?.path ?? []).map((point) => ({ x: point.x * SPREAD, y: point.y * SPREAD })),
            )
            .filter((path) => path.length > 0)
            .sort((a, b) => runLength(b) - runLength(a));
    const neighbors = new Map<string, string[]>();
    const meet = (one: string, other: string | null) => {
        if (other !== null) {
            neighbors.set(one, [...(neighbors.get(one) ?? []), other]);
            neighbors.set(other, [...(neighbors.get(other) ?? []), one]);
        }
    };
    for (const edge of built.model.edges) {
        meet(edge.id, edge.source);
        meet(edge.id, edge.target);
    }
    const edgeIds = new Set(built.model.edges.map((edge) => edge.id));
    const lineless: { id: string; paths: Point[][] }[] = [];
    const edges: { id: string; paths: Point[][] }[] = [];
    const points: { id: string; paths: Point[][] }[] = [];
    for (const one of [...built.model.edges, ...built.model.nodes]) {
        const origin = built.origins.get(one.id);
        const own = origin?.part ? partAt.get(origin.part) : undefined;
        if (own) {
            const count = seen.get(own.part.id) ?? 0;
            seen.set(own.part.id, count + 1);
            placed.set(one.id, {
                x: (own.part.x + own.shift) * SPREAD + count * CLEAR,
                y: own.part.y * SPREAD + count * CLEAR,
                symbol: symbolOf(own.part),
            });
        } else if (edgeIds.has(one.id)) {
            edges.push({ id: one.id, paths: linesOf(one.id) });
        } else if ((origin?.lines ?? []).length > 0) {
            points.push({ id: one.id, paths: linesOf(one.id) });
        } else {
            lineless.push({ id: one.id, paths: (neighbors.get(one.id) ?? []).flatMap(linesOf) });
        }
    }
    const clearance = (point: Point): number =>
        Math.min(Infinity, ...[...placed.values()].map((other) => Math.hypot(point.x - other.x, point.y - other.y)));
    for (const { id, paths } of [...lineless, ...edges, ...points]) {
        const around = (neighbors.get(id) ?? []).flatMap((other) => {
            const at = placed.get(other);
            return at ? [at] : [];
        });
        // Its lines' points, or, with none, between what it connects that's placed.
        const runs =
            paths.length > 0
                ? paths
                : around.length > 1
                  ? [around]
                  : around.length === 1
                    ? [[around[0]!, { x: around[0]!.x + 2 * CLEAR, y: around[0]!.y }]]
                    : [];
        const candidates = runs.flatMap((path) => ALONG.map((fraction) => pointAlong(path, fraction)!));
        const middle =
            around.length > 0
                ? {
                      x: around.reduce((sum, at) => sum + at.x, 0) / around.length,
                      y: around.reduce((sum, at) => sum + at.y, 0) / around.length,
                  }
                : null;
        const clear = candidates.filter((point) => clearance(point) >= CLEAR);
        const nearest = (point: Point) => (middle ? Math.hypot(point.x - middle.x, point.y - middle.y) : 0);
        // The clear one nearest the middle of what it connects (the first, as they come, when nothing is placed), or
        // else the clearest; with no lines and nothing placed, the drawing's corner.
        const best = clear.reduce<Point | null>(
            (pick, point) => (pick === null || nearest(point) < nearest(pick) ? point : pick),
            null,
        ) ??
            candidates.reduce<Point | null>(
                (pick, point) => (pick === null || clearance(point) > clearance(pick) ? point : pick),
                null,
            ) ?? { x: 0, y: 0 };
        placed.set(id, { x: best.x, y: best.y, symbol: null });
    }
    const place = (id: string) => placed.get(id)!;
    // An edge brings the settings the P&ID says, and those alone: the rest are at their defaults, which FullFlow lists
    // with each run's assumptions. A node brings those at their defaults too, as Simulation mode runs it, since a
    // FullFlow node has none to fall back on: only the ones that matter for it as it's set up (not a Custom liquid's
    // density for water), and none Piper doesn't have (a junction's volume), which are left to be typed. What FullFlow
    // has no such setting for stays behind, and is said.
    const kindOf = new Map(catalog.parts.map((kind) => [kind.type, kind]));
    const settingsOf = (type: string, settings: SimValues, edge: boolean): SimValues => {
        const kind = kindOf.get(type);
        if (!kind) {
            return { ...settings };
        }
        const has = new Map(kind.settings.map((setting) => [setting.key, setting]));
        const taken = Object.fromEntries(Object.entries(settings).filter(([key]) => has.has(key) && key !== GAS_MODEL));
        if (edge) {
            return taken;
        }
        const shown = new Set(shownSettings(kind, settings).map((setting) => setting.key));
        const defaults = Object.entries(withDefaults(kind, settings)).filter(
            ([key]) => shown.has(key) && key !== GAS_MODEL && !has.get(key)?.network_only,
        );
        return { ...Object.fromEntries(defaults), ...taken };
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
            settings: settingsOf(node.type, node.settings, false),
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
            settings: settingsOf(edge.type, edge.settings, true),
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
        left: built.model.nodes.flatMap((node) => {
            const part = built.origins.get(node.id)?.part;
            const set = (part && partAt.get(part)?.part.sim?.settings) || {}; // as typed in Piper
            return [
                ...(WALL.some((key) => key in set && set[key] !== "tubing")
                    ? [`${node.name}'s wall isn't taken: draw it in FullFlow as a solid node, with a heat edge.`]
                    : []),
                ...(set[GAS_MODEL] === "ideal"
                    ? [`${node.name}'s ideal gas isn't taken: a network's gases are set in Properties > Models.`]
                    : []),
            ];
        }),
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
