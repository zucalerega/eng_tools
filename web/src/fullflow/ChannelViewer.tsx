import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { formatTick, formatValue, ticks } from "../scale";

// A mini viewer of a Yorg test's channel, to pick where a run starts in it: the channel plotted (the wheel zooms
// around the pointer, a drag pans), the run's window shaded from its start for its length, and a click puts the start
// there. It opens on the whole test, or, where this browser's Yorg has a T0 set for the test, with T0 at its left
// edge; times read from T0 then (T−1.5, T+2), else in the test's own seconds. "Use this start" takes it; Escape (or
// Back) goes back to the dialog as it was.

const HEIGHT = 220;
const PAD = { left: 52, right: 12, top: 10, bottom: 26 };
const DRAGGED = 3; // px: a press that moves less is a click
const MINUS = "\u2212";

export interface Samples {
    t: Float64Array;
    v: Float64Array;
}

/** The index of the first sample at or after t. */
function from(times: Float64Array, t: number): number {
    let low = 0;
    let high = times.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (times[middle]! < t) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    return low;
}

/** The channel's value at t, ramped between samples (null outside it, or where it has none). */
function valueAt(samples: Samples, t: number): number | null {
    const { t: times, v } = samples;
    const after = from(times, t);
    if (after >= times.length || (after === 0 && times[0]! > t)) {
        return null;
    }
    if (times[after] === t || after === 0) {
        return Number.isFinite(v[after]!) ? v[after]! : null;
    }
    const [t0, t1, v0, v1] = [times[after - 1]!, times[after]!, v[after - 1]!, v[after]!];
    const value = v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    return Number.isFinite(value) ? value : null;
}

export function ChannelViewer({
    samples,
    channel,
    unit,
    t0,
    start,
    length,
    onPick,
    onBack,
}: {
    samples: Samples;
    channel: string;
    unit: string;
    t0: number | null; // this browser's Yorg T0 for the test, in its seconds
    start: number; // where the run starts now, in the test's seconds
    length: number; // the run's, from Properties
    onPick: (start: number) => void;
    onBack: () => void;
}) {
    const svg = useRef<SVGSVGElement>(null);
    const [width, setWidth] = useState(600);
    const first = samples.t[0] ?? 0;
    const last = samples.t[samples.t.length - 1] ?? 1;
    const [view, setView] = useState(() => {
        const low = t0 !== null && t0 > first && t0 < last ? t0 : first;
        return { x0: low, x1: last > low ? last : low + 1 };
    });
    const [picked, setPicked] = useState(start);
    const press = useRef<{ x: number; x0: number; x1: number; moved: boolean } | null>(null);
    const zero = t0 ?? 0;

    // Escape goes back to the dialog, not out of it.
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.stopPropagation();
                event.preventDefault();
                onBack();
            }
        };
        window.addEventListener("keydown", key, true);
        return () => window.removeEventListener("keydown", key, true);
    }, [onBack]);

    useLayoutEffect(() => {
        const element = svg.current;
        if (!element) {
            return;
        }
        const measure = () => setWidth(Math.max(200, element.getBoundingClientRect().width));
        measure();
        if (typeof ResizeObserver === "undefined") {
            return;
        }
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const plotWidth = width - PAD.left - PAD.right;
    const plotHeight = HEIGHT - PAD.top - PAD.bottom;
    const toX = (t: number) => PAD.left + ((t - view.x0) / (view.x1 - view.x0)) * plotWidth;
    const toT = (x: number) => view.x0 + ((x - PAD.left) / plotWidth) * (view.x1 - view.x0);

    // The wheel zooms around the pointer (a listener of its own, so the page doesn't scroll).
    useEffect(() => {
        const element = svg.current;
        if (!element) {
            return;
        }
        const wheel = (event: WheelEvent) => {
            event.preventDefault();
            const x = event.clientX - element.getBoundingClientRect().left;
            setView((now) => {
                const at = now.x0 + ((x - PAD.left) / plotWidth) * (now.x1 - now.x0);
                const factor = event.deltaY > 0 ? 1.25 : 0.8;
                const span = Math.min(Math.max((now.x1 - now.x0) * factor, 1e-4), (last - first) * 4 || 1);
                const share = (at - now.x0) / (now.x1 - now.x0);
                return { x0: at - share * span, x1: at + (1 - share) * span };
            });
        };
        element.addEventListener("wheel", wheel, { passive: false });
        return () => element.removeEventListener("wheel", wheel);
    }, [plotWidth, first, last]);

    // What's in view, as a line: each pixel's least and most, so a long test draws quickly and keeps its spikes.
    const drawn = useMemo(() => {
        const { t, v } = samples;
        const begin = Math.max(0, from(t, view.x0) - 1);
        const end = Math.min(t.length, from(t, view.x1) + 1);
        let low = Infinity;
        let high = -Infinity;
        for (let index = begin; index < end; index++) {
            const value = v[index]!;
            if (Number.isFinite(value)) {
                low = Math.min(low, value);
                high = Math.max(high, value);
            }
        }
        if (!Number.isFinite(low)) {
            return null;
        }
        if (high - low < 1e-12) {
            low -= 1;
            high += 1;
        }
        const margin = (high - low) * 0.08;
        const y0 = low - margin;
        const y1 = high + margin;
        const toY = (value: number) => PAD.top + (1 - (value - y0) / (y1 - y0)) * plotHeight;
        const points: string[] = [];
        const buckets = Math.max(1, Math.round(plotWidth));
        const per = (end - begin) / buckets;
        if (per <= 2) {
            for (let index = begin; index < end; index++) {
                if (Number.isFinite(v[index]!)) {
                    points.push(`${toX(t[index]!).toFixed(1)},${toY(v[index]!).toFixed(1)}`);
                }
            }
        } else {
            for (let bucket = 0; bucket < buckets; bucket++) {
                const a = begin + Math.floor(bucket * per);
                const b = Math.min(end, begin + Math.floor((bucket + 1) * per));
                let least = Infinity;
                let most = -Infinity;
                for (let index = a; index < b; index++) {
                    const value = v[index]!;
                    if (Number.isFinite(value)) {
                        least = Math.min(least, value);
                        most = Math.max(most, value);
                    }
                }
                if (Number.isFinite(least)) {
                    const x = toX(t[a]!).toFixed(1);
                    points.push(`${x},${toY(least).toFixed(1)}`, `${x},${toY(most).toFixed(1)}`);
                }
            }
        }
        return { points: points.join(" "), y0, y1, toY };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- toX follows view and width
    }, [samples, view, width]);

    const xTicks = ticks(view.x0 - zero, view.x1 - zero, Math.max(3, Math.round(plotWidth / 90)));
    const yTicks = drawn ? ticks(drawn.y0, drawn.y1, 4) : null;
    const timeText = (seconds: number, step: number) => {
        const text = formatTick(Math.abs(seconds), step);
        if (t0 === null) {
            return `${seconds < 0 ? MINUS : ""}${text}`;
        }
        return Math.abs(seconds) < step * 1e-6 ? "T0" : `T${seconds < 0 ? MINUS : "+"}${text}`;
    };
    const atStart = valueAt(samples, picked);
    // The start to the millisecond, without trailing zeros: "T+0.25", "−1 s".
    const fromZero = Number((picked - zero).toFixed(3));
    const startDigits = String(Math.abs(fromZero));
    const startText =
        t0 === null
            ? `${fromZero < 0 ? MINUS : ""}${startDigits} s`
            : fromZero === 0
              ? "T0"
              : `T${fromZero < 0 ? MINUS : "+"}${startDigits} s`;

    const down = (event: PointerEvent<SVGSVGElement>) => {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        press.current = { x: event.clientX, x0: view.x0, x1: view.x1, moved: false };
    };
    const move = (event: PointerEvent<SVGSVGElement>) => {
        const held = press.current;
        if (!held) {
            return;
        }
        const dx = event.clientX - held.x;
        if (Math.abs(dx) > DRAGGED) {
            held.moved = true;
        }
        if (held.moved) {
            const shift = (dx / plotWidth) * (held.x1 - held.x0);
            setView({ x0: held.x0 - shift, x1: held.x1 - shift });
        }
    };
    const up = (event: PointerEvent<SVGSVGElement>) => {
        const held = press.current;
        press.current = null;
        if (held && !held.moved) {
            const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
            if (x >= PAD.left && x <= PAD.left + plotWidth) {
                setPicked(Number(toT(x).toFixed(3))); // to the millisecond
            }
        }
    };

    const startX = toX(picked);
    const endX = toX(picked + length);
    return (
        <div className="ff-viewer">
            <div className="ff-viewer-head">
                <strong>{channel}</strong>
                {unit && <span className="muted">{unit}</span>}
                <span className="ff-viewer-read muted">
                    Starts at {startText}
                    {atStart !== null && (
                        <>
                            {" "}
                            · {formatValue(atStart)}
                            {unit ? ` ${unit}` : ""}
                        </>
                    )}
                </span>
            </div>
            <svg
                ref={svg}
                className="ff-viewer-plot"
                height={HEIGHT}
                role="img"
                aria-label={`${channel}: click where the run starts`}
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={up}
            >
                <defs>
                    <clipPath id="ff-viewer-clip">
                        <rect x={PAD.left} y={PAD.top} width={plotWidth} height={plotHeight} />
                    </clipPath>
                </defs>
                <rect className="ff-viewer-frame" x={PAD.left} y={PAD.top} width={plotWidth} height={plotHeight} />
                <g clipPath="url(#ff-viewer-clip)">
                    <rect
                        className="ff-viewer-window"
                        x={Math.min(startX, endX)}
                        y={PAD.top}
                        width={Math.abs(endX - startX)}
                        height={plotHeight}
                    />
                    {yTicks?.values.map((value) => (
                        <line
                            key={value}
                            className="ff-viewer-grid"
                            x1={PAD.left}
                            x2={PAD.left + plotWidth}
                            y1={drawn!.toY(value)}
                            y2={drawn!.toY(value)}
                        />
                    ))}
                    {drawn && <polyline className="ff-viewer-line" points={drawn.points} />}
                    <line className="ff-viewer-start" x1={startX} x2={startX} y1={PAD.top} y2={PAD.top + plotHeight} />
                </g>
                {yTicks?.values.map((value) => (
                    <text
                        key={value}
                        className="ff-viewer-tick"
                        x={PAD.left - 6}
                        y={drawn!.toY(value)}
                        textAnchor="end"
                    >
                        {formatTick(value, yTicks.step)}
                    </text>
                ))}
                {xTicks.values.map((value) => (
                    <text
                        key={value}
                        className="ff-viewer-tick"
                        x={toX(value + zero)}
                        y={HEIGHT - 8}
                        textAnchor="middle"
                    >
                        {timeText(value, xTicks.step)}
                    </text>
                ))}
            </svg>
            <p className="muted ff-small">
                Scroll to zoom, drag to move, and click where the run starts: the shaded part is the run&apos;s {length}{" "}
                s. Escape goes back.
            </p>
            <div className="ff-viewer-actions">
                <button type="button" onClick={onBack}>
                    Back
                </button>
                <button type="button" className="button-primary" onClick={() => onPick(picked)}>
                    Use this start
                </button>
            </div>
        </div>
    );
}
