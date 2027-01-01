// The colors a result's shown in, low to high: Turbo (Google's), the rainbow engineers read results in, evened out so
// that equal steps look equal, and none stands out for no reason. Shown in bands, so a value can be read off the legend.

// Turbo at nine even steps.
const STEPS: [number, number, number][] = [
    [66, 72, 170], // a little up from Turbo's own first, which is all but black
    [70, 98, 216],
    [54, 170, 249],
    [26, 228, 182],
    [114, 254, 94],
    [199, 239, 52],
    [250, 186, 57],
    [246, 107, 25],
    [180, 26, 4],
];
export const BANDS = 10;

/** A color, 0 (lowest) to 1 (highest), as red, green, and blue to 255. */
export function colorAt(share: number): [number, number, number] {
    const at = Math.min(Math.max(share, 0), 1) * (STEPS.length - 1);
    const low = Math.min(Math.floor(at), STEPS.length - 2);
    return STEPS[low]!.map((from, k) => Math.round(from + (STEPS[low + 1]![k]! - from) * (at - low))) as [
        number,
        number,
        number,
    ];
}

/** Each band's color, lowest first. A safety factor's are the other way: low is what to look at. */
export const bands = (reversed: boolean): [number, number, number][] =>
    Array.from({ length: BANDS }, (_, i) => colorAt((reversed ? BANDS - 1 - i : i) / (BANDS - 1)));
export const css = ([r, g, b]: [number, number, number]) => `rgb(${r} ${g} ${b})`;
