import { afterEach, expect, test, vi } from "vitest";
import { drawStill, type StillPlot } from "../src/yorg/Plot";
import { Samples, visibleStats } from "../src/yorg/samples";

// The tests' canvas has no context (setup.ts), so drawing stops before it starts; here one that notes what's asked of
// it stands in, to run the drawing itself.

function recordingCanvas() {
    const calls: { name: string; args: unknown[] }[] = [];
    const context = new Proxy({} as Record<string, unknown>, {
        get: (set, name: string) =>
            name in set
                ? set[name]
                : (...args: unknown[]) => {
                      calls.push({ name, args });
                      return { width: 10 }; // measureText's
                  },
    });
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(context as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
    return { canvas, calls };
}

afterEach(() => vi.restoreAllMocks());

const plot: StillPlot = {
    series: [
        {
            id: "pt",
            color: "#00f",
            width: 1,
            step: false,
            axis: "psi",
            samples: new Samples(Float64Array.from([0, 1, 2]), Float64Array.from([10, 20, 30])),
            placement: { shift: 0, scale: 1, offset: 0 },
            unit: "psi",
            labels: null,
        },
    ],
    axes: [{ id: "psi", side: "left", label: "", min: 0, max: 100 }],
    window: [0, 2],
    time: { ticks: () => ({ values: [0, 1, 2], step: 1 }), label: (x) => `${x} s` },
    marks: [],
    shading: [],
    notes: [],
    setpoints: [{ id: "max", value: 50, axis: "psi", label: "MEOP", color: "#f00" }],
    colors: {
        plot: "#fff",
        grid: "#ddd",
        frame: "#999",
        text: "#000",
        cursor: "#000",
        selection: "#00f",
        marker: "#000",
        event: "#000",
        t0: "#000",
        font: "sans-serif",
    },
    gutters: { left: 66, right: 0 },
};

test("a video's still draws the plot at its pixel ratio, with its setpoints, with or without its channels", () => {
    const bare = recordingCanvas();
    const full = recordingCanvas();
    drawStill(bare.canvas, 400, 200, 3, plot, false);
    drawStill(full.canvas, 400, 200, 3, plot, true);
    for (const { canvas, calls } of [bare, full]) {
        expect([canvas.width, canvas.height]).toEqual([1200, 600]);
        expect(calls.some((call) => call.name === "fillText" && String(call.args[0]).includes("MEOP"))).toBe(true);
    }
    // Only the one with its channels strokes the data.
    const lines = (calls: { name: string }[]) => calls.filter((call) => call.name === "lineTo").length;
    expect(lines(full.calls)).toBeGreaterThan(lines(bare.calls));
});

test("a video's still makes room on its axis for a setpoint above the data", () => {
    const redline = { id: "max", value: 500, axis: "psi", label: "Redline", color: "#f00" };
    const still = drawStill(
        recordingCanvas().canvas,
        400,
        200,
        1,
        { ...plot, axes: [{ id: "psi", side: "left", label: "", min: null, max: null }], setpoints: [redline] },
        true,
    );
    expect(still.ranges.get("psi")![1]).toBeGreaterThanOrEqual(500);
});

test("statistics are of the samples in view, as placed, without the missing ones", () => {
    const samples = new Samples(Float64Array.of(0, 1, 2, 3, 4), Float64Array.of(10, 20, NaN, 60, 1000));
    const placed = { shift: 100, scale: 1, offset: 0 };
    expect(visibleStats(samples, 100, 103, placed)).toEqual({ average: 30, minimum: 10, maximum: 60 });
    // A negative scale turns the lowest into the highest.
    expect(visibleStats(samples, 100, 103, { shift: 100, scale: -2, offset: 5 })).toEqual({
        average: -55,
        minimum: -115,
        maximum: -15,
    });
    expect(visibleStats(samples, 102, 102, placed)).toBeNull(); // only a missing one
    expect(visibleStats(samples, 200, 300, placed)).toBeNull(); // none there
});
