import { useId, useState, type PointerEvent, type ReactNode } from "react";
import { formatNumber, fromUnit, toUnit, type UnitSystem } from "./calc/units";
import {
    between,
    materialAt,
    PROPERTIES,
    PROPERTY_KEYS,
    propertyAt,
    propertyUnit,
    ROOM_K,
    temperatureSaid,
    temperatureUnit,
    type PropertyKey,
} from "./cards";
import { curveOf, stressAt, ticksOver, ticksTo } from "./curves";
import { METRICS, type Quality } from "./fea/mesh";
import type { MaterialProperties } from "./model";

// Yansys's graphs: materials' stress and strain, their properties by temperature, and how many of a mesh's elements are how good.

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

interface Line {
    name: string;
    slot: number; // its color
    points: [x: number, y: number][]; // as shown
    marks: { x: number; y: number; label?: string; end?: boolean }[];
    at: (x: number) => number | null;
}
interface Axis {
    label: string;
    ticks: number[];
    range: [low: number, high: number];
}

/** Lines, a cross that reads them all where the mouse is, and a key where there's more than one. */
function LineChart({
    title,
    lines,
    x,
    y,
    say,
    note,
    choice,
    summary,
    width,
    height,
}: {
    title: string;
    lines: Line[];
    x: Axis;
    y: Axis;
    say: { x: (value: number) => string; y: (value: number) => string };
    note: string;
    choice?: ReactNode;
    summary: string;
    width: number;
    height: number;
}) {
    const [over, setOver] = useState<number | null>(null); // where the mouse is, across
    const clip = useId();
    const [wide, tall] = [width - EDGE.left - EDGE.right, height - EDGE.top - EDGE.bottom];
    const across = (value: number) => EDGE.left + ((value - x.range[0]) / (x.range[1] - x.range[0])) * wide;
    const up = (value: number) => height - EDGE.bottom - ((value - y.range[0]) / (y.range[1] - y.range[0])) * tall;
    const move = (event: PointerEvent<SVGRectElement>) => {
        const { left, width: shown } = event.currentTarget.getBoundingClientRect();
        setOver(x.range[0] + ((event.clientX - left) / shown) * (x.range[1] - x.range[0]));
    };
    const several = lines.length > 1;
    return (
        <figure className="yy-chart">
            <figcaption>
                <strong>{title}</strong>
                {choice}
            </figcaption>
            <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary}>
                <Axes {...{ width, height, across, up, x, y }} />
                <clipPath id={clip}>
                    <rect x={EDGE.left - 6} y={0} width={wide + 12} height={height - EDGE.bottom + 5} />
                </clipPath>
                <g clipPath={`url(#${clip})`}>
                    {lines.map(({ name, points, slot }) => (
                        <path
                            key={name}
                            className={`yy-plot yy-series-${slot}`}
                            d={points.map(([a, b], i) => `${i ? "L" : "M"}${across(a)} ${up(b)}`).join("")}
                        />
                    ))}
                    {lines.flatMap(({ name, marks, slot }) =>
                        marks.map((mark, i) => (
                            <circle
                                key={`${name} ${i}`}
                                className={`yy-dot yy-series-${slot}`}
                                cx={across(mark.x)}
                                cy={up(mark.y)}
                                r={4}
                            />
                        )),
                    )}
                </g>
                {!several &&
                    lines[0]!.marks
                        .filter((mark) => mark.label && mark.x <= x.range[1])
                        .map((mark) => (
                            <text
                                key={mark.label}
                                className="yy-mark-label"
                                x={across(mark.x) + (mark.end ? 0 : 8)}
                                y={up(mark.y) + 16}
                                textAnchor={mark.end || across(mark.x) > 0.7 * width ? "end" : "start"}
                            >
                                {mark.label}
                            </text>
                        ))}
                {over !== null && (
                    <line
                        className="yy-cross"
                        x1={across(over)}
                        x2={across(over)}
                        y1={EDGE.top}
                        y2={height - EDGE.bottom}
                    />
                )}
                <rect
                    x={EDGE.left}
                    y={EDGE.top}
                    width={wide}
                    height={tall}
                    fill="transparent"
                    onPointerMove={move}
                    onPointerLeave={() => setOver(null)}
                />
            </svg>
            <p className="yy-chart-read">
                {over === null
                    ? note
                    : `${say.x(over)}: ${lines
                          .map(({ name, at }) => {
                              const value = at(over);
                              return `${several ? `${name} ` : ""}${value === null ? "–" : say.y(value)}`;
                          })
                          .join(", ")}`}
            </p>
            {several && (
                <ul className="yy-chart-key">
                    {lines.map(({ name, slot }) => (
                        <li key={name}>
                            <span className={`yy-series-${slot}`} /> {name}
                        </li>
                    ))}
                </ul>
            )}
        </figure>
    );
}

interface Graphed {
    name: string;
    properties: MaterialProperties;
}
interface GraphProps {
    materials: Graphed[];
    units: UnitSystem;
    width?: number;
    height?: number;
    choice?: ReactNode;
}

/** Stress against strain: the whole of each material's curve, or its start, where a solve is. */
export function StressStrain({ materials, units, width = 296, height = 210, choice }: GraphProps) {
    const [elastic, setElastic] = useState(false);
    const unit = propertyUnit("yield_strength", { units });
    const all = materials.slice(0, MOST_CURVES).flatMap((one, i) => {
        const curve = curveOf(one.properties);
        return curve ? [{ ...one, curve, slot: i + 1 }] : [];
    });
    if (!all.length)
        return (
            <>
                {choice}
                <p className="muted">No yield strength to graph</p>
            </>
        );
    const approximate = all.some(({ curve }) => curve.approximate);
    const furthest = Math.max(
        ...all.map(({ curve }) => (elastic ? 2 * curve.marks[0]!.strain : curve.points.at(-1)![0])),
    );
    const highest = Math.max(
        ...all.map(({ curve }) => (stressAt(curve, furthest) ?? curve.points.at(-1)![1]) / unit.scale),
    );
    const [x, y] = [ticksTo(furthest * 100, width > 500 ? 8 : 5), ticksTo(highest)];
    const right = Math.min(x.at(-1)!, furthest * 105);
    const stress = (pascals: number) => `${formatNumber(pascals / unit.scale, 4)} ${unit.symbol}`;
    return (
        <LineChart
            title="Stress–strain"
            {...{ width, height }}
            lines={all.map(({ name, curve, slot }) => ({
                name,
                slot,
                points: curve.points.map(([strain, pascals]) => [strain * 100, pascals / unit.scale]),
                marks: curve.marks.map((mark) => ({
                    x: mark.strain * 100,
                    y: mark.stress / unit.scale,
                    label: `${mark.label} ${formatNumber(mark.stress / unit.scale, 4)}`,
                    end: mark.label === "Ultimate",
                })),
                at: (strain) => stressAt(curve, strain / 100),
            }))}
            x={{ label: "Strain (%)", ticks: x.filter((tick) => tick <= right), range: [0, right] }}
            y={{ label: `Stress (${unit.symbol})`, ticks: y, range: [0, Math.max(y.at(-1)!, highest)] }}
            say={{ x: (strain) => `${formatNumber(strain, 3)}%`, y: stress }}
            note={approximate ? "Ramberg–Osgood approximation" : "Linear elastic, to yield"}
            choice={
                <>
                    {choice}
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
                </>
            }
            summary={all
                .map(
                    ({ name, curve }) =>
                        `${name}: ${curve.marks.map((mark) => `${mark.label.toLowerCase()} ${stress(mark.stress)}`).join(", ")}`,
                )
                .join("; ")}
        />
    );
}

/** A property against temperature, of each material whose card has a table of it. */
function ByTemperature({
    property,
    materials,
    units,
    width = 296,
    height = 210,
    choice,
}: GraphProps & { property: PropertyKey }) {
    const [unit, degrees] = [propertyUnit(property, { units }), temperatureUnit(units)];
    const shown = (kelvin: number) => toUnit({ value: kelvin, dims: degrees.dims }, degrees);
    const all = materials.slice(0, MOST_CURVES).flatMap((one, i) => {
        const rows = one.properties.tables?.[property];
        return rows ? [{ name: one.name, slot: i + 1, rows }] : [];
    });
    const temperatures = all.flatMap(({ rows }) => [shown(rows[0]![0]), shown(rows.at(-1)![0])]);
    const values = all.flatMap(({ rows }) => rows.map(([, value]) => value / unit.scale));
    const [x, y] = [
        ticksOver(Math.min(...temperatures), Math.max(...temperatures), width > 500 ? 8 : 4),
        ticksOver(Math.min(0, ...values), Math.max(0, ...values)),
    ];
    const say = (value: number) => `${formatNumber(value / unit.scale, 4)} ${unit.symbol}`.trim();
    return (
        <LineChart
            title={PROPERTIES[property].label}
            {...{ width, height, choice }}
            lines={all.map(({ name, slot, rows }) => ({
                name,
                slot,
                points: rows.map(([kelvin, value]) => [shown(kelvin), value / unit.scale]),
                marks:
                    rows.length > MOST_DOTS
                        ? []
                        : rows.map(([kelvin, value]) => ({ x: shown(kelvin), y: value / unit.scale })),
                at: (degree) => between(rows, fromUnit(degree, degrees).value),
            }))}
            x={{ label: `Temperature (${degrees.symbol})`, ticks: x, range: [x[0]!, x.at(-1)!] }}
            y={{
                label: unit.symbol ? `${SHORT[property] ?? PROPERTIES[property].label} (${unit.symbol})` : "",
                ticks: y,
                range: [y[0]!, y.at(-1)!],
            }}
            say={{ x: (degree) => `${Math.round(degree)} ${degrees.symbol}`, y: say }}
            note={property === "thermal_expansion" ? `Mean from ${temperatureSaid(ROOM_K, units)}` : "\u00a0"}
            summary={all
                .map(
                    ({ name, rows }) =>
                        `${name}: ${say(rows[0]![1])} at ${temperatureSaid(rows[0]![0], units)} to ${say(rows.at(-1)![1])} at ${temperatureSaid(rows.at(-1)![0], units)}`,
                )
                .join("; ")}
        />
    );
}
const MOST_DOTS = 16;
/** What an axis has room for. */
const SHORT: Partial<Record<PropertyKey, string>> = {
    thermal_expansion: "Mean CTE",
    conductivity: "Conductivity",
    compressive_yield_strength: "Compressive yield",
    shear_strength: "Ultimate shear",
    yield_strength: "Tensile yield",
    ultimate_strength: "Tensile ultimate",
};

/** One material's stress and strain at temperatures it's known at: its coldest, 20 °C, and up to two hotter. */
function curvesByTemperature({ properties }: Graphed, units: UnitSystem): Graphed[] {
    const known = (properties.tables?.yield_strength ?? [])
        .map(([kelvin]) => kelvin)
        .filter((kelvin) => propertyAt(properties, "youngs_modulus", kelvin) !== null);
    const hotter = known.filter((kelvin) => kelvin > ROOM_K + 20);
    const picked = [
        ...known.filter((kelvin) => kelvin < ROOM_K - 20).slice(0, 1),
        ROOM_K,
        ...new Set([hotter[Math.floor((hotter.length - 1) / 2)], hotter.at(-1)]),
    ];
    return picked
        .filter((kelvin) => kelvin !== undefined)
        .map((kelvin) => ({ name: temperatureSaid(kelvin, units), properties: materialAt(properties, kelvin) }));
}

export type Graph = PropertyKey | "stress_strain" | "by_temperature";

/** Materials' graphs, one at a time: stress and strain, and each property their cards have by temperature. */
export function MaterialCharts({
    graph,
    onGraph,
    ...rest
}: Omit<GraphProps, "choice"> & { graph: Graph; onGraph: (graph: Graph) => void }) {
    const { materials, units } = rest;
    const tabled = PROPERTY_KEYS.filter((key) => materials.some((one) => one.properties.tables?.[key]));
    const curves = materials.length === 1 ? curvesByTemperature(materials[0]!, units) : [];
    const shown: Graph =
        graph === "by_temperature"
            ? curves.length > 1
                ? graph
                : "stress_strain"
            : tabled.some((key) => key === graph)
              ? graph
              : "stress_strain";
    const choice = tabled.length > 0 && (
        <select aria-label="Graph" value={shown} onChange={(event) => onGraph(event.target.value as Graph)}>
            <option value="stress_strain">Stress–strain</option>
            {curves.length > 1 && <option value="by_temperature">Stress–strain by temperature</option>}
            <optgroup label="By temperature">
                {tabled.map((key) => (
                    <option key={key} value={key}>
                        {PROPERTIES[key].label}
                    </option>
                ))}
            </optgroup>
        </select>
    );
    if (shown === "stress_strain") return <StressStrain {...rest} choice={choice} />;
    if (shown === "by_temperature") return <StressStrain {...rest} materials={curves} choice={choice} />;
    return <ByTemperature {...rest} property={shown} choice={choice} />;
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
