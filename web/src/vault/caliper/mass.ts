import type { CaliperMass } from "../api";
import { eigen } from "./geometry";
import { formatLength, type Reading } from "./measure";
import type { Units } from "./model";

// A model's mass properties, as SolidWorks works them out (Evaluate > Mass Properties), shown as Caliper shows its
// measurements: lengths in the length units chosen, and mass in the mass units chosen beside them. The server keeps
// them in kilograms and meters. Where SolidWorks gave none, Caliper estimates them (estimateMass) from the triangles
// it draws and the materials the server says the bodies are of.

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

/** A solid body to weigh: its triangles (in mm), where it is (4 x 4, by columns, to the model's coordinates), and the
 * material it's of, with its density (kg/m³). */
export interface Weighed {
    positions: Float32Array;
    indices: Uint32Array;
    matrix: number[];
    material: string | null;
    density: number;
}

/**
 * Mass properties of solid bodies, as SolidWorks' Mass Properties gives them, from their triangles: each closed body's
 * volume and its first and second moments, summed over the tetrahedra its triangles make with the origin (the
 * divergence theorem), each with its density. Products of inertia in SolidWorks' positive tensor notation (Lxy is
 * the integral of xy dm). A triangle's facets cut across curved faces, so a curved body comes out a little small:
 * about 0.3% for a hole drawn in 24 facets. Null with nothing to weigh.
 */
export function estimateMass(bodies: Weighed[]): CaliperMass | null {
    let mass = 0;
    let volume = 0;
    let area = 0;
    const first = [0, 0, 0];
    const second = [0, 0, 0, 0, 0, 0, 0, 0, 0]; // the integrals of x_i x_j dm, by rows
    const densities = new Set<number>();
    const materials = new Set<string>();
    for (const body of bodies) {
        const m = body.matrix;
        const at = (vertex: number): number[] => {
            const [x, y, z] = [0, 1, 2].map((k) => body.positions[3 * vertex + k]!);
            // In meters, where the model has it.
            return [0, 1, 2].map((r) => (m[r]! * x! + m[4 + r]! * y! + m[8 + r]! * z! + m[12 + r]!) / 1000);
        };
        let v = 0;
        let faces = 0;
        const f = [0, 0, 0];
        const s = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        for (let t = 0; t < body.indices.length; t += 3) {
            const [a, b, c] = [at(body.indices[t]!), at(body.indices[t + 1]!), at(body.indices[t + 2]!)] as [
                number[],
                number[],
                number[],
            ];
            const ab = [0, 1, 2].map((k) => b[k]! - a[k]!);
            const ac = [0, 1, 2].map((k) => c[k]! - a[k]!);
            const cross = [
                ab[1]! * ac[2]! - ab[2]! * ac[1]!,
                ab[2]! * ac[0]! - ab[0]! * ac[2]!,
                ab[0]! * ac[1]! - ab[1]! * ac[0]!,
            ];
            faces += Math.hypot(cross[0]!, cross[1]!, cross[2]!) / 2;
            const tet =
                (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) -
                    a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) +
                    a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) /
                6;
            v += tet;
            for (let i = 0; i < 3; i++) {
                const sum = a[i]! + b[i]! + c[i]!;
                f[i]! += (tet * sum) / 4;
                for (let j = 0; j < 3; j++) {
                    const together = a[i]! * a[j]! + b[i]! * b[j]! + c[i]! * c[j]!;
                    s[3 * i + j]! += (tet / 20) * (sum * (a[j]! + b[j]! + c[j]!) + together);
                }
            }
        }
        if (v === 0) {
            continue;
        }
        // Wound either way: inside out, every integral turns over.
        const weight = Math.sign(v) * body.density;
        mass += weight * v;
        volume += Math.abs(v);
        area += faces;
        f.forEach((value, i) => (first[i]! += weight * value));
        s.forEach((value, i) => (second[i]! += weight * value));
        densities.add(body.density);
        if (body.material) {
            materials.add(body.material);
        }
    }
    if (mass <= 0) {
        return null;
    }
    const center = first.map((value) => value / mass);
    // Moments of inertia from the second moments, as SolidWorks lists them (positive tensor notation).
    const inertiaOf = (sm: number[]) => {
        const x = (i: number, j: number) => sm[3 * i + j]!;
        return [
            [x(1, 1) + x(2, 2), x(0, 1), x(0, 2)],
            [x(1, 0), x(0, 0) + x(2, 2), x(1, 2)],
            [x(2, 0), x(2, 1), x(0, 0) + x(1, 1)],
        ];
    };
    // What's left of a product of inertia that's none, from adding up floating point: none, as SolidWorks shows it.
    const tidy = (rows: number[][]) => {
        const largest = Math.max(...rows.map((row, i) => Math.abs(row[i]!)));
        return rows.map((row) => row.map((value) => (Math.abs(value) < 1e-9 * largest ? 0 : value)));
    };
    const atOrigin = tidy(inertiaOf(second));
    const aboutCenter = tidy(
        inertiaOf(second.map((value, k) => value - mass * center[Math.floor(k / 3)]! * center[k % 3]!)),
    );
    // The principal moments are the true tensor's eigenvalues: its products are the negatives of SolidWorks'.
    const tensor = aboutCenter.map((row, i) => row.map((value, j) => (i === j ? value : -value)));
    const { values, vectors } = eigen(tensor);
    return {
        mass,
        volume,
        area,
        density: densities.size === 1 ? [...densities][0]! : null,
        center,
        inertia: aboutCenter.flat(),
        inertia_at_origin: atOrigin.flat(),
        principal_moments: values,
        principal_axes: vectors.flatMap((vector) => [...vector]),
        materials: [...materials],
    };
}
