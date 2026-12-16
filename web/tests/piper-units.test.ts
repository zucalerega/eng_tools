import { expect, test } from "vitest";
import { documentOf, emptyDrawing, pageOf, readDocument, type Document, type Drawing } from "../src/piper/drawing";
import { addPart, connect } from "../src/piper/edit";
import { keptAcross, partLabel, readValue } from "../src/piper/labels";
import { presetOf } from "../src/piper/library/index";
import { tubingOf, totalsOf } from "../src/piper/lists";
import { partsList, partsOf } from "../src/piper/parts";
import {
    formatNumber,
    keepTyped,
    labelIn,
    parseNumber,
    quantityText,
    readOldRange,
    readOldValue,
    readSetup,
    shownNumber,
    METRIC_SETUP,
    setupText,
    STANDARD_SETUP,
    unitOf,
    UNITS,
    type UnitSetup,
} from "../src/diagram/units";
import { unreadValues, upgradeUnits } from "../src/piper/upgrade";
import { fromDisplay, readingFor, siToDisplayLinear, toDisplay, unitOf as simUnitOf } from "../src/piper/sim/units";
import { withUnits } from "../src/piper/unitView";

// Values with units are kept as numbers in SI and shown in the diagram's unit setup (units.ts); drawings from before
// that have them as text with their units, and are read into numbers as they're opened (upgrade.ts).

const US = STANDARD_SETUP;
const MM: UnitSetup = { ...METRIC_SETUP, pressure: "MPa", temperature: "°C" };
const M: UnitSetup = { ...METRIC_SETUP, length: "m", area: "m²", temperature: "°C" };

/** A drawing as one from before units has it: its parts with these properties, in text, as they were written. */
function old(parts: { preset: string; props: Record<string, string>; shown?: string[] }[]): Document {
    let drawing: Drawing = emptyDrawing();
    parts.forEach((entry, at) => {
        const added = addPart(drawing, presetOf(entry.preset)!, { x: at * 200, y: 0 });
        drawing = {
            ...added.drawing,
            parts: added.drawing.parts.map((part) =>
                part.id === added.id
                    ? { ...part, props: { ...part.props, ...entry.props }, shown: entry.shown ?? part.shown }
                    : part,
            ),
        };
    });
    return upgradeUnits({ ...documentOf(drawing), format: 8 });
}

test("a number is typed in the unit shown, kept in SI, and read back the same in any setup", () => {
    const kept = keepTyped("500", "pressure", US)!;
    expect(Number(kept)).toBeCloseTo(3447378.6466, 3);
    expect(shownNumber(kept, "pressure", US)).toBe("500");
    expect(shownNumber(kept, "pressure", M)).toBe("34.4738");
    expect(shownNumber(kept, "pressure", MM)).toBe("3.44738");
    expect(quantityText(kept, "pressure", MM)).toBe("3.44738 MPa");
    // Round trips don't drift: back and forth through every unit of length.
    let value = keepTyped("0.062", "length", US)!;
    for (const unit of UNITS.length) {
        const setup = { ...US, length: unit.label };
        value = keepTyped(shownNumber(value, "length", setup)!, "length", setup)!;
    }
    expect(shownNumber(value, "length", US)).toBe("0.062");
});

test("each quantity has its own unit, chosen apart from the rest; temperature converts with an offset", () => {
    expect(unitOf("pressure", MM).label).toBe("MPa");
    expect(unitOf("pressure", { ...MM, pressure: "bar" }).label).toBe("bar");
    expect(unitOf("length", { ...MM, pressure: "bar" }).label).toBe("mm");
    expect(unitOf("temperature", US).label).toBe("K");
    expect(unitOf("current", US).label).toBe("mA");
    // What's always in one unit isn't chosen: a filter's microns, a load cell's mV/V.
    expect([unitOf("micron", MM).label, unitOf("ratio", US).label, unitOf("percent", MM).label]).toEqual([
        "µm",
        "mV/V",
        "%",
    ]);
    // 100 °C is 212 °F, and 373.15 K.
    const kept = keepTyped("100", "temperature", MM)!;
    expect(shownNumber(kept, "temperature", { ...US, temperature: "°F" })).toBe("212");
    expect(shownNumber(kept, "temperature", { ...MM, temperature: "K" })).toBe("373.15");
    // The menu's button says the setup the way engineering software does.
    expect(setupText(US)).toBe("(in, lbm, lbf, psi, K, V, mA)");
    expect(setupText(MM)).toBe("(mm, kg, N, MPa, °C, V, mA)");
});

test("numbers are read the way people write them", () => {
    expect([parseNumber("12"), parseNumber(".5"), parseNumber("1/8"), parseNumber("1 1/4"), parseNumber("-3")]).toEqual(
        [12, 0.5, 0.125, 1.25, -3],
    );
    expect([parseNumber("abc"), parseNumber("1/0"), parseNumber("")]).toEqual([null, null, null]);
    expect(formatNumber(0.0620000000001)).toBe("0.062");
    expect(formatNumber(2.5e-7)).toBe("2.5e-7");
});

test("values written with their units are read as the quantity they are, and nothing else", () => {
    const psi = (text: string) => shownNumber(readOldValue(text, "pressure")!, "pressure", US);
    expect([psi("500 psi"), psi("500 psig"), psi("500")]).toEqual(["500", "500", "500"]);
    expect(shownNumber(readOldValue("34.5 bar", "pressure")!, "pressure", US)).toBe("500.38");
    expect(shownNumber(readOldValue("1/8 in", "length")!, "length", MM)).toBe("3.175");
    expect(shownNumber(readOldValue('0.5"', "length")!, "length", MM)).toBe("12.7");
    expect(readOldValue("500 psi", "length")).toBeNull(); // a pressure in a length's field is unreadable, not converted
    expect(readOldValue("a lot", "pressure")).toBeNull();
    expect(readOldValue("10 µm", "micron")).toBe("10");
    expect(readOldRange("0-1000 psi", "pressure")!.map((end) => shownNumber(end, "pressure", US))).toEqual([
        "0",
        "1000",
    ]);
    expect(readOldRange("-200 to 1300 °C", "temperature")!.map((end) => shownNumber(end, "temperature", MM))).toEqual([
        "-200",
        "1300",
    ]);
});

test("a drawing from before units is read into numbers, its compound values split into fields", () => {
    const document = old([
        {
            preset: "pressure-transducer",
            props: { type: "pressure", range: "0-1000 psi", output: "0.5-4.5 V", mawp: "3000 psi" },
            shown: ["range", "output", "mawp"],
        },
        { preset: "thermocouple", props: { type: "temperature", probe: "1/8 in × 6 in", range: "0-1000 °F" } },
        { preset: "orifice", props: { diameter: "0.062 in" } },
        { preset: "filter", props: { rating: "10 µm" } },
        { preset: "tank", props: { volume: "10 L", meop: "750 psi" } },
        { preset: "engine", props: { thrust: "500 lbf", stiffness: "20 %", fuelCda: "0.012 in²" } },
        { preset: "pressure-transducer", props: { type: "pressure", output: "4-20 mA" } },
        { preset: "pressure-transducer", props: { type: "force", output: "2 mV/V" } },
        { preset: "pressure-transducer", props: { type: "flow", output: "4-20 mA" } },
    ]);
    expect(document.format).toBe(9);
    const [pt, tc, orifice, filter, tank, engine, loop, cell, meter] = document.pages[0]!.parts;
    // The range is its two ends, and so is its output; what's shown of each is both.
    expect(pt!.props.range).toBeUndefined();
    expect(shownNumber(pt!.props.rangeHigh!, "pressure", US)).toBe("1000");
    expect(shownNumber(pt!.props.rangeLow!, "pressure", US)).toBe("0");
    expect(pt!.shown).toEqual(["rangeLow", "rangeHigh", "outputLow", "outputHigh", "mawp"]);
    expect(pt!.props).toMatchObject({ outputLow: "0.5", outputHigh: "4.5" });
    expect(pt!.props.output).toBeUndefined();
    expect(pt!.props.signal).toBeUndefined(); // a voltage, as a transducer's usually is
    // An output in another signal than its kind's usual one says so; a load cell's mV/V is from zero.
    expect(loop!.props).toMatchObject({ signal: "current", outputLow: "0.004", outputHigh: "0.02" });
    expect(shownNumber(loop!.props.outputHigh!, "current", US)).toBe("20");
    expect(cell!.props).toMatchObject({ outputLow: "0", outputHigh: "2" });
    expect(meter!.props.signal).toBeUndefined();
    expect(shownNumber(tc!.props.probeDiameter!, "length", MM)).toBe("3.175");
    expect(shownNumber(tc!.props.probeLength!, "length", MM)).toBe("152.4");
    expect(shownNumber(tc!.props.rangeHigh!, "temperature", M)).toBe("537.778");
    expect(shownNumber(orifice!.props.diameter!, "length", MM)).toBe("1.5748");
    expect(filter!.props.rating).toBe("10");
    expect(shownNumber(tank!.props.volume!, "volume", M)).toBe("10");
    expect(shownNumber(tank!.props.meop!, "pressure", US)).toBe("750");
    expect(shownNumber(engine!.props.thrust!, "force", M)).toBe("2224.11");
    expect(engine!.props.stiffness).toBe("20");
    expect(shownNumber(engine!.props.fuelCda!, "area", MM)).toBe("7.74192");
    expect(unreadValues(document)).toEqual([]);
});

test("what can't be read as a number stays as it was written, and is listed to be fixed", () => {
    const document = old([
        { preset: "orifice", props: { diameter: "about 1/16" } },
        { preset: "ball-valve", props: { mawp: "3000 mm" } },
    ]);
    const [orifice, valve] = document.pages[0]!.parts;
    expect(orifice!.props.diameter).toBe("about 1/16");
    expect(valve!.props.mawp).toBe("3000 mm");
    expect(unreadValues(document).map((each) => each.text)).toEqual(["about 1/16", "3000 mm"]);
    // It's shown as written, not converted.
    expect(readValue(pageOf(document, 0), [], "diameter", "about 1/16")).toBe("diameter about 1/16");
});

test("a document already in numbers is left as it is, and opening one twice changes nothing", () => {
    const document = old([{ preset: "relief-valve", props: { set: "500 psi" } }]);
    expect(upgradeUnits(document)).toBe(document);
    const again = upgradeUnits(readDocument(JSON.parse(JSON.stringify(document))));
    expect(again.pages[0]!.parts[0]!.props.set).toBe(document.pages[0]!.parts[0]!.props.set);
});

test("what's drawn, listed, and exported is in the units the diagram is shown in, and changes with them", () => {
    const document = old([
        {
            preset: "pressure-transducer",
            props: { type: "pressure", range: "0-1000 psi", mawp: "3000 psi" },
            shown: ["range", "mawp"],
        },
    ]);
    const label = (setup: UnitSetup) => partLabel(pageOf(withUnits(document, setup), 0), document.pages[0]!.parts[0]!);
    expect(label(US).map((row) => row.text)).toEqual(["PT-1", "0–1000 psi", "MAWP 3000 psi"]);
    expect(label(MM).map((row) => row.text)).toEqual(["PT-1", "0–6.89476 MPa", "MAWP 20.6843 MPa"]);
    expect(label({ ...MM, pressure: "bar" }).map((row) => row.text)).toEqual([
        "PT-1",
        "0–68.9476 bar",
        "MAWP 206.843 bar",
    ]);
    // The parts list and its CSV: every value in the units, the units with them.
    const rows = partsOf(withUnits(document, MM));
    expect(rows[0]!.cells.mawp).toBe("20.6843 MPa");
    expect(rows[0]!.cells.rangeHigh).toBe("6.89476 MPa");
    expect(partsList(withUnits(document, US))).toContain("3000 psi");
    expect(partsList(withUnits(document, MM))).not.toContain("psi");
});

test("tubing's wall and length are in the units too, and its total length is added in them", () => {
    let drawing = emptyDrawing();
    const one = addPart(drawing, presetOf("ball-valve")!, { x: 0, y: 0 });
    const two = addPart(one.drawing, presetOf("ball-valve")!, { x: 300, y: 0 });
    const joined = connect(two.drawing, { part: one.id, port: "b" }, { part: two.id, port: "a" })!;
    drawing = {
        ...joined.drawing,
        lines: joined.drawing.lines.map((line) => ({
            ...line,
            props: { size: "1/4 in", wall: "0.035 in", length: "36 in" },
        })),
    };
    const document = upgradeUnits({ ...documentOf(drawing), format: 8 });
    const rows = tubingOf(withUnits(document, MM));
    expect(rows[0]!.cells).toMatchObject({ size: "1/4 in", wall: "0.889 mm", length: "914.4 mm" });
    expect(totalsOf(rows, "tubing").rows[0]!.cells.total).toBe("914.4 mm");
    expect(totalsOf(tubingOf(withUnits(document, US)), "tubing").rows[0]!.cells.total).toBe("36 in");
});

test("a unit setup that was saved is read back, a unit that isn't one being the standard one", () => {
    expect(readSetup({ ...MM })).toEqual(MM);
    expect(readSetup({ pressure: "cubits", length: "mm" })).toEqual({ ...STANDARD_SETUP, length: "mm" });
    expect(readSetup("metric")).toBeUndefined();
    expect(
        readDocument({ format: 9, pages: [{ id: "a", parts: [], lines: [] }], units: { pressure: "bar" } }).units
            ?.pressure,
    ).toBe("bar");
});

test("a diagram whose simulation was in SI before units starts in metric; one in US, in the standard units", () => {
    const si = upgradeUnits({
        ...documentOf(emptyDrawing()),
        format: 8,
        sim: { units: "si", gauge: true, ambient: 101325 },
    });
    expect(si.units).toEqual(METRIC_SETUP);
    const us = upgradeUnits({
        ...documentOf(emptyDrawing()),
        format: 8,
        sim: { units: "us", gauge: true, ambient: 101325 },
    });
    expect(us.units).toBeUndefined();
});

test("a sensor that measures something else keeps what it said as text, never as a number of another kind", () => {
    const document = old([
        {
            preset: "pressure-transducer",
            props: { type: "pressure", range: "0-1000 psi", output: "0.5-4.5 V", mawp: "3000 psi" },
            shown: ["range", "mawp"],
        },
    ]);
    const drawing = pageOf(document, 0);
    const before = drawing.parts[0]!;
    const after = keptAcross(drawing, before, { ...before, props: { ...before.props, type: "temperature" } });
    // Its MAWP is a pressure either way: it stays. Its range was a pressure, a thermocouple's is a temperature.
    expect(after.props.mawp).toBe(before.props.mawp);
    expect(after.props.rangeLow).toBeUndefined();
    expect(after.props).toMatchObject({ Range: "0–1000 psi", Output: "0.5–4.5 V" });
    expect(after.shown).toEqual(["mawp", "Range"]);
    // One that's of no known kind takes it in its own Range, which is text.
    const other = keptAcross(drawing, before, { ...before, props: { ...before.props, type: "other" } });
    expect(other.props.range).toBe("0–1000 psi");
    // And a voltage is no current: changing its signal keeps the old output as text.
    const loop = keptAcross(drawing, before, { ...before, props: { ...before.props, signal: "current" } });
    expect(loop.props).toMatchObject({ Output: "0.5–4.5 V" });
    expect(loop.props.outputHigh).toBeUndefined();
});

test("a simulation's values are shown in the diagram's units, pressures gauge or absolute", () => {
    const display = (setup: UnitSetup, gauge = true) => ({ units: "us" as const, gauge, ambient: 101325, setup });
    expect(simUnitOf("pressure", display(US))).toBe("psig");
    expect(simUnitOf("pressure", display({ ...US, pressure: "kPa" }, false))).toBe("kPa (a)");
    expect(simUnitOf("pressure_abs", display(MM))).toBe("MPa (a)");
    expect(simUnitOf("diameter", display(MM))).toBe("mm");
    expect(simUnitOf("specific_heat", display(US))).toBe("BTU/lbm·°F");
    // 0 psig is the atmosphere; 300 K is 80.33 °F; and each way is the other's inverse.
    expect(toDisplay("pressure", 101325, display(US))).toBeCloseTo(0, 9);
    expect(toDisplay("temperature", 300, display({ ...US, temperature: "°F" }))).toBeCloseTo(80.33, 2);
    expect(fromDisplay("temperature", toDisplay("temperature", 300, display(MM)), display(MM))).toBeCloseTo(300, 9);
    const linear = siToDisplayLinear("temperature", display({ ...US, temperature: "°F" }));
    expect(300 * linear.scale + linear.offset).toBeCloseTo(80.33, 2);
    // A channel without a unit is read in the diagram's: its pressure, temperature, and mass flow.
    expect(readingFor(display(MM))).toEqual({ pressure: "MPa", temperature: "C", mass_flow: "kg/s" });
    // A simulation from before unit setups is in what its US or SI said.
    expect(simUnitOf("pressure", { units: "si", gauge: true, ambient: 101325 })).toBe("barg");
});

test("a flow coefficient is written in gpm (Cv) or m³/h (Kv), and its field says which", () => {
    const kv = { ...STANDARD_SETUP, flowCoef: "Kv" };
    expect(quantityText("1.2", "flowCoef", STANDARD_SETUP)).toBe("1.2 gpm");
    expect(quantityText("1", "flowCoef", kv)).toMatch(/^0\.86\d* m³\/h$/);
    expect(labelIn("Flow coefficient", "flowCoef", STANDARD_SETUP)).toBe("Flow coefficient (Cv)");
    expect(labelIn("Flow coefficient", "flowCoef", kv)).toBe("Flow coefficient (Kv)");
    expect(labelIn("MAWP", "pressure", STANDARD_SETUP)).toBe("MAWP");
});
