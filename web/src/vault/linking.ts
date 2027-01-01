import { createElement } from "react";
import type { VaultLinker } from "../vaultLink";
import { vaultApi } from "./api";
import { VaultMark } from "./components";
import { fileFormat, kindOf, parentOf, titleBeside } from "./paths";

// Vault's files as the other apps take them (vaultLink.ts). What reads a file's 3D model, to weigh it
// (caliper/solid.ts) or for its shape (caliper/shape.ts), loads only when one's read.

const linkable = (name: string) => ["part", "assembly"].includes(kindOf(name)) || fileFormat(name) !== null;

export const vaultLinker: VaultLinker = {
    files: async () => {
        const all = await vaultApi.sync(0);
        return {
            folders: all.folders.map((one) => one.path),
            files: all.files
                .filter((one) => !one.deleted_at && linkable(one.name))
                .map((one) => ({ id: one.id, name: one.name, title: titleBeside(one), folder: parentOf(one.path) })),
        };
    },
    configurations: async (id) => {
        const { file } = await vaultApi.file(id);
        if (fileFormat(file.name) !== null) {
            return [];
        }
        const { configurations } = await vaultApi.caliperConfigurations(id, file.version);
        return configurations.map(({ name, active }) => ({ name, active }));
    },
    versions: async () =>
        new Map((await vaultApi.sync(0)).files.map((one) => [one.id, one.deleted_at ? null : one.version])),
    mark: (size) => createElement(VaultMark, { size }),
    read: async (file, configuration) => (await import("./caliper/solid")).readSolid(file, configuration),
    shape: async (file, version, configuration) =>
        (await import("./caliper/shape")).readShape(file, version, configuration),
};
