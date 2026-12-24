import type { ReactNode } from "react";
import type { Account } from "../api";
import { MenuButton } from "../components";
import { formatTime } from "../format";
import { Link } from "../router";
import type { Diagram } from "./api";
import type { Commands } from "./commands";
import type { EditLock } from "./editing";
import { FindBox } from "./FindBox";
import type { SaveStatus } from "./saving";
import { useEditor, type EditorStore } from "./store";

// The editor's bar: where the diagram is and whether it's saved, then Edit (or Done editing, and undo and redo, and the
// tools, while it's yours), the zoom, and the panels (test data, history), Simulation mode (for admins, while it's tried
// out), exports, and Help.

const ICONS: Record<string, ReactNode> = {
    undo: <path d="M6 4 2.5 7.5 6 11M3 7.5h7a3.5 3.5 0 0 1 0 7H8" />,
    redo: <path d="m10 4 3.5 3.5L10 11m3-3.5H6a3.5 3.5 0 0 0 0 7h2" />,
    select: <path d="M3.5 2.5v10l3-2.8 2 4.3 1.8-.8-2-4.2H12z" />,
    line: (
        <>
            <path d="M3 13V6.5h10" />
            <circle cx={3} cy={13} r={1.6} />
            <circle cx={13} cy={6.5} r={1.6} />
        </>
    ),
    minus: <path d="M4 8h8" />,
    plus: <path d="M4 8h8M8 4v8" />,
};

function Icon({ name }: { name: keyof typeof ICONS }) {
    return (
        <svg
            viewBox="0 0 16 16"
            width={16}
            height={16}
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            {ICONS[name]}
        </svg>
    );
}

export type ExportKind = "pdf" | "svg" | "png" | "print" | "csv" | "fittings" | "tubing";

/** The exports that are a picture of the page shown: each asks first whether it has a legend beside it. */
export type PictureKind = "svg" | "png" | "print";

const STATUS: Record<SaveStatus, string> = {
    saved: "Saved",
    saving: "Saving…",
    unsaved: "Not saved yet",
    offline: "Not saved",
    changed: "Someone else saved it",
    locked: "Someone else is editing it",
    deleted: "Deleted: not saved",
};

/** The panels the editor opens beside or under the drawing. */
export type Panel = "test" | "history";

export function Toolbar({
    diagram,
    store,
    commands,
    status,
    problem,
    edit,
    me,
    panel,
    onPanel,
    onRename,
    onTakeOver,
    onExport,
    simulating,
    onSimulate,
    units,
    onClose,
}: {
    diagram: Diagram;
    store: EditorStore;
    commands: Commands;
    status: SaveStatus;
    problem: string | null;
    edit: EditLock;
    me: Account | null;
    panel: Panel | null;
    onPanel: (panel: Panel | null) => void;
    onRename: () => void;
    onTakeOver: () => void;
    onExport: (as: ExportKind) => void;
    simulating: boolean;
    onSimulate: ((on: boolean) => void) | null; // null: not yours to turn on
    units: ReactNode; // the unit menu
    onClose?: () => void; // beside FullFlow: closes it
}) {
    const { canUndo, canRedo, tool, view } = useEditor(store, (state) => state);
    const folders = diagram.folder ? diagram.folder.split("/") : [];
    // Someone editing it, not here: someone else, or you in another window.
    const elsewhere = !edit.mine && !diagram.deleted_at ? (diagram.editing ?? null) : null;
    const theirs = elsewhere !== null && elsewhere.by.id !== me?.id;
    const demo = me?.demo === true; // the demo: diagrams to look at, not to edit
    return (
        <div className="piper-toolbar">
            <nav className="piper-where" aria-label="Where">
                <Link to="/piper">Diagrams</Link>
                {folders.map((folder, index) => (
                    <span key={index} className="muted">
                        {" / "}
                        {folder}
                    </span>
                ))}
                <span className="muted"> / </span>
                {demo ? (
                    <span className="piper-name">{diagram.name}</span>
                ) : (
                    <button
                        type="button"
                        className="piper-name"
                        title="Rename, move, or describe it"
                        onClick={onRename}
                    >
                        {diagram.name}
                    </button>
                )}
                {diagram.released && (
                    <span
                        className={`badge piper-release-badge${
                            diagram.released_revision === diagram.revision ? " piper-badge-released" : ""
                        }`}
                        title={`Rev ${diagram.released} is revision ${diagram.released_revision}: History has its releases`}
                    >
                        {diagram.released_revision === diagram.revision
                            ? `Rev ${diagram.released}, released`
                            : `Draft after Rev ${diagram.released}`}
                    </span>
                )}
                {(edit.mine || status !== "saved") && (
                    <span
                        className={`piper-status piper-status-${status}`}
                        role="status"
                        title={status === "offline" ? (problem ?? undefined) : STATUS[status]}
                    >
                        {STATUS[status]}
                        {status === "offline" && `: ${problem ?? "trying again…"}`}
                    </span>
                )}
                {onClose && (
                    <button
                        type="button"
                        className="button-small piper-beside-close"
                        aria-label="Close Piper"
                        onClick={onClose}
                    >
                        Close
                    </button>
                )}
            </nav>
            <div className="piper-tools" role="toolbar" aria-label="Tools">
                {edit.mine ? (
                    <>
                        <button
                            type="button"
                            title="Save what's left, and let anyone edit it"
                            disabled={edit.busy}
                            onClick={() => void edit.stop()}
                        >
                            Done editing
                        </button>
                        <span className="piper-separator" />
                        <button
                            type="button"
                            aria-label="Undo"
                            title="Undo (Ctrl+Z)"
                            disabled={!canUndo}
                            onClick={() => commands.undo()}
                        >
                            <Icon name="undo" />
                        </button>
                        <button
                            type="button"
                            aria-label="Redo"
                            title="Redo (Ctrl+Shift+Z)"
                            disabled={!canRedo}
                            onClick={() => commands.redo()}
                        >
                            <Icon name="redo" />
                        </button>
                        <span className="piper-separator" />
                        <button
                            type="button"
                            aria-label="Select"
                            title="Select and move (V)"
                            aria-pressed={tool.mode === "select"}
                            onClick={() => store.setTool({ mode: "select" })}
                        >
                            <Icon name="select" />
                        </button>
                        <button
                            type="button"
                            aria-label="Draw lines"
                            title="Draw lines (L): from a port, a line, or anywhere"
                            aria-pressed={tool.mode === "line"}
                            onClick={() => store.setTool(tool.mode === "line" ? { mode: "select" } : { mode: "line" })}
                        >
                            <Icon name="line" />
                        </button>
                    </>
                ) : (
                    !diagram.deleted_at &&
                    !demo && (
                        <>
                            {elsewhere && (
                                <span
                                    className="piper-editing"
                                    role="status"
                                    title={`Since ${formatTime(elsewhere.since)}`}
                                >
                                    {theirs ? `${elsewhere.by.name} is editing` : "You're editing it in another window"}
                                </span>
                            )}
                            <button
                                type="button"
                                className="button-primary"
                                title={
                                    theirs
                                        ? "It can be edited once they're done"
                                        : "Make it yours to change: no one else can until you're done"
                                }
                                disabled={edit.busy || theirs}
                                onClick={() => void edit.start()}
                            >
                                Edit
                            </button>
                            {theirs && me?.is_admin && (
                                <button type="button" disabled={edit.busy} onClick={onTakeOver}>
                                    Take over
                                </button>
                            )}
                        </>
                    )
                )}
                <span className="piper-separator" />
                <button type="button" aria-label="Zoom out" title="Zoom out (-)" onClick={() => commands.zoomBy(0.8)}>
                    <Icon name="minus" />
                </button>
                <button
                    type="button"
                    className="piper-zoom"
                    title="Fit the drawing in view (0)"
                    onClick={() => commands.fit()}
                >
                    {Math.round(view.zoom * 100)}%
                </button>
                <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => commands.zoomBy(1.25)}>
                    <Icon name="plus" />
                </button>
                <span className="piper-separator" />
                {units}
                <FindBox store={store} commands={commands} />
                {/* A page of its own, in a tab of its own: the drawing stays open here, as it was (and yours, if it was). */}
                <a
                    href={`/piper/diagrams/${diagram.id}/parts`}
                    target="_blank"
                    rel="noopener"
                    className="button"
                    title="Every part in a table to sort and narrow, with its specs (in a new tab)"
                >
                    Parts
                </a>
                {!simulating && (
                    <button
                        type="button"
                        aria-pressed={panel === "test"}
                        onClick={() => onPanel(panel === "test" ? null : "test")}
                    >
                        Test data
                    </button>
                )}
                <button
                    type="button"
                    aria-pressed={panel === "history"}
                    onClick={() => onPanel(panel === "history" ? null : "history")}
                >
                    History
                </button>
                {onSimulate && (
                    <button
                        type="button"
                        aria-pressed={simulating}
                        title="Simulate the P&ID with FullFlow against a test, and tune it to match: its settings show on each part"
                        onClick={() => onSimulate(!simulating)}
                    >
                        Simulation
                    </button>
                )}
                <MenuButton
                    label="Export"
                    items={[
                        { label: "PDF…", onSelect: () => onExport("pdf") },
                        { label: "SVG image…", onSelect: () => onExport("svg") },
                        { label: "PNG image…", onSelect: () => onExport("png") },
                        { label: "Print…", onSelect: () => onExport("print") },
                        { label: "Parts list (CSV)", onSelect: () => onExport("csv") },
                        { label: "Fittings list (CSV)", onSelect: () => onExport("fittings") },
                        { label: "Tubing list (CSV)", onSelect: () => onExport("tubing") },
                    ]}
                />
                <Link to="/piper/help" className="button piper-help-link">
                    Help
                </Link>
            </div>
        </div>
    );
}
