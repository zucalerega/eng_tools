import { expect, test } from "vitest";
import type { MaterialInfo } from "../src/fullflow/fluids";
import { addPart, duplicateItems, emptyNetwork, readNetwork, setSetting, type Network } from "../src/fullflow/network";
import {
    linkOfSolid,
    linkSolid,
    refreshSolids,
    unlinkSolids,
    vaultStateOf,
    vaultValue,
} from "../src/fullflow/solidLinks";
import { matchMaterial } from "../src/fullflow/vaultMaterials";
import { MATERIALS } from "../src/vault/caliper/materials";
import type { VaultSolid } from "../src/vaultLink";

// A solid node linked to a Vault file (src/fullflow/solidLinks.ts): what it takes, and how it stands with the file as
// either side changes; and which of FullFlow's materials Vault's are (vaultMaterials.ts).

const FULLFLOWS = [
    "1018 Carbon Steel",
    "1045 Carbon Steel",
    "3140 Low-Alloy Steel",
    "4140 Steel",
    "A286 Steel",
    "Aluminum 6061",
    "Aluminum 7075",
    "Copper C101",
    "Copper C11000",
    "Copper C17200",
    "GRCop-42",
    "GRCop-84",
    "Graphite",
    "Inconel 625",
    "Inconel 718",
    "Stainless Steel 303",
    "Stainless Steel 304",
    "Stainless Steel 316",
];
const materials = new Map<string, MaterialInfo>(
    FULLFLOWS.map((name) => [`material:${name}`, { ref: `material:${name}`, name, custom: false, density: 2700 }]),
);
const TI = { ref: "user:4", name: "Ti-6Al-4V", custom: true, density: 4430 };

test("SolidWorks' own materials match FullFlow's only where they're the same alloy", () => {
    const matched = MATERIALS.flatMap(([, listed]) => listed).flatMap(([name]) => {
        const ref = matchMaterial(name, materials);
        return ref ? [[name, ref.replace("material:", "")]] : [];
    });
    expect(matched).toEqual([
        ["A286 Iron Base Superalloy", "A286 Steel"],
        ["AISI 1045 Steel, cold drawn", "1045 Carbon Steel"],
        ["AISI 304", "Stainless Steel 304"],
        ["AISI 316 Annealed Stainless Steel Bar (SS)", "Stainless Steel 316"],
        ["AISI 316 Stainless Steel Sheet (SS)", "Stainless Steel 316"],
        ["6061 Alloy", "Aluminum 6061"],
        ["6061-O (SS)", "Aluminum 6061"],
        ["6061-T4 (SS)", "Aluminum 6061"],
        ["6061-T6 (SS)", "Aluminum 6061"],
        ["7075-O (SS)", "Aluminum 7075"],
        ["7075-T6 (SN)", "Aluminum 7075"],
        ["7075-T6, Plate (SS)", "Aluminum 7075"],
        ["Beryllium Copper, UNS C17200", "Copper C17200"],
    ]);
});

test("names a team might give a material match by alloy, and near misses don't", () => {
    const as = (name: string) => matchMaterial(name, materials)?.replace("material:", "") ?? null;
    expect(as("Al 6061T651")).toBe("Aluminum 6061");
    expect(as("inconel 718")).toBe("Inconel 718");
    expect(as("Inconel 718 (AMS 5662), aged")).toBeNull(); // a word it doesn't know
    expect(as("SS304")).toBe("Stainless Steel 304");
    expect(as("GRCop 42")).toBe("GRCop-42");
    for (const other of [
        "304L",
        "AISI Type 316L stainless steel",
        "Copper",
        "6061 7075",
        "316 cast",
        "C (Graphite)",
        "",
    ]) {
        expect(as(other)).toBeNull();
    }
    // The team's go by their exact name, and come first.
    const withTeams = new Map([...materials, [TI.ref, TI], ["user:5", { ...TI, ref: "user:5", name: "6061-T6 (SS)" }]]);
    expect(matchMaterial("ti-6al-4v", withTeams)).toBe("user:4");
    expect(matchMaterial("Ti-6Al-4V ELI", withTeams)).toBeNull();
    expect(matchMaterial("6061-T6 (SS)", withTeams)).toBe("user:5");
});

const FIN: VaultSolid = {
    file: 7,
    name: "Fin.SLDPRT",
    version: 2,
    configuration: "Default",
    assembly: false,
    mass: 1.5,
    volume: 1.5 / 2700,
    estimated: false,
    material: { name: "6061-T6 (SS)", density: 2700 },
    materials: 1,
    unknown: null,
    note: null,
};
const BARE: VaultSolid = { ...FIN, mass: null, volume: 2e-4, material: null, materials: 0, unknown: "No material" };

function linked(solid: VaultSolid): { network: Network; id: string } {
    const { network, id } = addPart(emptyNetwork(), { domain: "thermal", place: "interior" }, { x: 0, y: 0 });
    return { network: linkSolid(network, id, linkOfSolid(solid, materials)), id };
}
const nodeOf = (network: Network, id: string) => network.nodes.find((one) => one.id === id)!;
const state = (network: Network, id: string, fresh?: Parameters<typeof vaultStateOf>[1]) =>
    vaultStateOf(nodeOf(network, id), fresh, materials);
const AS_LINKED = { edited: false, changed: false, broken: false };

test("a linked solid takes the file's mass and material, and the network uses the material", () => {
    const { network, id } = linked(FIN);
    expect(nodeOf(network, id).settings).toEqual({ mass: 1.5, material: "material:Aluminum 6061" });
    expect(network.materials).toEqual(["material:Aluminum 6061"]);
    expect(state(network, id)).toEqual(AS_LINKED);
    expect(state(network, id, FIN)).toEqual(AS_LINKED);
    // Kept as it's saved and read, and by a copy: two solids can be the same part.
    const read = readNetwork(JSON.parse(JSON.stringify(network)));
    expect(nodeOf(read, id).vault).toEqual(nodeOf(network, id).vault);
    const copied = duplicateItems(network, new Set([id]), { x: 50, y: 0 });
    expect(nodeOf(copied.network, [...copied.ids][0]!).vault?.file).toBe(7);
});

test("a change here turns it gray, a change in Vault marks it, and refresh leaves what's changed here", () => {
    const { network, id } = linked(FIN);
    const newer = { ...FIN, version: 3, mass: 1.7 };
    expect(state(network, id, newer)).toEqual({ ...AS_LINKED, changed: true });
    // A newer version marks it even where it weighs the same.
    expect(state(network, id, { ...FIN, version: 3 })!.changed).toBe(true);
    const refreshed = refreshSolids(network, newer, materials);
    expect(nodeOf(refreshed, id).settings.mass).toBe(1.7);
    expect(state(refreshed, id, newer)).toEqual(AS_LINKED);

    const edited = setSetting(network, id, "mass", 9);
    expect(state(edited, id, newer)).toEqual({ edited: true, changed: true, broken: false });
    expect(vaultValue(nodeOf(edited, id), "mass")).toBe("edited");
    expect(vaultValue(nodeOf(edited, id), "material")).toBe("linked");
    expect(vaultValue(nodeOf(edited, id), "temperature")).toBeNull();
    expect(nodeOf(refreshSolids(edited, newer, materials), id).settings.mass).toBe(9);
    expect(nodeOf(linkSolid(edited, id, linkOfSolid(newer, materials)), id).settings.mass).toBe(1.7);

    expect(state(network, id, { gone: "It's in Vault's trash" })!.broken).toBe(true);
    expect(state(network, id, { problem: "offline" })).toEqual(AS_LINKED);
    const free = unlinkSolids(edited, new Set([id]));
    expect([nodeOf(free, id).vault, nodeOf(free, id).settings.mass]).toEqual([null, 9]);
});

test("a part with no material gives its volume, and the material picked for it is the node's own", () => {
    const { network, id } = linked(BARE);
    expect(nodeOf(network, id).settings).toEqual({ volume: 2e-4 });
    const picked = setSetting(network, id, "material", "material:Inconel 718");
    expect(state(picked, id, BARE)).toEqual(AS_LINKED);
    // Given one in Vault since: Refresh doesn't put it over the one picked here, but Revert to link does.
    const given = { ...FIN, version: 3 };
    expect(state(picked, id, given)).toEqual({ edited: true, changed: true, broken: false });
    expect(refreshSolids(picked, given, materials).nodes).toEqual(picked.nodes);
    expect(nodeOf(refreshSolids(network, given, materials), id).settings).toEqual({
        mass: 1.5,
        material: "material:Aluminum 6061",
    });
});

test("an assembly, or a material FullFlow doesn't have, fills in no material", () => {
    const assembly = { ...FIN, assembly: true, material: null, materials: 0 };
    expect(linkOfSolid(assembly, materials).taken).toEqual({ mass: 1.5 });
    expect(linkOfSolid({ ...assembly, mass: null, unknown: "Unknown parts" }, materials).taken).toEqual({});
    const titanium = { ...FIN, material: { name: "Ti-6Al-4V", density: 4430 } };
    expect(linkOfSolid(titanium, materials).taken).toEqual({ mass: 1.5 });
    // Once the team adds it, it's there to take.
    const { network, id } = linked(titanium);
    const more = new Map([...materials, [TI.ref, TI]]);
    expect(vaultStateOf(nodeOf(network, id), titanium, more)!.changed).toBe(true);
    expect(nodeOf(refreshSolids(network, titanium, more), id).settings.material).toBe("user:4");
});
