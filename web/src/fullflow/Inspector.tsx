import { useEffect, useState, type KeyboardEvent } from "react";
import { METRIC_SETUP, sameSetup, STANDARD_SETUP } from "../diagram/units";
import { applies, type PartKind, type Setting } from "../systemModels";
import {
    choiceOf,
    isEdge,
    nameProblem,
    noteById,
    partById,
    placeOf,
    SHAPE_LABELS,
    typeChoices,
    type Attach,
    type BoundaryInput,
    type CustomField,
    type End,
    type Fitted,
    type Measured,
    type TestConfig,
    type Network,
    type NetworkUnits,
    type Note,
    type TypeChoice,
    type Values,
} from "./network";
import { BoundaryField } from "./Boundary";
import { followedOf, type YorgChannel } from "./inputs";
import { anchorsOf, linkWords, measuredLinksOf } from "./measured";
import { MeasuredSection } from "./MeasuredBy";
import { endNode, nearestAttach, PORT_LABELS } from "./shapes";
import { shownText, typedValue, unitLabel } from "./units";

// The inspector, below the library: what's selected. One part: its name (FullFlow's, which no two share), then its
// type, picked from those of its domain and place, which decides its settings: an edge's nodes, and its settings from
// Yorg's catalog, in the network's units, those that matter for it as it's set up (an ullage's only with an ullage);
// one that's changed shows it, and goes back to its default. A custom part has fields of its own instead. Its
// description is at the bottom. A note: its text, or its size. Nothing: the network's name, description, and units.

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A text field that changes what it's for only when it's left or Enter is pressed (Escape: back as it was). */
function CommitField({
    label,
    value,
    disabled,
    suffix,
    problemOf,
    onCommit,
    multiline = false,
}: {
    label: string;
    value: string;
    disabled: boolean;
    suffix?: string;
    problemOf?: (typed: string) => string | null;
    onCommit: (typed: string) => void;
    multiline?: boolean;
}) {
    const [typed, setTyped] = useState(value);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        setTyped(value);
        setProblem(null);
    }, [value]);
    const commit = () => {
        if (typed === value) {
            setProblem(null);
            return;
        }
        const wrong = problemOf?.(typed) ?? null;
        setProblem(wrong);
        if (!wrong) {
            onCommit(typed);
        }
    };
    const key = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        if (event.key === "Enter" && !multiline) {
            event.currentTarget.blur();
        } else if (event.key === "Escape") {
            setTyped(value);
            setProblem(null);
        }
    };
    return (
        <label className="field ff-field">
            <span>{label}</span>
            <span className="ff-input">
                {multiline ? (
                    <textarea
                        rows={3}
                        value={typed}
                        disabled={disabled}
                        aria-invalid={problem !== null}
                        onChange={(event) => setTyped(event.target.value)}
                        onBlur={commit}
                        onKeyDown={key}
                    />
                ) : (
                    <input
                        aria-label={suffix ? `${label} (${suffix})` : label}
                        value={typed}
                        disabled={disabled}
                        aria-invalid={problem !== null}
                        onChange={(event) => setTyped(event.target.value)}
                        onBlur={commit}
                        onKeyDown={key}
                    />
                )}
                {suffix && <span className="ff-unit">{suffix}</span>}
            </span>
            {problem && <span className="ff-field-problem">{problem}</span>}
        </label>
    );
}

/** A setting's field: a choice, or a number in the network's units, checked against the catalog's limits. */
function SettingField({
    setting,
    settings,
    units,
    disabled,
    fitted,
    anchored,
    onSet,
}: {
    setting: Setting;
    settings: Values;
    units: NetworkUnits;
    disabled: boolean;
    fitted?: Fitted; // the fit (or anchor) its value came from
    anchored?: string; // what it's anchored to in the picked test config, moving in a run
    onSet: (value: number | string | undefined) => void;
}) {
    const set = setting.key in settings;
    const tag = anchored ? (
        <span className="ff-tag ff-tag-anchored" title={`It moves in each run, until ${anchored}`}>
            Anchored
        </span>
    ) : fitted ? (
        <span
            className="ff-tag"
            title={`${fitted.how === "fit" ? "Fitted" : "Found by an anchor"} to ${fitted.test || "a test"}, ${new Date(fitted.at).toLocaleString()}. Changing it clears this.`}
        >
            Fitted
        </span>
    ) : null;
    const value = settings[setting.key] ?? setting.default;
    const reset = set && (
        <button
            type="button"
            className="ff-reset"
            disabled={disabled}
            title="Back to its default"
            aria-label={`${setting.label} back to its default`}
            onClick={() => onSet(undefined)}
        >
            ↺
        </button>
    );
    if (setting.quantity === "choice") {
        return (
            <div className={`ff-setting${set ? " ff-setting-set" : ""}`} title={setting.help || undefined}>
                <label className="field ff-field">
                    <span>{setting.label}</span>
                    <select
                        value={String(value)}
                        disabled={disabled}
                        onChange={(event) =>
                            onSet(event.target.value === setting.default ? undefined : event.target.value)
                        }
                    >
                        {setting.choices.map((choice, index) => (
                            <option key={choice} value={choice}>
                                {setting.choice_labels[index] ?? choice}
                            </option>
                        ))}
                    </select>
                </label>
                {reset}
            </div>
        );
    }
    const si = typeof value === "number" ? value : Number(value);
    const shown = (limit: number) =>
        `${shownText(setting.quantity, limit, units)} ${unitLabel(setting.quantity, units)}`;
    return (
        <div className={`ff-setting${set ? " ff-setting-set" : ""}`} title={setting.help || undefined}>
            <CommitField
                label={setting.label}
                value={shownText(setting.quantity, si, units)}
                suffix={unitLabel(setting.quantity, units)}
                disabled={disabled}
                problemOf={(typed) => {
                    const read = typedValue(setting.quantity, typed, units);
                    if (read === null) {
                        return "That isn't a number";
                    }
                    if (setting.minimum !== null && read < setting.minimum * (1 - 1e-9)) {
                        return `At least ${shown(setting.minimum).trim()}`;
                    }
                    if (setting.maximum !== null && read > setting.maximum * (1 + 1e-9)) {
                        return `At most ${shown(setting.maximum).trim()}`;
                    }
                    return null;
                }}
                onCommit={(typed) => onSet(typedValue(setting.quantity, typed, units)!)}
            />
            {tag}
            {reset}
        </div>
    );
}

/** A custom part's fields: a name, a value, and a unit each, added and taken out here. */
function CustomFields({
    fields,
    disabled,
    onChange,
}: {
    fields: CustomField[];
    disabled: boolean;
    onChange: (fields: CustomField[]) => void;
}) {
    const cell = (index: number, key: keyof CustomField, label: string) => (
        <CommitCell
            label={`Field ${index + 1}'s ${label}`}
            placeholder={label[0]!.toUpperCase() + label.slice(1)}
            value={fields[index]![key]}
            disabled={disabled}
            onCommit={(typed) =>
                onChange(fields.map((one, at) => (at === index ? { ...one, [key]: typed.trim() } : one)))
            }
        />
    );
    return (
        <div className="ff-custom">
            <h3>Fields</h3>
            {fields.length === 0 && <p className="muted ff-small">No fields yet: add what this part needs.</p>}
            {fields.map((_, index) => (
                <div key={index} className="ff-custom-row">
                    {cell(index, "name", "name")}
                    {cell(index, "value", "value")}
                    {cell(index, "unit", "unit")}
                    <button
                        type="button"
                        className="ff-reset"
                        disabled={disabled}
                        aria-label={`Take out field ${index + 1}`}
                        title="Take this field out"
                        onClick={() => onChange(fields.filter((__, at) => at !== index))}
                    >
                        ×
                    </button>
                </div>
            ))}
            <button
                type="button"
                className="button-small"
                disabled={disabled}
                onClick={() => onChange([...fields, { name: "", value: "", unit: "" }])}
            >
                Add a field
            </button>
        </div>
    );
}

/** A small text box with no label of its own shown, changing what it's for when it's left or Enter is pressed. */
function CommitCell({
    label,
    placeholder,
    value,
    disabled,
    onCommit,
}: {
    label: string;
    placeholder: string;
    value: string;
    disabled: boolean;
    onCommit: (typed: string) => void;
}) {
    const [typed, setTyped] = useState(value);
    useEffect(() => setTyped(value), [value]);
    return (
        <input
            aria-label={label}
            placeholder={placeholder}
            value={typed}
            disabled={disabled}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={() => typed !== value && onCommit(typed)}
            onKeyDown={(event) => {
                if (event.key === "Enter") {
                    event.currentTarget.blur();
                } else if (event.key === "Escape") {
                    setTyped(value);
                }
            }}
        />
    );
}

/** A note's panel: its text, or its size. */
function NotePanel({
    note,
    readOnly,
    onNote,
}: {
    note: Note;
    readOnly: boolean;
    onNote: (id: string, change: Partial<Pick<Note, "text" | "w" | "h">>) => void;
}) {
    const size = (label: string, key: "w" | "h") => (
        <CommitField
            label={label}
            value={String(Math.round(note[key]))}
            disabled={readOnly}
            problemOf={(typed) =>
                Number.isFinite(Number(typed)) && typed.trim() !== "" ? null : "That isn't a number"
            }
            onCommit={(typed) => onNote(note.id, { [key]: Math.max(-2000, Math.min(2000, Number(typed))) })}
        />
    );
    const line = note.kind === "line" || note.kind === "arrow" || note.kind === "double";
    return (
        <section className="ff-inspector" aria-label="Inspector">
            <h2>{SHAPE_LABELS[note.kind]}</h2>
            <p className="muted ff-small">A note on the drawing: it isn&apos;t part of the network.</p>
            {note.kind === "text" ? (
                <CommitField
                    label="Text"
                    value={note.text}
                    disabled={readOnly}
                    multiline
                    onCommit={(typed) => onNote(note.id, { text: typed })}
                />
            ) : (
                <div className="ff-ends">
                    {size(line ? "Across" : "Width", "w")}
                    {size(line ? "Down" : "Height", "h")}
                </div>
            )}
        </section>
    );
}

export function Inspector({
    network,
    kinds,
    problems,
    unset,
    selection,
    readOnly,
    name,
    description,
    onRename,
    onType,
    onSetting,
    onReset,
    onConnect,
    onReverse,
    onDescribe,
    onFields,
    onInput,
    onNote,
    onUnits,
    onNetwork,
    test,
    testChannels,
    onMeasured,
    onFollow,
    onAddTest,
    onPickTest,
}: {
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    problems: ReadonlyMap<string, string>;
    unset: ReadonlyMap<string, string>; // what keeps a part from reading Yorg
    selection: ReadonlySet<string>;
    readOnly: boolean;
    name: string; // the network's
    description: string;
    onRename: (id: string, name: string) => void;
    onType: (id: string, choice: TypeChoice | null) => void;
    onSetting: (id: string, key: string, value: number | string | undefined) => void;
    onReset: (id: string, fixed: Values) => void;
    onConnect: (edge: string, end: End, attach: Attach | null) => void;
    onReverse: (edge: string) => void;
    onDescribe: (id: string, description: string) => void;
    onFields: (id: string, fields: CustomField[]) => void;
    onInput: (id: string, key: string, input: BoundaryInput | null, constant?: [string, number]) => void;
    onNote: (id: string, change: Partial<Pick<Note, "text" | "w" | "h">>) => void;
    onUnits: (units: NetworkUnits) => void;
    onNetwork: (change: { name?: string; description?: string }) => Promise<void>;
    test: TestConfig | undefined; // the picked test config
    testChannels: readonly YorgChannel[] | null; // its test's channels, once read
    onMeasured: (id: string, link: string, measured: Measured | null) => void;
    onFollow: (key: string, channel: string) => void;
    onAddTest: () => void;
    onPickTest: () => void;
}) {
    const [problem, setProblem] = useState<string | null>(null);
    const id = selection.size === 1 ? [...selection][0]! : undefined;
    const only = id === undefined ? undefined : partById(network, id);
    const note = id === undefined ? undefined : noteById(network, id);

    if (selection.size > 1) {
        return (
            <section className="ff-inspector" aria-label="Inspector">
                <h2>{selection.size} items selected</h2>
                <p className="muted ff-small">Drag them to move them together, or right-click for what they can do.</p>
            </section>
        );
    }

    if (note) {
        return <NotePanel note={note} readOnly={readOnly} onNote={onNote} />;
    }

    if (!only) {
        const metric = sameSetup(network.units.setup, METRIC_SETUP);
        return (
            <section className="ff-inspector" aria-label="Inspector">
                <h2>Network</h2>
                <CommitField
                    label="Name"
                    value={name}
                    disabled={readOnly}
                    problemOf={(typed) => (typed.trim() ? null : "A network needs a name")}
                    onCommit={(typed) =>
                        void onNetwork({ name: typed.trim() }).then(
                            () => setProblem(null),
                            (error: unknown) => setProblem(message(error)),
                        )
                    }
                />
                <CommitField
                    label="Description"
                    value={description}
                    disabled={readOnly}
                    multiline
                    onCommit={(typed) =>
                        void onNetwork({ description: typed.trim() }).then(
                            () => setProblem(null),
                            (error: unknown) => setProblem(message(error)),
                        )
                    }
                />
                {problem && <p className="ff-field-problem">{problem}</p>}
                <label className="field ff-field">
                    <span>Units</span>
                    <select
                        value={metric ? "metric" : "standard"}
                        disabled={readOnly}
                        onChange={(event) =>
                            onUnits({
                                ...network.units,
                                setup: event.target.value === "metric" ? METRIC_SETUP : STANDARD_SETUP,
                            })
                        }
                    >
                        <option value="standard">The team&apos;s: psi, in, L, K</option>
                        <option value="metric">Metric: bar, mm, L, K</option>
                    </select>
                </label>
                <label className="field ff-field">
                    <span>Pressures</span>
                    <select
                        value={network.units.gauge ? "gauge" : "absolute"}
                        disabled={readOnly}
                        onChange={(event) => onUnits({ ...network.units, gauge: event.target.value === "gauge" })}
                    >
                        <option value="gauge">Gauge, above the atmosphere</option>
                        <option value="absolute">Absolute</option>
                    </select>
                </label>
                <p className="muted ff-small">
                    {network.nodes.length} nodes and {network.edges.length} edges. Drag blocks from above onto the
                    canvas and pick each one&apos;s type here, then drag from a node&apos;s point onto an edge to
                    connect them: an edge&apos;s first connection is its inlet.
                </p>
            </section>
        );
    }

    const choices = typeChoices(only, kinds);
    const choice = choiceOf(only, kinds);
    const kind = only.type ? kinds.get(only.type) : undefined;
    const fixed = choice?.fixed ?? {};
    const all: Values = {
        ...Object.fromEntries((kind?.settings ?? []).map((one) => [one.key, one.default])),
        ...only.settings,
    };
    const followed = followedOf(only, kind);
    const hidden = new Set(followed.map((one) => one.setting));
    const shown = (kind?.settings ?? []).filter(
        (setting) => !(setting.key in fixed) && !hidden.has(setting.key) && applies(setting.only_when, all),
    );
    // The knob an anchor on this part moves (an edge's CdA, a line's fittings' K), and what it's anchored to.
    const anchoredKnobs = new Map<string, string>();
    for (const anchor of anchorsOf(network, kinds).filter((one) => one.part === only.id && isEdge(only))) {
        const row = measuredLinksOf(only, kind).find((one) => one.link.key === anchor.link);
        if (row) {
            anchoredKnobs.set(
                only.type === "line" ? "loss_coefficient" : "cda",
                `its ${linkWords(row)} is what was measured`,
            );
        }
    }
    const wrong = problems.get(only.id);
    const unread = unset.get(only.id);
    const nodeChoices = (end: End) => {
        if (!isEdge(only)) {
            return null;
        }
        const attach = only[end];
        const other = only[end === "source" ? "target" : "source"];
        const node = endNode(network, attach);
        return (
            <label className="field ff-field">
                <span>{end === "source" ? "From (inlet)" : "To (outlet)"}</span>
                <select
                    value={node?.id ?? ""}
                    disabled={readOnly}
                    title={node && attach ? `At ${node.name}'s ${PORT_LABELS[attach.port]} point` : undefined}
                    onChange={(event) => {
                        const picked = network.nodes.find((one) => one.id === event.target.value);
                        onConnect(only.id, end, picked ? nearestAttach(only, picked) : null);
                    }}
                >
                    <option value="">Not connected</option>
                    {network.nodes
                        .filter((one) => one.id !== other?.node)
                        .map((one) => (
                            <option key={one.id} value={one.id}>
                                {one.name}
                            </option>
                        ))}
                </select>
            </label>
        );
    };
    return (
        <section className="ff-inspector" aria-label="Inspector">
            <h2>{placeOf(only)}</h2>
            {wrong && <p className="ff-field-problem">{wrong}</p>}
            {unread && <p className="ff-field-problem ff-unset-text">{unread}</p>}
            <CommitField
                label="Name"
                value={only.name}
                disabled={readOnly}
                problemOf={(typed) => nameProblem(network, only.id, typed)}
                onCommit={(typed) => onRename(only.id, typed)}
            />
            {only.domain !== "custom" && (
                <label className="field ff-field">
                    <span>Type</span>
                    <select
                        value={choice ? String(choices.indexOf(choice)) : ""}
                        disabled={readOnly || choices.length === 0}
                        onChange={(event) =>
                            onType(only.id, event.target.value === "" ? null : choices[Number(event.target.value)]!)
                        }
                    >
                        <option value="">{choices.length === 0 ? "None yet in FullFlow" : "Pick a type"}</option>
                        {choices.map((one, index) => (
                            <option key={`${one.type}-${index}`} value={index}>
                                {one.label}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {kind && <p className="muted ff-small">{kind.help}</p>}
            {isEdge(only) && (
                <div className="ff-ends">
                    {nodeChoices("source")}
                    {nodeChoices("target")}
                    <button
                        type="button"
                        className="button-small"
                        disabled={readOnly || (only.source === null && only.target === null)}
                        onClick={() => onReverse(only.id)}
                    >
                        Reverse the flow
                    </button>
                </div>
            )}
            {only.domain === "custom" && (
                <CustomFields
                    fields={only.fields}
                    disabled={readOnly}
                    onChange={(fields) => onFields(only.id, fields)}
                />
            )}
            {kind && followed.length > 0 && (
                <div className="ff-settings ff-bounds">
                    <h3>{isEdge(only) ? "Command" : "Boundary values"}</h3>
                    {followed.map((one) => (
                        <BoundaryField
                            key={one.link.key}
                            followed={one}
                            settings={only.settings}
                            kind={kind}
                            input={only.inputs[one.link.key]}
                            units={network.units}
                            length={network.run.length}
                            disabled={readOnly}
                            test={
                                test && test.dataset !== null
                                    ? {
                                          name: test.name,
                                          dataset: test.dataset,
                                          test: test.test,
                                          start: test.start,
                                          channel: test.follows[`${only.id}.${one.link.key}`],
                                      }
                                    : undefined
                            }
                            onFollow={(channel) => onFollow(`${only.id}.${one.link.key}`, channel)}
                            onConstant={(value) => onSetting(only.id, one.setting, value)}
                            onInput={(input, constant) =>
                                onInput(
                                    only.id,
                                    one.link.key,
                                    input,
                                    constant === undefined ? undefined : [one.setting, constant],
                                )
                            }
                        />
                    ))}
                </div>
            )}
            {shown.length > 0 && (
                <div className="ff-settings">
                    <div className="ff-settings-head">
                        <h3>Settings</h3>
                        <button
                            type="button"
                            className="button-small"
                            disabled={readOnly || Object.keys(only.settings).every((key) => key in fixed)}
                            onClick={() => onReset(only.id, fixed)}
                        >
                            All to defaults
                        </button>
                    </div>
                    {shown.map((setting) => (
                        <SettingField
                            key={setting.key}
                            setting={setting}
                            settings={only.settings}
                            units={network.units}
                            disabled={readOnly}
                            fitted={only.fitted[setting.key]}
                            anchored={anchoredKnobs.get(setting.key)}
                            onSet={(value) => onSetting(only.id, setting.key, value)}
                        />
                    ))}
                </div>
            )}
            <MeasuredSection
                part={only}
                kind={kind}
                network={network}
                test={test}
                channels={testChannels}
                disabled={readOnly}
                onMeasured={(link, measured) => onMeasured(only.id, link, measured)}
                onAddTest={onAddTest}
                onPickTest={onPickTest}
            />
            <CommitField
                label="Description"
                value={only.description}
                disabled={readOnly}
                multiline
                onCommit={(typed) => onDescribe(only.id, typed.trim())}
            />
        </section>
    );
}
