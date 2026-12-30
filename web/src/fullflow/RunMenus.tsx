import { useEffect, useMemo, useState } from "react";
import { Link } from "../router";
import { Dialog, Notice, usePopover } from "../components";
import { MenuHelp } from "../MenuHelp";
import { FolderChooser, type BrowseFolder, type BrowseItem } from "../FolderBrowser";
import type { Assumptions, RunRecord } from "./api";
import { yorg, type YorgFolder, type YorgTest } from "./inputs";
import { knobAt } from "./Fit";
import { channelName, outputsOf, type RunAs } from "./runs";
import type { PartKind } from "../systemModels";
import { partById, partsOf, type Network, type NetworkUnits } from "./network";
import { spread } from "./segments";
import { differenceText, shownText, unitLabel } from "./units";

// The header's run menus. Run opens a dropdown: "Overwrite last run file" (over the last run of its mode) or "Run in
// new Yorg file" (steady: "New file", as a steady run is kept in the network, never in Yorg). Its options are grayed
// while anything keeps it from running: a red dot (a part underdefined) or an orange one (Yorg not set: no Yorg path,
// for a transient run, or a part's Yorg channel), on Run as on the parts. History lists the network's runs. Only
// FullFlow's analysts run (Admin > Vault Access), as runs take the server's time: for anyone else Run is grayed.

/** What keeps a run from starting: red, a part underdefined; orange, Yorg not set. Each says why, or null. */
export interface RunBlocks {
    red: string | null;
    orange: string | null;
}

const PLAY = (
    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
        <path d="M5 3.5v9l7.5-4.5z" fill="currentColor" />
    </svg>
);
/** Why Run (and Fit to Data) is grayed for anyone who isn't one of FullFlow's analysts. */
export const ANALYSTS_ONLY = "Only analysts can run networks. Ask an admin.";

const STOP = (
    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
        <rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" />
    </svg>
);

export function RunMenu({
    analyst,
    mode,
    running,
    starting,
    blocks,
    hasLast,
    onRun,
    onStop,
}: {
    analyst: boolean; // one of FullFlow's analysts, who alone run
    mode: "steady" | "transient";
    running: boolean;
    starting: boolean;
    blocks: RunBlocks;
    hasLast: boolean; // a run of this mode to overwrite
    onRun: (as: RunAs) => void;
    onStop: () => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    if (running) {
        return (
            <button type="button" className="ff-menu-button ff-run button-primary" onClick={onStop}>
                {STOP} Stop
            </button>
        );
    }
    if (!analyst) {
        // Grayed, saying why: a disabled button shows no tooltip of its own in every browser, so its wrapper does.
        return (
            <span className="ff-run-locked" title={ANALYSTS_ONLY}>
                <button type="button" className="ff-menu-button ff-run button-primary" disabled>
                    {PLAY} Run
                </button>
            </span>
        );
    }
    const blocked = blocks.red ?? blocks.orange;
    const pick = (as: RunAs) => {
        setOpen(false);
        onRun(as);
    };
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="ff-menu-button ff-run button-primary"
                aria-haspopup="menu"
                aria-expanded={open}
                disabled={starting}
                title={blocked ?? undefined}
                onClick={() => setOpen(!open)}
            >
                {PLAY} Run
                {(blocks.red || blocks.orange) && (
                    <span className="ff-run-dots" aria-hidden="true">
                        {blocks.red && <span className="ff-dot ff-dot-red" />}
                        {blocks.orange && <span className="ff-dot ff-dot-orange" />}
                    </span>
                )}
            </button>
            {open && (
                <div className="menu ff-run-menu" role="menu" aria-label="Run">
                    <div className="menu-top-row">
                        <button
                            type="button"
                            role="menuitem"
                            className="menu-item"
                            disabled={blocked !== null || !hasLast}
                            title={blocked ?? (hasLast ? undefined : `There's no ${mode} run to overwrite yet`)}
                            onClick={() => pick("overwrite")}
                        >
                            Overwrite last run file
                        </button>
                        <MenuHelp
                            label="Run"
                            title="Run"
                            bullets={[
                                "Overwrite replaces the last run of the same mode (Steady or Transient).",
                                "New file creates a new History entry (and Yorg test for Transient runs).",
                                "Red dot: a part is incomplete or invalid; orange dot: Yorg path or channel unset.",
                                "Transient runs plot live in Yorg beside the network.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    </div>
                    <button
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        disabled={blocked !== null}
                        title={blocked ?? undefined}
                        onClick={() => pick("new")}
                    >
                        {mode === "steady" ? "New file" : "Run in new Yorg file"}
                    </button>
                    {blocks.red && (
                        <p className="ff-run-why">
                            <span className="ff-dot ff-dot-red" aria-hidden="true" /> {blocks.red}
                        </p>
                    )}
                    {blocks.orange && (
                        <p className="ff-run-why">
                            <span className="ff-dot ff-dot-orange" aria-hidden="true" /> {blocks.orange}
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}

const when = (iso: string) =>
    new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** How a run ran, in a few words: "Transient, 2 s at 0.01 s, residual 1e-6". */
export const runWords = (run: Pick<RunRecord, "mode" | "length" | "dt" | "rtol">) =>
    run.mode === "steady"
        ? `Steady, residual ${run.rtol.toExponential()}`
        : `Transient, ${run.length} s at ${run.dt} s, residual ${run.rtol.toExponential()}`;

/** The header's History: the network's runs, the last first, each with how it ran and where its results are (a steady
 * run's are shown beside the parts with Show; a transient run's Yorg test opens in Yorg). */
/** Every value a steady run kept, part by part, in the network's units: its outputs (P, T, ṁ beside the parts) and the
 * rest a run works out. */
function SteadyValues({
    run,
    network,
    kinds,
}: {
    run: RunRecord;
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
}) {
    const parts = partsOf(spread(network)).flatMap((part) => {
        const rows = outputsOf(kinds.get(part.type)).flatMap((output) => {
            const value = run.values[`${part.id}.${output.key}`];
            if (typeof value !== "number") {
                return [];
            }
            const unit = unitLabel(output.quantity, network.units);
            return [
                {
                    label: channelName(part, output).slice(part.name.length + 3),
                    value: shownText(output.quantity, value, network.units),
                    unit,
                },
            ];
        });
        return rows.length > 0 ? [{ id: part.id, name: part.name, rows }] : [];
    });
    if (parts.length === 0) {
        return <p className="muted ff-small">No values kept for the parts there are now.</p>;
    }
    return (
        <table className="ff-values" aria-label={`Run ${run.number}'s values`}>
            {parts.map((part) => (
                <tbody key={part.id}>
                    <tr>
                        <th colSpan={2} scope="colgroup">
                            {part.name}
                        </th>
                    </tr>
                    {part.rows.map((row) => (
                        <tr key={row.label}>
                            <td>{row.label}</td>
                            <td className="ff-values-value">
                                {row.value} {row.unit}
                            </td>
                        </tr>
                    ))}
                </tbody>
            ))}
        </table>
    );
}

/** A time in a run, short: 6.4 ms, or 1.25 s. */
const time = (seconds: number) =>
    seconds < 1 ? `${Number((seconds * 1e3).toPrecision(3))} ms` : `${Number(seconds.toPrecision(4))} s`;
/** A pressure in a run's peaks, short, as a table of them has little room. */
const peakText = (value: number, units: NetworkUnits) =>
    String(Number(Number(shownText("pressure", value, units)).toPrecision(4)));

/** What a run found (its anchors' knobs, where they held them; a fit's knobs) and how far it was from each channel
 * it's measured by; Apply sets what it found (one change, to undo at once), each marked Fitted. */
function RunFound({
    run,
    network,
    kinds,
    readOnly,
    onApply,
}: {
    run: RunRecord;
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    readOnly: boolean;
    onApply: (run: RunRecord) => void;
}) {
    const found = (run.details.found ?? []).flatMap((one) => {
        const { part, setting } = knobAt(network, kinds, one);
        if (!part || !setting) {
            return [];
        }
        const shown = (value: number | null) =>
            value === null
                ? "never matched"
                : `${shownText(setting.quantity, value, network.units)} ${unitLabel(setting.quantity, network.units)}`.trim();
        return [
            {
                key: `${one.part}.${one.key}`,
                name: `${part.name} · ${setting.label}`,
                value: shown(one.value),
                was: one.start === null ? null : shown(one.start),
                usable: one.value !== null,
            },
        ];
    });
    const errors = (run.details.errors ?? []).map((one) => {
        const [partId = "", link = ""] = one.key.split(".", 2);
        const part = partById(spread(network), partId);
        const quantity = part && kinds.get(part.type)?.links.find((each) => each.key === link)?.quantity;
        const said = (value: number | null) =>
            value === null
                ? "—"
                : quantity
                  ? differenceText(quantity, value, network.units)
                  : String(Number(value.toPrecision(3)));
        return {
            name: one.name.replace(" (measured)", ""),
            rms: said(one.rms),
            before: one.rms_start === null ? null : said(one.rms_start),
        };
    });
    const peaks = run.details.peaks ?? [];
    const stopped = run.details.stopped;
    if (found.length === 0 && errors.length === 0 && peaks.length === 0 && !stopped) {
        return null;
    }
    return (
        <div className="ff-history-found">
            {stopped && (
                <p className="ff-small">
                    Stopped at {time(stopped.at)}
                    {stopped.why === "sequence" ? `, by a sequence that reads ${stopped.name}.` : `: ${stopped.name}`}
                    {stopped.why === "freezing"
                        ? " got as cold as its fluid freezes."
                        : stopped.why === "emptied"
                          ? " ran out of its liquid or its gas."
                          : stopped.why === "sequence"
                            ? ""
                            : "'s liquid fell to its boiling pressure."}
                </p>
            )}
            {peaks.length > 0 && (
                <div className="ff-peaks">
                    <table
                        className="ff-values"
                        aria-label={`Highest and lowest liquid pressures in run ${run.number}`}
                        title="At any time step of the run: a plot keeps fewer, so it can miss a spike's top"
                    >
                        <thead>
                            <tr>
                                <th scope="col">Pressure ({unitLabel("pressure", network.units)})</th>
                                <th scope="col">Highest</th>
                                <th scope="col">Lowest</th>
                            </tr>
                        </thead>
                        <tbody>
                            {peaks.map((one) => (
                                <tr key={one.part}>
                                    <td>{partById(spread(network), one.part)?.name ?? one.name}</td>
                                    <td className="ff-values-value">
                                        {peakText(one.high, network.units)}{" "}
                                        <span className="muted">at {time(one.high_at)}</span>
                                    </td>
                                    <td className="ff-values-value">
                                        {peakText(one.low, network.units)}{" "}
                                        <span className="muted">at {time(one.low_at)}</span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {found.length > 0 && (
                <>
                    <table className="ff-values" aria-label={`What run ${run.number} found`}>
                        <tbody>
                            {found.map((one) => (
                                <tr key={one.key}>
                                    <td>{one.name}</td>
                                    <td className="ff-values-value">
                                        {one.was !== null && <span className="muted">{one.was} → </span>}
                                        {one.value}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <button
                        type="button"
                        className="button-small"
                        disabled={readOnly || !found.some((one) => one.usable)}
                        title="Set what it found, marked Fitted (one undo)"
                        onClick={() => onApply(run)}
                    >
                        Apply
                    </button>
                </>
            )}
            {errors.length > 0 && (
                <table className="ff-values" aria-label={`How far run ${run.number} was from the test`}>
                    <tbody>
                        <tr>
                            <th colSpan={2} scope="colgroup">
                                Off from {run.test_name || "the test"} by (RMS)
                            </th>
                        </tr>
                        {errors.map((one) => (
                            <tr key={one.name}>
                                <td>{one.name}</td>
                                <td className="ff-values-value">
                                    {one.before !== null && <span className="muted">{one.before} → </span>}
                                    {one.rms}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}

/** What a run took for granted (server: fullflow/assumptions.py), in a list: each setting nobody set, at the default it
 * ran at, and what the model leaves out or simplifies, by what it's about. */
export function AssumptionsDialog({
    of,
    assumptions,
    network,
    kinds,
    onClose,
}: {
    of: string; // whose: "run 3"
    assumptions: Assumptions;
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    onClose: () => void;
}) {
    const settings = [...kinds.values()].flatMap((kind) => kind.settings);
    const drawn = spread(network); // a segmentized node's lines are in the network only as it's run
    const defaults = assumptions.defaults.map((one) => {
        // By its part's type; one deleted (or changed) since, by any part's setting of that key.
        const kind = kinds.get(partById(drawn, one.part)?.type ?? "");
        const setting =
            kind?.settings.find((each) => each.key === one.key) ?? settings.find((each) => each.key === one.key);
        const value =
            typeof one.value === "string"
                ? (setting?.choice_labels[setting.choices.indexOf(one.value)] ?? one.value)
                : setting
                  ? `${shownText(setting.quantity, one.value, network.units)} ${unitLabel(setting.quantity, network.units)}`.trim()
                  : String(one.value);
        return { id: `${one.part}.${one.key}`, name: `${one.name} · ${setting?.label ?? one.key}`, value };
    });
    const about = [...new Set(assumptions.model.map((one) => one.about))];
    return (
        <Dialog
            title={`What ${of} assumed`}
            cancel="Close"
            onCancel={onClose}
            tall
            help={
                <MenuHelp
                    label="Assumptions"
                    title="Run assumptions"
                    bullets={[
                        "Lists every setting left at its default value for this run.",
                        "Summarizes modeling simplifications, phase limits, and warnings.",
                        "Always check this before comparing results against hardware tests.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <div className="ff-assumptions">
                <section aria-label="Settings left at their defaults">
                    <h3>Settings left at their defaults</h3>
                    {defaults.length === 0 ? (
                        <p className="muted">None: every setting this run read was set.</p>
                    ) : (
                        <table className="ff-values">
                            <tbody>
                                {defaults.map((one) => (
                                    <tr key={one.id}>
                                        <td>{one.name}</td>
                                        <td className="ff-values-value">{one.value}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </section>
                {about.map((topic) => (
                    <section key={topic} aria-label={topic}>
                        <h3>{topic}</h3>
                        <ul>
                            {assumptions.model
                                .filter((one) => one.about === topic)
                                .map((one) => (
                                    <li key={one.text}>{one.text}</li>
                                ))}
                        </ul>
                    </section>
                ))}
            </div>
        </Dialog>
    );
}

export function HistoryMenu({
    history,
    shown,
    onShow,
    network,
    kinds,
    readOnly,
    onApply,
    onDelete,
}: {
    history: readonly RunRecord[] | null;
    shown: number | null; // the steady run whose values are beside the parts
    onShow: (run: RunRecord) => void;
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    readOnly: boolean;
    onApply: (run: RunRecord) => void; // what it found, set
    onDelete: (run: RunRecord) => void; // asked to be deleted
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [listed, setListed] = useState<number | null>(null); // the steady run whose every value is listed
    const [assumed, setAssumed] = useState<RunRecord | null>(null); // the run whose assumptions are listed
    const historyHelp = (
        <MenuHelp
            label="History"
            title="Run history"
            bullets={[
                "Lists past runs newest first with mode, step, residual, and revision.",
                "Steady runs show P, T, and mass flow on the canvas (All values opens the table).",
                "Transient runs link to their Yorg test file.",
                "Assumptions lists every default and simplification that run used.",
                "Click × to delete a run (and its Yorg test, except shared example tests).",
            ]}
            moreTo="/fullflow/help"
        />
    );
    return (
        <div className="popover" ref={within}>
            {assumed?.details.assumptions && (
                <AssumptionsDialog
                    of={`run ${assumed.number}`}
                    assumptions={assumed.details.assumptions}
                    network={network}
                    kinds={kinds}
                    onClose={() => setAssumed(null)}
                />
            )}
            <button
                type="button"
                className="ff-menu-button"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                History
            </button>
            {open && (
                <div className="menu ff-history" role="dialog" aria-label="Run history">
                    {history === null ? (
                        <div className="menu-top-row">
                            <p className="muted ff-small ff-history-empty">Loading…</p>
                            {historyHelp}
                        </div>
                    ) : history.length === 0 ? (
                        <div className="menu-top-row">
                            <p className="muted ff-small ff-history-empty">No runs yet</p>
                            {historyHelp}
                        </div>
                    ) : (
                        <ol className="ff-history-list">
                            {history.map((run, index) => (
                                <li key={run.number} className="ff-history-run">
                                    <div className="ff-history-head">
                                        <strong>
                                            Run {run.number}
                                            {run.method === "fit" ? " · fit" : ""}
                                        </strong>
                                        <span className="muted">
                                            {when(run.ran_at)}
                                            {run.ran_by ? ` · ${run.ran_by.name}` : ""}
                                        </span>
                                        <button
                                            type="button"
                                            className="ff-history-delete"
                                            disabled={readOnly}
                                            aria-label={`Delete run ${run.number}`}
                                            title="Delete this run, and its Yorg test"
                                            onClick={() => {
                                                setOpen(false);
                                                onDelete(run);
                                            }}
                                        >
                                            ×
                                        </button>
                                        {index === 0 && historyHelp}
                                    </div>
                                    <div className="muted ff-small">
                                        {runWords(run)} · revision {run.revision}
                                        {run.test_name ? ` · ${run.test_name}` : ""}
                                        {run.overwrites > 0
                                            ? ` · run over ${run.overwrites} time${run.overwrites === 1 ? "" : "s"}`
                                            : ""}
                                    </div>
                                    <div className="ff-history-where">
                                        {run.mode === "steady" ? (
                                            <>
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    aria-pressed={shown === run.number}
                                                    onClick={() => onShow(run)}
                                                >
                                                    {shown === run.number
                                                        ? "Shown beside the parts"
                                                        : "Show its values"}
                                                </button>{" "}
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    aria-expanded={listed === run.number}
                                                    onClick={() => setListed(listed === run.number ? null : run.number)}
                                                >
                                                    All values
                                                </button>
                                                {listed === run.number && (
                                                    <SteadyValues run={run} network={network} kinds={kinds} />
                                                )}
                                            </>
                                        ) : run.yorg_dataset_id !== null ? (
                                            <Link to={`/yorg/datasets/${run.yorg_dataset_id}`}>{run.yorg_name}</Link>
                                        ) : (
                                            <span className="muted">No Yorg test</span>
                                        )}{" "}
                                        <button
                                            type="button"
                                            className="button-small"
                                            disabled={!run.details.assumptions}
                                            title={
                                                run.details.assumptions
                                                    ? "What this run took for granted: settings left at their defaults, and what the model leaves out"
                                                    : "Run before assumptions were kept: run it again to list them"
                                            }
                                            onClick={() => {
                                                setOpen(false);
                                                setAssumed(run);
                                            }}
                                        >
                                            Assumptions
                                        </button>
                                    </div>
                                    {run.notes.length > 0 && (
                                        <ul className="ff-history-notes" aria-label={`What run ${run.number} says`}>
                                            {run.notes.map((note, index) => (
                                                <li key={index}>{note}</li>
                                            ))}
                                        </ul>
                                    )}
                                    <RunFound
                                        run={run}
                                        network={network}
                                        kinds={kinds}
                                        readOnly={readOnly}
                                        onApply={onApply}
                                    />
                                </li>
                            ))}
                        </ol>
                    )}
                </div>
            )}
        </div>
    );
}

/** Deleting a run, asked first: its Yorg test (if it wrote one) is deleted in Yorg too, where it can be restored. */
export function DeleteRunDialog({
    run,
    onDelete,
    onDone,
}: {
    run: RunRecord;
    onDelete: (run: RunRecord) => Promise<void>;
    onDone: () => void;
}) {
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    return (
        <Dialog
            title={`Delete run ${run.number}?`}
            confirm="Delete"
            danger
            busy={busy}
            onCancel={onDone}
            onConfirm={() => {
                setBusy(true);
                onDelete(run).then(onDone, (error: unknown) => {
                    setBusy(false);
                    setProblem(error instanceof Error ? error.message : String(error));
                });
            }}
            help={
                <MenuHelp
                    label="Delete run"
                    title="Deleting a run"
                    bullets={[
                        "Removes the run record from this network's History.",
                        "Regular transient runs also move their test to Yorg's trash (restorable there).",
                        "Shared example run tests stay in Yorg for other copies.",
                    ]}
                />
            }
        >
            <p>
                {run.yorg_dataset_id !== null && run.details.example
                    ? `It goes from the history. Its Yorg test, ${run.yorg_name}, stays: every network made from the example has it.`
                    : run.yorg_dataset_id !== null
                      ? `It goes from the history, and its Yorg test, ${run.yorg_name}, is deleted in Yorg.`
                      : "It goes from the history."}
            </p>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}

/**
 * Export > Set Yorg path: the Yorg folder a network's transient runs are written to, as tests, chosen from Yorg's
 * folders (read through Yorg's API), or a new one made there. A run's folder is a folder, not Yorg's top.
 */
export function YorgPathDialog({
    folder,
    onSet,
    onCancel,
}: {
    folder: number | null;
    onSet: (folder: number | null) => Promise<void>;
    onCancel: () => void;
}) {
    const [folders, setFolders] = useState<YorgFolder[] | null>(null);
    const [tests, setTests] = useState<YorgTest[]>([]);
    const [picked, setPicked] = useState<string | null>(folder === null ? null : String(folder));
    const [problem, setProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        let current = true;
        Promise.all([yorg.folders(), yorg.tests()]).then(
            ([found, listed]) => {
                if (current) {
                    setFolders(found);
                    setTests(listed.filter((one) => !one.deleted_at));
                }
            },
            (error: unknown) => current && setProblem(error instanceof Error ? error.message : String(error)),
        );
        return () => {
            current = false;
        };
    }, []);
    const browse: BrowseFolder[] = useMemo(
        () =>
            (folders ?? []).map((one) => ({
                key: String(one.id),
                parent: one.parent_id === null ? null : String(one.parent_id),
                name: one.name,
            })),
        [folders],
    );
    const items: BrowseItem[] = useMemo(
        () =>
            tests.map((one) => ({
                key: String(one.id),
                name: one.name,
                folder: one.folder_id == null ? null : String(one.folder_id),
            })),
        [tests],
    );
    const save = async (value: number | null) => {
        setBusy(true);
        setProblem(null);
        try {
            await onSet(value);
        } catch (error) {
            setProblem(error instanceof Error ? error.message : String(error));
            setBusy(false);
        }
    };
    return (
        <Dialog
            title="Set Yorg path"
            confirm="Set"
            busy={busy}
            disabled={picked === null || folders === null}
            onCancel={onCancel}
            onConfirm={() => void save(Number(picked))}
            help={
                <MenuHelp
                    label="Set Yorg path"
                    title="Yorg output folder"
                    bullets={[
                        "Transient runs save each result here as a Yorg test file.",
                        "Select or create a folder—runs cannot be saved at Yorg's top level.",
                        "Steady runs stay in History and do not write to Yorg.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <p className="muted">
                Each transient run is written to this Yorg folder as a test, named for the network and the run. Steady
                runs are kept in the network&apos;s history, not in Yorg.
            </p>
            {folders === null ? (
                !problem && <p className="muted">Reading Yorg&apos;s folders…</p>
            ) : (
                <div className="field">
                    <FolderChooser
                        label="Yorg folder"
                        top="Datasets"
                        folders={browse}
                        items={items}
                        value={picked}
                        onChange={setPicked}
                        onNewFolder={async (parent, name) => {
                            const made = await yorg.addFolder(name, parent === null ? null : Number(parent));
                            setFolders((now) => [...(now ?? []), made]);
                            return String(made.id);
                        }}
                    />
                    {picked === null && (
                        <span className="muted ff-small">Pick a folder: runs don&apos;t go at the top.</span>
                    )}
                </div>
            )}
            {folder !== null && (
                <button type="button" className="button-small" disabled={busy} onClick={() => void save(null)}>
                    Clear the Yorg path
                </button>
            )}
            {problem && <p className="ff-field-problem">{problem}</p>}
        </Dialog>
    );
}
