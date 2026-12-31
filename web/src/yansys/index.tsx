import { lazy, Suspense } from "react";
import { Notice } from "../components";
import { Link } from "../router";
import { useSession } from "../session";
import { mayUseYansys } from "./access";
import "./yansys.css";

// Yansys: finite element analysis of Vault's parts, in the browser: a part, a material, supports and loads, load cases,
// what they come to, and the requirements and hand calculations beside them. For admins while it's built (access.ts):
// the server refuses anyone else. Its pages live under /yansys, and load when one's first opened.

const AnalysesPage = lazy(() => import("./Analyses").then((module) => ({ default: module.AnalysesPage })));
const EditorPage = lazy(() => import("./Editor").then((module) => ({ default: module.EditorPage })));
const MaterialsPage = lazy(() => import("./Materials").then((module) => ({ default: module.MaterialsPage })));
const HelpPage = lazy(() => import("./Help").then((module) => ({ default: module.HelpPage })));

export const YANSYS = "Yansys";
export { mayUseYansys };

export const inYansys = (pathname: string): boolean => pathname === "/yansys" || pathname.startsWith("/yansys/");

/** Yansys's mark: a bracket, meshed, held along one side, and one element in the vault's gold. */
export function YansysMark({ size = 30 }: { size?: number }) {
    return (
        <svg className="vault-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
            <path className="yy-mark-lit" d="M33 13L52 32L33 32Z" />
            <g fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 13H33L52 32V51H14Z M14 13L33 32L52 51 M33 13V32H52 M33 32L14 51 M33 32V51 M14 32H33" />
            </g>
        </svg>
    );
}

/** Its mark as the browser tab's icon: on the top bar's navy, like the others'. */
export const YANSYS_ICON =
    "data:image/svg+xml," +
    encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#0b1b33'/>" +
            "<path d='M33 13L52 32L33 32Z' fill='#e0a500'/>" +
            "<g fill='none' stroke='#fff' stroke-width='4.5' stroke-linecap='round' stroke-linejoin='round'>" +
            "<path d='M14 13H33L52 32V51H14Z M14 13L33 32L52 51 M33 13V32H52 M33 32L14 51 M33 32V51 M14 32H33'/></g></svg>",
    );

/** Which of Yansys's sections a path is in, for the top bar. */
export const yansysSection = (pathname: string): string =>
    pathname.startsWith("/yansys/help") ? "help" : pathname.startsWith("/yansys/materials") ? "materials" : "analyses";

/** Whether a path is an analysis's editor, which takes the whole window under the top bar. */
export const yansysWholeWindow = (pathname: string): boolean => /^\/yansys\/analyses\/\d+\/?$/.test(pathname);

export function YansysPage({ pathname }: { pathname: string }) {
    const { me } = useSession();
    if (!me) {
        return <p className="muted">Loading…</p>;
    }
    if (!mayUseYansys(me)) {
        return <Notice>Yansys is only for admins while it&apos;s being built.</Notice>;
    }
    const page = yansysPage(pathname.replace(/\/$/, ""));
    if (!page) {
        return (
            <Notice tone="error">
                There&apos;s no page here. <Link to="/yansys">Go to Yansys</Link>
            </Notice>
        );
    }
    return <Suspense fallback={<p className="muted yy-loading">Loading…</p>}>{page}</Suspense>;
}

function yansysPage(path: string) {
    switch (path) {
        case "/yansys":
            return <AnalysesPage deleted={false} />;
        case "/yansys/deleted":
            return <AnalysesPage deleted />;
        case "/yansys/materials":
            return <MaterialsPage />;
        case "/yansys/help":
            return <HelpPage />;
    }
    const analysis = /^\/yansys\/analyses\/(\d+)$/.exec(path);
    return analysis ? <EditorPage key={analysis[1]} id={Number(analysis[1])} /> : null;
}
