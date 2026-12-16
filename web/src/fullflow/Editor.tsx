import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../api";
import { Notice } from "../components";
import { union, type Point } from "../diagram/geometry";
import { framing, zoomedAround, zoomToBox, type Size, type View } from "../diagram/view";
import { Link } from "../router";
import { useSession } from "../session";
import { systemCatalog, type PartKind } from "../systemModels";
import { fullflow, type NetworkInfo } from "./api";
import { boxOf, Canvas, CanvasContextMenu, type CanvasMenu } from "./Canvas";
import { Inspector } from "./Inspector";
import { Library } from "./Library";
import {
    addPart,
    connect,
    copyParts,
    duplicateParts,
    moveParts,
    partsOf,
    pasteParts,
    problemsOf,
    readNetwork,
    removeParts,
    rename,
    resetSettings,
    reverse,
    setSetting,
    type Copied,
    type End,
    type Network,
    type NetworkUnits,
} from "./network";
import { folderUrl } from "./Networks";

// A network's editor: the canvas, the parts library and the inspector beside it, and the header with the network's
// name, whether it's saved, undo and redo, and the zoom. While it's open it holds the network for you (only you change
// it, as the server sees to; it says you're still at it every minute), and saves each change a moment after it's made,
// as the next version: if someone else saved it since you opened it, or took it over, nothing of yours is saved over
// theirs, and the editor says so. Someone else editing it: it's shown, and an admin can take it over.

const SAVE_AFTER = 800; // ms after the last change
const STILL_EDITING = 60_000; // how often the editor says you're still at it (the server lets it go after 10 minutes)
const MOST_UNDO = 200;
const DUPLICATE_BY: Point = { x: 40, y: 40 };

let clipboard: Copied | null = null; // parts copied, to paste in any network open in this tab

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const typing = (target: EventTarget | null) =>
    target instanceof Element &&
    !!target.closest("input, textarea, select, [contenteditable='true'], .dialog-backdrop");

type Status =
    | { kind: "saved" }
    | { kind: "waiting" } // a change not saved yet
    | { kind: "saving" }
    | { kind: "failed"; message: string } // tried again at the next change
    | { kind: "stopped"; message: string }; // someone else saved it, or is editing it: nothing more is saved

type Hold = { kind: "yours" } | { kind: "theirs"; by: string } | { kind: "deleted" } | { kind: "loading" };

export function EditorPage({ id }: { id: number }) {
    const { me } = useSession();
    const [info, setInfo] = useState<NetworkInfo | null>(null);
    const [network, setNetwork] = useState<Network | null>(null);
    const [kinds, setKinds] = useState<PartKind[] | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [hold, setHold] = useState<Hold>({ kind: "loading" });
    const [status, setStatus] = useState<Status>({ kind: "saved" });
    const [selection, setSelection] = useState<Set<string>>(new Set());
    const [view, setView] = useState<View>({ x: -400, y: -250, zoom: 1 });
    const [menu, setMenu] = useState<CanvasMenu | null>(null);
    const [undo, setUndo] = useState<Network[]>([]);
    const [redo, setRedo] = useState<Network[]>([]);
    const size = useRef<Size>({ width: 800, height: 500 });
    const framed = useRef(false);
    // What saving needs between renders: the version the server has, the network to save, and whether a save is out.
    const version = useRef(0);
    const unsaved = useRef<Network | null>(null);
    const inFlight = useRef(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stopped = useRef(false);

    const readOnly = hold.kind !== "yours" || status.kind === "stopped";
    const byType = useMemo(() => new Map((kinds ?? []).map((kind) => [kind.type, kind] as const)), [kinds]);
    const problems = useMemo(
        () => (network ? problemsOf(network, byType) : new Map<string, string>()),
        [network, byType],
    );

    // Open it: the network, the catalog, and (unless someone else has it) the hold on it.
    useEffect(() => {
        let current = true;
        Promise.all([fullflow.network(id), systemCatalog()]).then(
            async ([detail, catalog]) => {
                if (!current) {
                    return;
                }
                setKinds(catalog.parts);
                setInfo(detail);
                setNetwork(readNetwork(detail.network));
                version.current = detail.version;
                if (detail.deleted_at) {
                    setHold({ kind: "deleted" });
                } else if (detail.editing && detail.editing.by.id !== me?.id) {
                    setHold({ kind: "theirs", by: detail.editing.by.name });
                } else {
                    await take(false);
                }
            },
            (error: unknown) => current && setProblem(message(error)),
        );
        return () => {
            current = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- opened once for its id
    }, [id]);

    async function take(force: boolean) {
        try {
            const held = await fullflow.edit(id, force);
            setInfo(held);
            version.current = held.version;
            setHold({ kind: "yours" });
        } catch (error) {
            if (error instanceof ApiError && error.code === "locked") {
                const by = (error.details.editing as { by?: { name?: string } } | undefined)?.by?.name ?? "Someone";
                setHold({ kind: "theirs", by });
            } else {
                setProblem(message(error));
            }
        }
    }

    // While it's yours: say so every minute, and let it go when the editor closes (or the tab does).
    useEffect(() => {
        if (hold.kind !== "yours") {
            return;
        }
        const still = setInterval(() => {
            fullflow.edit(id).catch((error: unknown) => {
                if (error instanceof ApiError && error.code === "locked") {
                    stop("Someone else took over editing this network: your changes since are not saved");
                }
            });
        }, STILL_EDITING);
        const leaving = () => {
            flush();
            fullflow.doneEditingAsLeaving(id);
        };
        window.addEventListener("pagehide", leaving);
        return () => {
            clearInterval(still);
            window.removeEventListener("pagehide", leaving);
            flush();
            void fullflow.doneEditing(id).catch(() => undefined);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once it's yours
    }, [hold.kind, id]);

    // A tab closing with a change not saved yet is asked about first.
    useEffect(() => {
        const ask = (event: BeforeUnloadEvent) => {
            if (unsaved.current || inFlight.current) {
                event.preventDefault();
            }
        };
        window.addEventListener("beforeunload", ask);
        return () => window.removeEventListener("beforeunload", ask);
    }, []);

    function stop(said: string) {
        stopped.current = true;
        unsaved.current = null;
        setStatus({ kind: "stopped", message: said });
    }

    async function save() {
        timer.current = null;
        if (inFlight.current || stopped.current || !unsaved.current) {
            return;
        }
        const sending = unsaved.current;
        unsaved.current = null;
        inFlight.current = true;
        setStatus({ kind: "saving" });
        try {
            const saved = await fullflow.save(id, sending, version.current);
            version.current = saved.version;
            setInfo(saved);
            setStatus(unsaved.current ? { kind: "waiting" } : { kind: "saved" });
        } catch (error) {
            if (error instanceof ApiError && (error.code === "changed" || error.code === "locked")) {
                stop(`${error.message}. Reload to see the network as it's saved.`);
            } else if (error instanceof ApiError && error.code === "invalid_network") {
                stop(`${error.message}: this change isn't saved. Undo it, or reload.`);
            } else {
                unsaved.current = unsaved.current ?? sending; // tried again with the next change
                setStatus({ kind: "failed", message: message(error) });
            }
        } finally {
            inFlight.current = false;
        }
        if (unsaved.current && !stopped.current) {
            schedule();
        }
    }

    function schedule() {
        if (timer.current) {
            clearTimeout(timer.current);
        }
        timer.current = setTimeout(() => void save(), SAVE_AFTER);
    }

    /** A change not yet saved, saved now (as the editor closes): not waited for. */
    function flush() {
        if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
        }
        if (unsaved.current && !inFlight.current && !stopped.current) {
            void save();
        }
    }

    /** A change to the network: kept to undo, shown, and saved a moment later. */
    const commit = useCallback(
        (next: Network, chosen?: Iterable<string>) => {
            if (!network || readOnly || next === network) {
                return;
            }
            setUndo((list) => [...list.slice(-(MOST_UNDO - 1)), network]);
            setRedo([]);
            setNetwork(next);
            if (chosen) {
                setSelection(new Set(chosen));
            }
            unsaved.current = next;
            setStatus({ kind: "waiting" });
            schedule();
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps -- schedule reads refs
        [network, readOnly],
    );

    function step(back: boolean) {
        if (!network || readOnly) {
            return;
        }
        const from = back ? undo : redo;
        const to = from.at(-1);
        if (!to) {
            return;
        }
        (back ? setUndo : setRedo)(from.slice(0, -1));
        (back ? setRedo : setUndo)((list) => [...list, network]);
        setNetwork(to);
        const ids = new Set(partsOf(to).map((one) => one.id));
        setSelection((chosen) => new Set([...chosen].filter((one) => ids.has(one))));
        unsaved.current = to;
        setStatus({ kind: "waiting" });
        schedule();
    }

    const closeMenu = useCallback(() => setMenu(null), []);
    const onSize = useCallback((measured: Size) => {
        size.current = measured;
    }, []);

    // Framed once it's first shown: all of it, at no more than its own size.
    useEffect(() => {
        if (!network || framed.current) {
            return;
        }
        framed.current = true;
        fit(network);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once
    }, [network]);

    function fit(of: Network | null = network) {
        const box = of ? union(partsOf(of).map((one) => boxOf(one))) : null;
        if (box) {
            setView(framing({ x0: box.x0 - 40, y0: box.y0 - 40, x1: box.x1 + 40, y1: box.y1 + 40 }, size.current, 1));
        } else {
            setView({ x: -size.current.width / 2, y: -size.current.height / 2, zoom: 1 });
        }
    }

    const middle = (): Point => ({
        x: Math.round((view.x + size.current.width / 2 / view.zoom) / 10) * 10,
        y: Math.round((view.y + size.current.height / 2 / view.zoom) / 10) * 10,
    });

    function run(
        command: "cut" | "copy" | "paste" | "duplicate" | "delete" | "zoomTo" | "fit" | "selectAll",
        at?: Point,
    ) {
        if (!network) {
            return;
        }
        switch (command) {
            case "copy":
            case "cut":
                if (selection.size > 0) {
                    clipboard = copyParts(network, selection);
                    if (command === "cut") {
                        commit(removeParts(network, selection), []);
                    }
                }
                return;
            case "paste":
                if (clipboard) {
                    const pasted = pasteParts(network, clipboard, at ?? middle());
                    commit(pasted.network, pasted.ids);
                }
                return;
            case "duplicate":
                if (selection.size > 0) {
                    const copied = duplicateParts(network, selection, DUPLICATE_BY);
                    commit(copied.network, copied.ids);
                }
                return;
            case "delete":
                if (selection.size > 0) {
                    commit(removeParts(network, selection), []);
                }
                return;
            case "selectAll":
                setSelection(new Set(partsOf(network).map((one) => one.id)));
                return;
            case "fit":
                fit();
                return;
            case "zoomTo": {
                const box = union(
                    partsOf(network)
                        .filter((one) => selection.has(one.id))
                        .map((one) => boxOf(one)),
                );
                if (box) {
                    setView(zoomToBox(box, size.current));
                }
                return;
            }
        }
    }

    // The keys: Delete, undo and redo, select all, copy, cut, paste, duplicate, Escape, and the zoom's.
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            if (typing(event.target) || event.defaultPrevented) {
                return;
            }
            const mod = event.ctrlKey || event.metaKey;
            const letter = event.key.toLowerCase();
            const handled = () => event.preventDefault();
            if (event.key === "Delete" || event.key === "Backspace") {
                handled();
                run("delete");
            } else if (mod && letter === "z") {
                handled();
                step(!event.shiftKey);
            } else if (mod && letter === "y") {
                handled();
                step(false);
            } else if (mod && letter === "a") {
                handled();
                run("selectAll");
            } else if (mod && letter === "c") {
                run("copy");
            } else if (mod && letter === "x") {
                handled();
                run("cut");
            } else if (mod && letter === "v") {
                handled();
                run("paste");
            } else if (mod && letter === "d") {
                handled();
                run("duplicate");
            } else if (event.key === "Escape") {
                setSelection(new Set());
            } else if (!mod && (event.key === "+" || event.key === "=")) {
                setView((now) => zoomedAround(now, size.current, now.zoom * 1.25));
            } else if (!mod && event.key === "-") {
                setView((now) => zoomedAround(now, size.current, now.zoom * 0.8));
            } else if (!mod && event.key === "0") {
                fit();
            }
        };
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    });

    if (problem) {
        return (
            <Notice tone="error">
                {problem} <Link to="/fullflow">Back to the networks</Link>
            </Notice>
        );
    }
    if (!network || !info || !kinds) {
        return <p className="muted ff-loading">Loading…</p>;
    }

    const said =
        status.kind === "saved"
            ? "Saved"
            : status.kind === "waiting"
              ? "Not saved yet"
              : status.kind === "saving"
                ? "Saving…"
                : status.kind === "failed"
                  ? `Not saved: ${status.message}. Trying again with your next change.`
                  : "Not saved";

    return (
        <section className="ff-editor">
            <header className="ff-toolbar">
                <div className="ff-where">
                    <Link to={folderUrl(info.folder_id)} className="ff-back" title="Back to the networks">
                        {info.folder ? info.folder.split("/").at(-1) : "Networks"}
                    </Link>
                    <span className="separator" aria-hidden="true">
                        /
                    </span>
                    <span className="ff-name">{info.name}</span>
                    {hold.kind === "yours" && (
                        <span className={`ff-status ff-status-${status.kind}`} role="status">
                            {said}
                        </span>
                    )}
                </div>
                <div className="ff-tools">
                    <button
                        type="button"
                        aria-label="Undo"
                        title="Undo (Ctrl+Z)"
                        disabled={readOnly || undo.length === 0}
                        onClick={() => step(true)}
                    >
                        ↶
                    </button>
                    <button
                        type="button"
                        aria-label="Redo"
                        title="Redo (Ctrl+Shift+Z)"
                        disabled={readOnly || redo.length === 0}
                        onClick={() => step(false)}
                    >
                        ↷
                    </button>
                    <span className="ff-divider" aria-hidden="true" />
                    <div className="ff-zoom" role="group" aria-label="Zoom">
                        <button
                            type="button"
                            aria-label="Zoom out"
                            title="Zoom out (-)"
                            onClick={() => setView((now) => zoomedAround(now, size.current, now.zoom * 0.8))}
                        >
                            −
                        </button>
                        <button type="button" className="ff-zoom-level" title="Fit all (0)" onClick={() => fit()}>
                            {Math.round(view.zoom * 100)}%
                        </button>
                        <button
                            type="button"
                            aria-label="Zoom in"
                            title="Zoom in (+)"
                            onClick={() => setView((now) => zoomedAround(now, size.current, now.zoom * 1.25))}
                        >
                            +
                        </button>
                    </div>
                </div>
            </header>
            {hold.kind === "theirs" && (
                <div className="ff-banner">
                    <Notice tone="warning">
                        {hold.by} is editing this network: you can look at it, and edit it once they&apos;re done.{" "}
                        {me?.is_admin && (
                            <button type="button" className="button-small" onClick={() => void take(true)}>
                                Take over
                            </button>
                        )}
                    </Notice>
                </div>
            )}
            {hold.kind === "deleted" && (
                <div className="ff-banner">
                    <Notice tone="warning">
                        This network is deleted: restore it from <Link to="/fullflow/deleted">Deleted networks</Link> to
                        edit it.
                    </Notice>
                </div>
            )}
            {status.kind === "stopped" && (
                <div className="ff-banner">
                    <Notice tone="error">
                        {status.message}{" "}
                        <button type="button" className="button-small" onClick={() => window.location.reload()}>
                            Reload
                        </button>
                    </Notice>
                </div>
            )}
            <div className="ff-body">
                <div className="ff-stage">
                    <Canvas
                        network={network}
                        kinds={byType}
                        problems={problems}
                        selection={selection}
                        view={view}
                        readOnly={readOnly}
                        onSelect={(ids) => setSelection(new Set(ids))}
                        onMove={(ids, dx, dy) => commit(moveParts(network, ids, dx, dy))}
                        onConnect={(edge, end, node) => commit(connect(network, edge, end, node))}
                        onView={setView}
                        onSize={onSize}
                        onDropKind={(type, at) => {
                            const kind = byType.get(type);
                            if (kind) {
                                const made = addPart(network, kind, at);
                                commit(made.network, [made.id]);
                            }
                        }}
                        onMenu={setMenu}
                    />
                    {network.nodes.length === 0 && network.edges.length === 0 && (
                        <p className="ff-empty muted">
                            Drag a tank, a junction, or a valve here from the parts on the right.
                        </p>
                    )}
                </div>
                <aside className="ff-side">
                    <Library
                        kinds={kinds}
                        readOnly={readOnly}
                        onAdd={(kind) => {
                            const made = addPart(network, kind, middle());
                            commit(made.network, [made.id]);
                        }}
                    />
                    <Inspector
                        network={network}
                        kinds={byType}
                        problems={problems}
                        selection={selection}
                        readOnly={readOnly}
                        name={info.name}
                        description={info.description}
                        onRename={(part, name) => commit(rename(network, part, name))}
                        onSetting={(part, key, value) => commit(setSetting(network, part, key, value))}
                        onReset={(part) => commit(resetSettings(network, part))}
                        onConnect={(edge, end: End, node) => commit(connect(network, edge, end, node))}
                        onReverse={(edge) => commit(reverse(network, edge))}
                        onUnits={(units: NetworkUnits) => commit({ ...network, units })}
                        onNetwork={async (change) => setInfo(await fullflow.change(id, change))}
                    />
                </aside>
            </div>
            {menu && (
                <CanvasContextMenu
                    menu={menu}
                    readOnly={readOnly}
                    canPaste={clipboard !== null}
                    close={closeMenu}
                    run={(command) => run(command, menu.point)}
                />
            )}
        </section>
    );
}
