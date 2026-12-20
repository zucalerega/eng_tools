import { expect, test } from "vitest";
import { MAX_ZOOM, MIN_ZOOM, resized, zoomToBox } from "../src/diagram/view";

// Zoom to, from the drawing's right-click menu: what's chosen in the middle of the view, a quarter of its height.

const canvas = { width: 1600, height: 800 };
const middle = (view: { x: number; y: number; zoom: number }) => ({
    x: view.x + canvas.width / view.zoom / 2,
    y: view.y + canvas.height / view.zoom / 2,
});

test("a box zoomed to is in the middle of the view, a quarter of its height", () => {
    const view = zoomToBox({ x0: 100, y0: 200, x1: 140, y1: 300 }, canvas);
    expect(view.zoom).toBeCloseTo(2); // 100 tall, in 200 pixels
    expect(middle(view)).toEqual({ x: 120, y: 250 });
});

test("a long, flat box takes no more than a quarter of the view's width", () => {
    const view = zoomToBox({ x0: 0, y0: 0, x1: 800, y1: 20 }, canvas);
    expect(view.zoom).toBeCloseTo(0.5); // 800 wide, in 400 pixels, not 20 tall in 200 (10 times)
    expect(middle(view)).toEqual({ x: 400, y: 10 });
});

test("a box with no height, or no size at all, is zoomed to by its width, or as far as the zoom goes", () => {
    expect(zoomToBox({ x0: 0, y0: 50, x1: 200, y1: 50 }, canvas).zoom).toBeCloseTo(2);
    const point = zoomToBox({ x0: 30, y0: 40, x1: 30, y1: 40 }, canvas);
    expect(point.zoom).toBe(MAX_ZOOM);
    expect(middle(point)).toEqual({ x: 30, y: 40 });
});

test("clusters too far apart to fit are centered at the least zoom", () => {
    const view = zoomToBox({ x0: -20000, y0: -100, x1: 20000, y1: 100 }, canvas);
    expect(view.zoom).toBe(MIN_ZOOM);
    expect(middle(view)).toEqual({ x: 0, y: 0 });
});

test("a canvas that changes size (another app opening beside it) keeps what was in its middle there", () => {
    const view = { x: 100, y: 50, zoom: 2 };
    const half = { width: 800, height: 700 };
    const after = resized(view, canvas, half);
    expect(after.zoom).toBe(2);
    expect({ x: after.x + half.width / 4, y: after.y + half.height / 4 }).toEqual(middle(view));
});
