// Makes the files a new network's examples come from (server/src/yjsp_server/fullflow/examples/), from networks.ts: each
// run, swept, and measured on a server of yours, with the web app's own code. Only for when an example, or what FullFlow
// works out, changes. From web/, with a development server (scripts/dev.sh) on made-up data, as it adds networks and tests:
//
//   YJSP_URL=http://127.0.0.1:8000 YJSP_EMAIL=an-analyst@example.com node scripts/examples/make.mjs [an example's key ...]

import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const base = process.env.YJSP_URL ?? "http://127.0.0.1:8000";
const signedIn = await fetch(`${base}/auth/dev-token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env.YJSP_EMAIL }),
});
if (!signedIn.ok) {
    throw new Error(`Sign-in: ${signedIn.status} ${await signedIn.text()}`);
}
const { token } = await signedIn.json();

// What the web app's requests look for in a browser: the page, its address, and a session.
const toServer = globalThis.fetch;
globalThis.document = { querySelector: () => null };
globalThis.window = { location: new URL(base), localStorage: { getItem: () => null } };
globalThis.fetch = (path, options = {}) =>
    toServer(new URL(path, base), {
        ...options,
        headers: { ...options.headers, Authorization: `Bearer ${token}` },
    });

const vite = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    logLevel: "error",
});
try {
    const { make } = await vite.ssrLoadModule("/scripts/examples/make.ts");
    await make(process.argv.slice(2));
} finally {
    await vite.close();
}
