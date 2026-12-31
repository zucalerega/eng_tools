// The materials there are (the library's, and the team's cards), and the one an analysis is of: its card, with what the
// analysis changes of it.

import type { MaterialCard, Materials } from "./api";
import { parseUnit, type Dims, type Quantity, type Unit } from "./calc/units";
import type { MaterialProperties, MaterialRef, Model } from "./model";

export type PropertyKey = keyof MaterialProperties;

/** Each property: what it's called, its dimensions, the units it's typed and shown in, and whether a card needs it. */
export const PROPERTIES: Record<PropertyKey, { label: string; dims: Dims; SI: string; US: string; needed: boolean }> = {
    youngs_modulus: { label: "Young's modulus", dims: [-1, 1, -2, 0, 0], SI: "GPa", US: "Msi", needed: true },
    poissons_ratio: { label: "Poisson's ratio", dims: [0, 0, 0, 0, 0], SI: "", US: "", needed: true },
    density: { label: "Density", dims: [-3, 1, 0, 0, 0], SI: "g/cm³", US: "lbm/in³", needed: true },
    yield_strength: { label: "Tensile yield strength", dims: [-1, 1, -2, 0, 0], SI: "MPa", US: "ksi", needed: false },
    ultimate_strength: {
        label: "Tensile ultimate strength",
        dims: [-1, 1, -2, 0, 0],
        SI: "MPa",
        US: "ksi",
        needed: false,
    },
    elongation: { label: "Elongation at break", dims: [0, 0, 0, 0, 0], SI: "%", US: "%", needed: false },
    thermal_expansion: {
        label: "Coefficient of thermal expansion",
        dims: [0, 0, 0, -1, 0],
        SI: "1/K",
        US: "1/°R",
        needed: false,
    },
    conductivity: {
        label: "Thermal conductivity",
        dims: [1, 1, -3, -1, 0],
        SI: "W/(m*K)",
        US: "W/(m*K)",
        needed: false,
    },
};
export const PROPERTY_KEYS = Object.keys(PROPERTIES) as PropertyKey[];

/** What a property's shown in. */
export const propertyUnit = (key: PropertyKey, model: Pick<Model, "units">): Unit => {
    const text = PROPERTIES[key][model.units];
    return text ? parseUnit(text)! : { symbol: "", scale: 1, dims: PROPERTIES[key].dims };
};

export interface Resolved {
    name: string;
    properties: MaterialProperties;
    source: string;
    card: MaterialCard | null; // null: the library's
    changed: PropertyKey[]; // the analysis's own values, over the card's
    deleted: boolean; // its card is: it still says what it said
}

export function materialOf(ref: MaterialRef | null, all: Materials): Resolved | null {
    if (!ref) return null;
    const at = ref.from.indexOf(":");
    const [kind, key] = [ref.from.slice(0, at), ref.from.slice(at + 1)];
    const card = kind === "card" ? (all.cards.find((one) => String(one.id) === key) ?? null) : null;
    const from = card ?? all.library.find((one) => kind === "library" && one.key === key);
    if (!from) return null;
    const own = ref.overrides ?? {};
    const changed = PROPERTY_KEYS.filter((one) => own[one] !== undefined && own[one] !== from.properties[one]);
    return {
        name: from.name,
        properties: { ...from.properties, elongation: from.properties.elongation ?? null, ...own },
        source: from.source,
        card,
        changed,
        deleted: Boolean(card?.deleted_at),
    };
}

/** What sheets call a material's properties: "material.yield_strength". */
export function materialNames(material: Resolved | null): Record<string, Quantity | undefined> {
    return Object.fromEntries(
        PROPERTY_KEYS.map((key) => {
            const value = material?.properties[key];
            return [
                `material.${key}`,
                value === undefined || value === null ? undefined : { value, dims: PROPERTIES[key].dims },
            ];
        }),
    );
}
