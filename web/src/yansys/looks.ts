// What's drawn on the part while it's set up: the faces supports, loads, and mesh controls are on, colored, an arrow for
// each load, and where the mesh is finer.

import type { Piece } from "./fea/cut";
import { dot, norm, scale, type Shape, type Vec } from "./fea/shape";
import { WHOLE, type Load, type Located } from "./model";
import { centroidOf, fieldUnit, gravityOf, LENGTH, LOAD_DIMS, unitVec, type Study } from "./resolve";
import { spotOn, type Look } from "./View";

export const COLORS = { support: "#3f7fd6", load: "#d4573b", picked: "#e0a500", gone: "#e4e7ec" };

export type Selected =
    | { kind: "part" | "material" | "mesh" | "requirements" | "report" }
    | { kind: "control" | "support" | "load" | "case" | "requirement" | "sheet"; id: string };

export function lookOf(study: Study, shape: Shape | null, selected: Selected): Look {
    const { model } = study;
    const look: Look = { faces: new Map(), arrows: [], points: [], spheres: [], picking: false };
    if (!shape) return look;
    const id = "id" in selected ? selected.id : null;
    const paint = (of: { faces: { face: number }[] }, color: string) =>
        of.faces.forEach(({ face }) => look.faces.set(face, color));
    if (selected.kind === "mesh" || selected.kind === "control") {
        // The one selected last, so it's over the others. Suppressed controls show only when selected, in gray.
        for (const one of [...model.controls].sort((a, b) => Number(a.id === id) - Number(b.id === id))) {
            if (one.suppressed && one.id !== id) continue;
            const color = one.suppressed
                ? COLORS.gone
                : one.id === id
                  ? COLORS.picked
                  : one.type === "suppress"
                    ? COLORS.gone
                    : COLORS.support;
            paint(one, color);
            const radius = one.type === "body" ? read(study, one.radius, LENGTH) * 1e3 : 0;
            if (radius > 0) look.spheres.push({ at: pointOf(study, one, [0, 0, 0]), radius, color });
        }
        look.picking = selected.kind === "control";
        return look;
    }
    const one = selected.kind === "case" ? model.cases.find((each) => each.id === id) : null;
    const loads = one ? model.loads.filter((load) => one.loads.some((each) => each.load === load.id)) : model.loads;
    for (const support of model.supports) {
        if (support.suppressed && support.id !== id) continue;
        const color = support.suppressed ? COLORS.gone : support.id === id ? COLORS.picked : COLORS.support;
        paint(support, color);
        if (support.type === "remote" && support.faces.some(({ face }) => shape.faces[face]?.area))
            look.points.push({ at: pointOf(study, support, middleOf(support, shape)), color });
    }
    for (const load of loads) {
        if (load.suppressed) {
            if (load.id === id && !WHOLE.includes(load.type)) paint(load, COLORS.gone);
            continue;
        }
        const color = load.id === id ? COLORS.picked : COLORS.load;
        if (!WHOLE.includes(load.type)) paint(load, COLORS.load);
        draw(look, load, study, shape, color);
    }
    // What's selected is in its own color over whatever shares its faces.
    [...model.supports, ...model.loads]
        .filter((each) => each.id === id)
        .forEach((each) => paint(each, each.suppressed ? COLORS.gone : COLORS.picked));
    const load = model.loads.find((each) => each.id === id);
    look.picking = selected.kind === "support" || Boolean(load && !WHOLE.includes(load.type));
    return look;
}

/** What a field comes to, in SI; 0 until it's something. */
const read = (study: Study, text: string | undefined, dims: typeof LENGTH): number =>
    (text?.trim() && study.book.field(text, dims, fieldUnit(dims, study.model)).quantity?.value) || 0;
const pointOf = (study: Study, one: Located, blank: Vec): Vec =>
    [one.px, one.py, one.pz].map((text, k) => (text?.trim() ? read(study, text, LENGTH) * 1e3 : blank[k]!)) as Vec;
/** Faces' middle, on the whole part where the shape's a piece of it. */
const middleOf = ({ faces }: { faces: { face: number }[] }, shape: Shape): Vec =>
    centroidOf(
        faces.map(({ face }) => face).filter((face) => shape.faces[face]),
        "cut" in shape ? (shape as Piece).cut.whole : shape,
    );

/** A load's arrows, and its point. */
function draw(look: Look, load: Load, study: Study, shape: Shape, color: string): void {
    const dims = LOAD_DIMS[load.type];
    const faces = load.faces.filter(({ face }) => shape.faces[face]?.area); // some may be cut away
    const middle = scale(shape.low.map((x, k) => x + shape.high[k]!) as Vec, 0.5);
    const way: Vec = [read(study, load.x, dims), read(study, load.y, dims), read(study, load.z, dims)];
    const free = (at: Vec, along: Vec) => norm(along) > 0 && look.arrows.push({ at, way: along, pull: true, color });
    switch (load.type) {
        case "temperature":
        case "mass":
            return;
        case "gravity":
            free(middle, unitVec(gravityOf(load)));
            return;
        case "acceleration":
            free(middle, way);
            return;
        case "rotation":
        case "spin": {
            const at = pointOf(study, load, [0, 0, 0]);
            look.points.push({ at, color });
            free(at, way);
            return;
        }
        case "remote_force": {
            if (!faces.length) return;
            const at = pointOf(study, load, middleOf(load, shape));
            look.points.push({ at, color });
            if (norm(way) > 0) look.arrows.push({ at, way, color });
            return;
        }
        default:
    }
    const inward = load.type === "pressure" || load.type === "hydrostatic" || load.direction === "normal";
    for (const { face } of faces) {
        const { at, out } = spotOn(shape, face);
        if (inward && load.type !== "moment" && load.type !== "bearing") {
            const pulls = load.type !== "hydrostatic" && read(study, load.magnitude, dims) < 0;
            look.arrows.push({ at, way: pulls ? out : scale(out, -1), pull: pulls, color });
        } else if (norm(way) > 0) look.arrows.push({ at, way, pull: dot(out, way) > 0, color });
    }
}
