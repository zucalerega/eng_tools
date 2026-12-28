import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { brief } from "./sweeps";

// The sweep viewer's plots (SweepViewer.tsx), drawn as SVG in the site's colors: lines (a result against a setting, or
// against time), a filled map (a result against two settings), and bars (what each setting does to a result). Every value
// comes in the unit it's shown in. Pointing at a plot reads the run nearest, and a click picks it out; the arrow keys go
// from run to run. SweepViewer has the same numbers as a table.

export interface AxisText {
    label: string;
    unit: string;
}

/** Something under the pointer, said beside it. */
interface Tip {
    x: number;
    y: number;
    lines: string[];
}

const WIDTH = 640; // until it's measured
const HEIGHT = 340;
const EDGE = { left: 64, right: 18, top: 14, bottom: 44 };
const NEAR = 56; // px: how far from a run the pointer still reads it

/** Round numbers to mark an axis at, about `count` of them, from low to high. */
export function ticksOf(low: number, high: number, count = 6): number[] {
    if (!(high > low)) {
        return [low];
    }
    const rough = (high - low) / count;
    const size = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((one) => one * size).find((one) => one >= rough) ?? 10 * size;
    const first = Math.ceil(low / step - 1e-9);
    const last = Math.floor(high / step + 1e-9);
    return Array.from({ length: last - first + 1 }, (_, at) => Number(((first + at) * step).toPrecision(12)));
}

/** What an axis covers: its values, with a little room; a flat one, as much around it as shows it's flat. */
export function rangeOf(values: readonly number[], room = 0.06): [number, number] {
    let [low, high] = [Infinity, -Infinity];
    for (const one of values) {
        low = Math.min(low, one);
        high = Math.max(high, one);
    }
    if (!Number.isFinite(low)) {
        return [0, 1];
    }
    const size = Math.max(Math.abs(low), Math.abs(high));
    const span = high - low;
    if (span <= 1e-4 * size || span === 0) {
        const around = size === 0 ? 1 : 0.02 * size;
        return [(low + high) / 2 - around, (low + high) / 2 + around];
    }
    return [low - span * room, high + span * room];
}

/** A color from the start of the plots' scale (0) to its end (1): the page's theme says which colors those are. */
export const scaleColor = (share: number): string =>
    `color-mix(in oklab, var(--ff-scale-high) ${(100 * Math.min(1, Math.max(0, share))).toFixed(1)}%, var(--ff-scale-low))`;

/** A plot's box, as wide and as tall as its place is. */
function usePlotSize() {
    const box = useRef<HTMLDivElement>(null);
    const [size, setSize] = useState({ width: WIDTH, height: HEIGHT });
    useEffect(() => {
        const element = box.current;
        if (!element || typeof ResizeObserver === "undefined") {
            return;
        }
        const observer = new ResizeObserver(() => {
            const { clientWidth, clientHeight } = element;
            if (clientWidth > 0 && clientHeight > 0) {
                setSize({ width: clientWidth, height: clientHeight });
            }
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    return { box, ...size };
}

function TipBox({ tip, width }: { tip: Tip | null; width: number }) {
    if (!tip) {
        return null;
    }
    const right = tip.x > width * 0.6;
    return (
        <div
            className="ff-plot-tip"
            role="status"
            style={{ top: tip.y, ...(right ? { right: width - tip.x + 14 } : { left: tip.x + 14 }) }}
        >
            {tip.lines.map((line, at) => (
                <div key={at}>{at === 0 ? <strong>{line}</strong> : line}</div>
            ))}
        </div>
    );
}

const titled = ({ label, unit }: AxisText) => (unit ? `${label} (${unit})` : label);

/** The frame both axes make: their lines, their numbers, and their names. */
function Axes({
    width,
    height,
    x,
    y,
    toX,
    toY,
    xTicks,
    yTicks,
    grid = true,
}: {
    width: number;
    height: number;
    x: AxisText;
    y: AxisText;
    toX: (value: number) => number;
    toY: (value: number) => number;
    xTicks: number[];
    yTicks: number[];
    grid?: boolean;
}) {
    const bottom = height - EDGE.bottom;
    return (
        <g className="ff-plot-axes">
            {yTicks.map((one) => (
                <g key={one}>
                    {grid && <line x1={EDGE.left} x2={width - EDGE.right} y1={toY(one)} y2={toY(one)} />}
                    <text x={EDGE.left - 8} y={toY(one)} dy="0.32em" textAnchor="end">
                        {brief(one)}
                    </text>
                </g>
            ))}
            <line className="ff-plot-base" x1={EDGE.left} x2={width - EDGE.right} y1={bottom} y2={bottom} />
            {xTicks.map((one) => (
                <g key={one}>
                    <line className="ff-plot-base" x1={toX(one)} x2={toX(one)} y1={bottom} y2={bottom + 4} />
                    <text x={toX(one)} y={bottom + 17} textAnchor="middle">
                        {brief(one)}
                    </text>
                </g>
            ))}
            <text className="ff-plot-name" x={(EDGE.left + width - EDGE.right) / 2} y={height - 8} textAnchor="middle">
                {titled(x)}
            </text>
            <text
                className="ff-plot-name"
                transform={`translate(14 ${(EDGE.top + bottom) / 2}) rotate(-90)`}
                textAnchor="middle"
            >
                {titled(y)}
            </text>
        </g>
    );
}

/** One line of a plot: its points, each of a run (the sweep's point it is). */
export interface PlotLine {
    id: string;
    points: { x: number; y: number | null; run: number }[];
    color: string;
    label?: string;
}

export function LinePlot({
    name,
    x,
    y,
    lines,
    dots,
    straight,
    now,
    failed = [],
    picked,
    runs,
    tipOf,
    onPick,
}: {
    name: string; // what it's a plot of, as it's read aloud
    x: AxisText;
    y: AxisText;
    lines: PlotLine[];
    dots: boolean; // each point is a run of its own, marked
    straight?: { x: number; y: number; slope: number } | null; // the slope where the network is, dashed
    now?: number | null; // where the network is
    failed?: { x: number; run: number }[]; // runs with nothing to plot
    picked: number | null;
    runs: number[]; // the runs in the order the arrow keys go through them
    tipOf: (run: number, x: number, y: number) => string[];
    onPick: (run: number | null) => void;
}) {
    const { box, width, height } = usePlotSize();
    const [tip, setTip] = useState<(Tip & { run: number }) | null>(null);
    const all = lines.flatMap((line) => line.points);
    const real = all.flatMap((one) => (one.y === null ? [] : [one.y]));
    const [xLow, xHigh] = rangeOf([...all.map((one) => one.x), ...failed.map((one) => one.x)], dots ? 0.04 : 0);
    const [yLow, yHigh] = rangeOf(real);
    const toX = (value: number) => EDGE.left + ((value - xLow) / (xHigh - xLow)) * (width - EDGE.left - EDGE.right);
    const toY = (value: number) =>
        height - EDGE.bottom - ((value - yLow) / (yHigh - yLow)) * (height - EDGE.top - EDGE.bottom);
    const pathOf = (line: PlotLine) => {
        let path = "";
        let on = false;
        for (const one of line.points) {
            if (one.y === null) {
                on = false;
            } else {
                path += `${on ? "L" : "M"}${toX(one.x).toFixed(1)} ${toY(one.y).toFixed(1)}`;
                on = true;
            }
        }
        return path;
    };
    const nearest = (event: PointerEvent<SVGSVGElement>) => {
        const frame = event.currentTarget.getBoundingClientRect();
        const at = { x: event.clientX - frame.left, y: event.clientY - frame.top };
        let best: { run: number; x: number; y: number; off: number } | null = null;
        for (const one of all) {
            if (one.y !== null) {
                const off = Math.hypot(toX(one.x) - at.x, toY(one.y) - at.y);
                if (off < (best?.off ?? NEAR)) {
                    best = { run: one.run, x: one.x, y: one.y, off };
                }
            }
        }
        return best;
    };
    const hover = (event: PointerEvent<SVGSVGElement>) => {
        const best = nearest(event);
        setTip(
            best && {
                x: toX(best.x),
                y: toY(best.y),
                run: best.run,
                lines: tipOf(best.run, best.x, best.y),
            },
        );
    };
    const lit = tip?.run ?? picked;
    const clip = `ff-clip-${name.replace(/\W+/g, "-")}`;
    const bottom = height - EDGE.bottom;
    return (
        <div className="ff-plot" ref={box}>
            <svg
                width={width}
                height={height}
                role="group"
                aria-label={name}
                tabIndex={0}
                onPointerMove={hover}
                onPointerLeave={() => setTip(null)}
                onClick={(event) => {
                    const best = nearest(event as unknown as PointerEvent<SVGSVGElement>);
                    onPick(best?.run ?? null);
                }}
                onKeyDown={(event) => stepRuns(event, runs, picked, onPick)}
            >
                <defs>
                    <clipPath id={clip}>
                        <rect
                            x={EDGE.left}
                            y={0}
                            width={Math.max(0, width - EDGE.left - EDGE.right + 8)}
                            height={bottom}
                        />
                    </clipPath>
                </defs>
                <Axes
                    {...{ width, height, x, y, toX, toY }}
                    xTicks={ticksOf(xLow, xHigh, Math.max(3, Math.floor(width / 90)))}
                    yTicks={ticksOf(yLow, yHigh, Math.max(3, Math.floor(height / 60)))}
                />
                {now != null && now >= xLow && now <= xHigh && (
                    <g className="ff-plot-now">
                        <line x1={toX(now)} x2={toX(now)} y1={EDGE.top} y2={bottom} />
                        <text x={toX(now) + 5} y={EDGE.top + 9}>
                            now
                        </text>
                    </g>
                )}
                <g clipPath={`url(#${clip})`}>
                    {straight && (
                        <line
                            className="ff-plot-straight"
                            x1={toX(xLow)}
                            x2={toX(xHigh)}
                            y1={toY(straight.y + straight.slope * (xLow - straight.x))}
                            y2={toY(straight.y + straight.slope * (xHigh - straight.x))}
                        />
                    )}
                    {lines.map((line) => {
                        const mine = !dots && line.points[0]?.run === lit;
                        return (
                            <path
                                key={line.id}
                                className={`ff-plot-line${mine ? " ff-plot-lit" : ""}`}
                                d={pathOf(line)}
                                style={{ stroke: line.color }}
                            />
                        );
                    })}
                    {/* The one read or picked, over the others. */}
                    {!dots &&
                        lines
                            .filter((line) => line.points[0]?.run === lit)
                            .map((line) => (
                                <path key={line.id} className="ff-plot-line ff-plot-over" d={pathOf(line)} />
                            ))}
                </g>
                {dots &&
                    lines.flatMap((line) =>
                        line.points.map(
                            (one) =>
                                one.y !== null && (
                                    <circle
                                        key={`${line.id}:${one.run}`}
                                        className={`ff-plot-dot${one.run === lit ? " ff-plot-lit" : ""}`}
                                        style={{ fill: line.color }}
                                        cx={toX(one.x)}
                                        cy={toY(one.y)}
                                        r={one.run === lit ? 6.5 : 4.5}
                                        role="button"
                                        aria-label={tipOf(one.run, one.x, one.y).join(", ")}
                                        aria-pressed={one.run === picked}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            onPick(one.run);
                                        }}
                                    />
                                ),
                        ),
                    )}
                {failed.map((one) => (
                    <FailedMark
                        key={one.run}
                        x={toX(one.x)}
                        y={bottom - 9}
                        picked={one.run === picked}
                        label={tipOf(one.run, one.x, Number.NaN).join(", ")}
                        onPick={() => onPick(one.run)}
                    />
                ))}
                {tip && !dots && <circle className="ff-plot-dot ff-plot-lit" cx={tip.x} cy={tip.y} r={5} />}
            </svg>
            <TipBox tip={tip} width={width} />
        </div>
    );
}

/** A run that failed: a cross where it'd be. */
function FailedMark({
    x,
    y,
    picked,
    label,
    onPick,
}: {
    x: number;
    y: number;
    picked: boolean;
    label: string;
    onPick: () => void;
}) {
    return (
        <g
            className={`ff-plot-failed${picked ? " ff-plot-lit" : ""}`}
            transform={`translate(${x} ${y})`}
            role="button"
            aria-label={label}
            onClick={(event) => {
                event.stopPropagation();
                onPick();
            }}
        >
            <title>{label}</title>
            <circle r={12} />
            <path d="M-4 -4L4 4M4 -4L-4 4" />
        </g>
    );
}

function stepRuns(event: KeyboardEvent, runs: number[], picked: number | null, onPick: (run: number | null) => void) {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (by !== undefined && runs.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        const at = picked === null ? -1 : runs.indexOf(picked);
        onPick(runs[at < 0 ? (by > 0 ? 0 : runs.length - 1) : Math.min(runs.length - 1, Math.max(0, at + by))]!);
    } else if (event.key === "Escape") {
        event.stopPropagation();
        onPick(null);
    }
}

// --- the map -------------------------------------------------------------------------------------------------------

interface Corner {
    x: number;
    y: number;
    z: number;
}

/** The part of a shape whose z is on one side of a level, z running straight between its corners. */
function cut(shape: Corner[], level: number, above: boolean): Corner[] {
    const inside = (one: Corner) => (above ? one.z >= level : one.z <= level);
    return shape.flatMap((one, at) => {
        const next = shape[(at + 1) % shape.length]!;
        const kept = inside(one) ? [one] : [];
        if (inside(one) !== inside(next)) {
            const share = (level - one.z) / (next.z - one.z);
            kept.push({ x: one.x + (next.x - one.x) * share, y: one.y + (next.y - one.y) * share, z: level });
        }
        return kept;
    });
}

/** A grid's cells as the shapes between each two levels: each cell in four triangles, around its middle. A cell with a
 * corner that has no value is left out. */
export function bandsOf(
    xs: readonly number[],
    ys: readonly number[],
    z: (column: number, row: number) => number | null,
    levels: readonly number[],
): { band: number; shape: Corner[] }[] {
    const found: { band: number; shape: Corner[] }[] = [];
    for (let column = 0; column + 1 < xs.length; column++) {
        for (let row = 0; row + 1 < ys.length; row++) {
            const corners = [
                [column, row],
                [column + 1, row],
                [column + 1, row + 1],
                [column, row + 1],
            ].flatMap(([c, r]) => {
                const value = z(c!, r!);
                return value === null ? [] : [{ x: xs[c!]!, y: ys[r!]!, z: value }];
            });
            if (corners.length < 4) {
                continue;
            }
            const mean = (key: keyof Corner) => corners.reduce((sum, one) => sum + one[key], 0) / 4;
            const middle = { x: mean("x"), y: mean("y"), z: mean("z") };
            corners.forEach((corner, at) => {
                const triangle = [corner, corners[(at + 1) % 4]!, middle];
                for (let band = 0; band + 1 < levels.length; band++) {
                    const shape = cut(cut(triangle, levels[band]!, true), levels[band + 1]!, false);
                    if (shape.length > 2) {
                        found.push({ band, shape });
                    }
                }
            });
        }
    }
    return found;
}

/** The levels a map's colors change at: round ones, from under its lowest to over its highest. */
export function levelsOf(values: readonly number[]): number[] {
    const [low, high] = rangeOf(values, 0);
    const inside = ticksOf(low, high, 8);
    const step = inside.length > 1 ? inside[1]! - inside[0]! : high - low;
    const levels = [...inside];
    if (levels[0]! > low) {
        levels.unshift(Number((levels[0]! - step).toPrecision(12)));
    }
    if (levels.at(-1)! < high) {
        levels.push(Number((levels.at(-1)! + step).toPrecision(12)));
    }
    return levels;
}

export function MapPlot({
    name,
    x,
    y,
    z,
    xs,
    ys,
    runAt,
    valueOf,
    failed,
    now,
    picked,
    tipOf,
    onPick,
}: {
    name: string;
    x: AxisText;
    y: AxisText;
    z: AxisText; // the result, by color
    xs: number[];
    ys: number[];
    runAt: (column: number, row: number) => number; // the sweep's point there
    valueOf: (run: number) => number | null; // its result: null, none (yet)
    failed: (run: number) => boolean;
    now: { x: number; y: number };
    picked: number | null;
    tipOf: (run: number) => string[];
    onPick: (run: number | null) => void;
}) {
    const { box, width, height } = usePlotSize();
    const [tip, setTip] = useState<(Tip & { run: number }) | null>(null);
    const legend = 64;
    const cells = xs.flatMap((_, column) => ys.map((__, row) => ({ column, row, run: runAt(column, row) })));
    const values = cells.flatMap(({ run }) => valueOf(run) ?? []);
    const levels = levelsOf(values);
    const [low, high] = [levels[0]!, levels.at(-1)!];
    const [xLow, xHigh] = rangeOf(xs, 0.03);
    const [yLow, yHigh] = rangeOf(ys, 0.04);
    const right = width - EDGE.right - legend;
    const toX = (value: number) => EDGE.left + ((value - xLow) / (xHigh - xLow)) * (right - EDGE.left);
    const toY = (value: number) =>
        height - EDGE.bottom - ((value - yLow) / (yHigh - yLow)) * (height - EDGE.top - EDGE.bottom);
    const bandColor = (band: number) => scaleColor((band + 0.5) / (levels.length - 1));
    const bandAt = (value: number) =>
        Math.min(levels.length - 2, Math.max(0, levels.filter((one) => one <= value).length - 1));
    const shapes = bandsOf(xs, ys, (column, row) => valueOf(runAt(column, row)), levels);
    const lit = tip?.run ?? picked;
    const bottom = height - EDGE.bottom;
    const tall = bottom - EDGE.top;
    const inside = (value: number, from: number, to: number) => value >= from && value <= to;
    return (
        <div className="ff-plot" ref={box}>
            <svg
                width={width}
                height={height}
                role="group"
                aria-label={name}
                tabIndex={0}
                onPointerLeave={() => setTip(null)}
                onClick={() => onPick(null)}
                onKeyDown={(event) =>
                    stepRuns(
                        event,
                        cells.map((one) => one.run),
                        picked,
                        onPick,
                    )
                }
            >
                <Axes
                    {...{ height, x, y, toX, toY }}
                    width={right + EDGE.right}
                    xTicks={ticksOf(xLow, xHigh, Math.max(3, Math.floor((right - EDGE.left) / 90)))}
                    yTicks={ticksOf(yLow, yHigh, Math.max(3, Math.floor(height / 60)))}
                    grid={false}
                />
                <g className="ff-map-bands">
                    {shapes.map((one, at) => (
                        <path
                            key={at}
                            d={`M${one.shape.map((corner) => `${toX(corner.x).toFixed(1)} ${toY(corner.y).toFixed(1)}`).join("L")}Z`}
                            style={{ fill: bandColor(one.band), stroke: bandColor(one.band) }}
                        />
                    ))}
                </g>
                <g className="ff-plot-now">
                    {inside(now.x, xLow, xHigh) && <line x1={toX(now.x)} x2={toX(now.x)} y1={EDGE.top} y2={bottom} />}
                    {inside(now.y, yLow, yHigh) && <line x1={EDGE.left} x2={right} y1={toY(now.y)} y2={toY(now.y)} />}
                    {inside(now.x, xLow, xHigh) && (
                        <text x={toX(now.x) + 4} y={EDGE.top - 3}>
                            now
                        </text>
                    )}
                </g>
                {cells.map(({ column, row, run }) => {
                    const [cx, cy] = [toX(xs[column]!), toY(ys[row]!)];
                    const value = valueOf(run);
                    if (failed(run)) {
                        return (
                            <FailedMark
                                key={run}
                                x={cx}
                                y={cy}
                                picked={run === picked}
                                label={tipOf(run).join(", ")}
                                onPick={() => onPick(run)}
                            />
                        );
                    }
                    return (
                        value !== null && (
                            <g
                                key={run}
                                role="button"
                                aria-label={tipOf(run).join(", ")}
                                aria-pressed={run === picked}
                                onPointerEnter={() => setTip({ x: cx, y: cy, run, lines: tipOf(run) })}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onPick(run);
                                }}
                            >
                                <circle className="ff-map-hit" cx={cx} cy={cy} r={13} />
                                <circle
                                    className={`ff-map-dot${run === lit ? " ff-plot-lit" : ""}`}
                                    style={{ fill: bandColor(bandAt(value)) }}
                                    cx={cx}
                                    cy={cy}
                                    r={run === lit ? 6.5 : 3.5}
                                />
                            </g>
                        )
                    );
                })}
                {values.length > 0 && (
                    <g className="ff-plot-axes" transform={`translate(${right + 16} ${EDGE.top})`}>
                        {levels.slice(0, -1).map((one, band) => (
                            <rect
                                key={one}
                                width={12}
                                height={tall / (levels.length - 1) + 0.5}
                                y={tall * (1 - (band + 1) / (levels.length - 1))}
                                style={{ fill: bandColor(band) }}
                            />
                        ))}
                        {levels.map((one) => (
                            <text key={one} x={17} y={tall * (1 - (one - low) / (high - low))} dy="0.32em">
                                {brief(one)}
                            </text>
                        ))}
                    </g>
                )}
            </svg>
            <TipBox tip={tip} width={width} />
            <span className="visually-hidden">{`${titled(z)}, by color`}</span>
        </div>
    );
}

// --- bars ----------------------------------------------------------------------------------------------------------

export interface Bar {
    id: string;
    label: string;
    value: number; // %, or how long it is of the longest where text says it
    text?: string; // its value as said, where it has no %
    note: ReactNode; // after its value: that its slope isn't straight there
    tip: string;
    lit: boolean; // its part's selected
}

/** What each setting does to a result, the most first: how much of itself it moves for 1% more of the setting. */
export function BarPlot({ name, bars, onPick }: { name: string; bars: Bar[]; onPick: (id: string) => void }) {
    const most = Math.max(...bars.map((one) => Math.abs(one.value)), 1e-12);
    return (
        <ul className="ff-bars" aria-label={name}>
            {bars.map((one) => (
                <li key={one.id}>
                    <button
                        type="button"
                        className={`ff-bar${one.lit ? " ff-bar-lit" : ""}`}
                        aria-pressed={one.lit}
                        title={one.tip}
                        onClick={() => onPick(one.id)}
                    >
                        <span className="ff-bar-name">{one.label}</span>
                        <span className="ff-bar-track" aria-hidden="true">
                            <span
                                className={one.value < 0 ? "ff-bar-down" : "ff-bar-up"}
                                style={{
                                    width: `${(50 * Math.abs(one.value)) / most}%`,
                                    ...(one.value < 0 ? { right: "50%" } : { left: "50%" }),
                                }}
                            />
                        </span>
                        <span className="ff-bar-value">
                            {one.text ?? `${one.value > 0 ? "+" : ""}${brief(one.value, 3)}%`}
                            {one.note}
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    );
}
