// The elements there are, each told by how many nodes it has: tetrahedra (C3D4, C3D10), wedges (C3D6, C3D15), and
// hexahedra (C3D8I, C3D20R), and the triangles and quadrilaterals that are their sides. Here are their shape functions,
// where they're integrated, and which nodes their edges are between, in CalculiX's order.

import { add, cross, dot, scale, type Vec } from "./shape";

type Shares = (at: Vec) => number[]; // each node's share of a place in the element

/** An element's kind: CalculiX's name for it, and what it's called. */
export interface Kind {
    code: string;
    name: string;
    corners: number;
    edges: readonly (readonly [number, number])[]; // the corners each is between; its middle node, if it has one, follows
    sides: readonly (readonly number[])[]; // the corners of each, facing out
    shares: Shares;
    at: readonly Vec[]; // its corners' places in its own coordinates
    points: readonly [Vec, number][]; // where it's integrated, and each one's weight
}

const TET_EDGES = [
    [0, 1],
    [1, 2],
    [2, 0],
    [0, 3],
    [1, 3],
    [2, 3],
] as const;
const WEDGE_EDGES = [
    [0, 1],
    [1, 2],
    [2, 0],
    [3, 4],
    [4, 5],
    [5, 3],
    [0, 3],
    [1, 4],
    [2, 5],
] as const;
const HEX_EDGES = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 4],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
] as const;
const TET_AT: Vec[] = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
];
const WEDGE_AT: Vec[] = [
    [0, 0, -1],
    [1, 0, -1],
    [0, 1, -1],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
];
const HEX_AT: Vec[] = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
];

const barycentric = ([r, s, t]: Vec) => [1 - r - s - t, r, s, t];
const tet4: Shares = barycentric;
const tet10: Shares = (at) => {
    const l = barycentric(at);
    return [...l.map((x) => x * (2 * x - 1)), ...TET_EDGES.map(([a, b]) => 4 * l[a]! * l[b]!)];
};
const wedge6: Shares = ([r, s, t]) => {
    const l = [1 - r - s, r, s];
    return [...l.map((x) => (x * (1 - t)) / 2), ...l.map((x) => (x * (1 + t)) / 2)];
};
const wedge15: Shares = ([r, s, t]) => {
    const l = [1 - r - s, r, s];
    const corner = (z: number) => l.map((x) => (x * ((2 * x - 1) * (1 + t * z) - (1 - t * t))) / 2);
    const middle = (z: number) => [0, 1, 2].map((k) => 2 * l[k]! * l[(k + 1) % 3]! * (1 + t * z));
    return [...corner(-1), ...corner(1), ...middle(-1), ...middle(1), ...l.map((x) => x * (1 - t * t))];
};
const hex8: Shares = ([r, s, t]) => HEX_AT.map(([a, b, c]) => ((1 + r * a) * (1 + s * b) * (1 + t * c)) / 8);
const hex20: Shares = ([r, s, t]) => [
    ...HEX_AT.map(([a, b, c]) => ((1 + r * a) * (1 + s * b) * (1 + t * c) * (r * a + s * b + t * c - 2)) / 8),
    ...HEX_EDGES.map(([p, q]) => {
        const [a, b, c] = scale(add(HEX_AT[p]!, HEX_AT[q]!), 0.5);
        const along = (x: number, at: number) => (at ? 1 + x * at : 1 - x * x);
        return (along(r, a) * along(s, b) * along(t, c)) / 4;
    }),
];

const G3 = [
    [-Math.sqrt(0.6), 5 / 9],
    [0, 8 / 9],
    [Math.sqrt(0.6), 5 / 9],
] as const;
// Dunavant's 6 points, exact to the fourth power: a load that varies across a face (a moment's) stays right.
const TRIANGLE: [number, number, number][] = (
    [
        [0.44594849091596489, 0.22338158967801147],
        [0.091576213509770743, 0.10995174365532187],
    ] as const
).flatMap(([a, weight]): [number, number, number][] => [
    [a, a, weight / 2],
    [1 - 2 * a, a, weight / 2],
    [a, 1 - 2 * a, weight / 2],
]);
// Keast's 11 points for a tetrahedron, exact to the fourth power.
const [A, B] = [0.3994035761667992, 0.1005964238332008];
const TET_POINTS: [Vec, number][] = [
    [[0.25, 0.25, 0.25], -0.0131555555555555556],
    ...(
        [
            [1, 1, 1],
            [11, 1, 1],
            [1, 11, 1],
            [1, 1, 11],
        ] as Vec[]
    ).map((one): [Vec, number] => [scale(one, 1 / 14), 0.00762222222222222222]),
    ...(
        [
            [A, A, B],
            [A, B, A],
            [A, B, B],
            [B, A, A],
            [B, A, B],
            [B, B, A],
        ] as Vec[]
    ).map((one): [Vec, number] => [one, 0.0248888888888888889]),
];
const WEDGE_POINTS = TRIANGLE.flatMap(([r, s, w]) => G3.map(([t, v]): [Vec, number] => [[r, s, t], w * v]));
const HEX_POINTS = G3.flatMap(([r, u]) =>
    G3.flatMap(([s, v]) => G3.map(([t, w]): [Vec, number] => [[r, s, t], u * v * w])),
);

const TET = {
    corners: 4,
    edges: TET_EDGES,
    sides: [
        [0, 2, 1],
        [0, 1, 3],
        [1, 2, 3],
        [2, 0, 3],
    ],
    at: TET_AT,
    points: TET_POINTS,
};
const WEDGE = {
    corners: 6,
    edges: WEDGE_EDGES,
    sides: [
        [0, 2, 1],
        [3, 4, 5],
        [0, 1, 4, 3],
        [1, 2, 5, 4],
        [2, 0, 3, 5],
    ],
    at: WEDGE_AT,
    points: WEDGE_POINTS,
};
const HEX = {
    corners: 8,
    edges: HEX_EDGES,
    sides: [
        [0, 3, 2, 1],
        [4, 5, 6, 7],
        [0, 1, 5, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 0, 4, 7],
    ],
    at: HEX_AT,
    points: HEX_POINTS,
};
export const KINDS: Record<number, Kind> = {
    4: { ...TET, code: "C3D4", name: "Tet4", shares: tet4 },
    10: { ...TET, code: "C3D10", name: "Tet10", shares: tet10 },
    6: { ...WEDGE, code: "C3D6", name: "Wedge6", shares: wedge6 },
    15: { ...WEDGE, code: "C3D15", name: "Wedge15", shares: wedge15 },
    // C3D8I bends as it should, where a plain C3D8 is too stiff; C3D20R is what CalculiX's authors recommend.
    8: { ...HEX, code: "C3D8I", name: "Hex8", shares: hex8 },
    20: { ...HEX, code: "C3D20R", name: "Hex20", shares: hex20 },
};

/** How each node's share changes along each of an element's own coordinates, at a place in it. No share has more than a
 * square of any one coordinate in it, so the difference across the place is exact. */
function slopes(shares: Shares, at: Vec): [number[], number[], number[]] {
    return [0, 1, 2].map((k) => {
        const [up, down] = [[...at] as Vec, [...at] as Vec];
        up[k]! += 0.5;
        down[k]! -= 0.5;
        const low = shares(down);
        return shares(up).map((x, i) => x - low[i]!);
    }) as [number[], number[], number[]];
}

interface Table {
    share: number[];
    slope: [number[], number[], number[]];
    weight: number;
}
const tables = new Map<string, Table[]>();
/** The shares and slopes at an element's points, or at its corners, worked out once. */
export function tableOf(nodes: number, where: "points" | "corners"): Table[] {
    const key = `${nodes}${where}`;
    let made = tables.get(key);
    if (!made) {
        const kind = KINDS[nodes]!;
        const places = where === "points" ? kind.points : kind.at.map((at): [Vec, number] => [at, 0]);
        made = places.map(([at, weight]) => ({ share: kind.shares(at), slope: slopes(kind.shares, at), weight }));
        tables.set(key, made);
    }
    return made;
}

export const blend = (points: Vec[], by: number[]): Vec => {
    const sum: Vec = [0, 0, 0];
    for (let i = 0; i < by.length; i++) for (let k = 0; k < 3; k++) sum[k]! += points[i]![k]! * by[i]!;
    return sum;
};
/** How much bigger the element is than its own coordinates, at a place: its Jacobian's determinant. */
export const stretch = (points: Vec[], [r, s, t]: Table["slope"]): number =>
    dot(cross(blend(points, r), blend(points, s)), blend(points, t));

// --- the outside --------------------------------------------------------------------------------------------------

const tri3 = ([r, s]: Vec) => [1 - r - s, r, s];
const tri6: Shares = (at) => {
    const l = tri3(at);
    return [...l.map((x) => x * (2 * x - 1)), ...[0, 1, 2].map((k) => 4 * l[k]! * l[(k + 1) % 3]!)];
};
const SQUARE = HEX_AT.slice(0, 4).map(([a, b]) => [a, b] as const);
const quad4: Shares = ([r, s]) => SQUARE.map(([a, b]) => ((1 + r * a) * (1 + s * b)) / 4);
const quad8: Shares = ([r, s]) => [
    ...SQUARE.map(([a, b]) => ((1 + r * a) * (1 + s * b) * (r * a + s * b - 1)) / 4),
    ...[0, 1, 2, 3].map((k) => {
        const [p, q] = [SQUARE[k]!, SQUARE[(k + 1) % 4]!];
        const [a, b] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        return ((a ? 1 + r * a : 1 - r * r) * (b ? 1 + s * b : 1 - s * s)) / 2;
    }),
];
const SIDES: Record<number, Shares> = { 3: tri3, 6: tri6, 4: quad4, 8: quad8 };
const isTriangle = (nodes: number) => nodes % 3 === 0;

const sideTables = new Map<string, Table[]>();
function sideTable(nodes: number, where: "points" | "nodes"): Table[] {
    const key = `${nodes}${where}`;
    let made = sideTables.get(key);
    if (!made) {
        const shares = SIDES[nodes]!;
        const corners: Vec[] = isTriangle(nodes)
            ? [
                  [0, 0, 0],
                  [1, 0, 0],
                  [0, 1, 0],
              ]
            : SQUARE.map(([a, b]): Vec => [a, b, 0]);
        const all = [...corners, ...corners.map((a, k) => scale(add(a, corners[(k + 1) % corners.length]!), 0.5))];
        const places: [Vec, number][] =
            where === "nodes"
                ? all.slice(0, nodes).map((at) => [at, 0])
                : isTriangle(nodes)
                  ? TRIANGLE.map(([r, s, w]) => [[r, s, 0], w])
                  : G3.flatMap(([r, u]) => G3.map(([s, v]): [Vec, number] => [[r, s, 0], u * v]));
        made = places.map(([at, weight]) => ({ share: shares(at), slope: slopes(shares, at), weight }));
        sideTables.set(key, made);
    }
    return made;
}

/** A point of an outside side: where it is, the area it stands for, and which way is out. */
export interface Sample {
    at: Vec;
    area: Vec; // out of the part, as long as the area it stands for
    share: number[]; // each of the side's nodes'
}

export const sideSamples = (points: Vec[]): Sample[] =>
    sideTable(points.length, "points").map(({ share, slope: [r, s], weight }) => ({
        at: blend(points, share),
        area: scale(cross(blend(points, r), blend(points, s)), weight),
        share,
    }));

/** Which way an outside side faces at each of its nodes. */
export const sideFacing = (points: Vec[]): Vec[] =>
    sideTable(points.length, "nodes").map(({ slope: [r, s] }) => cross(blend(points, r), blend(points, s)));
