import { createContext, useContext, type ReactNode } from "react";
import type { CaliperWants } from "../split";
import type { Quantity } from "../systemModels";
import { isEdge, partsOf, type FromCaliper, type Network, type Part } from "./network";

// Fields filled in from a measurement in Caliper (Measure.tsx): which can be, and how a value taken stands with the
// files it was measured on. Unlike a link to Piper or Vault, nothing's taken again from the file: once it changes, the
// value's dot turns gray, to say so, and it can be measured again.

// Lengths, areas, and volumes that aren't a drawing's: a pump's heads, and what a turbine's flow is worked out from.
const NOT_DRAWN = new Set(["rated_head", "shutoff_head", "flow_parameter", "cda", "effective_cda"]);

/** What a setting wants of Caliper; null for one that isn't measured on a part. */
export function wantsOf(part: Part, key: string, quantity: Quantity): CaliperWants | null {
    if (NOT_DRAWN.has(key)) {
        return null;
    }
    switch (quantity) {
        case "length":
        case "diameter":
        case "area":
            return quantity;
        case "volume":
            return part.domain === "fluid" && !isEdge(part) ? "space" : "volume";
        default:
            return null;
    }
}

/** Vault's files as they are: each one's latest version, null in the trash; one that isn't here can't be seen. */
export type Versions = ReadonlyMap<number, number | null>;

/** Where a part's setting was measured, while it's still what was. */
export function measuredAt(part: Pick<Part, "settings" | "caliper">, key: string): FromCaliper | null {
    const from = part.caliper[key];
    return from && part.settings[key] === from.value ? from : null;
}

/** Whether what a value was measured on has changed since: any file it depends on is newer, or gone. */
export const changedSince = (from: FromCaliper, versions: Versions | null): boolean =>
    versions !== null &&
    [{ file: from.file, version: from.version }, ...from.sources].some(({ file, version }) => {
        const now = versions.get(file);
        return now === null || (now !== undefined && now > version);
    });

/** Whether any of a network's values was measured, so that Vault's files are worth asking after. */
export const anyMeasured = (network: Network): boolean =>
    partsOf(network).some((part) => Object.keys(part.caliper).some((key) => measuredAt(part, key) !== null));

/** The last measurement taken for a network: the file it was on is where the next one starts. */
export const latestMeasured = (network: Network): FromCaliper | null =>
    partsOf(network)
        .flatMap((part) => Object.values(part.caliper))
        .sort((a, b) => a.at.localeCompare(b.at))
        .at(-1) ?? null;

/** What a field's called, with its part: "Edge 1's area". */
export const fieldNamed = (part: Part, field: MeasuredField): string =>
    `${part.name}'s ${field.label.replace(/^[A-Z](?=[a-z])/, (one) => one.toLowerCase())}`;

/** A field to be filled in: its part's setting, and what it can be. */
export interface MeasuredField {
    key: string;
    label: string;
    quantity: Quantity;
    /** Why a value (SI) can't be put in, or null. */
    problemOf: (si: number) => string | null;
}

/** What the inspector's fields ask of its part: whether one can be measured, its dot, and measuring it. */
export interface Measurable {
    can: (key: string, quantity: Quantity) => boolean;
    dot: (key: string) => ReactNode; // null: it wasn't measured
    measure: (field: MeasuredField) => void;
}

export const MeasurableContext = createContext<Measurable | null>(null);
export const useMeasurable = () => useContext(MeasurableContext);
