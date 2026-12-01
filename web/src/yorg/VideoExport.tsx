import { useEffect, useRef, useState } from "react";
import { Dialog } from "../components";
import { formatDuration } from "../scale";
import { canMakeVideo, exportVideo, frameCount, RATES, SIZES, SPEEDS, type VideoMode, type VideoSource } from "./video";

// Export > Video: how it plays (channels drawing in, or a cursor sweeping across them), its speed, size, and frame
// rate; then a bar while it's made, which Cancel stops.

type State = { step: "choosing" } | { step: "making"; done: number; total: number } | { step: "failed"; why: string };

export function VideoDialog({
    source,
    at,
    onClose,
}: {
    source: VideoSource;
    at: (x: number) => string; // a time on the axis, written as the plots write it
    onClose: () => void;
}) {
    const [mode, setMode] = useState<VideoMode>("draw");
    const [speed, setSpeed] = useState(1);
    const [size, setSize] = useState(0);
    const [fps, setFps] = useState<number>(RATES[0]);
    const [state, setState] = useState<State>({ step: "choosing" });
    const [supported, setSupported] = useState<boolean | null>(null);
    const stop = useRef<AbortController | null>(null);
    const { width, height } = SIZES[size]!;

    useEffect(() => {
        let current = true;
        setSupported(null);
        void canMakeVideo(width, height).then((can) => current && setSupported(can));
        return () => {
            current = false;
        };
    }, [width, height]);
    useEffect(() => () => stop.current?.abort(), []);

    const span = source.view[1] - source.view[0];
    const frames = frameCount(source.view, speed, fps);
    const plotted = source.panels.some((panel) => panel.series.some((one) => one.samples));
    const making = state.step === "making";

    const make = async () => {
        const controller = new AbortController();
        stop.current = controller;
        setState({ step: "making", done: 0, total: frames });
        try {
            const finished = await exportVideo(
                source,
                { mode, speed, fps, width, height },
                (done, total) => setState({ step: "making", done, total }),
                controller.signal,
            );
            if (finished) {
                onClose();
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                setState({ step: "failed", why: error instanceof Error ? error.message : String(error) });
            }
        } finally {
            stop.current = null;
        }
    };

    const problem = !plotted
        ? "Plot some channels first: the video shows the plots as they are."
        : supported === false
          ? "This browser can't make MP4 video at this size. Use a recent Chrome, Edge, Safari, or Firefox, or a smaller size."
          : state.step === "failed"
            ? `Couldn't make the video: ${state.why}`
            : null;

    return (
        <Dialog
            title="Export a video of the plots"
            confirm={making ? "Making it…" : "Make the video"}
            disabled={making || !plotted || supported !== true}
            wide
            onConfirm={() => void make()}
            onCancel={() => {
                stop.current?.abort();
                onClose();
            }}
        >
            <div className="yorg-video">
                <fieldset disabled={making}>
                    <legend>How it plays</legend>
                    <label className="check">
                        <input
                            type="radio"
                            name="video-mode"
                            checked={mode === "draw"}
                            onChange={() => setMode("draw")}
                        />
                        The channels draw in as time passes
                    </label>
                    <label className="check">
                        <input
                            type="radio"
                            name="video-mode"
                            checked={mode === "sweep"}
                            onChange={() => setMode("sweep")}
                        />
                        The channels are whole, and a cursor sweeps across them
                    </label>
                </fieldset>
                <div className="yorg-row">
                    <label className="field">
                        Speed
                        <select
                            value={speed}
                            disabled={making}
                            onChange={(event) => setSpeed(Number(event.target.value))}
                        >
                            {SPEEDS.map((one) => (
                                <option key={one} value={one}>
                                    {one.toFixed(1)}×{one === 1 ? " (real time)" : ""}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="field">
                        Size
                        <select
                            value={size}
                            disabled={making}
                            onChange={(event) => setSize(Number(event.target.value))}
                        >
                            {SIZES.map((one, index) => (
                                <option key={one.label} value={index}>
                                    {one.label}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="field">
                        Frame rate
                        <select value={fps} disabled={making} onChange={(event) => setFps(Number(event.target.value))}>
                            {RATES.map((one) => (
                                <option key={one} value={one}>
                                    {one} fps
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
                <p className="muted">
                    From {at(source.view[0])} to {at(source.view[1])}, the time in view: a{" "}
                    {formatDuration(span / speed)} video of {frames.toLocaleString()} frames, with the time from{" "}
                    {source.t0 === null ? "the start" : "T0"} in its top right corner.
                </p>
                {making && (
                    <div className="yorg-video-progress">
                        <progress max={state.total} value={state.done} />
                        <span role="status">
                            Frame {state.done.toLocaleString()} of {state.total.toLocaleString()} (
                            {Math.floor((100 * state.done) / state.total)}%)
                        </span>
                    </div>
                )}
                {problem && <p className="field-problem">{problem}</p>}
            </div>
        </Dialog>
    );
}
