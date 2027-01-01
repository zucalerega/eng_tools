// The materials there are (the library's, and the team's cards), and the one an analysis is of: its card, with what the
// analysis changes of it.

import type { MaterialCard, Materials } from "./api";
import { CalcError } from "./calc/formula";
import {
    formatNumber,
    parseUnit,
    sameDims,
    toUnit,
    type Dims,
    type Quantity,
    type Unit,
    type UnitSystem,
} from "./calc/units";
import type { MaterialProperties, MaterialRef, Model, PropertyKey, Rows } from "./model";

export type { PropertyKey } from "./model";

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
    compressive_yield_strength: {
        label: "Compressive yield strength",
        dims: [-1, 1, -2, 0, 0],
        SI: "MPa",
        US: "ksi",
        needed: false,
    },
    shear_strength: {
        label: "Ultimate shear strength",
        dims: [-1, 1, -2, 0, 0],
        SI: "MPa",
        US: "ksi",
        needed: false,
    },
    elongation: { label: "Elongation at break", dims: [0, 0, 0, 0, 0], SI: "%", US: "%", needed: false },
    thermal_expansion: {
        label: "Coefficient of thermal expansion",
        dims: [0, 0, 0, -1, 0],
        SI: "µm/(m*K)",
        US: "µin/(in*°R)",
        needed: false,
    },
    conductivity: {
        label: "Thermal conductivity",
        dims: [1, 1, -3, -1, 0],
        SI: "W/(m*K)",
        US: "W/(m*K)",
        needed: false,
    },
    specific_heat: {
        label: "Specific heat",
        dims: [2, 0, -2, -1, 0],
        SI: "J/(kg*K)",
        US: "J/(kg*K)",
        needed: false,
    },
};
export const PROPERTY_KEYS = Object.keys(PROPERTIES) as PropertyKey[];
/** What a property's called within a sentence: "density", but "Young's modulus". */
export const propertyWords = (key: PropertyKey): string => {
    const { label } = PROPERTIES[key];
    return label.includes("'") ? label : label[0]!.toLowerCase() + label.slice(1);
};

/** What a property's shown in. */
export const propertyUnit = (key: PropertyKey, model: Pick<Model, "units">): Unit => {
    const text = PROPERTIES[key][model.units];
    return text ? parseUnit(text)! : { symbol: "", scale: 1, dims: PROPERTIES[key].dims };
};

// --- by temperature -----------------------------------------------------------------------------------------------

/** What a property's one value is at, and what a thermal expansion's table is measured from. */
export const ROOM_K = 293.15;
/** How far from it a property without a table is still taken as good, K. */
const NEAR = 30;
const CLOSE = 1e-6; // a table's end, typed in another unit and brought back

/** Between a table's rows, on a line. Outside them there's no value: a table doesn't say what's there. */
export function between(rows: Rows, kelvin: number): number | null {
    for (let i = 1; i < rows.length; i++) {
        const [[low, below], [high, above]] = [rows[i - 1]!, rows[i]!];
        if (kelvin >= low - CLOSE && kelvin <= high + CLOSE)
            return below + ((above - below) * (Math.min(Math.max(kelvin, low), high) - low)) / (high - low);
    }
    return null;
}

/** A property at a temperature: its table's, or its one value where it has none; null where it isn't known. */
export const propertyAt = (properties: MaterialProperties, key: PropertyKey, kelvin: number): number | null => {
    const rows = properties.tables?.[key];
    return rows ? between(rows, kelvin) : (properties[key] ?? null);
};

/** How much longer a part is at a temperature than at 20 °C, of its length there; null where it isn't known. */
const grownAt = (properties: MaterialProperties, kelvin: number): number | null => {
    const mean = propertyAt(properties, "thermal_expansion", kelvin);
    return mean === null ? null : mean * (kelvin - ROOM_K);
};

/** The one coefficient that takes a part from its length at `from` to its length at `to`. */
export function expansionOver(properties: MaterialProperties, from: number, to: number): number | null {
    if (!properties.tables?.thermal_expansion || from === to) return propertyAt(properties, "thermal_expansion", to);
    const [before, after] = [grownAt(properties, from), grownAt(properties, to)];
    return before === null || after === null ? null : (after - before) / (1 + before) / (to - from);
}

/** A material as it is at a temperature, with no tables left: what a load case at one temperature is solved with. */
export function materialAt(properties: MaterialProperties, kelvin: number, from = ROOM_K): MaterialProperties {
    const { tables: _, sources, ...all } = properties;
    const found = Object.fromEntries(PROPERTY_KEYS.map((key) => [key, propertyAt(properties, key, kelvin)]));
    return { ...all, ...found, sources, thermal_expansion: expansionOver(properties, from, kelvin) } as never;
}

/** The properties a solve reads that a card has no table of, where the part's far enough from 20 °C for it to matter. */
export const takenAsRoom = (properties: MaterialProperties, kelvin: number, of: PropertyKey[]): PropertyKey[] =>
    Math.abs(kelvin - ROOM_K) <= NEAR
        ? []
        : of.filter((key) => (properties[key] ?? null) !== null && !properties.tables?.[key]);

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
    // A value typed over the card's is the analysis's at every temperature, and from whoever typed it.
    const left = <T>(all: Partial<Record<PropertyKey, T>> | undefined) =>
        Object.fromEntries(Object.entries(all ?? {}).filter(([key]) => !changed.includes(key as PropertyKey)));
    return {
        name: from.name,
        properties: {
            ...(Object.fromEntries(PROPERTY_KEYS.map((key) => [key, null])) as unknown as MaterialProperties),
            ...from.properties,
            ...(Object.fromEntries(changed.map((key) => [key, own[key]])) as Partial<MaterialProperties>),
            tables: left(from.properties.tables),
            sources: left(from.properties.sources),
        },
        source: from.source,
        card,
        changed,
        deleted: Boolean(card?.deleted_at),
    };
}

/** What a sheet's material("yield_strength", T) is. */
export function materialReader(material: Resolved | null): (name: string, at: Quantity) => Quantity {
    return (name, at) => {
        const key = PROPERTY_KEYS.find((one) => one === name.toLowerCase());
        if (!key) throw new CalcError(`There's no property called ${name}: try ${PROPERTY_KEYS.join(", ")}`);
        if (!material) throw new CalcError("Pick a material first");
        if (!sameDims(at.dims, [0, 0, 0, 1, 0]) || !(at.value > 0))
            throw new CalcError("material takes a property and a temperature, as in 90 K or -183 °C");
        const value = propertyAt(material.properties, key, at.value);
        if (value !== null) return { value, dims: PROPERTIES[key].dims };
        const rows = material.properties.tables?.[key];
        throw new CalcError(
            rows
                ? `${material.name}'s ${propertyWords(key)} is known from ${rangeSaid(rows, "SI")} alone`
                : `The material doesn't have ${key}: add it to its card`,
        );
    };
}

/** A temperature as it's shown, and the ones a table goes between. */
export const temperatureSaid = (kelvin: number, units: UnitSystem): string => {
    const unit = temperatureUnit(units);
    return `${formatNumber(Math.round(toUnit({ value: kelvin, dims: unit.dims }, unit)), 5)} ${unit.symbol}`;
};
export const temperatureUnit = (units: UnitSystem): Unit => parseUnit(units === "US" ? "°F" : "°C")!;
/** Rounded inward, so that it never says a temperature that isn't in the table. */
export const rangeSaid = (rows: Rows, units: UnitSystem): string => {
    const unit = temperatureUnit(units);
    const shown = (kelvin: number) => toUnit({ value: kelvin, dims: unit.dims }, unit);
    const [low, high] = [Math.ceil(shown(rows[0]![0]) - 0.01), Math.floor(shown(rows.at(-1)![0]) + 0.01)];
    return `${formatNumber(low, 5)} ${unit.symbol} to ${formatNumber(high, 5)} ${unit.symbol}`;
};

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
