import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { placeMenuAt } from "../components";
import { split, type SplitPlot, type YorgSplit } from "../split";
import { dataset as loadDataset, showLive, useLoaded } from "./data";
import { forDataset, newLayout, readLayout, reduce, type Action, type Layout, type SeriesSpec } from "./layout";
import { Workspace, type SeriesLook } from "./Workspace";

// Yorg beside another app, in the split screen (split.ts): its plots of the other side's runs, each a test in Yorg.
// A row of the runs above Yorg's own buttons picks which one is plotted (shift-click: another beside it, dashed),
// and the plots are kept for the other side (its key), not for each test, so they stay as they are from run to run.
// Channels the other side picks out are drawn bold (the rest faint), those it took away are left off, and a click on
// a channel is handed back to it. A right-click on a run offers to delete it, which the other side asks about and
// does. Close is at the end of the runs' row, which doesn't scroll with the plots.

const LAYOUT_KEY = "yorg.beside.";
const OVERLAY = "~beside"; // a series id's ending: the overlaid run's copy of a series, drawn dashed
const MEASURED = / \(measured\)$/; // a channel's name's ending: what a test measured, drawn dashed

/** The plots the other side starts with: each with its channels, what was measured in the color of what it's named
 * for. */
function starterLayout(dataset: number, plots: readonly SplitPlot[]): Layout {
    let layout = newLayout(dataset);
    for (const [index, plot] of plots.filter((one) => one.channels.length > 0).entries()) {
        if (index > 0) {
            layout = reduce(layout, { type: "addPanel" });
        }
        const panel = layout.panels.at(-1)!;
        layout = reduce(layout, { type: "changePanel", panel: panel.id, change: { title: plot.title } });
        for (const channel of plot.channels) {
            layout = reduce(layout, { type: "addSeries", panel: panel.id, dataset, channel });
        }
    }
    const colors = new Map(
        layout.panels.flatMap((panel) => panel.series.map((one) => [one.channel, one.color] as const)),
    );
    return {
        ...layout,
        panels: layout.panels.map((panel) => ({
            ...panel,
            series: panel.series.map((one) =>
                MEASURED.test(one.channel)
                    ? { ...one, color: colors.get(one.channel.replace(MEASURED, "")) ?? one.color }
                    : one,
            ),
        })),
    };
}

function storedLayout(key: string, dataset: number, starter: readonly SplitPlot[] | undefined): Layout {
    try {
        const stored = window.localStorage.getItem(LAYOUT_KEY + key);
        if (stored) {
            return forDataset(readLayout(JSON.parse(stored), dataset), dataset);
        }
    } catch {
        // storage blocked, or something unreadable in it: start afresh
    }
    return starter && starter.length > 0 ? starterLayout(dataset, starter) : newLayout(dataset);
}

/** The layout for another run: its channels, by name, in place of the last run's, in the same window. */
const onRun = (layout: Layout, dataset: number): Layout =>
    layout.datasets[0]?.id === dataset ? layout : { ...forDataset(layout, dataset), window: layout.window };

/** A run's right-click menu: only Delete, in red, as the site's right-click menus have it. */
function RunMenu({
    at,
    onDelete,
    onClose,
}: {
    at: { x: number; y: number };
    onDelete: () => void;
    onClose: () => void;
}) {
    const element = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (element.current) {
            placeMenuAt(element.current, at.x, at.y);
        }
    }, [at]);
    useEffect(() => {
        const away = (event: Event) => {
            if (!(event.target instanceof Node && element.current?.contains(event.target))) {
                onClose();
            }
        };
        const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
        document.addEventListener("mousedown", away, true);
        document.addEventListener("keydown", key, true);
        window.addEventListener("blur", onClose);
        return () => {
            document.removeEventListener("mousedown", away, true);
            document.removeEventListener("keydown", key, true);
            window.removeEventListener("blur", onClose);
        };
    }, [onClose]);
    return (
        <div
            className="menu yorg-beside-menu"
            role="menu"
            aria-label="Run"
            ref={element}
            onContextMenu={(event) => event.preventDefault()}
        >
            <button
                type="button"
                className="menu-item yorg-menu-danger"
                role="menuitem"
                onClick={() => {
                    onClose();
                    onDelete();
                }}
            >
                Delete
            </button>
        </div>
    );
}

export function YorgBeside({ state, onClose }: { state: YorgSplit; onClose: () => void }) {
    useLoaded();
    const [menu, setMenu] = useState<{ dataset: number; at: { x: number; y: number } } | null>(null);
    // The other side's run going: a dataset of its own, its values as they come.
    const live = state.live ?? null;
    useLayoutEffect(() => {
        if (live) {
            showLive(live);
        }
    }, [live]);
    const [layout, dispatch] = useReducer(
        (now: Layout, action: Action | { type: "run"; dataset: number }) =>
            action.type === "run" ? onRun(now, action.dataset) : reduce(now, action),
        null,
        () => storedLayout(state.key, state.dataset, state.starter),
    );
    useEffect(() => dispatch({ type: "run", dataset: state.dataset }), [state.dataset]);
    useEffect(() => {
        try {
            window.localStorage.setItem(LAYOUT_KEY + state.key, JSON.stringify(layout));
        } catch {
            // storage blocked or full: the layout lasts as long as the page
        }
    }, [state.key, layout]);

    // What's drawn: the run's channels less those taken away, and the overlaid run's copy of each, dashed.
    const hidden = useMemo(() => new Set(state.hidden), [state.hidden]);
    const shown = useMemo((): Layout => {
        const kept = (one: SeriesSpec) => !hidden.has(one.channel);
        const overlay = state.overlay !== null && state.overlay !== state.dataset ? state.overlay : null;
        return {
            ...layout,
            datasets:
                overlay === null || layout.datasets.some((ref) => ref.id === overlay)
                    ? layout.datasets
                    : [...layout.datasets, { id: overlay, shift: 0 }],
            panels: layout.panels.map((panel) => {
                const series = panel.series.filter(kept);
                const copies =
                    overlay === null
                        ? []
                        : series
                              .filter((one) => one.dataset === state.dataset && one.formula === null)
                              .map((one) => ({ ...one, id: one.id + OVERLAY, dataset: overlay }));
                return { ...panel, series: [...series, ...copies] };
            }),
        };
    }, [layout, hidden, state.overlay, state.dataset]);
    // A change to an overlaid copy is the run's own series's.
    const change = (action: Action) => {
        const own = (id: string) => (id.endsWith(OVERLAY) ? id.slice(0, -OVERLAY.length) : id);
        dispatch(
            "series" in action && typeof action.series === "string"
                ? { ...action, series: own(action.series) }
                : action,
        );
    };

    const look = useMemo((): SeriesLook => {
        const picked = new Set(state.highlight);
        const all = shown.panels.flatMap((panel) => panel.series);
        return {
            bold: new Set(all.filter((one) => picked.has(one.channel)).map((one) => one.id)),
            dashed: new Set(
                all.filter((one) => one.id.endsWith(OVERLAY) || MEASURED.test(one.channel)).map((one) => one.id),
            ),
            onPick: (id) => split.pick(all.find((one) => one.id === id)?.channel ?? null),
        };
    }, [shown, state.highlight]);

    const choose = (dataset: number, beside: boolean) => {
        if (beside) {
            split.update({ overlay: dataset === state.overlay || dataset === state.dataset ? null : dataset });
        } else {
            split.update({ dataset, overlay: state.overlay === dataset ? null : state.overlay });
        }
    };
    const loaded = loadDataset(state.dataset);
    const name = loaded.status === "ready" ? loaded.value.name : "";

    return (
        <div className="yorg-beside">
            <Workspace
                layout={shown}
                dispatch={change}
                look={look}
                channelsBelow
                above={
                    <div className="yorg-beside-runs" role="toolbar" aria-label="Runs">
                        {state.runs.map((run) => {
                            const plotted = run.dataset === state.dataset;
                            const overlaid = run.dataset === state.overlay && !plotted;
                            return (
                                <button
                                    key={run.dataset}
                                    type="button"
                                    className={`yorg-beside-run${plotted ? " yorg-beside-plotted" : ""}${overlaid ? " yorg-beside-overlaid" : ""}`}
                                    aria-pressed={plotted || overlaid}
                                    title={
                                        plotted
                                            ? "Plotted"
                                            : overlaid
                                              ? "Beside it, dashed (shift-click to take it away)"
                                              : "Plot this run (shift-click: beside the one plotted, dashed)"
                                    }
                                    onClick={(event) => choose(run.dataset, event.shiftKey)}
                                    onContextMenu={(event) => {
                                        event.preventDefault();
                                        if (run.dataset > 0) {
                                            setMenu({
                                                dataset: run.dataset,
                                                at: { x: event.clientX, y: event.clientY },
                                            });
                                        }
                                    }}
                                >
                                    {run.label}
                                </button>
                            );
                        })}
                        <button
                            type="button"
                            className="button-small yorg-beside-close"
                            aria-label="Close Yorg"
                            title="Close Yorg"
                            onClick={onClose}
                        >
                            Close
                        </button>
                        {menu && (
                            <RunMenu
                                at={menu.at}
                                onDelete={() => split.askDelete(menu.dataset)}
                                onClose={() => setMenu(null)}
                            />
                        )}
                    </div>
                }
                title={
                    <>
                        <h1>{name}</h1>
                        {state.overlay !== null && state.overlay !== state.dataset && (
                            <span className="muted">
                                and {state.runs.find((one) => one.dataset === state.overlay)?.label ?? "another run"},
                                dashed
                            </span>
                        )}
                    </>
                }
            />
        </div>
    );
}
