import { useState, type DragEvent, type MouseEvent } from "react";
import type { Channel, Dataset, DatasetDetail, Formula } from "./api";
import { fitsAlone, dataset as loadDataset, formulas as loadFormulas, maskRuns, placesOf, planFor } from "./data";
import { DatasetPicker } from "./DatasetPicker";
import { FormulaError } from "./formula";
import { FormulaDialog } from "./Formulas";
import { isPlotted, type Action, type AxisTarget, type Layout, type Mask, type PanelSpec } from "./layout";
import { measure } from "./masks";
import { formatDuration, formatValue } from "../scale";
import type { Resolved } from "./Workspace";
import { CHANNEL_TYPE, quantityOf } from "./Workspace";
import { useDemo } from "../session";

// The workspace's left side: its datasets (and how each lines up in time), their channels and calculated channels to
// plot, the masks, and the markers. A channel's dot says it's plotted: clicking it again takes it off.

/** What the channel list offers to plot: a channel, or a calculated channel (formula), and what its values are. */
interface Pick {
    dataset: number;
    channel: string;
    formula: number | null;
    quantity: string; // its unit, or "state": it goes on the axis with others like it
}

const dragPick = (event: DragEvent, pick: Pick) => {
    event.dataTransfer.setData(CHANNEL_TYPE, JSON.stringify(pick));
    event.dataTransfer.effectAllowed = "copy";
};

/** What a channel named "Part · Quantity" is of (a FullFlow run's channels are): its part, or null. */
const partOf = (name: string): string | null => {
    const at = name.indexOf(" · ");
    return at > 0 ? name.slice(0, at) : null;
};

/** How the channel list is grouped: by part ("LOX tank · Pressure", or what a channel starts with: PT, TC, LC...), by
 * value (what it measures: "Pressure", or PT), or by unit. */
export type GroupBy = "part" | "value" | "unit";
const GROUP_KEY = "yorg.channels.group";
const REVERSE_KEY = "yorg.channels.reverse";

function stored<T extends string>(key: string, choices: readonly T[], otherwise: T): T {
    try {
        const found = window.localStorage.getItem(key);
        return choices.includes(found as T) ? (found as T) : otherwise;
    } catch {
        return otherwise;
    }
}

function store(key: string, value: string) {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // storage blocked: it lasts as long as the page
    }
}

/** What a channel starts with, as a group: PT of PT-101, if it's short enough to be a kind of sensor. */
const prefixOf = (name: string): string | null => {
    const prefix = /^[A-Za-z]+/.exec(name)?.[0].toUpperCase() ?? "";
    return prefix.length > 0 && prefix.length <= 6 ? prefix : null;
};

/** What a channel measures: a FullFlow run's "Pressure" of "LOX tank · Pressure (psia)", or what it starts with. */
const valueOf = (name: string): string | null => {
    const part = partOf(name);
    return part === null ? prefixOf(name) : name.slice(part.length + 3).replace(/\s*\([^)]*\)$/, "") || null;
};

const unitGroup = (channel: Channel): string => (channel.kind === "state" ? "state" : channel.unit || "No unit");

const NAMES = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Channels in groups (by part only when there are enough to need it), the groups and the channels in each in order,
 * A to Z or, reversed, Z to A; "Other" last. */
function groups(channels: Channel[], by: GroupBy, reverse: boolean): [string, Channel[]][] {
    const order = (a: string, b: string) => (reverse ? -1 : 1) * NAMES.compare(a, b);
    const sorted = [...channels].sort((a, b) => order(a.name, b.name));
    if (by === "part" && channels.length <= 12) {
        return [["", sorted]];
    }
    const found = new Map<string, Channel[]>();
    const parts = new Set<string>();
    for (const channel of sorted) {
        let group: string;
        if (by === "unit") {
            group = unitGroup(channel);
        } else if (by === "value") {
            group = valueOf(channel.name) ?? "Other";
        } else {
            const part = partOf(channel.name);
            group = part ?? prefixOf(channel.name) ?? "Other";
            if (part !== null) {
                parts.add(part);
            }
        }
        found.set(group, [...(found.get(group) ?? []), channel]);
    }
    if (by === "part") {
        const singles = [...found].filter(([group, list]) => list.length === 1 && !parts.has(group));
        if (singles.length > 0) {
            found.set("Other", [...(found.get("Other") ?? []), ...singles.flatMap(([, list]) => list)]);
            singles.forEach(([group]) => group !== "Other" && found.delete(group));
        }
    }
    return [...found].sort(([a], [b]) => (a === "Other" ? 1 : b === "Other" ? -1 : order(a, b)));
}

function matches(channel: Channel, words: string[]): boolean {
    const text = `${channel.name} ${channel.unit}`.toLowerCase();
    return words.every((word) => text.includes(word));
}

export function Sidebar({
    layout,
    dispatch,
    activePanel,
    plotted,
    view,
    time,
    placeFor,
    onEditMask,
}: {
    layout: Layout;
    dispatch: (action: Action) => void;
    activePanel: PanelSpec | null;
    plotted: Resolved[];
    view: [number, number];
    time: { at: (x: number) => string; absolute: (x: number) => string };
    placeFor: (panel: string | null, quantity: string) => AxisTarget | undefined;
    onEditMask: (mask: Mask) => void;
}) {
    const [filter, setFilter] = useState("");
    const [groupBy, setGroupBy] = useState<GroupBy>(() => stored(GROUP_KEY, ["part", "value", "unit"], "part"));
    const [reverse, setReverse] = useState(() => stored(REVERSE_KEY, ["yes", "no"], "no") === "yes");
    const [editing, setEditing] = useState<{ formula: Formula | null; own: DatasetDetail } | null>(null);
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const several = layout.datasets.length > 1;
    // A click plots a channel on the selected plot (on the axis for its unit), or takes it off if it's plotted;
    // shift-click: a plot of its own.
    const pick = ({ quantity, ...what }: Pick, newPanel: boolean) => {
        if (!newPanel && isPlotted(layout, what)) {
            dispatch({ type: "unplot", ...what });
        } else {
            const panel = newPanel ? null : (activePanel?.id ?? null);
            dispatch({ type: "addSeries", panel, ...what, axis: placeFor(panel, quantity) });
        }
    };
    const colors = new Map(
        plotted.map((series) => [pickKey(series.spec), series.spec.color] as const).reverse(), // the first one's color
    );
    const formulaList = loadFormulas();
    const list = formulaList.status === "ready" ? formulaList.value : [];
    const page = placesOf(layout);
    const first = page?.[0]?.detail ?? null;
    // Those that use channels of more than one of the datasets compared: on none alone, on the page's together.
    const acrossList =
        several && page
            ? list.filter(
                  (formula) =>
                      !page.some((place) => fitsAlone(formula, place.detail, list)) &&
                      !(planFor(formula, page[0]!.detail, page, list) instanceof FormulaError),
              )
            : [];
    return (
        <aside className="yorg-sidebar" aria-label="Channels">
            <input
                type="search"
                className="yorg-filter"
                placeholder="Find channels"
                aria-label="Find channels"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
            />
            <div className="yorg-grouping">
                <label>
                    Group by{" "}
                    <select
                        value={groupBy}
                        onChange={(event) => {
                            const by = event.target.value as GroupBy;
                            setGroupBy(by);
                            store(GROUP_KEY, by);
                        }}
                    >
                        <option value="part">Part</option>
                        <option value="value">Value</option>
                        <option value="unit">Unit</option>
                    </select>
                </label>
                <button
                    type="button"
                    className="button-small yorg-sort"
                    aria-label={reverse ? "Sorted Z to A" : "Sorted A to Z"}
                    title={reverse ? "Z to A: click for A to Z" : "A to Z: click for Z to A"}
                    onClick={() => {
                        setReverse(!reverse);
                        store(REVERSE_KEY, reverse ? "no" : "yes");
                    }}
                >
                    {reverse ? "↑" : "↓"}
                </button>
            </div>
            {layout.datasets.map((ref, index) => {
                const loaded = loadDataset(ref.id);
                return (
                    <section key={ref.id} className="yorg-source">
                        {several && (
                            <DatasetHead
                                name={loaded.status === "ready" ? loaded.value.name : `Dataset ${ref.id}`}
                                shift={ref.shift}
                                first={index === 0}
                                onShift={(shift) => dispatch({ type: "shiftDataset", dataset: ref.id, shift })}
                                onRemove={() => dispatch({ type: "removeDataset", dataset: ref.id })}
                            />
                        )}
                        {loaded.status === "loading" && <p className="muted">Loading…</p>}
                        {loaded.status === "failed" && <p className="field-problem">{loaded.error}</p>}
                        {loaded.status === "ready" && (
                            <>
                                <ChannelList
                                    detail={loaded.value}
                                    words={words}
                                    colors={colors}
                                    groupBy={groupBy}
                                    reverse={reverse}
                                    onPick={pick}
                                />
                                <Calculated
                                    title="Calculated"
                                    dataset={loaded.value.id}
                                    list={list.filter((formula) => fitsAlone(formula, loaded.value, list))}
                                    problem={formulaList.status === "failed" ? formulaList.error : null}
                                    words={words}
                                    colors={colors}
                                    onPick={pick}
                                    onEdit={(formula) => setEditing({ formula, own: loaded.value })}
                                />
                            </>
                        )}
                    </section>
                );
            })}
            {several && first && (
                <section className="yorg-source" aria-label="Across datasets">
                    <Calculated
                        title="Across datasets"
                        hint="Calculated channels that use channels of more than one of these datasets, worked out on the first one's times, as they're lined up."
                        dataset={first.id}
                        list={acrossList}
                        problem={null}
                        words={words}
                        colors={colors}
                        onPick={pick}
                        onEdit={(formula) => setEditing({ formula, own: first })}
                    />
                </section>
            )}
            <AddDataset layout={layout} dispatch={dispatch} />
            <Masks layout={layout} dispatch={dispatch} onEdit={onEditMask} />
            <Markers layout={layout} dispatch={dispatch} view={view} time={time} />
            {editing && (
                <FormulaDialog
                    formula={editing.formula}
                    own={editing.own}
                    page={page}
                    onClose={() => setEditing(null)}
                    onSaved={(saved, created) => {
                        setEditing(null);
                        // Plotted as its dataset's, if it has what it uses; else as the page's first, across them.
                        const now = loadFormulas();
                        const known = now.status === "ready" ? now.value : [saved];
                        const own = fitsAlone(saved, editing.own, known)
                            ? editing.own
                            : first && !(planFor(saved, first, page, known) instanceof FormulaError)
                              ? first
                              : null;
                        const what = {
                            dataset: own?.id ?? editing.own.id,
                            channel: saved.name,
                            formula: saved.id,
                            quantity: quantityOf({ channel: null, unit: saved.unit }),
                        };
                        if (created && own && !isPlotted(layout, what)) {
                            pick(what, false);
                        }
                    }}
                />
            )}
        </aside>
    );
}

const pickKey = (what: { dataset: number; channel: string; formula: number | null }): string =>
    what.formula === null ? `${what.dataset}/channel/${what.channel}` : `${what.dataset}/formula/${what.formula}`;

/**
 * Calculated channels to plot: a dataset's (the team's that it has every channel of), or those across the datasets
 * compared (for the first of them, whose times they're on).
 */
function Calculated({
    title,
    hint,
    dataset,
    list,
    problem,
    words,
    colors,
    onPick,
    onEdit,
}: {
    title: string;
    hint?: string;
    dataset: number;
    list: Formula[];
    problem: string | null;
    words: string[];
    colors: ReadonlyMap<string, string>;
    onPick: (what: Pick, newPanel: boolean) => void;
    onEdit: (formula: Formula | null) => void;
}) {
    const demo = useDemo(); // the demo: calculated channels to use, not to make
    const shown = list.filter((formula) =>
        words.every((word) => `${formula.name} ${formula.unit} ${formula.expression}`.toLowerCase().includes(word)),
    );
    if (words.length > 0 && shown.length === 0) {
        return null;
    }
    return (
        <details className="yorg-group yorg-calculated" open>
            <summary title={hint}>
                {title} <span className="muted">{list.length}</span>
            </summary>
            {problem && <p className="field-problem">{problem}</p>}
            {hint && list.length === 0 && <p className="muted yorg-calculated-hint">{hint}</p>}
            <ul className="yorg-channels">
                {shown.map((formula) => {
                    const what = {
                        dataset,
                        channel: formula.name,
                        formula: formula.id,
                        quantity: quantityOf({ channel: null, unit: formula.unit }),
                    };
                    return (
                        <li key={formula.id} className="yorg-calculated-row">
                            <button
                                type="button"
                                className="yorg-channel"
                                draggable
                                aria-pressed={colors.has(pickKey(what))}
                                title={`${formula.name} = ${formula.expression}${formula.description ? `\n${formula.description}` : ""}`}
                                onDragStart={(event) => dragPick(event, what)}
                                onClick={(event: MouseEvent) => onPick(what, event.shiftKey)}
                            >
                                <span
                                    className="yorg-dot"
                                    style={{ background: colors.get(pickKey(what)) ?? "transparent" }}
                                    aria-hidden="true"
                                />
                                <span className="yorg-channel-name">{formula.name}</span>
                                <span className="yorg-channel-unit">{formula.unit}</span>
                            </button>
                            <button
                                type="button"
                                className="yorg-edit"
                                aria-label={`${formula.can_change ? "Change" : "About"} ${formula.name}`}
                                title={formula.can_change ? "Change it" : "What it is"}
                                onClick={() => onEdit(formula)}
                            >
                                {formula.can_change ? "✎" : "i"}
                            </button>
                        </li>
                    );
                })}
            </ul>
            {!demo && (
                <button type="button" className="button-small yorg-new-calculated" onClick={() => onEdit(null)}>
                    New calculated channel
                </button>
            )}
        </details>
    );
}

function DatasetHead({
    name,
    shift,
    first,
    onShift,
    onRemove,
}: {
    name: string;
    shift: number;
    first: boolean;
    onShift: (shift: number) => void;
    onRemove: () => void;
}) {
    return (
        <div className="yorg-source-head">
            <strong>{name}</strong>
            {!first && (
                <>
                    <label className="yorg-shift" title="Move this dataset along the time axis, to line it up">
                        Shift
                        <input
                            type="number"
                            step="any"
                            aria-label={`${name}: shift in time (s)`}
                            key={shift}
                            defaultValue={Number(shift.toPrecision(10))}
                            onBlur={(event) => {
                                const value = Number(event.target.value);
                                if (Number.isFinite(value)) {
                                    onShift(value);
                                }
                            }}
                            onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                        />
                        s
                    </label>
                    <button type="button" className="button-small" aria-label={`Remove ${name}`} onClick={onRemove}>
                        ×
                    </button>
                </>
            )}
        </div>
    );
}

function ChannelList({
    detail,
    words,
    colors,
    groupBy,
    reverse,
    onPick,
}: {
    detail: DatasetDetail;
    words: string[];
    colors: ReadonlyMap<string, string>;
    groupBy: GroupBy;
    reverse: boolean;
    onPick: (what: Pick, newPanel: boolean) => void;
}) {
    const [closed, setClosed] = useState<Set<string>>(new Set());
    const shown = detail.channels.filter((channel) => matches(channel, words));
    if (detail.channels.length === 0) {
        return <p className="muted">{detail.status === "failed" ? detail.error : "This dataset has no channels."}</p>;
    }
    if (shown.length === 0) {
        return <p className="muted">No channels match.</p>;
    }
    return (
        <>
            {groups(shown, groupBy, reverse).map(([group, channels]) => {
                const open = words.length > 0 || !closed.has(group);
                const list = (
                    <ul className="yorg-channels">
                        {channels.map((channel) => {
                            const what = {
                                dataset: detail.id,
                                channel: channel.name,
                                formula: null,
                                quantity: quantityOf({ channel, unit: channel.unit }),
                            };
                            const color = colors.get(pickKey(what));
                            return (
                                <li key={channel.name}>
                                    <button
                                        type="button"
                                        className="yorg-channel"
                                        draggable
                                        aria-pressed={color !== undefined}
                                        title={`${channel.name}${channel.unit ? ` (${channel.unit})` : ""}: ${channel.count.toLocaleString()} samples${
                                            channel.min !== null && channel.max !== null
                                                ? `, ${formatValue(channel.min)} to ${formatValue(channel.max)}`
                                                : ""
                                        }. ${color ? "Click to take it off the plots" : "Click to plot it"}; shift-click for a plot of its own.`}
                                        onDragStart={(event) => dragPick(event, what)}
                                        onClick={(event: MouseEvent) => onPick(what, event.shiftKey)}
                                    >
                                        <span
                                            className="yorg-dot"
                                            style={{ background: color ?? "transparent" }}
                                            aria-hidden="true"
                                        />
                                        <span className="yorg-channel-name">
                                            {groupBy === "part" && group && partOf(channel.name) === group
                                                ? channel.name.slice(group.length + 3) // its part's the group
                                                : channel.name}
                                        </span>
                                        <span className="yorg-channel-unit">
                                            {channel.kind === "state" ? "state" : channel.unit}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                );
                if (!group) {
                    return <div key="all">{list}</div>;
                }
                return (
                    <details
                        key={group}
                        className="yorg-group"
                        open={open}
                        onToggle={(event) => {
                            const isOpen = (event.target as HTMLDetailsElement).open;
                            if (words.length === 0 && isOpen === closed.has(group)) {
                                const next = new Set(closed);
                                if (isOpen) {
                                    next.delete(group);
                                } else {
                                    next.add(group);
                                }
                                setClosed(next);
                            }
                        }}
                    >
                        <summary>
                            {group} <span className="muted">{channels.length}</span>
                        </summary>
                        {list}
                    </details>
                );
            })}
        </>
    );
}

/**
 * Plot another dataset alongside: lined up by clock time if both have dates, else from their starts. It's picked from
 * the datasets' folders, starting in the first dataset's.
 */
function AddDataset({ layout, dispatch }: { layout: Layout; dispatch: (action: Action) => void }) {
    const first = layout.datasets[0] ? loadDataset(layout.datasets[0].id) : null;
    const base = first?.status === "ready" ? first.value : null;
    const add = (chosen: Dataset) => {
        const lined =
            chosen.time_kind === "absolute" &&
            base?.time_kind === "absolute" &&
            chosen.start_epoch !== null &&
            base.start_epoch !== null
                ? chosen.start_epoch - base.start_epoch
                : 0;
        dispatch({ type: "addDataset", dataset: chosen.id, shift: lined });
    };
    return (
        <div className="yorg-compare">
            <DatasetPicker
                label="Compare with"
                button="Compare with another dataset"
                buttonClass="button-small"
                start={base?.folder_id ?? null}
                except={layout.datasets.map((ref) => ref.id)}
                onPick={add}
            />
        </div>
    );
}

/**
 * The masks: each one's color and name (to change it), how it holds in the first dataset, and whether it shades the
 * plots and hides data. A dataset it can't be worked out for (it hasn't a channel the test uses) is said.
 */
function Masks({
    layout,
    dispatch,
    onEdit,
}: {
    layout: Layout;
    dispatch: (action: Action) => void;
    onEdit: (mask: Mask) => void;
}) {
    if (layout.masks.length === 0) {
        return null;
    }
    const details = layout.datasets.flatMap((ref) => {
        const loaded = loadDataset(ref.id);
        return loaded.status === "ready" ? [loaded.value] : [];
    });
    return (
        <section className="yorg-masks" aria-label="Masks">
            <h2>Masks</h2>
            <ul>
                {layout.masks.map((mask) => {
                    const first = details[0] ? maskRuns(details[0], [mask.expression]) : null;
                    const held = first?.status === "ready" ? measure(first.value) : null;
                    // Where it's used: every dataset when it hides data, the first one's when it only shades.
                    const failures = (mask.hide ? details : details.slice(0, 1)).flatMap((detail) => {
                        const runs = maskRuns(detail, [mask.expression]);
                        return runs.status === "failed" ? [`Not in ${detail.name}: ${runs.error}`] : [];
                    });
                    const toggle = (change: { shade?: boolean; hide?: boolean }) =>
                        dispatch({ type: "changeMask", mask: mask.id, change });
                    return (
                        <li key={mask.id}>
                            <div className="yorg-mask-row">
                                <button
                                    type="button"
                                    className="yorg-mask-name"
                                    title={`${mask.expression}\nClick to change it`}
                                    onClick={() => onEdit(mask)}
                                >
                                    <span
                                        className="yorg-swatch"
                                        style={{ background: mask.color }}
                                        aria-hidden="true"
                                    />
                                    {mask.name}
                                </button>
                                <button
                                    type="button"
                                    className="button-small"
                                    aria-pressed={mask.shade}
                                    aria-label={`Shade where ${mask.name} holds`}
                                    title="Shade the plots where it holds"
                                    onClick={() => toggle({ shade: !mask.shade })}
                                >
                                    Shade
                                </button>
                                <button
                                    type="button"
                                    className="button-small"
                                    aria-pressed={mask.hide}
                                    aria-label={`Hide data where ${mask.name} doesn't hold`}
                                    title="Hide data where it doesn't hold"
                                    onClick={() => toggle({ hide: !mask.hide })}
                                >
                                    Hide
                                </button>
                                <button
                                    type="button"
                                    className="button-small"
                                    aria-label={`Remove the mask ${mask.name}`}
                                    onClick={() => dispatch({ type: "removeMask", mask: mask.id })}
                                >
                                    ×
                                </button>
                            </div>
                            <p className="yorg-mask-held muted">
                                {held
                                    ? held.count === 0
                                        ? "Never holds"
                                        : `Holds ${held.count === 1 ? "once" : `${held.count} times`}, ${formatDuration(held.total)} in all`
                                    : first?.status === "loading"
                                      ? "Working it out…"
                                      : ""}
                            </p>
                            {failures.map((failure) => (
                                <p key={failure} className="field-problem">
                                    {failure}
                                </p>
                            ))}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

function Markers({
    layout,
    dispatch,
    view,
    time,
}: {
    layout: Layout;
    dispatch: (action: Action) => void;
    view: [number, number];
    time: { at: (x: number) => string; absolute: (x: number) => string };
}) {
    if (layout.markers.length === 0 && layout.t0 === null) {
        return null;
    }
    const goTo = (x: number) => {
        const half = (view[1] - view[0]) / 2;
        dispatch({ type: "window", window: [x - half, x + half] });
    };
    return (
        <section className="yorg-markers" aria-label="Markers">
            <h2>Markers</h2>
            <ul>
                {layout.t0 !== null && (
                    <li>
                        <button
                            type="button"
                            className="yorg-marker-time"
                            aria-label="Go to T0"
                            title="Go to it"
                            onClick={() => goTo(layout.t0!)}
                        >
                            T0
                        </button>
                        <span
                            className="yorg-t0-at"
                            title="Where time reads 0. Set it with T0, over the plots, or drag its line."
                        >
                            {time.absolute(layout.t0)}
                        </span>
                        <button
                            type="button"
                            className="button-small"
                            aria-label="Clear T0"
                            onClick={() => dispatch({ type: "t0", t0: null })}
                        >
                            ×
                        </button>
                    </li>
                )}
                {layout.markers.map((marker) => (
                    <li key={marker.id}>
                        <button
                            type="button"
                            className="yorg-marker-time"
                            title="Go to it"
                            onClick={() => goTo(marker.t)}
                        >
                            {time.at(marker.t)}
                        </button>
                        <input
                            aria-label={`Marker at ${time.at(marker.t)}: label`}
                            defaultValue={marker.label}
                            onBlur={(event) =>
                                dispatch({
                                    type: "changeMarker",
                                    marker: marker.id,
                                    change: { label: event.target.value },
                                })
                            }
                            onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                        />
                        <button
                            type="button"
                            className="button-small"
                            aria-label={`Remove the marker ${marker.label}`}
                            onClick={() => dispatch({ type: "removeMarker", marker: marker.id })}
                        >
                            ×
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
