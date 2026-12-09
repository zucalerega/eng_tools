import type { CaliperMass } from "../api";
import { formatLength } from "./measure";
import type { Units } from "./model";
import type { Reading } from "./measure";

// A model's mass properties, as SolidWorks works them out (Evaluate > Mass Properties), shown as Caliper shows its
// measurements: lengths in the length units chosen, and mass in the mass units chosen beside them. The server keeps
// them in kilograms and meters.

export type MassUnits = "g" | "kg" | "lb" | "oz";

export const MASS_UNITS: MassUnits[] = ["g", "kg", "lb", "oz"];
const KG_PER: Record<MassUnits, number> = { g: 0.001, kg: 1, lb: 0.45359237, oz: 0.028349523125 };
const M_PER: Record<Units, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };

/** The mass units that go with length units, as SolidWorks' unit systems pair them (MMGS, CGS, MKS, IPS). */
export const massUnitsFor = (units: Units): MassUnits =>
    units === "m" ? "kg" : units === "in" || units === "ft" ? "lb" : "g";

/** A number to about five significant figures: as a decimal at everyday sizes, with an exponent at tiny ones. */
export function figures(value: number): string {
    if (value === 0) {
        return "0";
    }
    const magnitude = Math.floor(Math.log10(Math.abs(value)));
    return magnitude < -4 ? value.toExponential(4) : value.toFixed(Math.max(0, 4 - magnitude));
}

export const formatMass = (kg: number, mass: MassUnits): string => `${figures(kg / KG_PER[mass])} ${mass}`;

/** Its axes, in order. */
export const AXES = ["X", "Y", "Z"] as const;

/** The mass properties to list, in the units chosen, in the order SolidWorks lists them. */
export function massReadings(
    properties: CaliperMass,
    units: Units,
    mass: MassUnits,
): { summary: Reading[]; center: Reading[]; principal: Reading[]; inertia: string[][]; atOrigin: string[][] } {
    const length = M_PER[units];
    const perMass = KG_PER[mass];
    const inertiaUnits = `${mass}·${units}²`;
    const inertia = (kgm2: number) => figures(kgm2 / perMass / length ** 2);
    const summary: Reading[] = [];
    if (properties.density !== null) {
        summary.push({
            label: "Density",
            value: `${figures((properties.density / perMass) * length ** 3)} ${mass}/${units}³`,
        });
    } else if (properties.materials.length > 1) {
        summary.push({ label: "Density", value: "varies" }); // as SolidWorks says of a part of several materials
    }
    summary.push(
        { label: "Mass", value: formatMass(properties.mass, mass) },
        { label: "Volume", value: `${figures(properties.volume / length ** 3)} ${units}³` },
        { label: "Surface area", value: `${figures(properties.area / length ** 2)} ${units}²` },
    );
    const center = AXES.map((axis, i) => ({ label: axis, value: formatLength(1000 * properties.center[i]!, units) }));
    const principal = AXES.map((axis, i) => {
        // A direction to three places, without "-0.000" for a part that's nothing at all along an axis.
        const [x, y, z] = properties.principal_axes
            .slice(3 * i, 3 * i + 3)
            .map((v) => (Math.abs(v) < 0.0005 ? 0 : v).toFixed(3));
        return {
            label: `P${axis.toLowerCase()} (${x}, ${y}, ${z})`,
            value: `${inertia(properties.principal_moments[i]!)} ${inertiaUnits}`,
        };
    });
    const rows = (matrix: number[]) => [0, 1, 2].map((row) => matrix.slice(3 * row, 3 * row + 3).map(inertia));
    return {
        summary,
        center,
        principal,
        inertia: rows(properties.inertia),
        atOrigin: rows(properties.inertia_at_origin),
    };
}
