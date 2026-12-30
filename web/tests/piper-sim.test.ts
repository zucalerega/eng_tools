import { beforeAll, expect, test } from "vitest";
import { documentOf, emptyDrawing, type Document, type Drawing, type Part } from "../src/piper/drawing";
import { addPart, connect, putInside, updateLine, updatePart } from "../src/piper/edit";
import { figureOf } from "../src/piper/library/figures";
import { presetOf } from "../src/piper/library/index";
import { coldFlow, pressurizedFlow, vespula } from "../src/piper/sim/examples";
import { buildModel, roleChoices, type Built, type ModelPart } from "../src/piper/sim/model";
import { readVisio } from "../src/piper/visio";
import type { Catalog } from "../src/systemModels";
import { Team } from "./team";
import { FEED, GLUE, shape, vsdx } from "./visio";

// A P&ID as a model of its fluid system, as FullFlow takes it: what each part and line is in it, what flows where, the
// channels it names, and the settings a drawing has kept. The parts a model can have are the server's.

const PSI = 6894.757293168; // Pa
const ATMOSPHERE = 101325; // Pa

let catalog: Catalog;

beforeAll(async () => {
    catalog = await (await Team.create()).networkCatalog();
});

const nodeOf = (built: Built, id: string): ModelPart | undefined =>
    built.model.nodes.find((one) => one.id === built.placed.get(id)?.ids[0]);
const edgeOf = (built: Built, id: string): ModelPart | undefined =>
    built.model.edges.find((one) => one.id === built.placed.get(id)?.ids[0]);
const problems = (built: Built) => built.findings.filter((one) => one.problem).map((one) => one.text);
const notes = (built: Built) => built.findings.filter((one) => !one.problem).map((one) => one.text);
const partTagged = (document: Document, tag: string): Part =>
    document.pages.flatMap((page) => page.parts).find((part) => part.tag === tag)!;

/** A drawing built a part and a line at a time, as the examples are. */
function sketch() {
    let drawing = emptyDrawing();
    return {
        place(preset: string, x: number, y: number, change: Partial<Part> = {}): string {
            const added = addPart(drawing, presetOf(preset)!, { x, y });
            drawing = updatePart(added.drawing, added.id, (part) => ({
                ...part,
                ...change,
                props: { ...part.props, ...change.props },
            }));
            return added.id;
        },
        join(from: [string, string], to: [string, string], fluid = ""): string {
            const made = connect(drawing, { part: from[0], port: from[1] }, { part: to[0], port: to[1] })!;
            drawing = updateLine(made.drawing, made.id, (line) => ({ ...line, fluid }));
            return made.id;
        },
        get drawing(): Drawing {
            return drawing;
        },
    };
}

test("the cold flow: a tank it follows, a line, a valve its channel drives, and the manifold it's compared with", () => {
    const document = documentOf(coldFlow());
    const built = buildModel(document, catalog);
    expect(problems(built)).toEqual([]);
    expect(built.model.nodes.map((node) => [node.type, node.name])).toEqual([
        ["tank", "TK-1"],
        ["outlet", "Vent"],
        ["junction", "MOV-01 inlet"],
        ["junction", "PT-MANIFOLD"],
    ]);
    expect(built.model.edges.map((edge) => [edge.type, edge.name])).toEqual([
        ["valve", "MOV-01"],
        ["orifice", "INJ"],
        ["line", "Line from TK-1 to MOV-01"],
    ]);
    // The P&ID's ids are the model's, so what's picked to tune survives other changes.
    const valve = partTagged(document, "MOV-01");
    expect(edgeOf(built, valve.id)!.id).toBe(valve.id);
    // Its valve's command is its tag, and it starts as it normally is (closed). The tank follows its transducer.
    expect(edgeOf(built, valve.id)!.links).toEqual({ command: "MOV-01" });
    expect(edgeOf(built, valve.id)!.settings).toEqual({ cda: 5e-5, position: 0 });
    expect(nodeOf(built, partTagged(document, "TK-1").id)!.links).toEqual({ pressure: "PT-TANK" });
});

test("a diffuser inside a tank isn't part of the model, and nothing else changes for it", () => {
    let drawing = coldFlow();
    const tank = drawing.parts.find((part) => part.kind === "tank")!;
    const added = addPart(drawing, presetOf("diffuser")!, { x: 0, y: 0 });
    drawing = putInside(added.drawing, added.id, { part: tank.id, port: "left-upper" });
    const without = buildModel(documentOf(coldFlow()), catalog);
    const built = buildModel(documentOf(drawing), catalog);
    expect([problems(built), notes(built)]).toEqual([problems(without), notes(without)]);
    expect(built.model.edges.map((edge) => edge.name)).toEqual(without.model.edges.map((edge) => edge.name));
});

test("the pressurized flow: a regulator into tubing at its set pressure, and a tank under a gas ullage", () => {
    const document = documentOf(pressurizedFlow());
    const built = buildModel(document, catalog);
    expect(problems(built)).toEqual([]);
    const setpoint = 300 * PSI + ATMOSPHERE;
    expect(nodeOf(built, partTagged(document, "B-1").id)).toMatchObject({
        type: "source",
        settings: { gas: "Nitrogen", pressure: 2000 * PSI + ATMOSPHERE },
    });
    // The press manifold: the point its lines make, gas tubing, with the settings its lines keep.
    expect(nodeOf(built, partTagged(document, "PT-PRESS").id)).toMatchObject({
        type: "gas_junction",
        name: "PT-PRESS",
        settings: { pressure: setpoint, wall: "tubing" },
    });
    // Gas reaches the tank, so it's under an ullage, of the gas its lines carry.
    expect(nodeOf(built, partTagged(document, "TK-1").id)).toMatchObject({
        type: "tank",
        settings: { mode: "ullage", gas: "Nitrogen", fluid: "Water" },
    });
    expect(built.model.edges.map((edge) => [edge.type, edge.name])).toEqual([
        ["regulator", "REG-1"],
        ["gas_valve", "SV-PRESS"],
        ["gas_valve", "SV-VENT"],
        ["valve", "MOV-01"],
        ["venturi", "CAV-1"],
    ]);
    expect(built.model.edges[2]!.settings).toMatchObject({ check: "no", position: 0, cda: 5e-6 });
    // Without a test, channels are as the P&ID names them: the tank's transducer starts the ullage's pressure.
    expect(nodeOf(built, partTagged(document, "TK-1").id)!.links).toEqual({ pressure: "PT-TANK" });
});

test("Vespula: a COPV pressing two tanks, the chamber an outlet for each, and flow meters on the injectors", () => {
    const document = documentOf(vespula());
    const built = buildModel(document, catalog);
    expect(problems(built)).toEqual([]);
    expect(notes(built)).toEqual([]);
    const copv = nodeOf(built, partTagged(document, "COPV").id)!;
    expect(copv).toMatchObject({
        type: "gas_junction",
        settings: { wall: "vessel", volume: 0.04, pressure: 4200 * PSI },
        links: { pressure: "COPV Pressure", temperature: "COPV Temperature" },
    });
    const lox = nodeOf(built, partTagged(document, "TK-LOX").id)!;
    expect(lox).toMatchObject({
        type: "tank",
        settings: { fluid: "Oxygen", mode: "ullage", gas: "Nitrogen", collapse_factor: 1.2, liquid_volume: 0.07697 },
        // Its thermocouple taps it above its liquid: its ullage's.
        links: { pressure: "LOX Tank Pressure", gas_temperature: "LOX Ullage Temperature" },
    });
    // The chamber is an outlet for each of the engine's inlets, as a model carries one liquid in each connected set
    // of lines; its transducer sets both.
    const chamber = built.model.nodes.filter((node) => node.type === "outlet" && node.name.startsWith("ENG-1"));
    expect(chamber.map((node) => [node.name, node.links])).toEqual([
        ["ENG-1 (fuel)", { pressure: "Chamber Pressure" }],
        ["ENG-1 (ox)", { pressure: "Chamber Pressure" }],
    ]);
    // A flow meter with no loss of its own: its channel is the injector's flow.
    expect(edgeOf(built, partTagged(document, "INJ-LOX").id)!.links).toEqual({ flow: "LOX Injector Mass Flow" });
    expect(edgeOf(built, partTagged(document, "FM-LOX").id)!.name).toBe("INJ-LOX");
    expect(built.model.edges.map((edge) => edge.type).sort()).toEqual(
        [
            ...Array(2).fill("gas_orifice"), // the lo-flow orifices
            ...Array(4).fill("gas_valve"), // the hi-flow valves and the reliefs, which their channels drive
            ...Array(4).fill("orifice"), // each side's system and injector
        ].sort(),
    );
    expect(edgeOf(built, partTagged(document, "SV-LOX-HF").id)).toMatchObject({
        links: { command: "LOX Hi Flow Switch" },
        settings: { opening_time: 0.001, position: 0 },
    });
});

test("a tank with more ports on its ends is one tank: its top's are its ullage, its bottom's its liquid", () => {
    const draw = sketch();
    const tank = draw.place("tank", 0, 0, {
        tag: "TK-1",
        props: { fluid: "water", topPorts: "3", bottomPorts: "2" },
    });
    // Pressed through its first port on top, so it's under an ullage of nitrogen.
    const bottle = draw.place("bottle", -200, -200, { tag: "B-1", props: { fluid: "gn2", meop: "2000 psi" } });
    const press = draw.place("solenoid-valve", -100, -150, { tag: "SV-PRESS" });
    draw.join([bottle, "top"], [press, "a"], "gn2");
    draw.join([press, "b"], [tank, "top"], "gn2");
    // A thermocouple on its third port on top reads its ullage, as one on its first would.
    const thermocouple = draw.place("thermocouple", 20, -140, { tag: "TC-ULLAGE" });
    draw.join([tank, "top-3"], [thermocouple, "bottom"], "gn2");
    // Its liquid leaves by both of its bottom's ports, through a valve each, to a vent.
    for (const [port, x] of [
        ["bottom", -100],
        ["bottom-2", 100],
    ] as const) {
        const valve = draw.place("ball-valve", x, 160, { tag: `BV-${port}`, rotation: 90 });
        const vent = draw.place("vent", x, 260);
        draw.join([tank, port], [valve, "a"], "water");
        draw.join([valve, "b"], [vent, "in"], "water");
    }
    const built = buildModel(documentOf(draw.drawing), catalog);
    expect(problems(built)).toEqual([]);
    expect(built.model.nodes.filter((node) => node.type === "tank")).toHaveLength(1);
    expect(nodeOf(built, tank)!.links).toEqual({ gas_temperature: "TC-ULLAGE" });
    expect(built.model.edges.map((edge) => edge.name).sort()).toEqual(["BV-bottom", "BV-bottom-2", "SV-PRESS"]);
});

test("an engine's injector manifolds: a transducer on a tap reads its inlet's, its stiffness above the chamber's", () => {
    const draw = sketch();
    const engine = draw.place("engine", 0, 200, {
        tag: "ENG-1",
        props: { fuelTaps: "2", oxTaps: "1", stiffness: "25" },
    });
    // Water into its fuel inlet, through a valve; nothing into its ox inlet.
    const tank = draw.place("tank", 0, 0, { tag: "TK-1", props: { fluid: "water" } });
    const valve = draw.place("ball-valve", -10, 100, { tag: "MV-1", rotation: 90 });
    draw.join([tank, "bottom"], [valve, "a"], "water");
    draw.join([valve, "b"], [engine, "fuel"], "water");
    // A transducer on its fuel manifold's outer tap, one on its ox manifold's, and one on its chamber.
    const fuel = draw.place("pressure-transducer", -30, 100, { tag: "PT-FUEL-INJ" });
    draw.join([engine, "fuel-tap-2"], [fuel, "bottom"]);
    const ox = draw.place("pressure-transducer", 20, 100, { tag: "PT-OX-INJ" });
    draw.join([engine, "ox-tap"], [ox, "bottom"]);
    const chamber = draw.place("pressure-transducer", 100, 180, { tag: "PT-CHAMBER" });
    draw.join([engine, "right"], [chamber, "bottom"]);
    const built = buildModel(documentOf(draw.drawing), catalog);
    expect(problems(built)).toEqual([]);
    // Its one outlet, its fuel's, reached at its manifold, the stiffness above its chamber; its chamber's transducer
    // sets its chamber's pressure, and its fuel manifold's is compared with what flow meets.
    expect(built.model.nodes.filter((node) => node.type === "outlet")).toEqual([
        {
            id: engine,
            type: "outlet",
            name: "ENG-1",
            settings: { stiffness: 0.25 },
            links: { pressure: "PT-CHAMBER", manifold: "PT-FUEL-INJ" },
        },
    ]);
    expect(built.placed.get(fuel)).toMatchObject({ role: "sensor", ids: [engine], reads: "manifold" });
    // Nothing flows into its ox manifold, so what taps it isn't compared, and says so.
    expect(built.placed.get(ox)).toMatchObject({ ids: [], reads: null });
    expect(notes(built)).toEqual([
        "PT-OX-INJ taps ENG-1's ox manifold, which nothing flows into in the model: draw a line from its ox inlet to what feeds it.",
    ]);
    // A stiffness is a percentage: one the model can't read (past 1000 %, or words) is left out, and said so.
    const stiffness = (said: string) =>
        buildModel(
            documentOf(
                updatePart(draw.drawing, engine, (part) => ({ ...part, props: { ...part.props, stiffness: said } })),
            ),
            catalog,
        );
    expect(nodeOf(stiffness("25"), engine)!.settings).toEqual({ stiffness: 0.25 });
    for (const said of ["", "1500", "high"]) {
        const without = stiffness(said);
        expect(nodeOf(without, engine)!.settings, said).toEqual({});
        expect(
            notes(without).filter((text) => text.includes("stiffness")),
            said,
        ).toEqual(
            said
                ? [
                      `ENG-1's injector stiffness, ${said}, isn't one the model can use (a percentage from 0 to 1000), so it's left out: its inlets are at its chamber's pressure.`,
                  ]
                : [],
        );
    }
});

test("a pneumatic valve's air line works it: it isn't in the model, even drawn as tubing", () => {
    const built = (as: string) => {
        const draw = sketch();
        const tank = draw.place("tank", 0, 0, { tag: "TK-1", props: { fluid: "water" } });
        const valve = draw.place("pneumatic-valve", 0, 160, { tag: "PV-1", rotation: 90, sim: { as, settings: {} } });
        const vent = draw.place("vent", 0, 260);
        draw.join([tank, "bottom"], [valve, "a"], "water");
        draw.join([valve, "b"], [vent, "in"], "water");
        // Its air, straight from a bottle, drawn as tubing rather than a pneumatic signal.
        const bottle = draw.place("bottle", 200, -100, { tag: "B-1", props: { fluid: "gn2", meop: "2000 psi" } });
        const air = draw.join([bottle, "top"], [valve, "actuator"], "gn2");
        return buildModel(documentOf(updateLine(draw.drawing, air, (line) => ({ ...line, kind: "tube" }))), catalog);
    };
    // A valve: between its tank and its vent, the bottle on a point of its own, joined to nothing.
    const valve = built("");
    expect(problems(valve)).toEqual([]);
    expect(valve.model.edges.map((edge) => edge.name)).toEqual(["PV-1"]);
    const bottle = valve.model.nodes.find((node) => node.name === "B-1")!;
    expect(valve.model.edges.some((edge) => edge.source === bottle.id || edge.target === bottle.id)).toBe(false);
    // Modeled as a plain connection, its ports one point: the tank and the vent are joined, but not its air.
    expect(problems(built("through"))).toEqual([
        "TK-1 and Vent are joined with nothing between them that the model has: put a valve or an orifice between them, or model a line between them as a line.",
    ]);
});

test("a manifold with ports on all four sides is one point, whichever of them its lines are on", () => {
    const draw = sketch();
    const bottle = draw.place("bottle", -300, 0, { tag: "B-1", props: { fluid: "gn2", meop: "2000 psi" } });
    const manifold = draw.place("manifold", 0, 0, {
        tag: "MAN-1",
        props: { outlets: "2", bottomPorts: "2", leftPorts: "2", rightPorts: "0" },
    });
    draw.join([bottle, "top"], [manifold, "in-2"], "gn2");
    // A transducer on its other port on its supply's end reads what it's at.
    const pressure = draw.place("pressure-transducer", -120, -120, { tag: "PT-MAN" });
    draw.join([pressure, "bottom"], [manifold, "in"], "gn2");
    // It gives out through a valve on a port on its top and one on its bottom, each to a vent.
    for (const [port, y] of [
        ["1", -160],
        ["bottom-2", 160],
    ] as const) {
        const valve = draw.place("ball-valve", 0, y, { tag: `BV-${port}`, rotation: 90 });
        const vent = draw.place("vent", 0, y + (y < 0 ? -100 : 100));
        draw.join([manifold, port], [valve, y < 0 ? "b" : "a"], "gn2");
        draw.join([valve, y < 0 ? "a" : "b"], [vent, "in"], "gn2");
    }
    const built = buildModel(documentOf(draw.drawing), catalog);
    expect(problems(built)).toEqual([]);
    // Lossless, it's one point with the bottle: the transducer on its supply's end reads the bottle, and each valve is
    // between that point and its vent.
    expect(built.model.nodes.map((node) => node.type).sort()).toEqual(["outlet", "outlet", "source"]);
    expect(nodeOf(built, bottle)!.links).toEqual({ pressure: "PT-MAN" });
    expect(built.model.edges.map((edge) => edge.name).sort()).toEqual(["BV-1", "BV-bottom-2"]);
});

test("what flows through a part is what its lines carry: said, or mixed, or not said", () => {
    const draw = sketch();
    const tank = draw.place("tank", 0, -100, { tag: "TK-1", props: { fluid: "water" } });
    const valve = draw.place("ball-valve", 0, 60, { tag: "BV-1", rotation: 90 });
    const vent = draw.place("vent", 60, 160);
    const feed = draw.join([tank, "bottom"], [valve, "a"]);
    draw.join([valve, "b"], [vent, "in"]);
    expect(problems(buildModel(documentOf(draw.drawing), catalog))).toEqual([
        "Say what BV-1 carries: give one of its lines a fluid (Carry along its run gives it to the rest).",
    ]);
    const said = updateLine(draw.drawing, feed, (line) => ({ ...line, fluid: "water" }));
    expect(problems(buildModel(documentOf(said), catalog))).toEqual([]);
    const outlet = said.lines.find((line) => line.id !== feed)!.id;
    const mixed = updateLine(said, outlet, (line) => ({ ...line, fluid: "gn2" }));
    expect(problems(buildModel(documentOf(mixed), catalog))).toEqual([
        "BV-1 is in lines that carry gas and liquid: give each line the fluid it carries.",
    ]);
});

test("two tanks joined with nothing between them, and a regulator in liquid lines, are the P&ID's to fix", () => {
    const draw = sketch();
    const one = draw.place("tank", -100, 0, { tag: "TK-1", props: { fluid: "water" } });
    const two = draw.place("tank", 100, 0, { tag: "TK-2", props: { fluid: "water" } });
    draw.join([one, "right-lower"], [two, "left-lower"], "water");
    const regulator = draw.place("regulator", 0, 160, { tag: "REG-1" });
    const out = draw.place("vent", 120, 160);
    draw.join([one, "bottom"], [regulator, "a"], "water");
    draw.join([regulator, "b"], [out, "in"], "water");
    expect(problems(buildModel(documentOf(draw.drawing), catalog))).toEqual([
        "TK-1 and TK-2 are joined with nothing between them that the model has: put a valve or an orifice between them, or model a line between them as a line.",
        "REG-1 is a regulator in liquid lines: the model's regulators are gas's.",
    ]);
});

test("off-page connectors join the pages they go between into one model", () => {
    const first = sketch();
    const tank = first.place("tank", 0, -100, { tag: "TK-1", props: { fluid: "water" } });
    const valve = first.place("ball-valve", 0, 60, { tag: "BV-1", rotation: 90 });
    const there = first.place("offpage", 80, 160);
    first.join([tank, "bottom"], [valve, "a"], "water");
    first.join([valve, "b"], [there, "in"], "water");
    const second = sketch();
    const here = second.place("offpage", -80, 0);
    const injector = second.place("orifice", 0, 0, { tag: "INJ" });
    const out = second.place("vent", 100, 0);
    second.join([here, "in"], [injector, "a"], "water");
    second.join([injector, "b"], [out, "in"], "water");
    const two = documentOf(first.drawing);
    const pageTwo = documentOf(second.drawing, "Engine").pages[0]!;
    const document: Document = {
        ...two,
        pages: [
            {
                ...two.pages[0]!,
                parts: two.pages[0]!.parts.map((part) =>
                    part.id === there ? { ...part, props: { page: pageTwo.id, part: here } } : part,
                ),
            },
            pageTwo,
        ],
    };
    const built = buildModel(document, catalog);
    expect(problems(built)).toEqual([]);
    const valveEdge = built.model.edges.find((edge) => edge.name === "BV-1")!;
    const injectorEdge = built.model.edges.find((edge) => edge.name === "INJ")!;
    expect(valveEdge.target).toBe(injectorEdge.source); // one point, across the pages
});

test("what the model leaves out, or does differently than it might seem, it says", () => {
    const draw = sketch();
    const tank = draw.place("tank", 0, -100, { tag: "TK-1", props: { fluid: "water" } });
    const check = draw.place("check-valve", 0, 60, { tag: "CV-1", rotation: 90 });
    const valve = draw.place("ball-valve", 0, 160, { tag: "BV-1", rotation: 90 });
    const pump = draw.place("pump", 160, 0, { tag: "P-1" });
    draw.place("solenoid-valve-32", 300, 0, { tag: "SV-1" });
    draw.place("solenoid-valve-52", 300, 100, { tag: "SV-2" });
    draw.join([tank, "bottom"], [check, "a"], "water");
    draw.join([check, "b"], [valve, "a"], "water");
    draw.join([tank, "right-lower"], [pump, "in"], "water");
    expect(notes(buildModel(documentOf(draw.drawing), catalog))).toEqual([
        "CV-1 is a check valve in liquid lines, which the model has as a valve: it doesn't stop flow back.",
        "BV-1's outlet goes nowhere, so the model has it capped: draw its line on to where it goes (a vent, for the atmosphere).",
        "P-1's outlet goes nowhere, so the model has it capped: draw its line on to where it goes (a vent, for the atmosphere).",
        "SV-1 isn't in the model: the lines at it end there.",
        "SV-2 isn't in the model: the lines at it end there.",
    ]);
});

test("figures a drawing imported from Visio has are only drawn: the model says so of those lines end at", async () => {
    const read = async (shapes: string, glue: string) =>
        (await readVisio(new Blob([vsdx(shapes, glue)]), "Feed.vsdx"))[0]!.drawing;
    const said = (part: Part) =>
        figureOf(part)
            .texts.flatMap((text) => text.lines)
            .join(" ");
    const about = (built: Built, figures: Part[]) =>
        built.findings.filter((one) => figures.some((part) => one.items.includes(part.id)));

    // The feed system's DAQ box, a line glued to it.
    const feed = await read(FEED, GLUE);
    const daq = feed.parts.find((part) => part.kind === "figure")!;
    expect(about(buildModel(documentOf(feed), catalog), [daq])).toEqual([
        {
            text: "DAQ is a figure, only drawn, so it isn't in the model: the lines at it end there.",
            items: [daq.id],
            problem: false,
        },
    ]);

    // And a box of no words, a line glued to it too, and a title that nothing meets: one note of those lines end at.
    const more = [
        shape(10, { cells: { PinX: 8, PinY: 1, Width: 2, Height: 0.5 }, text: "Feed system", outline: true }),
        shape(11, { cells: { PinX: 8, PinY: 3, Width: 1, Height: 0.6 }, outline: true }),
        shape(12, { master: 5, cells: { BeginX: 7.5, BeginY: 3, EndX: 7, EndY: 3 } }),
    ].join("");
    const drawing = await read(FEED + more, `${GLUE}<Connect FromSheet="12" FromCell="BeginX" ToSheet="11"/>`);
    const figures = drawing.parts.filter((part) => part.kind === "figure");
    expect(figures.map(said).sort()).toEqual(["", "DAQ", "Feed system"]);
    const built = buildModel(documentOf(drawing), catalog);
    expect(figures.map((part) => built.placed.get(part.id)?.role)).toEqual(["none", "none", "none"]);
    const [note] = about(built, figures);
    expect(about(built, figures).length).toBe(1);
    expect([note!.text, note!.problem]).toEqual([
        "2 figures (DAQ) are only drawn, so they aren't in the model: the lines at them end there.",
        false,
    ]);
    expect(note!.items.map((id) => said(figures.find((part) => part.id === id)!)).sort()).toEqual(["", "DAQ"]);
});

test("what a part can be in the model, as it's drawn and as it's set", () => {
    const part = (preset: string, props: Record<string, string> = {}): Part => {
        const added = addPart(emptyDrawing(), presetOf(preset)!, { x: 0, y: 0 });
        const found = added.drawing.parts[0]!;
        return { ...found, props: { ...found.props, ...props } };
    };
    const fluids = emptyDrawing();
    expect(roleChoices(part("bottle"), fluids)).toEqual(["supply", "vessel"]);
    expect(roleChoices(part("tank", { fluid: "ghe" }), fluids)).toEqual(["supply", "vessel"]);
    expect(roleChoices(part("tank", { fluid: "lox" }), fluids)).toEqual(["tank"]);
    expect(roleChoices(part("venturi"), fluids)).toEqual(["orifice", "venturi", "through", "none"]);
    expect(roleChoices(part("cavitating-venturi"), fluids)).toEqual(["venturi", "orifice", "through", "none"]);
    expect(roleChoices(part("flow-meter"), fluids)).toEqual(["meter", "orifice", "none"]);
    expect(roleChoices(part("filter"), fluids)).toEqual(["through", "orifice", "none"]);
    expect(roleChoices(part("junction"), fluids)).toEqual(["through"]);
    expect(roleChoices(part("text"), fluids)).toEqual(["none"]);
});

test("a part whose channel was left out of the model isn't linked to it", () => {
    const drawing = coldFlow();
    const document = documentOf({
        ...drawing,
        parts: drawing.parts.map((part) =>
            ["MOV-01", "PT-TANK"].includes(part.tag)
                ? { ...part, sim: { as: "", settings: {}, ...part.sim, unlinked: true } }
                : part,
        ),
    });
    const built = buildModel(document, catalog);
    expect(problems(built)).toEqual([]);
    // The valve holds where it normally is (closed), and the tank at its own pressure.
    const valve = edgeOf(built, partTagged(document, "MOV-01").id)!;
    expect([valve.links, valve.settings.position]).toEqual([{}, 0]);
    expect(nodeOf(built, partTagged(document, "TK-1").id)!.links).toEqual({});
    expect(nodeOf(built, partTagged(document, "PT-MANIFOLD").id)!.links).toEqual({ pressure: "PT-MANIFOLD" });
});

test("what nobody set isn't in the model: not a tank's fluid, a bottle's gas, or a vent's pressure", () => {
    const draw = sketch();
    const tank = draw.place("tank", 0, 0, { tag: "TK-1" });
    const valve = draw.place("ball-valve", 0, 160, { tag: "BV-1", rotation: 90 });
    const vent = draw.place("vent", 0, 260);
    draw.join([tank, "bottom"], [valve, "a"], "water");
    draw.join([valve, "b"], [vent, "in"], "water");
    const press = draw.place("ball-valve", 0, -160, { tag: "BV-2", rotation: 90 });
    const bottle = draw.place("bottle", 0, -300, { tag: "B-1" });
    draw.join([bottle, "top"], [press, "a"], "gn2");
    draw.join([press, "b"], [tank, "top"], "gn2");
    const drawing = {
        ...draw.drawing,
        parts: draw.drawing.parts.map((part) => ({ ...part, props: { ...part.props, fluid: "" } })),
    };
    const built = buildModel(documentOf(drawing), catalog);
    expect(problems(built)).toEqual([]);
    expect(nodeOf(built, tank)!.settings).toEqual({ mode: "ullage", gas: "Nitrogen" }); // its gas lines say that
    expect(nodeOf(built, bottle)!.settings).toEqual({});
    expect(nodeOf(built, vent)!.settings).toEqual({});
});
