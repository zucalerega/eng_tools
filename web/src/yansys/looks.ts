// What's drawn on the part while it's set up: the faces supports and loads are on, colored, and an arrow for each load.

import type { Quantity } from "./calc/units";
import { dot, norm, type Shape, type Vec } from "./fea/shape";
import type { Load } from "./model";
import { fieldUnit, LOAD_DIMS, type Study } from "./resolve";
import { spotOn, type Arrow, type Look } from "./View";

export const COLORS = { support: "#3f7fd6", load: "#d4573b", picked: "#e0a500" };

export type Selected =
    | { kind: "part" | "material" | "mesh" | "requirements" | "report" }
    | { kind: "support" | "load" | "case" | "requirement" | "sheet"; id: string };

export function lookOf(study: Study, shape: Shape | null, selected: Selected, finer: number | null): Look {
    const { model } = study;
    const faces = new Map<number, string>();
    const arrows: Arrow[] = [];
    if (!shape) return { faces, arrows, picking: false };
    const paint = (of: { faces: { face: number }[] }, color: string) =>
        of.faces.forEach(({ face }) => faces.set(face, color));
    const one = selected.kind === "case" ? model.cases.find((each) => each.id === selected.id) : null;
    const loads = one ? model.loads.filter((load) => one.loads.some((each) => each.load === load.id)) : model.loads;
    model.supports.forEach((support) => paint(support, COLORS.support));
    loads.forEach((load) => {
        paint(load, COLORS.load);
        const lit = selected.kind === "load" && selected.id === load.id;
        arrows.push(...arrowsOf(load, study, shape, lit ? COLORS.picked : COLORS.load));
    });
    if (selected.kind === "support")
        model.supports.filter((each) => each.id === selected.id).forEach((each) => paint(each, COLORS.picked));
    if (selected.kind === "load")
        model.loads.filter((each) => each.id === selected.id).forEach((each) => paint(each, COLORS.picked));
    if (selected.kind === "mesh") {
        faces.clear();
        arrows.length = 0;
        model.mesh.faces.forEach((each, i) => paint(each, i === finer ? COLORS.picked : COLORS.support));
    }
    const picking =
        selected.kind === "support" ||
        (selected.kind === "mesh" && finer !== null) ||
        (selected.kind === "load" &&
            !["acceleration", "temperature"].includes(model.loads.find((each) => each.id === selected.id)?.type ?? ""));
    return { faces, arrows, picking };
}

function arrowsOf(load: Load, study: Study, shape: Shape, color: string): Arrow[] {
    const dims = LOAD_DIMS[load.type];
    const read = (text: string | undefined): number => {
        const found: Quantity | undefined = text?.trim()
            ? study.book.field(text, dims, fieldUnit(dims, study.model)).quantity
            : undefined;
        return found?.value ?? 0;
    };
    const faces = load.faces.filter(({ face }) => shape.faces[face]);
    if (load.type === "temperature") return [];
    if (load.type === "pressure" || (load.type === "force" && load.direction === "normal")) {
        const pulls = read(load.magnitude) < 0;
        return faces.map(({ face }) => {
            const { at, out } = spotOn(shape, face);
            return { at, way: pulls ? out : (out.map((x) => -x) as Vec), pull: pulls, color };
        });
    }
    const way: Vec = [read(load.x), read(load.y), read(load.z)];
    if (norm(way) === 0) return [];
    if (load.type === "acceleration")
        return [{ at: shape.low.map((x, k) => (x + shape.high[k]!) / 2) as Vec, way, pull: true, color }];
    return faces.map(({ face }) => {
        const { at, out } = spotOn(shape, face);
        return { at, way, pull: dot(out, way) > 0, color };
    });
}
