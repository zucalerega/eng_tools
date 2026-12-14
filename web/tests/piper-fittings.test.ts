import { expect, test } from "vitest";
import { documentOf, emptyDrawing, readDocument, type Drawing, type Line, type Part } from "../src/piper/drawing";
import {
    addPart,
    connect,
    reconnect,
    setFitting,
    setJoint,
    setPorts,
    splitLine,
    updatePart,
    updateLine,
} from "../src/piper/edit";
import {
    endFitting,
    fittingSummary,
    jointFitting,
    jointSummary,
    junctionFitting,
    lineTypeOf,
    tubeSizeOf,
    withType,
} from "../src/piper/fittings";
import { presetOf } from "../src/piper/library/index";
import { lineLabel } from "../src/piper/labels";
import { fittingsOf, totalsOf, tubingOf } from "../src/piper/lists";
import { partsOf } from "../src/piper/parts";
import { partsById } from "../src/piper/ports";

// The fittings between tubes and ports (fittings.ts), and their lists and the tubing's (lists.ts).

/** Two ball valves with a tube between them. */
function two(): { drawing: Drawing; first: string; second: string; line: string } {
    const one = addPart(emptyDrawing(), presetOf("ball-valve")!, { x: 0, y: 0 });
    const other = addPart(one.drawing, presetOf("ball-valve")!, { x: 300, y: 0 });
    const drawn = connect(other.drawing, { part: one.id, port: "b" }, { part: other.id, port: "a" })!;
    return { drawing: drawn.drawing, first: one.id, second: other.id, line: drawn.id };
}

const lineOf = (drawing: Drawing, id: string): Line => drawing.lines.find((line) => line.id === id)!;
const at = (drawing: Drawing, line: string, end: "from" | "to") =>
    endFitting(partsById(drawing), lineOf(drawing, line), end)!;
const sized = (drawing: Drawing, line: string, size: string) =>
    updateLine(drawing, line, (now) => ({ ...now, props: { ...now.props, size } }));
const port = (drawing: Drawing, part: string, id: string, spec: Record<string, string>) =>
    Object.entries(spec).reduce(
        (next, [key, value]) => setPorts(next, part, [id], key as "type" | "size" | "sex", value),
        drawing,
    );

test("a tube drawn to a port has a male AN fitting on it, with a B-nut and sleeve, before anything's said", () => {
    const { drawing, line } = two();
    const fitting = at(drawing, line, "from");
    expect(fitting.tube).toEqual({ type: "AN", sex: "male" });
    expect([fitting.adapter, fitting.nut]).toEqual([true, true]);
    expect(fittingSummary(fitting)).toBe("unspecified × ? AN male + B-nut & sleeve");
});

test("a fitting follows its port and its tube as they're said: the port's type, the other sex, and the sizes", () => {
    let { drawing, first, line } = two();
    drawing = port(drawing, first, "b", { type: "NPT", sex: "female", size: "1/4" });
    // The tube has no size of its own yet: the fitting's is the port's.
    expect(fittingSummary(at(drawing, line, "from"))).toBe("1/4 NPT male × 1/4 AN male + B-nut & sleeve");
    drawing = sized(drawing, line, "1/2 in");
    const reducing = at(drawing, line, "from");
    expect(fittingSummary(reducing)).toBe("1/4 NPT male × 1/2 AN male + B-nut & sleeve");
    expect(reducing.reducing).toBe(true);
    // The other end's port says nothing: its size is the tube's.
    expect(at(drawing, line, "to").tube.size).toBe("1/2");
});

test("a port that's male AN in the tube's size takes the tube itself: only a B-nut and sleeve", () => {
    let { drawing, first, line } = two();
    drawing = port(sized(drawing, line, "1/4 in"), first, "b", { type: "AN", sex: "male" });
    expect(fittingSummary(at(drawing, line, "from"))).toBe("B-nut & sleeve");
    drawing = port(drawing, first, "b", { size: "3/8" });
    expect(at(drawing, line, "from").adapter).toBe(true);
});

test("what's chosen of a fitting stays as its port and tube change, and the rest follows", () => {
    let { drawing, first, line } = two();
    drawing = setFitting(drawing, line, "from", () => ({ tube: { type: "Swage" } }));
    drawing = port(sized(drawing, line, "3/8 in"), first, "b", { type: "ORB", sex: "female" });
    const fitting = at(drawing, line, "from");
    expect(fittingSummary(fitting)).toBe("3/8 ORB male × 3/8 Swage male");
    drawing = setFitting(drawing, line, "from", () => null);
    expect(at(drawing, line, "from").tube.type).toBe("AN");
    expect(lineOf(drawing, line).fittings).toBeUndefined();
});

test("a flex hose has no B-nut, and an electrical line no fittings", () => {
    let { drawing, line } = two();
    drawing = updateLine(drawing, line, (now) => ({ ...now, kind: "hose" }));
    expect(at(drawing, line, "from").nut).toBe(false);
    drawing = updateLine(drawing, line, (now) => ({ ...now, kind: "electric" }));
    expect(endFitting(partsById(drawing), lineOf(drawing, line), "from")).toBeNull();
    expect(fittingsOf(documentOf(drawing))).toEqual([]);
});

test("tubes meeting make a tee, and the line split for it keeps each end's choice and its length once", () => {
    let { drawing, line } = two();
    drawing = updateLine(drawing, line, (now) => ({ ...now, props: { size: "1/4 in", length: "30 in" } }));
    drawing = setFitting(drawing, line, "to", () => ({ nut: false }));
    const split = splitLine(drawing, line, { x: 150, y: 0 })!;
    const [near, far] = split.drawing.lines;
    expect([near!.fittings, far!.fittings]).toEqual([undefined, { to: { nut: false } }]);
    expect([near!.props.length, far!.props.length]).toEqual(["30 in", undefined]);
    const branch = connect(split.drawing, { part: split.junction, port: "c" }, { x: 150, y: 200 })!;
    const junction = branch.drawing.parts.find((part: Part) => part.id === split.junction)!;
    expect(junctionFitting(branch.drawing, junction)!.name).toBe("Tee");
    // Moving an end away leaves what was chosen of it behind.
    const moved = reconnect(split.drawing, far!.id, "to", { x: 400, y: 100 });
    expect(moved.lines.find((entry) => entry.id === far!.id)?.fittings).toBeUndefined();
});

test("fittings and tubing are listed each, and totalled with what's the same together", () => {
    let { drawing, first, second, line } = two();
    drawing = port(drawing, first, "b", { type: "NPT", sex: "female" });
    drawing = port(drawing, second, "a", { type: "NPT", sex: "female" });
    drawing = updateLine(drawing, line, (now) => ({ ...now, props: { size: "1/4 in", length: "0.6096" } }));
    const another = connect(drawing, { part: first, port: "a" }, { x: -200, y: 0 })!;
    drawing = sized(another.drawing, another.id, '1/4" OD');
    const document = documentOf(drawing);
    const fittings = totalsOf(fittingsOf(document), "fittings").rows.map((row) => [
        row.cells.count,
        row.cells.what,
        row.cells.spec,
    ]);
    expect(fittings).toEqual([
        ["2", "Adapter", "1/4 NPT male × 1/4 AN male"],
        ["1", "Adapter", "1/4 unspecified × 1/4 AN male"],
        ["3", "B-nut", "1/4 AN"],
        ["3", "Sleeve", "1/4 AN"],
    ]);
    const tubes = totalsOf(tubingOf(document), "tubing").rows;
    expect(tubes.map((row) => [row.cells.count, row.cells.size, row.cells.total])).toEqual([
        ["2", "1/4 in", "24 in, 1 without a length"],
    ]);
});

test("caps, reducers, and flex hose parts are listed with the fittings and tubing, not the parts", () => {
    let drawing = emptyDrawing();
    for (const [preset, x] of [
        ["cap", 0],
        ["reducer", 100],
        ["hose", 200],
        ["manifold", 400],
    ] as const) {
        drawing = addPart(drawing, presetOf(preset)!, { x, y: 0 }).drawing;
    }
    const document = documentOf(drawing);
    expect(partsOf(document).map((row) => row.kind)).toEqual(["manifold"]);
    expect(fittingsOf(document).map((row) => row.cells.what)).toEqual(["Cap", "Reducer"]);
    expect(tubingOf(document).map((row) => row.cells.what)).toEqual(["Flex hose"]);
});

test("ports and chosen fittings are read back as saved, and what isn't one of the choices left out", () => {
    let { drawing, first, line } = two();
    drawing = port(drawing, first, "b", { type: "ORFS", size: "1 1/4" });
    drawing = setFitting(drawing, line, "from", () => ({ port: { sex: "female" }, nut: false }));
    const read = readDocument(JSON.parse(JSON.stringify(documentOf(drawing))));
    expect(read.pages[0]!.parts[0]!.ports).toEqual({ b: { type: "ORFS", size: "1 1/4" } });
    expect(read.pages[0]!.lines[0]!.fittings).toEqual({ from: { port: { sex: "female" }, nut: false } });
    const odd = JSON.parse(JSON.stringify(documentOf(drawing)));
    odd.pages[0].parts[0].ports = { b: { type: "BSP", size: "2" } };
    odd.pages[0].lines[0].fittings = { from: "all of it" };
    expect(readDocument(odd).pages[0]!.parts[0]!.ports).toBeUndefined();
    expect(readDocument(odd).pages[0]!.lines[0]!.fittings).toBeUndefined();
});

test("a tube's size is read from how it was typed before sizes were chosen", () => {
    expect(['1/2" OD', "1/4 in", "0.375 in", "1 1/2", "1-1/4 in"].map(tubeSizeOf)).toEqual([
        "1/2",
        "1/4",
        "3/8",
        "1 1/2",
        "1 1/4",
    ]);
    expect(["", "5/8 in", "DN15"].map(tubeSizeOf)).toEqual([undefined, undefined, undefined]);
});

const joined = (drawing: Drawing, line: string) => jointFitting(partsById(drawing), lineOf(drawing, line))!;
const listed = (drawing: Drawing) =>
    fittingsOf(documentOf(drawing)).map((row) => [row.cells.what, row.cells.spec, row.cells.material]);

test("a line made a fitting has one, its sides in the ports at its ends, and no tube or fittings at its ends", () => {
    let { drawing, first, second, line } = two();
    drawing = updateLine(drawing, line, (now) => ({ ...now, props: { size: "1/2 in", length: "3 in" } }));
    drawing = port(drawing, first, "b", { type: "NPT", sex: "male", size: "1/4" });
    drawing = port(drawing, second, "a", { type: "AN", sex: "female" });
    drawing = setJoint(drawing, line, () => ({ kind: "fitting" }));
    const joint = joined(drawing, line);
    // The side whose port has no size isn't given the line's, which is its tube's.
    expect(jointSummary(joint)).toBe("1/4 NPT female × ? AN male");
    expect(joint.reducing).toBe(false);
    expect(at(drawing, line, "from")).toBeNull();
    expect(listed(drawing)).toEqual([["Adapter", "1/4 NPT female × ? AN male", ""]]);
    expect(tubingOf(documentOf(drawing))).toEqual([]);
    // A side chosen by hand stays as its port changes.
    drawing = setFitting(drawing, line, "to", () => ({ port: { type: "ORFS" } }));
    drawing = port(drawing, second, "a", { size: "3/8" });
    expect(jointSummary(joined(drawing, line))).toBe("1/4 NPT female × 3/8 ORFS male");
    // Back to a tube, its ends' fittings are back.
    drawing = setJoint(drawing, line, () => null);
    expect(lineOf(drawing, line).joint).toBeUndefined();
    expect(at(drawing, line, "from").adapter).toBe(true);
});

test("a part screwed straight in lists nothing, and a flange its two flanges, a gasket, and a bolt set", () => {
    let { drawing, line } = two();
    drawing = sized(drawing, line, "1 in");
    drawing = setJoint(drawing, line, () => ({ kind: "screw" }));
    expect(listed(drawing)).toEqual([]);
    expect(tubingOf(documentOf(drawing))).toEqual([]);
    drawing = setJoint(drawing, line, (now) => ({ ...now!, kind: "flange", material: "304 SS" }));
    expect(jointSummary(joined(drawing, line))).toBe("Unsized flanges, gasket & bolt set");
    for (const end of ["from", "to"] as const) {
        drawing = setFitting(drawing, line, end, () => ({ port: { size: "1" } }));
    }
    expect(listed(drawing)).toEqual([
        ["Bolt set", "1 in", ""],
        ["Flange", "1 in", "304 SS"],
        ["Flange", "1 in", "304 SS"],
        ["Gasket", "1 in", ""],
    ]);
    const totals = totalsOf(fittingsOf(documentOf(drawing)), "fittings").rows;
    expect(totals.map((row) => [row.cells.count, row.cells.what])).toEqual([
        ["1", "Bolt set"],
        ["2", "Flange"],
        ["1", "Gasket"],
    ]);
});

test("a weld joins its parts with nothing to list or weigh, only its filler, which is read back as saved", () => {
    let { drawing, line } = two();
    drawing = sized(drawing, line, "1/2 in");
    drawing = setJoint(drawing, line, () => ({ kind: "weld", filler: "ER316L" }));
    expect(jointSummary(joined(drawing, line))).toBe("Welded together: no fitting");
    expect(at(drawing, line, "from")).toBeNull();
    expect(listed(drawing)).toEqual([]);
    expect(tubingOf(documentOf(drawing))).toEqual([]);
    const saved = JSON.parse(JSON.stringify(documentOf(drawing)));
    expect(readDocument(saved).pages[0]!.lines[0]!.joint).toEqual({ kind: "weld", filler: "ER316L" });
});

test("a tube on a welded port is welded straight in, with no fitting, and a weld has no sex", () => {
    let { drawing, first, line } = two();
    drawing = port(sized(drawing, line, "1/2 in"), first, "b", { type: "Weld", size: "1/2", sex: "female" });
    expect(partsById(drawing).get(first)!.ports!.b).toEqual({ type: "Weld", size: "1/2" });
    const welded = at(drawing, line, "from");
    expect(welded.tube).toEqual({ type: "Weld", size: "1/2" });
    expect([welded.adapter, welded.nut, welded.welded]).toEqual([false, false, true]);
    expect(fittingSummary(welded)).toBe("None: welded straight in");
    // The other end, on a port not said, keeps its AN fitting; the welded end lists nothing.
    expect(at(drawing, line, "to").welded).toBe(false);
    expect(listed(drawing).map(([what]) => what)).toEqual(["Adapter", "B-nut", "Sleeve"]);
    // A weld's filler at an end is read back as saved; a weld's sex, which it hasn't, isn't.
    drawing = setFitting(drawing, line, "from", () => ({ filler: "ER70S-6" }));
    const saved = JSON.parse(JSON.stringify(documentOf(drawing)));
    saved.pages[0].parts.find((part: Part) => part.id === first).ports.b.sex = "male";
    const read = readDocument(saved).pages[0]!;
    expect(read.lines[0]!.fittings).toEqual({ from: { filler: "ER70S-6" } });
    expect(read.parts.find((part) => part.id === first)!.ports!.b).toEqual({ type: "Weld", size: "1/2" });
});

test("a tube chosen to be welded on a threaded port has an adapter, welded on its tube's side", () => {
    let { drawing, first, line } = two();
    drawing = port(sized(drawing, line, "1/4 in"), first, "b", { type: "NPT", sex: "female" });
    drawing = setFitting(drawing, line, "from", () => ({ tube: { type: "Weld" } }));
    const fitting = at(drawing, line, "from");
    expect(fittingSummary(fitting)).toBe("1/4 NPT male × 1/4 Weld");
    expect([fitting.adapter, fitting.nut, fitting.welded]).toEqual([true, false, true]);
});

test("a flanged port has no sex, and a tube on it has a flange-to-AN adapter; a weld-to-NPT adapter is one too", () => {
    let { drawing, first, second, line } = two();
    drawing = port(sized(drawing, line, "1/2 in"), first, "b", { type: "Flange", size: "1/2", sex: "female" });
    expect(partsById(drawing).get(first)!.ports!.b).toEqual({ type: "Flange", size: "1/2" });
    const flanged = at(drawing, line, "from");
    expect(fittingSummary(flanged)).toBe("1/2 Flange × 1/2 AN male + B-nut & sleeve");
    expect(flanged.adapter).toBe(true);
    // Welded on one side and threaded on the other: the other end's port is NPT, and its tube's side chosen Weld.
    drawing = port(drawing, second, "a", { type: "NPT", size: "1/2", sex: "female" });
    drawing = setFitting(drawing, line, "to", () => ({ tube: { type: "Weld" } }));
    expect(fittingSummary(at(drawing, line, "to"))).toBe("1/2 NPT male × 1/2 Weld");
    // A flange's sex, which it hasn't, isn't read back.
    const saved = JSON.parse(JSON.stringify(documentOf(drawing)));
    saved.pages[0].parts.find((part: Part) => part.id === first).ports.b.sex = "male";
    expect(readDocument(saved).pages[0]!.parts.find((part) => part.id === first)!.ports!.b).toEqual({
        type: "Flange",
        size: "1/2",
    });
});

test("a line's type is its kind, or the joint it is; a joint keeps what's said of it, and a signal made one is tubing", () => {
    let { drawing, line } = two();
    drawing = updateLine(drawing, line, (now) => ({ ...now, kind: "pipe" }));
    drawing = updateLine(drawing, line, (now) => withType(now, "weld"));
    expect(lineTypeOf(lineOf(drawing, line))).toBe("weld");
    expect(lineOf(drawing, line).kind).toBe("pipe");
    drawing = setJoint(drawing, line, (now) => ({ ...now!, filler: "ER316L" }));
    drawing = updateLine(drawing, line, (now) => withType(now, "flange"));
    expect(lineOf(drawing, line).joint).toEqual({ kind: "flange", filler: "ER316L" });
    drawing = updateLine(drawing, line, (now) => withType(now, "tube"));
    expect(lineOf(drawing, line).joint).toBeUndefined();
    expect(lineTypeOf(lineOf(drawing, line))).toBe("tube");
    drawing = updateLine(drawing, line, (now) => withType(withType(now, "electric"), "screw"));
    expect([lineOf(drawing, line).kind, lineTypeOf(lineOf(drawing, line))]).toEqual(["tube", "screw"]);
});

test("a fitting's material is its line's until it's said, and fittings of different materials are counted apart", () => {
    let { drawing, line } = two();
    drawing = updateLine(drawing, line, (now) => ({ ...now, props: { size: "1/4 in", material: "316 SS" } }));
    expect(at(drawing, line, "from").material).toBe("316 SS");
    drawing = setFitting(drawing, line, "to", () => ({ material: "Brass" }));
    const totals = totalsOf(fittingsOf(documentOf(drawing)), "fittings").rows;
    expect(totals.map((row) => [row.cells.count, row.cells.what, row.cells.material])).toEqual([
        ["1", "Adapter", "316 SS"],
        ["1", "Adapter", "Brass"],
        ["1", "B-nut", "316 SS"],
        ["1", "B-nut", "Brass"],
        ["1", "Sleeve", "316 SS"],
        ["1", "Sleeve", "Brass"],
    ]);
    // A joint's fitting isn't the line's material: only what's said at it.
    drawing = setJoint(drawing, line, () => ({ kind: "fitting" }));
    expect(joined(drawing, line).material).toBe("");
});

test("a tee's material is said on it, else its first leg's line's", () => {
    let { drawing, line } = two();
    drawing = updateLine(drawing, line, (now) => ({ ...now, props: { size: "1/4 in", material: "316 SS" } }));
    const split = splitLine(drawing, line, { x: 150, y: 0 })!;
    drawing = connect(split.drawing, { part: split.junction, port: "c" }, { x: 150, y: 100 })!.drawing;
    const tee = () =>
        junctionFitting(
            drawing,
            drawing.parts.find((part) => part.id === split.junction)!,
        )!;
    expect(tee().material).toBe("316 SS");
    drawing = updatePart(drawing, split.junction, (now) => ({ ...now, props: { ...now.props, material: "Brass" } }));
    expect(tee().material).toBe("Brass");
});

test("a line split where it's a joint keeps the joint on its first part only", () => {
    let { drawing, line } = two();
    drawing = setJoint(drawing, line, () => ({ kind: "flange" }));
    drawing = splitLine(drawing, line, { x: 150, y: 0 })!.drawing;
    expect(drawing.lines.map((entry) => entry.joint?.kind ?? "tube")).toEqual(["flange", "tube"]);
});

test("joints and materials are read back as saved, and what isn't one of the choices left out", () => {
    let { drawing, line } = two();
    drawing = setJoint(drawing, line, () => ({ kind: "fitting", material: "Monel" }));
    drawing = setFitting(drawing, line, "from", () => ({ material: "Brass" }));
    const saved = JSON.parse(JSON.stringify(documentOf(drawing)));
    const read = readDocument(saved).pages[0]!.lines[0]!;
    expect([read.joint, read.fittings]).toEqual([
        { kind: "fitting", material: "Monel" },
        { from: { material: "Brass" } },
    ]);
    saved.pages[0].lines[0].joint = { kind: "rivet" };
    expect(readDocument(saved).pages[0]!.lines[0]!.joint).toBeUndefined();
});

test("a joint's label leaves out the line's size, wall, material, and length, and a tube's has them again", () => {
    let { drawing, line } = two();
    drawing = updateLine(drawing, line, (now) => ({
        ...now,
        tag: "L-1",
        props: { size: "1/4 in", wall: "0.035 in", material: "316 SS", length: "3 in", notes: "torqued" },
        shown: ["tag", "size", "wall", "material", "length", "notes"],
    }));
    const tube = lineLabel(drawing, lineOf(drawing, line));
    drawing = setJoint(drawing, line, () => ({ kind: "screw" }));
    expect(lineLabel(drawing, lineOf(drawing, line))).toBe("L-1 · torqued");
    drawing = setJoint(drawing, line, () => null);
    expect(lineLabel(drawing, lineOf(drawing, line))).toBe(tube);
});
