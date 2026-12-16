import { useEffect, useState, type KeyboardEvent } from "react";
import { METRIC_SETUP, sameSetup, STANDARD_SETUP } from "../diagram/units";
import { applies, type PartKind, type Setting } from "../systemModels";
import { isEdge, nameProblem, partById, type End, type Network, type NetworkUnits, type Values } from "./network";
import { shownText, typedValue, unitLabel } from "./units";

// The inspector, below the parts library: what's selected. One part: its kind, its name (FullFlow's, which no two
// share), an edge's nodes, and its settings from Yorg's catalog, in the network's units, those that matter for it as
// it's set up (an ullage's only with an ullage); one that's changed shows it, and goes back to its default. Nothing:
// the network's name, description, and units.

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
    onSet,
}: {
    setting: Setting;
    settings: Values;
    units: NetworkUnits;
    disabled: boolean;
    onSet: (value: number | string | undefined) => void;
}) {
    const set = setting.key in settings;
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
            {reset}
        </div>
    );
}

export function Inspector({
    network,
    kinds,
    problems,
    selection,
    readOnly,
    name,
    description,
    onRename,
    onSetting,
    onReset,
    onConnect,
    onReverse,
    onUnits,
    onNetwork,
}: {
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    problems: ReadonlyMap<string, string>;
    selection: ReadonlySet<string>;
    readOnly: boolean;
    name: string; // the network's
    description: string;
    onRename: (id: string, name: string) => void;
    onSetting: (id: string, key: string, value: number | string | undefined) => void;
    onReset: (id: string) => void;
    onConnect: (edge: string, end: End, node: string | null) => void;
    onReverse: (edge: string) => void;
    onUnits: (units: NetworkUnits) => void;
    onNetwork: (change: { name?: string; description?: string }) => Promise<void>;
}) {
    const [problem, setProblem] = useState<string | null>(null);
    const only = selection.size === 1 ? partById(network, [...selection][0]!) : undefined;

    if (selection.size > 1) {
        return (
            <section className="ff-inspector" aria-label="Inspector">
                <h2>{selection.size} parts selected</h2>
                <p className="muted ff-small">Drag them to move them together, or right-click for what they can do.</p>
            </section>
        );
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
                    {network.nodes.length} nodes and {network.edges.length} components. Drag parts from above onto the
                    canvas, then drag each component&apos;s inlet (left) and outlet (right) to the nodes it joins.
                </p>
            </section>
        );
    }

    const kind = kinds.get(only.type);
    const all: Values = {
        ...Object.fromEntries((kind?.settings ?? []).map((one) => [one.key, one.default])),
        ...only.settings,
    };
    const shown = (kind?.settings ?? []).filter((setting) => applies(setting.only_when, all));
    const wrong = problems.get(only.id);
    const nodeChoices = (end: End) => {
        if (!isEdge(only)) {
            return null;
        }
        return (
            <label className="field ff-field">
                <span>{end === "source" ? "From" : "To"}</span>
                <select
                    value={only[end] ?? ""}
                    disabled={readOnly}
                    onChange={(event) => onConnect(only.id, end, event.target.value || null)}
                >
                    <option value="">Not connected</option>
                    {network.nodes
                        .filter((node) => node.id !== only[end === "source" ? "target" : "source"])
                        .map((node) => (
                            <option key={node.id} value={node.id}>
                                {node.name}
                            </option>
                        ))}
                </select>
            </label>
        );
    };
    return (
        <section className="ff-inspector" aria-label="Inspector">
            <h2>{kind?.label ?? only.type}</h2>
            {kind && <p className="muted ff-small">{kind.help}</p>}
            {wrong && <p className="ff-field-problem">{wrong}</p>}
            <CommitField
                label="Name"
                value={only.name}
                disabled={readOnly}
                problemOf={(typed) => nameProblem(network, only.id, typed)}
                onCommit={(typed) => onRename(only.id, typed)}
            />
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
            {shown.length > 0 && (
                <div className="ff-settings">
                    <div className="ff-settings-head">
                        <h3>Settings</h3>
                        <button
                            type="button"
                            className="button-small"
                            disabled={readOnly || Object.keys(only.settings).length === 0}
                            onClick={() => onReset(only.id)}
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
                            onSet={(value) => onSetting(only.id, setting.key, value)}
                        />
                    ))}
                </div>
            )}
        </section>
    );
}
