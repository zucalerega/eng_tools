// From the model as it's typed to what's solved: its book (the sheets, which read the load cases' results and the
// material), each load case's fields worked out, a key that says whether a result is still of the model as it is, and
// each requirement checked.

import type { CaseResult, Materials } from "./api";
import { Book } from "./calc/book";
import { CalcError } from "./calc/formula";
import { defaultUnit, formatQuantity, NONE, parseUnit, type Dims, type Quantity, type Unit } from "./calc/units";
import { axisOf, CannotSolve, type Problem, type SolvedLoad, type SolvedSupport } from "./fea/deck";
import { SOLVER } from "./fea/kernels";
import type { MeshJob } from "./fea/mesh";
import { MEASURES } from "./fea/results";
import { suggestedSize, type Shape, type Vec } from "./fea/shape";
import { materialNames, materialOf, type Resolved } from "./cards";
import {
    SUPPORT_TYPES,
    type Load,
    type LoadCase,
    type LoadType,
    type Model,
    type Requirement,
    type Support,
} from "./model";

export const LENGTH: Dims = [1, 0, 0, 0, 0];
const FORCE: Dims = [1, 1, -2, 0, 0];
/** What a load's x, y, z, or magnitude is. */
export const LOAD_DIMS: Record<LoadType, Dims> = {
    force: FORCE,
    bearing: FORCE,
    pressure: [-1, 1, -2, 0, 0],
    moment: [2, 1, -2, 0, 0],
    acceleration: [1, 0, -2, 0, 0],
    temperature: [0, 0, 0, 1, 0],
};
export const ROOM = "20 °C";

/** Everything a model comes to, worked out together: made again whenever any of it changes. */
export interface Study {
    model: Model;
    book: Book;
    material: Resolved | null;
    results: Map<string, CaseResult>; // by load case, the ones still of the model as it is
    stale: Map<string, CaseResult>; // and the ones that aren't
    cases: Map<string, Resolution>;
}

export interface Resolution {
    problems: string[]; // what has to be put right before it can be solved
    key: string;
    problem: ((shape: Shape) => Problem) | null;
}

export function study(model: Model, all: Materials, kept: CaseResult[]): Study {
    const material = materialOf(model.material, all);
    const results = new Map<string, CaseResult>();
    const stale = new Map<string, CaseResult>();
    const cases = new Map<string, Resolution>();
    // A load case's loads may read another's result, through the sheets, whose own loads have to be known first. So
    // results are found as they're asked for, and what goes around in a circle has none.
    const looking = new Set<string>();
    const resolutionOf = (one: LoadCase): Resolution => {
        const known = cases.get(one.id);
        if (known) return known;
        looking.add(one.id);
        const made = resolve(model, one, book, material);
        looking.delete(one.id);
        cases.set(one.id, made);
        const result = kept.find((each) => each.case === one.id);
        if (result) (result.inputs === made.key ? results : stale).set(one.id, result);
        return made;
    };
    const book: Book = new Book(
        model.sheets,
        {
            names: materialNames(material),
            result: (name, measure) => {
                const one = model.cases.find((each) => each.name.toLowerCase() === name.toLowerCase());
                if (!one) throw new CalcError(`There's no load case called ${name}`);
                if (!Object.hasOwn(MEASURES, measure) || MEASURES[measure]!.of !== one.type)
                    throw new CalcError(`${one.name} has no ${measure}: try ${measuresOf(one).join(", ")}`);
                if (looking.has(one.id))
                    throw new CalcError(`${one.name}'s loads go in a circle, through its own result`);
                resolutionOf(one);
                const value = results.get(one.id)?.values[measure];
                if (typeof value !== "number")
                    throw new CalcError(
                        results.has(one.id)
                            ? `${one.name} came to no ${MEASURES[measure]!.label.toLowerCase()}`
                            : `${one.name} ${stale.has(one.id) ? "has changed since it was solved" : "isn't solved yet"}`,
                    );
                return { value, dims: MEASURES[measure]!.dims };
            },
        },
        model.units,
    );
    model.cases.forEach(resolutionOf);
    return { model, book, material, results, stale, cases };
}

export const measuresOf = (one: LoadCase): string[] =>
    Object.keys(MEASURES).filter((key) => MEASURES[key]!.of === one.type);

/** The unit a field takes a plain number in, and shows beside it. */
export const fieldUnit = (dims: Dims, model: Model): Unit =>
    dims === LOAD_DIMS.acceleration ? parseUnit("g0")! : defaultUnit(dims, model.units);

function resolve(model: Model, one: LoadCase, book: Book, material: Resolved | null): Resolution {
    const problems: string[] = [];
    const read = (of: string, field: string, text: string | undefined, dims: Dims): number => {
        const found = book.field(text ?? "", dims, fieldUnit(dims, model));
        if (found.error) problems.push(`${of}: ${field ? `${field}: ` : ""}${lower(found.error)}`);
        return found.quantity?.value ?? 0;
    };
    if (!model.part) problems.push("Pick a part");
    if (!material) problems.push("Pick a material");
    const supports = model.supports.map((support) => {
        if (!support.faces.length) problems.push(`${support.name}: pick its faces`);
        const by = (["x", "y", "z"] as const).map((way) =>
            support.type === "displacement" && support[way]?.trim()
                ? read(support.name, way, support[way], LENGTH) * 1e3
                : null,
        );
        if (support.type === "displacement" && by.every((each) => each === null))
            problems.push(`${support.name}: say how far it moves at least one way (0 holds it)`);
        if (support.type === "cylindrical" && !(support.radial || support.axial || support.tangential))
            problems.push(`${support.name}: pick at least one way it's held`);
        return { support, by };
    });
    if (!model.supports.length && one.type !== "modal") problems.push("Add a support");
    const loads =
        one.type === "modal"
            ? []
            : one.loads.flatMap(({ load: id, factor }) => {
                  const load = model.loads.find((each) => each.id === id);
                  if (!load) return [];
                  const times = read(`${load.name} in ${one.name}`, "its factor", factor, NONE);
                  return [loadOf(load, times, read, problems)];
              });
    if (one.type !== "modal" && !one.loads.length && !supports.some(({ by }) => by.some((each) => each)))
        problems.push("Give it a load");
    const sized = (text: string, of: string) => (text.trim() ? read(of, "", text, LENGTH) * 1e3 : 0);
    const size = sized(model.mesh.size, "The mesh's size");
    if (size < 0) problems.push("The mesh's size has to be more than 0");
    const finer = model.mesh.faces.map((each) => ({
        faces: each.faces.map((ref) => ref.face),
        size: sized(each.size, "A finer face's size"),
    }));
    if (loads.some((load) => load.type === "temperature") && material && material.properties.thermal_expansion === null)
        problems.push(`${material.name} has no thermal expansion, which a temperature needs: add it to its card`);
    const modes = Math.min(Math.max(Math.round(one.modes ?? (one.type === "modal" ? 6 : 3)), 1), 30);
    const key = hash(
        JSON.stringify([
            SOLVER,
            model.part && [model.part.file, model.part.version, model.part.configuration, model.part.body],
            material && [
                material.properties.youngs_modulus,
                material.properties.poissons_ratio,
                material.properties.density,
                material.properties.yield_strength,
                material.properties.ultimate_strength,
                material.properties.thermal_expansion,
            ],
            [size, model.mesh.curvature, finer],
            supports.map(({ support, by }) => [
                support.type,
                support.faces.map((ref) => ref.face),
                by,
                support.type === "cylindrical" && [support.radial, support.axial, support.tangential],
            ]),
            loads.map(({ name: _, ...rest }) => rest),
            one.type,
            one.type === "static" ? 1 : modes,
        ]),
    );
    const properties = material?.properties;
    return {
        problems: [...new Set(problems)],
        key,
        problem:
            problems.length || !properties
                ? null
                : (shape) => ({
                      type: one.type,
                      modes,
                      loads,
                      material: {
                          modulus: properties.youngs_modulus / 1e6,
                          poisson: properties.poissons_ratio,
                          density: properties.density * 1e-12,
                          expansion: properties.thermal_expansion,
                      },
                      supports: supports.map(({ support, by }) => supportOf(support, by, shape)),
                  }),
    };
}

type Read = (of: string, field: string, text: string | undefined, dims: Dims) => number;

function loadOf(load: Load, times: number, read: Read, problems: string[]): SolvedLoad {
    const { name } = load;
    const faces = load.faces.map((ref) => ref.face);
    const dims = LOAD_DIMS[load.type];
    if (!faces.length && load.type !== "acceleration" && load.type !== "temperature")
        problems.push(`${name}: pick its faces`);
    // In mm, N, and MPa.
    const per = { force: 1, bearing: 1, pressure: 1e-6, moment: 1e3, acceleration: 1e3, temperature: 1 }[load.type];
    const magnitude = () => read(name, "", load.magnitude, dims) * per * times;
    const vector = (): Vec => {
        const made = (["x", "y", "z"] as const).map((way) =>
            load[way]?.trim() ? read(name, way, load[way], dims) * per * times : 0,
        ) as Vec;
        if (!load.x?.trim() && !load.y?.trim() && !load.z?.trim())
            problems.push(`${name}: say how much, in x, y, or z`);
        else if (load.type === "bearing" && made.every((each) => each === 0))
            problems.push(`${name}: a bearing load needs a direction, so it can't be 0`);
        return made;
    };
    switch (load.type) {
        case "force":
            return load.direction === "normal"
                ? { name, faces, type: "push", force: magnitude() }
                : { name, faces, type: "force", force: vector() };
        case "bearing":
            return { name, faces, type: "bearing", force: vector() };
        case "pressure":
            return { name, faces, type: "pressure", pressure: magnitude() };
        case "moment":
            return { name, faces, type: "moment", moment: vector() };
        case "acceleration":
            return { name, faces: [], type: "acceleration", acceleration: vector() };
        case "temperature": {
            const [at, from] = [
                read(name, "", load.magnitude, dims),
                read(name, "stress-free at", load.reference || ROOM, dims),
            ];
            return { name, faces: [], type: "temperature", change: (at - from) * times };
        }
    }
}

function supportOf(support: Support, by: (number | null)[], shape: Shape): SolvedSupport {
    const { name, type } = support;
    const faces = support.faces.map((ref) => ref.face);
    if (faces.some((face) => !shape.faces[face])) throw new CannotSolve(`${name}: pick its faces again`);
    switch (type) {
        case "displacement":
            return { name, faces, type, by: by as [number | null, number | null, number | null] };
        case "cylindrical":
            return {
                name,
                faces,
                type,
                ...axisOf(
                    name,
                    faces.map((face) => shape.faces[face]!),
                ),
                radial: Boolean(support.radial),
                axial: Boolean(support.axial),
                tangential: Boolean(support.tangential),
            };
        default:
            return { name, faces, type };
    }
}

export const lower = (text: string) => (/^[A-Z][a-z']/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);

/** How the part's meshed: its element size, and each face's own, in mm. */
export function meshSizes(model: Model, book: Book, shape: Shape): { size: number; faceSizes: Float64Array } {
    const length = (text: string) => (book.field(text, LENGTH, fieldUnit(LENGTH, model)).quantity?.value ?? 0) * 1e3;
    const size = model.mesh.size.trim() ? length(model.mesh.size) : suggestedSize(shape);
    if (!(size > 0)) throw new CannotSolve("The mesh's size has to be a length more than 0");
    const faceSizes = new Float64Array(shape.faces.length);
    for (const finer of model.mesh.faces)
        for (const { face } of finer.faces) if (face < faceSizes.length) faceSizes[face] = length(finer.size);
    return { size, faceSizes };
}

/** What the mesher's asked for; finer: 0.7 is elements 0.7 as big, everywhere. */
export function meshJob(model: Model, book: Book, shape: Shape, finer = 1): MeshJob {
    const { size, faceSizes } = meshSizes(model, book, shape);
    return {
        shape: { positions: shape.positions, indices: shape.indices, faceOf: shape.faceOf },
        size: size * finer,
        faceSizes: faceSizes.map((each) => each * finer),
        curvature: model.mesh.curvature / finer,
    };
}

/** What a mesh was made of, to know whether another load case can use it. */
export const meshKey = (model: Model, sizes: { size: number; faceSizes: Float64Array }): string =>
    JSON.stringify([model.part, model.mesh.curvature, sizes.size, [...sizes.faceSizes]]);

// --- requirements -------------------------------------------------------------------------------------------------

export interface Verdict {
    met: boolean | null; // null: not known yet, and why says why
    value: Quantity | null;
    limit: Quantity | null;
    /** How far it's inside its limit, as a share of it: 0.25 is a quarter to spare; negative, over. */
    margin: number | null;
    why: string | null;
}

export function check(requirement: Requirement, all: Study): Verdict {
    const { model, book, results, stale } = all;
    const nothing = { met: null, value: null, limit: null, margin: null };
    const { check: how } = requirement;
    if (how.type === "manual") return { ...nothing, met: how.met, why: how.met === null ? "Not checked yet" : null };
    let value: Quantity;
    if (how.type === "result") {
        const one = model.cases.find((each) => each.id === how.case);
        const measure = MEASURES[how.measure];
        if (!one || !measure) return { ...nothing, why: "Pick a load case, and what to check of it" };
        const found = results.get(one.id)?.values[how.measure];
        if (typeof found !== "number")
            return {
                ...nothing,
                why: results.has(one.id)
                    ? `${one.name} came to no ${measure.label.toLowerCase()}`
                    : `${one.name} ${stale.has(one.id) ? "has changed since it was solved" : "isn't solved yet"}`,
            };
        value = { value: found, dims: measure.dims };
    } else {
        const found = book.anything(how.text);
        if (!found.quantity) return { ...nothing, why: found.error ?? "It has no value" };
        value = found.quantity;
    }
    const limit = book.field(requirement.limit, value.dims, fieldUnit(value.dims, model));
    if (!limit.quantity) return { ...nothing, value, why: `Its limit: ${lower(limit.error ?? "it's empty")}` };
    const [got, most] = [value.value, limit.quantity.value];
    // To a part in a billion, so a value worked out to be its limit exactly is within it.
    const slack = 1e-9 * Math.max(Math.abs(got), Math.abs(most));
    const met = requirement.op === "<=" ? got <= most + slack : got >= most - slack;
    const margin =
        most === 0 ? null : (((requirement.op === "<=" ? most - got : got - most) / Math.abs(most)) as number);
    return { met, value, limit: limit.quantity, margin, why: null };
}

/** What a requirement checks, in words: "Proof: maximum von Mises stress". */
export function checksOf(requirement: Requirement, model: Model): string {
    const { check: how } = requirement;
    if (how.type === "manual") return "Checked by hand";
    if (how.type === "formula") return how.text.replace(/^=/, "") || "Nothing yet";
    const one = model.cases.find((each) => each.id === how.case);
    const label = MEASURES[how.measure]?.label;
    return one && label ? `${one.name}: ${lower(label)}` : "Nothing yet";
}

export const said = (quantity: Quantity, model: Model, digits = 4): string =>
    formatQuantity(quantity, defaultUnit(quantity.dims, model.units), digits);

/** What a load is, in words: "x: 4,000 N". */
export function loadSaid(load: Load, study: Study): string {
    const dims = LOAD_DIMS[load.type];
    const show = (text: string | undefined) => {
        const found = study.book.field(text ?? "", dims, fieldUnit(dims, study.model)).quantity;
        return found ? said(found, study.model) : "?";
    };
    if (load.type === "temperature") return `${show(load.magnitude)}, from ${show(load.reference || ROOM)}`;
    if (load.type === "pressure") return show(load.magnitude);
    if (load.type === "force" && load.direction === "normal") return `${show(load.magnitude)}, straight in`;
    const ways = (["x", "y", "z"] as const).filter((way) => load[way]?.trim());
    return ways.map((way) => `${way}: ${show(load[way])}`).join(", ") || "Nothing yet";
}

/** What a support holds, in words. */
export function supportSaid(support: Support, study: Study): string {
    if (support.type === "cylindrical")
        return (["radial", "axial", "tangential"] as const).filter((way) => support[way]).join(", ") || "Nothing yet";
    if (support.type !== "displacement") return SUPPORT_TYPES[support.type].hint;
    return (["x", "y", "z"] as const)
        .map((way) => {
            const text = support[way]?.trim();
            const found = text ? study.book.field(text, LENGTH, fieldUnit(LENGTH, study.model)).quantity : null;
            return `${way}: ${text ? (found ? said(found, study.model) : "?") : "free"}`;
        })
        .join(", ");
}

/** A short name for a long text (cyrb53): the same for the same text, and different, as good as always, for another. */
export function hash(text: string): string {
    let [a, b] = [0xdeadbeef, 0x41c6ce57];
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 2654435761);
        b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
