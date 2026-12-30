import { useEffect, useState, type ReactNode } from "react";
import { MenuHelp } from "../MenuHelp";
import { formatNumber, parseNumber } from "../diagram/units";
import type { PartKind } from "../systemModels";
import { BoundaryField, type FollowedTest } from "./Boundary";
import { CommitField } from "./CommitField";
import { partsOf, type Network, type NetworkEdge, type NetworkUnits } from "./network";
import { spread } from "./segments";
import {
    changeSequence,
    DOES_HELP,
    DOES_LABELS,
    gainScale,
    holdsTarget,
    isValve,
    keptOutBy,
    KIND_HELP,
    KIND_LABELS,
    moveRank,
    quantityOf,
    rankedFor,
    READINGS,
    readingsAt,
    readingText,
    setDoes,
    setSource,
    setTarget,
    setThrottle,
    summaryOf,
    THROTTLE_START,
    THROTTLED,
    type Does,
    type Reads,
    type Sequence,
    type Way,
} from "./sequences";
import { Switch } from "./Switch";
import { shownText, toShown, typedValue, unitLabel } from "./units";

// A sequence's settings in the inspector (what it reads, the valve it moves, and what it does to it), and, on a valve, what
// moves it: whether it opens and closes or throttles, its CdA by position, and its sequences, ranked. sequences.ts has the
// rules; every change goes through onChange, as a new network.

type OnChange = (network: Network) => void;

/** How a number's shown and typed: in a unit, scaled from what's kept. */
interface Shown {
    unit: string;
    text: (value: number) => string;
    read: (typed: string) => number | null;
}

const scaled = (scale: number, unit: string): Shown => ({
    unit,
    text: (value) => formatNumber(Number((value * scale).toPrecision(6))),
    read: (typed) => {
        const read = parseNumber(typed);
        return read === null ? null : Number((read / scale).toPrecision(12));
    },
});
const SECONDS = scaled(1, "s");
const PERCENT = scaled(100, "%");

const inQuantity = (one: Sequence, units: NetworkUnits): Shown => {
    const quantity = quantityOf(one);
    return {
        unit: unitLabel(quantity, units),
        text: (value) => shownText(quantity, value, units),
        read: (typed) => typedValue(quantity, typed, units),
    };
};

/** A number's box: blank where it can be (optional), else red until it's typed. */
function NumberBox({
    label,
    value,
    shown,
    disabled,
    low = -Infinity,
    high = Infinity,
    optional = false,
    placeholder,
    help,
    onSet,
}: {
    label: string; // as it's read aloud: what's around it says it on the page
    value: number | null;
    shown: Shown;
    disabled: boolean;
    low?: number;
    high?: number;
    optional?: boolean;
    placeholder?: string;
    help?: string;
    onSet: (value: number | null) => void;
}) {
    const text = value === null ? "" : shown.text(value);
    const [typed, setTyped] = useState(text);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        setTyped(text);
        setProblem(null);
    }, [text]);
    const commit = () => {
        if (typed === text) {
            setProblem(null);
            return;
        }
        if (typed.trim() === "" && optional) {
            onSet(null);
            return;
        }
        const read = shown.read(typed);
        const wrong =
            read === null
                ? "That isn't a number"
                : read < low
                  ? `At least ${shown.text(low)} ${shown.unit}`.trim()
                  : read > high
                    ? `At most ${shown.text(high)} ${shown.unit}`.trim()
                    : null;
        setProblem(wrong);
        if (read !== null && wrong === null) {
            onSet(read);
        }
    };
    return (
        <span className="ff-number" title={problem ?? help}>
            <input
                aria-label={shown.unit ? `${label} (${shown.unit})` : label}
                value={typed}
                placeholder={placeholder}
                disabled={disabled}
                aria-invalid={problem !== null || (value === null && !optional)}
                onChange={(event) => setTyped(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                    if (event.key === "Enter") {
                        event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                        setTyped(text);
                        setProblem(null);
                    }
                }}
            />
            {shown.unit && <span className="ff-unit">{shown.unit}</span>}
        </span>
    );
}

const Row = ({
    label,
    title,
    tight = false,
    children,
}: {
    label: string;
    title?: string;
    tight?: boolean; // a short name, with more beside it
    children: ReactNode;
}) => (
    <div className={`ff-rule${tight ? " ff-rule-tight" : ""}`} title={title}>
        <span className="ff-rule-label">{label}</span>
        <span className="ff-rule-fields">{children}</span>
    </div>
);

const WayBox = ({
    label,
    way,
    disabled,
    onSet,
}: {
    label: string;
    way: Way;
    disabled: boolean;
    onSet: (way: Way) => void;
}) => (
    <select
        aria-label={label}
        value={way}
        disabled={disabled}
        onChange={(event) => onSet(event.target.value === "above" ? "above" : "below")}
    >
        <option value="above">above</option>
        <option value="below">below</option>
    </select>
);

/** A table of pairs: a reading or a position, and the position or the CdA there. */
function PairTable({
    label,
    heads,
    rows,
    shown,
    disabled,
    add,
    onRows,
    least = 0,
}: {
    label: string;
    heads: [string, string];
    rows: readonly [number, number][];
    shown: [Shown, Shown];
    disabled: boolean;
    add: (rows: readonly [number, number][]) => [number, number][]; // the rows with one more
    onRows: (rows: [number, number][]) => void;
    least?: number; // rows it has to keep
}) {
    const set = (index: number, column: 0 | 1, value: number) =>
        onRows(rows.map((row, at) => (at !== index ? row : column === 0 ? [value, row[1]] : [row[0], value])));
    const cell = (index: number, column: 0 | 1) => (
        <NumberBox
            label={`${label}: row ${index + 1}'s ${heads[column].toLowerCase()}`}
            value={rows[index]![column]}
            shown={{ ...shown[column], unit: "" }}
            disabled={disabled}
            low={shown[column] === PERCENT ? 0 : undefined}
            high={shown[column] === PERCENT ? 1 : undefined}
            onSet={(value) => set(index, column, value!)}
        />
    );
    return (
        <div className="ff-pairs" role="group" aria-label={label}>
            <div className="ff-pair ff-pair-head" aria-hidden="true">
                {heads.map((head, at) => (
                    <span key={head}>{`${head}${shown[at]!.unit ? ` (${shown[at]!.unit})` : ""}`}</span>
                ))}
            </div>
            {rows.map((_, index) => (
                <div key={index} className="ff-pair">
                    {cell(index, 0)}
                    {cell(index, 1)}
                    <button
                        type="button"
                        className="ff-reset"
                        disabled={disabled || rows.length <= least}
                        aria-label={`Take out row ${index + 1} of ${label}`}
                        title="Take this row out"
                        onClick={() => onRows(rows.filter((__, at) => at !== index))}
                    >
                        ×
                    </button>
                </div>
            ))}
            <button
                type="button"
                className="ff-bound-add"
                aria-label={`Add a row to ${label}`}
                title="Add a row"
                disabled={disabled || rows.length >= 200}
                onClick={() => onRows(add(rows))}
            >
                +
            </button>
        </div>
    );
}

const followedAs = (key: "command" | "target", setting: string, label: string, one: Sequence) => ({
    link: {
        key,
        label,
        quantity: key === "command" ? ("command" as const) : quantityOf(one),
        role: key === "command" ? ("command" as const) : ("boundary" as const),
        help: "",
        only_when: [],
        start_when: null,
        network_only: true,
    },
    setting,
    label,
    quantity: key === "command" ? ("ratio" as const) : quantityOf(one),
});

/** A timer's position, from 0 to 1, as its rows are checked. */
const TIMED = {
    settings: [{ key: "position", minimum: 0, maximum: 1, default: 1 }],
} as unknown as PartKind;
const TARGETED = { settings: [] } as unknown as PartKind;

/** What the app does to work out an LQR's gains, for the panel: started, and how it stands. */
export interface GainsWork {
    id: string; // the sequence's
    state: "working" | "failed";
    message: string;
}

export function SequencePanel({
    network,
    one,
    problem,
    unset,
    analyst,
    readOnly,
    testOf,
    onFollow,
    onChange,
    onSelect,
    gains,
    onGains,
}: {
    network: Network;
    one: Sequence;
    problem: string | undefined;
    unset: string | undefined; // what keeps it from reading Yorg
    analyst: boolean; // who can run networks, so work out gains
    readOnly: boolean;
    testOf: (key: string) => FollowedTest | undefined; // what a value linked to Yorg follows in the picked test config
    onFollow: (key: string, channel: string) => void;
    onChange: OnChange;
    onSelect: (id: string) => void;
    gains: GainsWork | null;
    onGains: (id: string) => void;
}) {
    const { units } = network;
    const change = (changed: Partial<Sequence>) => onChange(changeSequence(network, one.id, changed));
    const drawn = spread(network);
    const readable = partsOf(drawn).filter((part) => readingsAt(network, part.id).length > 0);
    const valves = network.edges.filter(isValve);
    const valve = one.target === null ? undefined : valves.find((each) => each.id === one.target);
    const reads = one.source === null ? [] : readingsAt(network, one.source);
    const over = keptOutBy(network, one);
    const reading = inQuantity(one, units);
    const delay = (label: string, key: "open_delay" | "close_delay" | "delay" | "until_delay", words = "after") => (
        <>
            {words && <span className="muted">{words}</span>}
            <NumberBox
                label={label}
                value={one[key]}
                shown={SECONDS}
                disabled={readOnly}
                low={0}
                high={600}
                help="How long after the reading crosses the value"
                onSet={(value) => change({ [key]: value! })}
            />
        </>
    );
    const cancels = (
        <label
            className="ff-check ff-setting-check"
            title="When checked, a delay that's counting down is canceled if the reading crosses back before it's up"
        >
            <input
                type="checkbox"
                checked={one.cancels}
                disabled={readOnly}
                onChange={(event) => change({ cancels: event.target.checked })}
            />
            Call off a delay if the reading crosses back
        </label>
    );
    const targetKey = one.kind === "timer" ? `${one.target ?? one.id}.command` : `${one.id}.target`;
    const overTime = (key: "command" | "target") => (
        <BoundaryField
            key={`${one.id}-${key}`}
            followed={followedAs(
                key,
                key === "command" ? "position" : "setpoint",
                key === "command" ? "Position" : "Target",
                one,
            )}
            settings={key === "command" || one.setpoint === null ? {} : { setpoint: one.setpoint }}
            kind={key === "command" ? TIMED : TARGETED}
            input={one.input ?? undefined}
            units={units}
            length={network.run.length}
            disabled={readOnly}
            test={testOf(targetKey)}
            blank
            onFollow={(channel) => onFollow(targetKey, channel)}
            onConstant={(value) =>
                key === "command"
                    ? change({ input: { source: "table", rows: [[0, value ?? 0]] } })
                    : change({ setpoint: value ?? null })
            }
            onInput={(input, constant) =>
                key === "command"
                    ? change({ input: input ?? { source: "table", rows: [[0, constant ?? 0]] } })
                    : change({ input, ...(constant === undefined ? {} : { setpoint: constant }) })
            }
        />
    );
    const sequenceHelp: Record<Sequence["kind"], { title: string; bullets: string[] }> = {
        timer: {
            title: "Timer",
            bullets: [
                "Moves its valve on a time schedule (rows, CSV, or Yorg channel) with optional delay.",
                "Simple valves step at each row; throttle valves ramp linearly between rows.",
                "A timer always has something to say, so lower-priority links beneath it never run.",
                "In Steady runs timers are ignored and valves stay at their Fixed position.",
            ],
        },
        link: {
            title: "Control link",
            bullets: [
                "Reads a node or edge value and controls the linked valve during Transient runs.",
                "Simple valves support Bang bang control and Bounded control (with optional delays).",
                "Switch a valve to Throttle for PID, LQR (Work out gains), or Fixed schedule control.",
                "Priority ranks multiple sequences on one valve—the highest active sequence wins.",
            ],
        },
        stop: {
            title: "Abort run",
            bullets: [
                "Ends a Transient run early once the selected reading crosses your threshold (plus delay).",
                "All data solved up to the abort time is kept in History and Yorg.",
                "Ignored during Steady runs.",
            ],
        },
    };
    return (
        <section className="ff-inspector" aria-label="Inspector">
            <div className="ff-inspector-head">
                <h2 title={KIND_HELP[one.kind]}>{KIND_LABELS[one.kind]}</h2>
                <MenuHelp
                    label={KIND_LABELS[one.kind]}
                    title={sequenceHelp[one.kind].title}
                    bullets={sequenceHelp[one.kind].bullets}
                    moreTo="/fullflow/help"
                />
            </div>
            {problem && <p className="ff-field-problem">{problem}</p>}
            {unset && <p className="ff-field-problem ff-unset-text">{unset}</p>}
            {over && (
                <p className="ff-field-problem ff-unset-text">
                    Never acts: {over.name} always controls {valve?.name}, and is over it. Move it up under Priority.
                </p>
            )}
            <CommitField
                label="Name"
                value={one.name}
                disabled={readOnly}
                problemOf={(typed) =>
                    !typed.trim()
                        ? "It needs a name"
                        : typed.trim().length > 100
                          ? "A name can be up to 100 characters"
                          : null
                }
                onCommit={(typed) => change({ name: typed.trim() })}
            />
            {one.kind !== "timer" && (
                <div className="ff-ends">
                    <label className="field ff-field">
                        <span>Reads</span>
                        <select
                            value={one.source ?? ""}
                            disabled={readOnly}
                            onChange={(event) => onChange(setSource(network, one.id, event.target.value || null))}
                        >
                            <option value="">Not connected</option>
                            {readable.map((part) => (
                                <option key={part.id} value={part.id}>
                                    {part.name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="field ff-field">
                        <span aria-hidden="true">&nbsp;</span>
                        <select
                            aria-label="Value it reads"
                            value={one.source === null ? "" : one.reads}
                            disabled={readOnly || reads.length === 0}
                            onChange={(event) =>
                                onChange(setSource(network, one.id, one.source, event.target.value as Reads))
                            }
                        >
                            {(one.reads === "" || reads.length === 0) && <option value="">Pick one</option>}
                            {reads.map((key) => (
                                <option key={key} value={key}>
                                    {READINGS[key].label}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            )}
            {one.kind !== "stop" && (
                <label className="field ff-field">
                    <span>Controls</span>
                    <select
                        value={valve?.id ?? ""}
                        disabled={readOnly}
                        onChange={(event) => onChange(setTarget(network, one.id, event.target.value || null))}
                    >
                        <option value="">Not connected</option>
                        {valves.map((each) => (
                            <option key={each.id} value={each.id}>
                                {each.name}
                                {each.throttle ? " (throttle)" : ""}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {one.kind === "timer" && (
                <div className="ff-settings">
                    <h3>Times</h3>
                    {overTime("command")}
                    <p className="muted ff-small">
                        {valve?.throttle
                            ? "The valve travels on straight lines between rows."
                            : "The valve is told each position at its row's time."}{" "}
                        Its opening time is on the valve.
                    </p>
                    <Row label="Delay" title="How much later than its rows say all of it happens">
                        <NumberBox
                            label="Delay"
                            value={one.delay}
                            shown={SECONDS}
                            disabled={readOnly}
                            low={0}
                            high={600}
                            onSet={(value) => change({ delay: value! })}
                        />
                    </Row>
                </div>
            )}
            {one.kind === "stop" && (
                <div className="ff-settings">
                    <h3>Ends run</h3>
                    <Row label="When">
                        <WayBox label="When it's" way={one.way} disabled={readOnly} onSet={(way) => change({ way })} />
                        <NumberBox
                            label="Value it ends the run at"
                            value={one.at}
                            shown={reading}
                            disabled={readOnly}
                            onSet={(at) => change({ at })}
                        />
                    </Row>
                    <Row label="After">{delay("Delay", "delay", "")}</Row>
                </div>
            )}
            {one.kind === "link" && (
                <div className="ff-settings">
                    <label className="field ff-field" title={DOES_HELP[one.does]}>
                        <span>Function</span>
                        <select
                            value={one.does}
                            disabled={readOnly}
                            onChange={(event) => onChange(setDoes(network, one.id, event.target.value as Does))}
                        >
                            {(Object.keys(DOES_LABELS) as Does[]).map((does) => (
                                <option
                                    key={does}
                                    value={does}
                                    disabled={THROTTLED.includes(does) && valve !== undefined && !valve.throttle}
                                >
                                    {DOES_LABELS[does]}
                                    {THROTTLED.includes(does) && valve && !valve.throttle ? " (throttle valves)" : ""}
                                </option>
                            ))}
                        </select>
                    </label>
                    {one.does === "switch" && (
                        <>
                            {(["open", "close"] as const).map((way) => (
                                <Row
                                    key={way}
                                    tight
                                    label={way === "open" ? "Open" : "Close"}
                                    title={`Blank: it never ${way}s it`}
                                >
                                    <WayBox
                                        label={`${way === "open" ? "Open" : "Close"} when it's`}
                                        way={one[`${way}_way`]}
                                        disabled={readOnly}
                                        onSet={(to) => change({ [`${way}_way`]: to })}
                                    />
                                    <NumberBox
                                        label={`${way === "open" ? "Open" : "Close"} at`}
                                        value={one[`${way}_at`]}
                                        shown={reading}
                                        disabled={readOnly}
                                        optional
                                        placeholder="never"
                                        onSet={(value) => change({ [`${way}_at`]: value })}
                                    />
                                    {delay(`${way === "open" ? "Open" : "Close"} delay`, `${way}_delay`)}
                                </Row>
                            ))}
                            {cancels}
                        </>
                    )}
                    {one.does === "hold" && (
                        <>
                            <Row label="Keep it at" title="0% closed, 100% open">
                                <NumberBox
                                    label="Position it's kept at"
                                    value={one.position}
                                    shown={PERCENT}
                                    disabled={readOnly}
                                    low={0}
                                    high={1}
                                    onSet={(position) => change({ position: position! })}
                                />
                                <span className="muted">
                                    {one.position === 0 ? "closed" : one.position === 1 ? "open" : ""}
                                </span>
                            </Row>
                            <Row tight label="While">
                                <WayBox
                                    label="While it's"
                                    way={one.way}
                                    disabled={readOnly}
                                    onSet={(way) => change({ way, until: null })}
                                />
                                <NumberBox
                                    label="Value it's kept past"
                                    value={one.at}
                                    shown={reading}
                                    disabled={readOnly}
                                    onSet={(at) => change({ at })}
                                />
                                {delay("Delay before it's kept", "delay")}
                            </Row>
                            <Row tight label="Until" title="Blank: until it's back past the same value">
                                <span className="muted">{one.way === "above" ? "below" : "above"}</span>
                                <NumberBox
                                    label="Value it's let go at"
                                    value={one.until}
                                    shown={reading}
                                    disabled={readOnly}
                                    optional
                                    placeholder="same"
                                    onSet={(until) => change({ until })}
                                />
                                {delay("Delay before it's let go", "until_delay")}
                            </Row>
                            {cancels}
                        </>
                    )}
                    {holdsTarget(one) && (
                        <Controller
                            one={one}
                            units={units}
                            readOnly={readOnly}
                            analyst={analyst}
                            steady={network.run.mode === "steady"}
                            blocked={one.source === null || one.reads === "" || !valve?.throttle}
                            target={overTime("target")}
                            gains={gains?.id === one.id ? gains : null}
                            onGains={() => onGains(one.id)}
                            change={change}
                        />
                    )}
                    {one.does === "follow" && (
                        <>
                            <PairTable
                                label="Position by reading"
                                heads={[one.reads === "" ? "Reading" : READINGS[one.reads].label, "Position"]}
                                rows={one.rows}
                                shown={[reading, PERCENT]}
                                disabled={readOnly}
                                add={(rows) => {
                                    const last = rows.at(-1);
                                    const before = rows.at(-2);
                                    const start = reading.read(formatNumber(0)) ?? 0;
                                    const step = before ? last![0] - before[0] : Math.abs(last?.[0] ?? 0) || 1;
                                    return [...rows, last ? [last[0] + step, last[1]] : [start, 0]];
                                }}
                                onRows={(rows) => change({ rows })}
                            />
                        </>
                    )}
                </div>
            )}
            {valve && (
                <Ranking network={network} valve={valve} selected={one.id} {...{ readOnly, onChange, onSelect }} />
            )}
        </section>
    );
}

/** A controller's settings: its target, its gains (typed, or worked out by LQR), and how often it updates. */
function Controller({
    one,
    units,
    readOnly,
    analyst,
    steady,
    blocked,
    target,
    gains,
    onGains,
    change,
}: {
    one: Sequence;
    units: NetworkUnits;
    readOnly: boolean;
    analyst: boolean;
    steady: boolean;
    blocked: boolean; // not connected yet
    target: ReactNode;
    gains: GainsWork | null;
    onGains: () => void;
    change: (changed: Partial<Sequence>) => void;
}) {
    const { scale, unit } = gainScale(one, units);
    const per = unit || "unit";
    const lqr = one.does === "lqr";
    const quantity = quantityOf(one);
    const each = toShown(quantity, 1, units) - toShown(quantity, 0, units);
    const working = gains?.state === "working";
    const gain = (key: "proportional" | "integral" | "derivative", label: string, by: string, help: string) => (
        <Row label={label} title={help}>
            <NumberBox
                label={label}
                value={one[key]}
                shown={scaled(scale, `% per ${by}`)}
                disabled={readOnly || lqr}
                low={0}
                optional
                placeholder={lqr ? "not worked out" : "0"}
                onSet={(value) => change({ [key]: value })}
            />
        </Row>
    );
    const why = !analyst
        ? "Only analysts can run networks. Ask an admin."
        : steady
          ? "Gains come from a run over time: turn steady off (Properties > Solver)"
          : blocked
            ? "Connect it to what it reads and a throttle valve first"
            : one.tight === null
              ? "Set how closely it holds its target first"
              : null;
    return (
        <>
            {target}
            {lqr && (
                <>
                    <Row
                        label="Hold it within"
                        title="How far off its target the reading may be: smaller moves the valve harder"
                    >
                        <NumberBox
                            label="Hold it within"
                            value={one.tight}
                            shown={scaled(each, unit)}
                            disabled={readOnly || working}
                            low={1e-12}
                            onSet={(tight) => change({ tight, proportional: null, integral: null, measured: null })}
                        />
                    </Row>
                    <Row
                        label="By moving up to"
                        title="How far the valve may move for that, of its travel: smaller moves it less"
                    >
                        <NumberBox
                            label="By moving up to"
                            value={one.effort}
                            shown={PERCENT}
                            disabled={readOnly || working}
                            low={0.001}
                            high={1}
                            onSet={(effort) =>
                                change({ effort: effort!, proportional: null, integral: null, measured: null })
                            }
                        />
                    </Row>
                </>
            )}
            <Row label="Updates" title="How often it reads, and moves the valve">
                <NumberBox
                    label="Updates"
                    value={one.rate}
                    shown={scaled(1, "a second")}
                    disabled={readOnly || working}
                    low={0.1}
                    high={10000}
                    onSet={(rate) =>
                        change({ rate: rate!, ...(lqr ? { proportional: null, integral: null, measured: null } : {}) })
                    }
                />
            </Row>
            {lqr && (
                <div className="ff-gains">
                    <button
                        type="button"
                        className="button-small"
                        disabled={readOnly || working || why !== null}
                        title={
                            why ??
                            (one.measured
                                ? `Found around ${Number((one.measured.position * 100).toPrecision(3))}% open, at ${readingText(one, one.measured.reading, units)}. Work them out again after changing the network, or the valve's fixed position`
                                : "Two short runs, with the valve held a little to each side of its fixed position")
                        }
                        onClick={onGains}
                    >
                        {working ? "Working them out…" : "Work out gains"}
                    </button>
                    {gains?.state === "failed" && <p className="ff-field-problem">{gains.message}</p>}
                </div>
            )}
            {gain("proportional", "Proportional", per, "How far the valve moves for each unit the reading's off by")}
            {gain(
                "integral",
                "Integral",
                `${per}·s`,
                "And for each second it stays off: what brings it onto its target",
            )}
            {!lqr && gain("derivative", "Derivative", `${per}/s`, "And against how fast the reading's changing")}
            {!lqr && (
                <Row label="Opening it">
                    <select
                        aria-label="What opening the valve does to the reading"
                        value={one.raises ? "raises" : "lowers"}
                        disabled={readOnly}
                        onChange={(event) => change({ raises: event.target.value === "raises" })}
                    >
                        <option value="raises">raises the reading</option>
                        <option value="lowers">lowers the reading</option>
                    </select>
                </Row>
            )}
        </>
    );
}

/** What moves a valve, ranked: the first with something to say does. Dragging isn't needed for the few there are: each moves
 * up or down by one. */
function Ranking({
    network,
    valve,
    selected,
    readOnly,
    onChange,
    onSelect,
}: {
    network: Network;
    valve: NetworkEdge;
    selected?: string;
    readOnly: boolean;
    onChange: OnChange;
    onSelect: (id: string) => void;
}) {
    const ranked = rankedFor(network, valve.id);
    if (ranked.length === 0 || (selected !== undefined && ranked.length < 2)) {
        return null;
    }
    return (
        <div className="ff-settings">
            <h3 title="The highest that applies at the moment controls the valve">Priority</h3>
            <ol className="ff-ranks" aria-label={`What controls ${valve.name}, highest priority first`}>
                {ranked.map((one, index) => {
                    const over = keptOutBy(network, one);
                    return (
                        <li
                            key={one.id}
                            value={index + 1}
                            className={one.id === selected ? "ff-rank-selected" : undefined}
                        >
                            <button
                                type="button"
                                className="ff-rank-name"
                                title={over ? `It never moves the valve: ${over.name} is over it` : "Show it"}
                                onClick={() => onSelect(one.id)}
                            >
                                <strong>{one.name}</strong>
                                <span className={over ? "ff-unset-text" : "muted"}>
                                    {over ? `Never acts, under ${over.name}` : summaryOf(one, network.units)}
                                </span>
                            </button>
                            <button
                                type="button"
                                className="ff-reset"
                                disabled={readOnly || index === 0}
                                aria-label={`Move ${one.name} up`}
                                title="Rank it higher"
                                onClick={() => onChange(moveRank(network, one.id, true))}
                            >
                                ↑
                            </button>
                            <button
                                type="button"
                                className="ff-reset"
                                disabled={readOnly || index === ranked.length - 1}
                                aria-label={`Move ${one.name} down`}
                                title="Rank it lower"
                                onClick={() => onChange(moveRank(network, one.id, false))}
                            >
                                ↓
                            </button>
                        </li>
                    );
                })}
            </ol>
        </div>
    );
}

/** A valve's CdA by position with a row more, halfway along its widest gap (on the straight line there, so nothing changes until
 * it's typed over). */
function halved(rows: readonly [number, number][]): [number, number][] {
    const widest = rows.slice(1).reduce((best, row, at) => {
        const gap = (index: number) => rows[index + 1]![0] - rows[index]![0];
        return row[0] - rows[at]![0] > gap(best) ? at : best;
    }, 0);
    const [a, b] = [rows[widest], rows[widest + 1]];
    if (!a || !b) {
        return [...rows, [1, 1]];
    }
    const middle: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return [...rows.slice(0, widest + 1), middle, ...rows.slice(widest + 1)];
}

/** A valve's own part of its inspector: whether it opens and closes, or throttles, its CdA by position, and what moves it. */
export function ValveSequences({
    network,
    valve,
    readOnly,
    onChange,
    onSelect,
}: {
    network: Network;
    valve: NetworkEdge;
    readOnly: boolean;
    onChange: OnChange;
    onSelect: (id: string) => void;
}) {
    return (
        <>
            <div className="ff-settings">
                <div className="ff-toggle-setting">
                    <h3>Valve</h3>
                    <Switch
                        on={valve.throttle !== null}
                        off="Simple"
                        onLabel="Throttle"
                        label="Throttle valve"
                        disabled={readOnly}
                        onChange={() =>
                            onChange(setThrottle(network, valve.id, valve.throttle ? null : { curve: THROTTLE_START }))
                        }
                    />
                </div>
                {valve.throttle && (
                    <PairTable
                        label="CdA by position"
                        heads={["Position", "CdA"]}
                        rows={valve.throttle.curve ?? THROTTLE_START}
                        shown={[PERCENT, PERCENT]}
                        disabled={readOnly}
                        add={halved}
                        least={2}
                        onRows={(curve) => onChange(setThrottle(network, valve.id, { curve }))}
                    />
                )}
            </div>
            <Ranking {...{ network, valve, readOnly, onChange, onSelect }} />
        </>
    );
}
