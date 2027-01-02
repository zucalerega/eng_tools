// A part cut by flat planes, and closed again over each cut: half of a symmetric part, or a sector of one, to solve in
// place of it; and a part opened up to look inside. A plane keeps the side its `way` points to. The part's own faces
// keep their numbers, those cut away with nothing left of them, and the cuts' faces come after them.

import { ShapeUtils, Vector2 } from "three";
import { append, CannotSolve } from "./deck";
import { add, corner, cross, dot, norm, scale, shapeFrom, sub, unit, type Shape, type Vec } from "./shape";

export interface Plane {
    at: Vec;
    way: Vec; // a unit, into what's kept
}

/** What a piece of a part is a piece of. */
export interface Cutting {
    whole: Shape;
    planes: Plane[];
    caps: { face: number; plane: number }[]; // the faces the cuts made, and which plane each is on
    mirrored: boolean; // the whole part's the same on both sides of every plane
}
export type Piece = Shape & { cut: Cutting };

/** A part's triangles by the points they share: each corner's point, as its faces have copies of their own. */
interface Welded {
    points: Vec[];
    corners: Int32Array; // each triangle's three
}
const known = new WeakMap<Shape, Welded>();

function weld(shape: Shape): Welded {
    const had = known.get(shape);
    if (had) return had;
    const apart = norm(sub(shape.high, shape.low)) * 2e-6; // as the mesher does (surface.h)
    const points: Vec[] = [];
    const cells = new Map<string, number[]>();
    const exact = new Map<string, number>();
    const pointAt = (index: number): number => {
        const at = corner(shape.positions, index);
        const name = at.join();
        const same = exact.get(name);
        if (same !== undefined) return same;
        const cell = at.map((x) => Math.floor(x / (4 * apart)));
        // Its neighbors' cells too, only where it's near enough to their side of its own.
        const near = at.map((x, k) => {
            const into = x / (4 * apart) - cell[k]!;
            return into < 0.25 ? [0, -1] : into > 0.75 ? [0, 1] : [0];
        });
        let found = -1;
        for (const i of near[0]!)
            for (const j of near[1]!)
                for (const k of near[2]!)
                    for (const other of cells.get(`${cell[0]! + i},${cell[1]! + j},${cell[2]! + k}`) ?? [])
                        if (found < 0 && norm(sub(points[other]!, at)) <= apart) found = other;
        if (found < 0) {
            found = points.push(at) - 1;
            const key = cell.join();
            const own = cells.get(key);
            if (own) own.push(found);
            else cells.set(key, [found]);
        }
        exact.set(name, found);
        return found;
    };
    const made = { points, corners: Int32Array.from(shape.indices, pointAt) };
    known.set(shape, made);
    return made;
}

interface Triangle {
    corners: [number, number, number];
    face: number;
}

/** What's left of a part on the sides the planes keep. Throws where nothing is, or where it isn't one solid, unless
 * it's only to look at (`loosely`). */
export function cutShape(shape: Shape, planes: Plane[], loosely = false): { shape: Shape; caps: Cutting["caps"] } {
    const { points: from, corners } = weld(shape);
    const points = [...from];
    let triangles: Triangle[] = [];
    shape.faceOf.forEach((face, t) => {
        const own = [corners[3 * t]!, corners[3 * t + 1]!, corners[3 * t + 2]!] as Triangle["corners"];
        if (new Set(own).size === 3) triangles.push({ corners: own, face });
    });
    const across = norm(sub(shape.high, shape.low));
    const caps: Cutting["caps"] = [];
    let faces = shape.faces.length;
    planes.forEach((plane, p) => {
        triangles = clip(points, triangles, plane, 1e-5 * across);
        // What's along a line has no area, but closes the part there, so it goes with the cut's own face.
        const [regions, flat] = closeOver(points, triangles, plane, loosely, 1e-5 * across);
        regions.forEach((region, i) => {
            caps.push({ face: faces, plane: p });
            append(
                triangles,
                (i ? region : [...region, ...flat]).map((own) => ({ corners: own, face: faces })),
            );
            faces++;
        });
        const beside = triangles[0]?.face;
        if (!regions.length && beside !== undefined)
            append(
                triangles,
                flat.map((own) => ({ corners: own, face: beside })),
            );
    });
    if (!triangles.length) throw new CannotSolve("The cut leaves nothing of the part: move it, or keep its other side");
    if (!loosely && !isOne(points.length, triangles))
        throw new CannotSolve("The cut leaves the part in more than one piece: cut it another way");
    // A cut that another took away leaves no face.
    const has = new Set(triangles.map(({ face }) => face));
    const left = caps.filter(({ face }) => has.has(face));
    const renumbered = new Map(left.map(({ face }, i) => [face, shape.faces.length + i]));
    triangles = triangles.map((one) => ({ ...one, face: renumbered.get(one.face) ?? one.face }));
    faces = shape.faces.length + left.length;
    triangles.sort((a, b) => a.face - b.face);
    const numbers = new Map<number, number>();
    const indices = Uint32Array.from(
        triangles.flatMap(({ corners: own }) => own),
        (point) => {
            if (!numbers.has(point)) numbers.set(point, numbers.size);
            return numbers.get(point)!;
        },
    );
    const runs = Array.from({ length: faces }, () => ({ first: 0, count: 0 }));
    triangles.forEach(({ face }, t) => {
        if (!runs[face]!.count++) runs[face]!.first = t;
    });
    const positions = Float32Array.from([...numbers.keys()].flatMap((point) => points[point]!));
    return {
        shape: shapeFrom({ positions, indices, faces: runs }),
        caps: left.map(({ face, plane }) => ({ face: renumbered.get(face)!, plane })),
    };
}

/** The triangles, and parts of triangles, on the side a plane keeps. Points within `near` of it are put on it. */
function clip(points: Vec[], triangles: Triangle[], { at, way }: Plane, near: number): Triangle[] {
    const off = points.map((point, i) => {
        const far = dot(sub(point, at), way);
        if (Math.abs(far) > near) return far;
        points[i] = sub(point, scale(way, far));
        return 0;
    });
    const between = new Map<string, number>(); // the point where a side crosses, the same for both its triangles
    const crossing = (a: number, b: number): number => {
        const [low, high] = a < b ? [a, b] : [b, a];
        const key = `${low},${high}`;
        const had = between.get(key);
        if (had !== undefined) return had;
        const share = off[low]! / (off[low]! - off[high]!);
        const made = points.push(add(points[low]!, scale(sub(points[high]!, points[low]!), share))) - 1;
        off.push(0);
        between.set(key, made);
        return made;
    };
    const kept: Triangle[] = [];
    for (const triangle of triangles) {
        const { corners, face } = triangle;
        const sides = corners.map((point) => off[point]!);
        if (sides.every((one) => one === 0)) {
            // It's in the plane: the part's own face there if the part's on the side that's kept.
            const [a, b, c] = corners.map((point) => points[point]!) as [Vec, Vec, Vec];
            if (dot(cross(sub(b, a), sub(c, a)), way) < 0) kept.push(triangle);
            continue;
        }
        if (sides.every((one) => one >= 0)) {
            kept.push(triangle);
            continue;
        }
        if (sides.every((one) => one <= 0)) continue;
        const left: number[] = [];
        corners.forEach((point, k) => {
            const next = corners[(k + 1) % 3]!;
            if (off[point]! >= 0) left.push(point);
            if (off[point]! * off[next]! < 0) left.push(crossing(point, next));
        });
        for (let k = 1; k < left.length - 1; k++) kept.push({ corners: [left[0]!, left[k]!, left[k + 1]!], face });
    }
    return kept;
}

/** What closes the part over a cut: triangles for each region of it, facing out of what's kept, and those of
 * loops that go along a line and back, no wider than `thin`. */
function closeOver(
    points: Vec[],
    triangles: Triangle[],
    plane: Plane,
    loosely: boolean,
    thin: number,
): [Triangle["corners"][][], Triangle["corners"][]] {
    // The sides only one triangle has are the cut's, each to be gone along the other way.
    const open = new Map<string, [number, number]>();
    for (const { corners } of triangles)
        corners.forEach((a, k) => {
            const b = corners[(k + 1) % 3]!;
            if (!open.delete(`${b},${a}`)) open.set(`${a},${b}`, [a, b]);
        });
    const next = new Map<number, number[]>();
    for (const [a, b] of open.values()) next.set(b, [...(next.get(b) ?? []), a]);
    const u = unit(Math.abs(plane.way[0]) < 0.9 ? cross(plane.way, [1, 0, 0]) : cross(plane.way, [0, 1, 0]));
    const v = cross(u, plane.way); // u x v is out of what's kept
    const flat = (point: number) => new Vector2(dot(points[point]!, u), dot(points[point]!, v));
    const loops: { points: number[]; flat: Vector2[]; area: number }[] = [];
    const lines: Triangle["corners"][] = [];
    for (const start of next.keys()) {
        while (next.get(start)?.length) {
            const loop = [start];
            for (;;) {
                const to = next.get(loop.at(-1)!)?.pop();
                if (to === undefined) {
                    if (loosely) break;
                    throw new CannotSolve("The part's surface isn't closed, so it can't be cut: solve the whole part");
                }
                if (to === start) break;
                loop.push(to);
            }
            const own = loop.map(flat);
            const area = ShapeUtils.area(own);
            const around = own.reduce((sum, at, i) => sum + at.distanceTo(own[(i + 1) % own.length]!), 0);
            if (Math.abs(area) > (thin * around) / 2) loops.push({ points: loop, flat: own, area });
            else for (let k = 1; k < loop.length - 1; k++) lines.push([loop[0]!, loop[k]!, loop[k + 1]!]);
        }
    }
    // Each loop that goes around what's cut, with the holes in it: those inside it and in no smaller one.
    const outside = loops.filter((one) => one.area > 0).sort((a, b) => a.area - b.area);
    const holes = new Map(outside.map((one) => [one, [] as typeof loops]));
    for (const hole of loops) {
        if (hole.area > 0) continue;
        const around = outside.find((one) => one.area > -hole.area && hole.flat.some((at) => inside(at, one.flat)));
        if (around) holes.get(around)!.push(hole);
    }
    const regions = outside.map((one) => {
        const all = [one, ...holes.get(one)!];
        const order = all.flatMap((each) => each.points);
        const made = ShapeUtils.triangulateShape(
            one.flat,
            holes.get(one)!.map((hole) => hole.flat),
        ).map((corners) => {
            const own = corners.map((i) => order[i]!) as Triangle["corners"];
            const [a, b, c] = own.map(flat) as [Vector2, Vector2, Vector2];
            return ShapeUtils.area([a, b, c]) < 0 ? ([own[0], own[2], own[1]] as Triangle["corners"]) : own;
        });
        return joined(
            made,
            all.map((each) => each.points),
        );
    });
    return [regions, lines];
}

/** Triangles with every point of the loops around them: triangulating leaves out points along a straight side, which
 * the faces beside it have. */
function joined(triangles: Triangle["corners"][], loops: number[][]): Triangle["corners"][] {
    const after = new Map<number, number>(); // the next point along its loop
    for (const loop of loops) loop.forEach((point, i) => after.set(point, loop[(i + 1) % loop.length]!));
    const sides = new Set(triangles.flatMap((own) => own.map((a, k) => `${a},${own[(k + 1) % 3]!}`)));
    const made: Triangle["corners"][] = [];
    const left = [...triangles];
    for (let turn = 0; left.length && turn < 1e6; turn++) {
        const own = left.pop()!;
        const k = own.findIndex((a, i) => {
            const b = own[(i + 1) % 3]!;
            return !sides.has(`${b},${a}`) && after.get(a) !== b && after.has(a);
        });
        if (k < 0) {
            made.push(own);
            continue;
        }
        const [a, b, c] = [own[k]!, own[(k + 1) % 3]!, own[(k + 2) % 3]!];
        const middle = after.get(a)!;
        if (middle === c) {
            made.push(own); // a loop that touches itself: nothing to put in
            continue;
        }
        // The side from b's point to c is between the two now, as the one from a to the middle is the loop's.
        sides.add(`${middle},${c}`).add(`${c},${middle}`);
        made.push([a, middle, c]);
        left.push([middle, b, c]);
    }
    return made;
}

function inside(at: Vector2, loop: Vector2[]): boolean {
    let odd = false;
    loop.forEach((a, i) => {
        const b = loop[(i + 1) % loop.length]!;
        if (a.y > at.y !== b.y > at.y && at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
    });
    return odd;
}

/** Whether triangles are all joined, by the points they share. */
function isOne(count: number, triangles: Triangle[]): boolean {
    const root = Int32Array.from({ length: count }, (_, i) => i);
    const find = (i: number): number => {
        while (root[i] !== i) i = root[i] = root[root[i]!]!;
        return i;
    };
    for (const { corners } of triangles) for (const point of corners) root[find(point)] = find(corners[0]);
    return new Set(triangles.map(({ corners }) => find(corners[0]))).size === 1;
}

// --- symmetry -----------------------------------------------------------------------------------------------------

export const mirror = (way: Vec, plane: Plane): Vec => sub(way, scale(plane.way, 2 * dot(way, plane.way)));
export const mirrorPoint = (at: Vec, plane: Plane): Vec => add(plane.at, mirror(sub(at, plane.at), plane));

/** A piece of a part that's the same on both sides of every plane, to solve in place of it. */
export function pieceOf(whole: Shape, planes: Plane[]): Piece {
    const { shape, caps } = cutShape(whole, planes);
    if (!caps.length) throw new CannotSolve("The cut misses the part: move it");
    return { ...shape, cut: { whole, planes, caps, mirrored: planes.every((plane) => isMirrored(whole, plane)) } };
}

const SAMPLES = 12; // of each face: enough to find it where it should be, fewer where there are many faces

/** Whether a part's the same on both sides of a plane: some of each face, mirrored, is on its surface, facing the same
 * way. */
function isMirrored(shape: Shape, plane: Plane): boolean {
    const near = 0.003 * norm(sub(shape.high, shape.low)); // the two sides' triangles needn't be the same
    const { positions, indices, faceOf } = shape;
    const count = faceOf.length;
    const middles = new Float64Array(3 * count);
    const normals = new Float64Array(3 * count);
    const reach = new Float64Array(count);
    const own: number[][] = shape.faces.map(() => []);
    const triangle = (t: number) => [0, 1, 2].map((k) => corner(positions, indices[3 * t + k]!)) as [Vec, Vec, Vec];
    for (let t = 0; t < count; t++) {
        const [a, b, c] = triangle(t);
        const middle = scale(add(add(a, b), c), 1 / 3);
        const normal = cross(sub(b, a), sub(c, a));
        if (norm(normal) < 1e-12) continue;
        middles.set(middle, 3 * t);
        normals.set(unit(normal), 3 * t);
        reach[t] = near + Math.max(norm(sub(a, middle)), norm(sub(b, middle)), norm(sub(c, middle)));
        own[faceOf[t]!]!.push(t);
    }
    const at = (of: Float64Array, t: number) => corner(of, t);
    const samples = Math.max(1, Math.min(SAMPLES, Math.floor(2000 / shape.faces.length)));
    return own.every((all) => {
        const step = Math.max(1, Math.ceil(all.length / samples));
        return all.every((t, i) => {
            if (i % step) return true;
            const point = mirrorPoint(at(middles, t), plane);
            const facing = mirror(at(normals, t), plane);
            for (let other = 0; other < count; other++) {
                const dx = point[0] - middles[3 * other]!;
                const dy = point[1] - middles[3 * other + 1]!;
                const dz = point[2] - middles[3 * other + 2]!;
                if (dx * dx + dy * dy + dz * dz > reach[other]! ** 2) continue;
                if (dot(at(normals, other), facing) > 0.8 && toTriangle(point, triangle(other)) <= near) return true;
            }
            return false;
        });
    });
}

/** How far a point is from a triangle. */
function toTriangle(point: Vec, [a, b, c]: [Vec, Vec, Vec]): number {
    const normal = unit(cross(sub(b, a), sub(c, a)));
    const over = [
        [a, b],
        [b, c],
        [c, a],
    ].every(([p, q]) => dot(cross(sub(q!, p!), sub(point, p!)), normal) >= 0);
    if (over) return Math.abs(dot(sub(point, a), normal));
    const toSide = (p: Vec, q: Vec) => {
        const along = sub(q, p);
        const share = Math.min(1, Math.max(0, dot(sub(point, p), along) / (dot(along, along) || 1)));
        return norm(sub(point, add(p, scale(along, share))));
    };
    return Math.min(toSide(a, b), toSide(b, c), toSide(c, a));
}

/** Some faces' area and its middle on each side of a plane: what it keeps, and what it doesn't. */
export function sidesOfPlane(shape: Shape, faces: ReadonlySet<number>, plane: Plane): { area: number; at: Vec }[] {
    return [1, -1].map((side) => {
        let area = 0;
        let sum: Vec = [0, 0, 0];
        shape.faceOf.forEach((face, t) => {
            if (!faces.has(face)) return;
            const points = [0, 1, 2].map((k) => corner(shape.positions, shape.indices[3 * t + k]!));
            const off = points.map((point) => side * dot(sub(point, plane.at), plane.way));
            const left: Vec[] = [];
            points.forEach((point, k) => {
                const n = (k + 1) % 3;
                if (off[k]! >= 0) left.push(point);
                if (off[k]! * off[n]! < 0)
                    left.push(add(point, scale(sub(points[n]!, point), off[k]! / (off[k]! - off[n]!))));
            });
            for (let k = 1; k < left.length - 1; k++) {
                const [a, b, c] = [left[0]!, left[k]!, left[k + 1]!];
                const own = norm(cross(sub(b, a), sub(c, a))) / 2;
                area += own;
                sum = add(sum, scale(add(add(a, b), c), own / 3));
            }
        });
        return { area, at: area ? scale(sum, 1 / area) : sum };
    });
}
