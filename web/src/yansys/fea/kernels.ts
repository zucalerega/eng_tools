// Running the kernels: the mesher and CalculiX, compiled to WebAssembly (web/kernels), here or in a worker (worker.ts).
// Each run is its own copy, let go when it's done, which gives its memory back.

import ccxUrl from "../kernels/ccx.wasm?url";
import mesherUrl from "../kernels/mesher.wasm?url";
import { CannotSolve } from "./deck";
import type { Mesh, MeshJob } from "./mesh";

export const SOLVER = "CalculiX 2.21";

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

export async function runMesher(job: MeshJob): Promise<Mesh> {
    const { default: load } = await import("../kernels/mesher.mjs");
    const kernel = await load({ wasmBinary: await loadWasm("mesher") });
    const { positions, indices, faceOf } = job.shape;
    const [p, t, f, s] = [positions, indices, faceOf, job.faceSizes].map((array) =>
        kernel._malloc(array.byteLength),
    ) as [number, number, number, number];
    kernel.HEAPF32.set(positions, p / 4);
    kernel.HEAPU32.set(indices, t / 4);
    kernel.HEAP32.set(faceOf, f / 4);
    kernel.HEAPF64.set(job.faceSizes, s / 8);
    let failed: number;
    try {
        failed = kernel._yy_mesh(
            ...([p, positions.length / 3, t, indices.length / 3, f, s, job.faceSizes.length] as const),
            job.size,
            job.size / 6,
            job.curvature,
        );
    } catch {
        throw new CannotSolve("Meshing ran out of memory: ask for a coarser mesh");
    }
    if (failed) throw new CannotSolve(kernel.UTF8ToString(kernel._yy_message()));
    const doubles = (at: number, count: number) => kernel.HEAPF64.slice(at / 8, at / 8 + count);
    const whole = (at: number, count: number) => kernel.HEAP32.slice(at / 4, at / 4 + count);
    return {
        nodes: doubles(kernel._yy_nodes(), 3 * kernel._yy_node_count()),
        elements: whole(kernel._yy_elements(), 10 * kernel._yy_element_count()),
        boundary: whole(kernel._yy_boundary(), 9 * kernel._yy_boundary_count()),
        size: job.size,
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
