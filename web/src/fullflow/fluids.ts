import type { Library } from "./api";

// What a network's parts can be made of: fluids (liquids and gases) and materials, FullFlow's own (its database) and
// the team's (Properties > User-defined), each by its reference, as a network names it: "liquid:Water", "gas:Helium",
// "material:Inconel 718" for FullFlow's, "user:<id>" for the team's. A network picks the ones it uses (Properties >
// Fluids, Materials); a node's lists offer only those.

export type Phase = "liquid" | "gas";

export interface FluidInfo {
    ref: string;
    name: string;
    phase: Phase;
    custom: boolean; // the team's
}

export interface MaterialInfo {
    ref: string;
    name: string;
    custom: boolean;
    density: number | null; // kg/m³, which a solid's mass and volume are worked out with (null: not known)
}

/** Every fluid FullFlow and the team have, by reference: liquids, then gases, each FullFlow's first. */
export function fluidsOf(library: Library | null): Map<string, FluidInfo> {
    const found = new Map<string, FluidInfo>();
    if (!library) {
        return found;
    }
    for (const phase of ["liquid", "gas"] as const) {
        const database = phase === "liquid" ? library.database.liquids : library.database.gases;
        for (const one of database) {
            const ref = `${phase}:${one.name}`;
            found.set(ref, { ref, name: "label" in one ? one.label : one.name, phase, custom: false });
        }
        for (const entry of library.entries.filter((one) => one.kind === phase)) {
            found.set(`user:${entry.id}`, { ref: `user:${entry.id}`, name: entry.name, phase, custom: true });
        }
    }
    return found;
}

/** Every material FullFlow and the team have, by reference, FullFlow's first. */
export function materialsOf(library: Library | null): Map<string, MaterialInfo> {
    const found = new Map<string, MaterialInfo>();
    if (!library) {
        return found;
    }
    for (const one of library.database.materials) {
        found.set(`material:${one.name}`, {
            ref: `material:${one.name}`,
            name: one.name,
            custom: false,
            density: one.density,
        });
    }
    for (const entry of library.entries.filter((one) => one.kind === "material")) {
        const density = entry.properties.density;
        found.set(`user:${entry.id}`, {
            ref: `user:${entry.id}`,
            name: entry.name,
            custom: true,
            density: typeof density === "number" ? density : null,
        });
    }
    return found;
}

/** A fluid's phase: FullFlow's from its reference, the team's from the library (undefined: not known yet, or gone). */
export function phaseOf(ref: string, fluids: ReadonlyMap<string, FluidInfo>): Phase | undefined {
    if (ref.startsWith("liquid:")) {
        return "liquid";
    }
    if (ref.startsWith("gas:")) {
        return "gas";
    }
    return fluids.get(ref)?.phase;
}

/** What a fluid or material is called where it's listed: the team's tagged [custom]. */
export const labelOf = (info: { name: string; custom: boolean }): string =>
    info.custom ? `${info.name} [custom]` : info.name;
