// An analysis's model, as it's saved, and every change to one. A model is of one part, at one version, of one material;
// it has supports and loads on the part's faces, load cases that put loads together, requirements that say what has to
// come of them, and sheets. A field that's a number (a pressure, a factor, a limit) is kept as it was typed: a number, a
// quantity ("5 kN"), or a formula of the sheets' names ("=1.5*MEOP"), worked out by calc/book.ts.

import type { SheetData } from "./calc/book";
import type { UnitSystem } from "./calc/units";

export const FORMAT = 1;

/** A face picked, and enough of it to find it again in the part's next version, where its number may be another's. */
export interface FaceRef {
    face: number;
    area: number; // mm²
    at: [number, number, number]; // its middle, mm
}

export interface PartRef {
    file: number; // Vault's file
    version: number;
    path: string;
    configuration: string; // "" for a STEP file
    body: number; // which of its solids
}

export interface MaterialProperties {
    youngs_modulus: number; // SI, all of them
    poissons_ratio: number;
    density: number;
    yield_strength: number | null;
    ultimate_strength: number | null;
    thermal_expansion: number | null;
    conductivity: number | null;
}

export interface MaterialRef {
    from: string; // "library:al-6061-t6", or "card:12"
    overrides?: Partial<MaterialProperties>; // this analysis's own, over the card's
}

export type SupportType = "fixed" | "frictionless" | "cylindrical" | "displacement";
export interface Support {
    id: string;
    name: string;
    type: SupportType;
    faces: FaceRef[];
    /** displacement: how far each way; "" is free to move. */
    x?: string;
    y?: string;
    z?: string;
    /** cylindrical: which ways it's held, in the hole's own directions. */
    radial?: boolean;
    axial?: boolean;
    tangential?: boolean;
    note?: string;
}

export type LoadType = "force" | "pressure" | "moment" | "bearing" | "acceleration" | "temperature";
export interface Load {
    id: string;
    name: string;
    type: LoadType;
    faces: FaceRef[]; // none for an acceleration or a temperature, which are the whole part's
    /** pressure, temperature, and a force straight into its faces. */
    magnitude?: string;
    /** force, moment, bearing, acceleration: each way's part. */
    x?: string;
    y?: string;
    z?: string;
    /** force: "vector" (x, y, z), or "normal" (magnitude, into the faces). */
    direction?: "vector" | "normal";
    /** temperature: what the part's stress-free at. */
    reference?: string;
    note?: string;
}

export type CaseType = "static" | "modal" | "buckling";
export interface LoadCase {
    id: string;
    name: string;
    type: CaseType;
    loads: { load: string; factor: string }[];
    modes?: number; // modal, and buckling: how many
    note?: string; // what it's a case of, and why its factors are what they are
}

export type RequirementCheck =
    | { type: "result"; case: string; measure: string }
    | { type: "formula"; text: string } // "=MS_burst"
    | { type: "manual"; met: boolean | null };
export interface Requirement {
    id: string;
    name: string; // its number, "STR-04"
    text: string; // what has to be so
    source?: string; // where it's from
    check: RequirementCheck;
    op: ">=" | "<=";
    limit: string;
    note?: string;
}

export interface MeshSettings {
    size: string; // "" is the size Yansys picks for the part
    curvature: number; // elements to a full turn of a curve; 0: curves aren't refined
    faces: { faces: FaceRef[]; size: string }[]; // finer on these
}

export interface Model {
    format: number;
    part: PartRef | null;
    material: MaterialRef | null;
    units: UnitSystem;
    mesh: MeshSettings;
    supports: Support[];
    loads: Load[];
    cases: LoadCase[];
    requirements: Requirement[];
    sheets: SheetData[];
    note?: string;
}

/** A model as it came from the server, with whatever a newer page adds given its default. */
export function modelFrom(sent: Record<string, unknown>): Model {
    const model = sent as unknown as Partial<Model>;
    return {
        ...model,
        format: FORMAT,
        part: model.part ?? null,
        material: model.material ?? null,
        units: model.units ?? "SI",
        mesh: { size: "", curvature: 16, faces: [], ...model.mesh },
        supports: model.supports ?? [],
        loads: model.loads ?? [],
        cases: model.cases ?? [],
        requirements: model.requirements ?? [],
        sheets: model.sheets ?? [],
    };
}

export type Kind = "supports" | "loads" | "cases" | "requirements" | "sheets";

export const newId = (): string => crypto.randomUUID().slice(0, 8);

/** "Load 3": the first number not in use. */
export function freshName(word: string, taken: { name: string }[]): string {
    for (let n = taken.length + 1; ; n++) {
        if (!taken.some((one) => one.name === `${word} ${n}`)) return `${word} ${n}`;
    }
}

export function changeItem<K extends Kind>(
    model: Model,
    kind: K,
    id: string,
    change: Partial<Model[K][number]>,
): Model {
    const items = model[kind] as Model[K][number][];
    return { ...model, [kind]: items.map((one) => (one.id === id ? { ...one, ...change } : one)) };
}

/** Take an item out, and whatever needs it: a load out of the load cases that apply it. A requirement of a load case
 * that's gone stays, to be pointed at another. */
export function removeItem(model: Model, kind: Kind, id: string): Model {
    const items = model[kind] as { id: string }[];
    const without = { ...model, [kind]: items.filter((one) => one.id !== id) };
    if (kind !== "loads") return without;
    return {
        ...without,
        cases: without.cases.map((one) => ({ ...one, loads: one.loads.filter((each) => each.load !== id) })),
    };
}

export const SUPPORT_TYPES: Record<SupportType, { label: string; hint: string }> = {
    fixed: { label: "Fixed", hint: "The faces can't move at all, as if welded to something rigid" },
    frictionless: { label: "Frictionless", hint: "The faces slide along themselves, but not in or out" },
    cylindrical: { label: "Cylindrical", hint: "A hole or shaft, held in the directions you pick" },
    displacement: { label: "Displacement", hint: "The faces move as far as you say, or freely, each way" },
};
export const LOAD_TYPES: Record<LoadType, { label: string; hint: string }> = {
    force: { label: "Force", hint: "A total force, spread evenly over the faces" },
    pressure: { label: "Pressure", hint: "Pushes straight into the faces (negative pulls)" },
    moment: { label: "Moment", hint: "A total moment, about the middle of the faces" },
    bearing: { label: "Bearing load", hint: "A pin or bolt pushing on one side of a hole" },
    acceleration: {
        label: "Acceleration",
        hint: "The part speeds up this way, and its own weight resists. Standing on Earth is 1 g, up",
    },
    temperature: { label: "Temperature", hint: "The whole part, at a temperature: it grows or shrinks" },
};
export const CASE_TYPES: Record<CaseType, { label: string; hint: string }> = {
    static: { label: "Static", hint: "Stress, and how far it moves, under steady loads" },
    modal: { label: "Modal", hint: "The frequencies it rings at, and their shapes" },
    buckling: { label: "Buckling", hint: "How many times these loads it takes before it buckles" },
};
