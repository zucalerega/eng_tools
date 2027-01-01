import { answer, type Ask } from "./run";

// Meshes a part, or solves a load case, off the page's thread (run.ts).

self.onmessage = async (event: MessageEvent<Ask>) => {
    try {
        const { answer: made, buffers } = await answer(event.data, (stage) => self.postMessage({ stage }));
        self.postMessage({ answer: made }, { transfer: buffers });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
};
