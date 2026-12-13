import { vaultApi, type CaliperMass, type CaliperMaterial, type CaliperModel, type CaliperModelKey } from "../api";
import { patiently } from "./load";
import { estimateMass, type Weighed } from "./mass";
import { walk, type Model, type Node } from "./model";

// What a model weighs: SolidWorks' own mass properties, where Vault for SolidWorks gave them; else an estimate, from
// the triangles Caliper draws and the materials the server says the bodies are of (their files', or picked).

export interface Weighing {
    mass: CaliperMass | null; // null: not known (a material to pick)
    estimated: boolean;
    left: number; // an assembly's parts whose material isn't known, which the estimate leaves out
    material: CaliperMaterial | null; // a part's or a STEP file's materials, to say where they're from and to pick
}

const keyOf = (model: CaliperModelKey) => `${model.file_id}:${model.version}:${model.configuration}`;

/** The file version a node's shape is of, in the configuration it's of: "" for a STEP, IGES, or STL file's. */
function shapeOf(node: Node): CaliperModelKey | null {
    if (!node.file) {
        return null;
    }
    const version = node.instead?.version ?? node.file.version;
    const configuration = node.source === "cad" ? "" : (node.instead?.configuration ?? node.file.configuration);
    return { file_id: node.file.id, version, configuration };
}

/**
 * What a model weighs. A part's or a STEP file's (fileId, at version) is its own file's, in its configuration; an
 * assembly's, its parts', each as it's shown here, hidden ones too (SolidWorks weighs those), each in its own file's
 * materials. Bodies that aren't solids weigh nothing, as in SolidWorks.
 */
export async function weigh(
    fileId: number,
    version: number,
    info: CaliperModel | null,
    model: Model,
): Promise<Weighing> {
    if (info?.mass) {
        return { mass: info.mass, estimated: false, left: 0, material: null };
    }
    const own: CaliperModelKey | null =
        info?.kind === "assembly" ? null : { file_id: fileId, version, configuration: info?.configuration ?? "" };
    const { bodies, left, found } = await materialsOf(own, [...walk(model.nodes)]);
    const material = own ? (found.get(keyOf(own)) ?? null) : null;
    // A part or a STEP file is weighed whole, or not at all: an estimate of some of its bodies would mislead.
    const mass = own && left > 0 ? null : estimateMass(bodies);
    return { mass, estimated: true, left: own ? 0 : left, material };
}

/**
 * The bodies of the nodes given that have shapes, each with the density its material has, and how many of those nodes
 * have a solid body whose material isn't known. own: the file every node's shape is of (a part's, a STEP file's); null,
 * each node's own file (an assembly's components).
 */
async function materialsOf(
    own: CaliperModelKey | null,
    nodes: Node[],
): Promise<{ bodies: Weighed[]; left: number; found: Map<string, CaliperMaterial> }> {
    const shaped = nodes.filter((node) => node.shape);
    const keys = new Map<string, CaliperModelKey>();
    for (const node of shaped) {
        const key = own ?? shapeOf(node);
        if (key) {
            keys.set(keyOf(key), key);
        }
    }
    const wanted = [...keys.values()];
    const found = new Map<string, CaliperMaterial>();
    for (let start = 0; start < wanted.length; start += 2000) {
        const some = await patiently(() => vaultApi.caliperMaterials(wanted.slice(start, start + 2000)));
        some.forEach((material) => found.set(keyOf(material), material));
    }
    const bodies: Weighed[] = [];
    let left = 0;
    for (const node of shaped) {
        const key = own ?? shapeOf(node);
        const material = key ? found.get(keyOf(key)) : undefined;
        let known = true;
        for (const body of node.shape!.bodies) {
            const its = material?.bodies[body.name];
            const density = its?.density ?? material?.density ?? null;
            if (!body.solid) {
                continue;
            }
            if (density === null) {
                known = false;
                continue;
            }
            const name = its?.material ?? material?.material ?? null;
            bodies.push({
                positions: body.positions,
                indices: body.indices,
                matrix: node.matrix,
                material: name,
                density,
            });
        }
        if (!known) {
            left++;
        }
    }
    return { bodies, left, found };
}

/** What one component, or one body, of a model weighs: for the menu a right-click opens. */
export interface PartWeight {
    kg: number | null; // null: not known (no material for any of it)
    estimated: boolean;
    left: number; // its parts (or, of a part's, its bodies) whose material isn't known, left out of kg
}

/**
 * What a node weighs. In an assembly, each part in it weighs what SolidWorks said its file did, where Vault for
 * SolidWorks gave mass properties for the version and configuration shown; else an estimate, from its triangles and its
 * file's materials. A part's body, or a STEP file's, is always an estimate. models: a file's models, asked for once.
 */
export async function weighNode(
    node: Node,
    fileId: number,
    version: number,
    info: CaliperModel | null,
    models: (fileId: number) => Promise<CaliperModel[]>,
): Promise<PartWeight> {
    const inside = [...walk([node])].filter((n) => n.shape);
    if (info?.kind !== "assembly") {
        const own = { file_id: fileId, version, configuration: info?.configuration ?? "" };
        const { bodies, left } = await materialsOf(own, inside);
        return { kg: bodies.length > 0 ? (estimateMass(bodies)?.mass ?? null) : null, estimated: true, left };
    }
    let kg = 0;
    let estimated = false;
    let counted = 0;
    const guessed: Node[] = [];
    for (const part of inside) {
        const key = shapeOf(part);
        const exact = key
            ? (await models(key.file_id)).find(
                  (m) => m.version === key.version && m.configuration === key.configuration && m.mass,
              )
            : undefined;
        if (exact?.mass) {
            kg += exact.mass.mass;
            counted++;
        } else {
            guessed.push(part);
        }
    }
    let left = 0;
    if (guessed.length > 0) {
        const found = await materialsOf(null, guessed);
        left = found.left;
        const estimate = found.bodies.length > 0 ? estimateMass(found.bodies) : null;
        if (estimate) {
            kg += estimate.mass;
            estimated = true;
            counted++;
        }
    }
    return { kg: counted > 0 ? kg : null, estimated, left };
}
