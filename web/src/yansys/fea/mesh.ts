// A mesh: a part cut into second-order tetrahedra (CalculiX's C3D10), as the mesher makes them (web/kernels/mesher).

import { add, corner, cross, dot, norm, scale, sub, type Shape, type Vec } from "./shape";

export interface Mesh {
    nodes: Float64Array; // x, y, z of each, mm
    elements: Int32Array; // 10 nodes of each, from 0: its corners, then the middles of its sides
    /** Of each triangle on the outside: the CAD face it's on, its element, that element's side, and its 6 nodes. */
    boundary: Int32Array;
    size: number; // mm: what was asked for
    fallback: boolean; // made of the part's own triangles, as its remeshed surface couldn't be filled
}

export const nodeCount = (mesh: Mesh): number => mesh.nodes.length / 3;
export const elementCount = (mesh: Mesh): number => mesh.elements.length / 10;

export interface MeshJob {
    shape: Pick<Shape, "positions" | "indices" | "faceOf">;
    faceSizes: Float64Array; // mm, by face; 0: no size of its own
    size: number; // mm
    curvature: number; // elements to a turn; 0: not refined
}

export interface MeshQuality {
    worst: number; // 1 is a perfect tetrahedron, 0 a flat one
    poor: number; // how many are under 0.1
    volume: number; // mm³
}

/** A tetrahedron's volume over its sides', to the power that makes a regular one 1. */
export function qualityOf(mesh: Mesh): MeshQuality {
    const found = { worst: 1, poor: 0, volume: 0 };
    for (let e = 0; e < mesh.elements.length; e += 10) {
        const p = [0, 1, 2, 3].map((k) => corner(mesh.nodes, mesh.elements[e + k]!)) as [Vec, Vec, Vec, Vec];
        const volume = dot(cross(sub(p[1], p[0]), sub(p[2], p[0])), sub(p[3], p[0])) / 6; // as if its sides were straight
        let sides = 0;
        for (let i = 0; i < 4; i++) for (let j = 0; j < i; j++) sides += norm(sub(p[i]!, p[j]!)) ** 2;
        const quality = volume > 0 ? (12 * Math.cbrt(9 * volume * volume)) / sides : 0;
        found.volume += volumeOf(mesh, e);
        found.worst = Math.min(found.worst, quality);
        if (quality < 0.1) found.poor++;
    }
    return found;
}

const ENDS = [
    [0, 1],
    [1, 2],
    [2, 0],
    [0, 3],
    [1, 3],
    [2, 3],
] as const; // the corners each of an element's middle nodes is between
// Keast's 5 points, exact to the third power, which a curved element's volume is of.
const INSIDE: [number, number[]][] = [
    [-0.8, [1 / 4, 1 / 4, 1 / 4, 1 / 4]],
    ...[0, 1, 2, 3].map((k): [number, number[]] => [0.45, [0, 1, 2, 3].map((i) => (i === k ? 1 / 2 : 1 / 6))]),
];

/** An element's volume, its sides curved as they are. */
export function volumeOf(mesh: Mesh, element: number): number {
    const p = Array.from(mesh.elements.subarray(element, element + 10), (node) => corner(mesh.nodes, node));
    let sum = 0;
    for (const [weight, l] of INSIDE) {
        const by = [0, 1, 2, 3].map((k) => scale(p[k]!, 4 * l[k]! - 1));
        ENDS.forEach(([a, b], k) => {
            by[a] = add(by[a]!, scale(p[4 + k]!, 4 * l[b]!));
            by[b] = add(by[b]!, scale(p[4 + k]!, 4 * l[a]!));
        });
        const [x, y, z] = [1, 2, 3].map((k) => sub(by[k]!, by[0]!)) as [Vec, Vec, Vec];
        sum += (weight * dot(cross(x, y), z)) / 6;
    }
    return sum;
}

/** The outside triangles of some faces, as starts in `boundary`. */
export function trianglesOf(mesh: Mesh, faces: ReadonlySet<number>): number[] {
    const found: number[] = [];
    for (let i = 0; i < mesh.boundary.length; i += 9) if (faces.has(mesh.boundary[i]!)) found.push(i);
    return found;
}

/** Each face's nodes. */
export function nodesOf(mesh: Mesh, faces: ReadonlySet<number>): Set<number> {
    const found = new Set<number>();
    for (const at of trianglesOf(mesh, faces)) for (let k = 3; k < 9; k++) found.add(mesh.boundary[at + k]!);
    return found;
}

/** A point of a 6-node triangle, by its corners' shares: where it is, the area it stands for, and which way is out. */
export interface Sample {
    at: Vec;
    area: Vec; // out of the part, as long as the area it stands for
    share: number[]; // each of its 6 nodes'
}

// Dunavant's 6 points, exact to the fourth power: a load that varies across a face (a moment's) stays right.
const POINTS: [number, number, number, number][] = (
    [
        [0.44594849091596489, 0.22338158967801147],
        [0.091576213509770743, 0.10995174365532187],
    ] as const
).flatMap(([a, weight]) => [
    [a, a, 1 - 2 * a, weight],
    [a, 1 - 2 * a, a, weight],
    [1 - 2 * a, a, a, weight],
]);

/** Which way a 6-node triangle faces at a point of it, as long as twice its area if it were all like there. */
export function facingOf(points: Vec[], [p, q, r]: readonly [number, number, number]): Vec {
    const sum = (by: number[]) => by.reduce<Vec>((all, one, k) => add(all, scale(points[k]!, one)), [0, 0, 0]);
    const last = sum([0, 0, 4 * r - 1, 0, 4 * q, 4 * p]);
    return cross(
        sub(sum([4 * p - 1, 0, 0, 4 * q, 0, 4 * r]), last),
        sub(sum([0, 4 * q - 1, 0, 4 * p, 4 * r, 0]), last),
    );
}

export function samplesOf(mesh: Mesh, at: number): { nodes: number[]; samples: Sample[] } {
    const nodes = Array.from(mesh.boundary.subarray(at + 3, at + 9));
    const points = nodes.map((node) => corner(mesh.nodes, node));
    return {
        nodes,
        samples: POINTS.map(([p, q, r, weight]) => {
            const share = [p * (2 * p - 1), q * (2 * q - 1), r * (2 * r - 1), 4 * p * q, 4 * q * r, 4 * r * p];
            return {
                at: share.reduce<Vec>((all, one, k) => add(all, scale(points[k]!, one)), [0, 0, 0]),
                area: scale(facingOf(points, [p, q, r]), weight / 2),
                share,
            };
        }),
    };
}
