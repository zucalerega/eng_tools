import { expect, test } from "vitest";
import { documentOf, emptyDrawing, readDocument } from "../src/piper/drawing";
import { addPart, connect, setFitting, setJoint, updateLine, updatePart } from "../src/piper/edit";
import { fieldsOf, presetOf } from "../src/piper/library/index";
import { fittingsOf, massOfRows, totalsOf, tubingOf } from "../src/piper/lists";
import { addMass, massSystemOf, noMass, parseMass, showMass } from "../src/piper/mass";
import { massByCategory, massOfParts, partsOf } from "../src/piper/parts";
import { weighSelection } from "../src/piper/weigh";

// Mass: written with its unit on every part, tube, and fitting, and added up for a selection and the parts page.

const LB = 0.45359237;

/** Two ball valves (a mass each, if given) with a tube between them, and a pressure transducer. */
function setup(valveMasses: [string, string] = ["2 lb", "1.5 lb"]) {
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

test("a mass is read with its unit, and a bare number is in the diagram's own", () => {
    expect(parseMass("2.5 lb", "si")).toBeCloseTo(2.5 * LB);
    expect(parseMass("300 g", "us")).toBeCloseTo(0.3);
    expect(parseMass("1,200 g", "us")).toBeCloseTo(1.2);
    expect(parseMass("4 oz", "si")).toBeCloseTo(0.1134, 3);
    expect(parseMass("3", "us")).toBeCloseTo(3 * LB);
    expect(parseMass("3", "si")).toBe(3);
    for (const bad of ["", "heavy", "-2 kg", "3 psi", "kg"]) {
        expect(parseMass(bad, "us"), bad).toBeNull();
    }
    expect(massSystemOf(undefined)).toBe("us");
    expect(massSystemOf({ units: "si", gauge: true, ambient: 101325 })).toBe("si");
});

test("a mass is shown in the diagram's units, small ones as ounces or grams", () => {
    expect(showMass(3 * LB, "us")).toBe("3 lb");
    expect(showMass(0.25 * LB, "us")).toBe("4 oz");
    expect(showMass(1.2346, "si")).toBe("1.235 kg");
    expect(showMass(0.43, "si")).toBe("430 g");
});

test("what has no mass written is counted as that, not as nothing", () => {
    const total = noMass();
    addMass(total, "2 lb", "us");
    addMass(total, "", "us");
    addMass(total, "lots", "us");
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
    const all = massOfParts(rows, "us");
    expect([all.counted, all.unset]).toEqual([2, 1]); // the sensor has none
    expect(all.kg).toBeCloseTo(3.5 * LB);
    const kinds = massByCategory(rows, "us");
    expect(kinds.map((kind) => [kind.id, kind.total.counted, kind.total.unset])).toEqual([
        ["valves", 2, 0],
        ["instruments", 0, 1],
    ]);
    expect(kinds[0]!.total.kg).toBeCloseTo(3.5 * LB);
    expect(rows.every((row) => row.cells.mass !== undefined)).toBe(true);
});

test("a selection's total is its parts, its tubes, and the fittings at their ends", () => {
    const { drawing, first, second, sensor, line } = setup();
    let next = updateLine(drawing, line, (now) => ({ ...now, props: { ...now.props, mass: "0.5 lb" } }));
    next = setFitting(next, line, "from", (now) => ({ ...now, mass: "100 g" }));
    const parts = next.parts.filter((part) => [first, second, sensor].includes(part.id));
    const found = weighSelection(next, parts, next.lines, "us");
    expect(found.parts.kg).toBeCloseTo(3.5 * LB);
    expect([found.parts.counted, found.parts.unset]).toEqual([2, 1]);
    expect(found.tubing.kg).toBeCloseTo(0.5 * LB);
    expect(found.fittings.counted).toBe(1);
    expect(found.fittings.unset).toBe(1); // the other end's fitting has none said
    expect(found.fittings.kg).toBeCloseTo(0.1);
    expect(found.all.kg).toBeCloseTo(4 * LB + 0.1);
    // A part left out of the parts list as a copy isn't counted twice.
    const copy = parts.map((part) => (part.id === first ? { ...part, unlisted: true } : part));
    expect(weighSelection(next, copy, [], "us").parts.kg).toBeCloseTo(1.5 * LB);
});

test("a fitting's mass is said once, by the first row it makes, and the tubes' by their own", () => {
    const { drawing, line } = setup();
    let next = setFitting(drawing, line, "from", (now) => ({ ...now, mass: "45 g" }));
    next = updateLine(next, line, (now) => ({ ...now, props: { ...now.props, mass: "1 lb" } }));
    const document = documentOf(next);
    const fittings = fittingsOf(document);
    // At the "from" end: an adapter, a B-nut, and a sleeve, and the mass is on one of them.
    const said = fittings.filter((row) => row.cells.mass !== undefined);
    expect(said.map((row) => row.cells.mass).filter(Boolean)).toEqual(["45 g"]);
    const total = massOfRows(fittings, "us");
    expect(total.kg).toBeCloseTo(0.045);
    expect(total.unset).toBe(1); // the other end's
    expect(massOfRows(tubingOf(document), "us").kg).toBeCloseTo(LB);
    const grouped = totalsOf(fittings, "fittings", "us");
    expect(grouped.columns.some((column) => column.key === "mass")).toBe(true);
});

test("a joint's mass is its fitting's, and a mass in a drawing is read back as it was said", () => {
    const { drawing, line } = setup();
    let next = setJoint(drawing, line, () => ({ kind: "fitting", mass: "30 g" }));
    next = setFitting(next, line, "to", (now) => ({ ...now, mass: "12 g" }));
    const read = readDocument(JSON.parse(JSON.stringify(documentOf(next)))).pages[0]!;
    expect(read.lines[0]!.joint).toEqual({ kind: "fitting", mass: "30 g" });
    expect(read.lines[0]!.fittings?.to?.mass).toBe("12 g");
    const found = weighSelection(next, [], next.lines, "us");
    expect(found.fittings.kg).toBeCloseTo(0.03); // a joint has no tube, so its ends have no fittings of their own
    expect(found.tubing.counted + found.tubing.unset).toBe(0);
});
