import { download } from "./export";
import { drawStill, stillY, type PlotColors, type StillGeometry, type StillPlot } from "./Plot";
import { sampleAt } from "./samples";
import { reading, type Resolved } from "./Workspace";

// A video of the plots: the time in view played from its start, at a speed, as an MP4 file made in the browser
// (WebCodecs encodes it, mediabunny puts it in the file). Each frame is the plots as the PNG export has them, the time
// from T0 in the top right corner, and under each channel's name in a plot's legend its reading at that time (and, if
// the layout asks, its statistics over the whole time in view). Either the channels draw in as time passes, or they're
// there whole and a cursor sweeps across them.

/** The speeds a video plays at: 0.1× to 2×, in tenths. */
export const SPEEDS: number[] = Array.from({ length: 20 }, (_, i) => (i + 1) / 10);

/** Its sizes, 1080p at most (each a multiple of 2, as H.264 needs). */
export const SIZES = [
    { width: 1920, height: 1080, label: "1080p" },
    { width: 1280, height: 720, label: "720p" },
    { width: 854, height: 480, label: "480p" },
    { width: 640, height: 360, label: "360p" },
] as const;

/** Its frame rates, 30 at most. */
export const RATES = [30, 24, 15, 10] as const;

/** draw: each channel draws in, up to the time; sweep: they're whole, with a cursor at the time. */
export type VideoMode = "draw" | "sweep";

export interface VideoOptions {
    mode: VideoMode;
    speed: number;
    fps: number;
    width: number;
    height: number;
}

/** A plot, as the video shows it: its title, what it draws, its share of the height, and its channels for the legend. */
export interface VideoPanel {
    title: string;
    plot: StillPlot;
    weight: number;
    series: Resolved[]; // those shown, in the legend's order
}

/** What the video's of: the plots, the time in view, and how to say a time (seconds from T0, or from the start). */
export interface VideoSource {
    title: string;
    panels: VideoPanel[];
    view: [number, number];
    t0: number | null;
    seconds: (x: number) => number;
    colors: PlotColors;
    stats: ReadonlyMap<string, string[]>; // by series: the lines under its reading
}

/** How many frames a video of the view has: one at its start, and one every frame after, to its end. */
export function frameCount(view: [number, number], speed: number, fps: number): number {
    const span = Math.max(0, view[1] - view[0]);
    return Math.floor((span / speed) * fps * (1 + 1e-12)) + 1;
}

/** The time (on the plots' axis) frame k shows. */
export function frameTime(view: [number, number], speed: number, fps: number, k: number): number {
    return Math.min(view[1], view[0] + (k / fps) * speed);
}

/** The clock in the corner: T−3.20 s from T0, or t = 12.50 s without one (from the start of the file). */
export function clockText(seconds: number, fromT0: boolean): string {
    const rounded = Number(seconds.toFixed(2));
    if (!fromT0) {
        return `t = ${(rounded || 0).toFixed(2)} s`;
    }
    return `T${rounded < 0 ? "−" : "+"}${Math.abs(rounded).toFixed(2)} s`;
}

/** Whether this browser can make an MP4 file of this size (H.264, with WebCodecs). */
export async function canMakeVideo(width: number, height: number): Promise<boolean> {
    if (typeof VideoEncoder === "undefined") {
        return false;
    }
    try {
        const { canEncodeVideo } = await import("mediabunny");
        return await canEncodeVideo("avc", { width, height });
    } catch {
        return false;
    }
}

const BASE_HEIGHT = 540; // the frame's height in the plots' own pixels, at most: bigger videos draw them bigger
const TOP_BAR = 38;
const HEAD = 42; // a plot's title and legend: its channels' names, and their readings under them
const STAT = 13; // and each line of statistics under those
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

interface Laid {
    panel: VideoPanel;
    top: number; // its legend's
    plotTop: number;
    plotHeight: number;
    bare: HTMLCanvasElement; // without its channels
    full: HTMLCanvasElement;
    still: StillGeometry;
    columns: number[]; // each channel's legend entry's width
}

/**
 * Makes the video and downloads it. progress says how many frames are done of how many; the signal stops it, and then
 * nothing's downloaded. Resolves to whether it finished.
 */
export async function exportVideo(
    source: VideoSource,
    options: VideoOptions,
    progress: (done: number, total: number) => void,
    signal: AbortSignal,
): Promise<boolean> {
    const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality } = await import("mediabunny");
    const { width, height, fps, speed, mode } = options;
    const ratio = Math.max(1, height / BASE_HEIGHT);
    const w = width / ratio;
    const h = height / ratio;
    const frame = document.createElement("canvas");
    frame.width = width;
    frame.height = height;
    const context = frame.getContext("2d");
    if (!context) {
        throw new Error("This browser can't draw the video's frames.");
    }
    const laid = layOut(source, w, h, ratio, context);

    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const video = new CanvasSource(frame, { codec: "avc", bitrate: new Quality("high") });
    output.addVideoTrack(video, { frameRate: fps });
    await output.start();
    const total = frameCount(source.view, speed, fps);
    try {
        for (let k = 0; k < total; k++) {
            if (signal.aborted) {
                await output.cancel();
                return false;
            }
            drawFrame(context, ratio, w, h, source, laid, frameTime(source.view, speed, fps, k), mode, speed);
            await video.add(k / fps, 1 / fps);
            progress(k + 1, total);
        }
        await output.finalize();
    } catch (error) {
        if (output.state !== "canceled" && output.state !== "finalized") {
            await output.cancel();
        }
        throw error;
    }
    if (!target.buffer) {
        return false;
    }
    download(new Blob([target.buffer], { type: "video/mp4" }), "yorg-video.mp4");
    return true;
}

/** Where each plot goes in a frame, and its two stills: drawn once, then each frame copies from them. */
function layOut(source: VideoSource, w: number, h: number, ratio: number, context: CanvasRenderingContext2D): Laid[] {
    const room = h - TOP_BAR;
    const weights = source.panels.reduce((sum, panel) => sum + panel.weight, 0) || 1;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.font = `12px ${source.colors.font}`;
    let top = TOP_BAR;
    return source.panels.map((panel, index) => {
        const share = index === source.panels.length - 1 ? h - top : Math.round((room * panel.weight) / weights);
        const lines = Math.max(0, ...panel.series.map((one) => source.stats.get(one.spec.id)?.length ?? 0));
        const head = HEAD + lines * STAT;
        const plotHeight = Math.max(40, share - head);
        const bare = document.createElement("canvas");
        const full = document.createElement("canvas");
        drawStill(bare, w, plotHeight, ratio, panel.plot, false);
        const still = drawStill(full, w, plotHeight, ratio, panel.plot, true);
        const columns = panel.series.map((one) =>
            Math.max(
                context.measureText(nameOf(one)).width,
                context.measureText("−0000.000").width,
                ...(source.stats.get(one.spec.id) ?? []).map((text) => context.measureText(text).width),
            ),
        );
        const placed = { panel, top, plotTop: top + head, plotHeight, bare, full, still, columns };
        top += share;
        return placed;
    });
}

const nameOf = (one: Resolved): string => (one.unit ? `${one.name} (${one.unit})` : one.name);

function drawFrame(
    context: CanvasRenderingContext2D,
    ratio: number,
    w: number,
    h: number,
    source: VideoSource,
    laid: Laid[],
    x: number,
    mode: VideoMode,
    speed: number,
): void {
    const { colors } = source;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = colors.plot;
    context.fillRect(0, 0, w, h);
    context.textBaseline = "middle";

    // The top: what it's of, and the clock in the corner (with the speed it plays at, unless that's real time).
    context.textAlign = "left";
    context.fillStyle = colors.text;
    context.font = `600 14px ${colors.font}`;
    context.fillText(source.title, 12, TOP_BAR / 2, w / 2);
    context.textAlign = "right";
    context.font = `700 20px ${MONO}`;
    const clock = clockText(source.seconds(x), source.t0 !== null);
    context.fillText(clock, w - 12, TOP_BAR / 2);
    if (speed !== 1) {
        const at = w - 12 - context.measureText(clock).width - 12;
        context.font = `12px ${colors.font}`;
        context.globalAlpha = 0.7;
        context.fillText(`${speed.toFixed(1)}×`, at, TOP_BAR / 2 + 1);
        context.globalAlpha = 1;
    }
    context.strokeStyle = colors.frame;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(0, TOP_BAR - 0.5);
    context.lineTo(w, TOP_BAR - 0.5);
    context.stroke();

    laid.forEach((one, index) => {
        const { panel, still } = one;
        const points = panel.series.map((series) =>
            series.samples ? sampleAt(series.samples, x, series.placement) : null,
        );

        // Its legend: the title, then each channel, its reading under its name.
        context.textAlign = "left";
        context.fillStyle = colors.text;
        context.font = `600 12px ${colors.font}`;
        const title = panel.title || `Plot ${index + 1}`;
        let left = 12;
        context.fillText(title, left, one.top + 13);
        left += context.measureText(title).width + 18;
        panel.series.forEach((series, i) => {
            const column = one.columns[i]!;
            if (left + 14 + column > w - 8) {
                return; // no room left in the row
            }
            context.fillStyle = series.spec.color;
            context.fillRect(left, one.top + 8, 10, 10);
            context.fillStyle = colors.text;
            context.font = `12px ${colors.font}`;
            context.fillText(nameOf(series), left + 14, one.top + 13);
            const point = points[i];
            const value = point && !Number.isNaN(point.y) ? reading(series, point.y) : "—";
            context.font = `600 12px ${MONO}`;
            context.fillStyle = series.spec.color;
            context.fillText(value, left + 14, one.top + 30);
            context.font = `11px ${colors.font}`;
            context.fillStyle = colors.text;
            context.globalAlpha = 0.75;
            (source.stats.get(series.spec.id) ?? []).forEach((text, line) => {
                context.fillText(text, left + 14, one.top + 30 + (line + 1) * STAT);
            });
            context.globalAlpha = 1;
            left += 14 + column + 18;
        });

        // The plot: whole, or its channels up to the time.
        const cursor =
            still.left + ((x - source.view[0]) / (source.view[1] - source.view[0] || 1)) * (still.right - still.left);
        if (mode === "sweep") {
            context.drawImage(one.full, 0, one.plotTop, w, one.plotHeight);
        } else {
            context.drawImage(one.bare, 0, one.plotTop, w, one.plotHeight);
            context.save();
            context.beginPath();
            context.rect(0, one.plotTop, cursor, one.plotHeight);
            context.clip();
            context.drawImage(one.full, 0, one.plotTop, w, one.plotHeight);
            context.restore();
        }
        const at = Math.round(cursor) + 0.5;
        context.strokeStyle = colors.cursor;
        context.lineWidth = 1.5;
        context.beginPath();
        context.moveTo(at, one.plotTop + still.top);
        context.lineTo(at, one.plotTop + still.bottom);
        context.stroke();
        panel.series.forEach((series, i) => {
            const point = points[i];
            const y = point && !Number.isNaN(point.y) ? stillY(still, series.spec.axis, point.y) : null;
            if (y === null || y < still.top || y > still.bottom) {
                return;
            }
            const px =
                still.left +
                ((point!.x - source.view[0]) / (source.view[1] - source.view[0] || 1)) * (still.right - still.left);
            context.beginPath();
            context.arc(px, one.plotTop + y, 4, 0, 2 * Math.PI);
            context.fillStyle = series.spec.color;
            context.fill();
            context.strokeStyle = colors.plot;
            context.lineWidth = 1.5;
            context.stroke();
        });
    });
}
