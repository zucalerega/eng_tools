import { lazy, Suspense } from "react";
import { Notice } from "../components";
import type { FullflowButtonProps } from "../fullflowLink";
import { Link } from "../router";
import { useSession } from "../session";
import "./fullflow.css";

// FullFlow: the team's fluid networks, drawn as networks of FullFlow's components and simulated with FullFlow (the
// Python package it's named for). For admins while it's built: the top bar and the site's own page show it only to them,
// and the server refuses anyone else. Its pages live under /fullflow, and load when one's first opened.

const NetworksPage = lazy(() => import("./Networks").then((module) => ({ default: module.NetworksPage })));
const DeletedPage = lazy(() => import("./Networks").then((module) => ({ default: module.DeletedPage })));
const EditorPage = lazy(() => import("./Editor").then((module) => ({ default: module.EditorPage })));
const HelpPage = lazy(() => import("./Help").then((module) => ({ default: module.HelpPage })));
const LibraryPage = lazy(() => import("./UserDefined").then((module) => ({ default: module.LibraryPage })));

const PiperButton = lazy(() => import("./PiperButton").then((module) => ({ default: module.PiperButton })));

export const FULLFLOW = "FullFlow";

/** FullFlow's button in Piper's bar (fullflowLink.ts), loaded with the first diagram opened. */
export const fullflowInPiper = (props: FullflowButtonProps) => (
    <Suspense
        fallback={
            <button type="button" className="menu-button" disabled>
                {FULLFLOW}
            </button>
        }
    >
        <PiperButton {...props} />
    </Suspense>
);

export const inFullflow = (pathname: string): boolean => pathname === "/fullflow" || pathname.startsWith("/fullflow/");

/** FullFlow's mark: a network of four nodes, two volumes and two components, one node in the vault's gold. */
export function FullflowMark({ size = 30 }: { size?: number }) {
    return (
        <svg className="vault-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
            <g fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M24 18h14M17 25v13M24 46h14M45 25v13" />
                <rect x="38" y="11" width="14" height="14" rx="2" />
                <rect x="10" y="39" width="14" height="14" rx="2" />
                <circle cx="45" cy="46" r="7" />
            </g>
            <circle className="fullflow-node" cx="17" cy="18" r="7.5" />
        </svg>
    );
}

/** FullFlow's mark as the browser tab's icon: on the top bar's navy, like the others'. */
export const FULLFLOW_ICON =
    "data:image/svg+xml," +
    encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#0b1b33'/>" +
            "<g fill='none' stroke='#fff' stroke-width='4.5' stroke-linecap='round' stroke-linejoin='round'>" +
            "<path d='M24 18h14M17 25v13M24 46h14M45 25v13'/><rect x='38' y='11' width='14' height='14' rx='2'/>" +
            "<rect x='10' y='39' width='14' height='14' rx='2'/><circle cx='45' cy='46' r='7'/></g>" +
            "<circle cx='17' cy='18' r='7.5' fill='#e0a500' stroke='#0b1b33' stroke-width='2.5' paint-order='stroke'/></svg>",
    );

/** Which of FullFlow's sections a path is in, for the top bar. */
export const fullflowSection = (pathname: string): string =>
    pathname.startsWith("/fullflow/help") ? "help" : pathname.startsWith("/fullflow/library") ? "library" : "networks";

export function FullflowPage({ pathname }: { pathname: string }) {
    const { me } = useSession();
    if (!me) {
        return <p className="muted">Loading…</p>;
    }
    const page = fullflowPage(pathname.replace(/\/$/, "") || "/fullflow");
    if (!page) {
        return (
            <Notice tone="error">
                There&apos;s no page here. <Link to="/fullflow">Go to FullFlow</Link>
            </Notice>
        );
    }
    return <Suspense fallback={<p className="muted">Loading…</p>}>{page}</Suspense>;
}

/** Whether a path is a network's editor, which takes the whole window under the top bar. */
export const fullflowWholeWindow = (pathname: string): boolean => /^\/fullflow\/networks\/\d+\/?$/.test(pathname);

/** A FullFlow page by its path, or null if there's none. */
function fullflowPage(path: string) {
    switch (path) {
        case "/fullflow":
            return <NetworksPage folder={null} />;
        case "/fullflow/deleted":
            return <DeletedPage />;
        case "/fullflow/help":
            return <HelpPage />;
        case "/fullflow/library":
            return <LibraryPage />;
    }
    const folder = /^\/fullflow\/folders\/(\d+)$/.exec(path);
    if (folder) {
        return <NetworksPage key={folder[1]} folder={Number(folder[1])} />;
    }
    const network = /^\/fullflow\/networks\/(\d+)$/.exec(path);
    if (network) {
        return <EditorPage key={network[1]} id={Number(network[1])} />;
    }
    return null;
}
