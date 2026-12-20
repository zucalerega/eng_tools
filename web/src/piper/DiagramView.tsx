import { endFitting, fittingSummary, jointFitting, jointSummary, LINE_ENDS } from "./fittings";
import { memo, useMemo, type ReactNode } from "react";
import { normalFill, normalState, type Palette } from "./colors";
import type { Drawing, Line, Part, Point } from "./drawing";
import { sharedTags } from "./edit";
import { fluidOf, isGas } from "./fluids";
import { grow, partTransform, segmentsOf, toWorld } from "../diagram/geometry";
import { pathsWithHops } from "../diagram/hops";
import { badgePlacer, labelPlace, lineLabelPlaces, partLabel, textSizes, type BadgePlace } from "./labels";
import { FONT } from "./library/draw";
import { boxOf, kindOf } from "./library/index";
import type { DiagramMeta, DrawContext } from "./library/kinds";
import { LinkMarks } from "./links";
import { UsedMarks } from "./fullflowUses";
import { linesOn, partsById, pathOf, portsOf } from "./ports";
import type { ValveState } from "./testdata";

// A drawing, drawn: regions, then lines (in their fluids' colors, hopping where they cross), then parts, their labels,
// and what a test says of them. The editor draws it with what it needs to be worked on (where a click lands, ports,
// handles, what's selected); exports draw it bare.

/** What a test says of a part at the time shown: its channel's value, and a valve's state; and, in Simulation mode
 * with a run, what the model says there. */
export interface LiveValue {
    text: string;
    state: ValveState | null;
    missing: boolean; // it names a channel the test doesn't have
    model?: string; // the model's value
}

export const LINE_STYLES: Record<Line["kind"], { width: number; dash?: string }> = {
    pipe: { width: 2.5 },
    tube: { width: 1.8 },
    hose: { width: 2.2, dash: "10 3 2 3" },
    pneumatic: { width: 1.4 },
    electric: { width: 1.3, dash: "7 4" },
    signal: { width: 1.3, dash: "2 3" },
};

interface Props {
    drawing: Drawing;
    palette: Palette;
    meta: DiagramMeta;
    selection?: ReadonlySet<string>;
    live?: ReadonlyMap<string, LiveValue> | null;
    /** Drawn to be worked on: where clicks land, handles on what's selected, and ports where they're wanted. */
    interactive?: boolean;
    /** Worked on by someone editing it: what's selected has handles to drag. Else, only its outline. */
    editable?: boolean;
    zoom?: number;
    ports?: ReadonlySet<string> | "all"; // whose ports show: the part under the pointer, or all while a line's drawn
    used?: ReadonlyMap<string, string[]>; // parts FullFlow networks were made of, with the networks' names
}

export function DiagramView({
    drawing,
    palette,
    meta,
    selection = EMPTY,
    live = null,
    interactive = false,
    editable = true,
    zoom = 1,
    ports = EMPTY,
    used,
}: Props) {
    const parts = useMemo(() => partsById(drawing), [drawing]);
    const paths = useMemo(() => new Map(drawing.lines.map((line) => [line.id, pathOf(parts, line)])), [drawing, parts]);
    const hopped = useMemo(() => pathsWithHops(paths), [paths]);
    const lineLabels = useMemo(() => lineLabelPlaces(drawing, paths), [drawing, paths]);
    const place = useMemo(() => badgePlacer(drawing, paths), [drawing, paths]); // where test values go, if shown
    const shared = useMemo(() => sharedTags(drawing), [drawing]);
    // Under the lines: what's drawn behind everything (regions, figures) and parts sent to the back. Over them: the rest.
    // Each in the drawing's order, so a part later is over one earlier.
    const under = (part: Part) => kindOf(part.kind).behind || part.back === true;
    const behind = drawing.parts.filter(under);
    const front = drawing.parts.filter((part) => !under(part));
    const labelled = drawing.parts.filter((part) => !kindOf(part.kind).behind); // tags over everything, to be read
    const reach = 12 / zoom; // how far from a line a click still lands on it

    const contextOf = (part: Part): DrawContext => {
        const kind = kindOf(part.kind);
        const tested = live?.get(part.id)?.state ?? null;
        const fill = tested
            ? { open: palette.no, closed: palette.nc, other: palette.other }[tested]
            : kind.state
              ? normalFill(palette, part.props.normal)
              : null;
        const holds = fluidOf(drawing, part.props.fluid ?? "");
        const on = linesOn(drawing, part.id);
        const piped = on.map(({ line }) => fluidOf(drawing, line.fluid)?.color).find(Boolean) ?? null;
        return {
            ink: palette.ink,
            paper: palette.paper,
            muted: palette.muted,
            fill,
            state: tested ?? (kind.state ? normalState(part.props.normal) : null),
            fluid: holds?.color ?? null,
            fluidLabel: holds?.label ?? "",
            gas: holds ? isGas(drawing, holds.id) : false,
            pipe: on.length > 0 ? (piped ?? palette.ink) : null,
            lines: on.length,
            states: { no: palette.no, nc: palette.nc, fip: palette.fip },
            drawing,
            meta,
        };
    };

    return (
        <g className="piper-drawing">
            {behind.map((part) => (
                <PartView
                    key={part.id}
                    part={part}
                    context={contextOf(part)}
                    interactive={interactive}
                    box={kindOf(part.kind).box(part, drawing)}
                />
            ))}
            {drawing.lines.map((line) => (
                <LineView
                    key={line.id}
                    line={line}
                    d={hopped.get(line.id) ?? ""}
                    path={paths.get(line.id) ?? []}
                    color={fluidOf(drawing, line.fluid)?.color ?? palette.ink}
                    halo={selection.has(line.id) ? palette.select : null}
                    interactive={interactive}
                    reach={reach}
                />
            ))}
            {lineLabels.map((place) => (
                <text
                    key={`label-${place.line}`}
                    x={place.level ? place.at.x : place.at.x + 5}
                    y={place.level ? place.at.y - 5 : place.at.y}
                    textAnchor={place.level ? "middle" : "start"}
                    dominantBaseline={place.level ? "auto" : "central"}
                    fontSize={textSizes(drawing).line}
                    fontFamily={FONT}
                    fontWeight={700}
                    fill={fluidOf(drawing, place.fluid)?.color ?? palette.ink}
                    stroke={palette.paper}
                    strokeWidth={2.5}
                    paintOrder="stroke"
                    pointerEvents="none"
                >
                    {place.text}
                </text>
            ))}
            {live && <LiveLeaders drawing={drawing} live={live} place={place} palette={palette} />}
            {front.map((part) => (
                <PartView
                    key={part.id}
                    part={part}
                    context={contextOf(part)}
                    interactive={interactive}
                    box={kindOf(part.kind).box(part, drawing)}
                />
            ))}
            <FittingMarks drawing={drawing} parts={parts} paths={paths} palette={palette} interactive={interactive} />
            {labelled.map((part) => (
                <PartLabel
                    key={`label-${part.id}`}
                    drawing={drawing}
                    part={part}
                    palette={palette}
                    shared={shared.has(part.tag.trim().toUpperCase())}
                    interactive={interactive}
                />
            ))}
            {live && <LiveBadges drawing={drawing} live={live} place={place} palette={palette} />}
            {interactive && <LinkMarks drawing={drawing} palette={palette} />}
            {interactive && used && used.size > 0 && <UsedMarks drawing={drawing} palette={palette} uses={used} />}
            {interactive && (
                <Handles
                    drawing={drawing}
                    paths={paths}
                    selection={selection}
                    editable={editable}
                    palette={palette}
                    zoom={zoom}
                    ports={ports}
                />
            )}
        </g>
    );
}

const EMPTY: ReadonlySet<string> = new Set();

const PartView = memo(function PartView({
    part,
    context,
    interactive,
    box,
}: {
    part: Part;
    context: DrawContext;
    interactive: boolean;
    box: readonly [number, number, number, number];
}) {
    const kind = kindOf(part.kind);
    const [x0, y0, x1, y1] = box;
    return (
        <g
            transform={partTransform(part)}
            data-hit={interactive ? `part:${part.id}` : undefined}
            data-kind={part.kind}
            className={interactive ? "piper-part" : undefined}
            role={interactive ? "button" : undefined}
            aria-label={interactive ? `${part.tag || kind.name}` : undefined}
        >
            {kind.draw(part, context)}
            {interactive &&
                // Where a click lands on it: all of its box, not only its strokes. A region's only its edge, so
                // what's in it can be clicked; an arrow's only near its line.
                (kind.hit ? (
                    <path d={kind.hit(part)} fill="none" stroke="transparent" strokeWidth={12} pointerEvents="stroke" />
                ) : kind.behind ? (
                    <rect
                        x={x0}
                        y={y0}
                        width={x1 - x0}
                        height={y1 - y0}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={12}
                        pointerEvents="stroke"
                    />
                ) : (
                    <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="transparent" />
                ))}
        </g>
    );
});

/** Pneumatic signal lines' marks: a pair of slashes across each segment's middle. */
function slashes(path: Point[]): string {
    return segmentsOf(path)
        .filter(({ a, b }) => Math.hypot(b.x - a.x, b.y - a.y) > 30)
        .map(({ a, b }) => {
            const x = (a.x + b.x) / 2;
            const y = (a.y + b.y) / 2;
            const level = Math.abs(a.y - b.y) < 1e-6;
            return level
                ? `M${x - 5} ${y + 4} L${x - 1} ${y - 4} M${x + 1} ${y + 4} L${x + 5} ${y - 4}`
                : `M${x - 4} ${y - 5} L${x + 4} ${y - 1} M${x - 4} ${y + 1} L${x + 4} ${y + 5}`;
        })
        .join(" ");
}

/** Flow arrows: one at the middle of each long enough segment, pointing the way the line says flow goes. */
function arrows(path: Point[], backward: boolean): string {
    return segmentsOf(path)
        .filter(({ a, b }) => Math.hypot(b.x - a.x, b.y - a.y) > 50)
        .map(({ a, b }) => {
            const [from, to] = backward ? [b, a] : [a, b];
            const length = Math.hypot(to.x - from.x, to.y - from.y);
            const ux = (to.x - from.x) / length;
            const uy = (to.y - from.y) / length;
            const tip = { x: (a.x + b.x) / 2 + ux * 5, y: (a.y + b.y) / 2 + uy * 5 };
            const base = { x: tip.x - ux * 10, y: tip.y - uy * 10 };
            return `M${tip.x} ${tip.y} L${base.x - uy * 5} ${base.y + ux * 5} L${base.x + uy * 5} ${base.y - ux * 5} Z`;
        })
        .join(" ");
}

const LineView = memo(function LineView({
    line,
    d,
    path,
    color,
    halo,
    interactive,
    reach,
}: {
    line: Line;
    d: string;
    path: Point[];
    color: string;
    halo: string | null;
    interactive: boolean;
    reach: number;
}) {
    const style = LINE_STYLES[line.kind];
    return (
        <g data-line={line.id}>
            {halo && (
                <path
                    d={d}
                    fill="none"
                    stroke={halo}
                    strokeOpacity={0.3}
                    strokeWidth={style.width + 7}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                />
            )}
            <path
                d={d}
                fill="none"
                stroke={color}
                strokeWidth={style.width}
                strokeDasharray={style.dash}
                strokeLinejoin="round"
            />
            {line.kind === "pneumatic" && <path d={slashes(path)} fill="none" stroke={color} strokeWidth={1.2} />}
            {line.arrow !== "none" && <path d={arrows(path, line.arrow === "backward")} fill={color} />}
            {interactive &&
                segmentsOf(path).map((segment) => (
                    <path
                        key={segment.index}
                        d={`M${segment.a.x} ${segment.a.y} L${segment.b.x} ${segment.b.y}`}
                        stroke="transparent"
                        strokeWidth={reach}
                        fill="none"
                        data-hit={`segment:${line.id}:${segment.index}`}
                        className={
                            Math.abs(segment.a.y - segment.b.y) < 1e-6 ? "piper-segment-level" : "piper-segment-upright"
                        }
                    />
                ))}
        </g>
    );
});

/** How far along a line from the symbol it meets a fitting's mark is, and half its length across the line. */
const MARK = { along: 4, half: 4.5 };

/** The point halfway along a line's path, by length, and the segment it's on. */
function middleOf(path: Point[]): { at: Point; segment: number; level: boolean } | null {
    const lengths = path.slice(1).map((point, index) => Math.hypot(point.x - path[index]!.x, point.y - path[index]!.y));
    let left = lengths.reduce((sum, length) => sum + length, 0) / 2;
    for (const [index, length] of lengths.entries()) {
        if (length > 0 && left <= length) {
            const a = path[index]!;
            const b = path[index + 1]!;
            const at = { x: a.x + ((b.x - a.x) * left) / length, y: a.y + ((b.y - a.y) * left) / length };
            return { at, segment: index, level: Math.abs(a.y - b.y) < 1e-6 };
        }
        left -= length;
    }
    return null;
}

/** A flange's bars, either side of its middle, across the line. */
const FLANGE = { apart: 1.6, wide: 1.2, half: 5 };

/** A weld's wave: half its length across the line, how far it swings along it, and how many times. */
const WELD = { half: 6, swing: 2, waves: 2 };

/** A weld's mark: a short wavy line across the line at `at`, as a path. */
function weldWave(at: Point, level: boolean): string {
    const step = WELD.half / WELD.waves / 2; // a half wave's length, across the line
    // Across the line is up and down on a level line, and left and right on an upright one; the swing is along it.
    const point = (across: number, along: number) =>
        level ? `${at.x + along} ${at.y + across}` : `${at.x + across} ${at.y + along}`;
    let path = `M${point(-WELD.half, 0)}`;
    for (let half = 0; half < WELD.waves * 4; half++) {
        const from = -WELD.half + half * step;
        const swing = half % 2 === 0 ? WELD.swing : -WELD.swing;
        path += ` Q${point(from + step / 2, swing * 2)} ${point(from + step, 0)}`;
    }
    return path;
}

/**
 * The fittings at tubes' ends, each a small mark across the tube beside the component: a block where there's an adapter,
 * a bar where it's only a B-nut and sleeve, a wave where the tube's welded straight in. What it is shows on pointing at
 * it; a tee's is its dot. A line that's a joint has one mark, at its middle: a fitting's block, a flange's two bars, or
 * a weld's wave (a part screwed straight in has none).
 */
function FittingMarks({
    drawing,
    parts,
    paths,
    palette,
    interactive,
}: {
    drawing: Drawing;
    parts: Map<string, Part>;
    paths: Map<string, Point[]>;
    palette: Palette;
    interactive: boolean;
}) {
    const joints = drawing.lines.map((line) => {
        const joint = jointFitting(parts, line);
        const middle = joint && joint.kind !== "screw" ? middleOf(paths.get(line.id) ?? []) : null;
        if (!joint || !middle) {
            return null;
        }
        const { at, level } = middle;
        const color = fluidOf(drawing, line.fluid)?.color ?? palette.ink;
        const box = (offset: number, wide: number, half: number, fill: string, stroke: number, key: string) => (
            <rect
                key={key}
                x={at.x + (level ? offset - wide / 2 : -half)}
                y={at.y + (level ? -half : offset - wide / 2)}
                width={level ? wide : 2 * half}
                height={level ? 2 * half : wide}
                fill={fill}
                stroke={color}
                strokeWidth={stroke}
            />
        );
        return (
            <g
                key={`joint-${line.id}`}
                data-fitting={joint.kind === "flange" || joint.kind === "weld" ? joint.kind : "joint"}
                data-hit={interactive ? `segment:${line.id}:${middle.segment}` : undefined}
            >
                {interactive && <title>{jointSummary(joint)}</title>}
                {joint.kind === "flange" ? (
                    [-FLANGE.apart, FLANGE.apart].map((offset) =>
                        box(offset, FLANGE.wide, FLANGE.half, color, 0, String(offset)),
                    )
                ) : joint.kind === "weld" ? (
                    <path d={weldWave(at, level)} fill="none" stroke={color} strokeWidth={1} />
                ) : (
                    box(0, 3, MARK.half, palette.paper, 1, "block")
                )}
            </g>
        );
    });
    const ends = drawing.lines.flatMap((line) =>
        LINE_ENDS.map((end) => {
            const fitting = endFitting(parts, line, end);
            const path = paths.get(line.id) ?? [];
            const welded = !!fitting && !fitting.adapter && !fitting.nut && fitting.welded;
            if (!fitting || (!fitting.adapter && !fitting.nut && !welded) || path.length < 2) {
                return null;
            }
            const [a, b] = end === "from" ? [path[0]!, path[1]!] : [path[path.length - 1]!, path[path.length - 2]!];
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            if (length < 1) {
                return null;
            }
            const along = Math.min(MARK.along, length / 2);
            const x = a.x + ((b.x - a.x) / length) * along;
            const y = a.y + ((b.y - a.y) / length) * along;
            const level = Math.abs(a.y - b.y) < 1e-6;
            const wide = fitting.adapter ? 3 : 1.2;
            const color = fluidOf(drawing, line.fluid)?.color ?? palette.ink;
            const segment = end === "from" ? 0 : path.length - 2;
            return (
                <g
                    key={`fitting-${line.id}-${end}`}
                    data-fitting={fitting.adapter ? "adapter" : welded ? "weld" : "nut"}
                    data-hit={interactive ? `segment:${line.id}:${segment}` : undefined}
                >
                    {interactive && <title>{fittingSummary(fitting)}</title>}
                    {welded ? (
                        <path d={weldWave({ x, y }, level)} fill="none" stroke={color} strokeWidth={1} />
                    ) : (
                        <rect
                            x={x - (level ? wide / 2 : MARK.half)}
                            y={y - (level ? MARK.half : wide / 2)}
                            width={level ? wide : 2 * MARK.half}
                            height={level ? 2 * MARK.half : wide}
                            fill={fitting.adapter ? palette.paper : color}
                            stroke={color}
                            strokeWidth={fitting.adapter ? 1 : 0}
                        />
                    )}
                </g>
            );
        }),
    );
    return [...ends, ...joints];
}

/** Whether a part can be drawn bigger or smaller: not what's sized by its width and height, nor a tee, nor what reads
 * the drawing (a legend, a title block), whose size is their words'. */
export const scalable = (part: Part): boolean =>
    !kindOf(part.kind).resizable && !["junction", "legend", "titleblock", "text"].includes(part.kind);

function PartLabel({
    drawing,
    part,
    palette,
    shared,
    interactive,
}: {
    drawing: Drawing;
    part: Part;
    palette: Palette;
    shared: boolean;
    interactive: boolean;
}) {
    const rows = partLabel(drawing, part);
    if (rows.length === 0) {
        return null;
    }
    const sizes = textSizes(drawing, part);
    const { at, anchor } = labelPlace(part, boxOf(part, drawing), sizes.tag, drawing);
    return (
        <text
            x={at.x}
            y={at.y}
            textAnchor={anchor}
            fontFamily={FONT}
            stroke={palette.paper}
            strokeWidth={2.5}
            paintOrder="stroke"
            data-hit={interactive ? `label:${part.id}` : undefined}
            className={interactive ? "piper-label" : undefined}
        >
            {shared && <title>Another part has this tag too</title>}
            {rows.map((row, index) => (
                <tspan
                    key={index}
                    x={at.x}
                    dy={index === 0 ? 0 : sizes.gap}
                    fontSize={row.tag ? sizes.tag : sizes.row}
                    fontWeight={row.tag ? 700 : 500}
                    fill={row.tag && shared ? palette.other : row.tag ? palette.ink : palette.muted}
                >
                    {row.text}
                </tspan>
            ))}
        </text>
    );
}

/** How wide a badge's letters are, about: its words are 9.5 bold. */
const LETTER = 5.6;

/** A badge's color: a valve's state's, a channel the test hasn't got's, the model's gold where it's the model's alone,
 * else the test's blue. */
function badgeColor(value: LiveValue, palette: Palette): string {
    if (value.missing) {
        return palette.muted;
    }
    if (value.state) {
        return { open: palette.no, closed: palette.nc, other: palette.other }[value.state];
    }
    return value.model !== undefined && !value.text ? palette.model : palette.select;
}

/** How wide a badge of its kind usually is, which its side is chosen for (badgePlacer): a test's value, or the model's
 * beside it. Not what it says now, so it stays put as that changes. */
const usualWidth = (value: LiveValue): number => (value.model === undefined ? 60 : 110);

/** The lines that tie each part's badge to it, under the parts, so what's drawn of a part hides its end. */
function LiveLeaders({
    drawing,
    live,
    place,
    palette,
}: {
    drawing: Drawing;
    live: ReadonlyMap<string, LiveValue>;
    place: (part: Part, width: number) => BadgePlace;
    palette: Palette;
}) {
    return (
        <g className="piper-live-leaders" pointerEvents="none">
            {drawing.parts.map((part) => {
                const value = live.get(part.id);
                if (!value) {
                    return null;
                }
                const { from, to } = place(part, usualWidth(value));
                return (
                    <line
                        key={part.id}
                        data-leader={part.id}
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        stroke={badgeColor(value, palette)}
                        strokeWidth={1.2}
                        strokeLinecap="round"
                    />
                );
            })}
        </g>
    );
}

/**
 * What a test says of each part, in a badge tied to it by its leader: a sensor's value, a valve's state. In Simulation
 * mode with a run, the model's value beside it, in gold, in the same badge. Each goes where it's clear of the drawing
 * (badgePlacer).
 */
function LiveBadges({
    drawing,
    live,
    place,
    palette,
}: {
    drawing: Drawing;
    live: ReadonlyMap<string, LiveValue>;
    place: (part: Part, width: number) => BadgePlace;
    palette: Palette;
}) {
    const words = (x: number, y: number, text: string, fill: string, anchor: "start" | "middle", model = false) => (
        <text
            x={x}
            y={y}
            textAnchor={anchor}
            dominantBaseline="central"
            fontSize={9.5}
            fontFamily={FONT}
            fontWeight={700}
            fill={fill}
            {...(model ? { "data-model": "" } : {})}
        >
            {text}
        </text>
    );
    const badges: ReactNode[] = [];
    for (const part of drawing.parts) {
        const value = live.get(part.id);
        if (!value) {
            continue;
        }
        const at = place(part, usualWidth(value));
        const leftOf = (width: number) => (at.end ? at.x - width : at.x);
        const y = at.y;
        const color = badgeColor(value, palette);
        const tested = value.missing ? "no channel" : value.text;
        const ink = value.missing ? palette.muted : palette.ink;
        const frame = (x: number, width: number) => (
            <rect
                x={x}
                y={y - 8}
                width={width}
                height={15}
                rx={4}
                fill={palette.paper}
                stroke={color}
                strokeWidth={1.2}
            />
        );
        if (value.model === undefined) {
            const text = tested || "—";
            const width = text.length * LETTER + 10;
            const x = leftOf(width);
            badges.push(
                <g key={part.id} className="piper-live" data-live={part.id}>
                    {frame(x, width)}
                    {words(x + width / 2, y, text, ink, "middle")}
                </g>,
            );
            continue;
        }
        // The test's, if it says anything here, then a rule, then the model's, in gold.
        const testWidth = tested ? tested.length * LETTER + 12 : 0;
        const width = 5 + testWidth + value.model.length * LETTER + 5;
        const x = leftOf(width);
        badges.push(
            <g key={part.id} className="piper-live" data-live={part.id}>
                {frame(x, width)}
                {tested && words(x + 5, y, tested, ink, "start")}
                {tested && (
                    <line
                        x1={x + 5 + testWidth - 6}
                        y1={y - 5}
                        x2={x + 5 + testWidth - 6}
                        y2={y + 5}
                        stroke={palette.muted}
                        strokeWidth={0.8}
                    />
                )}
                {words(x + 5 + testWidth, y, value.model, palette.model, "start", true)}
            </g>,
        );
    }
    return <>{badges}</>;
}

/** What's needed to work on the drawing: outlines around what's selected, its handles, and ports to draw lines from. */
function Handles({
    drawing,
    paths,
    selection,
    editable,
    palette,
    zoom,
    ports,
}: {
    drawing: Drawing;
    paths: Map<string, Point[]>;
    selection: ReadonlySet<string>;
    editable: boolean;
    palette: Palette;
    zoom: number;
    ports: ReadonlySet<string> | "all";
}) {
    const size = 7 / zoom;
    const handles: ReactNode[] = [];
    for (const part of drawing.parts) {
        if (!selection.has(part.id)) {
            continue;
        }
        const box = grow(boxOf(part, drawing), 4);
        handles.push(
            <rect
                key={`box-${part.id}`}
                x={box.x0}
                y={box.y0}
                width={box.x1 - box.x0}
                height={box.y1 - box.y0}
                rx={3}
                fill="none"
                stroke={palette.select}
                strokeWidth={1.2 / zoom}
                strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                pointerEvents="none"
            />,
        );
        const outline = boxOf(part, drawing);
        if (!editable) {
            continue;
        }
        if (kindOf(part.kind).resizable && selection.size === 1) {
            // A box, a region, a text block: dragged to a width and height.
            handles.push(
                <rect
                    key={`resize-${part.id}`}
                    x={outline.x1 - size / 2}
                    y={outline.y1 - size / 2}
                    width={size}
                    height={size}
                    fill={palette.paper}
                    stroke={palette.select}
                    strokeWidth={1.5 / zoom}
                    data-hit={`resize:${part.id}`}
                    className="piper-resize"
                />,
            );
        } else if (kindOf(part.kind).stretch && selection.size === 1) {
            // A tank, a manifold: stretched wider or taller by its sides and its corners, each handle just outside
            // it, clear of the ports on its sides (a tank's top, a manifold's ends).
            const [x0, y0, x1, y1] = kindOf(part.kind).box(part, drawing);
            for (const sx of [-1, 0, 1] as const) {
                for (const sy of [-1, 0, 1] as const) {
                    if (sx === 0 && sy === 0) {
                        continue;
                    }
                    const edge = toWorld(part, {
                        x: sx < 0 ? x0 : sx > 0 ? x1 : (x0 + x1) / 2,
                        y: sy < 0 ? y0 : sy > 0 ? y1 : (y0 + y1) / 2,
                    });
                    const way = toWorld({ x: 0, y: 0, rotation: part.rotation, flip: part.flip }, { x: sx, y: sy });
                    const out = 10 / zoom; // past a port's ring and the handle's own half
                    const at = { x: edge.x + way.x * out, y: edge.y + way.y * out };
                    const cursor =
                        Math.abs(way.x) < 1e-6
                            ? "ns"
                            : Math.abs(way.y) < 1e-6
                              ? "ew"
                              : way.x * way.y > 0
                                ? "nwse"
                                : "nesw";
                    handles.push(
                        <rect
                            key={`stretch-${part.id}-${sx}-${sy}`}
                            x={at.x - size / 2}
                            y={at.y - size / 2}
                            width={size}
                            height={size}
                            fill={palette.paper}
                            stroke={palette.select}
                            strokeWidth={1.5 / zoom}
                            data-hit={`stretch:${part.id}:${sx}:${sy}`}
                            data-stretch={`${sx} ${sy}`}
                            className={`piper-stretch piper-stretch-${cursor}`}
                        >
                            <title>Drag to stretch it</title>
                        </rect>,
                    );
                }
            }
        } else if (scalable(part) && selection.size === 1) {
            // Any other part: dragged bigger or smaller, from half its size to double.
            handles.push(
                <circle
                    key={`scale-${part.id}`}
                    cx={box.x1}
                    cy={box.y1}
                    r={size / 2}
                    fill={palette.paper}
                    stroke={palette.select}
                    strokeWidth={1.5 / zoom}
                    data-hit={`scale:${part.id}`}
                    className="piper-resize"
                >
                    <title>Drag to make it bigger or smaller</title>
                </circle>,
            );
        }
    }
    for (const line of drawing.lines) {
        if (!editable || !selection.has(line.id) || selection.size > 1) {
            continue;
        }
        const path = paths.get(line.id) ?? [];
        for (const segment of segmentsOf(path)) {
            const level = Math.abs(segment.a.y - segment.b.y) < 1e-6;
            handles.push(
                <rect
                    key={`segment-${line.id}-${segment.index}`}
                    x={(segment.a.x + segment.b.x) / 2 - size / 2}
                    y={(segment.a.y + segment.b.y) / 2 - size / 2}
                    width={size}
                    height={size}
                    rx={size / 4}
                    fill={palette.select}
                    data-hit={`segment:${line.id}:${segment.index}`}
                    className={level ? "piper-segment-level" : "piper-segment-upright"}
                />,
            );
        }
        const ends: ["from" | "to", Point | undefined][] = [
            ["from", path[0]],
            ["to", path[path.length - 1]],
        ];
        for (const [end, at] of ends) {
            if (at) {
                handles.push(
                    <circle
                        key={`end-${line.id}-${end}`}
                        cx={at.x}
                        cy={at.y}
                        r={size * 0.7}
                        fill={palette.paper}
                        stroke={palette.select}
                        strokeWidth={1.6 / zoom}
                        data-hit={`end:${line.id}:${end}`}
                        className="piper-end"
                    />,
                );
            }
        }
    }
    const showing = ports === "all" ? drawing.parts : drawing.parts.filter((part) => ports.has(part.id));
    for (const part of showing) {
        for (const port of portsOf(part)) {
            handles.push(
                <circle
                    key={`port-${part.id}-${port.id}`}
                    cx={port.at.x}
                    cy={port.at.y}
                    r={4.5 / zoom}
                    fill={palette.paper}
                    stroke={palette.select}
                    strokeWidth={1.5 / zoom}
                    data-hit={`port:${part.id}:${port.id}`}
                    className="piper-port"
                />,
            );
        }
    }
    return <>{handles}</>;
}
