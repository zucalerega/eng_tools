// A mesh: a part cut into elements (elements.ts), as the mesher makes them (web/kernels/mesher), how good they are, and
// what's on each of the part's faces.

import { blend, KINDS, sideSamples, stretch, tableOf, type Kind, type Sample } from "./elements";
import { corner, dot, norm, scale, sub, unit, type Shape, type Vec } from "./shape";

export interface Mesh {
    nodes: Float64Array; // x, y, z of each, mm
    elements: Int32Array; // each one's nodes, from 0, one element after another: its corners, then its edges' middles
    starts: Int32Array; // where each element's nodes begin in `elements`, and where the last one's end
    /** Of each side that's on the outside, SIDE numbers: its CAD face, its element, and its nodes, corners first, with
     * -1 after the last. */
    boundary: Int32Array;
    became: Int32Array; // of each CAD face: 0 as it was, 1 taken off, 2 joined to another
    size: number; // mm: what was asked for
    swept: boolean;
    fallback: boolean; // made of the part's own triangles, as its remeshed surface couldn't be filled
}
const SIDE = 10;

/** What's asked of one of the part's faces. */
export interface FaceMesh {
    size: number; // mm; 0: none of its own
    level: number; // refinement: its elements halved so many times
    edgeSize: number; // mm, along its edges; 0: none of their own
    divisions: number; // or how many elements each of its edges is cut into; 0: as the size makes it
    suppress: boolean; // taken off, and the part closed over it
    keep: boolean; // something's on it, so it's never taken for too small
}
export interface Sphere {
    at: Vec;
    radius: number;
    size: number;
}
export type Method = "automatic" | "tetrahedra" | "sweep";
export type FanMesh = "quad_tri" | "tri" | "quad";

export interface MeshJob {
    shape: Pick<Shape, "positions" | "indices" | "faceOf"> & { faces: { kind?: string; radius?: number }[] };
    size: number; // mm
    smallest?: number; // mm: the least a curve or a thin place makes it; a sixth of the size where it isn't said
    curvature: number; // elements to a turn; 0: not refined
    growth?: number; // how many times bigger the next element may be; 1.4 where it isn't said
    gap?: number; // elements across a thin place; 0: not refined
    defeature?: number; // mm: narrower faces go; 0: none does
    method?: Method;
    fan?: FanMesh; // a sweep's ends
    divisions?: number; // a sweep's layers; 0: as the size makes it
    source?: number; // the face a sweep starts from; -1: whichever suits
    linear?: boolean;
    faces?: Map<number, Partial<FaceMesh>>;
    spheres?: Sphere[];
}

export const nodeCount = (mesh: Mesh): number => mesh.nodes.length / 3;
export const elementCount = (mesh: Mesh): number => mesh.starts.length - 1;
export const elementNodes = (mesh: Mesh, element: number): Int32Array =>
    mesh.elements.subarray(mesh.starts[element]!, mesh.starts[element + 1]!);
export const kindOf = (mesh: Mesh, element: number): Kind => KINDS[mesh.starts[element + 1]! - mesh.starts[element]!]!;
const pointsOf = (mesh: Mesh, nodes: ArrayLike<number>): Vec[] => Array.from(nodes, (node) => corner(mesh.nodes, node));

/** How many of each kind of element there are, by name. */
export function kindsOf(mesh: Mesh): [string, number][] {
    const found = new Map<string, number>();
    for (let e = 0; e < elementCount(mesh); e++) {
        const { name } = kindOf(mesh, e);
        found.set(name, (found.get(name) ?? 0) + 1);
    }
    return [...found];
}

/** An element's points: where each is, how much of the volume it stands for, and each node's share of it. */
export function insideOf(mesh: Mesh, element: number): { at: Vec; volume: number; share: number[] }[] {
    const nodes = elementNodes(mesh, element);
    const points = pointsOf(mesh, nodes);
    return tableOf(nodes.length, "points").map(({ share, slope, weight }) => ({
        at: blend(points, share),
        volume: stretch(points, slope) * weight,
        share,
    }));
}
export const volumeOf = (mesh: Mesh, element: number): number =>
    insideOf(mesh, element).reduce((sum, one) => sum + one.volume, 0);

// --- how good it is -----------------------------------------------------------------------------------------------

/** What a mesh's elements are measured by, as Ansys Mechanical's mesh metrics are. */
export type Metric = "quality" | "aspect" | "jacobian" | "skewness";
export const METRICS: Record<Metric, { label: string; best: "high" | "low" }> = {
    quality: { label: "Element quality", best: "high" },
    aspect: { label: "Aspect ratio", best: "low" },
    jacobian: { label: "Jacobian ratio", best: "low" },
    skewness: { label: "Skewness", best: "low" },
};
// What makes the most even element of each shape's quality 1.
const EVEN: Record<number, number> = { 4: 124.70765802, 6: 62.35382905, 8: 41.56921938 };
const FOLDED = 1000; // a Jacobian ratio's worth no more said than this

export function metricOf(mesh: Mesh, element: number, metric: Metric): number {
    const nodes = elementNodes(mesh, element);
    const kind = KINDS[nodes.length]!;
    const points = pointsOf(mesh, nodes);
    const lengths = () => kind.edges.map(([a, b]) => norm(sub(points[a]!, points[b]!)));
    switch (metric) {
        case "quality": {
            const volume = volumeOf(mesh, element);
            const sides = lengths().reduce((sum, one) => sum + one * one, 0);
            // Curved sides can take it a little past 1.
            return Math.min(1, Math.max(0, (EVEN[kind.corners]! * volume) / Math.sqrt(sides ** 3)));
        }
        case "aspect": {
            const all = lengths();
            return Math.max(...all) / Math.min(...all);
        }
        case "jacobian": {
            const all = tableOf(nodes.length, "corners").map(({ slope }) => stretch(points, slope));
            const [least, most] = [Math.min(...all), Math.max(...all)];
            return least <= 0 ? FOLDED : Math.min(FOLDED, most / least);
        }
        case "skewness": {
            // How far its sides' corners are from an even one's.
            let worst = 0;
            for (const side of kind.sides) {
                const even = side.length === 3 ? 60 : 90;
                side.forEach((at, k) => {
                    const from = points[at]!;
                    const next = unit(sub(points[side[(k + 1) % side.length]!]!, from));
                    const last = unit(sub(points[side[(k + side.length - 1) % side.length]!]!, from));
                    const angle = (Math.acos(Math.max(-1, Math.min(1, dot(next, last)))) * 180) / Math.PI;
                    worst = Math.max(worst, (angle - even) / (180 - even), (even - angle) / even);
                });
            }
            return worst;
        }
    }
}

export interface Quality {
    metric: Metric;
    of: Float32Array; // each element's
    min: number;
    max: number;
    average: number;
    deviation: number;
}

export function qualityOf(mesh: Mesh, metric: Metric = "quality"): Quality {
    const count = elementCount(mesh);
    const of = Float32Array.from({ length: count }, (_, e) => metricOf(mesh, e, metric));
    let [min, max, sum, squares] = [Infinity, -Infinity, 0, 0];
    for (const one of of) {
        min = Math.min(min, one);
        max = Math.max(max, one);
        sum += one;
        squares += one * one;
    }
    const average = sum / count;
    return { metric, of, min, max, average, deviation: Math.sqrt(Math.max(0, squares / count - average ** 2)) };
}
export function wholeVolume(mesh: Mesh): number {
    let sum = 0;
    for (let e = 0; e < elementCount(mesh); e++) sum += volumeOf(mesh, e);
    return sum;
}

// --- the outside --------------------------------------------------------------------------------------------------

/** How many outside sides there are; each is known by its number. */
export const sideCount = (mesh: Mesh): number => mesh.boundary.length / SIDE;
export const sideFace = (mesh: Mesh, side: number): number => mesh.boundary[SIDE * side]!;
export const sideElement = (mesh: Mesh, side: number): number => mesh.boundary[SIDE * side + 1]!;
export function sideNodes(mesh: Mesh, side: number): number[] {
    const found: number[] = [];
    for (let k = SIDE * side + 2; k < SIDE * (side + 1) && mesh.boundary[k]! >= 0; k++) found.push(mesh.boundary[k]!);
    return found;
}
/** How many corners a side with so many nodes has. */
export const sideCorners = (nodes: number): number => (nodes % 3 === 0 ? 3 : 4);
export const isMiddled = (nodes: number): boolean => nodes === 6 || nodes === 8;

export function sidesOf(mesh: Mesh, faces: ReadonlySet<number>): number[] {
    const found: number[] = [];
    for (let i = 0; i < sideCount(mesh); i++) if (faces.has(sideFace(mesh, i))) found.push(i);
    return found;
}

/** Each face's nodes. */
export function nodesOf(mesh: Mesh, faces: ReadonlySet<number>): Set<number> {
    return new Set(sidesOf(mesh, faces).flatMap((side) => sideNodes(mesh, side)));
}

export function samplesOf(mesh: Mesh, side: number): { nodes: number[]; samples: Sample[] } {
    const nodes = sideNodes(mesh, side);
    return { nodes, samples: sideSamples(pointsOf(mesh, nodes)) };
}

/** The area each node of some faces stands for, all of it more than 0, and which way is out there: where a spring or a
 * mass at nodes stands for one spread over the faces. */
export function areasOf(mesh: Mesh, faces: ReadonlySet<number>): Map<number, { area: number; out: Vec }> {
    const found = new Map<number, { area: number; out: Vec }>();
    for (const side of sidesOf(mesh, faces)) {
        const { nodes, samples } = samplesOf(mesh, side);
        const whole = samples.reduce((sum, one) => sum + norm(one.area), 0);
        // By the squares of the shares, as a second-order side's corners' own come to nothing, or less.
        const squares = nodes.map((_, k) => samples.reduce((sum, one) => sum + one.share[k]! ** 2 * norm(one.area), 0));
        const all = squares.reduce((a, b) => a + b, 0);
        nodes.forEach((node, k) => {
            const had = found.get(node) ?? { area: 0, out: [0, 0, 0] as Vec };
            const out = samples.reduce<Vec>((sum, one) => sub(sum, scale(one.area, -(one.share[k]! ** 2))), had.out);
            found.set(node, { area: had.area + (whole * squares[k]!) / all, out });
        });
    }
    for (const one of found.values()) one.out = unit(one.out);
    return found;
}
