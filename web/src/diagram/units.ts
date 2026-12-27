// A diagram's units: Piper's, and FullFlow's to come. A value with a unit (a MAWP, a diameter, a thrust) is kept as one
// number in SI (Pa, m, N...) and shown in the diagram's unit setup, so changing the setup changes what everything
// reads, the parts list, the simulation, and the exports too, and nothing is lost to rounding on the way back. People
// type the number; the unit is beside it.
//
// A setup is a unit for each thing Piper measures (length, mass, force, pressure...), each chosen on its own in the
// unit menu. What's always in one unit (a filter's microns, a percentage, a load cell's mV/V) isn't chosen.

/** What a value measures. Each is kept in one SI unit, the first of its UNITS. */
export type Dimension =
    | "length"
    | "area"
    | "volume"
    | "mass"
    | "force"
    | "pressure"
    | "temperature"
    | "flow" // volume per time
    | "massFlow"
    | "power"
    | "voltage"
    | "current"
    | "flowCoef" // a valve's Cv or Kv, kept as its Cv
    | "density"
    | "specificHeat"
    | "conductance" // thermal: heat per time per degree
    | "heatTransfer" // heat per time per area per degree: a convection coefficient (FullFlow's)
    | "percent"
    | "micron" // a filter's rating: always in microns
    | "ratio"; // a ratiometric output, a load cell's: always in mV/V

export interface Unit {
    label: string; // what the unit menu calls it, and what a setup saves
    symbol?: string; // what's written beside a value, where that isn't its label: a Cv's gpm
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
const BTU = 1055.05585262;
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
    area: [linear("m²", 1), linear("cm²", 1e-4), linear("mm²", 1e-6), linear("ft²", FT * FT), linear("in²", IN * IN)],
    volume: [
        linear("m³", 1),
        linear("L", 1e-3),
        linear("mL", 1e-6),
        linear("cm³", 1e-6),
        linear("gal", GAL),
        linear("ft³", FT ** 3),
        linear("in³", IN ** 3),
    ],
    mass: [linear("kg", 1), linear("g", 1e-3), linear("t", 1000), linear("lbm", LBM), linear("oz", LBM / 16)],
    force: [linear("N", 1), linear("kN", 1000), linear("lbf", LBF), linear("kip", 1000 * LBF)],
    pressure: [
        linear("Pa", 1),
        linear("kPa", 1e3),
        linear("MPa", 1e6),
        linear("bar", 1e5),
        linear("psi", PSI),
        linear("ksi", 1000 * PSI),
        linear("atm", 101325),
    ],
    temperature: [
        linear("K", 1),
        { label: "°C", toSI: (value) => value + 273.15, fromSI: (value) => value - 273.15 },
        { label: "°F", toSI: (value) => ((value + 459.67) * 5) / 9, fromSI: (value) => (value * 9) / 5 - 459.67 },
        linear("°R", 5 / 9),
    ],
    flow: [
        linear("m³/s", 1),
        linear("L/s", 1e-3),
        linear("L/min", 1e-3 / 60),
        linear("m³/h", 1 / 3600),
        linear("gpm", GAL / 60),
        linear("ft³/s", FT ** 3),
        linear("ft³/min", FT ** 3 / 60),
    ],
    massFlow: [
        linear("kg/s", 1),
        linear("g/s", 1e-3),
        linear("kg/min", 1 / 60),
        linear("lbm/s", LBM),
        linear("lbm/min", LBM / 60),
    ],
    power: [linear("W", 1), linear("kW", 1e3), linear("hp", 745.69987158227), linear("BTU/hr", BTU / 3600)],
    voltage: [linear("V", 1), linear("mV", 1e-3)],
    current: [linear("A", 1), linear("mA", 1e-3)],
    // A Cv is in gpm (of water, at a 1 psi drop) and a Kv in m³/h (at 1 bar): what's beside the value; the field says
    // which it is, "Flow coefficient (Cv)".
    flowCoef: [
        { ...linear("Cv", 1), symbol: "gpm" },
        { ...linear("Kv", 1 / KV_PER_CV), symbol: "m³/h" },
    ],
    density: [
        linear("kg/m³", 1),
        linear("g/cm³", 1000),
        linear("kg/L", 1000),
        linear("lbm/ft³", LBM / FT ** 3),
        linear("lbm/in³", LBM / IN ** 3),
    ],
    specificHeat: [linear("J/kg·K", 1), linear("kJ/kg·K", 1000), linear("BTU/lbm·°F", (BTU / LBM) * (9 / 5))],
    conductance: [linear("W/K", 1), linear("BTU/hr·°F", (BTU / 3600) * (9 / 5))],
    heatTransfer: [
        linear("W/m²·K", 1),
        linear("kW/m²·K", 1000),
        linear("BTU/hr·ft²·°F", ((BTU / 3600) * (9 / 5)) / FT ** 2),
        linear("BTU/s·in²·°F", (BTU * (9 / 5)) / IN ** 2),
    ],
    percent: [linear("%", 1)],
    micron: [linear("µm", 1)],
    ratio: [linear("mV/V", 1)],
};

/** What each dimension that's chosen is called, in the unit menu's order: every one Piper keeps, but those with one
 * unit. */
export const DIMENSION_NAMES = {
    length: "Length",
    area: "Area",
    volume: "Volume",
    mass: "Mass",
    force: "Force",
    pressure: "Pressure",
    temperature: "Temperature",
    flow: "Flow",
    massFlow: "Mass flow",
    power: "Power",
    voltage: "Voltage",
    current: "Current",
    flowCoef: "Flow coefficient",
    density: "Density",
    specificHeat: "Specific heat",
    conductance: "Thermal conductance",
} as const;

export type Chosen = keyof typeof DIMENSION_NAMES;
export const CHOSEN = Object.keys(DIMENSION_NAMES) as Chosen[];

/** What FullFlow measures past what Piper does, in its unit menu alone. A setup from before one was chosen doesn't have it,
 * and shows it in the system its specific heat's in. */
export const FULLFLOW_NAMES = { heatTransfer: "Heat transfer coefficient" } as const;
export type FullFlows = keyof typeof FULLFLOW_NAMES;
const FULLFLOWS = Object.keys(FULLFLOW_NAMES) as FullFlows[];

/** The unit of each dimension, by label. */
export type UnitSetup = Record<Chosen, string> & Partial<Record<FullFlows, string>>;

/** What a diagram's in until it's given units of its own: the team's: inches, liters, psi, and kelvin. */
export const STANDARD_SETUP: UnitSetup = {
    length: "in",
    area: "in²",
    volume: "L",
    mass: "lbm",
    force: "lbf",
    pressure: "psi",
    temperature: "K",
    flow: "gpm",
    massFlow: "lbm/s",
    power: "kW",
    voltage: "V",
    current: "mA",
    flowCoef: "Cv",
    density: "lbm/ft³",
    specificHeat: "BTU/lbm·°F",
    conductance: "BTU/hr·°F",
};

/** Metric, in millimeters and bar: what a diagram whose simulation was in SI before units starts in. */
export const METRIC_SETUP: UnitSetup = {
    length: "mm",
    area: "mm²",
    volume: "L",
    mass: "kg",
    force: "N",
    pressure: "bar",
    temperature: "K",
    flow: "L/min",
    massFlow: "kg/s",
    power: "kW",
    voltage: "V",
    current: "mA",
    flowCoef: "Kv",
    density: "kg/m³",
    specificHeat: "J/kg·K",
    conductance: "W/K",
};

/** The unit a dimension is shown in under a setup. */
export function unitOf(dimension: Dimension, setup: UnitSetup = STANDARD_SETUP): Unit {
    const choices = UNITS[dimension];
    const usual =
        dimension !== "heatTransfer"
            ? STANDARD_SETUP[dimension as Chosen]
            : setup.specificHeat.startsWith("BTU")
              ? "BTU/hr·ft²·°F"
              : "W/m²·K";
    const label = (setup as Partial<Record<Dimension, string>>)[dimension] ?? usual;
    return choices.find((unit) => unit.label === label) ?? choices[0]!;
}

/** What's written beside a value in a unit: "psi"; a Cv's "gpm". */
export const symbolOf = (unit: Unit): string => unit.symbol ?? unit.label;

/** A field's name under a setup: where its unit's written as something else, which it is, "Flow coefficient (Cv)". */
export function labelIn(label: string, dimension: Dimension | undefined, setup: UnitSetup): string {
    const unit = dimension ? unitOf(dimension, setup) : undefined;
    return unit?.symbol ? `${label} (${unit.label})` : label;
}

/** Reads a setup that was saved (or sent by anyone): a unit that can't be read is the standard one. */
export function readSetup(value: unknown): UnitSetup | undefined {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return undefined;
    }
    const found = value as Record<string, unknown>;
    const setup: UnitSetup = { ...STANDARD_SETUP };
    for (const dimension of [...CHOSEN, ...FULLFLOWS]) {
        const label = found[dimension];
        if (typeof label === "string" && UNITS[dimension].some((unit) => unit.label === label)) {
            setup[dimension] = label;
        }
    }
    return setup;
}

export const sameSetup = (a: UnitSetup, b: UnitSetup): boolean =>
    CHOSEN.every((dimension) => unitOf(dimension, a).label === unitOf(dimension, b).label);

/** The setup in a line, as the unit menu's button says it: its length, mass, force, pressure, temperature, voltage, and
 * current, "(in, lbm, lbf, psi, °F, V, mA)". */
export const setupText = (setup: UnitSetup, dimensions: readonly Chosen[] = SUMMARY): string =>
    `(${dimensions.map((dimension) => unitOf(dimension, setup).label).join(", ")})`;
const SUMMARY: Chosen[] = ["length", "mass", "force", "pressure", "temperature", "voltage", "current"];

/** Whether a setup's pressures are in U.S. units: what a simulation tells the server it's shown in. */
export const isCustomary = (setup: UnitSetup): boolean => ["psi", "ksi"].includes(unitOf("pressure", setup).label);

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
    const label = symbolOf(unitOf(dimension, setup));
    return `${number}${label === "%" ? "" : " "}${label}`;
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
    [/^(kg|kgs|kilograms?)$/, "mass", "kg"],
    [/^(g|grams?)$/, "mass", "g"],
    [/^(lb|lbs|lbm|pounds?)$/, "mass", "lbm"],
    [/^(oz|ounces?)$/, "mass", "oz"],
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
    [/^a$/, "current", "A"],
    [/^ma$/, "current", "mA"],
    [/^mv\/v$/, "ratio", "mV/V"],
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
    current: "mA",
    temperature: "°C",
    flowCoef: "Cv",
    mass: "lbm", // in US units; a diagram whose simulation was in SI wrote kilograms (upgrade.ts)
    percent: "%",
    micron: "µm",
    ratio: "mV/V",
};

/**
 * A value written before there were units ("500 psi", "0.062 in", "1/8 in", "2 gpm") as the number to keep, for a field
 * of this dimension; a number alone is in the unit the team's examples used. Null if it can't be read: a unit of
 * another dimension (psi for a length), words, or nothing.
 */
export function readOldValue(text: string, dimension: Dimension, bareUnit?: string): string | null {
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
        const bare = UNITS[dimension].find((unit) => unit.label === (bareUnit ?? BARE[dimension]));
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
