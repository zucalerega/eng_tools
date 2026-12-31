import { useState, type PointerEvent } from "react";
import { formatNumber, type UnitSystem } from "./calc/units";
import { propertyUnit } from "./cards";
import { curveOf, stressAt, ticksTo } from "./curves";
import { METRICS, type Quality } from "./fea/mesh";
import type { MaterialProperties } from "./model";

// Yansys's graphs: materials' stress and strain, and how many of a mesh's elements are how good.

const EDGE = { top: 12, right: 14, bottom: 34, left: 54 };

function Axes({
    width,
    height,
    x,
    y,
    across,
    up,
}: {
    width: number;
    height: number;
    x: { label: string; ticks: number[] };
    y: { label: string; ticks: number[] };
    across: (value: number) => number;
    up: (value: number) => number;
}) {
    return (
        <g className="yy-axes">
            {y.ticks.map((tick) => (
                <g key={tick}>
                    <line x1={EDGE.left} x2={width - EDGE.right} y1={up(tick)} y2={up(tick)} data-zero={tick === 0} />
                    <text x={EDGE.left - 6} y={up(tick)} textAnchor="end" dominantBaseline="central">
                        {tick.toLocaleString("en-US")}
                    </text>
                </g>
            ))}
            {x.ticks.map((tick) => (
                <text key={tick} x={across(tick)} y={height - EDGE.bottom + 14} textAnchor="middle">
                    {tick.toLocaleString("en-US")}
                </text>
            ))}
            <text x={(EDGE.left + width - EDGE.right) / 2} y={height - 4} textAnchor="middle">
                {x.label}
            </text>
            <text transform={`translate(10 ${(EDGE.top + height - EDGE.bottom) / 2}) rotate(-90)`} textAnchor="middle">
                {y.label}
            </text>
        </g>
    );
}

export const MOST_CURVES = 4; // as many as can be told apart

/** Stress against strain: the whole of each material's curve, or its start, where a solve is. */
export function StressStrain({
    materials,
    units,
    width = 296,
    height = 210,
}: {
    materials: { name: string; properties: MaterialProperties }[];
    units: UnitSystem;
    width?: number;
    height?: number;
}) {
    const [elastic, setElastic] = useState(false);
    const [at, setAt] = useState<number | null>(null); // the strain under the mouse, %
    const unit = propertyUnit("yield_strength", { units });
    const all = materials.slice(0, MOST_CURVES).flatMap((one, i) => {
        const curve = curveOf(one.properties);
        return curve ? [{ ...one, curve, slot: i + 1 }] : [];
    });
    if (!all.length) return <p className="muted">No yield strength to graph</p>;
    const approximate = all.some(({ curve }) => curve.approximate);
    const furthest = Math.max(
        ...all.map(({ curve }) => (elastic ? 2 * curve.marks[0]!.strain : curve.points.at(-1)![0])),
    );
    const highest = Math.max(
        ...all.map(({ curve }) => (stressAt(curve, furthest) ?? curve.points.at(-1)![1]) / unit.scale),
    );
    const [x, y] = [ticksTo(furthest * 100, width > 500 ? 8 : 5), ticksTo(highest)];
    const [right, top] = [Math.min(x.at(-1)!, furthest * 105), Math.max(y.at(-1)!, highest)];
    const across = (strain: number) => EDGE.left + (strain / right) * (width - EDGE.left - EDGE.right);
    const up = (stress: number) => height - EDGE.bottom - (stress / top) * (height - EDGE.top - EDGE.bottom);
    const path = (points: [number, number][]) =>
        points
            .map(([strain, stress], i) => `${i ? "L" : "M"}${across(strain * 100)} ${up(stress / unit.scale)}`)
            .join("");
    const over = (event: PointerEvent<SVGRectElement>) => {
        const { left, width: wide } = event.currentTarget.getBoundingClientRect();
        setAt(((event.clientX - left) / wide) * right);
    };
    const read = at === null ? [] : all.map((one) => ({ ...one, stress: stressAt(one.curve, at / 100) }));
    return (
        <figure className="yy-chart">
            <figcaption>
                <strong>Stress–strain</strong>
                {approximate && (
                    <select
                        aria-label="Strain range"
                        value={elastic ? "elastic" : "all"}
                        onChange={(event) => setElastic(event.target.value === "elastic")}
                    >
                        <option value="all">To failure</option>
                        <option value="elastic">Near yield</option>
                    </select>
                )}
            </figcaption>
            <svg
                viewBox={`0 0 ${width} ${height}`}
                role="img"
                aria-label={all
                    .map(
                        ({ name, curve }) =>
                            `${name}: ${curve.marks.map((mark) => `${mark.label.toLowerCase()} ${formatNumber(mark.stress / unit.scale, 4)} ${unit.symbol}`).join(", ")}`,
                    )
                    .join("; ")}
            >
                <Axes
                    {...{ width, height, across, up }}
                    x={{ label: "Strain (%)", ticks: x.filter((tick) => tick <= right) }}
                    y={{ label: `Stress (${unit.symbol})`, ticks: y }}
                />
                <clipPath id="yy-plot">
                    <rect
                        x={EDGE.left}
                        y={0}
                        width={width - EDGE.left - EDGE.right + 6}
                        height={height - EDGE.bottom + 1}
                    />
                </clipPath>
                <g clipPath="url(#yy-plot)">
                    {all.map(({ name, curve, slot }) => (
                        <path key={name} className={`yy-line yy-series-${slot}`} d={path(curve.points)} />
                    ))}
                    {all.flatMap(({ name, curve, slot }) =>
                        curve.marks.map((mark) => (
                            <circle
                                key={`${name} ${mark.label}`}
                                className={`yy-dot yy-series-${slot}`}
                                cx={across(mark.strain * 100)}
                                cy={up(mark.stress / unit.scale)}
                                r={4}
                            />
                        )),
                    )}
                </g>
                {all.length === 1 &&
                    all[0]!.curve.marks
                        .filter((mark) => mark.strain * 100 <= right)
                        .map((mark) => {
                            const last = mark.label === "Ultimate";
                            return (
                                <text
                                    key={mark.label}
                                    className="yy-mark-label"
                                    x={across(mark.strain * 100) + (last ? 0 : 8)}
                                    y={up(mark.stress / unit.scale) + 16}
                                    textAnchor={last || across(mark.strain * 100) > 0.7 * width ? "end" : "start"}
                                >
                                    {mark.label} {formatNumber(mark.stress / unit.scale, 4)}
                                </text>
                            );
                        })}
                {at !== null && (
                    <line
                        className="yy-cross"
                        x1={across(at)}
                        x2={across(at)}
                        y1={EDGE.top}
                        y2={height - EDGE.bottom}
                    />
                )}
                <rect
                    x={EDGE.left}
                    y={EDGE.top}
                    width={width - EDGE.left - EDGE.right}
                    height={height - EDGE.top - EDGE.bottom}
                    fill="transparent"
                    onPointerMove={over}
                    onPointerLeave={() => setAt(null)}
                />
            </svg>
            {at !== null ? (
                <p className="yy-chart-read">
                    {formatNumber(at, 3)}%:{" "}
                    {read
                        .map(
                            ({ name, stress }) =>
                                `${all.length > 1 ? `${name} ` : ""}${stress === null ? "–" : `${formatNumber(stress / unit.scale, 4)} ${unit.symbol}`}`,
                        )
                        .join(", ")}
                </p>
            ) : (
                <p className="yy-chart-read">
                    {approximate ? "Ramberg–Osgood approximation" : "Linear elastic, to yield"}
                </p>
            )}
            {all.length > 1 && (
                <ul className="yy-chart-key">
                    {all.map(({ name, slot }) => (
                        <li key={name}>
                            <span className={`yy-series-${slot}`} /> {name}
                        </li>
                    ))}
                </ul>
            )}
        </figure>
    );
}

const BINS = 10;
const show = (value: number) => (value >= 100 ? value.toFixed(0) : value.toFixed(2));

/** How many of the mesh's elements are how good: a click on a bar picks its elements out. */
export function QualityChart({
    quality,
    picked,
    onPick,
}: {
    quality: Quality;
    picked: ReadonlySet<number>;
    onPick: (elements: number[]) => void;
}) {
    const [over, setOver] = useState<number | null>(null);
    const [width, height] = [296, 170];
    const { metric, of } = quality;
    // The ones out of 1 are shown out of 1; the others start at 1, their best.
    const [low, high] = metric === "quality" || metric === "skewness" ? [0, 1] : [1, Math.max(quality.max, 1.0001)];
    const bins: number[][] = Array.from({ length: BINS }, () => []);
    of.forEach((value, element) => {
        const bin = Math.floor(((value - low) / (high - low)) * BINS);
        bins[Math.min(BINS - 1, Math.max(0, bin))]!.push(element);
    });
    const ticks = ticksTo(Math.max(...bins.map((bin) => bin.length)), 4).filter(Number.isInteger);
    const wide = (width - EDGE.left - EDGE.right) / BINS;
    const across = (value: number) => EDGE.left + ((value - low) / (high - low)) * wide * BINS;
    const up = (count: number) => height - EDGE.bottom - (count / ticks.at(-1)!) * (height - EDGE.top - EDGE.bottom);
    const edge = (i: number) => low + ((high - low) * i) / BINS;
    const { label } = METRICS[metric];
    const xs = [0, 1, 2, 3, 4, 5].map((i) => edge(2 * i));
    return (
        <figure className="yy-chart">
            <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`${label} of the mesh's elements`}>
                <Axes
                    {...{ width, height, across, up }}
                    x={{ label, ticks: xs.map((one) => Number(one.toPrecision(3))) }}
                    y={{ label: "Elements", ticks }}
                />
                {bins.map((bin, i) => {
                    const top = bin.length ? Math.min(up(bin.length), up(0) - 2) : up(0);
                    const round = Math.min(3, up(0) - top);
                    const [x0, x1] = [EDGE.left + i * wide + 1, EDGE.left + (i + 1) * wide - 1];
                    const lit = bin.length > 0 && picked.size === bin.length && picked.has(bin[0]!);
                    return (
                        <g
                            key={i}
                            role="button"
                            tabIndex={bin.length ? 0 : -1}
                            aria-pressed={lit}
                            aria-label={`${show(edge(i))} to ${show(edge(i + 1))}: ${bin.length.toLocaleString("en-US")} elements`}
                            onClick={() => onPick(lit ? [] : bin)}
                            onKeyDown={(event) => event.key === "Enter" && onPick(lit ? [] : bin)}
                            onPointerEnter={() => setOver(i)}
                            onPointerLeave={() => setOver(null)}
                        >
                            <path
                                className="yy-bar"
                                data-lit={lit || undefined}
                                d={`M${x0} ${up(0)}V${top + round}q0 ${-round} ${round} ${-round}H${x1 - round}q${round} 0 ${round} ${round}V${up(0)}Z`}
                            />
                            <rect
                                x={x0 - 1}
                                y={EDGE.top}
                                width={wide}
                                height={height - EDGE.top - EDGE.bottom}
                                fill="transparent"
                            />
                        </g>
                    );
                })}
            </svg>
            <p className="yy-chart-read">
                {over === null
                    ? " "
                    : `${show(edge(over))} to ${show(edge(over + 1))}: ${bins[over]!.length.toLocaleString("en-US")} elements`}
            </p>
        </figure>
    );
}
