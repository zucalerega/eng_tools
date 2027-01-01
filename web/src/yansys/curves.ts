// A material's stress and strain, as its card has them: a line up to yield, and past it, where the card has its ultimate
// strength and its elongation too, the Ramberg-Osgood curve through them, as MMPDS draws one from the same numbers.

import type { MaterialProperties } from "./model";

export interface Curve {
    points: [strain: number, stress: number][]; // Pa
    marks: { label: "Yield" | "Ultimate"; strain: number; stress: number }[];
    approximate: boolean; // past yield, it's Ramberg-Osgood's
}
const OFFSET = 0.002; // what's left of the strain at the yield strength, once it's let go
const STEPS = 80;

export function curveOf({
    youngs_modulus: modulus,
    yield_strength: strength,
    ultimate_strength: ultimate,
    elongation,
}: MaterialProperties): Curve | null {
    if (!strength) return null;
    if (ultimate && elongation && ultimate > strength && elongation > OFFSET) {
        const power = Math.log(elongation / OFFSET) / Math.log(ultimate / strength);
        const strain = (stress: number) => stress / modulus + OFFSET * (stress / strength) ** power;
        return {
            // Closer together near the top, where the strain runs away.
            points: Array.from({ length: STEPS + 1 }, (_, i) => {
                const stress = ultimate * (1 - (1 - i / STEPS) ** 2);
                return [strain(stress), stress];
            }),
            marks: [
                { label: "Yield", strain: strain(strength), stress: strength },
                { label: "Ultimate", strain: strain(ultimate), stress: ultimate },
            ],
            approximate: true,
        };
    }
    return {
        points: [
            [0, 0],
            [strength / modulus, strength],
        ],
        marks: [{ label: "Yield", strain: strength / modulus, stress: strength }],
        approximate: false,
    };
}

/** The stress on a curve at a strain; null past its end. */
export function stressAt({ points }: Curve, strain: number): number | null {
    if (strain < 0 || strain > points.at(-1)![0]) return null;
    const next = Math.max(
        1,
        points.findIndex(([at]) => at >= strain),
    );
    const [[x0, y0], [x1, y1]] = [points[next - 1]!, points[next]!];
    return x1 === x0 ? y1 : y0 + ((y1 - y0) * (strain - x0)) / (x1 - x0);
}

/** Round numbers for an axis, from 0 to at least `most`. */
export function ticksTo(most: number, wanted = 5): number[] {
    const rough = most / wanted;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((one) => one * power).find((one) => one >= rough * 0.999)!;
    return Array.from({ length: Math.ceil(most / step - 1e-9) + 1 }, (_, i) => Number((i * step).toPrecision(12)));
}

/** Round numbers for an axis that needn't start at 0, from under `low` to over `high`. */
export function ticksOver(low: number, high: number, wanted = 5): number[] {
    const [, step] = ticksTo(high - low || 1, wanted) as [number, number];
    const first = Math.floor(low / step + 1e-9);
    const last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
    return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}
