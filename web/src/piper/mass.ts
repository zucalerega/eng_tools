import { isKept, quantityText, readOldValue, type UnitSetup } from "../diagram/units";

// Mass, on parts, lines, and the fittings at lines' ends: kept in kilograms, as every value with a unit is (units.ts),
// and added up here for a selection, the parts page's lists, and a diagram, then said in the diagram's unit of mass.
// Nothing written is nothing known, not zero: totals say how many have no mass, so a total that's short says so.

/** A mass in kilograms: what's kept, or what's written with its unit ("2.5 lbm", as a list says it); null if nothing's
 * there, or it's not a mass (text from before units that couldn't be read). */
export function parseMass(text: string | undefined): number | null {
    const written = (text ?? "").trim();
    if (!written) {
        return null;
    }
    const kept = isKept(written) ? written : readOldValue(written, "mass", "kg");
    const kg = kept === null ? NaN : Number(kept);
    return Number.isFinite(kg) && kg >= 0 ? kg : null;
}

/** A mass in kilograms, in the diagram's unit of mass: "2.35 lbm", "1.07 kg". */
export const showMass = (kg: number, setup: UnitSetup): string => quantityText(String(kg), "mass", setup);

/** What a group of things weighs: those with a mass, added; and how many have none written, or something that isn't one. */
export interface MassTotal {
    kg: number;
    counted: number; // how many have a mass
    unset: number; // how many have none written
    unreadable: number; // how many have something written that isn't a mass
}

export const noMass = (): MassTotal => ({ kg: 0, counted: 0, unset: 0, unreadable: 0 });

/** Adds one thing's mass to a total. */
export function addMass(total: MassTotal, text: string | undefined): MassTotal {
    if (!(text ?? "").trim()) {
        total.unset += 1;
        return total;
    }
    const kg = parseMass(text);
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
        notes.push(`${total.unreadable} with a mass that isn't a number`);
    }
    return notes.length > 0 ? `Not counted: ${notes.join(", ")}.` : "";
}
