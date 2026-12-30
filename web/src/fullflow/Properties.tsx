import { useEffect, useState } from "react";
import { usePopover } from "../components";
import { MenuHelp } from "../MenuHelp";
import { UnitChoices } from "../diagram/UnitMenu";
import { Link } from "../router";
import { labelOf, type FluidInfo, type MaterialInfo } from "./fluids";
import { boils, SHORTEST_STEP, type NetworkUnits, type RunSettings } from "./network";
import { Switch } from "./Switch";

// The header's Properties: how the network runs and what it's shown in, in tabs. Solver: a switch between steady (one
// operating point: what the network settles to with its boundary values at their run-start values) and transient (over
// time), the run's length and time step (a steady run has neither), and the solver residual: FullFlow has one solver
// (backward Euler, each step solved by Newton's method), and this is the most (scaled) residual it accepts at each step,
// typed in (1e-6, or 0.000001). Models: how its gases are worked out, real or ideal, all of them alike, and whether its
// liquids compress; if they do, Solver has where their nodes start, too, and its fluids can boil and condense
// (Two-phase flow, grayed until then). Fluids
// and Materials: those the network uses, from FullFlow's and the team's (User-defined); a node's lists offer only
// these. Units: the network's, as the inspector's unit menu has them.

/** The solver residual's limits, as the server takes them. */
export const RESIDUAL = { low: 1e-10, high: 0.1 };

/** A number typed in, set when it's left or Enter is pressed, if it's within its limits. */
function NumberBox({
    label,
    value,
    low,
    high,
    disabled,
    unit = "s",
    show = String,
    title,
    onSet,
}: {
    label: string;
    title?: string; // what it is, on hover
    value: number;
    low: number;
    high: number;
    disabled: boolean;
    unit?: string; // "" for none
    show?: (value: number) => string;
    onSet: (value: number) => void;
}) {
    const [typed, setTyped] = useState(show(value));
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        setTyped(show(value));
        setProblem(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- show is the same for a box
    }, [value]);
    const commit = () => {
        const read = Number(typed);
        if (typed.trim() === "" || !Number.isFinite(read)) {
            setProblem("That isn't a number");
        } else if (read < low || read > high) {
            setProblem(`From ${show(low)} to ${show(high)}${unit ? ` ${unit}` : ""}`);
        } else {
            setProblem(null);
            if (read !== value) {
                onSet(read);
            }
        }
    };
    return (
        <label className="field ff-field" title={title}>
            <span>{label}</span>
            <span className="ff-input">
                <input
                    aria-label={unit ? `${label} (${unit})` : label}
                    value={typed}
                    disabled={disabled}
                    aria-invalid={problem !== null}
                    onChange={(event) => setTyped(event.target.value)}
                    onBlur={commit}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.currentTarget.blur();
                        } else if (event.key === "Escape") {
                            setTyped(show(value));
                            setProblem(null);
                        }
                    }}
                />
                <span className="ff-unit">{unit}</span>
            </span>
            {problem && <span className="ff-field-problem">{problem}</span>}
        </label>
    );
}

type Tab = "solver" | "models" | "fluids" | "materials" | "units";
const TABS: [Tab, string][] = [
    ["solver", "Solver"],
    ["models", "Models"],
    ["fluids", "Fluids"],
    ["materials", "Materials"],
    ["units", "Units"],
];

const TAB_HELP: Record<Tab, { title: string; bullets: string[] }> = {
    solver: {
        title: "Solver",
        bullets: [
            "Steady solves one operating point; Transient simulates over time.",
            "Length and Time step apply to Transient runs (down to 0.00001 s for water hammer).",
            "Start from picks steady-settled or typed starting pressures when liquids compress.",
            "Solver residual defaults to 1e-6: smaller is tighter and slower.",
        ],
    },
    models: {
        title: "Models",
        bullets: [
            "Real gas uses ThermoProp; Ideal gas uses pV = mRT (overstates mass at high pressure).",
            "Compressible liquids enables liquid storage and pressure waves (water hammer).",
            "Two-phase flow lets common fluids boil and condense (requires Compressible liquids).",
            "Flow while boiling picks Dyer (short holes) or Homogeneous equilibrium (lowest flow).",
            "Non-mixed tanks lets liquid and vapor keep separate temperatures in a tank.",
        ],
    },
    fluids: {
        title: "Fluids",
        bullets: [
            "Check every liquid and gas available to fluid nodes in this network.",
            "A node's Fluid concentration dropdown lists only the fluids checked here.",
            "Entries tagged [custom] come from the team's User-defined page.",
            "Use Define your own to add custom gases or liquids in SI units.",
        ],
    },
    materials: {
        title: "Materials",
        bullets: [
            "Check the solid materials available to solid nodes in this network.",
            "A solid's Material dropdown lists only the materials checked here.",
            "Entries tagged [custom] come from the team's User-defined page.",
            "Use Define your own to add custom materials with density, Cp, and K.",
        ],
    },
    units: {
        title: "Units",
        bullets: [
            "Pick the display unit for each quantity across this network.",
            "All pressures are absolute (psia, bara); Yorg gauge channels add 1 atm.",
            "Values are always saved and solved internally in SI units.",
            "You can also switch units from the blank-canvas Inspector.",
        ],
    },
};

/** What the network uses, picked from FullFlow's and the team's (tagged [custom]), in groups: a node's lists offer
 * only these. */
function Picker({
    groups,
    picked,
    disabled,
    onPick,
}: {
    groups: { label: string; items: { ref: string; name: string; custom: boolean }[] }[];
    picked: readonly string[];
    disabled: boolean;
    onPick: (refs: string[]) => void;
}) {
    const chosen = new Set(picked);
    return (
        <div className="ff-picker">
            {groups.map((group) => (
                <section key={group.label} aria-label={group.label}>
                    <h3>{group.label}</h3>
                    {group.items.length === 0 && <p className="muted ff-small">None yet</p>}
                    {group.items.map((item) => (
                        <label key={item.ref} className="ff-check">
                            <input
                                type="checkbox"
                                checked={chosen.has(item.ref)}
                                disabled={disabled}
                                onChange={(event) =>
                                    onPick(
                                        event.target.checked
                                            ? [...picked, item.ref]
                                            : picked.filter((one) => one !== item.ref),
                                    )
                                }
                            />{" "}
                            {labelOf(item)}
                        </label>
                    ))}
                </section>
            ))}
            <p className="ff-small">
                <Link to="/fullflow/library">Define your own</Link>
            </p>
        </div>
    );
}

/** How the network's gases are worked out: every gas in it, the same way. */
const GASES: [RunSettings["gas_model"], string, string][] = [
    ["real", "Real gas", "ThermoProp's properties, at each node's pressure and temperature"],
    ["ideal", "Ideal gas", "pV = mRT: it overstates a gas's mass at bottle pressures"],
];

/** Where a run whose liquids compress starts its liquid nodes. */
const STARTS: [RunSettings["start_from"], string, string][] = [
    [
        "steady",
        "Steady solution",
        "Liquid nodes start from the settled flow and pressures, with the boundary values and valves as they are at the start. A node that's closed off then keeps its own pressure. Boundary nodes, gas nodes, and tanks with an ullage start at their own values",
    ],
    [
        "typed",
        "Typed pressures",
        "Each liquid node starts at the pressure typed in it: any that doesn't match the flow sends a pressure wave of its own at the start",
    ],
];

/** How much of a fluid that boils on its way flows through a valve, an orifice, or an injector. */
const TWO_PHASE_FLOWS: [RunSettings["two_phase_flow"], string, string][] = [
    [
        "dyer",
        "Dyer",
        "For short holes, like an injector's: a mix of what flows if none of it has time to boil and what flows if it all boils at once, by how far it is from boiling",
    ],
    [
        "equilibrium",
        "Homogeneous equilibrium",
        "It boils at once all the way through: the least flow, closer for a long hole or a pipe's end",
    ],
];

/** Two choices in one pill, the chosen one under a white knob, as a mode switch: Steady | Transient. */
export function PropertiesMenu({
    run,
    units,
    readOnly,
    onChange,
    onUnits,
    fluids,
    materials,
    pickedFluids,
    pickedMaterials,
    onPick,
}: {
    run: RunSettings;
    units: NetworkUnits;
    readOnly: boolean;
    onChange: (run: RunSettings) => void;
    onUnits: (units: NetworkUnits) => void;
    fluids: ReadonlyMap<string, FluidInfo>; // every fluid FullFlow and the team have
    materials: ReadonlyMap<string, MaterialInfo>;
    pickedFluids: readonly string[]; // the network's
    pickedMaterials: readonly string[];
    onPick: (which: "fluids" | "materials", refs: string[]) => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [tab, setTab] = useState<Tab>("solver");
    const steady = run.mode === "steady";
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="ff-menu-button"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                Properties
            </button>
            {open && (
                <div className={`menu ff-properties ff-properties-${tab}`} role="dialog" aria-label="Properties">
                    <div className="ff-tabs" role="tablist" aria-label="Properties">
                        {TABS.map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                role="tab"
                                aria-selected={tab === key}
                                className="ff-tab"
                                onClick={() => setTab(key)}
                            >
                                {label}
                            </button>
                        ))}
                        <MenuHelp
                            label={`Properties · ${TAB_HELP[tab].title}`}
                            title={TAB_HELP[tab].title}
                            bullets={TAB_HELP[tab].bullets}
                            moreTo="/fullflow/help"
                        />
                    </div>
                    {tab === "solver" && (
                        <div role="tabpanel" aria-label="Solver">
                            <div
                                className="ff-mode-row"
                                title={
                                    steady
                                        ? "One operating point: what the network settles to, with its boundary values at their values at the run's start"
                                        : "Over time: the network from its starting state, following its boundary values"
                                }
                            >
                                <Switch
                                    on={!steady}
                                    off="Steady"
                                    onLabel="Transient"
                                    label="Transient"
                                    disabled={readOnly}
                                    onChange={() => onChange({ ...run, mode: steady ? "transient" : "steady" })}
                                />
                            </div>
                            <NumberBox
                                label="Length"
                                value={run.length}
                                low={0.001}
                                high={600}
                                disabled={readOnly || steady}
                                onSet={(length) => onChange({ ...run, length })}
                            />
                            <NumberBox
                                label="Time step"
                                value={run.dt}
                                low={SHORTEST_STEP}
                                high={1}
                                disabled={readOnly || steady}
                                onSet={(dt) => onChange({ ...run, dt })}
                            />
                            {run.compressible && !steady && (
                                <section role="radiogroup" aria-label="Start from" className="ff-start">
                                    <h3>Start from</h3>
                                    {STARTS.map(([start, label, help]) => (
                                        <label key={start} className="ff-check" title={help}>
                                            <input
                                                type="radio"
                                                name="ff-start-from"
                                                checked={run.start_from === start}
                                                disabled={readOnly}
                                                onChange={() => onChange({ ...run, start_from: start })}
                                            />{" "}
                                            {label}
                                        </label>
                                    ))}
                                </section>
                            )}
                            <NumberBox
                                label="Solver residual"
                                title="The most residual FullFlow's solver (backward Euler, Newton's method at each step) accepts at each step: smaller is closer and slower. 1e-6 is its own default."
                                value={run.rtol}
                                low={RESIDUAL.low}
                                high={RESIDUAL.high}
                                disabled={readOnly}
                                unit=""
                                show={(value) => (value >= 0.001 ? String(value) : value.toExponential())}
                                onSet={(rtol) => onChange({ ...run, rtol })}
                            />
                        </div>
                    )}
                    {tab === "models" && (
                        <div role="tabpanel" aria-label="Models" className="ff-models">
                            <section role="radiogroup" aria-label="Gas properties">
                                <h3>Gas properties</h3>
                                {GASES.map(([model, label, help]) => (
                                    <label key={model} className="ff-check" title={help}>
                                        <input
                                            type="radio"
                                            name="ff-gas-model"
                                            checked={run.gas_model === model}
                                            disabled={readOnly}
                                            onChange={() => onChange({ ...run, gas_model: model })}
                                        />{" "}
                                        {label}
                                    </label>
                                ))}
                            </section>
                            <section aria-label="Liquid properties">
                                <h3>Liquid properties</h3>
                                <label
                                    className="ff-check"
                                    title="Liquid nodes store compressed liquid, so closing a valve fast sends a pressure wave up its line (water hammer). Draw a long line as several nodes and edges, their volumes adding up to the line's, and use a short time step"
                                >
                                    <input
                                        type="checkbox"
                                        checked={run.compressible}
                                        disabled={readOnly}
                                        onChange={(event) => onChange({ ...run, compressible: event.target.checked })}
                                    />{" "}
                                    Compressible liquids
                                </label>
                                {steady && (
                                    <p className="muted ff-small">
                                        On its own it changes nothing in a steady run, but Two-phase flow needs it.
                                    </p>
                                )}
                                <label
                                    className="ff-check"
                                    title={
                                        run.compressible
                                            ? "Nitrous oxide, oxygen, nitrogen, methane, carbon dioxide, water, and the alcohols boil and condense wherever their pressure and temperature say, and each node reports its gas's share of the mass and of the volume. Slower to run"
                                            : "Turn on Compressible liquids first"
                                    }
                                >
                                    <input
                                        type="checkbox"
                                        checked={run.two_phase}
                                        disabled={readOnly || !run.compressible}
                                        onChange={(event) => onChange({ ...run, two_phase: event.target.checked })}
                                    />{" "}
                                    Two-phase flow
                                </label>
                                {boils(run) && (
                                    <section role="radiogroup" aria-label="Flow while boiling" className="ff-start">
                                        <h3 title="Through valves, orifices, and injectors">Flow while boiling</h3>
                                        {TWO_PHASE_FLOWS.map(([model, label, help]) => (
                                            <label key={model} className="ff-check" title={help}>
                                                <input
                                                    type="radio"
                                                    name="ff-two-phase-flow"
                                                    checked={run.two_phase_flow === model}
                                                    disabled={readOnly}
                                                    onChange={() => onChange({ ...run, two_phase_flow: model })}
                                                />{" "}
                                                {label}
                                            </label>
                                        ))}
                                    </section>
                                )}
                            </section>
                            <section aria-label="Tanks">
                                <h3>Tanks</h3>
                                <label
                                    className="ff-check"
                                    title="Lets a node of a liquid under its own gas (liquid nitrogen pushed by warm nitrogen, say) be a non-mixed tank, turned on in the node: its liquid and its gas each keep a temperature, and trade heat and mass only where they meet. Off, every tank's is mixed"
                                >
                                    <input
                                        type="checkbox"
                                        checked={run.unmixed_tanks}
                                        disabled={readOnly}
                                        onChange={(event) => onChange({ ...run, unmixed_tanks: event.target.checked })}
                                    />{" "}
                                    Non-mixed tanks
                                </label>
                            </section>
                            <p className="muted ff-small">
                                Everything else a run takes for granted is in History, under its Assumptions.
                            </p>
                        </div>
                    )}
                    {tab === "fluids" && (
                        <div role="tabpanel" aria-label="Fluids">
                            <Picker
                                groups={(["liquid", "gas"] as const).map((phase) => ({
                                    label: phase === "liquid" ? "Liquids" : "Gases",
                                    items: [...fluids.values()].filter((one) => one.phase === phase),
                                }))}
                                picked={pickedFluids}
                                disabled={readOnly}
                                onPick={(refs) => onPick("fluids", refs)}
                            />
                        </div>
                    )}
                    {tab === "materials" && (
                        <div role="tabpanel" aria-label="Materials">
                            <Picker
                                groups={[{ label: "Materials", items: [...materials.values()] }]}
                                picked={pickedMaterials}
                                disabled={readOnly}
                                onPick={(refs) => onPick("materials", refs)}
                            />
                        </div>
                    )}
                    {tab === "units" && (
                        <div role="tabpanel" aria-label="Units">
                            <UnitChoices
                                setup={units.setup}
                                also={["heatTransfer"]}
                                disabled={readOnly}
                                onChoose={(setup) => onUnits({ ...units, setup })}
                            />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
