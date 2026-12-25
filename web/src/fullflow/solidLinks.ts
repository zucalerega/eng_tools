import type { VaultSolid } from "../vaultLink";
import type { MaterialInfo } from "./fluids";
import type { LinkState, Network, NetworkNode, Values, VaultLinkOf } from "./network";
import { matchMaterial } from "./vaultMaterials";

// A solid node linked to a Vault file (VaultLinks.tsx): its mass and its material are the file's, as they were when it
// was linked or last refreshed (taken). It stands with its file as a part from Piper does with its Piper part: changed
// here since (gray), changed in Vault since (to refresh), or the file's gone (broken). What the file doesn't give is the
// node's own, to type, and typing it isn't a change to the link: a material FullFlow doesn't have, or a part with none,
// whose volume is linked instead of its mass, so that the mass comes with the material picked.

/** A file as it is in Vault now; or gone from it (gone says why); or why it couldn't be read. */
export type FreshVault = VaultSolid | { gone: string } | { problem: string };

/** What a node's file and configuration are kept by. */
export const fileKey = (of: { file: number; configuration: string }): string => `${of.file}:${of.configuration}`;

export const linkedNodes = (network: Network): (NetworkNode & { vault: VaultLinkOf })[] =>
    network.nodes.filter((one): one is NetworkNode & { vault: VaultLinkOf } => one.vault !== null);

/** The link a node has to a file, as the file is. */
export function linkOfSolid(solid: VaultSolid, materials: ReadonlyMap<string, MaterialInfo>): VaultLinkOf {
    const material = solid.material ? matchMaterial(solid.material.name, materials) : null;
    const taken: Values = {
        ...(solid.mass !== null
            ? { mass: solid.mass }
            : solid.volume !== null && !solid.assembly
              ? { volume: solid.volume }
              : {}),
        ...(material ? { material } : {}),
    };
    const { file, name, version, configuration, assembly, estimated } = solid;
    return {
        file,
        name,
        version,
        configuration,
        assembly,
        estimated,
        material: solid.material?.name ?? "",
        materials: solid.materials,
        said: [solid.unknown, solid.note].filter((one) => one !== null).join(". "),
        taken,
    };
}

const same = (a: Values[string] | undefined, b: Values[string] | undefined): boolean =>
    typeof a === "number" && typeof b === "number"
        ? Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b))
        : a === b;

const SIZES = ["mass", "volume"] as const;
const sized = (values: Values) => SIZES.some((key) => values[key] !== undefined);

/** What a file would put over that's the node's own: a material picked, or a size typed, where its link gave none. */
function putsOver(node: NetworkNode & { vault: VaultLinkOf }, now: Values): boolean {
    const { taken } = node.vault;
    const { material } = node.settings;
    return (
        (now.material !== undefined &&
            taken.material === undefined &&
            material !== undefined &&
            !same(material, now.material)) ||
        (sized(now) && !sized(taken) && sized(node.settings))
    );
}

/** How a linked node stands with its file, as the file is now (undefined while it hasn't been read, or couldn't be). */
export function vaultStateOf(
    node: NetworkNode,
    fresh: FreshVault | undefined,
    materials: ReadonlyMap<string, MaterialInfo>,
): LinkState | null {
    if (!node.vault) {
        return null;
    }
    const link = node.vault;
    const linked = { ...node, vault: link };
    // Until FullFlow's materials are read, none matches: nothing's told of what changed yet.
    const now = fresh && "file" in fresh && materials.size > 0 ? linkOfSolid(fresh, materials) : undefined;
    const keys = now ? new Set([...Object.keys(link.taken), ...Object.keys(now.taken)]) : [];
    return {
        edited:
            Object.entries(link.taken).some(([key, value]) => !same(node.settings[key], value)) ||
            (now !== undefined && putsOver(linked, now.taken)),
        changed:
            now !== undefined &&
            (now.version > link.version ||
                now.material !== link.material ||
                now.materials !== link.materials ||
                now.estimated !== link.estimated ||
                now.said !== link.said ||
                [...keys].some((key) => !same(link.taken[key], now.taken[key]))),
        broken: fresh !== undefined && "gone" in fresh,
    };
}

/** One of a linked node's values, against what its file gave; null for one the file didn't give. */
export function vaultValue(
    node: { settings: Values; vault: VaultLinkOf | null },
    key: string,
): "linked" | "edited" | null {
    const taken = node.vault?.taken[key];
    return taken === undefined ? null : same(node.settings[key], taken) ? "linked" : "edited";
}

/** A solid node linked to a file, or put back to what its file is (or was, when it was last taken): its mass, or its
 * volume, and its material, which the network then uses. Newly linked, what the file
 * doesn't give is left blank, not as it was before the link, which another file may have given; put back, it stays as
 * it was, unless the link gave it before. */
export function linkSolid(network: Network, id: string, link: VaultLinkOf): Network {
    const { material } = link.taken;
    const nodes = network.nodes.map((node) => {
        if (node.id !== id) {
            return node;
        }
        const settings = { ...node.settings };
        const gave = node.vault ? Object.keys(node.vault.taken) : [...SIZES, "material"];
        for (const key of [...gave, ...(sized(link.taken) ? SIZES : [])]) {
            delete settings[key];
        }
        return { ...node, settings: { ...settings, ...link.taken }, vault: link };
    });
    const materials =
        typeof material === "string" && !network.materials.includes(material)
            ? [...network.materials, material]
            : network.materials;
    return { ...network, nodes, materials };
}

/** Every node linked to a file that has changed in Vault since, and hasn't been changed here, made what it is now. */
export function refreshSolids(
    network: Network,
    solid: VaultSolid,
    materials: ReadonlyMap<string, MaterialInfo>,
): Network {
    const link = linkOfSolid(solid, materials);
    let next = network;
    for (const node of linkedNodes(network)) {
        if (fileKey(node.vault) === fileKey(solid)) {
            const state = vaultStateOf(node, solid, materials)!;
            if (state.changed && !state.edited) {
                next = linkSolid(next, node.id, link);
            }
        }
    }
    return next;
}

/** Nodes no longer linked to their files: they stay as they are. */
export const unlinkSolids = (network: Network, ids: ReadonlySet<string>): Network => ({
    ...network,
    nodes: network.nodes.map((node) => (ids.has(node.id) ? { ...node, vault: null } : node)),
});
