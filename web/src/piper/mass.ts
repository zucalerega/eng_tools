import type { SimUnits } from "./drawing";

// Mass, on parts, lines, and the fittings at lines' ends: written as text with its unit, as every property is ("2.5 lb",
// "300 g"), and added up here for a selection, the parts page's lists, and a diagram. A number with no unit is in the
// diagram's own: pounds in US units, kilograms in SI (its simulation's units, the one choice a diagram makes of them).
// Nothing written is nothing known, not zero: totals say how many have no mass, so a total that's short says so.

const KG_PER = new Map<string, number>([
    ["kg", 1],
    ["g", 0.001],
    ["mg", 1e-6],
    ["lb", 0.45359237],
    ["lbs", 0.45359237],
    ["lbm", 0.45359237],
    ["oz", 0.028349523125],
]);

export type MassSystem = "us" | "si";

/** The units a diagram writes and shows mass in. */
export const massSystemOf = (sim: SimUnits | undefined): MassSystem => (sim?.units === "si" ? "si" : "us");

const WRITTEN = /^(\d+\.?\d*|\.\d+)(?:e([+-]?\d+))?\s*([a-z]*)$/;

/** A written mass in kilograms: null if nothing's written (or it's not a mass: "heavy", "-2 kg", "3 psi"). */
export function parseMass(text: string | undefined, system: MassSystem): number | null {
    const written = (text ?? "").trim().toLowerCase().replace(/,/g, "");
    const found = WRITTEN.exec(written);
    if (!found) {
        return null;
    }
    const unit = found[3] || (system === "si" ? "kg" : "lb");
    const per = KG_PER.get(unit);
    const kg = Number(`${found[1]}${found[2] ? `e${found[2]}` : ""}`) * (per ?? NaN);
    return Number.isFinite(kg) ? kg : null;
}

const trimmed = (value: number, places: number) => String(Number(value.toFixed(places)));

/** A mass in kilograms, as the diagram's units say it: "2.35 lb", "1.07 kg", "430 g" (a small one in SI), "3.2 oz". */
export function showMass(kg: number, system: MassSystem): string {
    if (system === "si") {
        return Math.abs(kg) < 1 && kg !== 0 ? `${trimmed(kg * 1000, 1)} g` : `${trimmed(kg, 3)} kg`;
    }
    const pounds = kg / KG_PER.get("lb")!;
    return Math.abs(pounds) < 1 && pounds !== 0 ? `${trimmed(pounds * 16, 2)} oz` : `${trimmed(pounds, 3)} lb`;
}

/** What a group of things weighs: those with a mass, added; and how many have none written, or something that isn't one. */
export interface MassTotal {
    kg: number;
    counted: number; // how many have a mass
    unset: number; // how many have none written
    unreadable: number; // how many have something written that isn't a mass
}

export const noMass = (): MassTotal => ({ kg: 0, counted: 0, unset: 0, unreadable: 0 });

/** Adds one thing's written mass to a total. */
export function addMass(total: MassTotal, text: string | undefined, system: MassSystem): MassTotal {
    if (!(text ?? "").trim()) {
        total.unset += 1;
        return total;
    }
    const kg = parseMass(text, system);
    if (kg === null) {
        total.unreadable += 1;
    } else {
        total.kg += kg;
        total.counted += 1;
    }
    return total;
}

/** Why a mass is short, if it is, as a sentence for under a total: what's unset, and what can't be read. */
export function massShortOf(total: MassTotal): string {
    const notes: string[] = [];
    if (total.unset > 0) {
        notes.push(`${total.unset} with no mass set`);
    }
    if (total.unreadable > 0) {
        notes.push(`${total.unreadable} with a mass that isn't a number and a unit (like 2.5 lb)`);
    }
    return notes.length > 0 ? `Not counted: ${notes.join(", ")}.` : "";
}
