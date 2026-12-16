import type { SimUnits } from "../drawing";
import {
    METRIC_SETUP,
    STANDARD_SETUP,
    unitOf as unitOfDimension,
    type Dimension,
    type UnitSetup,
} from "../../diagram/units";
import type { Quantity } from "./api";

// A simulation keeps SI units (Pa absolute, K, m, m², m³, kg/s); Piper shows them in the diagram's unit setup
// (../units.ts), with pressures gauge (above the atmosphere) or absolute. Channels compared with the model are put in SI
// from their own units (PT-1 (psig)), or read in the diagram's when they have none, as Yorg does with the channels a run
// follows (server/src/yjsp_server/yorg/system/channels.py).

export const PSI = 6894.757293168; // Pa, as ../units.ts has it
export const ATMOSPHERE = 101325;

/** How a simulation's shown: the diagram's simulation settings, with the unit setup the diagram's shown in (left out,
 * the one its US or SI settings were before there were unit setups). */
export type SimDisplay = SimUnits & { setup?: UnitSetup };

/** The unit setup a simulation's shown in. */
export const setupOfSim = (display: SimDisplay): UnitSetup =>
    display.setup ?? (display.units === "si" ? METRIC_SETUP : STANDARD_SETUP);

/** What each of the model's quantities is, of what the diagram's unit setup has; left out, it's a ratio or a number. */
const DIMENSIONS: Partial<Record<Quantity, Dimension>> = {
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
};

/** A quantity's unit in a display, as a linear map from SI; null where the model's number is what's shown. */
function unitIn(quantity: Quantity, display: SimDisplay): { label: string; scale: number; offset: number } | null {
    if (quantity === "time") {
        return { label: "s", scale: 1, offset: 0 };
    }
    const dimension = DIMENSIONS[quantity];
    if (!dimension) {
        return null;
    }
    const unit = unitOfDimension(dimension, setupOfSim(display));
    const zero = unit.fromSI(0);
    return { label: unit.label, scale: unit.fromSI(1) - zero, offset: zero };
}

/** A pressure's unit, said gauge or absolute: psig, bara, kPa (g). */
function pressureLabel(label: string, gauge: boolean): string {
    return ["psi", "bar"].includes(label) ? `${label}${gauge ? "g" : "a"}` : `${label} (${gauge ? "g" : "a"})`;
}

/** What a quantity is shown in: "psig", "°F", "in²"; "" for ratios and raw numbers. */
export function unitOf(quantity: Quantity, display: SimDisplay): string {
    const unit = unitIn(quantity, display);
    if (!unit) {
        return "";
    }
    if (quantity === "pressure") {
        return pressureLabel(unit.label, display.gauge);
    }
    return quantity === "pressure_abs" ? pressureLabel(unit.label, false) : unit.label;
}

/** What's taken off before showing a quantity: the atmosphere, for a pressure shown gauge. */
const gaugeOf = (quantity: Quantity, display: SimDisplay) =>
    quantity === "pressure" && display.gauge ? display.ambient : 0;

export function toDisplay(quantity: Quantity, si: number, display: SimDisplay): number {
    const unit = unitIn(quantity, display);
    if (!unit) {
        return si;
    }
    return (si - gaugeOf(quantity, display)) * unit.scale + unit.offset;
}

export function fromDisplay(quantity: Quantity, value: number, display: SimDisplay): number {
    const unit = unitIn(quantity, display);
    if (!unit) {
        return value;
    }
    return (value - unit.offset) / unit.scale + gaugeOf(quantity, display);
}

/** The units a run reads channels without a unit in: the model's. */
export function readingFor(display: SimDisplay): { pressure: string; temperature: string; mass_flow: string } {
    const setup = setupOfSim(display);
    return {
        pressure: unitOfDimension("pressure", setup).label,
        temperature: unitOfDimension("temperature", setup).label.replace("°", ""),
        mass_flow: unitOfDimension("massFlow", setup).label,
    };
}

const PRESSURES: Record<string, number> = {
    pa: 1,
    kpa: 1e3,
    mpa: 1e6,
    bar: 1e5,
    mbar: 100,
    psi: PSI,
    ksi: 1000 * PSI,
    atm: ATMOSPHERE,
    torr: 133.322,
    mmhg: 133.322,
    inhg: 3386.39,
};
const MASS_FLOWS: Record<string, number> = {
    "kg/s": 1,
    "g/s": 1e-3,
    "kg/min": 1 / 60,
    "lb/s": 0.45359237,
    "lbm/s": 0.45359237,
    "lbs/s": 0.45359237,
    "lb/min": 0.45359237 / 60,
    "lbm/min": 0.45359237 / 60,
};

const key = (unit: string) => unit.toLowerCase().replace(/[\s°º]|deg/g, "");

/** A linear map, value * scale + offset: every unit here is one (temperatures included). */
export interface Linear {
    scale: number;
    offset: number;
}

/** From SI to the model's units. */
export function siToDisplayLinear(quantity: Quantity, display: SimDisplay): Linear {
    const unit = unitIn(quantity, display);
    if (!unit) {
        return { scale: 1, offset: 0 };
    }
    return { scale: unit.scale, offset: unit.offset - gaugeOf(quantity, display) * unit.scale };
}

/** From a channel's values (in its unit, or the model's if it has none) to SI. */
export function channelToSiLinear(quantity: Quantity, unit: string, display: SimDisplay): Linear {
    const reading = readingFor(display);
    let found = key(unit);
    if (quantity === "pressure") {
        let gauge = display.gauge;
        if (/[ga]$/.test(found) && found.slice(0, -1) in PRESSURES) {
            gauge = found.endsWith("g");
            found = found.slice(0, -1);
        }
        if (!(found in PRESSURES)) {
            found = key(reading.pressure);
            gauge = display.gauge;
        }
        return { scale: PRESSURES[found] ?? PSI, offset: gauge ? display.ambient : 0 };
    }
    if (quantity === "temperature") {
        const which = ["k", "c", "f", "r"].includes(found) ? found : key(reading.temperature);
        return which === "c"
            ? { scale: 1, offset: 273.15 }
            : which === "f"
              ? { scale: 5 / 9, offset: 273.15 - (32 * 5) / 9 }
              : which === "r"
                ? { scale: 5 / 9, offset: 0 }
                : { scale: 1, offset: 0 };
    }
    if (quantity === "mass_flow") {
        return { scale: MASS_FLOWS[found] ?? MASS_FLOWS[key(reading.mass_flow)] ?? 1, offset: 0 };
    }
    return { scale: 1, offset: 0 };
}
