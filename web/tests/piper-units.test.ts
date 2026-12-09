import { expect, test } from "vitest";
import { documentOf, emptyDrawing, pageOf, readDocument, type Document, type Drawing } from "../src/piper/drawing";
import { addPart, connect } from "../src/piper/edit";
import { partLabel, readValue } from "../src/piper/labels";
import { presetOf } from "../src/piper/library/index";
import { tubingOf, totalsOf } from "../src/piper/lists";
import { partsList, partsOf } from "../src/piper/parts";
import {
    formatNumber,
    keepTyped,
    parseNumber,
    quantityText,
    readOldRange,
    readOldValue,
    readSetup,
    shownNumber,
    STANDARD_SETUP,
    SYSTEMS,
    unitOf,
    type UnitSetup,
} from "../src/piper/units";
import { unreadValues, upgradeUnits } from "../src/piper/upgrade";
import { withUnits } from "../src/piper/unitView";

// Values with units are kept as numbers in SI and shown in the diagram's unit setup (units.ts); drawings from before
// that have them as text with their units, and are read into numbers as they're opened (upgrade.ts).

const SETUP = (system: string, extra: Partial<UnitSetup> = {}): UnitSetup => ({
    ...STANDARD_SETUP,
    system,
    overrides: {},
    ...extra,
});
const US = SETUP("us-in");
const MM = SETUP("metric-mm");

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
    return upgradeUnits({ ...documentOf(drawing), format: 7 });
}

test("a number is typed in the unit shown, kept in SI, and read back the same in any setup", () => {
    const kept = keepTyped("500", "pressure", US)!;
    expect(Number(kept)).toBeCloseTo(3447378.6466, 3);
    expect(shownNumber(kept, "pressure", US)).toBe("500");
    expect(shownNumber(kept, "pressure", SETUP("metric-m"))).toBe("34.4738");
    expect(shownNumber(kept, "pressure", MM)).toBe("3.44738");
    expect(quantityText(kept, "pressure", MM)).toBe("3.44738 MPa");
    // Round trips don't drift: back and forth through every system.
    let value = keepTyped("0.062", "length", US)!;
    for (const system of SYSTEMS) {
        const there = shownNumber(value, "length", SETUP(system.id))!;
        value = keepTyped(there, "length", SETUP(system.id))!;
    }
    expect(shownNumber(value, "length", US)).toBe("0.062");
});

test("a unit set for one quantity wins over the system's; temperature follows its own choice", () => {
    expect(unitOf("pressure", MM).label).toBe("MPa");
    expect(unitOf("pressure", { ...MM, overrides: { pressure: "bar" } }).label).toBe("bar");
    expect(unitOf("length", US).label).toBe("in");
    expect(unitOf("temperature", US).label).toBe("°F");
    expect(unitOf("temperature", MM).label).toBe("°C");
    expect(unitOf("temperature", { ...MM, temperature: "K" }).label).toBe("K");
    // 100 °C is 212 °F: temperature converts with an offset, not a scale.
    const kept = keepTyped("100", "temperature", { ...MM, overrides: {} })!;
    expect(shownNumber(kept, "temperature", US)).toBe("212");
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
    expect(shownNumber(readOldValue("1/8 in", "length")!, "length", SETUP("metric-mm"))).toBe("3.175");
    expect(shownNumber(readOldValue('0.5"', "length")!, "length", SETUP("metric-mm"))).toBe("12.7");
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
            shown: ["range", "mawp"],
        },
        { preset: "thermocouple", props: { type: "temperature", probe: "1/8 in × 6 in", range: "0-1000 °F" } },
        { preset: "orifice", props: { diameter: "0.062 in" } },
        { preset: "filter", props: { rating: "10 µm" } },
        { preset: "tank", props: { volume: "10 L", meop: "750 psi" } },
        { preset: "engine", props: { thrust: "500 lbf", stiffness: "20 %", fuelCda: "0.012 in²" } },
    ]);
    expect(document.format).toBe(8);
    const [pt, tc, orifice, filter, tank, engine] = document.pages[0]!.parts;
    // The range is its two ends, and what's shown of it is both; its output is text, which has no one unit.
    expect(pt!.props.range).toBeUndefined();
    expect(shownNumber(pt!.props.rangeHigh!, "pressure", US)).toBe("1000");
    expect(shownNumber(pt!.props.rangeLow!, "pressure", US)).toBe("0");
    expect(pt!.shown).toEqual(["rangeLow", "rangeHigh", "mawp"]);
    expect(pt!.props.output).toBe("0.5-4.5 V");
    expect(shownNumber(tc!.props.probeDiameter!, "length", MM)).toBe("3.175");
    expect(shownNumber(tc!.props.probeLength!, "length", MM)).toBe("152.4");
    expect(shownNumber(tc!.props.rangeHigh!, "temperature", SETUP("metric-m"))).toBe("537.778");
    expect(shownNumber(orifice!.props.diameter!, "length", MM)).toBe("1.5748");
    expect(filter!.props.rating).toBe("10");
    expect(shownNumber(tank!.props.volume!, "volume", SETUP("metric-m"))).toBe("10");
    expect(shownNumber(tank!.props.meop!, "pressure", US)).toBe("750");
    expect(shownNumber(engine!.props.thrust!, "force", SETUP("metric-m"))).toBe("2224.11");
    expect(engine!.props.stiffness).toBe("20");
    expect(shownNumber(engine!.props.fuelCda!, "area", SETUP("metric-mm"))).toBe("7.74192");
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
    expect(label({ ...MM, overrides: { pressure: "bar" } }).map((row) => row.text)).toEqual([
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
    const document = upgradeUnits({ ...documentOf(drawing), format: 7 });
    const rows = tubingOf(withUnits(document, MM));
    expect(rows[0]!.cells).toMatchObject({ size: "1/4 in", wall: "0.889 mm", length: "914.4 mm" });
    expect(totalsOf(rows, "tubing").rows[0]!.cells.total).toBe("914.4 mm");
    expect(totalsOf(tubingOf(withUnits(document, US)), "tubing").rows[0]!.cells.total).toBe("36 in");
});

test("a unit setup that was saved is read back, and one that isn't one isn't", () => {
    expect(
        readSetup({
            system: "metric-mm",
            angle: "rad",
            speed: "rpm",
            temperature: "K",
            overrides: { pressure: "bar" },
        }),
    ).toEqual({ system: "metric-mm", angle: "rad", speed: "rpm", temperature: "K", overrides: { pressure: "bar" } });
    expect(readSetup({ system: "furlongs" })).toBeUndefined();
    expect(readSetup({ system: "us-in", overrides: { pressure: "cubits", length: "mm" } })?.overrides).toEqual({
        length: "mm",
    });
    expect(
        readDocument({ format: 8, pages: [{ id: "a", parts: [], lines: [] }], units: { system: "metric-m" } }).units
            ?.system,
    ).toBe("metric-m");
});
