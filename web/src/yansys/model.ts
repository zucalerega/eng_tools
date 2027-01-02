// An analysis's model, as it's saved, and every change to one. A model is of one part, at one version, of one material;
// it has supports and loads on the part's faces, load cases that put loads together, requirements that say what has to
// come of them, and sheets. A field that's a number (a pressure, a factor, a limit) is kept as it was typed: a number, a
// quantity ("5 kN"), or a formula of the sheets' names ("=1.5*MEOP"), worked out by calc/book.ts.

import type { SheetData } from "./calc/book";
import type { UnitSystem } from "./calc/units";
import type { FanMesh, Method } from "./fea/mesh";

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

/** A material's properties, in SI, each at 20 °C. */
export interface MaterialProperties {
    youngs_modulus: number;
    poissons_ratio: number;
    density: number;
    yield_strength: number | null;
    ultimate_strength: number | null;
    compressive_yield_strength?: number | null;
    shear_strength?: number | null; // ultimate
    elongation: number | null; // at break, of its length: 0.12 is 12%
    thermal_expansion: number | null; // in a table, the mean from 20 °C to each temperature
    conductivity: number | null;
    specific_heat?: number | null;
    /** How a property goes with temperature: K, and its value there, going up. */
    tables?: Partial<Record<PropertyKey, Rows>>;
    sources?: Partial<Record<PropertyKey, string>>; // where a property's from, when it isn't the card's own source
}
export type Rows = [kelvin: number, value: number][];
export type PropertyKey = Exclude<keyof MaterialProperties, "tables" | "sources">;

export interface MaterialRef {
    from: string; // "library:al-6061-t6", or "card:12"
    overrides?: Partial<Record<PropertyKey, number | null>>; // this analysis's own, over the card's
}

/** A point, as it's typed: "" is 0, or the middle of the faces where the type says so. */
export interface Located {
    px?: string;
    py?: string;
    pz?: string;
}

export type SupportType =
    "fixed" | "displacement" | "remote" | "frictionless" | "cylindrical" | "elastic" | "compression";
export interface Support extends Located {
    id: string;
    name: string;
    type: SupportType;
    faces: FaceRef[];
    /** displacement, remote: how far each way; "" is free to move. */
    x?: string;
    y?: string;
    z?: string;
    /** remote: how far it turns about each way, at its point (px, py, pz; "" is the middle of its faces). */
    rx?: string;
    ry?: string;
    rz?: string;
    /** elastic: how hard it pushes back, for each area and distance. */
    stiffness?: string;
    /** cylindrical: which ways it's held, in the hole's own directions. */
    radial?: boolean;
    axial?: boolean;
    tangential?: boolean;
    suppressed?: boolean; // disabled without deleting it, skipped when solving
    note?: string;
}

export type LoadType =
    | "force"
    | "remote_force"
    | "pressure"
    | "hydrostatic"
    | "moment"
    | "bearing"
    | "gravity"
    | "acceleration"
    | "rotation"
    | "spin"
    | "mass"
    | "temperature";
export const AXES = ["+x", "-x", "+y", "-y", "+z", "-z"] as const;
export type Axis = (typeof AXES)[number];
export interface Load extends Located {
    id: string;
    name: string;
    type: LoadType;
    faces: FaceRef[]; // none for those that are the whole part's (WHOLE)
    /** pressure, temperature, mass, and a force normal to its faces; hydrostatic, gravity: the acceleration, "" for 1 g. */
    magnitude?: string;
    /** force, remote force, moment, bearing, acceleration, rotation, spin: each way's part. A remote force is at its
     * point; a rotation and a spin are about theirs. */
    x?: string;
    y?: string;
    z?: string;
    /** force: "vector" (x, y, z), or "normal" (magnitude, into the faces). */
    direction?: "vector" | "normal";
    /** gravity, hydrostatic: the way gravity pulls. */
    axis?: Axis;
    /** hydrostatic: the fluid's density, and where its surface is along gravity's axis. */
    density?: string;
    level?: string;
    /** temperature: what the part's stress-free at. */
    reference?: string;
    suppressed?: boolean; // disabled without deleting it, skipped when solving
    note?: string;
}
/** Loads on the whole part, not on faces. */
export const WHOLE: readonly LoadType[] = ["gravity", "acceleration", "rotation", "spin", "temperature"];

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
    method?: Method; // automatic, where it isn't said
    order?: "quadratic" | "linear"; // quadratic, where it isn't said
    fan?: FanMesh; // sweep: what its ends are meshed with
    divisions?: number; // sweep: its layers; 0: as the size makes them
    source?: FaceRef | null; // sweep: the face it starts from; null: whichever suits
    growth?: number; // how many times bigger the next element may be; GROWTH where it isn't said
    smallest?: string; // the least that curves and thin places make it; "" is a sixth of the size
    gap?: number; // elements across a thin place; 0: thin places aren't refined
    defeature?: string; // faces narrower than this are left out; "" is none
}
export const GROWTH = 1.4;

/** A mesh control on some of the part, over what the mesh's settings say. */
export type ControlType = "face" | "edge" | "body" | "refinement" | "suppress";
export interface MeshControl extends Located {
    id: string;
    name: string;
    type: ControlType;
    faces: FaceRef[]; // none for a sphere of influence
    size?: string; // face, edge, body
    divisions?: number; // edge: how many elements each is cut into, in place of a size; 0: by size
    level?: number; // refinement: 1 to 3
    radius?: string; // body: the sphere's, about its point
    suppressed?: boolean; // disabled without deleting it, skipped when meshing
    note?: string;
}

/** The piece of the part that's solved in place of all of it, where it's symmetric: half, on one side of a plane square
 * to an axis, or a sector about one. */
export type SymmetryType = "half" | "sector";
export interface Symmetry extends Located {
    type: SymmetryType;
    axis: "x" | "y" | "z";
    position?: string; // half: where the plane is along its axis; "" is the part's middle
    keep?: "+" | "-"; // half: the side that's solved; + where it isn't said
    /** sector: 1 of this many, about the axis through its point ("" is the part's biggest round face's). */
    count?: number;
    middle?: FaceRef | null; // sector: a face in its middle, such as a bolt's hole; its number's -1 once it's lost
    angle?: string; // sector: its middle, turned from that face, or from the first of the other two axes
}

export interface Model {
    format: number;
    part: PartRef | null;
    symmetry?: Symmetry | null; // none: the whole part
    material: MaterialRef | null;
    units: UnitSystem;
    mesh: MeshSettings;
    controls: MeshControl[];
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
    // Face sizings were the mesh's own list, before there were other controls.
    const { faces: sized, ...mesh } = (model.mesh ?? {}) as Partial<MeshSettings> & {
        faces?: { faces: FaceRef[]; size: string }[];
    };
    const were = (sized ?? []).map((one, i): MeshControl => ({
        id: `sizing-${i + 1}`,
        name: i ? `Face sizing ${i + 1}` : "Face sizing",
        type: "face",
        ...one,
    }));
    return {
        ...model,
        format: FORMAT,
        part: model.part ?? null,
        material: model.material ?? null,
        units: model.units ?? "SI",
        mesh: { size: "", curvature: 16, ...mesh },
        controls: [...were, ...(model.controls ?? [])],
        supports: model.supports ?? [],
        loads: model.loads ?? [],
        cases: model.cases ?? [],
        requirements: model.requirements ?? [],
        sheets: model.sheets ?? [],
    };
}

export type Kind = "controls" | "supports" | "loads" | "cases" | "requirements" | "sheets";
export type SuppressibleKind = "controls" | "supports" | "loads";

export const KINDS: readonly Kind[] = ["controls", "supports", "loads", "cases", "requirements", "sheets"];
export const isSuppressibleKind = (kind: Kind): kind is SuppressibleKind =>
    kind === "controls" || kind === "supports" || kind === "loads";

export const newId = (): string => crypto.randomUUID().slice(0, 8);

/** "Force", or "Force 2": the first that's not in use. */
export function freshName(word: string, taken: { name: string }[]): string {
    for (let n = 1; ; n++) {
        const name = n > 1 ? `${word} ${n}` : word;
        if (!taken.some((one) => one.name.toLowerCase() === name.toLowerCase())) return name;
    }
}

/** The next free name for a copy: "Force" -> "Force 2", "Force 2" -> "Force 3", "Bolt 1" -> "Bolt 2". */
export function nextCopyName(name: string, taken: { name: string }[]): string {
    const numbered = /^(.*) (\d+)$/.exec(name);
    if (numbered) {
        const [, prefix, digits] = numbered;
        for (let n = Number(digits) + 1; ; n++) {
            const candidate = `${prefix} ${n}`;
            if (!taken.some((one) => one.name.toLowerCase() === candidate.toLowerCase())) return candidate;
        }
    }
    return freshName(name, taken);
}

/** A copied outline item, kept in the browser so Paste works across tabs and analyses. */
export interface CopiedItem<K extends Kind = Kind> {
    yansys: 1;
    kind: K;
    item: Model[K][number];
}

export function copyItem<K extends Kind>(model: Model, kind: K, id: string): CopiedItem<K> | null {
    const found = (model[kind] as Model[K][number][]).find((one) => one.id === id);
    return found ? { yansys: 1, kind, item: structuredClone(found) } : null;
}

export function readClip(text: string): CopiedItem | null {
    try {
        const parsed = JSON.parse(text) as Partial<CopiedItem>;
        if (parsed?.yansys !== 1 || !KINDS.includes(parsed.kind as Kind)) return null;
        if (!parsed.item || typeof parsed.item !== "object") return null;
        if (typeof parsed.item.id !== "string" || typeof parsed.item.name !== "string") return null;
        return parsed as CopiedItem;
    } catch {
        return null;
    }
}

/** Add a copy of an item to its own list with a fresh id and incremented name. Loads aren't added to load cases. */
export function pasteItem(model: Model, clip: CopiedItem): { model: Model; kind: Kind; id: string } {
    const id = newId();
    const list = model[clip.kind] as { id: string; name: string }[];
    const item = {
        ...structuredClone(clip.item),
        id,
        name: nextCopyName(clip.item.name, list),
    };
    return {
        model: { ...model, [clip.kind]: [...list, item] },
        kind: clip.kind,
        id,
    };
}

/** Duplicate an item in place at the end of its list with a fresh id and incremented name. */
export function duplicateItem<K extends Kind>(model: Model, kind: K, id: string): { model: Model; id: string } | null {
    const clip = copyItem(model, kind, id);
    if (!clip) return null;
    const made = pasteItem(model, clip);
    return { model: made.model, id: made.id };
}

/** Toggle whether a mesh control, support, or load is disabled without deleting it. */
export function toggleSuppressed<K extends SuppressibleKind>(model: Model, kind: K, id: string): Model {
    const items = model[kind] as (Model[K][number] & { suppressed?: boolean })[];
    return {
        ...model,
        [kind]: items.map((one) => {
            if (one.id !== id) return one;
            if (one.suppressed) {
                const { suppressed: _, ...rest } = one;
                return rest;
            }
            return { ...one, suppressed: true };
        }),
    };
}

/** A thing's name once it's of another type: the new type's, unless someone named it. */
export function renamed(one: { name: string }, was: string, is: string, all: { name: string }[]): string {
    const own = one.name.startsWith(was) && /^( \d+)?$/.test(one.name.slice(was.length));
    return own
        ? freshName(
              is,
              all.filter((each) => each !== one),
          )
        : one.name;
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

type Labels<T extends string> = Record<T, { label: string }>;
export const SUPPORT_TYPES: Labels<SupportType> = {
    fixed: { label: "Fixed support" },
    displacement: { label: "Displacement" },
    remote: { label: "Remote displacement" },
    frictionless: { label: "Frictionless support" },
    cylindrical: { label: "Cylindrical support" },
    elastic: { label: "Elastic support" },
    compression: { label: "Compression only support" },
};
export const LOAD_TYPES: Labels<LoadType> = {
    force: { label: "Force" },
    remote_force: { label: "Remote force" },
    pressure: { label: "Pressure" },
    hydrostatic: { label: "Hydrostatic pressure" },
    moment: { label: "Moment" },
    bearing: { label: "Bearing load" },
    gravity: { label: "Standard Earth gravity" },
    acceleration: { label: "Acceleration" },
    rotation: { label: "Rotational velocity" },
    spin: { label: "Rotational acceleration" },
    mass: { label: "Distributed mass" },
    temperature: { label: "Thermal condition" },
};
export const CASE_TYPES: Labels<CaseType> = {
    static: { label: "Static structural" },
    modal: { label: "Modal" },
    buckling: { label: "Eigenvalue buckling" },
};
export const SYMMETRY_TYPES: Labels<SymmetryType> = {
    half: { label: "Half" },
    sector: { label: "Sector" },
};
export const CONTROL_TYPES: Labels<ControlType> = {
    face: { label: "Face sizing" },
    edge: { label: "Edge sizing" },
    body: { label: "Sphere of influence" },
    refinement: { label: "Refinement" },
    suppress: { label: "Suppress faces" },
};
export const METHODS: Labels<Method> = {
    automatic: { label: "Automatic" },
    tetrahedra: { label: "Tetrahedrons" },
    sweep: { label: "Sweep" },
};
export const FANS: Labels<FanMesh> = {
    quad_tri: { label: "Quad/Tri" },
    tri: { label: "All Tri" },
    quad: { label: "All Quad" },
};
/** The loads that act in a load case of a type: in a modal one, masses, and a
 * temperature for the material's properties, as nothing pushes on it. */
export const acts = (load: Load, type: CaseType): boolean =>
    type !== "modal" || load.type === "mass" || load.type === "temperature";
