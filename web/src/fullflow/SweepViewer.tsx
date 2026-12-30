import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dialog, Notice } from "../components";
import { MenuHelp } from "../MenuHelp";
import type { PartKind } from "../systemModels";
import { fullflow, type SweepDetail } from "./api";
import { AssumptionsDialog } from "./RunMenus";
import type { Network, NetworkUnits } from "./network";
import { download } from "./runs";
import { wholeOf } from "./segments";
import { BarPlot, LinePlot, MapPlot, scaleColor, type PlotLine } from "./SweepPlots";
import {
    axisName,
    brief,
    NO_EFFECT,
    pointWords,
    readingOf,
    READS,
    readSetup,
    resultsOf,
    settingText,
    shownUnit,
    shownValue,
    slopesOf,
    sweepCsv,
    usePoint,
    usualResult,
    type Axis,
    type PointRole,
    type Read,
    type Result,
    type Slope,
    type Sweep,
    type Sweepable,
} from "./sweeps";
import { differenceText, toShown, unitLabel } from "./units";

// A sweep's plots, beside the network in FullFlow's own split screen: a result against the setting (or two) swept, over time
// too for runs over time, or what each setting does to it. It follows a sweep that's still going, run by run. A run
// clicked on says all it came to, and its settings can be put in the network; a sensitivity's bar selects its part on the
// network, and a part selected there is picked out here (or, in a sweep, its own result is plotted).

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const ASK_EVERY = 700; // ms, how often a sweep that's going is asked about
const ASK_TRACES = 2500; // and how often its runs over time are read again

/** A sweep as it's read, following it while it's going. */
function useSweep(
    network: number,
    number: number,
): { sweep: Sweep | null; unreadable: boolean; problem: string | null } {
    const [sweep, setSweep] = useState<Sweep | null>(null);
    const [unreadable, setUnreadable] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        let current = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const records: Sweep["records"] = new Map();
        const take = (found: SweepDetail) => {
            const setup = readSetup(found.setup);
            if (!setup) {
                setUnreadable(true);
                return;
            }
            found.records.forEach((one) => records.set(one.point, one));
            setSweep({ ...found, setup, records: new Map(records) });
            setProblem(null);
            if (found.state === "running") {
                timer = setTimeout(ask, ASK_EVERY);
            }
        };
        const ask = () => {
            fullflow.sweep(network, number, records.size).then(
                (found) => current && take(found),
                (error: unknown) => {
                    if (current) {
                        setProblem(message(error));
                        timer = setTimeout(ask, 10 * ASK_EVERY); // the server restarting: it may be back
                    }
                },
            );
        };
        ask();
        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [network, number]);
    return { sweep, unreadable, problem };
}

type Traces = { output: string; t: number[]; traces: Record<string, (number | null)[]> };

/** A result over time in each of a sweep's runs, read again as more of them are done. */
function useTraces(network: number, sweep: Sweep | null, output: string | null): Traces | null {
    const [found, setFound] = useState<Traces | null>(null);
    const read = useRef({ at: 0, output: "" });
    const wanted = sweep !== null && sweep.samples > 0 && sweep.kind === "sweep" && output !== null;
    const number = sweep?.number;
    const count = sweep?.records.size ?? 0;
    const running = sweep?.state === "running";
    useEffect(() => {
        if (!wanted || number === undefined || output === null) {
            return;
        }
        let current = true;
        const since = Date.now() - read.current.at;
        const wait = running && read.current.output === output ? Math.max(0, ASK_TRACES - since) : 0;
        const timer = setTimeout(() => {
            read.current = { at: Date.now(), output };
            fullflow.sweepTraces(network, number, output).then(
                (traces) => current && setFound({ output, ...traces }),
                () => undefined, // tried again with the next run, or the next result picked
            );
        }, wait);
        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [wanted, network, number, output, count, running]);
    return found?.output === output ? found : null;
}

const duration = (seconds: number) =>
    seconds < 90 ? `${Math.max(1, Math.round(seconds))} s` : `${Math.round(seconds / 60)} min`;

function statusWords(sweep: Sweep): string {
    const made = sweep.records.size;
    if (sweep.state === "running") {
        const left = made > 0 ? (sweep.elapsed / made) * (sweep.points - made) : null;
        return `${made} of ${sweep.points} runs${left === null ? "" : ` · about ${duration(left)} left`}`;
    }
    const runs = made === sweep.points ? `${made} runs` : `${made} of ${sweep.points} runs`;
    return `${runs} · ${sweep.mode === "steady" ? "steady" : `${sweep.length} s each`} · took ${duration(sweep.elapsed)}`;
}

export function SweepViewer({
    networkId,
    number,
    network,
    kinds,
    settings,
    selection,
    readOnly,
    mayStop,
    onSelect,
    onUse,
    onGone,
    onClose,
}: {
    networkId: number;
    number: number;
    network: Network; // as it is now
    kinds: ReadonlyMap<string, PartKind>;
    settings: Sweepable[]; // what of it can be set
    selection: ReadonlySet<string>;
    readOnly: boolean;
    mayStop: (sweep: SweepDetail | Sweep) => boolean; // its starter, or an admin
    onSelect: (part: string) => void;
    onUse: (network: Network) => void; // a run's settings, put in the network
    onGone: () => void; // deleted
    onClose: () => void;
}) {
    const { sweep, unreadable, problem } = useSweep(networkId, number);
    const [chosen, setChosen] = useState<string | null>(null);
    const [read, setRead] = useState<Read>("last");
    const [table, setTable] = useState(false);
    const [picked, setPicked] = useState<number | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [assumed, setAssumed] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const units = network.units;
    const results = useMemo(() => (sweep ? resultsOf(sweep, kinds) : []), [sweep, kinds]);

    // A part selected on the network while a sweep's shown: its own result's plotted, the same one if it has it.
    const seen = useRef(selection);
    useEffect(() => {
        if (seen.current === selection) {
            return;
        }
        seen.current = selection;
        const [part] = selection;
        if (part === undefined || selection.size !== 1 || sweep?.kind !== "sweep") {
            return;
        }
        const own = results.filter((one) => one.part === part || wholeOf(one.part).whole === part);
        const now = results.find((one) => one.key === chosen);
        const next = own.find((one) => one.output.key === now?.output.key) ?? own.find((one) => one.main);
        if (next) {
            setChosen(next.key);
        }
    }, [selection, results, sweep, chosen]);

    const key =
        chosen ??
        (sweep && results.length > 0 ? usualResult(results, selection, sweep.setup, sweep.mode === "steady") : null);
    // The one it started with stays, whatever's selected next.
    useEffect(() => {
        if (chosen === null && key !== null) {
            setChosen(key);
        }
    }, [chosen, key]);
    const result = results.find((one) => one.key === key) ?? null;
    const traces = useTraces(networkId, sweep, key);

    const act = (doing: Promise<unknown>, then?: () => void) => {
        setFailure(null);
        doing.then(then, (error: unknown) => setFailure(message(error)));
    };
    const close = (
        <button type="button" className="button-small" onClick={onClose}>
            Close
        </button>
    );
    if (unreadable || !sweep) {
        return (
            <div className="ff-sweep">
                <header className="ff-sweep-head">
                    <h2>Sweep</h2>
                    <span className="ff-sweep-actions">{close}</span>
                </header>
                {unreadable ? (
                    <Notice tone="error">This sweep was made by a newer FullFlow: reload the page to see it.</Notice>
                ) : problem ? (
                    <Notice tone="error">{problem}</Notice>
                ) : (
                    <p className="muted ff-loading">Loading…</p>
                )}
            </div>
        );
    }
    const running = sweep.state === "running";
    const failed = [...sweep.records.values()].filter((one) => one.failed);
    const early = [...sweep.records.values()].filter((one) => one.stopped);
    const pick = (run: number | null) => setPicked(run);
    const view = { sweep, result, read, units, picked, onPick: pick };
    return (
        <div className="ff-sweep">
            <header className="ff-sweep-head">
                <h2 title={sweep.name}>{sweep.name}</h2>
                <span className="muted ff-sweep-status" role="status">
                    {statusWords(sweep)}
                </span>
                <span className="ff-sweep-actions">
                    {running && mayStop(sweep) && (
                        <button
                            type="button"
                            className="button-small"
                            onClick={() => act(fullflow.stopSweep(networkId, number))}
                        >
                            Stop
                        </button>
                    )}
                    <button
                        type="button"
                        className="button-small"
                        disabled={sweep.records.size === 0}
                        onClick={() =>
                            download(
                                `${sweep.name.replace(/[^\w.-]+/g, "_").slice(0, 80)} sweep ${number}.csv`,
                                sweepCsv(sweep, kinds, units),
                                "text/csv",
                            )
                        }
                    >
                        Export .csv
                    </button>
                    <button type="button" className="button-small" onClick={() => setAssumed(true)}>
                        Assumptions
                    </button>
                    {(!running || mayStop(sweep)) && (
                        <button type="button" className="button-small" onClick={() => setDeleting(true)}>
                            Delete
                        </button>
                    )}
                    {close}
                </span>
            </header>
            <progress
                className="ff-sweep-progress"
                aria-label="Runs made"
                hidden={!running}
                max={sweep.points}
                value={sweep.records.size}
            />
            {failure && <Notice tone="error">{failure}</Notice>}
            {problem && <Notice tone="error">{problem}</Notice>}
            {!running && sweep.message && (
                <Notice tone={sweep.state === "failed" ? "error" : "warning"}>
                    {sweep.message}
                    {sweep.records.size > 0 && ` ${sweep.records.size} of ${sweep.points} runs were made.`}
                </Notice>
            )}
            {sweep.warnings.length > 0 && <Notice tone="warning">{sweep.warnings.join(" ")}</Notice>}
            {failed.length > 0 && (
                <Notice tone="warning">
                    {failed.length === 1 ? "1 run" : `${failed.length} runs`} failed (✕). {firstWhy(failed)}
                </Notice>
            )}
            {early.length > 0 && (
                <Notice tone="warning">
                    {early.length === 1 ? "1 run" : `${early.length} runs`} ended early, so{" "}
                    {early.length === 1 ? "its" : "their"} final values are from when{" "}
                    {early.length === 1 ? "it" : "they"} ended.
                </Notice>
            )}
            <div className="ff-sweep-controls">
                <label>
                    <span className="visually-hidden">Result</span>
                    <select
                        aria-label="Result"
                        value={key ?? ""}
                        disabled={results.length === 0}
                        onChange={(event) => setChosen(event.target.value)}
                    >
                        <ResultOptions results={results} />
                    </select>
                </label>
                {sweep.mode === "transient" && (
                    <select aria-label="Reading" value={read} onChange={(event) => setRead(event.target.value as Read)}>
                        {(Object.keys(READS) as Read[]).map((one) => (
                            <option key={one} value={one}>
                                {READS[one]}
                            </option>
                        ))}
                    </select>
                )}
                <Choice
                    label="Show as"
                    options={[
                        ["plot", "Plot"],
                        ["table", "Table"],
                    ]}
                    value={table ? "table" : "plot"}
                    onChange={(to) => setTable(to === "table")}
                />
            </div>
            <div className="ff-sweep-body">
                {result === null ? (
                    running ? (
                        <p className="muted">Waiting for the first run…</p>
                    ) : (
                        <p className="muted">There&apos;s nothing to plot: no run finished.</p>
                    )
                ) : sweep.kind === "sensitivity" ? (
                    <Sensitivity {...{ sweep, result, read, units, table, selection, onSelect }} />
                ) : table ? (
                    <RunTable {...view} result={result} />
                ) : sweep.setup.axes.length === 2 ? (
                    <TwoSettings {...view} result={result} traces={traces} />
                ) : (
                    <OneSetting {...view} result={result} traces={traces} />
                )}
                {picked !== null && sweep.kind === "sweep" && (
                    <PickedRun
                        {...{ sweep, results, read, units, readOnly }}
                        point={picked}
                        plotted={key}
                        used={usePoint(network, sweep.setup, sweep.setup.points[picked]!, settings)}
                        onPlot={setChosen}
                        onUse={onUse}
                        onClose={() => setPicked(null)}
                    />
                )}
            </div>
            {assumed && (
                <AssumptionsDialog
                    of="this sweep"
                    assumptions={{ ...sweep.assumptions, model: [...ofSweep(sweep), ...sweep.assumptions.model] }}
                    network={network}
                    kinds={kinds}
                    onClose={() => setAssumed(false)}
                />
            )}
            {deleting && (
                <Dialog
                    title="Delete this sweep?"
                    confirm="Delete"
                    danger
                    onConfirm={() => {
                        setDeleting(false);
                        act(fullflow.removeSweep(networkId, number), onGone);
                    }}
                    onCancel={() => setDeleting(false)}
                    help={
                        <MenuHelp
                            label="Delete sweep"
                            title="Deleting a sweep"
                            bullets={[
                                "Permanently deletes this sweep and all of its stored run results.",
                                "If it is still running, it is stopped first.",
                                "This does not change your network's current settings.",
                            ]}
                        />
                    }
                >
                    <p>
                        {sweep.name}, with all its runs{running ? ", and it's still going" : ""}. This can&apos;t be
                        undone.
                    </p>
                </Dialog>
            )}
        </div>
    );
}

/** What the sweep itself takes for granted, beyond what each of its runs does. */
function ofSweep(sweep: Sweep): { about: string; text: string }[] {
    const { axes, points } = sweep.setup;
    const said = [
        ...(points.some((one) => one.role === "side")
            ? [
                  sweep.kind === "sensitivity"
                      ? "Each setting's effect is measured from two runs, with it 0.5% down and 0.5% up. A bigger change can do something else."
                      : "The dashed line is measured from two runs, with the setting 0.5% down and 0.5% up.",
              ]
            : []),
        ...(sweep.kind === "sweep"
            ? [
                  `Between two dots nothing was run: the ${axes.length === 2 ? "map and the lines go" : "line goes"} straight.`,
              ]
            : []),
        "Every other setting stays as it was when the sweep started.",
    ];
    return said.map((text) => ({ about: "The sweep", text }));
}

/** The first run's reason it failed; and that there are others. */
function firstWhy(failed: { failed?: string }[]): string {
    const reasons = [...new Set(failed.map((one) => one.failed ?? ""))];
    return `${reasons[0]}${reasons.length > 1 ? " Click the others for theirs." : ""}`;
}

function ResultOptions({ results }: { results: Result[] }) {
    const parts = new Map<string, Result[]>();
    for (const one of results) {
        parts.set(one.part, [...(parts.get(one.part) ?? []), one]);
    }
    return [...parts].map(([part, mine]) => (
        <optgroup key={part} label={mine[0]!.name.split(" · ")[0]}>
            {mine.map((one) => (
                <option key={one.key} value={one.key}>
                    {one.name}
                </option>
            ))}
        </optgroup>
    ));
}

/** A small switch between a few ways to see the same thing. */
function Choice<T extends string>({
    label,
    options,
    value,
    onChange,
}: {
    label: string;
    options: [T, string][];
    value: T;
    onChange: (to: T) => void;
}) {
    return (
        <span className="ff-choice" role="radiogroup" aria-label={label}>
            {options.map(([key, said]) => (
                <button key={key} type="button" role="radio" aria-checked={key === value} onClick={() => onChange(key)}>
                    {said}
                </button>
            ))}
        </span>
    );
}

interface View {
    sweep: Sweep;
    result: Result;
    read: Read;
    units: NetworkUnits;
    picked: number | null;
    onPick: (run: number | null) => void;
}

/** A plot's labels and values, in the network's units. */
function shownIn({ sweep, result, read, units }: Pick<View, "sweep" | "result" | "read" | "units">) {
    const quantity = result.output.quantity;
    const unit = unitLabel(quantity, units);
    const valueOf = (run: number): number | null => {
        const value = readingOf(sweep, run, result.key, read);
        return value === null ? null : toShown(quantity, value, units);
    };
    return {
        y: { label: sweep.mode === "steady" ? result.name : `${result.name}, ${READS[read].toLowerCase()}`, unit },
        valueOf,
        said: (value: number) => `${brief(value, 5)} ${unit}`.trim(),
        ofTime: (value: number) => toShown(quantity, value, units),
    };
}

const axisText = (axis: Axis, units: NetworkUnits) => ({ label: axisName(axis), unit: shownUnit(axis, units) });

/** What a run is and came to, beside the pointer. */
const tipFor =
    ({ sweep, units }: Pick<View, "sweep" | "units">, said: (value: number) => string) =>
    (run: number, value: number | null): string[] => [
        value !== null && Number.isFinite(value) ? said(value) : "Failed",
        ...pointWords(sweep.setup, sweep.setup.points[run]!, units).split(", "),
    ];

function OneSetting(props: View & { traces: Traces | null }) {
    const { sweep, result, read, units, picked, onPick, traces } = props;
    const axis = sweep.setup.axes[0]!;
    const { y, valueOf, said } = shownIn(props);
    const x = (value: number) => shownValue(axis, value, units);
    const runs = sweep.setup.points
        .flatMap((point, run) => (point.role === "grid" ? [{ run, value: axis.values[point.at[0]!]! }] : []))
        .sort((a, b) => a.value - b.value);
    const tip = tipFor(props, said);
    const base = sweep.setup.points.findIndex((one) => one.role === "base");
    const here = readingOf(sweep, base, result.key, read);
    const slope = sweep.mode === "steady" ? slopesOf(sweep, result.key, read).slopes[0] : undefined;
    // Both units run straight with SI, so one step along it says its slope as shown.
    const step = axis.value * 0.01 || 1;
    const straight =
        slope && here !== null
            ? {
                  x: x(axis.value),
                  y: toShown(result.output.quantity, here, units),
                  slope:
                      (toShown(result.output.quantity, here + slope.slope * step, units) -
                          toShown(result.output.quantity, here, units)) /
                      (x(axis.value + step) - x(axis.value)),
              }
            : null;
    return (
        <>
            <LinePlot
                name={`${y.label} by ${axisName(axis)}`}
                x={axisText(axis, units)}
                y={y}
                lines={[
                    {
                        id: "sweep",
                        color: "var(--ff-up)",
                        points: runs
                            .filter(({ run }) => sweep.records.has(run) && !sweep.records.get(run)!.failed)
                            .map(({ run, value }) => ({ x: x(value), y: valueOf(run), run })),
                    },
                ]}
                dots
                straight={straight}
                now={x(axis.value)}
                failed={runs
                    .filter(({ run }) => sweep.records.get(run)?.failed)
                    .map(({ run, value }) => ({ x: x(value), run }))}
                picked={picked}
                runs={runs.map((one) => one.run).filter((run) => sweep.records.has(run))}
                tipOf={(run, _, value) => tip(run, value)}
                onPick={onPick}
            />
            {straight && (
                <p className="ff-plot-key">
                    <span className="ff-key-line" aria-hidden="true" /> Each dot is a run
                    <span title="What a linear model of the network, taken where it is now, would say: the slope is measured from a run 0.5% to each side">
                        <span className="ff-key-line ff-key-dashed" aria-hidden="true" /> Linearized at now
                    </span>
                </p>
            )}
            {sweep.mode === "transient" && (
                <OverTime
                    {...props}
                    traces={traces}
                    runs={runs.map((one) => ({ run: one.run, value: one.value }))}
                    axis={axis}
                />
            )}
        </>
    );
}

/** A result over time in several runs, each colored by the setting that tells them apart. */
function OverTime({
    sweep,
    result,
    units,
    picked,
    onPick,
    traces,
    runs,
    axis,
    at,
}: View & { traces: Traces | null; runs: { run: number; value: number }[]; axis: Axis; at?: string }) {
    const { ofTime, said } = shownIn({ sweep, result, read: "last", units });
    const [from, to] = [Math.min(...axis.values), Math.max(...axis.values)];
    const lines: PlotLine[] = runs.flatMap(({ run, value }) => {
        const trace = traces?.traces[run];
        return trace
            ? [
                  {
                      id: String(run),
                      color: scaleColor((value - from) / (to - from)),
                      points: trace.map((one, index) => ({
                          x: traces.t[index]!,
                          y: one === null ? null : ofTime(one),
                          run,
                      })),
                  },
              ]
            : [];
    });
    return (
        <section className="ff-sweep-time" aria-label="Over time">
            <h3>Over time{at && <span className="muted"> · {at}</span>}</h3>
            {lines.length === 0 ? (
                <p className="muted">{traces ? "No run has it over time." : "Loading…"}</p>
            ) : (
                <>
                    <LinePlot
                        name={`${result.name} over time`}
                        x={{ label: "Time", unit: "s" }}
                        y={{ label: result.name, unit: unitLabel(result.output.quantity, units) }}
                        lines={lines}
                        dots={false}
                        picked={picked}
                        runs={runs.map((one) => one.run).filter((run) => traces?.traces[run])}
                        tipOf={(run, t, value) => [
                            `${said(value)} at ${brief(t)} s`,
                            ...pointWords(sweep.setup, sweep.setup.points[run]!, units).split(", "),
                        ]}
                        onPick={onPick}
                    />
                    <ScaleKey axis={axis} units={units} />
                </>
            )}
        </section>
    );
}

/** What the lines' colors say: the setting, from its least to its most. */
function ScaleKey({ axis, units }: { axis: Axis; units: NetworkUnits }) {
    return (
        <p className="ff-plot-key">
            {axisName(axis)}: {settingText(axis, Math.min(...axis.values), units)}
            <span className="ff-key-scale" aria-hidden="true" />
            {settingText(axis, Math.max(...axis.values), units)}
        </p>
    );
}

function TwoSettings(props: View & { traces: Traces | null }) {
    const { sweep, result, units, picked, onPick, traces } = props;
    const [as, setAs] = useState<"map" | "lines">("map");
    const [swapped, setSwapped] = useState(false);
    const [across, up] = swapped ? [1, 0] : [0, 1]; // which axis goes where
    const [first, second] = [sweep.setup.axes[across]!, sweep.setup.axes[up]!];
    const { y, valueOf, said } = shownIn(props);
    const tip = tipFor(props, said);
    // Each axis's values from the least up, by where they are in the sweep.
    const upwards = (axis: Axis) => axis.values.map((value, at) => ({ value, at })).sort((a, b) => a.value - b.value);
    const columns = upwards(first);
    const rows = upwards(second);
    const byPlace = useMemo(() => {
        const found = new Map<string, number>();
        sweep.setup.points.forEach((point, run) => point.role === "grid" && found.set(point.at.join(), run));
        return found;
    }, [sweep.setup]);
    const runAt = (column: number, row: number) => {
        const at = [0, 0];
        at[across] = columns[column]!.at;
        at[up] = rows[row]!.at;
        return byPlace.get(at.join())!;
    };
    const has = (run: number) => sweep.records.has(run) && !sweep.records.get(run)!.failed;
    const point = picked === null ? null : sweep.setup.points[picked]!;
    const nearestNow = rows.reduce(
        (best, one, at) =>
            Math.abs(one.value - second.value) < Math.abs(rows[best]!.value - second.value) ? at : best,
        0,
    );
    // The runs shown over time: those at the picked one's second setting, or the nearest to the network's.
    const row = point?.role === "grid" ? rows.findIndex((one) => one.at === point.at[up]) : nearestNow;
    const [from, to] = [rows[0]!.value, rows.at(-1)!.value];
    return (
        <>
            <div className="ff-sweep-controls">
                <Choice
                    label="Plot as"
                    options={[
                        ["map", "Map"],
                        ["lines", "Lines"],
                    ]}
                    value={as}
                    onChange={setAs}
                />
                <button type="button" className="button-small" onClick={() => setSwapped(!swapped)}>
                    Swap axes
                </button>
            </div>
            {as === "map" ? (
                <>
                    <p className="ff-map-title">{y.unit ? `${y.label} (${y.unit})` : y.label}</p>
                    <MapPlot
                        name={`${y.label} by ${axisName(first)} and ${axisName(second)}`}
                        x={axisText(first, units)}
                        y={axisText(second, units)}
                        z={y}
                        xs={columns.map((one) => shownValue(first, one.value, units))}
                        ys={rows.map((one) => shownValue(second, one.value, units))}
                        runAt={runAt}
                        valueOf={(run) => (has(run) ? valueOf(run) : null)}
                        failed={(run) => !!sweep.records.get(run)?.failed}
                        now={{ x: shownValue(first, first.value, units), y: shownValue(second, second.value, units) }}
                        picked={picked}
                        tipOf={(run) => tip(run, valueOf(run))}
                        onPick={onPick}
                    />
                    <p className="ff-plot-key">
                        <span title="Between them the map is drawn straight from run to run">Each dot is a run</span>
                    </p>
                </>
            ) : (
                <>
                    <LinePlot
                        name={`${y.label} by ${axisName(first)}`}
                        x={axisText(first, units)}
                        y={y}
                        lines={rows.map((one, at) => ({
                            id: String(at),
                            color: scaleColor((one.value - from) / (to - from)),
                            points: columns.flatMap((column, index) => {
                                const run = runAt(index, at);
                                return has(run)
                                    ? [{ x: shownValue(first, column.value, units), y: valueOf(run), run }]
                                    : [];
                            }),
                        }))}
                        dots
                        now={shownValue(first, first.value, units)}
                        picked={picked}
                        runs={rows.flatMap((_, at) => columns.map((__, index) => runAt(index, at))).filter(has)}
                        tipOf={(run, _, value) => tip(run, value)}
                        onPick={onPick}
                    />
                    <ScaleKey axis={second} units={units} />
                </>
            )}
            {sweep.mode === "transient" && (
                <OverTime
                    {...props}
                    result={result}
                    traces={traces}
                    runs={columns.map((one, index) => ({ run: runAt(index, row), value: one.value }))}
                    axis={first}
                    at={`${axisName(second)} ${settingText(second, rows[row]!.value, units)}`}
                />
            )}
        </>
    );
}

/** Every run, its settings and what the result came to. */
function RunTable({ sweep, result, read, units, picked, onPick }: View) {
    const { y, valueOf } = shownIn({ sweep, result, read, units });
    const { axes, points } = sweep.setup;
    const on = (point: PointRole, axis: Axis, index: number) =>
        point.role === "grid"
            ? axis.values[point.at[index]!]!
            : point.role === "side" && point.axis === index
              ? point.value
              : axis.value;
    const rows = points
        .map((point, run) => ({ point, run, record: sweep.records.get(run) }))
        .filter((one) => one.record && one.point.role !== "side")
        .sort((a, b) => {
            const by = axes.map((axis, index) => on(a.point, axis, index) - on(b.point, axis, index));
            return by.find((one) => one !== 0) ?? 0;
        });
    return (
        <div className="ff-sweep-table">
            <table className="ff-fit-table">
                <thead>
                    <tr>
                        {axes.map((axis) => (
                            <th key={axis.key}>
                                {axisName(axis)} ({shownUnit(axis, units) || "–"})
                            </th>
                        ))}
                        <th>{y.unit ? `${y.label} (${y.unit})` : y.label}</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(({ point, run, record }) => {
                        const value = valueOf(run);
                        return (
                            <tr key={run} aria-selected={run === picked} onClick={() => onPick(run)}>
                                {axes.map((axis, index) => (
                                    <td key={axis.key}>
                                        {index === 0 ? (
                                            <button type="button" className="ff-row-pick" onClick={() => onPick(run)}>
                                                {brief(shownValue(axis, on(point, axis, index), units), 6)}
                                            </button>
                                        ) : (
                                            brief(shownValue(axis, on(point, axis, index), units), 6)
                                        )}
                                        {index === 0 && point.role === "base" && <span className="muted"> now</span>}
                                    </td>
                                ))}
                                <td>{record!.failed ? "Failed" : value === null ? "—" : brief(value, 6)}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

/** A run clicked on: its settings, what it came to, part by part, and why it failed or ended early. */
function PickedRun({
    sweep,
    results,
    point,
    plotted,
    read,
    units,
    readOnly,
    used,
    onPlot,
    onUse,
    onClose,
}: {
    sweep: Sweep;
    results: Result[];
    point: number;
    plotted: string | null;
    read: Read;
    units: NetworkUnits;
    readOnly: boolean;
    used: Network | null; // the network with its settings; null: one's gone
    onPlot: (key: string) => void;
    onUse: (network: Network) => void;
    onClose: () => void;
}) {
    const record = sweep.records.get(point);
    if (!record) {
        return null;
    }
    const why = readOnly
        ? "Someone else is editing this network"
        : used === null
          ? "A setting it swept isn't in the network any more"
          : undefined;
    const ended =
        record.stopped &&
        `Ended early, at ${brief(record.stopped.at)} s (${sweep.setup.parts[record.stopped.part]?.name ?? "an abort"}).`;
    return (
        <section className="ff-sweep-run" aria-label="Run">
            <header>
                <h3>{pointWords(sweep.setup, sweep.setup.points[point]!, units)}</h3>
                <button
                    type="button"
                    className="button-small"
                    disabled={why !== undefined}
                    title={why}
                    onClick={() => used && onUse(used)}
                >
                    Use these settings
                </button>
                <button type="button" className="button-small" aria-label="Close the run" onClick={onClose}>
                    ✕
                </button>
            </header>
            {record.failed && <p className="ff-field-problem">{record.failed}</p>}
            {ended && <p>{ended}</p>}
            {record.notes.length > 0 && (
                <ul className="ff-history-notes">
                    {record.notes.map((one) => (
                        <li key={one}>{one}</li>
                    ))}
                </ul>
            )}
            {!record.failed && (
                <div className="ff-sweep-table">
                    <table className="ff-fit-table">
                        <thead>
                            <tr>
                                <th>Result</th>
                                <th>{sweep.mode === "steady" ? "Value" : READS[read]}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {results
                                .filter((one) => one.main || one.key === plotted)
                                .map((one) => {
                                    const value = readingOf(sweep, point, one.key, read);
                                    return (
                                        <tr key={one.key} aria-selected={one.key === plotted}>
                                            <td>
                                                <button
                                                    type="button"
                                                    className="ff-row-pick"
                                                    title="Plot it"
                                                    onClick={() => onPlot(one.key)}
                                                >
                                                    {one.name}
                                                </button>
                                            </td>
                                            <td>
                                                {value === null
                                                    ? "—"
                                                    : `${brief(toShown(one.output.quantity, value, units), 5)} ${unitLabel(one.output.quantity, units)}`}
                                            </td>
                                        </tr>
                                    );
                                })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

function Sensitivity({
    sweep,
    result,
    read,
    units,
    table,
    selection,
    onSelect,
}: Omit<View, "picked" | "onPick"> & {
    table: boolean;
    selection: ReadonlySet<string>;
    onSelect: (part: string) => void;
}) {
    const { axes, points } = sweep.setup;
    const { slopes, failed } = slopesOf(sweep, result.key, read);
    const here = readingOf(
        sweep,
        points.findIndex((one) => one.role === "base"),
        result.key,
        read,
    );
    const quantity = result.output.quantity;
    const y = shownIn({ sweep, result, read, units }).y;
    // Ranked by their share of the result; where it's 0, which has none, by how far 1% of each moves it.
    const moved = (one: Slope) => one.slope * axes[one.axis]!.value * 0.01;
    const most = Math.max(0, ...slopes.map((one) => Math.abs(moved(one))));
    const does = (one: Slope) =>
        one.share !== null ? Math.abs(one.share) > NO_EFFECT : Math.abs(moved(one)) > NO_EFFECT * most;
    const ranked = slopes.filter(does).sort((a, b) => Math.abs(moved(b)) - Math.abs(moved(a)));
    const none = slopes.filter((one) => !does(one));
    const lit = (axis: Axis) => selection.has(axis.part);
    const signed = (value: number) => `${value > 0 ? "+" : ""}${differenceText(quantity, value, units)}`;
    const curved = (one: Slope): ReactNode =>
        one.curved && (
            <span
                className="ff-curved"
                title="It bends here: going up and going down differ by more than a quarter. This is their average"
            >
                {" "}
                bends
            </span>
        );
    return (
        <>
            <p className="ff-map-title">
                {y.label} for +1% of each setting
                {here !== null && (
                    <span className="muted">
                        {" "}
                        · now {brief(toShown(quantity, here, units), 5)} {y.unit}
                    </span>
                )}
            </p>
            {ranked.length === 0 && (
                <p className="muted">{sweep.state === "running" ? "Running…" : "Nothing moves it."}</p>
            )}
            {table ? (
                <table className="ff-fit-table">
                    <thead>
                        <tr>
                            <th>Setting</th>
                            <th>Now</th>
                            <th>+1% of it moves it</th>
                            <th>By</th>
                        </tr>
                    </thead>
                    <tbody>
                        {ranked.map((one) => {
                            const axis = axes[one.axis]!;
                            return (
                                <tr key={axis.key} aria-selected={lit(axis)} onClick={() => onSelect(axis.part)}>
                                    <td>
                                        <button
                                            type="button"
                                            className="ff-row-pick"
                                            onClick={() => onSelect(axis.part)}
                                        >
                                            {axisName(axis)}
                                        </button>
                                    </td>
                                    <td>{settingText(axis, axis.value, units)}</td>
                                    <td>
                                        {one.share === null
                                            ? "—"
                                            : `${one.share > 0 ? "+" : ""}${brief(one.share, 3)}%`}
                                        {curved(one)}
                                    </td>
                                    <td>{signed(moved(one))}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            ) : (
                ranked.length > 0 && (
                    <BarPlot
                        name={`${y.label} for 1% more of each setting`}
                        onPick={(id) => onSelect(axes.find((one) => one.key === id)!.part)}
                        bars={ranked.map((one) => {
                            const axis = axes[one.axis]!;
                            const more = settingText(axis, axis.value * 1.01, units, 6);
                            return {
                                id: axis.key,
                                label: axisName(axis),
                                value: one.share ?? (moved(one) / most) * 100,
                                note: curved(one),
                                tip: `${settingText(axis, axis.value, units, 6)} to ${more}: ${signed(moved(one))}`,
                                lit: lit(axis),
                                text: one.share === null ? signed(moved(one)) : undefined,
                            };
                        })}
                    />
                )
            )}
            {none.length > 0 && (
                <p className="ff-sweep-none">
                    <strong>No effect:</strong> {none.map((one) => axisName(axes[one.axis]!)).join(", ")}
                </p>
            )}
            {[...failed].map(([axis, reason]) => (
                <p key={axis} className="ff-field-problem">
                    {axisName(axes[axis]!)}: {reason}
                </p>
            ))}
        </>
    );
}
