// Piper's units. A value with a unit (a MAWP, a diameter, a thrust) is kept as one number in SI (Pa, m, N...) and
// shown in the diagram's unit setup, so changing the setup changes what everything reads, the parts list and the
// exports too, and nothing is lost to rounding on the way back. People type the number; the unit is beside it.
//
// A setup is one of the unit systems the way engineering software has them (Metric (mm, kg, N, s, mV, mA), U.S.
// Customary (in, lbm, lbf, °F, s, V, A)...), the angle, rotational velocity, and temperature it uses, and the units
// a person has set for single quantities, say pressure in bar while the rest is in millimeters.

/** What a value measures. Each is kept in one SI unit (CANONICAL). */
export type Dimension =
    | "length"
    | "area"
    | "volume"
    | "mass"
    | "force"
    | "pressure"
    | "flow" // volume per time
    | "massFlow"
    | "power"
    | "voltage"
    | "temperature"
    | "flowCoef" // a valve's Cv (US) or Kv (metric), kept as its Cv
    | "percent"
    | "micron" // a filter's rating: always in microns
    | "angle"
    | "speed"; // rotational

export interface Unit {
    label: string;
    toSI: (value: number) => number;
    fromSI: (value: number) => number;
}

const linear = (label: string, scale: number): Unit => ({
    label,
    toSI: (value) => value * scale,
    fromSI: (value) => value / scale,
});

const IN = 0.0254;
const FT = 0.3048;
const GAL = 0.003785411784;
const LBF = 4.4482216152605;
const LBM = 0.45359237;
const PSI = 6894.757293168;
const KV_PER_CV = (GAL / 60 / Math.sqrt(PSI)) * 3600 * Math.sqrt(1e5); // m³/h per √bar, from gpm per √psi

/** Every unit a dimension can be shown in, the first being the one its SI value is in. */
export const UNITS: Record<Dimension, Unit[]> = {
    length: [
        linear("m", 1),
        linear("cm", 0.01),
        linear("mm", 0.001),
        linear("µm", 1e-6),
        linear("ft", FT),
        linear("in", IN),
    ],
    area: [
        linear("m²", 1),
        linear("cm²", 1e-4),
        linear("mm²", 1e-6),
        linear("µm²", 1e-12),
        linear("ft²", FT * FT),
        linear("in²", IN * IN),
    ],
    volume: [
        linear("m³", 1),
        linear("L", 1e-3),
        linear("mL", 1e-6),
        linear("cm³", 1e-6),
        linear("mm³", 1e-9),
        linear("gal", GAL),
        linear("ft³", FT ** 3),
        linear("in³", IN ** 3),
    ],
    mass: [linear("kg", 1), linear("g", 1e-3), linear("t", 1000), linear("dat", 10000), linear("lbm", LBM)],
    force: [linear("N", 1), linear("dyne", 1e-5), linear("kN", 1000), linear("µN", 1e-6), linear("lbf", LBF)],
    pressure: [
        linear("Pa", 1),
        linear("kPa", 1e3),
        linear("MPa", 1e6),
        linear("bar", 1e5),
        linear("psi", PSI),
        linear("atm", 101325),
    ],
    flow: [
        linear("m³/s", 1),
        linear("L/s", 1e-3),
        linear("L/min", 1e-3 / 60),
        linear("m³/h", 1 / 3600),
        linear("gpm", GAL / 60),
        linear("ft³/s", FT ** 3),
    ],
    massFlow: [
        linear("kg/s", 1),
        linear("g/s", 1e-3),
        linear("kg/min", 1 / 60),
        linear("lbm/s", LBM),
        linear("lbm/min", LBM / 60),
    ],
    power: [linear("W", 1), linear("mW", 1e-3), linear("kW", 1e3), linear("hp", 745.69987158227)],
    voltage: [linear("V", 1), linear("mV", 1e-3)],
    temperature: [
        linear("K", 1),
        { label: "°C", toSI: (value) => value + 273.15, fromSI: (value) => value - 273.15 },
        { label: "°F", toSI: (value) => ((value + 459.67) * 5) / 9, fromSI: (value) => (value * 9) / 5 - 459.67 },
    ],
    flowCoef: [linear("Cv", 1), linear("Kv", 1 / KV_PER_CV)],
    percent: [linear("%", 1)],
    micron: [linear("µm", 1)],
    angle: [linear("rad", 1), linear("°", Math.PI / 180)],
    speed: [linear("rad/s", 1), linear("RPM", (2 * Math.PI) / 60)],
};

/** What each dimension is called, for the unit menu's own list. */
export const DIMENSION_NAMES: Partial<Record<Dimension, string>> = {
    length: "Length",
    area: "Area",
    volume: "Volume",
    mass: "Mass",
    force: "Force",
    pressure: "Pressure",
    flow: "Flow",
    massFlow: "Mass flow",
    power: "Power",
    voltage: "Voltage",
    temperature: "Temperature",
    flowCoef: "Flow coefficient",
};

/** The dimensions a person can set a unit of by themselves, in the menu's order. */
export const SETTABLE: Dimension[] = [
    "pressure",
    "length",
    "area",
    "volume",
    "force",
    "flow",
    "massFlow",
    "power",
    "voltage",
    "temperature",
    "flowCoef",
];

export interface UnitSystem {
    id: string;
    label: string; // as the menu says it: "Metric (mm, kg, N, s, mV, mA)"
    family: "metric" | "us";
    units: Partial<Record<Dimension, string>>; // the unit of each dimension, by label
}

const METRIC_PRACTICE: Partial<Record<Dimension, string>> = { volume: "L", flow: "L/min", power: "kW", flowCoef: "Kv" };
const US_PRACTICE: Partial<Record<Dimension, string>> = {
    pressure: "psi",
    volume: "gal",
    flow: "gpm",
    power: "hp",
    flowCoef: "Cv",
    temperature: "°F",
    force: "lbf",
    mass: "lbm",
    massFlow: "lbm/s",
};

const metric = (
    id: string,
    label: string,
    length: string,
    mass: string,
    force: string,
    voltage: string,
    pressure: string,
): UnitSystem => ({
    id,
    label,
    family: "metric",
    units: {
        ...METRIC_PRACTICE,
        length,
        area: `${length}²`,
        mass,
        force,
        voltage,
        pressure,
        massFlow: mass === "g" ? "g/s" : "kg/s",
    },
});

/** The unit systems, the way engineering software lists them: what each is in, by length, mass, force, time... */
export const SYSTEMS: UnitSystem[] = [
    metric("metric-m", "Metric (m, kg, N, s, V, A)", "m", "kg", "N", "V", "bar"),
    metric("metric-cm", "Metric (cm, g, dyne, s, V, A)", "cm", "g", "dyne", "V", "bar"),
    metric("metric-mm", "Metric (mm, kg, N, s, mV, mA)", "mm", "kg", "N", "mV", "MPa"),
    metric("metric-mm-t", "Metric (mm, t, N, s, mV, mA)", "mm", "t", "N", "mV", "MPa"),
    metric("metric-mm-dat", "Metric (mm, dat, N, s, mV, mA)", "mm", "dat", "N", "mV", "MPa"),
    metric("metric-mm-kn", "Metric (mm, kg, kN, ms, mV, mA)", "mm", "kg", "kN", "mV", "MPa"),
    metric("metric-mm-g", "Metric (mm, g, N, ms, V, A)", "mm", "g", "N", "V", "MPa"),
    metric("metric-um", "Metric (µm, kg, µN, s, V, mA)", "µm", "kg", "µN", "V", "MPa"),
    {
        id: "us-ft",
        label: "U.S. Customary (ft, lbm, lbf, °F, s, V, A)",
        family: "us",
        units: { ...US_PRACTICE, length: "ft", area: "ft²", voltage: "V" },
    },
    {
        id: "us-in",
        label: "U.S. Customary (in, lbm, lbf, °F, s, V, A)",
        family: "us",
        units: { ...US_PRACTICE, length: "in", area: "in²", voltage: "V" },
    },
];

export interface UnitSetup {
    system: string; // a system's id
    angle: "deg" | "rad";
    speed: "rad/s" | "rpm";
    temperature: "C" | "K"; // for metric systems: a U.S. one is in °F
    overrides: Partial<Record<Dimension, string>>; // a unit set for one dimension, by label
}

export const STANDARD_SETUP: UnitSetup = {
    system: "us-in",
    angle: "deg",
    speed: "rad/s",
    temperature: "C",
    overrides: {},
};

const systemOf = (setup: UnitSetup): UnitSystem => SYSTEMS.find((system) => system.id === setup.system) ?? SYSTEMS[9]!;

/** The unit a dimension is shown in under a setup: one set for it, else its system's. */
export function unitOf(dimension: Dimension, setup: UnitSetup = STANDARD_SETUP): Unit {
    const choices = UNITS[dimension];
    const named = (label: string | undefined) => choices.find((unit) => unit.label === label);
    const system = systemOf(setup);
    if (dimension === "angle") {
        return named(setup.angle === "rad" ? "rad" : "°")!;
    }
    if (dimension === "speed") {
        return named(setup.speed === "rpm" ? "RPM" : "rad/s")!;
    }
    if (dimension === "temperature" && !setup.overrides.temperature) {
        return named(system.family === "us" ? "°F" : setup.temperature === "K" ? "K" : "°C")!;
    }
    return named(setup.overrides[dimension]) ?? named(system.units[dimension]) ?? choices[0]!;
}

/** Reads a setup that was saved (or typed into a URL, or sent by anyone): what can't be read is left out. */
export function readSetup(value: unknown): UnitSetup | undefined {
    if (typeof value !== "object" || value === null) {
        return undefined;
    }
    const found = value as Record<string, unknown>;
    if (!SYSTEMS.some((system) => system.id === found.system)) {
        return undefined;
    }
    const overrides: Partial<Record<Dimension, string>> = {};
    if (typeof found.overrides === "object" && found.overrides !== null) {
        for (const [key, label] of Object.entries(found.overrides)) {
            const dimension = key as Dimension;
            if (SETTABLE.includes(dimension) && UNITS[dimension].some((unit) => unit.label === label)) {
                overrides[dimension] = label as string;
            }
        }
    }
    return {
        system: found.system as string,
        angle: found.angle === "rad" ? "rad" : "deg",
        speed: found.speed === "rpm" ? "rpm" : "rad/s",
        temperature: found.temperature === "K" ? "K" : "C",
        overrides,
    };
}

export const sameSetup = (a: UnitSetup, b: UnitSetup): boolean => JSON.stringify(a) === JSON.stringify(b);

// --- numbers ------------------------------------------------------------------------------------------------------

/** A number as people write it: 12, 0.062, .5, -3, 1e-3, or a fraction (1/8, 1 1/4); null if it isn't one. */
export function parseNumber(text: string): number | null {
    const typed = text.trim().replace(/,/g, "");
    const mixed = /^(-?\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(typed);
    if (mixed) {
        const [whole, top, bottom] = [Number(mixed[1]), Number(mixed[2]), Number(mixed[3])];
        return bottom > 0 ? Math.sign(whole || 1) * (Math.abs(whole) + top / bottom) : null;
    }
    const fraction = /^(-?\d+)\s*\/\s*(\d+)$/.exec(typed);
    if (fraction) {
        return Number(fraction[2]) > 0 ? Number(fraction[1]) / Number(fraction[2]) : null;
    }
    if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(typed)) {
        return null;
    }
    return Number(typed);
}

/** A number to read: six significant digits, without trailing zeros. */
export function formatNumber(value: number): string {
    if (!Number.isFinite(value)) {
        return "";
    }
    if (value === 0) {
        return "0";
    }
    const size = Math.abs(value);
    if (size >= 1e9 || size < 1e-4) {
        return value.toExponential(5).replace(/\.?0+e/, "e");
    }
    return String(Number(value.toPrecision(6)));
}

/** An SI value as it's kept: twelve digits, so a conversion's rounding doesn't show. */
export const keep = (value: number): string => String(Number(value.toPrecision(12)));

/** Whether a property is a kept number (the SI value of a quantity), not text that was written before there were units. */
export const isKept = (value: string): boolean => /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(value.trim());

/** What a person typed (in the setup's unit) as the value to keep, or null if it isn't a number. */
export function keepTyped(text: string, dimension: Dimension, setup: UnitSetup): string | null {
    const number = parseNumber(text);
    return number === null ? null : keep(unitOf(dimension, setup).toSI(number));
}

/** A kept value as the number people read, in the setup's unit; null if what's there isn't a kept number. */
export function shownNumber(value: string, dimension: Dimension, setup: UnitSetup): string | null {
    return isKept(value) ? formatNumber(unitOf(dimension, setup).fromSI(Number(value))) : null;
}

/** A kept value with its unit, as the drawing, the parts list, and the exports write it: "207 bar"; "%" and the
 * like with no space. Text that isn't a kept number (from before units, and not readable) is written as it is. */
export function quantityText(value: string, dimension: Dimension, setup: UnitSetup): string {
    const number = shownNumber(value, dimension, setup);
    if (number === null) {
        return value;
    }
    const label = unitOf(dimension, setup).label;
    return `${number}${label === "%" || label === "°" ? "" : " "}${label}`;
}

// --- text from before there were units ----------------------------------------------------------------------------

const ALIASES: [RegExp, Dimension, string][] = [
    [/^(psi[agd]?|lbf\/in²|lbf\/in2)$/, "pressure", "psi"],
    [/^bar[agd]?$/, "pressure", "bar"],
    [/^kpa[agd]?$/, "pressure", "kPa"],
    [/^mpa[agd]?$/, "pressure", "MPa"],
    [/^pa[agd]?$/, "pressure", "Pa"],
    [/^atm$/, "pressure", "atm"],
    [/^(in|inch|inches|")$/, "length", "in"],
    [/^(ft|foot|feet|')$/, "length", "ft"],
    [/^mm$/, "length", "mm"],
    [/^cm$/, "length", "cm"],
    [/^m$/, "length", "m"],
    [/^(µm|μm|um|micron|microns)$/, "length", "µm"],
    [/^(in²|in2|sq\.? ?in)$/, "area", "in²"],
    [/^mm²|^mm2$/, "area", "mm²"],
    [/^cm²|^cm2$/, "area", "cm²"],
    [/^m²|^m2$/, "area", "m²"],
    [/^(l|liter|liters|litre|litres)$/, "volume", "L"],
    [/^ml$/, "volume", "mL"],
    [/^(gal|gallon|gallons)$/, "volume", "gal"],
    [/^(in³|in3|cu\.? ?in)$/, "volume", "in³"],
    [/^(ft³|ft3|cu\.? ?ft)$/, "volume", "ft³"],
    [/^(m³|m3)$/, "volume", "m³"],
    [/^(cm³|cm3|cc)$/, "volume", "cm³"],
    [/^lbf$/, "force", "lbf"],
    [/^kn$/, "force", "kN"],
    [/^n$/, "force", "N"],
    [/^gpm$/, "flow", "gpm"],
    [/^(l\/min|lpm)$/, "flow", "L/min"],
    [/^l\/s$/, "flow", "L/s"],
    [/^m³\/h|^m3\/h$/, "flow", "m³/h"],
    [/^lbm\/s$/, "massFlow", "lbm/s"],
    [/^kg\/s$/, "massFlow", "kg/s"],
    [/^g\/s$/, "massFlow", "g/s"],
    [/^kw$/, "power", "kW"],
    [/^w$/, "power", "W"],
    [/^hp$/, "power", "hp"],
    [/^v$/, "voltage", "V"],
    [/^mv$/, "voltage", "mV"],
    [/^(°c|c|celsius)$/, "temperature", "°C"],
    [/^(°f|f|fahrenheit)$/, "temperature", "°F"],
    [/^(k|kelvin)$/, "temperature", "K"],
    [/^%$/, "percent", "%"],
];

/** What an unfamiliar unit written before there were units is: the dimension it is, and its unit; null if unknown. */
function aliasOf(word: string): { dimension: Dimension; unit: Unit } | null {
    const lower = word.trim().toLowerCase();
    for (const [pattern, dimension, label] of ALIASES) {
        if (pattern.test(lower)) {
            return { dimension, unit: UNITS[dimension].find((unit) => unit.label === label)! };
        }
    }
    return null;
}

/** What a field's value was written in when it was written without a unit: what the team's examples used. */
const BARE: Partial<Record<Dimension, string>> = {
    pressure: "psi",
    length: "in",
    area: "in²",
    volume: "L",
    force: "lbf",
    flow: "gpm",
    massFlow: "lbm/s",
    power: "kW",
    voltage: "V",
    temperature: "°C",
    flowCoef: "Cv",
    percent: "%",
    micron: "µm",
};

/**
 * A value written before there were units ("500 psi", "0.062 in", "1/8 in", "2 gpm") as the number to keep, for a field
 * of this dimension; a number alone is in the unit the team's examples used. Null if it can't be read: a unit of
 * another dimension (psi for a length), words, or nothing.
 */
export function readOldValue(text: string, dimension: Dimension): string | null {
    const found =
        /^\s*(-?(?:\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(.*?)\s*\.?\s*$/i.exec(text);
    if (!found) {
        return null;
    }
    const number = parseNumber(found[1]!);
    if (number === null) {
        return null;
    }
    const word = found[2]!;
    if (word === "") {
        const bare = UNITS[dimension].find((unit) => unit.label === BARE[dimension]);
        return bare ? keep(bare.toSI(number)) : null;
    }
    const alias = aliasOf(word);
    if (!alias) {
        return null;
    }
    if (alias.dimension !== dimension) {
        // A filter's rating is written in µm, which reads as a length; it's kept in µm.
        return dimension === "micron" && alias.unit.label === "µm" ? keep(number) : null;
    }
    return keep(alias.unit.toSI(number));
}

/** Two values written as a range ("0-1000 psi", "0.5-4.5 V", "-200 to 1300 °C"): their kept numbers; null if it isn't one. */
export function readOldRange(text: string, dimension: Dimension): [string, string] | null {
    const found = /^\s*(-?[\d.]+)\s*(?:-|–|—|to)\s*(-?[\d.]+)\s*(.*?)\s*$/i.exec(text);
    if (!found) {
        return null;
    }
    const unit = found[3]!;
    const low = readOldValue(`${found[1]} ${unit}`, dimension);
    const high = readOldValue(`${found[2]} ${unit}`, dimension);
    return low !== null && high !== null ? [low, high] : null;
}
