// What a solve came to: CalculiX's .frd (each node's movement, stress, and force) and .dat (frequencies, buckling
// factors), read into arrays; the numbers a load case is summed up as (its measures); and what each point is colored by.

import { elementCount, nodeCount, type Mesh } from "./mesh";
import type { Dims } from "../calc/units";
import type { CaseType, MaterialProperties } from "../model";

export interface Fields {
    /** One set a mode: modes[0] alone, for a static case. Each x, y, z of each node, mm. */
    modes: { displacement: Float32Array; factor?: number }[];
    stress?: Float32Array; // xx, yy, zz, xy, yz, zx of each node, MPa
    reaction?: Float32Array; // the force the supports push back with, at each node, N
    frequencies?: number[]; // Hz
    bucklings?: number[]; // times the loads
}

// --- reading CalculiX's files -------------------------------------------------------------------------------------

const DOT = 46;
const MINUS = 45;
const E = 69;

/** A number in a fixed-width field: read by hand, as there are millions of them. */
function numberAt(bytes: Uint8Array, start: number, end: number): number {
    let at = start;
    while (at < end && bytes[at] === 32) at++;
    const negative = bytes[at] === MINUS;
    if (negative) at++;
    let digits = 0;
    let power = 0;
    let pointed = false;
    for (; at < end; at++) {
        const c = bytes[at]!;
        if (c === DOT) pointed = true;
        else if (c >= 48 && c <= 57) {
            digits = digits * 10 + c - 48;
            if (pointed) power--;
        } else if (c === E) {
            const down = bytes[at + 1] === MINUS;
            let exponent = 0;
            for (at += 2; at < end && bytes[at]! >= 48 && bytes[at]! <= 57; at++)
                exponent = exponent * 10 + bytes[at]! - 48;
            power += down ? -exponent : exponent;
            break;
        } else return NaN; // NaN or Inf, as Fortran writes them
    }
    const value = power < 0 ? digits / 10 ** -power : digits * 10 ** power;
    return negative ? -value : value;
}

const text = (bytes: Uint8Array, start: number, end: number) =>
    String.fromCharCode(...bytes.subarray(start, Math.min(end, bytes.length)));

/** Every block of results in an .frd, by name (DISP, STRESS, FORC), each time it's written. */
export function readFrd(bytes: Uint8Array, nodes: number): { name: string; values: Float32Array }[] {
    const blocks: { name: string; values: Float32Array }[] = [];
    let current: { name: string; values: Float32Array; width: number } | null = null;
    for (let at = 0; at < bytes.length;) {
        let end = bytes.indexOf(10, at);
        if (end < 0) end = bytes.length;
        const kind = bytes[at] === 32 && bytes[at + 1] === MINUS ? bytes[at + 2]! - 48 : 0;
        if (kind === 4) {
            const [name = "", size = "0"] = text(bytes, at + 3, end)
                .trim()
                .split(/\s+/);
            // DISP and FORC say 4, the last being their length, which isn't written.
            const width = name === "STRESS" ? 6 : name === "DISP" || name === "FORC" ? 3 : Number(size);
            current = { name, width, values: new Float32Array(width * nodes) };
            blocks.push(current);
        } else if (kind === 1 && current) {
            const node = numberAt(bytes, at + 3, at + 13) - 1;
            if (node < nodes)
                for (let k = 0; k < current.width; k++)
                    current.values[current.width * node + k] = numberAt(bytes, at + 13 + 12 * k, at + 25 + 12 * k);
        } else if (kind === 3) current = null;
        at = end + 1;
    }
    return blocks;
}

/** The rows of numbers after a heading, spelled out as CalculiX does ("E I G E N V A L U E   O U T P U T"). */
function rowsAfter(dat: string, heading: string): number[][] {
    const start = dat.indexOf(heading);
    if (start < 0) return [];
    const rows: number[][] = [];
    for (const line of dat.slice(start + heading.length).split("\n")) {
        if (/^\s*\d+\s+[-+.\dE\s]+$/i.test(line)) rows.push(line.trim().split(/\s+/).map(Number));
        else if (rows.length) break;
    }
    return rows;
}

export function fieldsFrom(type: CaseType, mesh: Mesh, frd: Uint8Array, dat: string, applied: Float64Array): Fields {
    const blocks = readFrd(frd, nodeCount(mesh));
    const moved = blocks.filter((one) => one.name === "DISP").map((one) => one.values);
    if (type === "modal") {
        const frequencies = rowsAfter(dat, "E I G E N V A L U E   O U T P U T").map((row) => row[3]!);
        return { modes: moved.map((displacement, i) => ({ displacement, factor: frequencies[i] })), frequencies };
    }
    if (type === "buckling") {
        const bucklings = rowsAfter(dat, "B U C K L I N G   F A C T O R   O U T P U T").map((row) => row[1]!);
        // The first shape written is the loads' own, before it buckles.
        const shapes = moved.slice(moved.length - bucklings.length);
        return { modes: shapes.map((displacement, i) => ({ displacement, factor: bucklings[i] })), bucklings };
    }
    const force = blocks.find((one) => one.name === "FORC")?.values;
    return {
        modes: [{ displacement: moved[0]! }],
        stress: blocks.find((one) => one.name === "STRESS")?.values,
        reaction: force && Float32Array.from(force, (value, i) => value - applied[i]!),
    };
}

// --- stresses -----------------------------------------------------------------------------------------------------

export function vonMises(stress: Float32Array, node: number): number {
    const [x, y, z, xy, yz, zx] = stress.subarray(6 * node, 6 * node + 6) as unknown as number[];
    const direct = (x! - y!) ** 2 + (y! - z!) ** 2 + (z! - x!) ** 2;
    return Math.sqrt(direct / 2 + 3 * (xy! ** 2 + yz! ** 2 + zx! ** 2));
}

/** The largest and smallest principal stresses. */
export function principals(stress: Float32Array, node: number): [number, number] {
    const [x, y, z, xy, yz, zx] = stress.subarray(6 * node, 6 * node + 6) as unknown as number[];
    const mean = (x! + y! + z!) / 3;
    const [a, b, c] = [x! - mean, y! - mean, z! - mean];
    const j2 = (a * a + b * b + c * c) / 2 + xy! ** 2 + yz! ** 2 + zx! ** 2;
    if (j2 < 1e-30) return [mean, mean];
    const j3 = a * (b * c - yz! ** 2) - xy! * (xy! * c - yz! * zx!) + zx! * (xy! * yz! - b * zx!);
    const angle = Math.acos(Math.max(-1, Math.min(1, ((3 * Math.sqrt(3)) / 2) * (j3 / j2 ** 1.5)))) / 3;
    const reach = 2 * Math.sqrt(j2 / 3);
    return [mean + reach * Math.cos(angle), mean + reach * Math.cos(angle + (2 * Math.PI) / 3)];
}

/** What the part can be colored by. */
export type FieldKey =
    "von_mises" | "displacement" | "principal_max" | "principal_min" | "yield_factor" | "ux" | "uy" | "uz";
export const FIELDS: Record<FieldKey, { label: string; kind: "stress" | "length" | "ratio"; stress: boolean }> = {
    von_mises: { label: "Von Mises stress", kind: "stress", stress: true },
    principal_max: { label: "Maximum principal stress", kind: "stress", stress: true },
    principal_min: { label: "Minimum principal stress", kind: "stress", stress: true },
    yield_factor: { label: "Safety factor to yield", kind: "ratio", stress: true },
    displacement: { label: "Total displacement", kind: "length", stress: false },
    ux: { label: "Displacement in x", kind: "length", stress: false },
    uy: { label: "Displacement in y", kind: "length", stress: false },
    uz: { label: "Displacement in z", kind: "length", stress: false },
};
export const MOST_FACTOR = 15; // a safety factor's as good as any above it

/** A field at every node, in mm, MPa, or as a ratio. */
export function fieldValues(
    fields: Fields,
    key: FieldKey,
    mode: number,
    yieldStrength: number | null,
): Float32Array | null {
    const moved = fields.modes[mode]?.displacement;
    const { stress } = fields;
    if (!moved || (FIELDS[key].stress && !stress)) return null;
    const count = moved.length / 3;
    const values = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        switch (key) {
            case "von_mises":
                values[i] = vonMises(stress!, i);
                break;
            case "principal_max":
                values[i] = principals(stress!, i)[0];
                break;
            case "principal_min":
                values[i] = principals(stress!, i)[1];
                break;
            case "yield_factor":
                if (yieldStrength === null) return null;
                values[i] = Math.min(MOST_FACTOR, yieldStrength / vonMises(stress!, i));
                break;
            case "displacement":
                values[i] = Math.hypot(moved[3 * i]!, moved[3 * i + 1]!, moved[3 * i + 2]!);
                break;
            default:
                values[i] = moved[3 * i + { ux: 0, uy: 1, uz: 2 }[key]]!;
        }
    }
    return values;
}

// --- measures -----------------------------------------------------------------------------------------------------

const PRESSURE: Dims = [-1, 1, -2, 0, 0];
const LENGTH: Dims = [1, 0, 0, 0, 0];
const FORCE: Dims = [1, 1, -2, 0, 0];
const NONE: Dims = [0, 0, 0, 0, 0];
const FREQUENCY: Dims = [0, 0, -1, 0, 0];

/** A load case's numbers, by name, in SI: what requirements check, sheets read with result(), and the server keeps. */
export const MEASURES: Record<string, { label: string; dims: Dims; of: CaseType }> = {
    max_von_mises: { label: "Maximum von Mises stress", dims: PRESSURE, of: "static" },
    max_von_mises_away: { label: "Maximum von Mises stress, away from supports", dims: PRESSURE, of: "static" },
    max_principal: { label: "Maximum principal stress", dims: PRESSURE, of: "static" },
    min_principal: { label: "Minimum principal stress", dims: PRESSURE, of: "static" },
    max_displacement: { label: "Maximum displacement", dims: LENGTH, of: "static" },
    yield_factor: { label: "Safety factor to yield", dims: NONE, of: "static" },
    yield_factor_away: { label: "Safety factor to yield, away from supports", dims: NONE, of: "static" },
    ultimate_factor: { label: "Safety factor to ultimate", dims: NONE, of: "static" },
    ultimate_factor_away: { label: "Safety factor to ultimate, away from supports", dims: NONE, of: "static" },
    reaction_x: { label: "Supports' force in x", dims: FORCE, of: "static" },
    reaction_y: { label: "Supports' force in y", dims: FORCE, of: "static" },
    reaction_z: { label: "Supports' force in z", dims: FORCE, of: "static" },
    first_frequency: { label: "First frequency", dims: FREQUENCY, of: "modal" },
    buckling_factor: { label: "Buckling load factor", dims: NONE, of: "buckling" },
};
export type Values = Record<string, number | number[] | null>;

/** The nodes that aren't on a support, nor in an element that touches one: a stress right at a fixed edge grows without
 * end as the mesh gets finer, so it isn't one to design to. */
export function awayFrom(mesh: Mesh, held: Uint8Array): Uint8Array {
    const near = new Uint8Array(held);
    for (let e = 0; e < elementCount(mesh); e++) {
        const nodes = mesh.elements.subarray(10 * e, 10 * e + 10);
        if (nodes.some((node) => held[node])) for (const node of nodes) near[node] = 1;
    }
    return near.map((one) => (one ? 0 : 1));
}

export function measure(
    type: CaseType,
    mesh: Mesh,
    fields: Fields,
    held: Uint8Array,
    material: MaterialProperties,
): Values {
    if (type === "modal") {
        // A part that's loose rings at nothing, six ways: its first is the first that isn't one of those.
        const real = fields.frequencies!.filter((one) => one > 0.5);
        return { first_frequency: real[0] ?? null, frequencies: fields.frequencies! };
    }
    if (type === "buckling") {
        const forward = fields.bucklings!.filter((one) => one > 0); // a negative one buckles with the loads reversed
        return { buckling_factor: forward.length ? Math.min(...forward) : null, buckling_factors: fields.bucklings! };
    }
    const stress = fields.stress!;
    const moved = fields.modes[0]!.displacement;
    const away = awayFrom(mesh, held);
    let [most, mostAway, highest, lowest, furthest] = [0, 0, -Infinity, Infinity, 0];
    const back = [0, 0, 0];
    for (let i = 0; i < nodeCount(mesh); i++) {
        const mises = vonMises(stress, i);
        most = Math.max(most, mises);
        if (away[i]) mostAway = Math.max(mostAway, mises);
        const [high, low] = principals(stress, i);
        highest = Math.max(highest, high);
        lowest = Math.min(lowest, low);
        furthest = Math.max(furthest, Math.hypot(moved[3 * i]!, moved[3 * i + 1]!, moved[3 * i + 2]!));
        if (held[i]) for (let k = 0; k < 3; k++) back[k]! += fields.reaction![3 * i + k]!;
    }
    const factor = (strength: number | null, at: number) =>
        strength === null || at <= 0 ? null : strength / (at * 1e6);
    return {
        max_von_mises: most * 1e6,
        max_von_mises_away: mostAway * 1e6,
        max_principal: highest * 1e6,
        min_principal: lowest * 1e6,
        max_displacement: furthest * 1e-3,
        yield_factor: factor(material.yield_strength, most),
        yield_factor_away: factor(material.yield_strength, mostAway),
        ultimate_factor: factor(material.ultimate_strength, most),
        ultimate_factor_away: factor(material.ultimate_strength, mostAway),
        reaction_x: back[0]!,
        reaction_y: back[1]!,
        reaction_z: back[2]!,
    };
}
