import { ApiError } from "../../api";
import type { VaultShape } from "../../vaultLink";
import { vaultApi } from "../api";
import { fileFormat, kindOf } from "../paths";
import { cadModel, partModel } from "./load";
import { transformPoint } from "./geometry";
import { walk } from "./model";
import { modelOf } from "./solid";

// A part's shape as Yansys takes it (vaultLink.ts): its solid bodies, at a version. A STEP or IGES file is read finer
// than Caliper draws it, as the mesh an analysis is made on follows these triangles.

export async function readShape(id: number, version: number | null, configuration: string | null): Promise<VaultShape> {
    let file;
    try {
        ({ file } = await vaultApi.file(id));
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
            throw new Error("The part isn't in Vault any more, or it's in a folder you can't see");
        }
        throw error;
    }
    if (kindOf(file.name) === "assembly") {
        throw new Error(`${file.name} is an assembly: pick a part`);
    }
    const at = version ?? file.version;
    const info = fileFormat(file.name) === null ? await modelOf(id, at, configuration) : null;
    const model = info ? await partModel(id, info) : await cadModel(id, at, file.name, "fine");
    const bodies = [...walk(model.nodes)].flatMap((node) =>
        (node.shape?.bodies ?? [])
            .filter((body) => body.solid)
            .map((body) => {
                const positions = new Float32Array(body.positions.length);
                for (let i = 0; i < positions.length; i += 3) {
                    const [x, y, z] = body.positions.subarray(i, i + 3) as unknown as [number, number, number];
                    positions.set(transformPoint(node.matrix, [x, y, z]), i);
                }
                const faces = body.faces.map(({ first, count }) => ({ first, count }));
                return { name: body.name || node.name, positions, indices: body.indices, faces };
            }),
    );
    if (bodies.length === 0) {
        throw new Error(`${file.name} has no solid body, so there's nothing to analyze`);
    }
    return {
        file: id,
        name: file.name,
        path: file.path,
        version: at,
        latest: file.version,
        configuration: info?.configuration ?? "",
        bodies,
    };
}
