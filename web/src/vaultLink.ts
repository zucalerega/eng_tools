import type { ReactNode } from "react";

// Vault's files as the other apps take them: what a part, an assembly, or a 3D file weighs, and what it's made of,
// for FullFlow; and a part's shape, for Yansys; as plain data. The apps don't import each other (CLAUDE.md), so
// Vault offers it here, and App.tsx, which puts the apps together, hands it over (provide), as it does Piper's
// P&IDs (piperLink.ts). FullFlow asks for a file as it is now, to link a solid to it, and to see whether it has
// changed since.

/** A file that can be linked: a SolidWorks part or assembly, or a STEP, IGES, or STL file. */
export interface VaultFileInfo {
    id: number;
    name: string;
    title: string | null; // what it's called, where that says more than its name
    folder: string; // its folder's path: "" at the top
}

/** One of a file's configurations, at its latest version. */
export interface VaultConfiguration {
    name: string;
    active: boolean; // the one it was saved in
}

/** A file as a solid: its latest version, in a configuration, weighed. */
export interface VaultSolid {
    file: number;
    name: string;
    version: number;
    configuration: string; // "" for a STEP, IGES, or STL file
    assembly: boolean;
    mass: number | null; // kg; null: not known (unknown says why)
    volume: number | null; // m³; null: not known
    estimated: boolean; // from its 3D shape, as SolidWorks gave no mass
    material: { name: string; density: number | null } | null; // the one it's all of; null: none, several, or an assembly
    materials: number; // how many it's of: 0 where it has none, or isn't known (an assembly's: always)
    unknown: string | null; // why its mass isn't known, as a sentence
    note: string | null; // what else was taken for granted reading it, as a sentence
}

/** A file read: a solid; or gone from Vault (in the trash, or without the configuration asked for), and why. */
export type VaultRead = VaultSolid | { gone: string };

/** A part's shape, at one version and configuration: its solid bodies, in millimeters. */
export interface VaultShape {
    file: number;
    name: string;
    path: string;
    version: number;
    latest: number; // the file's latest version
    configuration: string; // "" for a STEP, IGES, or STL file
    bodies: {
        name: string;
        positions: Float32Array;
        indices: Uint32Array;
        faces: { first: number; count: number }[]; // its triangles, in runs that are its CAD faces
    }[];
}

/** What Vault offers. A file you can't see is refused, as one that isn't there. */
export interface VaultLinker {
    files: () => Promise<{ folders: string[]; files: VaultFileInfo[] }>;
    /** None for a file that has none to pick: a STEP file, or one whose list can't be read. */
    configurations: (file: number) => Promise<VaultConfiguration[]>;
    /** null: the configuration it was saved in. */
    read: (file: number, configuration: string | null) => Promise<VaultRead>;
    /** null: the latest version, and the configuration it was saved in. */
    shape: (file: number, version: number | null, configuration: string | null) => Promise<VaultShape>;
    /** Every file you can see, by its id: its latest version, or null in the trash. */
    versions: () => Promise<ReadonlyMap<number, number | null>>;
    /** Vault's mark, as small as said. */
    mark: (size: number) => ReactNode;
}

let linker: VaultLinker | null = null;
const here = (): VaultLinker => {
    if (!linker) {
        throw new Error("Vault isn't on this site");
    }
    return linker;
};

export const vaultLink = {
    provide(given: VaultLinker) {
        linker = given;
    },
    files: async () => here().files(),
    configurations: async (file: number) => here().configurations(file),
    read: async (file: number, configuration: string | null) => here().read(file, configuration),
    shape: async (file: number, version: number | null, configuration: string | null) =>
        here().shape(file, version, configuration),
    versions: async () => here().versions(),
    mark: (size: number): ReactNode => linker?.mark(size) ?? null,
};
