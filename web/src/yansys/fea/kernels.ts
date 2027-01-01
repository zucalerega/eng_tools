// Running the kernels: the mesher and CalculiX, compiled to WebAssembly (web/kernels), here or in a worker (worker.ts).
// Each run is its own copy, let go when it's done, which gives its memory back.

import ccxUrl from "../kernels/ccx.wasm?url";
import mesherUrl from "../kernels/mesher.wasm?url";
import { CannotSolve } from "./deck";
import type { Mesh, MeshJob } from "./mesh";

export const SOLVER = "CalculiX 2.21";
/** Counts up when the mesher makes another mesh of the same part, so results of the old one say they're old. */
export const MESHER = 3;

type Kernel = "ccx" | "mesher";
// Where the WebAssembly comes from: the app's own copy, unless the tests say otherwise (they read it from disk).
let loadWasm = (kernel: Kernel): Promise<ArrayBuffer> =>
    fetch(kernel === "ccx" ? ccxUrl : mesherUrl).then((response) => {
        if (!response.ok) throw new Error("The solver couldn't be downloaded: check your connection, and try again");
        return response.arrayBuffer();
    });
export function kernelsFrom(load: (kernel: Kernel) => Promise<ArrayBuffer>): void {
    loadWasm = load;
}

/** Whether this browser runs CalculiX, which is 64-bit (a model of 100,000 nodes takes over 4 GB): Chrome and Edge 133,
 * and Firefox 134, do. Safari doesn't yet. The smallest module with a 64-bit memory says. */
export function canSolve(): boolean {
    return WebAssembly.validate(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 4, 1));
}

/** The mesher's own arrays, in the order its structs have (web/kernels/mesher/sizing.h). */
function mesherAsks(job: MeshJob): { wanted: Float64Array; spheres: Float64Array; options: Float64Array } {
    const wanted = job.shape.faces.flatMap((face, i) => {
        const one = job.faces?.get(i);
        return [
            one?.size ?? 0,
            one?.level ?? 0,
            one?.edgeSize ?? 0,
            one?.divisions ?? 0,
            one?.suppress ? 1 : 0,
            one?.keep ? 1 : 0,
            face.kind === "round" ? 2 * face.radius! : 0,
        ];
    });
    const spheres = (job.spheres ?? []).flatMap((one) => [...one.at, one.radius, one.size]);
    const options = [
        job.size,
        job.smallest || job.size / 6,
        job.curvature,
        (job.growth || 1.4) - 1,
        job.gap ?? 0,
        job.defeature ?? 0,
        { automatic: 0, tetrahedra: 1, sweep: 2 }[job.method ?? "automatic"],
        job.divisions ?? 0,
        { quad_tri: 0, tri: 1, quad: 2 }[job.fan ?? "quad_tri"],
        job.linear ? 1 : 0,
        job.source ?? -1,
    ];
    return {
        wanted: Float64Array.from(wanted),
        spheres: Float64Array.from(spheres),
        options: Float64Array.from(options),
    };
}

export async function runMesher(job: MeshJob): Promise<Mesh> {
    const { default: load } = await import("../kernels/mesher.mjs");
    const kernel = await load({ wasmBinary: await loadWasm("mesher") });
    const { positions, indices, faceOf, faces } = job.shape;
    const { wanted, spheres, options } = mesherAsks(job);
    const room = (array: { byteLength: number }) => kernel._malloc(Math.max(array.byteLength, 8));
    const put = (array: Float64Array) => {
        const at = room(array);
        kernel.HEAPF64.set(array, at / 8);
        return at;
    };
    const [p, t, f] = [room(positions), room(indices), room(faceOf)];
    kernel.HEAPF32.set(positions, p / 4);
    kernel.HEAPU32.set(indices, t / 4);
    kernel.HEAP32.set(faceOf, f / 4);
    const [w, s, o] = [put(wanted), put(spheres), put(options)];
    let failed: number;
    try {
        failed = kernel._yy_mesh(
            ...([p, positions.length / 3, t, indices.length / 3, f] as const),
            ...([w, faces.length, s, spheres.length / 5, o] as const),
        );
    } catch (error) {
        // Out of memory is C++'s own exception, which isn't an Error; anything else is the mesher's fault.
        if (error instanceof Error && !/memory|OOM/i.test(error.message))
            throw new CannotSolve("The mesher stopped on this part: try another element size, or a STEP file of it");
        throw new CannotSolve("Meshing ran out of memory: ask for a coarser mesh");
    }
    if (failed) throw new CannotSolve(kernel.UTF8ToString(kernel._yy_message()));
    const whole = (at: number, count: number) => kernel.HEAP32.slice(at / 4, at / 4 + count);
    const starts = whole(kernel._yy_starts(), kernel._yy_element_count() + 1);
    const nodes = kernel._yy_nodes() / 8;
    return {
        nodes: kernel.HEAPF64.slice(nodes, nodes + 3 * kernel._yy_node_count()),
        elements: whole(kernel._yy_elements(), starts.at(-1)!),
        starts,
        boundary: whole(kernel._yy_boundary(), 10 * kernel._yy_boundary_count()),
        became: whole(kernel._yy_became(), faces.length),
        size: job.size,
        swept: kernel._yy_swept() === 1,
        fallback: kernel._yy_fallback() === 1,
    };
}

export interface Solved {
    frd: Uint8Array<ArrayBuffer>;
    dat: string;
}

/** Run a deck. `said` hears each line CalculiX prints. */
export async function runCcx(deck: string, said: (line: string) => void = () => undefined): Promise<Solved> {
    const { default: load } = await import("../kernels/ccx.mjs");
    const lines: string[] = [];
    const hear = (line: string) => {
        if (lines.push(line) > 400) lines.shift();
        said(line);
    };
    const kernel = await load({ wasmBinary: await loadWasm("ccx"), print: hear, printErr: hear, thisProgram: "ccx" });
    kernel.FS.writeFile("/case.inp", deck);
    let failed: string | null = null;
    try {
        const code = kernel.callMain(["-i", "case"]);
        if (code) failed = `CalculiX stopped (${code})`;
    } catch (error) {
        const status = (error as { status?: number }).status; // how a program's exit gets here
        if (status !== 0) failed = status === undefined ? String(error) : `CalculiX stopped (${status})`;
    }
    const wrong = lines.findIndex((line) => line.includes("*ERROR"));
    if (failed !== null || wrong >= 0) throw new CannotSolve(why(failed ?? "", wrong < 0 ? [] : lines.slice(wrong)));
    return { frd: kernel.FS.readFile("/case.frd"), dat: kernel.FS.readFile("/case.dat", { encoding: "utf8" }) };
}

function why(failed: string, lines: string[]): string {
    const said = lines
        .slice(0, 4)
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ");
    if (/memory|allocat|OOM/i.test(`${failed} ${said}`)) return "The solve ran out of memory: ask for a coarser mesh";
    if (/nonpositive jacobian/i.test(said)) return "An element is inside out: mesh it again, a little finer or coarser";
    return `CalculiX couldn't solve it: ${said || failed}`;
}
