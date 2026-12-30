import { add, cross, distance, dot, norm, scale, sub, unit, type FaceGeometry, type Vec3 } from "./geometry";

// The space inside a part: what a tank or a tube holds, worked out from its inside faces, picked in the view
// (TakePanel.tsx). The faces' triangles are joined where their corners meet; what's left open is closed flat across
// (a tube's ends, a port), and the volume is the sum of the tetrahedra the closed surface's triangles make with a point
// (the divergence theorem). Triangles cut across a curved face, by 1% of a 24-sided tube's volume, so what's between
// them and the true surface is added back for a cylinder, a cone, and a sphere. Anything that can't be closed for sure
// is refused, and says why: never a number that only looks right.

/** An inside face, picked: its triangles, three corners each, wound as its body's are, in the model's coordinates (mm). */
export interface SpaceFace {
    key: string;
    geometry: FaceGeometry;
    corners: Vec3[];
    outward: number; // 1 where its body's triangles face out of the material, -1 where they face in, 0 not known
}

export type Space =
    | { mm3: number; caps: Vec3[][]; about: boolean } // caps: the openings closed flat; about: some of it by flat facets
    | { problem: string };

const NOT_CLOSED = "These faces don't close up: pick every inside face, each touching the next";

export function spaceInside(faces: readonly SpaceFace[]): Space {
    const all = faces.flatMap((face) => face.corners);
    if (all.length === 0) {
        return { problem: "Pick the inside faces" };
    }
    const low = [0, 1, 2].map((k) => all.reduce((least, p) => Math.min(least, p[k]!), Infinity)) as Vec3;
    const high = [0, 1, 2].map((k) => all.reduce((most, p) => Math.max(most, p[k]!), -Infinity)) as Vec3;
    const size = distance(low, high);
    const from = scale(add(low, high), 0.5);

    // Corners that are one point, up to what floating point (the mesh's is single) makes of it.
    const near = Math.max(1e-6 * size, 1e-5);
    const points: Vec3[] = [];
    const cells = new Map<string, number[]>();
    const pointOf = (p: Vec3): number => {
        const [x, y, z] = p.map((v) => Math.floor(v / (2 * near))) as Vec3;
        for (let i = x - 1; i <= x + 1; i++) {
            for (let j = y - 1; j <= y + 1; j++) {
                for (let k = z - 1; k <= z + 1; k++) {
                    const found = cells.get(`${i},${j},${k}`)?.find((one) => distance(points[one]!, p) <= near);
                    if (found !== undefined) {
                        return found;
                    }
                }
            }
        }
        points.push(p);
        const cell = `${x},${y},${z}`;
        cells.set(cell, [...(cells.get(cell) ?? []), points.length - 1]);
        return points.length - 1;
    };

    // Each side a triangle has, one way round: the triangle across it has it the other way. What has none is an opening's.
    const sides = new Map<string, [number, number]>();
    let six = 0; // six times the volume, by the triangles' winding
    let round = 0; // what's between the triangles and the true surfaces, by the same winding
    let about = false;
    for (const face of faces) {
        for (let t = 0; t + 2 < face.corners.length; t += 3) {
            const tri = [face.corners[t]!, face.corners[t + 1]!, face.corners[t + 2]!] as const;
            const [a, b, c] = tri.map(pointOf) as Vec3;
            if (a === b || b === c || c === a) {
                continue; // a sliver
            }
            for (const [u, v] of [
                [a, b],
                [b, c],
                [c, a],
            ] as const) {
                if (sides.has(`${u},${v}`)) {
                    return { problem: NOT_CLOSED };
                }
                if (!sides.delete(`${v},${u}`)) {
                    sides.set(`${u},${v}`, [u, v]);
                }
            }
            const [p, q, r] = tri.map((corner) => sub(corner, from)) as [Vec3, Vec3, Vec3];
            six += dot(p, cross(q, r));
            const beyond = curved(face.geometry, tri);
            if (beyond === null) {
                about = true;
            } else {
                round += beyond;
            }
        }
    }

    // The openings, each a loop of those sides.
    const after = new Map<number, number>();
    for (const [u, v] of sides.values()) {
        if (after.has(u)) {
            return { problem: NOT_CLOSED }; // two openings that touch: which side goes with which isn't known
        }
        after.set(u, v);
    }
    const caps: Vec3[][] = [];
    while (after.size > 0) {
        const start = after.keys().next().value!;
        const loop: number[] = [];
        for (let at: number | undefined = start; at !== undefined;) {
            loop.push(at);
            const next: number | undefined = after.get(at);
            after.delete(at);
            if (next === undefined) {
                return { problem: NOT_CLOSED };
            }
            at = next === start ? undefined : next;
        }
        const cap = loop.map((one) => points[one]!);
        const middle = scale(
            cap.reduce((sum, p) => add(sum, p)),
            1 / cap.length,
        );
        // Its area, as a vector: across a flat loop, however it's shaped.
        const around = cap.reduce<Vec3>(
            (sum, p, i) => add(sum, cross(sub(p, middle), sub(cap[(i + 1) % cap.length]!, middle))),
            [0, 0, 0],
        );
        const across = Math.max(...cap.map((p) => distance(p, middle)));
        if (norm(around) < 1e-6 * across * across) {
            return { problem: NOT_CLOSED };
        }
        const normal = unit(around);
        if (cap.some((p) => Math.abs(dot(sub(p, middle), normal)) > Math.max(1e-3 * across, 10 * near))) {
            return { problem: "An opening isn't flat, so it can't be closed: pick the faces around it too" };
        }
        // Closed the other way round from the loop, as a triangle across its sides would be.
        six -= dot(sub(middle, from), around);
        caps.push(cap);
    }

    // Out of the material is into the space, so the triangles wind round the space inside out.
    const signed = six / 6 + round;
    // A flat face or two, closed by what's across them, hold nothing.
    if (Math.abs(signed) < 1e-9 * size ** 3) {
        return { problem: caps.length > 0 ? "These faces don't go round a space yet: pick more of them" : NOT_CLOSED };
    }
    const known = faces.map((face) => face.outward).filter((one) => one !== 0);
    if (known.some((one) => one !== known[0])) {
        return { problem: NOT_CLOSED };
    }
    if (known.length > 0 && signed * known[0]! > 0) {
        return { problem: "These are outside faces: pick the ones on the inside" };
    }
    return { mm3: Math.abs(signed), caps, about };
}

/** What's between a triangle and the surface it's drawn for, by the triangle's winding; 0 for a flat one, null where the
 * surface isn't one that's known. */
function curved(face: FaceGeometry, tri: readonly [Vec3, Vec3, Vec3]): number | null {
    const [a, b, c] = tri;
    const area = scale(cross(sub(b, a), sub(c, a)), 0.5);
    switch (face.type) {
        case "plane":
            return 0;
        case "sphere": {
            // From the center: the solid angle's share of the ball, less the tetrahedron.
            const [p, q, r] = tri.map((one) => sub(one, face.center)) as [Vec3, Vec3, Vec3];
            const [i, j, k] = [norm(p), norm(q), norm(r)];
            const box = dot(p, cross(q, r));
            const angle = 2 * Math.atan2(box, i * j * k + dot(p, q) * k + dot(q, r) * i + dot(r, p) * j);
            return (angle * face.radius ** 3) / 3 - box / 6;
        }
        case "cylinder":
        case "cone": {
            // From the axis: what the true surface sweeps, over the triangle's turn about the axis and its run along it, less
            // what the flat one does.
            const base = face.type === "cylinder" ? face.point : face.apex;
            const along = tri.map((one) => dot(sub(one, base), face.axis));
            const out = tri.map((one, i) => sub(sub(one, base), scale(face.axis, along[i]!)));
            if (out.some((one) => norm(one) < 1e-6 * Math.max(...out.map(norm)))) {
                return null; // a cone's tip
            }
            const turn = out.map((one) => Math.atan2(dot(cross(out[0]!, one), face.axis), dot(out[0]!, one)));
            const swept =
                ((turn[1]! - turn[0]!) * (along[2]! - along[0]!) - (turn[2]! - turn[0]!) * (along[1]! - along[0]!)) / 2;
            const radii = face.type === "cylinder" ? tri.map(() => face.radius) : out.map(norm);
            const [i, j, k] = radii as Vec3;
            const square = (i * i + j * j + k * k + i * j + j * k + k * i) / 6; // the mean of the radius squared
            const flat = dot(scale(out.reduce(add), 1 / 3), area) / 2;
            return (swept * square) / 2 - flat;
        }
        default:
            return null;
    }
}
