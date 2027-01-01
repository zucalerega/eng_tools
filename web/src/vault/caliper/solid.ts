import { ApiError } from "../../api";
import type { VaultRead, VaultSolid } from "../../vaultLink";
import { vaultApi, type CaliperComponent, type CaliperModel, type CaliperModelKey } from "../api";
import { fileFormat, kindOf } from "../paths";
import { assemblyModel, cadModel, partModel, patiently } from "./load";
import { estimateMass } from "./mass";
import { walk, type Model } from "./model";
import { weigh } from "./weigh";

// A file as FullFlow takes it (vaultLink.ts): its latest version's mass, volume, and material. SolidWorks' own mass,
// where Vault for SolidWorks gave it; else Caliper's estimate. SolidWorks weighs what has no material as if it were
// water, which is no mass to simulate with: a part like that has only its volume, and an assembly with one in it has
// neither. So does an assembly with a part whose material or shape isn't known: the rest would weigh too little.

const NO_MATERIAL = "It has no material in Vault, so its mass isn't known, only its volume";
const NO_SOLID = "It has no solid body to weigh";
const WATER_PARTS =
    "Some of its parts have no material, and SolidWorks weighs those as water, so the assembly's mass isn't right";
const UNKNOWN_PARTS =
    "Some of its parts have no known material, or no 3D shape in Vault, so its mass would come out short";

type Weight = Pick<VaultSolid, "mass" | "volume" | "material" | "materials" | "unknown">;

/** What was estimated, by the version, configuration, and materials it's of, kept while the page is open: a
 * version's shape never changes, and reading one can take a while. */
const weighed = new Map<string, Weight>();

/** The latest version's model in a configuration (null: the one it was saved in), made if there isn't one yet. */
export async function modelOf(file: number, version: number, configuration: string | null): Promise<CaliperModel> {
    const { models } = await vaultApi.caliperModels(file);
    return (
        models.find(
            (one) => one.version === version && (configuration === null || one.configuration === configuration),
        ) ?? (await patiently(() => vaultApi.makeCaliperModel(file, version, configuration ?? undefined)))
    );
}

/** The solid bodies' volume, whatever they're of (m³); null: there are none. */
const volumeOf = (model: Model): number | null =>
    estimateMass(
        [...walk(model.nodes)].flatMap((node) =>
            (node.shape?.bodies ?? [])
                .filter((body) => body.solid)
                .map((body) => ({
                    positions: body.positions,
                    indices: body.indices,
                    matrix: node.matrix,
                    material: null,
                    density: 1,
                })),
        ),
    )?.volume ?? null;

/** Whether any of these parts has no material (so SolidWorks weighs it as water). One the server finds none in may
 * only be a file it can't read: what SolidWorks said the part's of, where it did, settles it. */
async function anyWater(keys: CaliperModelKey[]): Promise<boolean> {
    const wanted = [...new Map(keys.map((key) => [JSON.stringify(key), key])).values()];
    for (let start = 0; start < wanted.length; start += 2000) {
        const found = await patiently(() => vaultApi.caliperMaterials(wanted.slice(start, start + 2000)));
        for (const one of found.filter((each) => each.source === "none")) {
            const { models } = await vaultApi.caliperModels(one.file_id);
            const its = models.find((each) => each.version === one.version && each.configuration === one.configuration);
            if (!its?.mass?.materials.length) {
                return true;
            }
        }
    }
    return false;
}

const partsIn = (components: CaliperComponent[]): CaliperModelKey[] =>
    components.flatMap((one) => [
        ...(one.kind === "part" && one.file_id !== null && one.version !== null
            ? [{ file_id: one.file_id, version: one.version, configuration: one.configuration }]
            : []),
        ...partsIn(one.children),
    ]);

const nothing = (unknown: string, volume: number | null = null): Weight => ({
    mass: null,
    volume,
    material: null,
    materials: 0,
    unknown,
});

async function weighPart(file: number, version: number, name: string, info: CaliperModel | null): Promise<Weight> {
    const key = { file_id: file, version, configuration: info?.configuration ?? "" };
    const [of] = await patiently(() => vaultApi.caliperMaterials([key]));
    const named = (names: string[]): Pick<Weight, "material" | "materials"> => {
        const only = names.length === 1 ? names[0]! : null;
        const density =
            Object.values(of?.bodies ?? {}).find((one) => one.material === only)?.density ??
            (of?.material === only ? of.density : null);
        return { material: only ? { name: only, density } : null, materials: names.length };
    };
    if (info?.mass) {
        const { mass, volume, materials } = info.mass;
        return materials.length === 0
            ? nothing(NO_MATERIAL, volume > 0 ? volume : null)
            : { mass, volume, ...named(materials), unknown: null };
    }
    const cached = JSON.stringify([key, of?.bodies, of?.material, of?.density]);
    let found = weighed.get(cached);
    if (!found) {
        const model = info ? await partModel(file, info) : await cadModel(file, version, name);
        const volume = volumeOf(model);
        const mass = of?.source === "none" ? null : (await weigh(file, version, info, model)).mass;
        found =
            volume === null
                ? nothing(NO_SOLID)
                : mass
                  ? { mass: mass.mass, volume, ...named(mass.materials), unknown: null }
                  : nothing(NO_MATERIAL, volume);
        weighed.set(cached, found);
    }
    return found;
}

async function weighAssembly(file: number, info: CaliperModel): Promise<Weight> {
    // Its parts at the versions it was checked in with, as SolidWorks weighed it: a part changed since counts once the
    // assembly's checked in again.
    if (info.mass) {
        const { components } = await vaultApi.caliperAssembly(file, info.version, info.configuration);
        return (await anyWater(partsIn(components)))
            ? nothing(WATER_PARTS)
            : { mass: info.mass.mass, volume: info.mass.volume, material: null, materials: 0, unknown: null };
    }
    // Not told apart by its parts' materials: one picked in Vault since the page opened counts once it's opened again.
    const cached = JSON.stringify([file, info.version, info.configuration]);
    let found = weighed.get(cached);
    if (!found) {
        const { model, leftOut } = await assemblyModel(file, info, false, () => undefined);
        const leaves = [...walk(model.nodes)].filter((node) => node.children.length === 0);
        const short = leftOut > 0 || leaves.some((node) => !node.shape || node.instead);
        const keys = leaves.flatMap((node) =>
            node.file && node.source !== "cad"
                ? [{ file_id: node.file.id, version: node.file.version, configuration: node.file.configuration }]
                : [],
        );
        const { mass, left } = await weigh(file, info.version, info, model);
        found =
            leaves.length === 0
                ? nothing(NO_SOLID)
                : short || left > 0 || !mass || (await anyWater(keys))
                  ? nothing(UNKNOWN_PARTS)
                  : { mass: mass.mass, volume: mass.volume, material: null, materials: 0, unknown: null };
        weighed.set(cached, found);
    }
    return found;
}

/** A file as it is now: its latest version, in a configuration (null: the one it was saved in). */
export async function readSolid(id: number, configuration: string | null): Promise<VaultRead> {
    let file;
    try {
        ({ file } = await vaultApi.file(id));
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
            throw new Error("it's in a folder of Vault you can't see");
        }
        throw error;
    }
    if (file.deleted_at) {
        return { gone: "It's in Vault's trash" };
    }
    const { name, version } = file;
    const format = fileFormat(name);
    let info: CaliperModel | null = null;
    if (format === null) {
        try {
            info = await modelOf(id, version, configuration);
        } catch (error) {
            if (error instanceof ApiError && error.code === "no_configuration") {
                return { gone: `v${version} has no configuration called ${configuration}` };
            }
            throw error;
        }
    }
    const assembly = kindOf(name) === "assembly";
    const weight = info && assembly ? await weighAssembly(id, info) : await weighPart(id, version, name, info);
    return {
        file: id,
        name,
        version,
        configuration: info?.configuration ?? "",
        assembly,
        estimated: !info?.mass,
        ...weight,
        note: format === "stl" ? "An STL file keeps no units: it's read in millimeters" : null,
    };
}
