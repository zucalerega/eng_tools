// From the model as it's typed to what's solved: its book (the sheets, which read the load cases' results and the
// material), each load case's fields worked out, a key that says whether a result is still of the model as it is, and
// each requirement checked.

import type { CaseResult, Materials } from "./api";
import { Book } from "./calc/book";
import { CalcError } from "./calc/formula";
import {
    defaultUnit,
    formatNumber,
    formatQuantity,
    NONE,
    parseUnit,
    type Dims,
    type Quantity,
    type Unit,
} from "./calc/units";
import { axisOf, CannotSolve, type Problem, type SolvedLoad, type SolvedSupport } from "./fea/deck";
import { MESHER, SOLVER } from "./fea/kernels";
import type { FaceMesh, MeshJob } from "./fea/mesh";
import { MEASURES } from "./fea/results";
import { pieceOf, type Piece } from "./fea/cut";
import { cutAway, keptAlone, onPiece, planesOf, type Cut } from "./fea/symmetry";
import { add, scale, suggestedSize, type Shape, type Vec } from "./fea/shape";
import {
    materialAt,
    materialNames,
    materialOf,
    materialReader,
    propertyAt,
    propertyUnit,
    propertyWords,
    rangeSaid,
    ROOM_K,
    takenAsRoom,
    temperatureSaid,
    type Resolved,
} from "./cards";
import {
    acts,
    GROWTH,
    WHOLE,
    type Axis,
    type Load,
    type LoadCase,
    type LoadType,
    type Located,
    type MaterialProperties,
    type MeshControl,
    type Model,
    type PropertyKey,
    type Requirement,
    type Support,
} from "./model";

export const LENGTH: Dims = [1, 0, 0, 0, 0];
const FORCE: Dims = [1, 1, -2, 0, 0];
const MASS: Dims = [0, 1, 0, 0, 0];
export const DENSITY: Dims = [-3, 1, 0, 0, 0];
const ACCELERATION: Dims = [1, 0, -2, 0, 0];
/** Each an array of its own, as fieldUnit tells them from what else has their dimensions: an angle isn't any number,
 * nor a rotation any frequency. */
export const ANGLE: Dims = [0, 0, 0, 0, 0];
const TURNING: Dims = [0, 0, -1, 0, 0];
const SPINNING: Dims = [0, 0, -2, 0, 0];
export const STIFFNESS: Dims = [-2, 1, -2, 0, 0]; // for each area and distance: N/mm³
/** What a load's x, y, z, or magnitude is. */
export const LOAD_DIMS: Record<LoadType, Dims> = {
    force: FORCE,
    remote_force: FORCE,
    bearing: FORCE,
    pressure: [-1, 1, -2, 0, 0],
    hydrostatic: ACCELERATION,
    moment: [2, 1, -2, 0, 0],
    gravity: ACCELERATION,
    acceleration: ACCELERATION,
    rotation: TURNING,
    spin: SPINNING,
    mass: MASS,
    temperature: [0, 0, 0, 1, 0],
};
export const STANDARD_GRAVITY = "1 g0";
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
    temperature: number | null; // K, all through the part; null: no thermal condition, so 20 °C
    material: MaterialProperties | null; // as it is there
    cautions: string[]; // what's taken for granted of it there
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
            material: materialReader(material),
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
export const fieldUnit = (dims: Dims, model: Model): Unit => {
    if (dims === ACCELERATION) return parseUnit("g0")!;
    if (dims === TURNING) return parseUnit("rpm")!;
    if (dims === SPINNING) return parseUnit("rad/s^2")!;
    if (dims === ANGLE) return parseUnit("deg")!;
    if (dims === STIFFNESS) return parseUnit(model.units === "US" ? "lbf/in^3" : "N/mm^3")!;
    return defaultUnit(dims, model.units);
};

const WAYS = ["x", "y", "z"] as const;
type Read = (of: string, field: string, text: string | undefined, dims: Dims) => number;
type Partial3 = [number | null, number | null, number | null];
type Typed = Partial<Record<string, unknown>>;
const typedAt = (one: Typed, key: string) => (one[key] as string | undefined)?.trim() || undefined;

/** A point, in mm. NaN is one that wasn't said, for `centered` to put at its faces' middle once there's a shape. */
const pointOf = (one: Located & { name: string }, read: Read, blank: number): Vec =>
    WAYS.map((way) =>
        typedAt(one as unknown as Typed, `p${way}`)
            ? read(one.name, `${way.toUpperCase()} coordinate`, typedAt(one as unknown as Typed, `p${way}`), LENGTH) *
              1e3
            : blank,
    ) as Vec;

export function centroidOf(numbers: number[], shape: Shape): Vec {
    const faces = numbers.map((face) => shape.faces[face]!);
    const area = faces.reduce((sum, face) => sum + face.area, 0);
    return faces.reduce<Vec>((sum, face) => add(sum, scale(face.at, face.area / area)), [0, 0, 0]);
}

function centered<T extends { faces: number[]; at?: Vec }>(one: T, shape: Shape): T {
    if (!one.at?.some(Number.isNaN)) return one;
    const middle = centroidOf(one.faces, shape);
    return { ...one, at: one.at.map((x, k) => (Number.isNaN(x) ? middle[k]! : x)) as Vec };
}

export const unitVec = (axis: Axis): Vec =>
    WAYS.map((way) => (axis[1] === way ? (axis[0] === "-" ? -1 : 1) : 0)) as Vec;
export const gravityOf = (load: Load): Axis => load.axis ?? "-z";

function resolve(model: Model, one: LoadCase, book: Book, material: Resolved | null): Resolution {
    const problems: string[] = [];
    const read: Read = (of, field, text, dims) => {
        const found = book.field(text ?? "", dims, fieldUnit(dims, model));
        const said = field ? `${field}: ` : "";
        if (found.error) problems.push(`${of}: ${said}${lower(found.error)}`);
        // 1 Hz and 1 rad/s are the same to the units, but a turn a second isn't.
        else if (dims === TURNING && /hz/i.test(text ?? "")) problems.push(`${of}: ${said}use rpm or rad/s, not Hz`);
        return found.quantity?.value ?? 0;
    };
    if (!model.part) problems.push("Pick a part");
    if (!material) problems.push("Pick a material");
    const activeSupports = model.supports.filter((support) => !support.suppressed);
    const supports = activeSupports.map((support) => supportOf(support, one.type, read, problems));
    if (!activeSupports.length && one.type !== "modal") problems.push("Add a support");
    const loads = one.loads.flatMap(({ load: id, factor }) => {
        const load = model.loads.find((each) => each.id === id);
        if (!load || load.suppressed || !acts(load, one.type)) return [];
        const times = read(`${load.name} in ${one.name}`, "scale factor", factor, NONE);
        return [loadOf(load, times, read, problems)];
    });
    const moved = supports.some(
        (each) =>
            (each.type === "displacement" && each.by.some(Boolean)) ||
            (each.type === "remote" && [...each.by, ...each.turn].some(Boolean)),
    );
    if (one.type !== "modal" && !loads.some((load) => load.type !== "mass") && !moved) problems.push("Add a load");
    const cut = cutAsked(model, read, (problem) => problems.push(problem));
    if (cut && one.type !== "static")
        problems.push(
            `${one.type === "modal" ? "A modal" : "A buckling"} load case needs the whole part, as a symmetric piece only has the modes that are symmetric too: set Geometry's Symmetry to the whole part, in a duplicate if need be`,
        );
    const mesh = meshAsked(model, read, (problem) => problems.push(problem));
    for (const { name, faces } of [...supports, ...loads])
        for (const face of faces)
            if (mesh.faces.get(face)?.suppress) problems.push(`${name}: face ${face + 1} is suppressed in the mesh`);
    const warmed = warmedBy(model, one, loads, book);
    const properties =
        material && (warmed ? materialAt(material.properties, warmed.to, warmed.from) : material.properties);
    const cautions: string[] = [];
    if (cut) cautions.push(`Solved on ${symmetrySaid(model)}: force reactions are of that piece alone`);
    if (material && properties && warmed) {
        const at = temperatureSaid(warmed.to, model.units);
        if (warmed.mixed) problems.push("Its thermal conditions have different reference temperatures");
        if (!(warmed.to > 0)) problems.push(`${at} is below absolute zero`);
        const known = (key: PropertyKey, where = at) => {
            const rows = material.properties.tables?.[key];
            const of = `${material.name}'s ${propertyWords(key)}`;
            return rows
                ? `${of} isn't known at ${where}: its card has ${rangeSaid(rows, model.units)}. Type one in Material, or add it to the card`
                : `${material.name} has no ${propertyWords(key)}, which a thermal condition needs: add it to its card`;
        };
        for (const key of ["youngs_modulus", "poissons_ratio"] as const)
            if (properties[key] === null) problems.push(known(key));
        // A part that's all at its reference temperature doesn't grow, whatever it's made of.
        if (properties.thermal_expansion === null && warmed.to !== warmed.from && one.type !== "modal")
            problems.push(
                known(
                    "thermal_expansion",
                    propertyAt(material.properties, "thermal_expansion", warmed.to) === null
                        ? at
                        : temperatureSaid(warmed.from, model.units),
                ),
            );
        if (one.type === "static")
            for (const key of ["yield_strength", "ultimate_strength"] as const)
                if (properties[key] === null && material.properties.tables?.[key]) cautions.push(known(key));
        const assumed = takenAsRoom(material.properties, warmed.to, [
            "youngs_modulus",
            "poissons_ratio",
            ...(one.type === "static" ? (["yield_strength", "ultimate_strength"] as const) : []),
            ...(one.type !== "modal" && warmed.to !== warmed.from ? (["thermal_expansion"] as const) : []),
        ]);
        if (assumed.length)
            cautions.push(
                `At ${at}, ${material.name}'s ${assumed.map((key) => propertyWords(key)).join(", ")} ${assumed.length > 1 ? "are" : "is"} taken as at ${temperatureSaid(ROOM_K, model.units)}: its card has no table`,
            );
    }
    const modes = Math.min(Math.max(Math.round(one.modes ?? (one.type === "modal" ? 6 : 3)), 1), 30);
    const key = hash(
        JSON.stringify([
            SOLVER,
            model.part && [model.part.file, model.part.version, model.part.configuration, model.part.body],
            properties && [
                properties.youngs_modulus,
                properties.poissons_ratio,
                properties.density,
                properties.yield_strength,
                properties.ultimate_strength,
                properties.thermal_expansion,
            ],
            keyOf(mesh),
            cut,
            [supports, loads].map((all) => all.map(({ name: _, ...rest }) => rest)),
            one.type,
            one.type === "static" ? 1 : modes,
        ]),
    );
    return {
        problems: [...new Set(problems)],
        key,
        temperature: warmed?.to ?? null,
        material: properties,
        cautions,
        problem:
            problems.length || !properties
                ? null
                : (piece) => {
                      const shape = wholeOf(piece); // where faces' middles and axes are
                      const placed = <T extends SolvedLoad | SolvedSupport>(each: T): T => {
                          if (each.faces.some((face) => !shape.faces[face]))
                              throw new CannotSolve(`${each.name}: pick its faces again`);
                          return "at" in each ? (centered(each, shape) as T) : each;
                      };
                      const problem: Problem = {
                          type: one.type,
                          modes,
                          loads: loads.map(placed),
                          material: {
                              modulus: properties.youngs_modulus / 1e6,
                              poisson: properties.poissons_ratio,
                              density: properties.density * 1e-12,
                              expansion: properties.thermal_expansion,
                          },
                          supports: supports.map(placed).map((each) =>
                              each.type === "cylindrical"
                                  ? {
                                        ...each,
                                        ...axisOf(
                                            each.name,
                                            each.faces.map((face) => shape.faces[face]!),
                                        ),
                                    }
                                  : each,
                          ),
                      };
                      return "cut" in piece ? onPiece(piece, (piece as Piece).cut, problem) : problem;
                  },
    };
}

/** What a load case at a temperature took its material to be there, in words; null for one at 20 °C. */
export function materialSaid({ model, cases }: Study, one: LoadCase): string | null {
    const { temperature, material } = cases.get(one.id)!;
    if (temperature === null || !material) return null;
    const keys: PropertyKey[] = ["youngs_modulus", "yield_strength", "ultimate_strength", "thermal_expansion"];
    const all = keys.flatMap((key) => {
        const [value, unit] = [material[key] ?? null, propertyUnit(key, model)];
        return value === null ? [] : [`${propertyWords(key)} ${formatNumber(value / unit.scale, 4)} ${unit.symbol}`];
    });
    return `Material at ${temperatureSaid(temperature, model.units)}: ${all.join(", ")}`;
}

/** The temperature a load case's thermal conditions bring the part to, and from; null where it has none. */
function warmedBy(
    model: Model,
    one: LoadCase,
    loads: SolvedLoad[],
    book: Book,
): { from: number; to: number; mixed: boolean } | null {
    const change = loads.reduce((sum, load) => sum + (load.type === "temperature" ? load.change : 0), 0);
    const from = one.loads.flatMap(({ load: id }) => {
        const load = model.loads.find((each) => each.id === id);
        if (!load || load.suppressed || load.type !== "temperature") return [];
        const dims = LOAD_DIMS.temperature;
        return [book.field(load.reference || ROOM, dims, fieldUnit(dims, model)).quantity?.value ?? ROOM_K];
    });
    if (!from.length) return null;
    return { from: from[0]!, to: from[0]! + change, mixed: from.some((each) => each !== from[0]) };
}

function loadOf(load: Load, times: number, read: Read, problems: string[]): SolvedLoad {
    const { name, type } = load;
    const faces = WHOLE.includes(type) ? [] : load.faces.map((ref) => ref.face);
    const dims = LOAD_DIMS[type];
    if (!faces.length && !WHOLE.includes(type)) problems.push(`${name}: pick its faces`);
    const magnitude = () => read(name, "", load.magnitude, dims) * times;
    const vector = (per: number): Vec => {
        const made = WAYS.map((way) =>
            load[way]?.trim() ? read(name, `${way.toUpperCase()} component`, load[way], dims) * per * times : 0,
        ) as Vec;
        if (!load.x?.trim() && !load.y?.trim() && !load.z?.trim())
            problems.push(`${name}: say how much, in X, Y, or Z`);
        else if (type === "bearing" && made.every((each) => each === 0))
            problems.push(`${name}: a bearing load needs a direction, so it can't be 0`);
        return made;
    };
    // In mm, N, MPa, t, and s.
    switch (type) {
        case "force":
            return load.direction === "normal"
                ? { name, faces, type: "push", force: magnitude() }
                : { name, faces, type, force: vector(1) };
        case "remote_force":
            return { name, faces, type, force: vector(1), at: pointOf(load, read, NaN) };
        case "bearing":
            return { name, faces, type, force: vector(1) };
        case "pressure":
            return { name, faces, type, pressure: magnitude() * 1e-6 };
        case "hydrostatic": {
            const pull = read(name, "Acceleration", load.magnitude?.trim() || STANDARD_GRAVITY, ACCELERATION);
            const density = read(name, "Fluid density", load.density, DENSITY);
            const down = gravityOf(load);
            const level = read(name, "Free surface", load.level, LENGTH) * 1e3;
            return {
                name,
                faces,
                type,
                gradient: density * pull * 1e-9 * times,
                up: unitVec(down).map((x) => 0 - x) as Vec,
                level: down[0] === "-" ? level : 0 - level,
            };
        }
        case "moment":
            return { name, faces, type, moment: vector(1e3) };
        case "gravity": {
            const pull = read(name, "Acceleration", load.magnitude?.trim() || STANDARD_GRAVITY, dims) * 1e3 * times;
            // What rests on Earth resists its weight as if it sped up away from it.
            const acceleration = unitVec(gravityOf(load)).map((x) => 0 - x * pull) as Vec;
            return { name, faces, type: "acceleration", acceleration };
        }
        case "acceleration":
            return { name, faces, type, acceleration: vector(1e3) };
        case "rotation":
            return { name, faces, type, velocity: vector(1), center: pointOf(load, read, 0) };
        case "spin":
            return { name, faces, type, acceleration: vector(1), center: pointOf(load, read, 0) };
        case "mass": {
            const mass = magnitude() * 1e-3;
            if (mass < 0) problems.push(`${name}: a mass can't be negative`);
            return { name, faces, type, mass };
        }
        case "temperature": {
            const [at, from] = [
                read(name, "", load.magnitude, dims),
                read(name, "Reference temperature", load.reference || ROOM, dims),
            ];
            return { name, faces, type, change: (at - from) * times };
        }
    }
}

function supportOf(support: Support, of: LoadCase["type"], read: Read, problems: string[]): SolvedSupport {
    const { name, type } = support;
    const faces = support.faces.map((ref) => ref.face);
    if (!faces.length) problems.push(`${name}: pick its faces`);
    const each = (keys: readonly string[], dims: Dims, per: number, label: (key: string) => string) =>
        keys.map((key) => {
            const text = typedAt(support as unknown as Typed, key);
            return text ? read(name, label(key), text, dims) * per : null;
        }) as Partial3;
    const by = () => each(WAYS, LENGTH, 1e3, (way) => `${way.toUpperCase()} component`);
    switch (type) {
        case "displacement": {
            const ways = by();
            if (ways.every((way) => way === null)) problems.push(`${name}: set at least one component (0 holds it)`);
            return { name, faces, type, by: ways };
        }
        case "remote": {
            const [ways, turn] = [
                by(),
                each(["rx", "ry", "rz"], ANGLE, 1, (key) => `Rotation ${key[1]!.toUpperCase()}`),
            ];
            if ([...ways, ...turn].every((way) => way === null))
                problems.push(`${name}: set at least one component (0 holds it)`);
            return { name, faces, type, by: ways, turn, at: pointOf(support, read, NaN) };
        }
        case "cylindrical": {
            const [radial, axial, tangential] = [support.radial, support.axial, support.tangential].map(Boolean) as [
                boolean,
                boolean,
                boolean,
            ];
            if (!(radial || axial || tangential)) problems.push(`${name}: fix at least one direction`);
            // Its axis is its faces', found once there's a shape.
            return { name, faces, type, radial, axial, tangential, axis: [0, 0, 1], center: [0, 0, 0] };
        }
        case "elastic": {
            const stiffness = read(name, "Foundation stiffness", support.stiffness, STIFFNESS) * 1e-9;
            if (stiffness <= 0 && support.stiffness?.trim())
                problems.push(`${name}: its foundation stiffness has to be more than 0`);
            return { name, faces, type, stiffness };
        }
        case "compression":
            if (of !== "static")
                problems.push(`${name}: a compression only support works in static structural load cases alone`);
            return { name, faces, type };
        default:
            return { name, faces, type };
    }
}

export const lower = (text: string) => (/^[A-Z][a-z']/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);

// --- symmetry -----------------------------------------------------------------------------------------------------

/** The cut a model asks for, in mm and radians; null: none, so it's the whole part. */
function cutAsked({ symmetry }: Model, read: Read, wrong: (problem: string) => void): Cut | null {
    if (!symmetry) return null;
    const of = "Symmetry";
    const axis = WAYS.indexOf(symmetry.axis) as Cut["axis"];
    const at = (field: string, text: string | undefined) => (text?.trim() ? read(of, field, text, LENGTH) * 1e3 : null);
    if (symmetry.type === "half")
        return { type: "half", axis, at: at("Position", symmetry.position), keep: symmetry.keep === "-" ? -1 : 1 };
    const count = symmetry.count ?? 0;
    if (!(Number.isInteger(count) && count >= 2)) wrong("Symmetry: a sector is 1 of 2 or more");
    if (symmetry.middle && symmetry.middle.face < 0) wrong("Symmetry: pick the sector's middle face again");
    return {
        type: "sector",
        axis,
        count,
        middle: symmetry.angle?.trim() ? read(of, "Angle", symmetry.angle, ANGLE) : 0,
        through: symmetry.middle?.face ?? null,
        center: WAYS.map((way) => at(`${way.toUpperCase()} coordinate`, symmetry[`p${way}`])),
    };
}

/** A piece's whole part; a whole part's itself. */
export const wholeOf = (shape: Shape): Shape => ("cut" in shape ? (shape as Piece).cut.whole : shape);

const lastPiece = new WeakMap<Shape, { key: string; piece: Piece }>();
/** What's solved of a part: the piece its symmetry leaves, or all of it. Throws where it can't be cut so. */
export function solvedOf(model: Model, book: Book, whole: Shape): Shape {
    const cut = cutAsked(model, thrower(model, book), thrown);
    if (!cut) return whole;
    const key = JSON.stringify(cut);
    const last = lastPiece.get(whole);
    if (last?.key === key) return last.piece;
    if (cut.type === "sector" && cut.through !== null && !whole.faces[cut.through])
        thrown("Symmetry: pick the sector's middle face again");
    const piece = pieceOf(whole, planesOf(cut, whole));
    lastPiece.set(whole, { key, piece });
    return piece;
}

/** "1/8 of the part, about Z, by symmetry". */
export function symmetrySaid({ symmetry }: Model): string | null {
    if (!symmetry) return null;
    const axis = symmetry.axis.toUpperCase();
    return symmetry.type === "half"
        ? `half of the part, on the ${symmetry.keep === "-" ? "−" : "+"}${axis} side, by symmetry`
        : `1/${symmetry.count} of the part, about ${axis}, by symmetry`;
}

export interface Assumed {
    id: string | null; // the support or load it's about; null for the part itself
    said: string;
}
/** What a piece takes for granted of the rest of the part, which nothing but its maker can say is so. */
export function assumedOf(model: Model, shape: Shape | null): Assumed[] {
    if (!shape || !("cut" in shape)) return [];
    const { cut } = shape as Piece;
    const items = [...model.supports, ...model.loads]
        .filter((one) => !one.suppressed)
        .map(({ id, name, faces }) => ({
            id,
            name,
            faces: faces.map(({ face }) => face).filter((face) => cut.whole.faces[face]),
        }));
    return [
        ...(cut.mirrored
            ? []
            : [
                  {
                      id: null,
                      said: "The part isn't the same on both sides of the cut, and this piece is solved as if it were",
                  },
              ]),
        ...keptAlone(shape, cut, items).map(({ id, name }) => ({
            id,
            said: `${name} is on the kept piece alone, and is solved as if the rest of the part had it too`,
        })),
        ...cutAway(shape, items).map(({ id, name }) => ({
            id,
            said: `${name} is on the part cut away, and is left out: the kept piece has to have its like`,
        })),
    ];
}

/** Of those, what's so of one load case: of the part, the supports, and its own loads. */
export const assumedIn = (model: Model, one: LoadCase, all: Assumed[]): string[] =>
    all
        .filter(({ id }) => !model.loads.some((load) => load.id === id) || one.loads.some(({ load }) => load === id))
        .map(({ said }) => said);

// --- the mesh -----------------------------------------------------------------------------------------------------

type Asked = Omit<Required<MeshJob>, "shape">;

/** What's asked of the mesh, in mm; a size of 0 is the one Yansys picks. */
function meshAsked(model: Model, read: Read, wrong: (problem: string) => void): Asked {
    const { mesh, controls } = model;
    const length = (of: string, field: string, text: string | undefined, needed = true) => {
        if (!needed && !text?.trim()) return 0;
        const found = read(of, field, text, LENGTH) * 1e3;
        if (text?.trim() && !(found > 0)) wrong(`${of}: ${lower(field)} has to be more than 0`);
        return found;
    };
    const faces = new Map<number, Partial<FaceMesh>>();
    const spheres: Asked["spheres"] = [];
    const ask = (control: MeshControl, what: Partial<FaceMesh>) => {
        if (!control.faces.length) wrong(`${control.name}: pick its faces`);
        control.faces.forEach(({ face }) => faces.set(face, { ...faces.get(face), ...what }));
    };
    const activeControls = controls.filter((one) => !one.suppressed);
    for (const one of activeControls) {
        if (one.type === "face") ask(one, { size: length(one.name, "Element size", one.size) });
        else if (one.type === "edge")
            ask(
                one,
                one.divisions
                    ? { divisions: one.divisions, edgeSize: 0 }
                    : { edgeSize: length(one.name, "Element size", one.size), divisions: 0 },
            );
        else if (one.type === "refinement") ask(one, { level: Math.min(3, Math.max(1, one.level ?? 1)) });
        else if (one.type === "suppress") ask(one, { suppress: true });
        else
            spheres.push({
                at: pointOf(one, read, 0),
                radius: length(one.name, "Sphere radius", one.radius),
                size: length(one.name, "Element size", one.size),
            });
    }
    for (const one of activeControls)
        if (one.type !== "suppress" && one.faces.some(({ face }) => faces.get(face)?.suppress))
            wrong(`${one.name}: one of its faces is suppressed`);
    const defeature = length("Mesh", "Defeature size", mesh.defeature, false);
    if (defeature > 0)
        for (const { faces: on } of [...model.supports, ...model.loads, ...activeControls].filter(
            (one) => !one.suppressed,
        ))
            on.forEach(({ face }) => faces.set(face, { ...faces.get(face), keep: true }));
    return {
        size: length("Mesh", "Element size", mesh.size, false),
        smallest: length("Mesh", "Curvature min size", mesh.smallest, false),
        curvature: mesh.curvature,
        growth: mesh.growth ?? GROWTH,
        gap: mesh.gap ?? 0,
        defeature,
        method: mesh.method ?? "automatic",
        fan: mesh.fan ?? "quad_tri",
        divisions: mesh.divisions ?? 0,
        source: mesh.source?.face ?? -1,
        linear: mesh.order === "linear",
        faces,
        spheres,
    };
}
const keyOf = ({ faces, ...rest }: Asked) => [MESHER, rest, [...faces].sort(([a], [b]) => a - b)];

const thrower =
    (model: Model, book: Book): Read =>
    (of, field, text, dims) => {
        const found = book.field(text ?? "", dims, fieldUnit(dims, model));
        if (!found.quantity) throw new CannotSolve(`${of}: ${field}: ${lower(found.error ?? "it's empty")}`);
        return found.quantity.value;
    };
const thrown = (problem: string): never => {
    throw new CannotSolve(problem);
};

/** What the mesher's asked for; finer: 0.7 is elements 0.7 as big, everywhere. */
export function meshJob(model: Model, book: Book, shape: Shape, finer = 1): Required<MeshJob> {
    const asked = meshAsked(model, thrower(model, book), thrown);
    if ("cut" in shape) {
        // Faces that were cut away have nothing to mesh, and the cuts' own stay, however narrow.
        const { caps } = (shape as Piece).cut;
        asked.faces = new Map([...asked.faces].filter(([face]) => shape.faces[face]?.area));
        if (asked.defeature > 0) for (const { face } of caps) asked.faces.set(face, { keep: true });
    }
    const more = (count: number) => Math.ceil(count / finer);
    return {
        ...asked,
        shape,
        size: (asked.size || suggestedSize(shape)) * finer,
        smallest: asked.smallest * finer,
        curvature: asked.curvature / finer,
        gap: more(asked.gap),
        divisions: more(asked.divisions),
        faces: new Map(
            [...asked.faces].map(([face, one]) => [
                face,
                {
                    ...one,
                    size: (one.size ?? 0) * finer,
                    edgeSize: (one.edgeSize ?? 0) * finer,
                    divisions: more(one.divisions ?? 0),
                },
            ]),
        ),
        spheres: asked.spheres.map((one) => ({ ...one, size: one.size * finer })),
    };
}

/** What a mesh was made of, to know whether another load case can use it. */
export const meshKey = (model: Model, { shape, ...asked }: Required<MeshJob>): string =>
    JSON.stringify([model.part, keyOf(asked), "cut" in shape ? (shape as Piece).cut.planes : null]);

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

/** A field's quantity in words, in the unit the field shows. */
export const amountSaid = (quantity: Quantity, dims: Dims, model: Model): string =>
    [TURNING, SPINNING, ANGLE, STIFFNESS].includes(dims)
        ? formatQuantity(quantity, fieldUnit(dims, model), 4)
        : said(quantity, model);

export const axisSaid = (axis: Axis) => `${axis[0] === "-" ? "−" : "+"}${axis[1]!.toUpperCase()}`;

/** What a load is, in words: "X: 4,000 N". */
export function loadSaid(load: Load, study: Study): string {
    const { model, book } = study;
    const show = (text: string | undefined, dims = LOAD_DIMS[load.type]) => {
        const found = book.field(text ?? "", dims, fieldUnit(dims, model)).quantity;
        return found ? amountSaid(found, dims, model) : "?";
    };
    const ways = () =>
        WAYS.filter((way) => load[way]?.trim())
            .map((way) => `${way.toUpperCase()}: ${show(load[way])}`)
            .join(", ") || "Nothing yet";
    const at = (blank: string) =>
        WAYS.some((way) => load[`p${way}`]?.trim())
            ? `(${WAYS.map((way) => (load[`p${way}`]?.trim() ? show(load[`p${way}`], LENGTH) : blank)).join(", ")})`
            : null;
    switch (load.type) {
        case "temperature":
            return `${show(load.magnitude)}, reference ${show(load.reference || ROOM)}`;
        case "pressure":
        case "mass":
            return show(load.magnitude);
        case "force":
            return load.direction === "normal" ? `${show(load.magnitude)}, normal to faces` : ways();
        case "remote_force":
            return `${ways()}, at ${at("centroid") ?? "the faces' centroid"}`;
        case "gravity":
            return `${show(load.magnitude?.trim() || STANDARD_GRAVITY)}, ${axisSaid(gravityOf(load))}`;
        case "hydrostatic": {
            const down = gravityOf(load);
            return `Fluid density ${show(load.density, DENSITY)}, free surface at ${down[1]!.toUpperCase()} = ${show(load.level, LENGTH)}, gravity ${axisSaid(down)}`;
        }
        case "rotation":
        case "spin":
            return `${ways()}, about ${at("0") ?? "the origin"}`;
        default:
            return ways();
    }
}

/** What a support holds, in words; "" where its type says it all. */
export function supportSaid(support: Support, study: Study): string {
    const { model, book } = study;
    const show = (text: string | undefined, dims: Dims) => {
        if (!text?.trim()) return "free";
        const found = book.field(text, dims, fieldUnit(dims, model)).quantity;
        return found ? amountSaid(found, dims, model) : "?";
    };
    const ways = () => WAYS.map((way) => `${way.toUpperCase()}: ${show(support[way], LENGTH)}`);
    switch (support.type) {
        case "cylindrical":
            return (["radial", "axial", "tangential"] as const)
                .map((way) => `${way[0]!.toUpperCase()}${way.slice(1)}: ${support[way] ? "fixed" : "free"}`)
                .join(", ");
        case "displacement":
            return ways().join(", ");
        case "remote":
            return [
                ...ways(),
                ...WAYS.map((way) => `Rotation ${way.toUpperCase()}: ${show(support[`r${way}`], ANGLE)}`),
            ].join(", ");
        case "elastic":
            return `Foundation stiffness ${show(support.stiffness, STIFFNESS)}`;
        default:
            return "";
    }
}

/** How a result's mesh was made up, in words. */
export function meshSaid({ nodes, elements, size, ...rest }: CaseResult["mesh"], model: Model): string {
    const whole = (count: number | undefined) => count?.toLocaleString("en-US") ?? "?";
    const kinds = Object.entries(rest)
        .filter(([key]) => /^(Tet|Hex|Wedge)\d+$/.test(key))
        .map(([key, count]) => `${whole(count)} ${key}`);
    const about = size === undefined ? "" : `, element size ${said({ value: size, dims: LENGTH }, model, 3)}`;
    return `${whole(nodes)} nodes, ${whole(elements)} elements${kinds.length ? ` (${kinds.join(", ")})` : ""}${about}`;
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
