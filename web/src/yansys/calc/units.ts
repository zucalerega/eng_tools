// Yansys's quantities: a number in SI and what it's a number of, as powers of length, mass, time, temperature, and
// current. A sheet's formulas work with these, so a force over an area is a pressure whatever units its parts were typed
// in, and adding a length to a pressure is an error rather than a number.

/** Powers of m, kg, s, K, A. */
export type Dims = readonly [number, number, number, number, number];

export interface Quantity {
    value: number; // SI
    dims: Dims;
}

export interface Unit {
    symbol: string; // as it's written: "N·m"
    scale: number; // to SI
    offset?: number; // K at its zero: °C and °F
    dims: Dims;
}

export const NONE: Dims = [0, 0, 0, 0, 0];
const LENGTH: Dims = [1, 0, 0, 0, 0];
const MASS: Dims = [0, 1, 0, 0, 0];
const TIME: Dims = [0, 0, 1, 0, 0];
const TEMPERATURE: Dims = [0, 0, 0, 1, 0];
const FORCE: Dims = [1, 1, -2, 0, 0];
const PRESSURE: Dims = [-1, 1, -2, 0, 0];
const ENERGY: Dims = [2, 1, -2, 0, 0];
const POWER: Dims = [2, 1, -3, 0, 0];

const IN = 0.0254;
const LBF = 4.4482216152605;
const LBM = 0.45359237;
const PSI = LBF / IN ** 2;
export const GRAVITY = 9.80665;

const TABLE: [string, number, Dims, number?][] = [
    ["m", 1, LENGTH],
    ["cm", 1e-2, LENGTH],
    ["mm", 1e-3, LENGTH],
    ["µm", 1e-6, LENGTH],
    ["in", IN, LENGTH],
    ["µin", IN * 1e-6, LENGTH],
    ["mil", IN / 1000, LENGTH],
    ["ft", 12 * IN, LENGTH],
    ["kg", 1, MASS],
    ["g", 1e-3, MASS],
    ["lbm", LBM, MASS],
    ["slug", LBF / (12 * IN), MASS],
    ["s", 1, TIME],
    ["ms", 1e-3, TIME],
    ["min", 60, TIME],
    ["hr", 3600, TIME],
    ["K", 1, TEMPERATURE],
    ["°C", 1, TEMPERATURE, 273.15],
    ["°F", 5 / 9, TEMPERATURE, 459.67 * (5 / 9)],
    ["°R", 5 / 9, TEMPERATURE],
    ["A", 1, [0, 0, 0, 0, 1]],
    ["mA", 1e-3, [0, 0, 0, 0, 1]],
    ["V", 1, [2, 1, -3, 0, -1]],
    ["Ω", 1, [2, 1, -3, 0, -2]],
    ["N", 1, FORCE],
    ["kN", 1e3, FORCE],
    ["MN", 1e6, FORCE],
    ["lbf", LBF, FORCE],
    ["kip", 1000 * LBF, FORCE],
    ["Pa", 1, PRESSURE],
    ["kPa", 1e3, PRESSURE],
    ["MPa", 1e6, PRESSURE],
    ["GPa", 1e9, PRESSURE],
    ["bar", 1e5, PRESSURE],
    ["atm", 101325, PRESSURE],
    ["psi", PSI, PRESSURE],
    ["ksi", 1000 * PSI, PRESSURE],
    ["Msi", 1e6 * PSI, PRESSURE],
    ["J", 1, ENERGY],
    ["kJ", 1e3, ENERGY],
    ["W", 1, POWER],
    ["kW", 1e3, POWER],
    ["Hz", 1, [0, 0, -1, 0, 0]],
    ["kHz", 1e3, [0, 0, -1, 0, 0]],
    ["L", 1e-3, [3, 0, 0, 0, 0]],
    ["mL", 1e-6, [3, 0, 0, 0, 0]],
    ["gal", 231 * IN ** 3, [3, 0, 0, 0, 0]],
    ["g0", GRAVITY, [1, 0, -2, 0, 0]],
    ["rad", 1, NONE],
    ["deg", Math.PI / 180, NONE],
    ["rpm", Math.PI / 30, [0, 0, -1, 0, 0]],
    ["%", 0.01, NONE],
];

export const UNITS: Map<string, Unit> = new Map(
    TABLE.map(([symbol, scale, dims, offset]) => [symbol, { symbol, scale, dims, offset }]),
);
/** What people type for one: "um", "degC", "ohm". */
const ALIASES: Record<string, string> = {
    um: "µm",
    μm: "µm",
    inch: "in",
    uin: "µin",
    lb: "lbf",
    lbs: "lbf",
    degC: "°C",
    degF: "°F",
    degR: "°R",
    "°": "deg",
    ohm: "Ω",
    sec: "s",
    h: "hr",
};

export function unitNamed(name: string): Unit | undefined {
    return UNITS.get(Object.hasOwn(ALIASES, name) ? ALIASES[name]! : name);
}

export const sameDims = (a: Dims, b: Dims): boolean => a.every((power, i) => Math.abs(power - b[i]!) < 1e-9);
export const timesDims = (a: Dims, b: Dims, power = 1): Dims =>
    a.map((one, i) => round(one + power * b[i]!)) as unknown as Dims;
export const powDims = (a: Dims, power: number): Dims => a.map((one) => round(one * power)) as unknown as Dims;
const round = (power: number) => Math.round(power * 1e9) / 1e9 + 0; // so a cube root cubed is itself, and there's no -0

/** What a quantity is called, for an error: "a pressure". */
export function dimsSaid(dims: Dims): string {
    const known: [Dims, string][] = [
        [NONE, "a plain number"],
        [LENGTH, "a length"],
        [[2, 0, 0, 0, 0], "an area"],
        [[3, 0, 0, 0, 0], "a volume"],
        [MASS, "a mass"],
        [TIME, "a time"],
        [TEMPERATURE, "a temperature"],
        [FORCE, "a force"],
        [PRESSURE, "a pressure or stress"],
        [ENERGY, "a moment or energy"],
        [POWER, "a power"],
        [[1, 0, -2, 0, 0], "an acceleration"],
        [[1, 0, -1, 0, 0], "a speed"],
        [[0, 0, -1, 0, 0], "a frequency"],
        [[-3, 1, 0, 0, 0], "a density"],
    ];
    return known.find(([one]) => sameDims(one, dims))?.[1] ?? `something in ${baseUnits(dims)}`;
}

const SUPERSCRIPT: Record<string, string> = Object.fromEntries(
    [..."0123456789-."].map((c, i) => [c, "⁰¹²³⁴⁵⁶⁷⁸⁹⁻·"[i]!]),
);
const superscript = (power: number) => (power === 1 ? "" : [...String(power)].map((c) => SUPERSCRIPT[c] ?? c).join(""));

function baseUnits(dims: Dims): string {
    const parts = (sign: number) =>
        ["m", "kg", "s", "K", "A"].flatMap((unit, i) =>
            dims[i]! * sign > 0 ? [unit + superscript(Math.abs(dims[i]!))] : [],
        );
    const [over, under] = [parts(1), parts(-1)];
    if (!under.length) return over.join("·");
    return `${over.join("·") || "1"}/${under.length > 1 ? `(${under.join("·")})` : under[0]}`;
}

// --- unit expressions ---------------------------------------------------------------------------------------------

/** A unit as it's written, "N·m", "lbf/in^2", "kg/m³": null if it isn't one. */
export function parseUnit(text: string): Unit | null {
    const plain = [...text.trim()]
        .map((c) => {
            const at = "⁰¹²³⁴⁵⁶⁷⁸⁹⁻".indexOf(c);
            return at < 0 ? c : at === 10 ? "^-" : `^${at}`;
        })
        .join("")
        .replace(/\^-\^/g, "^-");
    const direct = unitNamed(plain);
    if (direct) return direct;
    const tokens = plain.match(/[*·/]|\^-?\d+|\(|\)|[^\s*·/^()]+/g) ?? [];
    if (!tokens.length || tokens.join("") !== plain.replace(/\s/g, "")) return null;
    let at = 0;
    const product = (): Unit | null => {
        let made = one();
        while (made && /^[*·/]$/.test(tokens[at] ?? "")) {
            const power = tokens[at++] === "/" ? -1 : 1;
            const next = one();
            if (!next) return null;
            made = {
                symbol: "",
                scale: made.scale * next.scale ** power,
                dims: timesDims(made.dims, next.dims, power),
            };
        }
        return made;
    };
    const one = (): Unit | null => {
        let found: Unit | null | undefined;
        if (tokens[at] === "(") {
            at++;
            found = product();
            if (tokens[at++] !== ")") return null;
        } else {
            found = tokens[at] === "1" ? { symbol: "1", scale: 1, dims: NONE } : unitNamed(tokens[at] ?? "");
            at++;
        }
        if (!found) return null;
        if (!tokens[at]?.startsWith("^")) return { symbol: "", scale: found.scale, dims: found.dims };
        const power = Number(tokens[at++]!.slice(1));
        return { symbol: "", scale: found.scale ** power, dims: powDims(found.dims, power) };
    };
    const made = product();
    return made && at === tokens.length ? { ...made, symbol: pretty(text) } : null;
}

const pretty = (text: string) =>
    text
        .trim()
        .replace(/\s*\*\s*/g, "·")
        .replace(/\^(-?\d+)/g, (_, power: string) => superscript(Number(power)));

// --- showing ------------------------------------------------------------------------------------------------------

export type UnitSystem = "SI" | "US";
const SHOWN: Record<UnitSystem, string[]> = {
    SI: ["mm", "mm²", "mm³", "kg", "s", "°C", "N", "MPa", "N·m", "W", "Hz", "g/cm³", "m/s", "m/s²", "N/mm", "mm⁴"],
    US: [
        "in",
        "in²",
        "in³",
        "lbm",
        "s",
        "°F",
        "lbf",
        "psi",
        "lbf·in",
        "hp",
        "Hz",
        "lbm/in³",
        "ft/s",
        "ft/s²",
        "lbf/in",
        "in⁴",
    ],
};

/** The unit a quantity is shown in when nothing says otherwise. */
export function defaultUnit(dims: Dims, system: UnitSystem): Unit {
    if (sameDims(dims, NONE)) return { symbol: "", scale: 1, dims };
    for (const symbol of [...SHOWN[system], ...SHOWN.SI]) {
        const unit = parseUnit(symbol);
        if (unit && sameDims(unit.dims, dims)) return unit;
    }
    return { symbol: baseUnits(dims), scale: 1, dims };
}

export const toUnit = (quantity: Quantity, unit: Unit): number => (quantity.value - (unit.offset ?? 0)) / unit.scale;
export const fromUnit = (value: number, unit: Unit): Quantity => ({
    value: value * unit.scale + (unit.offset ?? 0),
    dims: unit.dims,
});

/** A number to `digits` significant figures, without the noise of floating point, and in powers of ten only where it'd
 * be long. */
export function formatNumber(value: number, digits = 4): string {
    if (!Number.isFinite(value)) return Number.isNaN(value) ? "not a number" : value > 0 ? "∞" : "−∞";
    if (value === 0) return "0";
    const size = Math.abs(value);
    if (size >= 1e7 || size < 1e-4) {
        const [mantissa, power] = value.toExponential(digits - 1).split("e");
        return `${Number(mantissa)}×10${superscript(Number(power))}`.replace("-", "−");
    }
    const kept = size >= 10 ** digits ? Math.round(value) : Number(value.toPrecision(digits));
    return kept.toLocaleString("en-US", { maximumFractionDigits: 12 }).replace("-", "−");
}

export function formatQuantity(quantity: Quantity, unit: Unit, digits = 4): string {
    const number = formatNumber(toUnit(quantity, unit), digits);
    return unit.symbol ? `${number}${unit.symbol === "%" ? "" : " "}${unit.symbol}` : number;
}
