import { formatNumber, parseNumber, unitOf } from "../diagram/units";
import { QUANTITY_DIMENSIONS, type Quantity } from "../systemModels";
import type { NetworkUnits } from "./network";

// A network keeps its values in SI (Pa absolute, K, m, m², m³, kg/s), as Yorg's models do, and shows them in its unit
// setup (diagram/units.ts), pressures always absolute.

/** The CdA (m²) of a Cv of 1: what passes 1 US gpm of water at 60 °F (999.0 kg/m³) with a 1 psi drop, Q √(ρ / 2ΔP). */
export const CDA_OF_CV = (3.785411784e-3 / 60) * Math.sqrt(999.0 / (2 * 6894.757293168));

/** A quantity's unit as a linear map from SI, and what's written beside it; null where the number is what's shown. */
function unitIn(quantity: Quantity, units: NetworkUnits): { label: string; scale: number; offset: number } | null {
    if (quantity === "time") {
        return { label: "s", scale: 1, offset: 0 };
    }
    if (quantity === "percent") {
        return { label: "%", scale: 100, offset: 0 };
    }
    // Enthalpy and velocity have no unit of their own in a setup: U.S. units with its specific heat's (BTU) and its
    // length's (in, ft), else SI's.
    if (quantity === "enthalpy") {
        return unitOf("specificHeat", units.setup).label.startsWith("BTU")
            ? { label: "BTU/lbm", scale: 1 / 2326, offset: 0 }
            : { label: "kJ/kg", scale: 1e-3, offset: 0 };
    }
    // A roughness is far smaller than any length: in microinches with U.S. lengths, else micrometers.
    if (quantity === "roughness") {
        return ["in", "ft"].includes(unitOf("length", units.setup).label)
            ? { label: "µin", scale: 1e6 / 0.0254, offset: 0 }
            : { label: "µm", scale: 1e6, offset: 0 };
    }
    if (quantity === "viscosity") {
        return { label: "Pa·s", scale: 1, offset: 0 };
    }
    if (quantity === "velocity") {
        return ["in", "ft"].includes(unitOf("length", units.setup).label)
            ? { label: "ft/s", scale: 1 / 0.3048, offset: 0 }
            : { label: "m/s", scale: 1, offset: 0 };
    }
    // Kept as a CdA: its Cv or Kv, whichever the setup has, named by its field.
    if (quantity === "flow_coefficient") {
        return { label: "", scale: unitOf("flowCoef", units.setup).fromSI(1) / CDA_OF_CV, offset: 0 };
    }
    const dimension = QUANTITY_DIMENSIONS[quantity];
    if (!dimension) {
        return null;
    }
    const unit = unitOf(dimension, units.setup);
    const zero = unit.fromSI(0);
    let label = unit.symbol ?? unit.label;
    if (quantity === "pressure" || quantity === "pressure_abs") {
        label = ["psi", "bar"].includes(label) ? `${label}a` : `${label} (a)`;
    }
    return { label, scale: unit.fromSI(1) - zero, offset: zero };
}

/** What's written beside a quantity's value: "psia", "in²", "s"; "" for a number. */
export const unitLabel = (quantity: Quantity, units: NetworkUnits): string => unitIn(quantity, units)?.label ?? "";

/** An SI value in the network's units. */
export function toShown(quantity: Quantity, si: number, units: NetworkUnits): number {
    const unit = unitIn(quantity, units);
    return unit ? si * unit.scale + unit.offset : si;
}

/** A value in the network's units, in SI. */
export function fromShown(quantity: Quantity, value: number, units: NetworkUnits): number {
    const unit = unitIn(quantity, units);
    return unit ? (value - unit.offset) / unit.scale : value;
}

/** An SI value as it's read: "300", in the network's units. */
export const shownText = (quantity: Quantity, si: number, units: NetworkUnits): string =>
    formatNumber(toShown(quantity, si, units));

/** What someone typed, in the network's units, in SI (twelve digits, as diagram/units.ts keeps), or null if it isn't a
 * number. */
export function typedValue(quantity: Quantity, typed: string, units: NetworkUnits): number | null {
    const number = parseNumber(typed);
    return number === null ? null : Number(fromShown(quantity, number, units).toPrecision(12));
}

/** A difference of two values (an error, a spread) as it's read, with its unit: a pressure's without its "a",
 * a temperature's without its zero. */
export function differenceText(quantity: Quantity, si: number, units: NetworkUnits): string {
    const of = quantity === "pressure" || quantity === "pressure_abs" ? "pressure_drop" : quantity;
    const value = toShown(of, si, units) - toShown(of, 0, units);
    return `${formatNumber(Number(value.toPrecision(3)))} ${unitLabel(of, units)}`.trim();
}
