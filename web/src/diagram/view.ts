import type { Box, Point } from "./geometry";

// A diagram's view on its canvas, Piper's and FullFlow's: the drawing's point at the canvas's top left and how many
// pixels a unit of the drawing is, within the zoom's limits; zooming around a point, and framing a box.

/** What the canvas shows: the drawing's point at its top left, and how many pixels a unit is. */
export interface View {
    x: number;
    y: number;
    zoom: number;
}

/** A canvas's size, in pixels. */
export interface Size {
    width: number;
    height: number;
}

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 4;

/** A zoom within the limits. */
export const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** How much of the canvas's height a box zoomed to (Zoom to) takes: a quarter, with what's around it in view. */
export const ZOOM_TO_SHARE = 1 / 4;

/**
 * The view that shows a box (in the drawing's units) in the middle of a canvas (in pixels): zoomed until its height is
 * a quarter of the canvas's, unless that would make it wider than a quarter of the canvas's width (a long, flat run of
 * line, say), and kept within the zoom's limits, so a box too big to fit at the least zoom is centered at it.
 */
export function zoomToBox(box: Box, size: Size): View {
    const height = box.y1 - box.y0;
    const width = box.x1 - box.x0;
    const zoom = clampZoom(
        Math.min(
            height > 0 ? (size.height * ZOOM_TO_SHARE) / height : Infinity,
            width > 0 ? (size.width * ZOOM_TO_SHARE) / width : Infinity,
        ),
    );
    return {
        x: (box.x0 + box.x1) / 2 - size.width / zoom / 2,
        y: (box.y0 + box.y1) / 2 - size.height / zoom / 2,
        zoom,
    };
}

/** The view with a box in the middle of the canvas, at no more than `most` times its size (and no less than the least
 * zoom). */
export function framing(box: Box, size: Size, most: number): View {
    const zoom = Math.min(
        most,
        Math.max(MIN_ZOOM, Math.min(size.width / (box.x1 - box.x0), size.height / (box.y1 - box.y0))),
    );
    return {
        x: (box.x0 + box.x1) / 2 - size.width / zoom / 2,
        y: (box.y0 + box.y1) / 2 - size.height / zoom / 2,
        zoom,
    };
}

/** The view zoomed to `zoom` (within the limits) around a point on the canvas (in pixels; its middle, if none given):
 * what's under it stays there. */
export function zoomedAround(view: View, size: Size, zoom: number, around?: Point): View {
    const next = clampZoom(zoom);
    const at = around ?? { x: size.width / 2, y: size.height / 2 };
    const point = { x: view.x + at.x / view.zoom, y: view.y + at.y / view.zoom };
    return { x: point.x - at.x / next, y: point.y - at.y / next, zoom: next };
}

/** The view on a canvas that's changed size (another app opening beside it, say): what was in its middle stays there,
 * at the same zoom. */
export function resized(view: View, from: Size, to: Size): View {
    return {
        x: view.x + (from.width - to.width) / 2 / view.zoom,
        y: view.y + (from.height - to.height) / 2 / view.zoom,
        zoom: view.zoom,
    };
}
