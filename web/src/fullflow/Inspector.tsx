import { useEffect, useState, type ReactNode } from "react";
import { UnitMenu } from "../diagram/UnitMenu";
import { MenuHelp } from "../MenuHelp";
import { applies, defaultsOf, type PartKind, type Setting } from "../systemModels";
import {
    apartBlocked,
    cdOf,
    choiceOf,
    crackingOf,
    isApart,
    settingsRun,
    sizeLabel,
    isEdge,
    nameProblem,
    linkedValue,
    noteById,
    partById,
    placeOf,
    SHAPE_LABELS,
    typeChoices,
    removeItems,
    wireOf,
    type setCd,
    type Attach,
    type BoundaryInput,
    type CustomField,
    type End,
    type Mix,
    type Fitted,
    type Measured,
    type TestConfig,
    type Network,
    type NetworkUnits,
    type Note,
    type Part,
    type Role,
    type TypeChoice,
    type Values,
} from "./network";
import { BoundaryField } from "./Boundary";
import { CommitField } from "./CommitField";
import { MeasurableContext, useMeasurable, type Measurable } from "./caliper";
import type { FluidInfo, MaterialInfo } from "./fluids";
import { Concentration, NodeValues, NonMixedTank } from "./FluidNode";
import { followedOf, type YorgChannel } from "./inputs";
import { anchorsOf, edgeKnob, linkWords, measuredLinksOf } from "./measured";
import { MeasuredSection } from "./MeasuredBy";
import { ValueDot } from "./PiperLinks";
import { vaultValue } from "./solidLinks";
import { countOf, nameAt, segmentable, spread, wholeOf } from "./segments";
import { SegmentPanel, SegmentsPanel } from "./SegmentsPanel";
import { SolidPanel } from "./SolidPanel";
import { SequencePanel, ValveSequences, type GainsWork } from "./SequencePanel";
import { isValve, rankedFor, sequenceById } from "./sequences";
import { joinOf, renameSuper, superById, unjoin } from "./supers";
import { SOLID_KINDS } from "./solids";
import { endNode, nearestAttach, PORT_LABELS } from "./shapes";
import { shownText, typedValue, unitLabel } from "./units";

// The inspector, below the library: what's selected. One part: its name (FullFlow's, which no two share), then, for an
// edge, its type, picked from those of its domain, which decides its settings: its nodes, and its settings from Yorg's
// catalog, in the network's units, those that matter for it as it's set up. A fluid node has no type to pick: its
// volume, pressure, and temperature, and what it holds (FluidNode.tsx), are the same fields for every one, with the
// little else one can have folded under More. A value linked to Piper has a dot: blue as in Piper, gray changed here. A fitted value shows it, and goes back to what it was before the fit. A custom part has fields of its own
// instead. Its description is at the bottom. A note: its text, or its size. Nothing: the network's name, description,
// and units.

// A fluid node's own values, as it names them, whatever the part it runs as calls them ("Liquid temperature").
const HELD_LABELS: Record<string, string> = { pressure: "Pressure", temperature: "Temperature" };

// A fluid node's settings that what it holds, and its own fields, set: not shown with the rest.
const HELD = new Set([
    "fluid",
    "gas",
    "gas_model", // the network's, in its Properties
    "density",
    "vapor_pressure",
    "liquid_volume",
    "gas_temperature",
    "mode",
    "volume",
    "pressure",
    "temperature",
    "mixing", // Non-mixed tank's (FluidNode.tsx)
    "surface_area",
    "surface_coefficient",
]);

const SIZES = ["cda", "cv", "cd"] as const;
const SIZE_HELP: Record<(typeof SIZES)[number], string> = {
    cda: "Give its size as a CdA: its discharge coefficient times its area",
    cv: "Give its size as a flow coefficient, a water flow's",
    cd: "Give its size as a discharge coefficient and its orifice's diameter",
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function InspectorHead({ title, help }: { title: string; help: ReactNode }) {
    return (
        <div className="ff-inspector-head">
            <h2>{title}</h2>
            {help}
        </div>
    );
}

/** Context-specific "?" help for whichever fluid, solid, or custom part is selected. */
function partHelp(part: Part): ReactNode {
    if (part.domain === "custom") {
        return (
            <MenuHelp
                label="Custom part"
                title="Custom part"
                bullets={[
                    "Store your own name/value/unit fields for documentation or future models.",
                    "Custom parts are drawn on the network but skipped during simulation runs.",
                    "Press Delete to remove it, or right-click for Cut/Copy/Duplicate.",
                ]}
                moreTo="/fullflow/help"
            />
        );
    }
    if (part.domain === "electrical") {
        return (
            <MenuHelp
                label="Electrical part"
                title="Electrical part"
                bullets={[
                    "Electrical parts are drawn for reference and not yet solved in runs.",
                    "Press Delete to remove it, or Ctrl+Z to undo edits.",
                ]}
                moreTo="/fullflow/help"
            />
        );
    }
    if (part.domain === "thermal") {
        if (isEdge(part)) {
            const byType: Record<string, { title: string; bullets: string[] }> = {
                conduction: {
                    title: "Conduction edge",
                    bullets: [
                        "Connects two solid nodes using both materials' conductivities in series.",
                        "Enter cross-sectional area and path length (half through each solid).",
                        "Use Auto Segmentize on a node to split heat edges across segments.",
                    ],
                },
                convection: {
                    title: "Convection edge",
                    bullets: [
                        "Connects a solid node to a fluid node (gas or liquid).",
                        "Pick a fixed coefficient, vertical or horizontal plate convection, or a flow correlation (e.g. Gnielinski, Boiling).",
                        "Boiling requires Two-phase flow enabled in Properties > Models.",
                    ],
                },
                radiation: {
                    title: "Radiation edge",
                    bullets: [
                        "Models thermal radiation between a solid node and a fluid node.",
                        "Set surface area, view factor (default 1), and both emissivities.",
                        "Use a fluid boundary node with radiation to represent surroundings.",
                    ],
                },
            };
            const copy = byType[part.type] ?? {
                title: "Heat edge",
                bullets: [
                    "Connects thermal nodes: pick Conduction (solid–solid), Convection, or Radiation (solid–fluid).",
                    "Invalid types for the connected nodes are disabled automatically.",
                    "Click a wire and press Delete to disconnect an end.",
                ],
            };
            return <MenuHelp label={copy.title} title={copy.title} bullets={copy.bullets} moreTo="/fullflow/help" />;
        }
        return (
            <MenuHelp
                label={part.role === "boundary" ? "Solid boundary" : "Solid node"}
                title={part.role === "boundary" ? "Solid boundary node" : "Solid interior node"}
                bullets={
                    part.role === "boundary"
                        ? [
                              "Holds a fixed or time-varying temperature at a solid boundary.",
                              "Use the ▾ arrow beside Temperature for tables, CSV files, or Yorg channels.",
                              "Connects only to interior solid nodes via conduction edges.",
                          ]
                        : [
                              "Thermal mass holding a temperature, material, and mass or volume (the other auto-computes).",
                              "Click into Material or Mass, then Vault's mark at its right, to link a CAD file.",
                              "Add a heat source (constant, table, CSV, or Yorg) under Heat.",
                              "Enable Auto Segmentize to discretize a wall along its length.",
                          ]
                }
                moreTo="/fullflow/help"
            />
        );
    }
    if (!isEdge(part)) {
        return (
            <MenuHelp
                label={part.role === "boundary" ? "Fluid boundary" : "Fluid node"}
                title={part.role === "boundary" ? "Fluid boundary node" : "Fluid interior node"}
                bullets={
                    part.role === "boundary"
                        ? [
                              "All fluid nodes behave alike—flow goes both ways across boundaries.",
                              "Set Pressure, Temperature (use ▾ for tables/CSV/Yorg), and Fluid concentration.",
                              "Use Convert to interior node at the bottom to let pressure evolve (e.g. a blowdown tank).",
                              "Pick available fluids in Properties > Fluids; red dots flag missing values.",
                          ]
                        : [
                              "Set Volume, starting Pressure, Temperature, and Fluid concentration (Mass or Volume).",
                              "Liquid + gas together acts as a tank (turn on Non-mixed tanks in Properties > Models to split temps).",
                              "Enable Auto Segmentize to split a long tube or vessel into 2–100 segments.",
                              "Draw a solid node + convection edge to model a tank or pipe wall.",
                          ]
                }
                moreTo="/fullflow/help"
            />
        );
    }
    const edgeHelp: Record<string, { title: string; bullets: string[] }> = {
        relief_valve: {
            title: "Relief valve",
            bullets: [
                "Stays closed below cracking pressure, opens linearly to set pressure (both gauge).",
                "Enter either cracking pressure or cracking margin; the other auto-computes grayed.",
                "Optional Reseat pressure holds open while falling; Stay open after pop latches open.",
                "History lists crack, peak open, and reseat times after each transient run.",
            ],
        },
        pump: {
            title: "Pump",
            bullets: [
                "Constant-density liquid pump using a parabolic head curve (shutoff to rated head/flow).",
                "Speed scales head by (speed / rated speed)²; speed stays fixed during a run.",
                "Efficiency sets shaft power (and liquid heating loss into the downstream node).",
                "Use Measured by to compare or anchor head/flow against test data.",
            ],
        },
        gas_line: {
            title: "Gas line",
            bullets: [
                "FlowTube edge for gas: set length, inner diameter, and absolute roughness.",
                "Friction uses Colebrook (laminar below Re 2300, blended to 4000).",
                "Reports flow velocity and Reynolds number in run outputs.",
                "Anchoring adjusts fittings K; right-click or use Reverse the flow to flip arrow direction.",
            ],
        },
        turbine: {
            title: "Gas turbine",
            bullets: [
                "Models a choked gas turbine (speed, flow parameter, efficiency).",
                "Shaft work cools the gas leaving into the downstream node.",
                "Flows forward only; a run warns if outlet pressure exceeds inlet.",
                "Speed stays constant through the run (no mechanical rotor coupling yet).",
            ],
        },
        nozzle: {
            title: "Nozzle",
            bullets: [
                "Isentropic ideal-gas nozzle exhausting into the downstream node's pressure.",
                "Set throat area and expansion ratio; reports Mach, velocity, thrust, and Isp.",
                "Flows forward only; a run warns if downstream pressure rises above inlet.",
            ],
        },
    };
    if (part.type in edgeHelp) {
        const copy = edgeHelp[part.type]!;
        return <MenuHelp label={copy.title} title={copy.title} bullets={copy.bullets} moreTo="/fullflow/help" />;
    }
    if (part.type === "valve" || part.type === "gas_valve") {
        return (
            <MenuHelp
                label="Valve"
                title="Valve"
                bullets={[
                    "Pick size as CdA, Cv (Kv), or Cd + orifice diameter; stored internally as CdA.",
                    "Fixed position sets 0 (closed) to 1 (open) for steady runs and uncommanded periods.",
                    "Switch Simple | Throttle to enable a CdA curve plus PID, LQR, or fixed-schedule control.",
                    "Connect a Timer or Control link to move it over time; Priority ranks multiple sequences.",
                ]}
                moreTo="/fullflow/help"
            />
        );
    }
    if (!part.type) {
        return (
            <MenuHelp
                label="Fluid edge"
                title="Fluid edge"
                bullets={[
                    "Pick a Type (valve, orifice, line, relief valve, pump, turbine, nozzle, etc.).",
                    "Connect both From (inlet) and To (outlet) nodes—drag wires or choose from the dropdowns.",
                    "Flow can reverse automatically across most edges (check valve stops backflow).",
                    "Use Reverse the flow to swap inlet and outlet ends.",
                ]}
                moreTo="/fullflow/help"
            />
        );
    }
    return (
        <MenuHelp
            label="Fluid edge"
            title="Fluid edge settings"
            bullets={[
                "Flow goes either way at the upstream end's density and temperature (unless check valve is yes).",
                "Sizes start blank and red—choose CdA, Cv (Kv), or Cd + orifice diameter.",
                "Lines compute friction from absolute roughness using Colebrook.",
                "Use Measured by to compare or anchor flow/ΔP against a Yorg test.",
            ]}
            moreTo="/fullflow/help"
        />
    );
}

/** What's beside a value a fit (or an anchor) found: a tag, and, for a fitted one, the button back to what it was before. */
function FitTag({
    label,
    fitted,
    anchored,
    disabled,
    onRevert,
}: {
    label: string;
    fitted: Fitted | undefined;
    anchored?: string;
    disabled: boolean;
    onRevert: () => void;
}) {
    if (anchored) {
        return (
            <span className="ff-tag ff-tag-anchored" title={`It moves in each run, until ${anchored}`}>
                Anchored
            </span>
        );
    }
    return fitted ? (
        <>
            <span
                className="ff-tag"
                title={`${fitted.how === "fit" ? "Fitted" : "Found by an anchor"} to ${fitted.test || "a test"}, ${new Date(fitted.at).toLocaleString()}. Changing it clears this.`}
            >
                Fitted
            </span>
            <button
                type="button"
                className="ff-reset"
                disabled={disabled}
                title="Back to its value before the fit"
                aria-label={`${label} back to its value before the fit`}
                onClick={onRevert}
            >
                ↺
            </button>
        </>
    ) : null;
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
    onRevert,
    mark,
    before,
    workedOut,
}: {
    setting: Setting;
    settings: Values;
    units: NetworkUnits;
    disabled: boolean;
    fitted?: Fitted; // the fit (or anchor) its value came from
    anchored?: string; // what it's anchored to in the picked test config, moving in a run
    onSet: (value: number | string | undefined) => void;
    onRevert: () => void; // a fitted value back to what it was before
    mark?: ReactNode; // the dot of one linked to Piper
    before?: ReactNode; // at the start of its line
    // Where another setting says this one: what it comes to (null: not known yet), shown but not typed.
    workedOut?: { value: number | null; why: string };
}) {
    const measured = useMeasurable()?.dot(setting.key) ?? null;
    const set = setting.key in settings;
    const value = settings[setting.key] ?? setting.default;
    const after = (anchored || fitted) && (
        <FitTag label={setting.label} fitted={fitted} anchored={anchored} disabled={disabled} onRevert={onRevert} />
    );
    if (setting.quantity === "choice") {
        return (
            <div className={`ff-setting${set ? " ff-setting-set" : ""}`} title={setting.help || undefined}>
                <label className="field ff-field">
                    <span>
                        {setting.label}
                        {mark}
                    </span>
                    <span className="ff-input">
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
                        {after}
                    </span>
                </label>
            </div>
        );
    }
    const si = workedOut ? workedOut.value : value === null || value === "" ? null : Number(value);
    const blank = setting.default === null; // it can be cleared
    const shown = (limit: number) =>
        `${shownText(setting.quantity, limit, units)} ${unitLabel(setting.quantity, units)}`;
    const beyond = (si: number): string | null =>
        setting.minimum !== null && si < setting.minimum * (1 - 1e-9)
            ? `At least ${shown(setting.minimum).trim()}`
            : setting.maximum !== null && si > setting.maximum * (1 + 1e-9)
              ? `At most ${shown(setting.maximum).trim()}`
              : null;
    return (
        <div
            className={`ff-setting${set ? " ff-setting-set" : ""}`}
            title={(workedOut?.why ?? setting.help) || undefined}
        >
            <CommitField
                label={setting.label}
                mark={measured ?? mark}
                value={si === null ? "" : shownText(setting.quantity, si, units)}
                suffix={unitLabel(setting.quantity, units)}
                disabled={disabled || workedOut !== undefined}
                after={after}
                before={before}
                wanted={blank && !setting.optional && workedOut === undefined}
                problemOf={(typed) => {
                    if (blank && typed.trim() === "") {
                        return null;
                    }
                    const read = typedValue(setting.quantity, typed, units);
                    return read === null ? "That isn't a number" : beyond(read);
                }}
                measure={{
                    key: setting.key,
                    label: setting.label,
                    quantity: setting.quantity,
                    problemOf: beyond,
                }}
                onCommit={(typed) =>
                    onSet(typed.trim() === "" ? undefined : typedValue(setting.quantity, typed, units)!)
                }
            />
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
            <InspectorHead
                title={SHAPE_LABELS[note.kind]}
                help={
                    <MenuHelp
                        label="Note"
                        title="Canvas note"
                        bullets={[
                            "Text and shapes annotate the diagram only—they do not affect simulation.",
                            "Press R to rotate, F to flip, ] / [ to reorder, or Delete to remove.",
                            "Use Ctrl+D to duplicate or drag on the canvas to reposition.",
                        ]}
                    />
                }
            />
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
    fluids,
    materials,
    onMix,
    onRole,
    onSegments,
    onSelect,
    problems,
    unset,
    selection,
    readOnly,
    name,
    description,
    onRename,
    onType,
    onSetting,
    onSize,
    onApart,
    onRevert,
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
    linkOf,
    onVaultLink,
    measurableOf,
    onNetworkChange,
    onExpel,
    analyst,
    gains,
    onGains,
}: {
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    fluids: ReadonlyMap<string, FluidInfo>; // every fluid FullFlow and the team have
    materials: ReadonlyMap<string, MaterialInfo>; // and every material
    onMix: (id: string, mix: Mix) => void;
    onRole: (id: string, role: Role) => void;
    onSegments: (id: string, count: number | null) => void; // Auto Segmentize: how many segments (null: none)
    onSelect: (id: string) => void;
    problems: ReadonlyMap<string, string>;
    unset: ReadonlyMap<string, string>; // what keeps a part from reading Yorg
    selection: ReadonlySet<string>;
    readOnly: boolean;
    name: string; // the network's
    description: string;
    onRename: (id: string, name: string) => void;
    onType: (id: string, choice: TypeChoice | null) => void;
    onSetting: (id: string, key: string, value: number | string | undefined) => void;
    onSize: (id: string, change: Parameters<typeof setCd>[2]) => void; // its Cd, or its orifice's diameter
    onApart: (id: string, apart: boolean) => void; // its liquid and its gas kept apart, or mixed
    onRevert: (id: string, key: string) => void; // a fitted setting back to what it was before its fit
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
    linkOf?: (part: Part) => ReactNode; // what a part linked to Piper (PiperLinks.tsx), or a solid to Vault, says of it
    onVaultLink?: (id: string) => void; // opens Link Vault file for a solid node's Material or Mass field
    measurableOf: (part: Part) => Measurable; // which of its fields Caliper can measure (Measure.tsx)
    onNetworkChange: (network: Network) => void; // a sequence, or a valve's own (its CdA by position, its ranking), changed
    onExpel: (supernode: string) => void;
    analyst: boolean; // who can work out an LQR controller's gains
    gains: GainsWork | null;
    onGains: (sequence: string) => void;
}) {
    const [problem, setProblem] = useState<string | null>(null);
    const id = selection.size === 1 ? [...selection][0]! : undefined;
    const only = id === undefined ? undefined : partById(network, id);
    const note = id === undefined ? undefined : noteById(network, id);

    if (selection.size > 1) {
        return (
            <section className="ff-inspector" aria-label="Inspector">
                <InspectorHead
                    title={`${selection.size} items selected`}
                    help={
                        <MenuHelp
                            label="Multi-selection"
                            title="Multiple items selected"
                            bullets={[
                                "Drag any selected item to move the whole group together.",
                                "Right-click > Create supernode to tuck selected parts into a gem.",
                                "Shortcuts: Ctrl+C/X/D copy/cut/duplicate, R rotate, F flip, Delete remove.",
                                "Select one node and one valve, then click Control link in the library to link them.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    }
                />
            </section>
        );
    }

    const wired = id === undefined ? null : wireOf(id);
    const line = wired && sequenceById(network, wired.edge);
    const lineTo = line && partById(network, wholeOf(line[wired.end] ?? "").whole);
    if (wired && line && lineTo) {
        return (
            <section className="ff-inspector" aria-label="Inspector">
                <InspectorHead
                    title="Connection"
                    help={
                        <MenuHelp
                            label="Sequence connection"
                            title="Sequence connection"
                            bullets={[
                                "Links a sequence block to the part it reads or the valve it controls.",
                                "Click Delete the connection (or press Delete) to detach this end only.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    }
                />
                <p>
                    {line.name} {wired.end === "source" ? "reads" : "controls"} {lineTo.name}
                </p>
                <button
                    type="button"
                    className="button-small button-danger"
                    disabled={readOnly}
                    onClick={() => onNetworkChange(removeItems(network, new Set([id!])))}
                >
                    Delete the connection
                </button>
            </section>
        );
    }
    const wiredEdge = wired && network.edges.find((one) => one.id === wired.edge);
    const wiredNode = wiredEdge && partById(network, wiredEdge[wired.end]?.node ?? "");
    if (wired && wiredEdge && wiredNode) {
        const at = wiredEdge[wired.end]!;
        return (
            <section className="ff-inspector" aria-label="Inspector">
                <InspectorHead
                    title="Connection"
                    help={
                        <MenuHelp
                            label="Connection"
                            title="Wire connection"
                            bullets={[
                                "Connects a node's port to an edge's inlet or outlet.",
                                "Click Delete the connection (or press Delete) to detach; the parts remain.",
                                "Drag from a node's hover port to reconnect elsewhere.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    }
                />
                <p>
                    {wiredNode.name} ({PORT_LABELS[at.port]}) {wired.end === "source" ? "into" : "out of"}{" "}
                    {wiredEdge.name}
                </p>
                <button
                    type="button"
                    className="button-small button-danger"
                    disabled={readOnly}
                    onClick={() => onConnect(wiredEdge.id, wired.end, null)}
                >
                    Delete the connection
                </button>
            </section>
        );
    }

    const gem = id === undefined ? undefined : superById(network, id);
    if (gem) {
        return (
            <section className="ff-inspector" aria-label="Inspector" key={gem.id}>
                <InspectorHead
                    title="Supernode"
                    help={
                        <MenuHelp
                            label="Supernode"
                            title="Supernode"
                            bullets={[
                                "Visual container only—simulations run identically with or without supernodes.",
                                "Double-click (or press Enter) to open; ← Main diagram or Esc goes back.",
                                "Drag parts onto the gem to put them inside; drag a wire across to join outside parts.",
                                "Expel contents moves everything back out; Delete removes the gem and its contents (Ctrl+Z undoes).",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    }
                />
                <CommitField
                    label="Name"
                    value={gem.name}
                    disabled={readOnly}
                    problemOf={(typed) =>
                        !typed.trim()
                            ? "A supernode needs a name"
                            : typed.trim().length > 100
                              ? "A supernode's name can be up to 100 characters"
                              : null
                    }
                    onCommit={(typed) => onNetworkChange(renameSuper(network, gem.id, typed))}
                />
                <button
                    type="button"
                    className="button-small"
                    disabled={readOnly}
                    title="Take everything in it out, onto the diagram it's on, and delete the supernode"
                    onClick={() => onExpel(gem.id)}
                >
                    Expel contents
                </button>
            </section>
        );
    }
    const across = id === undefined ? null : joinOf(id);
    if (across) {
        const item = partById(network, across.item) ?? sequenceById(network, across.item);
        return (
            <section className="ff-inspector" aria-label="Inspector">
                <InspectorHead
                    title="Connection"
                    help={
                        <MenuHelp
                            label="Supernode connection"
                            title="Cross-supernode connection"
                            bullets={[
                                "Represents connections between an outside item and parts inside the supernode.",
                                "Dotted until wired inside; deleting removes those cross-boundary links only.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    }
                />
                <p>
                    {item?.name} and {superById(network, across.super)?.name}
                </p>
                <button
                    type="button"
                    className="button-small button-danger"
                    disabled={readOnly}
                    title="Delete it, and every connection it stands for in the supernode"
                    onClick={() => onNetworkChange(unjoin(network, across.super, across.item))}
                >
                    Delete the connection
                </button>
            </section>
        );
    }

    if (note) {
        return <NotePanel note={note} readOnly={readOnly} onNote={onNote} />;
    }

    /** What a value linked to Yorg follows in the picked test config, by its key in a run's series. */
    const followedTest = (key: string) =>
        test && test.dataset !== null
            ? { name: test.name, dataset: test.dataset, test: test.test, start: test.start, channel: test.follows[key] }
            : undefined;
    const sequence = id === undefined ? undefined : sequenceById(network, id);
    if (sequence) {
        return (
            <SequencePanel
                key={sequence.id}
                network={network}
                one={sequence}
                problem={problems.get(sequence.id)}
                unset={unset.get(sequence.id)}
                analyst={analyst}
                readOnly={readOnly}
                testOf={followedTest}
                onFollow={onFollow}
                onChange={onNetworkChange}
                onSelect={onSelect}
                gains={gains}
                onGains={onGains}
            />
        );
    }

    // A segment of a node, or an edge between two (segments.ts): its node's what's changed, and it has its own test channels.
    const part = id === undefined ? undefined : partById(spread(network), id);
    const whole = part?.segment && partById(network, part.segment.of);
    if (part?.segment && whole) {
        return (
            <SegmentPanel
                part={part}
                segment={part.segment}
                whole={whole}
                units={network.units}
                problem={problems.get(whole.id)}
                onWhole={() => onSelect(whole.id)}
            >
                <MeasuredSection
                    part={part}
                    kind={part.type ? kinds.get(part.type) : undefined}
                    network={network}
                    test={test}
                    channels={testChannels}
                    disabled={readOnly}
                    onMeasured={(link, measured) => onMeasured(part.id, link, measured)}
                    onAddTest={onAddTest}
                    onPickTest={onPickTest}
                />
            </SegmentPanel>
        );
    }

    if (!only) {
        return (
            <section className="ff-inspector" aria-label="Inspector">
                <InspectorHead
                    title="Network"
                    help={
                        <MenuHelp
                            label="Network"
                            title="Getting started"
                            bullets={[
                                "New to FullFlow? Create a network from one of the six built-in examples (New network > Start with).",
                                "Drag parts from the library above, or click a part on the canvas to edit its settings here.",
                                "Use Units here (or Properties > Units) to change display units—all pressures are absolute.",
                                "Shortcuts: Ctrl+F find, Ctrl+Z undo, 0 fit all, Space/middle-drag pan, right-click for menu.",
                                "Red dots mark missing required values; orange dots mark unset Yorg paths or channels.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    }
                />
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
                <div className="field ff-field">
                    <span>Units</span>
                    <UnitMenu
                        setup={network.units.setup}
                        also={["heatTransfer"]}
                        disabled={readOnly}
                        help={
                            <MenuHelp
                                label="Units"
                                title="Network units"
                                bullets={[
                                    "Pick the display unit for each quantity across this network.",
                                    "All pressures are absolute (psia, bara).",
                                    "Values are stored and solved in SI regardless of display units.",
                                ]}
                                moreTo="/fullflow/help"
                            />
                        }
                        onChoose={(setup) => onUnits({ ...network.units, setup })}
                    />
                </div>
                <p className="muted ff-small">
                    {network.nodes.length} nodes and {network.edges.length} edges
                </p>
                <div className="ff-welcome">
                    <h3>Welcome to FullFlow, YJSP&apos;s fluid network software!</h3>
                    <p>
                        Start by adding nodes &amp; edges, or import a Piper diagram. Once every part is defined, you
                        can perform a simulation run or an advanced network study.
                    </p>
                    <p className="ff-welcome-by">Powered by YVP &amp; FullFlow 5.0.1.</p>
                </div>
            </section>
        );
    }

    const pieces = countOf(network, only); // how many its segments are, or how many edges it runs as (segments.ts)
    const choices = typeChoices(only, kinds);
    const choice = choiceOf(only, kinds);
    const kind = only.type ? kinds.get(only.type) : undefined;
    const fixed = choice?.fixed ?? {};
    const all: Values = {
        ...(kind ? defaultsOf(kind) : {}),
        ...settingsRun(only, network.run),
    };
    // A fluid boundary node's pressure and temperature may follow values over time before what it holds is picked too.
    const holds = only.domain === "fluid" && !isEdge(only) && only.mix !== null ? only.mix : null;
    const bounds = kind ?? (holds && !isEdge(only) && only.role === "boundary" ? kinds.get("outlet") : undefined);
    // A valve's command is a timer's (sequences.ts): here, only its fixed position.
    const followed = isEdge(only) ? [] : followedOf(only, bounds);
    const commanded =
        isValve(only) &&
        rankedFor(network, only.id).some((one) => one.kind === "timer" && one.input?.source === "yorg");
    const mark = (key: string) => <ValueDot look={linkedValue(only, key)} />;
    const hidden = new Set(followed.map((one) => one.setting));
    const solid = only.domain === "thermal"; // its own fields (SolidPanel.tsx)
    const shown = (solid ? [] : (kind?.settings ?? [])).filter(
        (setting) =>
            !(setting.key in fixed) &&
            !hidden.has(setting.key) &&
            !(holds && HELD.has(setting.key)) &&
            applies(setting.only_when, all) &&
            !(setting.key === "collapse_factor" && all.mixing === "apart"), // a non-mixed tank condenses at its surface
    );
    // The knob an anchor on this part moves (an edge's CdA, a line's fittings' K), and what it's anchored to.
    const anchoredKnobs = new Map<string, string>();
    for (const anchor of anchorsOf(network, kinds).filter((one) => one.part === only.id && isEdge(only))) {
        const row = measuredLinksOf(only, kind).find((one) => one.link.key === anchor.link);
        if (row) {
            anchoredKnobs.set(edgeKnob(only.type), `its ${linkWords(row)} is what was measured`);
        }
    }
    const changedFrom = (setting: Setting) => (only.settings[setting.key] ?? setting.default) !== setting.default;
    const field = (
        setting: Setting,
        more: {
            workedOut?: { value: number | null; why: string };
            before?: ReactNode; // at the start of its line
            settings?: Values; // what it's read from, in place of the part's
            fitted?: string; // the setting a fit finds, where it isn't this one
            onSet?: (value: number | string | undefined) => void;
        } = {},
    ) => {
        const found = more.fitted ?? setting.key;
        return (
            <SettingField
                key={setting.key}
                setting={setting}
                settings={more.settings ?? only.settings}
                units={network.units}
                disabled={readOnly}
                fitted={only.fitted[found]}
                anchored={anchoredKnobs.get(found)}
                mark={mark(found)}
                before={more.before}
                onSet={more.onSet ?? ((value) => onSetting(only.id, setting.key, value))}
                onRevert={() => onRevert(only.id, found)}
                workedOut={more.workedOut}
            />
        );
    };
    /** A part's size, a CdA: how it's given (CdA, Cv, or Cd and an orifice's diameter), a small switch at the start of its
     * line, and it, or the two that make it. It's kept as its CdA whichever way. */
    const sizeField = (setting: Setting): ReactNode => {
        const by = SIZES.find((one) => one === all.size_by) ?? "cda";
        const label = sizeLabel(setting.label, by, network.units);
        const before = (
            <span className="ff-size-by" role="radiogroup" aria-label={`${setting.label}, given as`}>
                {SIZES.map((one) => (
                    <button
                        key={one}
                        type="button"
                        role="radio"
                        aria-checked={by === one}
                        disabled={readOnly}
                        title={SIZE_HELP[one]}
                        onClick={() => onSetting(only.id, "size_by", one === "cda" ? undefined : one)}
                    >
                        {sizeLabel("CdA", one, network.units)}
                    </button>
                ))}
            </span>
        );
        if (by !== "cd") {
            return field(
                by === "cda"
                    ? { ...setting, label }
                    : {
                          ...setting,
                          label,
                          quantity: "flow_coefficient",
                          help: "A water flow's: kept as the CdA that passes the same water",
                      },
                { before },
            );
        }
        const cd = cdOf(only.settings);
        const { bore } = only.settings;
        const cda = only.settings.cda;
        const makes =
            typeof cda === "number"
                ? `They make a CdA of ${shownText("area", cda, network.units)} ${unitLabel("area", network.units)}`
                : "The two make its CdA";
        const known: Values = {};
        if (cd !== null) {
            known.cd = cd;
        }
        if (bore !== undefined) {
            known.bore = bore;
        }
        const one = (key: "cd" | "bore", shownAs: Pick<Setting, "label" | "quantity" | "minimum" | "maximum">) =>
            field(
                { ...setting, ...shownAs, key, help: makes },
                {
                    settings: known,
                    before: key === "cd" ? before : undefined,
                    fitted: key === "cd" ? "cda" : undefined,
                    onSet: (value) => {
                        const typed = typeof value === "number" ? value : undefined;
                        onSize(only.id, key === "cd" ? { cd: typed } : { bore: typed });
                    },
                },
            );
        return (
            <div key={setting.key} className="ff-size-line">
                {one("cd", { label, quantity: "ratio", minimum: 0, maximum: 2 })}
                {one("bore", { label: "Orifice diameter", quantity: "diameter", minimum: 1e-6, maximum: 10 })}
            </div>
        );
    };
    /** An edge's setting: its size (sizeField), and a relief valve's own: a box to tick, and, of its cracking pressure and its
     * margin, the one that's not set grayed at what the other makes it. */
    const edgeField = (setting: Setting): ReactNode => {
        const { settings } = only;
        if (["size_by", "cd", "bore"].includes(setting.key)) {
            return null; // the size's
        }
        if (setting.key === "cda") {
            return sizeField(setting);
        }
        if (isValve(only) && ["closed_value", "open_value"].includes(setting.key)) {
            return null; // on the fixed position's line
        }
        if (isValve(only) && setting.key === "position") {
            const command = (key: string, label: string) => {
                const one = kind?.settings.find((each) => each.key === key);
                // What a Yorg channel says for closed and open: a timer's own rows are positions.
                const unread = !commanded && !(key in only.settings);
                return (
                    one &&
                    field(
                        { ...one, label },
                        unread
                            ? {
                                  workedOut: {
                                      value: Number(one.default),
                                      why: "For a timer that follows a Yorg channel: what the channel reads there",
                                  },
                              }
                            : {},
                    )
                );
            };
            const help = "0 closed, 1 open: where it is while no sequence controls it, and in a steady run";
            return (
                <div key={setting.key} className="ff-commands-line">
                    {command("closed_value", "Closed command")}
                    {command("open_value", "Open command")}
                    {field({ ...setting, label: "Fixed position", help })}
                </div>
            );
        }
        if (only.type !== "relief_valve") {
            return field(setting);
        }
        if (setting.key === "stay_open") {
            return (
                <label key={setting.key} className="ff-check ff-setting-check" title={setting.help}>
                    <input
                        type="checkbox"
                        checked={all.stay_open === "yes"}
                        disabled={readOnly}
                        onChange={(event) => onSetting(only.id, setting.key, event.target.checked ? "yes" : undefined)}
                    />
                    {setting.label}
                </label>
            );
        }
        const cracking = crackingOf(settings);
        if (
            setting.key === "cracking_pressure" &&
            settings.cracking_margin !== undefined &&
            !(setting.key in settings)
        ) {
            return field(setting, {
                workedOut: {
                    value: cracking.pressure,
                    why: "From its cracking margin: clear that to type this",
                },
            });
        }
        if (
            setting.key === "cracking_margin" &&
            settings.cracking_pressure !== undefined &&
            !(setting.key in settings)
        ) {
            return field(setting, {
                workedOut: {
                    value: cracking.margin,
                    why: "From its cracking pressure: clear that to type this",
                },
            });
        }
        return field(setting);
    };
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
                    title={
                        node && attach && isEdge(only)
                            ? `At ${nameAt(only, end, node)}'s ${PORT_LABELS[attach.port]} point`
                            : undefined
                    }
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
        <MeasurableContext value={measurableOf(only)}>
            <section className="ff-inspector" aria-label="Inspector">
                <div className="ff-title">
                    <div className="ff-inspector-head ff-title-row">
                        <h2>{placeOf(only)}</h2>
                        {partHelp(only)}
                    </div>
                    {linkOf?.(only)}
                </div>
                {wrong && <p className="ff-field-problem">{wrong}</p>}
                {unread && <p className="ff-field-problem ff-unset-text">{unread}</p>}
                <CommitField
                    label="Name"
                    mark={mark("name")}
                    value={only.name}
                    disabled={readOnly}
                    problemOf={(typed) => nameProblem(network, only.id, typed)}
                    onCommit={(typed) => onRename(only.id, typed)}
                />
                {solid && (
                    <SolidPanel
                        network={network}
                        part={only}
                        materials={materials}
                        units={network.units}
                        disabled={readOnly}
                        fitted={(key, label) => (
                            <FitTag
                                label={label}
                                fitted={only.fitted[key]}
                                disabled={readOnly}
                                onRevert={() => onRevert(only.id, key)}
                            />
                        )}
                        mark={(key) => <ValueDot look={isEdge(only) ? null : vaultValue(only, key)} from="Vault" />}
                        onSet={(key, value) => onSetting(only.id, key, value)}
                        onVaultLink={
                            !isEdge(only) && only.role === "interior" && onVaultLink
                                ? () => onVaultLink(only.id)
                                : undefined
                        }
                        onType={(type) =>
                            onType(
                                only.id,
                                type === null
                                    ? null
                                    : { type, label: SOLID_KINDS.find((one) => one.type === type)!.label, fixed: {} },
                            )
                        }
                    />
                )}
                {only.domain !== "custom" && !holds && !solid && (
                    <label className="field ff-field" title={kind?.help || undefined}>
                        <span>
                            Type
                            {mark("type")}
                        </span>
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
                {bounds && followed.length > 0 && (
                    <div className="ff-settings ff-bounds">
                        <h3>{solid && !isEdge(only) && only.role === "interior" ? "Heat" : "Boundary values"}</h3>
                        {followed.map((one) => (
                            <BoundaryField
                                key={one.link.key}
                                followed={holds ? { ...one, label: HELD_LABELS[one.setting] ?? one.label } : one}
                                settings={only.settings}
                                kind={bounds}
                                mark={mark(one.setting)}
                                input={only.inputs[one.link.key]}
                                units={network.units}
                                length={network.run.length}
                                disabled={readOnly}
                                test={followedTest(`${only.id}.${one.link.key}`)}
                                blank={holds !== null || (solid && one.setting === "temperature")}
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
                {holds && !isEdge(only) && (
                    <>
                        <div className="ff-settings">
                            <NodeValues
                                settings={only.settings}
                                interior={only.role === "interior"}
                                skip={hidden}
                                units={network.units}
                                run={network.run}
                                disabled={readOnly}
                                mark={mark}
                                onSet={(key, value) => onSetting(only.id, key, value)}
                            />
                        </div>
                        <Concentration
                            mix={holds}
                            picked={network.fluids}
                            fluids={fluids}
                            disabled={readOnly}
                            mark={(index) => {
                                const taken = only.piper?.taken.mix;
                                const same =
                                    taken?.basis === holds.basis &&
                                    JSON.stringify(taken.rows[index]) === JSON.stringify(holds.rows[index]);
                                return <ValueDot look={!only.piper ? null : same ? "linked" : "edited"} />;
                            }}
                            onChange={(mix) => onMix(only.id, mix)}
                        />
                        {network.run.unmixed_tanks && only.role === "interior" && (
                            <NonMixedTank
                                on={isApart(only, network.run)}
                                settings={only.settings}
                                blocked={apartBlocked(only)}
                                units={network.units}
                                disabled={readOnly}
                                fitted={(key, label) => (
                                    <FitTag
                                        label={label}
                                        fitted={only.fitted[key]}
                                        disabled={readOnly}
                                        onRevert={() => onRevert(only.id, key)}
                                    />
                                )}
                                onApart={(apart) => onApart(only.id, apart)}
                                onSet={(key, value) => onSetting(only.id, key, value)}
                            />
                        )}
                    </>
                )}
                {shown.length > 0 &&
                    (holds ? (
                        // What a node may add to its state (an injector's stiffness, an ullage's collapse), each nothing
                        // until it's set: folded away, so every node has the same fields.
                        <details className="ff-more" key={only.id} open={shown.some(changedFrom)}>
                            <summary>More</summary>
                            {shown.map((setting) => field(setting))}
                        </details>
                    ) : (
                        <div className="ff-settings">
                            <h3>Settings{pieces !== null && isEdge(only) && `, each of its ${pieces}`}</h3>
                            {shown.map((setting) => (isEdge(only) ? edgeField(setting) : field(setting)))}
                        </div>
                    ))}
                {isValve(only) && (
                    <ValveSequences
                        network={network}
                        valve={only}
                        readOnly={readOnly}
                        onChange={onNetworkChange}
                        onSelect={onSelect}
                    />
                )}
                {segmentable(only) && (
                    <SegmentsPanel
                        key={`segments-${only.id}`}
                        network={network}
                        node={only}
                        materials={materials}
                        disabled={readOnly}
                        mark={(key) => (
                            <FitTag
                                label="Absolute roughness"
                                fitted={only.fitted[key]}
                                disabled={readOnly}
                                onRevert={() => onRevert(only.id, key)}
                            />
                        )}
                        onSegments={(count) => onSegments(only.id, count)}
                        onSet={(key, value) => onSetting(only.id, key, value)}
                    />
                )}
                {(pieces === null || solid) && (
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
                )}
                <CommitField
                    label="Description"
                    value={only.description}
                    disabled={readOnly}
                    multiline
                    onCommit={(typed) => onDescribe(only.id, typed.trim())}
                />
                {only.domain === "fluid" && !isEdge(only) && (
                    <button
                        type="button"
                        className="button-small ff-convert"
                        disabled={readOnly || only.segments !== null}
                        title={
                            only.segments !== null
                                ? "Turn Auto Segmentize off first"
                                : only.role === "interior"
                                  ? "At the boundary, its pressure is given"
                                  : "Inside the network, its pressure is worked out as it runs"
                        }
                        onClick={() => onRole(only.id, only.role === "interior" ? "boundary" : "interior")}
                    >
                        Convert to {only.role === "interior" ? "boundary" : "interior"} node
                    </button>
                )}
            </section>
        </MeasurableContext>
    );
}
