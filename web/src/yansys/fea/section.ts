// What's drawn of a mesh: its outside, as triangles and lines between its nodes, whole or cut open by a plane. Each
// corner drawn is a node, or a share of the way from one node to another, so what's cut moves with the part and is
// colored as it is, whatever it's moved by.

import type { Plane } from "./cut";
import {
    elementCount,
    elementNodes,
    isMiddled,
    kindOf,
    sideCorners,
    sideCount,
    sideElement,
    sideFace,
    sideNodes,
    type Mesh,
} from "./mesh";

/** Corners: `to[i]` is how far each is from node `a[i]` to node `b[i]`. */
export interface Corners {
    a: number[];
    b: number[];
    to: number[];
}
export interface Skin {
    triangles: Corners; // three to each
    elements: number[]; // the one each triangle's of
    edges: Corners; // the part's own edges, two to each line
    lines: Corners; // the rest of its elements' edges
}

/** A side with so many nodes, corners first, as triangles. */
const CUTS: Record<number, [number, number, number][]> = {
    3: [[0, 1, 2]],
    4: [
        [0, 1, 2],
        [0, 2, 3],
    ],
    6: [
        [0, 3, 5],
        [3, 1, 4],
        [5, 4, 2],
        [3, 4, 5],
    ],
    8: [
        [0, 4, 7],
        [1, 5, 4],
        [2, 6, 5],
        [3, 7, 6],
        [4, 5, 6],
        [4, 6, 7],
    ],
};

const corners = (): Corners => ({ a: [], b: [], to: [] });
function put(into: Corners, a: number, b = a, to = 0): void {
    into.a.push(a);
    into.b.push(b);
    into.to.push(to);
}

/** A mesh's outside, each of its sides cut into flat triangles at its nodes. */
export function skinOf(mesh: Mesh): Skin {
    const skin: Skin = { triangles: corners(), elements: [], edges: corners(), lines: corners() };
    const met = new Map<string, { face: number; nodes: number[]; own: boolean }>();
    for (let side = 0; side < sideCount(mesh); side++) {
        const own = sideNodes(mesh, side);
        for (const triangle of CUTS[own.length]!) {
            for (const k of triangle) put(skin.triangles, own[k]!);
            skin.elements.push(sideElement(mesh, side));
        }
        const face = sideFace(mesh, side);
        const count = sideCorners(own.length);
        for (let k = 0; k < count; k++) {
            const [p, q] = [own[k]!, own[(k + 1) % count]!];
            const line = isMiddled(own.length) ? [p, own[count + k]!, own[count + k]!, q] : [p, q];
            const key = p < q ? `${p},${q}` : `${q},${p}`;
            const already = met.get(key);
            if (already) already.own = already.face !== face;
            else met.set(key, { face, nodes: line, own: false });
        }
    }
    for (const { own, nodes } of met.values()) for (const node of nodes) put(own ? skin.edges : skin.lines, node);
    return skin;
}

/** What's left of a whole mesh's skin on the side a plane keeps, and the inside that shows where it's cut. */
export function sectioned(mesh: Mesh, whole: Skin, { at, way }: Plane): Skin {
    const off = new Float64Array(mesh.nodes.length / 3);
    for (let i = 0; i < off.length; i++) {
        for (let k = 0; k < 3; k++) off[i]! += (mesh.nodes[3 * i + k]! - at[k]!) * way[k]!;
        off[i] ||= 1e-12; // a node on the plane is just inside, so each line crosses it or doesn't
    }
    const skin: Skin = { triangles: corners(), elements: [], edges: corners(), lines: corners() };
    const share = (p: number, q: number) => off[p]! / (off[p]! - off[q]!);
    const crosses = (p: number, q: number) => off[p]! > 0 !== off[q]! > 0;
    /** Where two nodes' line crosses, said the same way from either end. */
    const cross = (into: Corners, p: number, q: number) =>
        p < q ? put(into, p, q, share(p, q)) : put(into, q, p, share(q, p));

    for (let t = 0; t < whole.elements.length; t++) {
        const own = [0, 1, 2].map((k) => whole.triangles.a[3 * t + k]!);
        const kept = own.filter((node) => off[node]! > 0).length;
        if (!kept) continue;
        if (kept === 3) {
            for (const node of own) put(skin.triangles, node);
            skin.elements.push(whole.elements[t]!);
            continue;
        }
        // Turned so the corner that's alone on its side comes first.
        const alone = own.findIndex((node) => off[node]! > 0 === (kept === 1));
        const [p, q, r] = [0, 1, 2].map((k) => own[(alone + k) % 3]!) as [number, number, number];
        if (kept === 1) {
            put(skin.triangles, p);
            cross(skin.triangles, p, q);
            cross(skin.triangles, p, r);
            skin.elements.push(whole.elements[t]!);
        } else {
            cross(skin.triangles, p, q);
            put(skin.triangles, q);
            put(skin.triangles, r);
            cross(skin.triangles, p, q);
            put(skin.triangles, r);
            cross(skin.triangles, p, r);
            skin.elements.push(whole.elements[t]!, whole.elements[t]!);
        }
        cross(skin.edges, p, q);
        cross(skin.edges, p, r);
    }
    for (const [from, into] of [
        [whole.edges, skin.edges],
        [whole.lines, skin.lines],
    ] as const)
        for (let i = 0; i < from.a.length; i += 2) {
            const [p, q] = [from.a[i]!, from.a[i + 1]!];
            if (off[p]! < 0 && off[q]! < 0) continue;
            for (const [one, other] of [
                [p, q],
                [q, p],
            ] as const)
                if (off[one]! > 0) put(into, one);
                else cross(into, one, other);
        }

    // Inside: each element the plane goes through shows the loop its sides are cut along.
    for (let element = 0; element < elementCount(mesh); element++) {
        const nodes = elementNodes(mesh, element);
        let inside = 0;
        for (const node of nodes) if (off[node]! > 0) inside++;
        if (!inside || inside === nodes.length) continue;
        const kind = kindOf(mesh, element);
        const next = new Map<string, { key: string; line: [number, number] }[]>();
        for (const side of kind.sides) {
            const own = side.map((k) => nodes[k]!);
            if (nodes.length > kind.corners)
                side.forEach((a, k) => {
                    const b = side[(k + 1) % side.length]!;
                    const edge = kind.edges.findIndex(([p, q]) => (p === a && q === b) || (p === b && q === a));
                    own.push(nodes[kind.corners + edge]!);
                });
            for (const triangle of CUTS[own.length]!) {
                const ends = triangle.flatMap((k, i): [number, number][] => {
                    const [p, q] = [own[k]!, own[triangle[(i + 1) % 3]!]!];
                    return crosses(p, q) ? [p < q ? [p, q] : [q, p]] : [];
                });
                if (ends.length !== 2) continue;
                const [one, other] = ends.map((line) => ({ key: line.join(), line })) as [
                    { key: string; line: [number, number] },
                    { key: string; line: [number, number] },
                ];
                next.set(one.key, [...(next.get(one.key) ?? []), other]);
                next.set(other.key, [...(next.get(other.key) ?? []), one]);
            }
        }
        while (next.size) {
            const loop: [number, number][] = [];
            let key: string = next.keys().next().value!;
            for (;;) {
                loop.push(key.split(",").map(Number) as [number, number]);
                const to = next.get(key)!.find((one) => next.has(one.key) && one.key !== key);
                next.delete(key);
                if (!to) break;
                key = to.key;
            }
            loop.forEach((line, i) => {
                cross(skin.lines, ...line);
                cross(skin.lines, ...loop[(i + 1) % loop.length]!);
            });
            for (let i = 1; i < loop.length - 1; i++) {
                for (const line of [loop[0]!, loop[i]!, loop[i + 1]!]) cross(skin.triangles, ...line);
                skin.elements.push(element);
            }
        }
    }
    return skin;
}
