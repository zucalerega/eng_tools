import { lazy, Suspense } from "react";
import { Notice } from "../components";
import { Link } from "../router";
import { DatasetsPage } from "./Datasets";
import { HelpPage } from "./Help";
import { AboutPage, DatasetPage, DeletedPage, ViewPage } from "./pages";
import { ViewsPage } from "./Views";
export { YorgBeside } from "./Beside";
import "./yorg.css";

// Yorg: test data, plotted. Its pages live under /yorg; the app switcher in the top bar goes between it and Vault.
// The Python window and its editor (CodeMirror) load only when Scripts is opened.

export const YORG = "Yorg";

const ScriptsPage = lazy(() => import("./scripts/ScriptsPage").then((module) => ({ default: module.ScriptsPage })));

export const inYorg = (pathname: string): boolean => pathname === "/yorg" || pathname.startsWith("/yorg/");

/** Yorg's mark: a signal rising across a pair of axes, to its gold peak (the vault's gold). */
export function YorgMark({ size = 30 }: { size?: number }) {
    return (
        <svg className="vault-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
            <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 7v48h48" strokeWidth="5" />
                <path d="M17 45l8-13 8 7 9-20 7 10 6-5" strokeWidth="4" />
            </g>
            <circle className="yorg-peak" cx="42" cy="19" r="5.5" />
        </svg>
    );
}

/** Yorg's mark as the browser tab's icon: on the top bar's navy, like the vault's (index.html). */
export const YORG_ICON =
    "data:image/svg+xml," +
    encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#0b1b33'/>" +
            "<g fill='none' stroke='#fff' stroke-linecap='round' stroke-linejoin='round'>" +
            "<path d='M9 7v48h48' stroke-width='5'/><path d='M17 45l8-13 8 7 9-20 7 10 6-5' stroke-width='4'/></g>" +
            "<circle cx='42' cy='19' r='5.5' fill='#e0a500'/></svg>",
    );

/**
 * Where a link to Yorg's preview (/yorg/dev/..., which was for admins to try what was new) goes now that it's gone: to
 * the page it previewed, and its system models to Piper, whose Simulation mode they're in. Null: it isn't one.
 */
export function fromPreview(pathname: string): string | null {
    if (pathname !== "/yorg/dev" && !pathname.startsWith("/yorg/dev/")) {
        return null;
    }
    const path = `/yorg${pathname.slice("/yorg/dev".length)}`;
    return path === "/yorg/models" ? "/piper" : path;
}

/** Which of Yorg's sections a path is in, for the top bar. */
export function yorgSection(pathname: string): string {
    for (const section of ["views", "help", "scripts"]) {
        if (pathname.startsWith(`/yorg/${section}`)) {
            return section;
        }
    }
    return "data";
}

/** Whether a page is a workspace of plots, which takes the whole window. */
export function isWorkspace(pathname: string): boolean {
    return /^\/yorg\/(datasets\/\d+|views\/\d+)\/?$/.test(pathname);
}

export function YorgPage({ pathname }: { pathname: string }) {
    const page = yorgPage(pathname.replace(/\/$/, "") || "/yorg");
    if (page) {
        return page;
    }
    return (
        <Notice tone="error">
            There&apos;s no page here. <Link to="/yorg">Go to the test data</Link>
        </Notice>
    );
}

/** A Yorg page by its path, or null if there's none. */
function yorgPage(path: string) {
    let match = /^\/yorg\/datasets\/(\d+)$/.exec(path);
    if (match) {
        return <DatasetPage key={match[1]} id={Number(match[1])} />;
    }
    match = /^\/yorg\/datasets\/(\d+)\/about$/.exec(path);
    if (match) {
        return <AboutPage key={match[1]} id={Number(match[1])} />;
    }
    match = /^\/yorg\/folders\/(\d+)$/.exec(path);
    if (match) {
        return <DatasetsPage key={match[1]} folder={Number(match[1])} />;
    }
    match = /^\/yorg\/views\/(\d+)$/.exec(path);
    if (match) {
        return <ViewPage key={match[1]} id={Number(match[1])} />;
    }
    match = /^\/yorg\/views\/folders\/(\d+)$/.exec(path);
    if (match) {
        return <ViewsPage key={match[1]} folder={Number(match[1])} />;
    }
    switch (path) {
        case "/yorg":
            return <DatasetsPage key="top" folder={null} />;
        case "/yorg/views":
            return <ViewsPage key="top" folder={null} />;
        case "/yorg/deleted":
            return <DeletedPage />;
        case "/yorg/help":
            return <HelpPage />;
        case "/yorg/scripts":
            return (
                <Suspense fallback={<p className="muted">Loading…</p>}>
                    <ScriptsPage />
                </Suspense>
            );
    }
    return null;
}
