// Meshing and solving, each in a worker of its own where the browser has them, so the page stays quick and either can be
// stopped. A worker's gone once it's done, with all the memory it took.

import type { MaterialProperties } from "../model";
import { CannotSolve, deckOf, liftedNext, type Problem } from "./deck";
import { runCcx, runMesher } from "./kernels";
import type { Mesh, MeshJob } from "./mesh";
import { fieldsFrom, measure, type Fields, type Values } from "./results";

export interface SolveJob {
    mesh: Mesh;
    problem: Problem;
    material: MaterialProperties;
}
export interface Solution {
    fields: Fields;
    values: Values;
    held: Uint8Array; // the nodes on a support
    elapsed: number; // s
}
export type Ask = { mesh: MeshJob } | { solve: SolveJob };
type Answer = Mesh | Solution;

export async function answer(
    ask: Ask,
    stage: (said: string) => void,
): Promise<{ answer: Answer; buffers: Transferable[] }> {
    if ("mesh" in ask) {
        stage("Meshing");
        const mesh = await runMesher(ask.mesh);
        return {
            answer: mesh,
            buffers: [mesh.nodes, mesh.elements, mesh.starts, mesh.boundary, mesh.became].map(
                (array) => array.buffer as ArrayBuffer,
            ),
        };
    }
    const started = performance.now();
    const { mesh, problem, material } = ask.solve;
    stage("Preparing");
    let lifted: ReadonlySet<number> = new Set(); // where compression-only supports have let go
    let deck = deckOf(mesh, problem);
    let fields: Fields;
    for (let turn = 1; ; turn++) {
        stage(turn > 1 ? `Solving, contact iteration ${turn}` : "Solving");
        const solved = await runCcx(deck.text);
        stage("Reading results");
        fields = fieldsFrom(problem.type, mesh, solved.frd, solved.dat, deck);
        if (!deck.touching.length || !fields.stress) break;
        const next = liftedNext(deck, lifted, { stress: fields.stress, moved: fields.modes[0]!.displacement });
        const changed = deck.touching.filter((_, i) => next.has(i) !== lifted.has(i)).length;
        // The last few, at its very edge, can go to and fro without it mattering.
        if (changed <= (turn < 6 ? 0 : 0.005 * deck.touching.length)) break;
        if (turn === MOST_TURNS)
            throw new CannotSolve(
                "The compression only support didn't settle: try a finer mesh, or a frictionless one",
            );
        lifted = next;
        deck = deckOf(mesh, problem, lifted);
    }
    if (!fields.modes.length) throw new CannotSolve("CalculiX finished without a result: try a finer mesh");
    const values = measure(problem.type, mesh, fields, deck.held, material);
    if (
        Object.values(values)
            .flat()
            .some((value) => value !== null && !Number.isFinite(value))
    )
        throw new CannotSolve("The result isn't finite: check that the supports hold the part");
    const arrays = [...fields.modes.map((mode) => mode.displacement), fields.stress, fields.reaction, deck.held];
    return {
        answer: { fields, values, held: deck.held, elapsed: (performance.now() - started) / 1000 },
        buffers: arrays.flatMap((array) => (array ? [array.buffer as ArrayBuffer] : [])),
    };
}

const MOST_TURNS = 25;

/** Something running: what comes of it, and stopping it (which it then ends with, as Stopped). */
export interface Running<T> {
    done: Promise<T>;
    stop: () => void;
}
export class Stopped extends Error {}

function run<T extends Answer>(ask: Ask, stage: (said: string) => void): Running<T> {
    if (typeof Worker === "undefined") {
        return { done: answer(ask, stage).then((made) => made.answer as T), stop: () => undefined };
    }
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    let stop = () => undefined as void;
    const done = new Promise<T>((resolve, reject) => {
        const end = (what: () => void) => {
            worker.terminate();
            what();
        };
        stop = () => end(() => reject(new Stopped("Stopped")));
        worker.onmessage = (event: MessageEvent<{ stage?: string; answer?: T; error?: string }>) => {
            const { stage: said, answer: made, error } = event.data;
            if (said) stage(said);
            else if (made) end(() => resolve(made));
            else end(() => reject(new CannotSolve(error ?? "It stopped without saying why")));
        };
        worker.onerror = (event) => end(() => reject(new Error(event.message || "The solver couldn't be started")));
        worker.postMessage(ask); // copied, not handed over: the page still draws the mesh
    });
    return { done, stop };
}

export const startMesh = (job: MeshJob, stage: (said: string) => void): Running<Mesh> => run({ mesh: job }, stage);
export const startSolve = (job: SolveJob, stage: (said: string) => void): Running<Solution> =>
    run({ solve: job }, stage);
