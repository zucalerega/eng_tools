import { useState } from "react";
import { Dialog } from "../components";
import { MenuHelp } from "../MenuHelp";
import type { NetworkUnits } from "./network";
import {
    axisName,
    axisOf,
    boxText,
    MOST_POINTS,
    MOST_VALUES,
    readValue,
    settingText,
    shownUnit,
    sidesOf,
    stepped,
    sweepPoints,
    usualRange,
    type Axis,
    type PointRole,
    type Sweepable,
} from "./sweeps";

// Setting up a sweep (Tests/Studies > Sweeps): one or two settings, each from a value to another in so many points; or a
// sensitivity, of all the settings ticked. Either runs as the network's Properties say, steady or over time.

/** A sweep to start: what it's called, its settings, and its runs. */
export interface Asked {
    name: string;
    kind: "sweep" | "sensitivity";
    swept: Sweepable[];
    axes: Axis[];
    points: PointRole[];
}

const LIMIT = 30 * 60; // s: the server's

/** How long so many runs should take, going by the network's last run (s; null: it hasn't one). */
function timeWords(runs: number, each: number | null): string {
    if (each === null) {
        return "";
    }
    const total = runs * each;
    if (total > LIMIT) {
        return `about ${Math.round(total / 60)} min: it stops at 30 min and keeps the runs it made`;
    }
    return total < 90 ? `about ${Math.max(1, Math.round(total))} s` : `about ${Math.round(total / 60)} min`;
}

function Summary({
    runs,
    steady,
    length,
    each,
    reason,
}: {
    runs: number;
    steady: boolean;
    length: number;
    each: number | null;
    reason: string | null;
}) {
    const time = timeWords(runs, each);
    return reason ? (
        <p className="ff-field-problem">{reason}</p>
    ) : (
        <p className="ff-sweep-summary">
            {runs} runs, {steady ? "steady" : `each ${length} s long`}
            {time && `, ${time}`}
        </p>
    );
}

interface Typed {
    key: string;
    from: string;
    to: string;
    count: string;
}

function typedFor(one: Sweepable, units: NetworkUnits, count: string): Typed {
    const range = usualRange(one);
    return {
        key: one.key,
        from: range ? boxText(one, range[0], units) : boxText(one, 0, units),
        to: range ? boxText(one, range[1], units) : "",
        count,
    };
}

/** What someone typed for a setting, read: its values, or what's wrong. */
function axisTyped(one: Sweepable | undefined, typed: Typed, units: NetworkUnits): Axis | string {
    if (!one) {
        return "Pick a setting";
    }
    const from = readValue(one, typed.from, units);
    const to = readValue(one, typed.to, units);
    const count = Number(typed.count);
    if (from === null || to === null) {
        return `Type what to take ${axisName(one)} from and to`;
    }
    if (from === to) {
        return `${axisName(one)} goes from a value to the same one`;
    }
    for (const value of [from, to]) {
        if ((one.least !== null && value < one.least) || (one.most !== null && value > one.most)) {
            const limits = [
                one.least !== null ? `at least ${settingText(one, one.least, units)}` : "",
                one.most !== null ? `at most ${settingText(one, one.most, units)}` : "",
            ];
            return `${axisName(one)} can be ${limits.filter(Boolean).join(", ")}`;
        }
    }
    if (!Number.isInteger(count) || count < 2 || count > MOST_VALUES) {
        return `Points: a whole number, 2 to ${MOST_VALUES}`;
    }
    return axisOf(one, stepped(from, to, count));
}

export function SweepDialog({
    settings,
    selected,
    units,
    steady,
    length,
    each,
    blocked,
    problem,
    busy,
    onStart,
    onCancel,
}: {
    settings: Sweepable[];
    selected: ReadonlySet<string>; // the parts selected: the setting offered first is one of theirs
    units: NetworkUnits;
    steady: boolean;
    length: number; // s each run covers
    each: number | null; // s the last run took
    blocked: string | null; // what keeps the network from running
    problem: string | null; // why it didn't start
    busy: boolean;
    onStart: (asked: Asked) => void;
    onCancel: () => void;
}) {
    const first = settings.find((one) => selected.has(one.part)) ?? settings[0];
    const [typed, setTyped] = useState<Typed[]>(() => (first ? [typedFor(first, units, "11")] : []));
    const byKey = new Map(settings.map((one) => [one.key, one]));
    const change = (at: number, next: Partial<Typed>) =>
        setTyped((now) => now.map((one, index) => (index === at ? { ...one, ...next } : one)));
    const read = typed.map((one) => axisTyped(byKey.get(one.key), one, units));
    const wrong = read.find((one) => typeof one === "string") as string | undefined;
    const axes = read.filter((one): one is Axis => typeof one !== "string");
    const swept = axes.map((one) => byKey.get(one.key)!);
    const points = wrong || axes.length === 0 ? [] : sweepPoints(axes, swept, steady);
    const reason =
        blocked ??
        (settings.length === 0
            ? "There's no setting to sweep yet"
            : (wrong ??
              (points.length > MOST_POINTS
                  ? `That's ${points.length} runs: at most ${MOST_POINTS}, so take fewer points`
                  : null)));
    return (
        <Dialog
            title="New sweep"
            confirm="Start"
            wide
            busy={busy}
            disabled={reason !== null}
            onConfirm={() =>
                onStart({ name: axes.map(axisName).join(" × ").slice(0, 200), kind: "sweep", swept, axes, points })
            }
            onCancel={onCancel}
            help={
                <MenuHelp
                    label="New sweep"
                    title="Parameter sweep"
                    bullets={[
                        "Steps one setting (11 points default) or two (9×9 grid) across real runs.",
                        "Starts at ±20% around the current value (±5% for temperature).",
                        "Runs use the current Properties mode (Steady or Transient); up to 400 runs, 30 min max.",
                        "Click any point on the finished plot to inspect it or apply its settings.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            {typed.map((one, at) => {
                const setting = byKey.get(one.key);
                const unit = setting ? shownUnit(setting, units) : "";
                const nth = typed.length > 1 ? ` ${at + 1}` : "";
                const box = (key: "from" | "to" | "count", label: string) => (
                    <label className="field ff-field">
                        <span>
                            {label}
                            {key !== "count" && unit && ` (${unit})`}
                        </span>
                        <input
                            aria-label={`${label}${nth}`}
                            inputMode="decimal"
                            value={one[key]}
                            onChange={(event) => change(at, { [key]: event.target.value })}
                        />
                    </label>
                );
                return (
                    <fieldset key={at} className="ff-sweep-axis">
                        <label className="field ff-field">
                            <span>
                                Setting{nth}
                                {setting && (
                                    <span className="muted"> · now {settingText(setting, setting.value, units)}</span>
                                )}
                            </span>
                            <select
                                aria-label={`Setting${nth}`}
                                value={one.key}
                                onChange={(event) =>
                                    setTyped((now) =>
                                        now.map((each, index) =>
                                            index === at
                                                ? typedFor(byKey.get(event.target.value)!, units, each.count)
                                                : each,
                                        ),
                                    )
                                }
                            >
                                <SettingOptions
                                    settings={settings.filter(
                                        (each) =>
                                            each.key === one.key || !typed.some((other) => other.key === each.key),
                                    )}
                                />
                            </select>
                        </label>
                        {box("from", "From")}
                        {box("to", "To")}
                        {box("count", "Points")}
                    </fieldset>
                );
            })}
            {typed.length === 1 && settings.length > 1 && (
                <button
                    type="button"
                    className="button-small"
                    onClick={() => {
                        const next = settings.find((one) => one.key !== typed[0]!.key)!;
                        // A grid of runs: 9 by 9 to start with, not 11 by 11.
                        setTyped([{ ...typed[0]!, count: "9" }, typedFor(next, units, "9")]);
                    }}
                >
                    + Second setting
                </button>
            )}
            {typed.length === 2 && (
                <button type="button" className="button-small" onClick={() => setTyped(typed.slice(0, 1))}>
                    Remove second setting
                </button>
            )}
            <Summary runs={points.length} {...{ steady, length, each, reason }} />
            {problem && <p className="ff-field-problem">{problem}</p>}
        </Dialog>
    );
}

/** The settings there are, under the part each is of. */
function SettingOptions({ settings }: { settings: Sweepable[] }) {
    const parts = new Map<string, Sweepable[]>();
    for (const one of settings) {
        parts.set(one.part, [...(parts.get(one.part) ?? []), one]);
    }
    return [...parts].map(([part, mine]) => (
        <optgroup key={part} label={mine[0]!.name}>
            {mine.map((one) => (
                <option key={one.key} value={one.key}>
                    {axisName(one)}
                </option>
            ))}
        </optgroup>
    ));
}

export function SensitivityDialog({
    settings,
    units,
    steady,
    length,
    each,
    blocked,
    problem,
    busy,
    onStart,
    onCancel,
}: Omit<Parameters<typeof SweepDialog>[0], "selected">) {
    const usable = settings.filter((one) => sidesOf(one, 0).length > 0); // one that's 0 has no 1% of itself
    const [off, setOff] = useState<ReadonlySet<string>>(new Set());
    const swept = usable.filter((one) => !off.has(one.key));
    const points: PointRole[] = [{ role: "base" }, ...swept.flatMap((one, at) => sidesOf(one, at))];
    const reason =
        blocked ??
        (usable.length === 0
            ? "There's no setting to look at yet"
            : swept.length === 0
              ? "Tick a setting"
              : points.length > MOST_POINTS
                ? `That's ${points.length} runs: at most ${MOST_POINTS}, so tick fewer settings`
                : null);
    return (
        <Dialog
            title="Sensitivity"
            confirm="Start"
            wide
            busy={busy}
            disabled={reason !== null}
            onConfirm={() =>
                onStart({
                    name: "Sensitivity",
                    kind: "sensitivity",
                    swept,
                    axes: swept.map((one) => axisOf(one)),
                    points,
                })
            }
            onCancel={onCancel}
            help={
                <MenuHelp
                    label="Sensitivity"
                    title="Sensitivity analysis"
                    bullets={[
                        "Runs each checked setting 0.5% down and 0.5% up from the baseline.",
                        "Ranks inputs by how strongly a 1% change moves the selected output.",
                        "Settings currently equal to 0 are skipped because they have no ±1%.",
                        "Click a bar in the finished chart to select that part on the canvas.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <p className="ff-sweep-all">
                Moves each setting 0.5% up and down.
                <button type="button" className="button-small" onClick={() => setOff(new Set())}>
                    All
                </button>
                <button
                    type="button"
                    className="button-small"
                    onClick={() => setOff(new Set(usable.map((one) => one.key)))}
                >
                    None
                </button>
            </p>
            <ul className="ff-fit-knobs">
                {usable.map((one) => (
                    <li key={one.key}>
                        <label className="ff-check">
                            <input
                                type="checkbox"
                                checked={!off.has(one.key)}
                                onChange={(event) => {
                                    const next = new Set(off);
                                    if (event.target.checked) {
                                        next.delete(one.key);
                                    } else {
                                        next.add(one.key);
                                    }
                                    setOff(next);
                                }}
                            />{" "}
                            {axisName(one)} <span className="muted">{settingText(one, one.value, units)}</span>
                        </label>
                    </li>
                ))}
            </ul>
            {usable.length < settings.length && (
                <p className="muted ff-small">
                    Left out, as they&apos;re 0:{" "}
                    {settings
                        .filter((one) => !usable.includes(one))
                        .map(axisName)
                        .join(", ")}
                </p>
            )}
            <Summary runs={points.length} {...{ steady, length, each, reason }} />
            {problem && <p className="ff-field-problem">{problem}</p>}
        </Dialog>
    );
}
