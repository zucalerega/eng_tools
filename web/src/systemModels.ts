import { request } from "./api";
import type { Dimension } from "./diagram/units";

// What Yorg's system models are made of (/api/yorg/models/catalog, for admins while simulations are tried out): each
// part a model can have, its settings (in SI units), what each can be linked to in a test's data, and what a run
// reports for it (server/src/yjsp_server/yorg/system/catalog.py). Piper's Simulation mode builds models of these from
// its P&IDs, and FullFlow draws its networks of them; both read it as any client of Yorg's API does.

export type Quantity =
    | "pressure" // absolute, shown gauge or absolute
    | "pressure_abs" // always shown absolute (a vapor pressure)
    | "pressure_drop" // a difference (a regulator's droop)
    | "temperature"
    | "length"
    | "diameter"
    | "area"
    | "volume"
    | "density"
    | "mass"
    | "specific_heat"
    | "conductance" // hA, W/K
    | "heat_transfer" // a convection coefficient, W/m²·K (FullFlow's solids)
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
    default: number | string;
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
    phase: "liquid" | "gas" | "any";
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

/** Yorg's catalog of the parts a system model can have. */
export const systemCatalog = () => request<Catalog>("GET", "/api/yorg/models/catalog");

/** Whether every condition holds for a part set up as `settings` (no conditions: yes), as the server decides it. */
export const applies = (conditions: Conditions | null, settings: Record<string, number | string>): boolean =>
    conditions !== null && conditions.every(([key, value]) => settings[key] === value);

/** What each quantity is, of what a unit setup has; left out, it's a ratio, a number, or a time (always seconds). */
export const QUANTITY_DIMENSIONS: Partial<Record<Quantity, Dimension>> = {
    pressure: "pressure",
    pressure_abs: "pressure",
    pressure_drop: "pressure",
    temperature: "temperature",
    length: "length",
    diameter: "length",
    area: "area",
    volume: "volume",
    density: "density",
    mass: "mass",
    specific_heat: "specificHeat",
    conductance: "conductance",
    mass_flow: "massFlow",
    volume_flow: "flow",
    power: "power",
    force: "force",
};
