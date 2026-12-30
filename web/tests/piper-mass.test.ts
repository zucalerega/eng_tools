import { expect, test } from "vitest";
import { documentOf, emptyDrawing, readDocument } from "../src/piper/drawing";
import { addPart, connect, setFitting, setJoint, updateLine, updatePart } from "../src/piper/edit";
import { fieldsOf, presetOf } from "../src/piper/library/index";
import { fittingsOf, massOfRows, totalsOf, tubingOf } from "../src/piper/lists";
import { addMass, noMass, parseMass, showMass } from "../src/piper/mass";
import { upgradeUnits } from "../src/piper/upgrade";
import { keep, METRIC_SETUP, STANDARD_SETUP } from "../src/diagram/units";
import { massByCategory, massOfParts, partsOf } from "../src/piper/parts";
import { weighSelection } from "../src/piper/weigh";

// Mass: kept in kilograms on every part, tube, and fitting (shown in the diagram's unit of mass), and added up for a
// selection and the parts page.

const LB = 0.45359237;
const lb = (pounds: number) => keep(pounds * LB);
const g = (grams: number) => keep(grams / 1000);
const GRAMS = { ...METRIC_SETUP, mass: "g" };

/** Two ball valves (a mass each, if given) with a tube between them, and a pressure transducer. */
function setup(valveMasses: [string, string] = [lb(2), lb(1.5)]) {
    const one = addPart(emptyDrawing(), presetOf("ball-valve")!, { x: 0, y: 0 });
    const other = addPart(one.drawing, presetOf("ball-valve")!, { x: 300, y: 0 });
    const sensor = addPart(other.drawing, presetOf("pressure-transducer")!, { x: 0, y: 200 });
    let drawing = connect(sensor.drawing, { part: one.id, port: "b" }, { part: other.id, port: "a" })!.drawing;
    const set = (id: string, mass: string) =>
        (drawing = updatePart(drawing, id, (part) => ({ ...part, props: { ...part.props, mass } })));
    if (valveMasses[0]) set(one.id, valveMasses[0]);
    if (valveMasses[1]) set(other.id, valveMasses[1]);
    return { drawing, first: one.id, second: other.id, sensor: sensor.id, line: drawing.lines[0]!.id, set };
}

test("a mass is kept in kilograms; what's written with a unit (a list's, or one from before units) is read too", () => {
    expect(parseMass(lb(2.5))).toBeCloseTo(2.5 * LB);
    expect(parseMass("2.5 lbm")).toBeCloseTo(2.5 * LB);
    expect(parseMass("300 g")).toBeCloseTo(0.3);
    expect(parseMass("4 oz")).toBeCloseTo(0.1134, 3);
    for (const bad of ["", "heavy", "-2", "-2 kg", "3 psi", "kg"]) {
        expect(parseMass(bad), bad).toBeNull();
    }
});

test("a mass written before units is read in the diagram's units: pounds, or kilograms if its simulation was in SI", () => {
    const { drawing, first, line } = setup(["3", "2 lb"]);
    let old = setFitting(drawing, line, "from", (now) => ({ ...now, mass: "45 g" }));
    old = setJoint(old, line, () => ({ kind: "fitting", mass: "1" }));
    const us = upgradeUnits({ ...documentOf(old), format: 8 }).pages[0]!;
    expect(Number(us.parts.find((part) => part.id === first)!.props.mass)).toBeCloseTo(3 * LB);
    expect(Number(us.parts.find((part) => part.id !== first && part.props.mass)!.props.mass)).toBeCloseTo(2 * LB);
    expect(Number(us.lines[0]!.fittings?.from?.mass)).toBeCloseTo(0.045);
    expect(Number(us.lines[0]!.joint?.mass)).toBeCloseTo(LB);
    const si = upgradeUnits({
        ...documentOf(old),
        format: 8,
        sim: { units: "si", gauge: true, ambient: 101325 },
    }).pages[0]!;
    expect(Number(si.parts.find((part) => part.id === first)!.props.mass)).toBe(3);
});

test("a mass is shown in the diagram's unit of mass", () => {
    expect(showMass(3 * LB, STANDARD_SETUP)).toBe("3 lbm");
    expect(showMass(0.25 * LB, { ...STANDARD_SETUP, mass: "oz" })).toBe("4 oz");
    expect(showMass(1.2346, METRIC_SETUP)).toBe("1.2346 kg");
    expect(showMass(0.43, GRAMS)).toBe("430 g");
});

test("what has no mass is counted as that, not as nothing", () => {
    const total = noMass();
    addMass(total, lb(2));
    addMass(total, "");
    addMass(total, "lots");
    expect([total.counted, total.unset, total.unreadable]).toEqual([1, 1, 1]);
    expect(total.kg).toBeCloseTo(2 * LB);
});

test("every part of hardware has a Mass field, and what's only written or drawn has none", () => {
    for (const preset of ["ball-valve", "tank", "pressure-transducer", "check-valve"]) {
        const fields = fieldsOf({ ...addPart(emptyDrawing(), presetOf(preset)!, { x: 0, y: 0 }).drawing.parts[0]! });
        expect(
            fields.some((field) => field.key === "mass"),
            preset,
        ).toBe(true);
        expect(fields.at(-1)!.key, preset).toBe("notes"); // Notes stay last
    }
    for (const preset of ["text", "region"]) {
        const part = addPart(emptyDrawing(), presetOf(preset)!, { x: 0, y: 0 }).drawing.parts[0]!;
        expect(
            fieldsOf(part).some((field) => field.key === "mass"),
            preset,
        ).toBe(false);
    }
});

test("the parts page totals what its parts weigh, and each kind of part", () => {
    const { drawing } = setup();
    const document = documentOf(drawing);
    const rows = partsOf(document);
    const all = massOfParts(rows);
    expect([all.counted, all.unset]).toEqual([2, 1]); // the sensor has none
    expect(all.kg).toBeCloseTo(3.5 * LB);
    const kinds = massByCategory(rows);
    expect(kinds.map((kind) => [kind.id, kind.total.counted, kind.total.unset])).toEqual([
        ["valves", 2, 0],
        ["instruments", 0, 1],
    ]);
    expect(kinds[0]!.total.kg).toBeCloseTo(3.5 * LB);
    expect(rows.every((row) => row.cells.mass !== undefined)).toBe(true);
});

test("a selection's total is its parts, its tubes, and the fittings at their ends", () => {
    const { drawing, first, second, sensor, line } = setup();
    let next = updateLine(drawing, line, (now) => ({ ...now, props: { ...now.props, mass: lb(0.5) } }));
    next = setFitting(next, line, "from", (now) => ({ ...now, mass: g(100) }));
    const parts = next.parts.filter((part) => [first, second, sensor].includes(part.id));
    const found = weighSelection(next, parts, next.lines);
    expect(found.parts.kg).toBeCloseTo(3.5 * LB);
    expect([found.parts.counted, found.parts.unset]).toEqual([2, 1]);
    expect(found.tubing.kg).toBeCloseTo(0.5 * LB);
    expect(found.fittings.counted).toBe(1);
    expect(found.fittings.unset).toBe(1); // the other end's fitting has none said
    expect(found.fittings.kg).toBeCloseTo(0.1);
    expect(found.all.kg).toBeCloseTo(4 * LB + 0.1);
    // A part left out of the parts list as a copy isn't counted twice.
    const copy = parts.map((part) => (part.id === first ? { ...part, unlisted: true } : part));
    expect(weighSelection(next, copy, []).parts.kg).toBeCloseTo(1.5 * LB);
});

test("a fitting's mass is said once, by the first row it makes, and the tubes' by their own", () => {
    const { drawing, line } = setup();
    let next = setFitting(drawing, line, "from", (now) => ({ ...now, mass: g(45) }));
    next = updateLine(next, line, (now) => ({ ...now, props: { ...now.props, mass: lb(1) } }));
    const document = { ...documentOf(next), units: GRAMS }; // shown in grams
    const fittings = fittingsOf(document);
    // At the "from" end: an adapter, a B-nut, and a sleeve, and the mass is on one of them.
    const said = fittings.filter((row) => row.cells.mass !== undefined);
    expect(said.map((row) => row.cells.mass).filter(Boolean)).toEqual(["45 g"]);
    const total = massOfRows(fittings);
    expect(total.kg).toBeCloseTo(0.045);
    expect(total.unset).toBe(1); // the other end's
    expect(massOfRows(tubingOf(document)).kg).toBeCloseTo(LB);
    const grouped = totalsOf(fittings, "fittings", GRAMS);
    expect(grouped.columns.some((column) => column.key === "mass")).toBe(true);
    // Said in the diagram's unit, with what of the group has none.
    expect(grouped.rows.map((row) => row.cells.mass)).toContain("45 g (1 not set)");
});

test("a joint's mass is its fitting's, and a mass in a drawing is read back as it was said", () => {
    const { drawing, line } = setup();
    let next = setJoint(drawing, line, () => ({ kind: "fitting", mass: g(30) }));
    next = setFitting(next, line, "to", (now) => ({ ...now, mass: g(12) }));
    const read = readDocument(JSON.parse(JSON.stringify(documentOf(next)))).pages[0]!;
    expect(read.lines[0]!.joint).toEqual({ kind: "fitting", mass: "0.03" });
    expect(read.lines[0]!.fittings?.to?.mass).toBe("0.012");
    const found = weighSelection(next, [], next.lines);
    expect(found.fittings.kg).toBeCloseTo(0.03); // a joint has no tube, so its ends have no fittings of their own
    expect(found.tubing.counted + found.tubing.unset).toBe(0);
});

test("a flange says no mass: one saved before is kept, but not weighed or listed", () => {
    const { drawing, line } = setup();
    const next = setJoint(drawing, line, () => ({ kind: "flange", mass: g(400) }));
    const read = readDocument(JSON.parse(JSON.stringify(documentOf(next)))).pages[0]!;
    expect(read.lines[0]!.joint).toEqual({ kind: "flange", mass: "0.4" });
    const found = weighSelection(next, [], next.lines);
    expect(found.fittings.kg).toBe(0);
    expect(found.fittings.counted).toBe(0);
});
