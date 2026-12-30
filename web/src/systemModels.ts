import type { Dimension } from "./diagram/units";

// What a model of a fluid system is made of, by the server's catalog (GET /api/fullflow/catalog): each
// part a model can have, its settings (in SI units), what each can be linked to in a test's data, and what a run
// reports for it (server/src/yjsp_server/simulation/catalog.py). FullFlow draws its networks of these, and Piper makes
// models of them from its P&IDs, for FullFlow.

export type Quantity =
    | "pressure" // absolute, shown gauge or absolute
    | "pressure_abs" // always shown absolute (a vapor pressure)
    | "pressure_drop" // a difference (a regulator's droop)
    | "temperature"
    | "length"
    | "diameter"
    | "area"
    | "flow_coefficient" // an area (a CdA, m²) shown as the Cv or Kv that passes the same water
    | "volume"
    | "density"
    | "mass"
    | "specific_heat"
    | "conductance" // hA, W/K
    | "heat_transfer" // a convection coefficient, W/m²·K (FullFlow's solids)
    | "roughness" // a tube's inside, m: shown in micrometers or microinches
    | "viscosity" // Pa·s
    | "time"
    | "ratio"
    | "number"
    | "choice"
    | "mass_flow"
    | "command"
    // What else a FullFlow network's run reports (its details): a gas's or liquid's enthalpy (J/kg), a flow by volume
    // (m³/s), a velocity (m/s), heat (W), and a share shown as % (kept 0 to 1).
    | "enthalpy"
    | "volume_flow"
    | "velocity"
    | "power"
    | "force" // a nozzle's thrust (N)
    | "percent";

/** When a setting or link matters: (setting, value) pairs that must all hold (none: always). */
export type Conditions = [string, string][];

export interface Setting {
    key: string;
    label: string;
    quantity: Quantity;
    default: number | string | null; // null: none, so it's blank until it's set
    optional: boolean; // it can stay blank (its default null)
    minimum: number | null;
    maximum: number | null;
    tunable: boolean;
    choices: string[];
    choice_labels: string[]; // how each choice reads, if not as it is
    network_only?: boolean; // a FullFlow network's alone (a junction's volume): Piper leaves it out
    only_when: Conditions;
    help: string;
}

/**
 * boundary: the model follows the channel; start: its value at the run's start starts the model, which it's then
 * compared with; sensor: compared with the model; command: opens and closes a valve.
 */
export type Role = "boundary" | "start" | "sensor" | "command";

export interface Link {
    key: string;
    label: string;
    quantity: Quantity;
    role: Role;
    help: string;
    only_when: Conditions;
    start_when: Conditions | null; // a boundary that's a start instead, then (an ullage tank's pressure)
    network_only: boolean; // a FullFlow network's alone (a junction's temperature, an edge's ΔP): Piper leaves it out
}

export interface Output {
    key: string;
    label: string;
    quantity: Quantity;
}

export interface PartKind {
    type: string;
    label: string;
    kind: "node" | "edge";
    phase: "liquid" | "gas" | "any"; // an edge of any carries what's at its ends (a relief valve)
    help: string;
    settings: Setting[];
    links: Link[];
    outputs: Output[];
    details?: Output[]; // what else a FullFlow network's run reports of it
}

export interface Catalog {
    parts: PartKind[];
    liquids: string[];
    gases: string[];
}

/** Whether every condition holds for a part set up as `settings` (no conditions: yes), as the server decides it. */
export const applies = (conditions: Conditions | null, settings: Record<string, number | string>): boolean =>
    conditions !== null && conditions.every(([key, value]) => settings[key] === value);

/** A part's settings before any's set: each at its default, those with none left out. */
export const defaultsOf = (kind: PartKind): Record<string, number | string> =>
    Object.fromEntries(kind.settings.flatMap((one) => (one.default === null ? [] : [[one.key, one.default]])));

/** What each quantity is, of what a unit setup has; left out, it's a ratio, a number, or a time (always seconds). */
export const QUANTITY_DIMENSIONS: Partial<Record<Quantity, Dimension>> = {
    pressure: "pressure",
    pressure_abs: "pressure",
    pressure_drop: "pressure",
    temperature: "temperature",
    length: "length",
    diameter: "length",
    area: "area",
    flow_coefficient: "flowCoef",
    volume: "volume",
    density: "density",
    mass: "mass",
    specific_heat: "specificHeat",
    conductance: "conductance",
    heat_transfer: "heatTransfer",
    mass_flow: "massFlow",
    volume_flow: "flow",
    power: "power",
    force: "force",
};
