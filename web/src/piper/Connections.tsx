import {
    CONNECTION_SIZES,
    CONNECTION_TYPES,
    isPortEnd,
    JOINT_KINDS,
    MAX_MATERIAL,
    SEXES,
    type Connection,
    type Drawing,
    type FittingChoice,
    type JointKind,
    type Line,
    type Part,
} from "./drawing";
import { setFitting, setJoint, setPorts, updatePart } from "./edit";
import {
    describe,
    endFitting,
    fittingSummary,
    hasConnections,
    isTube,
    isWeld,
    jointFitting,
    jointSummary,
    junctionFitting,
    LINE_ENDS,
    portConnection,
    portName,
    type LineEnd,
} from "./fittings";
import { kindOf } from "./library/index";
import { partsById } from "./ports";
import type { EditorStore } from "./store";
import { useId } from "react";
import { setupOf, UnitInput } from "./fields";
import { MASS, type Field } from "./library/kinds";
import type { UnitSetup } from "./units";

// The inspector's connections, folded away until they're wanted: what each of a part's ports is, and the fitting at each
// of a line's ends, as worked out, with what can be chosen of it instead; or, for a line that's a joint with no tube,
// its one fitting or its flange.

const KEYS = [
    { key: "type", label: "type", options: CONNECTION_TYPES },
    { key: "size", label: "size", options: CONNECTION_SIZES },
    { key: "sex", label: "sex", options: SEXES },
] as const;

/** What the inspector shows of a line's end: a component's fitting, or its leg of a tee (nothing in a port). */
interface ShownEnd {
    end: LineEnd;
    where: string;
    summary: string;
    inPort: Connection | null;
    tube: Connection;
    nut: boolean;
    adapter: boolean; // there's an adapter at it (a mass is said of what's there to weigh)
    reducing: boolean;
    welded: boolean; // a side of it is welded on, so its weld's filler can be said
}

const SHORT: Record<string, string> = { male: "M", female: "F" };

/**
 * A connection's type, size, and sex, side by side: each blank for `blank`, which says what that means. A weld has no
 * sex, so it has no choice of one.
 */
function ConnectionRow({
    name,
    label,
    value,
    blank,
    onChange,
}: {
    name: string; // what it is, for its choices' names
    label: string;
    value: Connection;
    blank: (key: keyof Connection) => string;
    onChange: (key: keyof Connection, value: string) => void;
}) {
    const welded = (value.type ?? blank("type")) === "Weld";
    return (
        <div className="piper-connection">
            <span className="piper-connection-name">{label}</span>
            {KEYS.filter(({ key }) => !(welded && key === "sex")).map(({ key, label: what, options }) => (
                <select
                    key={key}
                    aria-label={`${name} ${what}`}
                    value={value[key] ?? ""}
                    onChange={(event) => onChange(key, event.target.value)}
                >
                    <option value="">{blank(key)}</option>
                    {options.map((option) => (
                        <option key={option} value={option}>
                            {key === "sex" ? SHORT[option] : option}
                        </option>
                    ))}
                </select>
            ))}
        </div>
    );
}

const BLANK: Record<keyof Connection, string> = { type: "Type", size: "Size", sex: "M/F" };

/** A weld's filler metal: left blank, not said. */
function FillerInput({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) {
    return (
        <label className="piper-fitting-material">
            Filler
            <input
                aria-label={name}
                value={value}
                maxLength={MAX_MATERIAL}
                placeholder="ER316L"
                onChange={(event) => onChange(event.target.value)}
            />
        </label>
    );
}

/** A fitting's material: left blank, it's what `standard` says (its line's), else nothing. */
function MaterialInput({
    name,
    value,
    standard,
    onChange,
}: {
    name: string;
    value: string;
    standard: string;
    onChange: (value: string) => void;
}) {
    return (
        <label className="piper-fitting-material">
            Material
            <input
                aria-label={name}
                value={value}
                maxLength={MAX_MATERIAL}
                placeholder={standard ? `${standard}, the line's` : "316 SS"}
                onChange={(event) => onChange(event.target.value)}
            />
        </label>
    );
}

const FITTING_MASS: Field = { ...MASS, placeholder: "45 g" };

/** A fitting's mass, in the diagram's unit of mass: its whole set at one end (adapter, B-nut, and sleeve), or a joint's. */
function MassInput({
    name,
    value,
    setup,
    onChange,
}: {
    name: string;
    value: string;
    setup: UnitSetup;
    onChange: (value: string) => void;
}) {
    const id = useId();
    return (
        <label className="piper-fitting-material">
            Mass
            <UnitInput
                id={id}
                field={FITTING_MASS}
                dimension="mass"
                value={value}
                setup={setup}
                name={name}
                onChange={onChange}
            />
        </label>
    );
}

/** What each of a part's ports is; with more than one, a row that says them all at once. */
export function PortsSection({ store, part }: { store: EditorStore; part: Part }) {
    if (!hasConnections(part)) {
        return null;
    }
    const ports = kindOf(part.kind).ports(part);
    const set = (ids: string[], key: keyof Connection, value: string) =>
        store.commit(
            setPorts(store.getState().drawing, part.id, ids, key, value),
            undefined,
            `${part.id}:ports-${key}`,
        );
    const found = ports.map((port) => portConnection(part, port.id));
    const all: Connection = {};
    for (const { key } of KEYS) {
        if (found.every((entry) => entry[key] === found[0]![key]) && found[0]![key]) {
            Object.assign(all, { [key]: found[0]![key] });
        }
    }
    const unsaid = found.filter((entry) => !entry.type || !entry.size || (!entry.sex && !isWeld(entry))).length;
    return (
        <details className="piper-connections">
            <summary>
                Ports <span className="muted">{unsaid > 0 ? `${unsaid} of ${ports.length} not set` : "all set"}</span>
            </summary>
            {ports.length > 1 && (
                <ConnectionRow
                    name="All ports"
                    label="All"
                    value={all}
                    blank={(key) => (found.some((entry) => entry[key]) ? "Mixed" : BLANK[key])}
                    onChange={(key, value) =>
                        set(
                            ports.map((port) => port.id),
                            key,
                            value,
                        )
                    }
                />
            )}
            {ports.map((port) => {
                const name = portName(part, port.id);
                return (
                    <ConnectionRow
                        key={port.id}
                        name={`Port ${name}`}
                        label={name}
                        value={portConnection(part, port.id)}
                        blank={(key) => BLANK[key]}
                        onChange={(key, value) => set([port.id], key, value)}
                    />
                );
            })}
        </details>
    );
}

/** A tee's fitting, as its lines make it: each leg is chosen on its line, and its material here. */
export function JunctionSection({ store, drawing, part }: { store: EditorStore; drawing: Drawing; part: Part }) {
    const tee = junctionFitting(drawing, part);
    if (!tee) {
        return null;
    }
    const first = (tee.legs[0]!.line.props.material ?? "").trim();
    const setMaterial = (value: string) =>
        store.commit(
            updatePart(store.getState().drawing, part.id, (now) => {
                const props: Record<string, string> = { ...now.props, material: value };
                if (!value) {
                    delete props.material;
                }
                return { ...now, props };
            }),
            undefined,
            `${part.id}:material`,
        );
    return (
        <div className="piper-connections-tee">
            <h3 className="piper-subhead">{tee.name}</h3>
            <ul>
                {tee.legs.map((leg) => (
                    <li key={`${leg.line.id}-${leg.end}`}>
                        {describe(leg.tube)}
                        {leg.nut && " + B-nut & sleeve"}
                    </li>
                ))}
            </ul>
            <MaterialInput
                name={`${tee.name} material`}
                value={part.props.material ?? ""}
                standard={first}
                onChange={setMaterial}
            />
            <p className="muted piper-small">
                {tee.reducing && "Reducing: its legs aren't all one size. "}
                Select a line to change its leg.
            </p>
        </div>
    );
}

/** The fittings at a line's ends, each folded to a line that says what it is; or, for a joint, its one fitting. */
export function FittingsSection({ store, drawing, line }: { store: EditorStore; drawing: Drawing; line: Line }) {
    if (!isTube(line)) {
        return null;
    }
    const parts = partsById(drawing);
    const material = (line.props.material ?? "").trim();
    const nameOf = (part: Part, port: string) => `${part.tag || kindOf(part.kind).name} · ${portName(part, port)}`;
    const ends = LINE_ENDS.flatMap((end): ShownEnd[] => {
        const at = line[end];
        const part = isPortEnd(at) ? parts.get(at.part) : undefined;
        if (!isPortEnd(at) || !part) {
            return [];
        }
        const fitting = endFitting(parts, line, end);
        if (fitting) {
            return [{ ...fitting, end, where: nameOf(part, at.port), summary: fittingSummary(fitting) }];
        }
        const tee = junctionFitting(drawing, part);
        const leg = tee?.legs.find((entry) => entry.line.id === line.id && entry.end === end);
        if (!tee || !leg) {
            return [];
        }
        const summary = `${describe(leg.tube)}${leg.nut ? " + B-nut & sleeve" : ""}`;
        return [
            {
                end,
                where: tee.name,
                summary,
                inPort: null,
                tube: leg.tube,
                nut: leg.nut,
                adapter: false,
                reducing: false,
                welded: isWeld(leg.tube),
            },
        ];
    });
    const choose = (end: LineEnd, change: (choice: FittingChoice) => FittingChoice | null) =>
        store.commit(
            setFitting(store.getState().drawing, line.id, end, change),
            undefined,
            `${line.id}:fitting-${end}`,
        );
    const side = (end: LineEnd, which: "port" | "tube", key: keyof Connection, value: string) =>
        choose(end, (now) => {
            const connection: Record<string, string> = { ...now[which] };
            if (value) {
                connection[key] = value;
            } else {
                delete connection[key];
            }
            const next: FittingChoice = { ...now, [which]: connection as Connection };
            if (Object.keys(connection).length === 0) {
                delete next[which];
            }
            return next;
        });
    const setEndMaterial = (end: LineEnd, value: string) =>
        choose(end, (now) => {
            const next: FittingChoice = { ...now, material: value };
            if (!value) {
                delete next.material;
            }
            return next;
        });
    const setEndMass = (end: LineEnd, value: string) =>
        choose(end, (now) => {
            const next: FittingChoice = { ...now, mass: value };
            if (!value) {
                delete next.mass;
            }
            return next;
        });
    const setEndFiller = (end: LineEnd, value: string) =>
        choose(end, (now) => {
            const next: FittingChoice = { ...now, filler: value };
            if (!value) {
                delete next.filler;
            }
            return next;
        });
    const joint = jointFitting(parts, line);
    const setKind = (kind: JointKind | "") =>
        store.commit(
            setJoint(store.getState().drawing, line.id, (now) => (kind ? { ...now, kind } : null)),
            undefined,
            `${line.id}:joint`,
        );
    const auto = (connection: Connection) => (key: keyof Connection) => {
        const value = connection[key];
        return value ? (key === "sex" ? SHORT[value]! : value) : BLANK[key];
    };
    return (
        <div className="piper-fittings">
            <h3 className="piper-subhead">Fittings</h3>
            <label className="piper-joint">
                Connection
                <select
                    aria-label="Connection"
                    value={line.joint?.kind ?? ""}
                    onChange={(event) => setKind(event.target.value as JointKind | "")}
                >
                    <option value="">Tube</option>
                    {JOINT_KINDS.map((entry) => (
                        <option key={entry.value} value={entry.value}>
                            {entry.label}
                        </option>
                    ))}
                </select>
            </label>
            {joint ? (
                <JointDetails
                    store={store}
                    line={line}
                    joint={joint}
                    auto={auto}
                    side={side}
                    setup={setupOf(drawing)}
                />
            ) : (
                ends.map(({ end, where, summary, inPort, tube, nut, adapter, reducing, welded }) => {
                    const choice = line.fittings?.[end];
                    // A mass or a weld's filler is no choice of fitting: neither makes it one set by hand.
                    const byHand = !!choice && Object.keys(choice).some((key) => key !== "mass" && key !== "filler");
                    return (
                        <details key={end} className="piper-connections">
                            <summary>
                                {where}
                                <span className="muted">
                                    {summary}
                                    {byHand && " (set by hand)"}
                                </span>
                            </summary>
                            {reducing && (
                                <p className="piper-warning">Reducing: the port and the tube are different sizes.</p>
                            )}
                            {inPort && (
                                <ConnectionRow
                                    name={`${where} port side`}
                                    label="Port side"
                                    value={choice?.port ?? {}}
                                    blank={auto(inPort)}
                                    onChange={(key, value) => side(end, "port", key, value)}
                                />
                            )}
                            <ConnectionRow
                                name={`${where} tube side`}
                                label="Tube side"
                                value={choice?.tube ?? {}}
                                blank={auto(tube)}
                                onChange={(key, value) => side(end, "tube", key, value)}
                            />
                            {/* A tube welded on has no B-nut; welded straight in, nothing there has a material. */}
                            {!isWeld(tube) && (
                                <label className="check">
                                    <input
                                        type="checkbox"
                                        checked={nut}
                                        onChange={(event) =>
                                            choose(end, (now) => ({ ...now, nut: event.target.checked }))
                                        }
                                    />
                                    B-nut &amp; sleeve
                                </label>
                            )}
                            {(adapter || !isWeld(tube)) && (
                                <MaterialInput
                                    name={`${where} material`}
                                    value={choice?.material ?? ""}
                                    standard={material}
                                    onChange={(value) => setEndMaterial(end, value)}
                                />
                            )}
                            {welded && (
                                <FillerInput
                                    name={`${where} filler`}
                                    value={choice?.filler ?? ""}
                                    onChange={(value) => setEndFiller(end, value)}
                                />
                            )}
                            {(adapter || nut) && (
                                <MassInput
                                    name={`${where} mass`}
                                    value={choice?.mass ?? ""}
                                    setup={setupOf(drawing)}
                                    onChange={(value) => setEndMass(end, value)}
                                />
                            )}
                            {byHand && (
                                <button
                                    type="button"
                                    className="button-small"
                                    onClick={() => choose(end, (now) => keptOf(now))}
                                >
                                    Back to automatic
                                </button>
                            )}
                        </details>
                    );
                })
            )}
        </div>
    );
}

/** What going back to automatic keeps of a fitting's choices: its mass and its weld's filler, which aren't choices. */
function keptOf(choice: FittingChoice): FittingChoice | null {
    const kept: FittingChoice = {
        ...(choice.mass ? { mass: choice.mass } : {}),
        ...(choice.filler ? { filler: choice.filler } : {}),
    };
    return Object.keys(kept).length > 0 ? kept : null;
}

/**
 * A joint's fitting: each side, in the port at its end, and its material; or a flange's material; or a weld's filler,
 * which has no fitting to weigh or say the material of.
 */
function JointDetails({
    store,
    line,
    joint,
    auto,
    side,
    setup,
}: {
    store: EditorStore;
    setup: UnitSetup;
    line: Line;
    joint: NonNullable<ReturnType<typeof jointFitting>>;
    auto: (connection: Connection) => (key: keyof Connection) => string;
    side: (end: LineEnd, which: "port", key: keyof Connection, value: string) => void;
}) {
    const setMaterial = (value: string) =>
        store.commit(
            setJoint(store.getState().drawing, line.id, (now) => {
                const next = { ...now! };
                if (value) {
                    next.material = value;
                } else {
                    delete next.material;
                }
                return next;
            }),
            undefined,
            `${line.id}:joint-material`,
        );
    const setFiller = (value: string) =>
        store.commit(
            setJoint(store.getState().drawing, line.id, (now) => {
                const next = { ...now! };
                if (value) {
                    next.filler = value;
                } else {
                    delete next.filler;
                }
                return next;
            }),
            undefined,
            `${line.id}:joint-filler`,
        );
    const setMass = (value: string) =>
        store.commit(
            setJoint(store.getState().drawing, line.id, (now) => {
                const next = { ...now! };
                if (value) {
                    next.mass = value;
                } else {
                    delete next.mass;
                }
                return next;
            }),
            undefined,
            `${line.id}:joint-mass`,
        );
    // A weld shows no choice of fitting to go back from.
    const chosen =
        joint.kind !== "weld" && (LINE_ENDS.some((end) => line.fittings?.[end]?.port) || !!line.joint?.material);
    const automatic = () => {
        let drawing = store.getState().drawing;
        for (const end of LINE_ENDS) {
            drawing = setFitting(drawing, line.id, end, (now) => {
                const next = { ...now };
                delete next.port;
                return next;
            });
        }
        drawing = setJoint(drawing, line.id, (now) => ({
            kind: now!.kind,
            ...(now!.mass ? { mass: now!.mass } : {}),
            ...(now!.filler ? { filler: now!.filler } : {}),
        }));
        store.commit(drawing);
    };
    const name = joint.kind === "flange" ? "Flange" : "Fitting";
    const picked = line.fittings?.from?.port?.size ?? line.fittings?.to?.port?.size;
    const portSized = joint.sides.some((entry) => entry.part && portConnection(entry.part, entry.port).size);
    const setSize = (value: string) => {
        let drawing = store.getState().drawing;
        for (const end of LINE_ENDS) {
            drawing = setFitting(drawing, line.id, end, (now) => {
                const port: Record<string, string> = { ...now.port };
                if (value) {
                    port.size = value;
                } else {
                    delete port.size;
                }
                const next: FittingChoice = { ...now, port: port as Connection };
                if (Object.keys(port).length === 0) {
                    delete next.port;
                }
                return next;
            });
        }
        store.commit(drawing, undefined, `${line.id}:flange-size`);
    };
    return (
        <div className="piper-joint-details">
            <p className="muted piper-small">{jointSummary(joint)}</p>
            {joint.kind === "fitting" && (
                <>
                    {joint.reducing && <p className="piper-warning">Reducing: its sides are different sizes.</p>}
                    {joint.sides.map((entry) => {
                        const where = entry.part ? `${entry.part.tag || kindOf(entry.part.kind).name}` : "Other end";
                        const label = entry.part ? portName(entry.part, entry.port) : "Other end";
                        return (
                            <ConnectionRow
                                key={entry.end}
                                name={`${where} ${label} side`}
                                label={`${where} · ${label}`}
                                value={line.fittings?.[entry.end]?.port ?? {}}
                                blank={auto(entry.side)}
                                onChange={(key, value) => side(entry.end, "port", key, value)}
                            />
                        );
                    })}
                </>
            )}
            {joint.kind === "flange" && (picked || !portSized) && (
                <div>
                    <label className="piper-fitting-material">
                        Size
                        <select
                            aria-label="Flange size"
                            value={picked ?? ""}
                            onChange={(event) => setSize(event.target.value)}
                        >
                            <option value="">{portSized ? "From the ports" : "Not set"}</option>
                            {CONNECTION_SIZES.map((size) => (
                                <option key={size} value={size}>
                                    {size}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            )}
            {joint.kind === "weld" && (
                <FillerInput name="Weld filler" value={line.joint?.filler ?? ""} onChange={setFiller} />
            )}
            {joint.kind !== "screw" && joint.kind !== "weld" && (
                <MaterialInput
                    name={`${name} material`}
                    value={line.joint?.material ?? ""}
                    standard=""
                    onChange={setMaterial}
                />
            )}
            {joint.kind !== "screw" && joint.kind !== "weld" && (
                <MassInput name={`${name} mass`} value={line.joint?.mass ?? ""} setup={setup} onChange={setMass} />
            )}
            {chosen && (
                <button type="button" className="button-small" onClick={automatic}>
                    Back to automatic
                </button>
            )}
        </div>
    );
}
