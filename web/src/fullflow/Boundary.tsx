import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dialog, usePopover } from "../components";
import { MenuHelp } from "../MenuHelp";
import { ItemPicker, type BrowseFolder, type BrowseItem } from "../FolderBrowser";
import { formatDate } from "../format";
import type { PartKind } from "../systemModels";
import { ChannelViewer, type Samples } from "./ChannelViewer";
import {
    inputName,
    readCsv,
    yorg,
    yorgT0,
    type Followed,
    type YorgFolder,
    type YorgTest,
    type YorgTestDetail,
} from "./inputs";
import { MOST_ROWS, type BoundaryInput, type NetworkUnits, type Values } from "./network";
import { shownText, typedValue, unitLabel } from "./units";

// A value a part follows (a boundary node's pressure or temperature, a valve's position): a constant typed in its box,
// with a dropdown arrow at its right to upload a CSV file or link a Yorg test's channel instead. + under it adds a row,
// and with a second row a time column on its left: the value ramps between rows. Hovering a row's cell under the arrow
// shows a trash can, which takes the row out; one row left is a constant again.

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A cell of a table: changes what it's for when it's left or Enter is pressed (Escape: back as it was). */
function Cell({
    label,
    value,
    disabled,
    problemOf,
    onCommit,
}: {
    label: string;
    value: string;
    disabled: boolean;
    problemOf: (typed: string) => string | null;
    onCommit: (typed: string) => void;
}) {
    const [typed, setTyped] = useState(value);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        setTyped(value);
        setProblem(null);
    }, [value]);
    return (
        <input
            aria-label={label}
            value={typed}
            disabled={disabled}
            aria-invalid={problem !== null}
            title={problem ?? undefined}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={() => {
                if (typed === value) {
                    setProblem(null);
                    return;
                }
                const wrong = problemOf(typed);
                setProblem(wrong);
                if (!wrong) {
                    onCommit(typed);
                }
            }}
            onKeyDown={(event) => {
                if (event.key === "Enter") {
                    event.currentTarget.blur();
                } else if (event.key === "Escape") {
                    setTyped(value);
                    setProblem(null);
                }
            }}
        />
    );
}

const TRASH = (
    <svg
        viewBox="0 0 16 16"
        width={14}
        height={14}
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
    >
        <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4" strokeLinecap="round" />
    </svg>
);

/** The picked test config, as a boundary linked to Yorg reads it: its test, from its start, following a channel. */
export interface FollowedTest {
    name: string; // the config's
    dataset: number;
    test: string;
    start: number;
    channel: string | undefined; // the one it follows in this test, if it isn't the one it was linked to
}

export function BoundaryField({
    followed,
    settings,
    kind,
    input: kept,
    units,
    length,
    disabled,
    test,
    onConstant,
    onInput,
    onFollow,
    blank = false,
    mark,
}: {
    followed: Followed;
    settings: Values;
    kind: PartKind;
    input: BoundaryInput | undefined;
    units: NetworkUnits;
    length: number; // the run's, from its Properties: how much of a channel it reads
    disabled: boolean;
    test?: FollowedTest; // with a test config picked, a Yorg channel is read from its test
    onConstant: (value: number | undefined) => void; // its setting (in SI), or back to its default
    onInput: (input: BoundaryInput | null, constant?: number) => void; // constant: its setting, with it let go
    onFollow?: (channel: string) => void; // the channel it follows in the picked test config
    blank?: boolean; // shown empty while it's not set (a fluid node's: no default, red until it's typed)
    mark?: ReactNode; // after its name: the dot of a value linked to Piper
}) {
    const input: BoundaryInput | undefined =
        kept?.source === "yorg" && test
            ? {
                  ...kept,
                  dataset: test.dataset,
                  test: test.test,
                  channel: test.channel ?? kept.channel,
                  start: test.start,
              }
            : kept;
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [problem, setProblem] = useState<string | null>(null);
    const [linking, setLinking] = useState(false);
    const file = useRef<HTMLInputElement>(null);
    const { quantity, label } = followed;
    const setting = kind.settings.find((one) => one.key === followed.setting);
    const constant = Number(settings[followed.setting] ?? setting?.default ?? 0);
    const unit = unitLabel(quantity, units);
    const valueProblem = (typed: string) => {
        const read = typedValue(quantity, typed, units);
        if (read === null) {
            return "That isn't a number";
        }
        if (setting?.minimum != null && read < setting.minimum * (1 - 1e-9)) {
            return `At least ${shownText(quantity, setting.minimum, units)} ${unit}`.trim();
        }
        if (setting?.maximum != null && read > setting.maximum * (1 + 1e-9)) {
            return `At most ${shownText(quantity, setting.maximum, units)} ${unit}`.trim();
        }
        return null;
    };
    const timeProblem = (typed: string) =>
        Number.isFinite(Number(typed)) && typed.trim() !== "" ? null : "Not a time";
    const rows: [number, number][] = input?.source === "table" ? input.rows : [[0, constant]];
    const table = input?.source === "table" && rows.length > 1;
    const empty = blank && !input && settings[followed.setting] === undefined;

    const setRows = (next: [number, number][]) => {
        setProblem(null);
        if (next.length <= 1) {
            onInput(null, next[0]?.[1] ?? constant);
        } else {
            onInput({ source: "table", rows: next });
        }
    };
    const setRow = (index: number, row: [number, number]) => {
        const next = rows.map((one, at) => (at === index ? row : one));
        if (next.some((one, at) => at > 0 && one[0] < next[at - 1]![0])) {
            setProblem("Times have to go up, row by row");
            return;
        }
        if (next.length === 1) {
            onConstant(row[1]);
        } else {
            setRows(next);
        }
    };
    const add = () => {
        const last = rows.at(-1)!;
        if (rows.length >= MOST_ROWS) {
            return;
        }
        setRows([...rows, [Number((last[0] + Math.max(length / 10, 0.1)).toPrecision(12)), last[1]]]);
    };

    async function upload(chosen: File) {
        const read = readCsv(await chosen.text(), quantity, units);
        if ("problem" in read) {
            setProblem(`${chosen.name}: ${read.problem}`);
            return;
        }
        setProblem(null);
        onInput({ source: "csv", file: chosen.name, rows: read.rows });
    }

    const arrow = (
        <div className="popover ff-bound-menu" ref={within}>
            <button
                type="button"
                className="ff-bound-arrow"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={`${label}: a value over time`}
                title="Upload a CSV file, or link a Yorg channel"
                disabled={disabled}
                onClick={() => setOpen(!open)}
            >
                ▾
            </button>
            {open && (
                <div className="menu" role="menu" aria-label={`${label} from`}>
                    <div className="menu-top-row">
                        <button
                            type="button"
                            role="menuitem"
                            className="menu-item"
                            onClick={() => {
                                setOpen(false);
                                file.current?.click();
                            }}
                        >
                            Upload a .csv…
                        </button>
                        <MenuHelp
                            label={`${label} source`}
                            title="Values over time"
                            bullets={[
                                "Type a constant, or click + below the box to ramp linearly across rows.",
                                "Upload a .csv with two columns: time (s) and value in this field's unit.",
                                "Link a Yorg channel to follow recorded test data from its start time.",
                                "Back to a constant clears the CSV or Yorg link.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    </div>
                    <button
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        onClick={() => {
                            setOpen(false);
                            setLinking(true);
                        }}
                    >
                        Link a Yorg channel…
                    </button>
                    {input && (
                        <button
                            type="button"
                            role="menuitem"
                            className="menu-item"
                            onClick={() => {
                                setOpen(false);
                                setRows([[0, input.source === "yorg" ? constant : (input.rows[0]?.[1] ?? constant)]]);
                            }}
                        >
                            Back to a constant
                        </button>
                    )}
                </div>
            )}
        </div>
    );

    let body;
    if (input?.source === "csv" || input?.source === "yorg") {
        body = (
            <>
                <div className="ff-bound-row">
                    <span className="ff-bound-linked" title={inputName(input)}>
                        <span className="ff-bound-source">{input.source === "csv" ? "CSV" : "Yorg"}</span>
                        <span className="ff-bound-name">{inputName(input)}</span>
                        {input.source === "csv" && <span className="muted">{input.rows.length} rows</span>}
                    </span>
                    {arrow}
                </div>
                {input.source === "yorg" && test && (
                    <p className="muted ff-small ff-bound-start">
                        Starts at {input.start} s in the test, as {test.name} says
                    </p>
                )}
                {input.source === "yorg" && !test && (
                    <label className="ff-bound-start">
                        <span>Starts at</span>
                        <Cell
                            label={`${label}: where in the test the run starts (s)`}
                            value={String(input.start)}
                            disabled={disabled}
                            problemOf={timeProblem}
                            onCommit={(typed) => onInput({ ...input, start: Number(typed) })}
                        />
                        <span className="muted">s</span>
                    </label>
                )}
            </>
        );
    } else {
        body = (
            <>
                {table && (
                    <div className="ff-bound-head" aria-hidden="true">
                        <span>Time (s)</span>
                        <span>{unit ? `${label} (${unit})` : label}</span>
                    </div>
                )}
                {rows.map((row, index) => (
                    <div key={index} className={`ff-bound-row${table ? " ff-bound-table" : ""}`}>
                        {table && (
                            <Cell
                                label={`${label}: row ${index + 1}'s time (s)`}
                                value={String(row[0])}
                                disabled={disabled}
                                problemOf={timeProblem}
                                onCommit={(typed) => setRow(index, [Number(typed), row[1]])}
                            />
                        )}
                        <span className="ff-input">
                            <Cell
                                label={
                                    table ? `${label}: row ${index + 1}'s value` : `${label} (${unit || "constant"})`
                                }
                                value={empty ? "" : shownText(quantity, row[1], units)}
                                disabled={disabled}
                                problemOf={valueProblem}
                                onCommit={(typed) => setRow(index, [row[0], typedValue(quantity, typed, units)!])}
                            />
                            {!table && unit && <span className="ff-unit">{unit}</span>}
                        </span>
                        {index === 0 ? (
                            arrow
                        ) : (
                            <button
                                type="button"
                                className="ff-bound-trash"
                                aria-label={`Take out row ${index + 1} of ${label.toLowerCase()}`}
                                title="Take this row out"
                                disabled={disabled}
                                onClick={() => setRows(rows.filter((_, at) => at !== index))}
                            >
                                {TRASH}
                            </button>
                        )}
                    </div>
                ))}
                <button
                    type="button"
                    className="ff-bound-add"
                    aria-label={`Add a row to ${label.toLowerCase()}`}
                    title={table ? "Add a row" : "Add a row: the value then changes over time"}
                    disabled={disabled}
                    onClick={add}
                >
                    +
                </button>
            </>
        );
    }

    return (
        <div className={`ff-bound${input ? " ff-bound-over-time" : ""}`} title={followed.link.help || undefined}>
            <div className="ff-bound-label">
                <span>
                    {label}
                    {mark}
                </span>
                {followed.link.role === "command" && <span className="muted ff-bound-hint">0 closed · 1 open</span>}
            </div>
            {body}
            {problem && <span className="ff-field-problem">{problem}</span>}
            <input
                ref={file}
                type="file"
                accept=".csv,.txt,text/csv"
                hidden
                aria-label={`${label}: a CSV file`}
                onChange={(event) => {
                    const chosen = event.target.files?.[0];
                    event.target.value = "";
                    if (chosen) {
                        void upload(chosen).catch((error: unknown) => setProblem(message(error)));
                    }
                }}
            />
            {linking && (
                <LinkChannel
                    label={label}
                    length={length}
                    linked={input?.source === "yorg" ? input : null}
                    fixed={test}
                    onCancel={() => setLinking(false)}
                    onLink={(linked) => {
                        setLinking(false);
                        setProblem(null);
                        if (kept?.source === "yorg" && test && onFollow) {
                            onFollow(linked.channel);
                        } else {
                            onInput(linked);
                        }
                    }}
                />
            )}
        </div>
    );
}

const keyOf = (id: number | null | undefined) => (id == null ? null : String(id));

/** Linking a Yorg channel: Yorg's tests in their folders (opened at once), then one of the test's channels, and where
 * in the test the run starts (its first sample, unless it's changed). With a test config picked (fixed), the channel
 * is one of its test's, which starts where it says. Picking a test config's test (forTest), the channel is only one
 * to view, to pick the start from. */
export function LinkChannel({
    label,
    length,
    linked,
    fixed,
    forTest,
    onCancel,
    onLink,
}: {
    label: string;
    length: number; // the run's
    linked: Extract<BoundaryInput, { source: "yorg" }> | null;
    fixed?: { dataset: number; test: string; start: number; name: string };
    forTest?: string; // the test config's name
    onCancel: () => void;
    onLink: (input: Extract<BoundaryInput, { source: "yorg" }>) => void;
}) {
    const [lists, setLists] = useState<{ tests: YorgTest[]; folders: YorgFolder[] } | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [detail, setDetail] = useState<YorgTestDetail | null>(null);
    const [channel, setChannel] = useState(linked?.channel ?? "");
    const [start, setStart] = useState(linked ? String(linked.start) : "");
    const [viewing, setViewing] = useState<Samples | null>(null);
    const [loading, setLoading] = useState(false);
    const load = () => {
        setProblem(null);
        Promise.all([yorg.tests(), yorg.folders()]).then(
            ([tests, folders]) =>
                setLists({ tests: tests.filter((one) => one.status === "ready" && !one.deleted_at), folders }),
            (error: unknown) => setProblem(message(error)),
        );
    };
    const pick = (id: number) => {
        setProblem(null);
        yorg.test(id).then(
            (found) => {
                setDetail(found);
                setChannel((now) =>
                    found.channels.some((one) => one.name === now) ? now : (found.channels[0]?.name ?? ""),
                );
                setStart(String(yorgT0(found.id) ?? found.t_min ?? 0)); // the test's T0, where Yorg has one here
            },
            (error: unknown) => setProblem(message(error)),
        );
    };
    useEffect(() => {
        if (fixed) {
            yorg.test(fixed.dataset).then(
                (found) => {
                    setDetail(found);
                    setStart(String(fixed.start));
                    setChannel((now) => now || (found.channels[0]?.name ?? ""));
                },
                (error: unknown) => setProblem(message(error)),
            );
            return;
        }
        load();
        if (linked) {
            yorg.test(linked.dataset).then(setDetail, () => undefined);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once
    }, []);
    const folders = useMemo<BrowseFolder[] | null>(
        () =>
            lists?.folders.map((one) => ({ key: String(one.id), parent: keyOf(one.parent_id), name: one.name })) ??
            null,
        [lists],
    );
    const items = useMemo<BrowseItem[] | null>(
        () =>
            lists?.tests.map((one) => ({
                key: String(one.id),
                name: one.name,
                folder: keyOf(one.folder_id),
                note: formatDate(one.created_at),
            })) ?? null,
        [lists],
    );
    const startAt = Number(start);
    const ready = detail !== null && channel !== "" && start.trim() !== "" && Number.isFinite(startAt);
    const chosen = detail?.channels.find((one) => one.name === channel);
    const view = () => {
        if (!detail || !chosen) {
            return;
        }
        setLoading(true);
        setProblem(null);
        yorg.samples(detail, chosen).then(
            (samples) => {
                setLoading(false);
                setViewing(samples);
            },
            (error: unknown) => {
                setLoading(false);
                setProblem(message(error));
            },
        );
    };
    return (
        <Dialog
            title={forTest ? `The Yorg test ${forTest} is of` : `Link a Yorg channel to ${label.toLowerCase()}`}
            confirm={forTest ? "Use this test" : "Link"}
            disabled={!ready || viewing !== null}
            wide
            onCancel={onCancel}
            onConfirm={() =>
                detail && onLink({ source: "yorg", dataset: detail.id, test: detail.name, channel, start: startAt })
            }
            help={
                <MenuHelp
                    label={forTest ? "Pick Yorg test" : "Link Yorg channel"}
                    title={forTest ? "Choose a test config's test" : "Link a Yorg channel"}
                    bullets={[
                        "Pick a Yorg test from its folder tree and choose a channel.",
                        "Start time defaults to T0 (if set in Yorg) or the test's first sample.",
                        "Select from file opens a plot: scroll zooms, drag pans, click sets the start.",
                        "Gauge pressure channels (psig/barg/plain psi/bar) automatically add 1 atm.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            {viewing && detail && chosen && (
                <ChannelViewer
                    samples={viewing}
                    channel={chosen.name}
                    unit={chosen.unit}
                    t0={yorgT0(detail.id)}
                    start={ready ? startAt : (viewing.t[0] ?? 0)}
                    length={length}
                    onPick={(picked) => {
                        setStart(String(picked));
                        setViewing(null);
                    }}
                    onBack={() => setViewing(null)}
                />
            )}
            <div className="ff-link" style={viewing ? { display: "none" } : undefined}>
                {fixed && (
                    <p className="ff-small">
                        From <strong>{fixed.test}</strong>, the test {fixed.name} is of, starting at {fixed.start} s in
                        it, as it says.
                    </p>
                )}
                <div className="field" hidden={fixed !== undefined}>
                    <span>Test</span>
                    <ItemPicker
                        label="Test"
                        button={detail ? detail.name : "Choose a test from Yorg"}
                        buttonLabel={`Test: ${detail ? detail.name : "none yet"}`}
                        folders={folders}
                        items={items}
                        start={keyOf(
                            detail?.folder_id ?? lists?.tests.find((one) => one.id === linked?.dataset)?.folder_id,
                        )}
                        chosen={keyOf(detail?.id)}
                        top="Yorg"
                        findLabel="Find a test"
                        empty="No tests in it"
                        problem={problem && `Yorg's tests couldn't be listed: ${problem}`}
                        openAtFirst={!linked}
                        onPick={(key) => pick(Number(key))}
                    />
                </div>
                <label className="field">
                    <span>{forTest ? "A channel to view, to pick where the run starts" : "Channel"}</span>
                    <select value={channel} disabled={!detail} onChange={(event) => setChannel(event.target.value)}>
                        {!detail && <option value="">Choose a test first</option>}
                        {detail?.channels
                            .filter((one) => one.kind === "number" || label === "Position")
                            .map((one) => (
                                <option key={one.name} value={one.name}>
                                    {one.unit ? `${one.name} (${one.unit})` : one.name}
                                </option>
                            ))}
                    </select>
                </label>
                <div className="field" hidden={fixed !== undefined}>
                    <label htmlFor="ff-link-start">The run starts at (s in the test)</label>
                    <span className="ff-link-start">
                        <input
                            id="ff-link-start"
                            value={start}
                            disabled={!detail || !chosen}
                            onChange={(event) => setStart(event.target.value)}
                        />
                        <button type="button" disabled={!detail || !chosen || loading} onClick={view}>
                            {loading ? "Reading…" : "Select from file"}
                        </button>
                    </span>
                </div>
                {problem && detail && <p className="ff-field-problem">{problem}</p>}
            </div>
        </Dialog>
    );
}
