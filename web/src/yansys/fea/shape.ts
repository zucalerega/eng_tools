// A part's shape, as Vault hands it over (vaultLink.ts): triangles, in runs that are its CAD faces, in mm. What each
// face is (flat, or round, and how big) is worked out here, to say what's picked and to find it in the next version.

import type { FaceRef } from "../model";

export type Vec = [number, number, number];
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec, by: number): Vec => [a[0] * by, a[1] * by, a[2] * by];
export const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: Vec): number => Math.hypot(...a);
export const unit = (a: Vec): Vec => {
    const length = norm(a);
    return length > 0 ? scale(a, 1 / length) : a;
};

export interface Face {
    area: number; // mm²
    at: Vec; // its middle
    normal: Vec; // out of the part, on average: nothing to go by for a hole or a shaft
    kind: "flat" | "round" | "other";
    /** round: a cylinder's axis, a point on it, and its radius; inside says it's a hole. */
    axis?: Vec;
    center?: Vec;
    radius?: number;
    inside?: boolean;
    /** round: all the way around, as a hole is and a fillet isn't. */
    whole?: boolean;
}

export interface Shape {
    positions: Float32Array; // mm
    indices: Uint32Array;
    faceOf: Int32Array; // each triangle's face
    faces: Face[];
    low: Vec;
    high: Vec;
    volume: number; // mm³
}

export const corner = (positions: ArrayLike<number>, i: number): Vec => [
    positions[3 * i]!,
    positions[3 * i + 1]!,
    positions[3 * i + 2]!,
];

export function shapeFrom(body: {
    positions: Float32Array;
    indices: Uint32Array;
    faces: { first: number; count: number }[];
}): Shape {
    const { positions, indices } = body;
    const faceOf = new Int32Array(indices.length / 3);
    body.faces.forEach((face, i) => faceOf.fill(i, face.first, face.first + face.count));
    const [low, high]: [Vec, Vec] = [
        [Infinity, Infinity, Infinity],
        [-Infinity, -Infinity, -Infinity],
    ];
    for (const index of indices)
        for (let k = 0; k < 3; k++) {
            low[k] = Math.min(low[k]!, positions[3 * index + k]!);
            high[k] = Math.max(high[k]!, positions[3 * index + k]!);
        }
    let volume = 0;
    const faces = body.faces.map((run) => {
        const normals: Vec[] = []; // each triangle's, as long as twice its area
        const middles: Vec[] = [];
        const corners: Vec[] = [];
        for (let t = run.first; t < run.first + run.count; t++) {
            const [a, b, c] = [0, 1, 2].map((k) => corner(positions, indices[3 * t + k]!)) as [Vec, Vec, Vec];
            normals.push(cross(sub(b, a), sub(c, a)));
            corners.push(a, b, c);
            middles.push(scale(add(add(a, b), c), 1 / 3));
            volume += dot(a, cross(b, c)) / 6;
        }
        return faceFrom(normals, middles, corners);
    });
    return { positions, indices, faceOf, faces, low, high, volume };
}

function faceFrom(normals: Vec[], middles: Vec[], corners: Vec[]): Face {
    const areas = normals.map((one) => norm(one) / 2);
    const area = areas.reduce((a, b) => a + b, 0);
    const at = scale(
        middles.reduce((sum, one, i) => add(sum, scale(one, areas[i]!)), [0, 0, 0] as Vec),
        1 / (area || 1),
    );
    const total = normals.reduce(add, [0, 0, 0] as Vec);
    const normal = unit(total);
    if (norm(total) / 2 > area * 0.99999) return { area, at, normal, kind: "flat" };
    const round = cylinder(normals.map(unit), middles, areas, corners);
    return round
        ? { area, at, normal, kind: "round", ...round, whole: norm(total) / 2 < area * 0.02 }
        : { area, at, normal, kind: "other" };
}

/** The cylinder a face is part of, if it is: its normals all square to one line, and its points all as far from it. */
function cylinder(
    normals: Vec[],
    middles: Vec[],
    areas: number[],
    corners: Vec[],
): Pick<Face, "axis" | "center" | "radius" | "inside"> | null {
    // The axis is square to every normal: the widest cross product of two of them.
    const first = normals.find((one) => norm(one) > 0.5);
    if (!first) return null;
    let axis: Vec = [0, 0, 0];
    for (const one of normals) {
        const made = cross(first, one);
        if (norm(made) > norm(axis)) axis = made;
    }
    if (norm(axis) < 0.05) return null;
    axis = unit(axis);
    if (normals.some((one, i) => areas[i]! > 0 && Math.abs(dot(one, axis)) > 0.02)) return null;
    // Across the axis, each triangle's middle is at center + radius * normal: least squares for the three.
    const u = unit(Math.abs(axis[0]) < 0.9 ? cross(axis, [1, 0, 0]) : cross(axis, [0, 1, 0]));
    const v = cross(axis, u);
    const n = middles.length;
    let [sx, sy, sa, sb, sab, sr] = [0, 0, 0, 0, 0, 0];
    middles.forEach((middle, i) => {
        const [x, y] = [dot(middle, u), dot(middle, v)];
        const [a, b] = [dot(normals[i]!, u), dot(normals[i]!, v)];
        sx += x;
        sy += y;
        sa += a;
        sb += b;
        sab += a * a + b * b;
        sr += x * a + y * b;
    });
    const denominator = sab - (sa * sa + sb * sb) / n;
    if (Math.abs(denominator) < 1e-9) return null;
    const signed = (sr - (sx * sa + sy * sb) / n) / denominator;
    const [cx, cy] = [(sx - signed * sa) / n, (sy - signed * sb) / n];
    // Its triangles' corners are on it, and their middles a little inside.
    const from = (point: Vec) => Math.hypot(dot(point, u) - cx, dot(point, v) - cy);
    const radius = corners.reduce((sum, one) => sum + from(one), 0) / corners.length;
    const off = [...middles, ...corners].some((point) => Math.abs(from(point) - radius) > 0.04 * radius);
    if (off || !(radius > 0)) return null;
    const along =
        middles.reduce((sum, one, i) => sum + dot(one, axis) * areas[i]!, 0) / areas.reduce((a, b) => a + b, 0);
    return { axis, center: add(add(scale(u, cx), scale(v, cy)), scale(axis, along)), radius, inside: signed < 0 };
}

export const faceRef = (shape: Shape, face: number): FaceRef => {
    const { area, at } = shape.faces[face]!;
    return { face, area, at: [...at] };
};

/** The faces picked, in another version of the part: each the one as big, in the same place. What isn't there any more
 * comes back in `lost`, to be picked again: a load is never moved to a face that only happens to have its number. */
export function rematch(refs: FaceRef[], shape: Shape): { found: FaceRef[]; lost: FaceRef[] } {
    const across = norm(sub(shape.high, shape.low));
    const found: FaceRef[] = [];
    const lost: FaceRef[] = [];
    for (const ref of refs) {
        let best = -1;
        let least = Infinity;
        shape.faces.forEach((face, i) => {
            const away =
                norm(sub(face.at, ref.at)) / across + Math.abs(face.area - ref.area) / Math.max(ref.area, 1e-9) / 10;
            if (away < least) [best, least] = [i, away];
        });
        if (best >= 0 && least < 0.01) found.push(faceRef(shape, best));
        else lost.push(ref);
    }
    return { found, lost };
}

/** How big to make elements when no one's said: a tenth of the part's middling side, or finer where it's thin. */
export function suggestedSize(shape: Shape): number {
    const sides = sub(shape.high, shape.low).sort((a, b) => a - b) as Vec;
    const area = shape.faces.reduce((sum, face) => sum + face.area, 0);
    const wall = (2 * Math.abs(shape.volume)) / area; // a plate's thickness, near enough; a block's is a third of its side
    const size = Math.min(norm(sides) / 12, Math.max(wall, norm(sides) / 60));
    return Number(size.toPrecision(2));
}
