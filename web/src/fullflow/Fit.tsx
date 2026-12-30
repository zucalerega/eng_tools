import { useState } from "react";
import { Dialog } from "../components";
import { MenuHelp } from "../MenuHelp";
import { applies, defaultsOf, type PartKind, type Setting } from "../systemModels";
import { anchorsOf, edgeKnob, measuredOf, measuredName } from "./measured";
import { isEdge, partById, partsOf, type Network, type Part, settingsRun } from "./network";
import type { FitProgress, RunResult } from "./runs";
import { membersOf, spread, wholeOf } from "./segments";
import { correlationOf } from "./solids";
import { differenceText, shownText, unitLabel } from "./units";

// Fit… beside Run: pick up to 8 knobs (settings marked tunable), and the server runs the network again and again,
// turning them until it best matches what the picked test config measured (but what's anchored, which holds in each
// try), as its Properties say, for up to 30 minutes. What it found is shown beside where each knob started, with how far
// the model was from each channel before and after; Apply sets them all (one change, to undo at once), each marked
// Fitted. The best run is kept, as a run of its own ("Run 4 · fit").

export const MAX_KNOBS = 8; // the server's: each costs a run per try

export interface Knob {
    part: string;
    key: string;
}

/** A fit going, or done: what it was asked, and how it's gone. */
export interface Fitting {
    id: string;
    network: Network; // as it was fitted
    knobs: Knob[];
    progress: FitProgress | null;
    result: RunResult | null;
    failed: string | null;
    kept: string | null; // what the best run was kept as
}

/** The part a knob is of, and its setting: a segmentized node's (segments.ts) is one, on the lines between its segments, and so
 * is a heat edge's to all of one's segments, whether it's named by the whole or by one of them, as a fit's result does. */
export function knobAt(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    knob: Knob,
): { part: Part | undefined; setting: Setting | undefined } {
    const part = partById(network, wholeOf(knob.part).whole);
    const cut = part && !isEdge(part) && part.segments !== null && wholeOf(knob.part).kind !== "segment";
    const on = cut ? membersOf(spread(network), part.id).find(isEdge) : part;
    return { part, setting: on && kinds.get(on.type)?.settings.find((one) => one.key === knob.key) };
}

/** A knob as a fit's sent it: a whole's, on the first of its edges, and the rest with it. */
export function knobSent(network: Network, knob: Knob): Knob & { also?: string[] } {
    const [first, ...rest] = membersOf(spread(network), knob.part)
        .filter(isEdge)
        .map((one) => one.id);
    return first === undefined || first === knob.part ? knob : { part: first, key: knob.key, also: rest };
}

const knobKey = (knob: Knob) => `${knob.part}.${knob.key}`;

/** The knobs a fit can turn: each fluid part's tunable settings, as it's set up, but those an anchor moves. */
export function knobsOf(network: Network, kinds: ReadonlyMap<string, PartKind>): { part: Part; setting: Setting }[] {
    const anchored = new Set(
        anchorsOf(network, kinds).flatMap((one) => {
            const part = partById(network, one.part);
            return part && isEdge(part) ? [`${part.id}.${edgeKnob(part.type)}`] : [];
        }),
    );
    return partsOf(network).flatMap((part) => {
        const kind = kinds.get(part.type);
        if (kind && part.domain === "thermal" && isEdge(part)) {
            // A given convection coefficient, one for all the segments it's to.
            return correlationOf(part.settings).key === "user"
                ? kind.settings.map((setting) => ({ part, setting }))
                : [];
        }
        if (!kind || part.domain !== "fluid") {
            return [];
        }
        if (!isEdge(part) && part.segments !== null) {
            const { setting } = knobAt(network, kinds, { part: part.id, key: "roughness" }); // its lines', as one
            return setting ? [{ part, setting }] : [];
        }
        const settings = {
            ...defaultsOf(kind),
            ...settingsRun(part, network.run),
        };
        return kind.settings
            .filter((setting) => setting.tunable && applies(setting.only_when, settings))
            .filter((setting) => !anchored.has(`${part.id}.${setting.key}`))
            .map((setting) => ({ part, setting }));
    });
}

/** A knob's value now, in SI. */
export const valueOf = (network: Network, kinds: ReadonlyMap<string, PartKind>, knob: Knob): number | null => {
    const { part, setting } = knobAt(network, kinds, knob);
    const value = part?.settings[knob.key] ?? setting?.default;
    return typeof value === "number" ? value : null;
};

/** How much closer the fit came, as a share of where it started: "62%", "99.8%". */
const percent = (share: number) =>
    share >= 0.99 ? `${Math.min(99.9, share * 100).toFixed(1)}%` : `${Math.round(share * 100)}%`;

export function FitDialog({
    network,
    kinds,
    fitting,
    blocked,
    onStart,
    onStop,
    onApply,
    onClose,
}: {
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    fitting: Fitting | null;
    blocked: string | null; // what keeps the network from running
    onStart: (knobs: Knob[]) => void;
    onStop: () => void;
    onApply: (found: { part: string; key: string; value: number }[]) => void;
    onClose: () => void;
}) {
    const knobs = knobsOf(network, kinds);
    const [picked, setPicked] = useState<Knob[]>(fitting?.knobs ?? []);
    const compared = measuredOf(network, kinds).filter((one) => !(one.measured.anchor && one.link.anchorable));
    const units = network.units;
    const named = (knob: Knob, of: Network = network) => {
        const { part, setting } = knobAt(of, kinds, knob);
        return { part, setting, label: part && setting ? `${part.name} · ${setting.label}` : knobKey(knob) };
    };
    const shown = (knob: Knob, value: number | null | undefined) => {
        const { setting } = named(knob);
        if (value == null || !setting) {
            return "—";
        }
        return `${shownText(setting.quantity, value, units)} ${unitLabel(setting.quantity, units)}`.trim();
    };

    if (fitting && fitting.result === null && fitting.failed === null) {
        const progress = fitting.progress;
        return (
            <Dialog
                title="Fitting…"
                cancel="Close"
                confirm="Stop"
                danger
                onConfirm={onStop}
                onCancel={onClose}
                help={
                    <MenuHelp
                        label="Fit progress"
                        title="Fitting in progress"
                        bullets={[
                            "Tests knob combinations one run at a time to lower RMS error vs. the test.",
                            "Closing this dialog keeps the fit running in the background.",
                            "Stop ends early and keeps the best solution found so far.",
                        ]}
                    />
                }
            >
                <p>
                    {progress?.tries ? `${progress.tries} tries` : "Starting"} · {Math.round(progress?.elapsed ?? 0)} s
                    {progress?.cost_start && progress.cost !== undefined
                        ? ` · ${percent(1 - progress.cost / progress.cost_start)} closer than where it started`
                        : ""}
                </p>
                <table className="ff-fit-table">
                    <thead>
                        <tr>
                            <th>Knob</th>
                            <th>Started at</th>
                            <th>Best so far</th>
                        </tr>
                    </thead>
                    <tbody>
                        {fitting.knobs.map((knob, index) => (
                            <tr key={knobKey(knob)}>
                                <td>{named(knob, fitting.network).label}</td>
                                <td>{shown(knob, valueOf(fitting.network, kinds, knob))}</td>
                                <td>{shown(knob, progress?.values?.[index])}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Dialog>
        );
    }

    if (fitting?.result?.fit) {
        const found = fitting.result.fit;
        const changed = found.knobs.filter((knob) => {
            const now = valueOf(network, kinds, knob);
            return now === null || Math.abs(now - knob.start) > 1e-12 * Math.max(1, Math.abs(knob.start));
        });
        const gone = found.knobs.filter((knob) => !knobAt(network, kinds, knob).setting);
        return (
            <Dialog
                title={found.stopped ? "Fit stopped: the best it found" : "Fit done"}
                cancel="Close"
                confirm="Apply"
                disabled={gone.length === found.knobs.length}
                onConfirm={() =>
                    onApply(
                        found.knobs
                            .filter((knob) => knobAt(network, kinds, knob).setting)
                            .map(({ part, key, value }) => ({ part, key, value })),
                    )
                }
                onCancel={onClose}
                wide
                help={
                    <MenuHelp
                        label="Fit results"
                        title="Fit results"
                        bullets={[
                            "Compare each knob's starting and fitted value plus before/after RMS error.",
                            "Apply updates all fitted knobs in one undoable step (Ctrl+Z reverts).",
                            "Applied values show a Fitted badge with ↺ to restore the pre-fit value.",
                            "The best run is saved in History as a separate 'fit' run.",
                        ]}
                        moreTo="/fullflow/help"
                    />
                }
            >
                <p>
                    {found.tries} tries
                    {found.cost_start > 0
                        ? `, ${percent(1 - found.cost / found.cost_start)} closer than where it started`
                        : ""}
                    {fitting.kept ? `. Its best run is kept as ${fitting.kept}.` : "."}
                </p>
                <table className="ff-fit-table">
                    <thead>
                        <tr>
                            <th>Knob</th>
                            <th>Started at</th>
                            <th>Found</th>
                        </tr>
                    </thead>
                    <tbody>
                        {found.knobs.map((knob) => (
                            <tr key={knobKey(knob)}>
                                <td>{named(knob, fitting.network).label}</td>
                                <td>{shown(knob, knob.start)}</td>
                                <td>
                                    <strong>{shown(knob, knob.value)}</strong>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <FitErrors network={fitting.network} kinds={kinds} result={fitting.result} />
                {changed.length > 0 && (
                    <p className="notice notice-warning">
                        {changed.map((knob) => named(knob).label).join(", ")} {changed.length === 1 ? "was" : "were"}{" "}
                        changed since the fit started: Apply sets {changed.length === 1 ? "it" : "them"} to what the fit
                        found anyway.
                    </p>
                )}
                {gone.length > 0 && (
                    <p className="notice notice-warning">
                        {gone.map((knob) => named(knob, fitting.network).label).join(", ")}: the part is gone, so it
                        isn&apos;t applied.
                    </p>
                )}
            </Dialog>
        );
    }

    const full = picked.length >= MAX_KNOBS;
    const reason =
        blocked ??
        (compared.length === 0
            ? "Nothing measured is left to fit to: measure a part by a channel of the test config's test (and leave it unanchored)"
            : picked.length === 0
              ? "Pick the knobs to fit"
              : null);
    return (
        <Dialog
            title="Fit the network to the test"
            confirm="Fit"
            disabled={reason !== null}
            onConfirm={() => onStart(picked)}
            onCancel={onClose}
            wide
            help={
                <MenuHelp
                    label="Fit to Data"
                    title="Fit to Data"
                    bullets={[
                        "Tunes up to 8 unanchored knobs (e.g., CdA, roughness, heat transfer) to match test data.",
                        "Anchored channels stay pinned during every trial run.",
                        "Requires an active test config with at least one measured, unanchored channel.",
                        "Each trial runs once per knob, so fewer knobs and larger steps finish faster (30 min limit).",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            {fitting?.failed && <p className="notice notice-error">The fit didn&apos;t go: {fitting.failed}</p>}
            <p className="ff-small">
                Pick up to {MAX_KNOBS} knobs. The fit runs the network again and again, as its Properties say, turning
                them until it best matches{" "}
                {compared.length > 0 ? (
                    <strong>
                        {compared
                            .map((one) =>
                                measuredName(one.part, kinds.get(one.part.type), one.link.link).replace(
                                    " (measured)",
                                    "",
                                ),
                            )
                            .join(", ")}
                    </strong>
                ) : (
                    "what the test measured"
                )}
                ; anchors hold in each try. Each try is a run for every knob picked, so fewer knobs (and a longer time
                step) fit faster; it stops after 30 minutes with the best it found.
            </p>
            {knobs.length === 0 ? (
                <p className="muted">No part has a knob to fit: valves, orifices, lines, and tanks do.</p>
            ) : (
                <ul className="ff-fit-knobs">
                    {knobs.map(({ part, setting }) => {
                        const knob = { part: part.id, key: setting.key };
                        const on = picked.some((one) => knobKey(one) === knobKey(knob));
                        return (
                            <li key={knobKey(knob)}>
                                <label className="ff-check">
                                    <input
                                        type="checkbox"
                                        checked={on}
                                        disabled={!on && full}
                                        onChange={(event) =>
                                            setPicked(
                                                event.target.checked
                                                    ? [...picked, knob]
                                                    : picked.filter((one) => knobKey(one) !== knobKey(knob)),
                                            )
                                        }
                                    />{" "}
                                    {part.name} · {setting.label}{" "}
                                    <span className="muted">{shown(knob, valueOf(network, kinds, knob))}</span>
                                </label>
                            </li>
                        );
                    })}
                </ul>
            )}
            {reason && picked.length > 0 && <p className="ff-field-problem">{reason}</p>}
        </Dialog>
    );
}

/** How far the model was from each channel it's compared with, where the fit started and where it ended. */
function FitErrors({
    network,
    kinds,
    result,
}: {
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    result: RunResult;
}) {
    const rows = (result.fit?.compared ?? []).flatMap((one) => {
        const [partId = "", key = ""] = one.output.split(".", 2);
        const part = partById(spread(network), partId);
        const kind = part && kinds.get(part.type);
        const output = kind && [...kind.outputs, ...(kind.details ?? [])].find((each) => each.key === key);
        if (!part || !output) {
            return [];
        }
        const shown = (value: number | null) =>
            value === null ? "—" : differenceText(output.quantity, value, network.units);
        return [
            {
                name: `${part.name} · ${output.key === "mass_flow" ? "Mass flow" : output.label}`,
                before: shown(one.rms_start),
                after: shown(one.rms),
            },
        ];
    });
    if (rows.length === 0) {
        return null;
    }
    return (
        <table className="ff-fit-table">
            <thead>
                <tr>
                    <th>Off from the test by (RMS)</th>
                    <th>Before</th>
                    <th>After</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((row) => (
                    <tr key={row.name}>
                        <td>{row.name}</td>
                        <td>{row.before}</td>
                        <td>
                            <strong>{row.after}</strong>
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
