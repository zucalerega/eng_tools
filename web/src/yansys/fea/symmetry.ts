// Solving a piece of a symmetric part in place of the whole: where its planes are, what holds its cuts, and its share of
// each load. What's on a cut can't cross it, so it slides in the plane and no other way, which is what the rest of the
// part would make it do as long as the loads and supports are the same on both sides too. Those that aren't are refused.

import { accelerationAt, CannotSolve, isTraction, tractionOf, type Problem, type SolvedLoad } from "./deck";
import { mirror, mirrorPoint, sidesOfPlane, type Cutting, type Plane } from "./cut";
import { add, corner, cross, dot, norm, scale, sub, type Shape, type Vec } from "./shape";

/** A cut as it's asked for, in mm and radians: half the part, or one of so many like sectors. */
export type Cut = { axis: 0 | 1 | 2 } & (
    | { type: "half"; at: number | null; keep: 1 | -1 } // null: through its middle
    | { type: "sector"; count: number; middle: number; through: number | null; center: (number | null)[] }
);

const along = (axis: number): Vec => [0, 1, 2].map((k) => (k === axis ? 1 : 0)) as Vec;
const middleOf = (shape: Shape): Vec => scale(add(shape.low, shape.high), 0.5);

/** Where a sector's axis goes through, if nobody's said: its biggest whole round face's, else its middle. */
export function centerOf(shape: Shape, axis: number): Vec {
    const round = shape.faces
        .filter((face) => face.whole && Math.abs(face.axis![axis]!) > 0.999)
        .sort((a, b) => b.radius! - a.radius!)[0];
    return round?.center ?? middleOf(shape);
}

export function planesOf(cut: Cut, shape: Shape): Plane[] {
    const axis = along(cut.axis);
    if (cut.type === "half") {
        const at = middleOf(shape);
        if (cut.at !== null) at[cut.axis] = cut.at;
        return [{ at, way: scale(axis, cut.keep) }];
    }
    const blank = centerOf(shape, cut.axis);
    const at = cut.center.map((x, k) => x ?? blank[k]!) as Vec;
    // Angles go from the next axis to the one after: about Z, from X to Y.
    const [u, v] = [along((cut.axis + 1) % 3), along((cut.axis + 2) % 3)];
    const way = (angle: number) => add(scale(u, Math.cos(angle)), scale(v, Math.sin(angle)));
    let { middle } = cut;
    if (cut.through !== null) {
        const face = shape.faces[cut.through]!;
        const arm = sub(face.kind === "round" ? face.center! : face.at, at);
        const [x, y] = [dot(arm, u), dot(arm, v)];
        if (Math.hypot(x, y) < 1e-3 * norm(sub(shape.high, shape.low)))
            throw new CannotSolve(
                "The sector's middle face is on its axis: pick one to the side, such as a bolt's hole",
            );
        middle += Math.atan2(y, x);
    }
    const half = Math.PI / cut.count;
    const planes = [
        { at, way: way(middle - half + Math.PI / 2) },
        { at, way: way(middle + half - Math.PI / 2) },
    ];
    return cut.count === 2 ? [planes[0]!] : planes;
}

const left = (shape: Shape, face: number) => shape.faces[face]!.area > 0;

/** What's only on the part cut away: the rest of the part has it. */
export const cutAway = <T extends { faces: number[] }>(shape: Shape, all: T[]): T[] =>
    all.filter((one) => one.faces.length > 0 && !one.faces.some((face) => left(shape, face)));

/** What's on the kept piece alone, without the mirror of it beyond any cut: it's solved as if every piece had it. */
export const keptAlone = <T extends { faces: number[] }>(shape: Shape, { whole, planes }: Cutting, all: T[]): T[] =>
    all.filter(
        ({ faces }) =>
            faces.some((face) => left(shape, face)) &&
            planes.every((plane) => {
                const [kept, other] = sidesOfPlane(whole, new Set(faces), plane).map(({ area }) => area);
                return Math.min(kept!, other!) < 1e-3 * (kept! + other!);
            }),
    );

/** A whole part's problem as its piece's. */
export function onPiece(shape: Shape, { whole, planes, caps }: Cutting, problem: Problem): Problem {
    const across = norm(sub(whole.high, whole.low));
    /** The planes something's on both sides of. Anything else is taken to be on the other pieces too. */
    const straddled = (one: { name: string; faces: number[] }): Plane[] =>
        planes.filter((plane) => {
            const [kept, other] = sidesOfPlane(whole, new Set(one.faces), plane) as [
                ReturnType<typeof sidesOfPlane>[0],
                ReturnType<typeof sidesOfPlane>[0],
            ];
            const area = kept.area + other.area;
            if (Math.min(kept.area, other.area) < 1e-3 * area) return false;
            const apart = norm(sub(mirrorPoint(kept.at, plane), other.at));
            if (Math.abs(kept.area - other.area) > 0.02 * area || apart > 0.01 * across) uneven(one.name);
            return true;
        });
    const gone = new Set<unknown>([...cutAway(shape, problem.supports), ...cutAway(shape, problem.loads)]);
    const still = <T extends { faces: number[] }>(one: T): T => ({
        ...one,
        faces: one.faces.filter((face) => left(shape, face)),
    });
    checkBody(problem.loads, planes, whole);
    return {
        ...problem,
        supports: [
            ...problem.supports
                .filter((one) => !gone.has(one))
                .map((one) => {
                    if (straddled(one).length && one.type === "remote")
                        throw new CannotSolve(
                            `${one.name} ties faces on both sides of the cut together: solve the whole part`,
                        );
                    if (one.type === "displacement")
                        for (const plane of straddled(one)) checkWays(one.name, one.by, plane);
                    return still(one);
                }),
            ...planes.map((plane, p) => ({
                name: "Symmetry",
                type: "symmetry" as const,
                way: plane.way,
                faces: caps.filter((cap) => cap.plane === p).map((cap) => cap.face),
            })),
        ].filter((one) => one.type !== "symmetry" || one.faces.length),
        loads: problem.loads
            .filter((one) => !gone.has(one))
            .map((one) => {
                if (!one.faces.length) return one;
                const over = piecesOf(whole, one.faces);
                for (const plane of straddled(one)) checkTraction(one, over, plane);
                const kept = one.faces.reduce((sum, face) => sum + shape.faces[face]!.area, 0);
                return { ...still(one), whole: { over, kept } };
            }),
    };
}

const uneven = (name: string): never => {
    throw new CannotSolve(`${name} isn't the same on both sides of the cut: solve the whole part`);
};

/** Faces' triangles as points with the area each stands for: three to each, so a moment of them comes out exactly. */
function piecesOf(shape: Shape, faces: number[]): { at: Vec; area: Vec }[] {
    const on = new Set(faces);
    return [...shape.faceOf].flatMap((face, t) => {
        if (!on.has(face)) return [];
        const [a, b, c] = [0, 1, 2].map((k) => corner(shape.positions, shape.indices[3 * t + k]!)) as [Vec, Vec, Vec];
        const area = scale(cross(sub(b, a), sub(c, a)), 1 / 6);
        return [add(a, b), add(b, c), add(c, a)].map((sum) => ({ at: scale(sum, 0.5), area }));
    });
}

/** A displacement that's on both sides of a plane has to hold and move the same ways on both. */
function checkWays(name: string, by: readonly (number | null)[], { way }: Plane): void {
    const held = by.map((x) => (x === null ? 0 : 1));
    const across = held.reduce<number>((sum, one, k) => sum + one * way[k]! ** 2, 0);
    const moved = by.reduce<number>((sum, x, k) => sum + (x ?? 0) * way[k]!, 0);
    if ((across > 1e-9 && across < 1 - 1e-9) || Math.abs(moved) > 1e-9) uneven(name);
}

const differs = (a: Vec, b: Vec, most: number) => norm(sub(a, b)) > 1e-3 * most;

/** A load that's on both sides of a plane has to push the same way on both. */
function checkTraction(load: SolvedLoad, over: { at: Vec; area: Vec }[], plane: Plane): void {
    if (!isTraction(load)) return;
    const push = tractionOf(load, over);
    const all = over.map(({ at, area }) => ({
        here: mirror(push(at, area), plane),
        there: push(mirrorPoint(at, plane), mirror(area, plane)),
    }));
    const most = all.reduce((sum, { here }) => Math.max(sum, norm(here)), 0);
    if (all.some(({ here, there }) => differs(here, there, most))) uneven(load.name);
}

/** What speeds the whole part up has to do the same on both sides of every plane. */
function checkBody(loads: SolvedLoad[], planes: Plane[], { low, high }: Shape): void {
    const corners = Array.from({ length: 8 }, (_, i) => [0, 1, 2].map((k) => (i & (1 << k) ? high : low)[k]!) as Vec);
    for (const load of loads) {
        const push = accelerationAt([load]);
        if (!push) continue;
        const most = corners.reduce((sum, at) => Math.max(sum, norm(push(at))), 0);
        for (const plane of planes)
            if (corners.some((at) => differs(mirror(push(at), plane), push(mirrorPoint(at, plane)), most)))
                uneven(load.name);
    }
}
