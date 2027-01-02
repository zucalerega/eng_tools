import { expect, test } from "vitest";
import type { PartKind } from "../src/systemModels";
import { anchorsOf, errorsOf, overConstrainedOf, testUnsetOf } from "../src/fullflow/measured";
import {
    activeTest,
    addPart,
    addTest,
    applyFound,
    changeTest,
    connect,
    copyItems,
    crackingOf,
    emptyNetwork,
    pasteItems,
    problemsOf,
    readNetwork,
    removeItems,
    removeTest,
    revertFit,
    reverse,
    setMeasured,
    setInput,
    setMix,
    setSetting,
    settle,
    wire,
    wireKey,
    wireOf,
    type Network,
    type NetworkEdge,
} from "../src/fullflow/network";
import { nearestAttach } from "../src/fullflow/shapes";
import { heatChoices, sizeOf } from "../src/fullflow/solids";

// A FullFlow network's changes (src/fullflow/network.ts): how wires connect an edge's ends, and what keeps one from
// running.

const KINDS = new Map([
    ["tank", { type: "tank" }],
    ["valve", { type: "valve" }],
] as [string, never][]);

/** Two nodes and an edge between them, not connected yet. */
function three(): Network {
    let network = emptyNetwork();
    network = addPart(network, { domain: "fluid", place: "interior" }, { x: 0, y: 0 }).network; // p1
    network = addPart(network, { domain: "fluid", place: "boundary" }, { x: 200, y: 0 }).network; // p2
    network = addPart(network, { domain: "fluid", place: "edge" }, { x: 100, y: 0 }).network; // p3
    return network;
}

const edge = (network: Network, id = "p3") => network.edges.find((one) => one.id === id) as NetworkEdge;

test("an edge's first wire is its inlet, its second its outlet, drawn either way round", () => {
    let network = three();
    network = wire(network, { part: "p1", port: "e" }, { part: "p3", end: null });
    expect(edge(network).source).toEqual({ node: "p1", port: "e" });
    expect(edge(network).target).toBeNull();
    network = wire(network, { part: "p3", end: "target" }, { part: "p2", port: "w" });
    expect(edge(network).target).toEqual({ node: "p2", port: "w" });
    expect(problemsOf(network, KINDS).get("p3")).toBe("Pick its type");
    // Connected at both ends: another wire to it changes nothing.
    expect(wire(network, { part: "p2", port: "n" }, { part: "p3", end: null })).toBe(network);
});

test("a wire between two nodes puts an edge between them; between two edges, or back to the other end's node, nothing", () => {
    let network = three();
    network = addPart(network, { domain: "fluid", place: "edge" }, { x: 100, y: 100 }).network; // p4
    const between = wire(network, { part: "p1", port: "e" }, { part: "p2", port: "w" });
    const made = edge(between, "p5");
    expect(made).toMatchObject({ domain: "fluid", type: "", x: 100, y: 0 });
    expect([made.source, made.target]).toEqual([
        { node: "p1", port: "e" },
        { node: "p2", port: "w" },
    ]);
    expect(wire(network, { part: "p1", port: "e" }, { part: "p1", port: "w" })).toBe(network);
    expect(wire(network, { part: "p3", end: null }, { part: "p4", end: null })).toBe(network);
    network = wire(network, { part: "p1", port: "e" }, { part: "p3", end: null });
    expect(wire(network, { part: "p1", port: "s" }, { part: "p3", end: null })).toBe(network);
    expect(connect(network, "p3", "source", null).edges.find((one) => one.id === "p3")!.source).toBeNull();
});

test("removing a node lets go the edges connected to it, and pasting keeps what's copied together", () => {
    let network = three();
    network = wire(network, { part: "p1", port: "e" }, { part: "p3", end: null });
    network = wire(network, { part: "p2", port: "w" }, { part: "p3", end: null });
    expect(edge(removeItems(network, new Set(["p2"]))).target).toBeNull();

    const pasted = pasteItems(network, copyItems(network, new Set(["p1", "p3"])), { x: 0, y: 300 });
    const copy = pasted.network.edges.find((one) => pasted.ids.has(one.id))!;
    const node = pasted.network.nodes.find((one) => pasted.ids.has(one.id))!;
    expect(copy.source?.node).toBe(node.id); // to the pasted node
    expect(copy.target?.node).toBe("p2"); // and still to the one that wasn't copied
    expect(new Set(pasted.network.nodes.map((one) => one.name)).size).toBe(3);
});

test("a node picked in the inspector is connected at its point nearest the edge", () => {
    const network = three();
    expect(nearestAttach(edge(network), network.nodes[1]!)).toEqual({ node: "p2", port: "w" });
    expect(nearestAttach(edge(network), network.nodes[0]!)).toEqual({ node: "p1", port: "e" });
});

// --- test configs: what a test measured, anchors, and what holds the model too tight ------------------------------

/** A tank, a junction, and an outlet, with a valve and an orifice between them, as the catalog's parts. */
function feed(): Network {
    const part = {
        rotation: 0 as const,
        flip: false,
        links: {},
        fields: [],
        description: "",
        inputs: {},
        fitted: {},
        caliper: {},
        mix: null,
        piper: null,
    };
    const node = { ...part, vault: null, segments: null };
    return {
        ...emptyNetwork(),
        nodes: [
            {
                ...node,
                id: "tank",
                domain: "fluid",
                role: "boundary",
                type: "tank",
                name: "Tank",
                x: 0,
                y: 0,
                settings: { mode: "fixed" },
            },
            {
                ...node,
                id: "feed",
                domain: "fluid",
                role: "interior",
                type: "junction",
                name: "Feed",
                x: 200,
                y: 0,
                settings: {},
            },
            {
                ...node,
                id: "out",
                domain: "fluid",
                role: "boundary",
                type: "outlet",
                name: "Out",
                x: 400,
                y: 0,
                settings: {},
            },
        ],
        edges: [
            {
                ...part,
                id: "mov",
                domain: "fluid",
                type: "valve",
                name: "MOV",
                x: 100,
                y: 0,
                settings: {},
                source: { node: "tank", port: "e" },
                target: { node: "feed", port: "w" },
                throttle: null,
            },
            {
                ...part,
                id: "inj",
                domain: "fluid",
                type: "orifice",
                name: "Injector",
                x: 300,
                y: 0,
                settings: {},
                source: { node: "feed", port: "e" },
                target: { node: "out", port: "w" },
                throttle: null,
            },
        ],
    };
}

const link = (key: string, quantity: string, role: string) => ({
    key,
    label: key,
    quantity,
    role,
    help: "",
    only_when: [],
    start_when: null,
    network_only: false,
});
const setting = (key: string) => ({
    key,
    label: key,
    quantity: "area",
    default: 1e-5,
    minimum: 0,
    maximum: null,
    choices: [],
    choice_labels: [],
    tunable: true,
    only_when: [],
    help: "",
});
const EDGE = [link("flow", "mass_flow", "sensor"), link("pressure_drop", "pressure_drop", "sensor")];
const CATALOG = new Map(
    [
        { type: "tank", links: [link("pressure", "pressure", "boundary")], settings: [] },
        { type: "junction", links: [link("pressure", "pressure", "sensor")], settings: [] },
        {
            type: "outlet",
            links: [link("pressure", "pressure", "boundary"), link("manifold", "pressure", "sensor")],
            settings: [],
        },
        { type: "valve", links: [link("command", "command", "command"), ...EDGE], settings: [setting("cda")] },
        { type: "orifice", links: EDGE, settings: [setting("cda")] },
    ].map((one) => [one.type, { ...one, label: one.type, kind: "node", help: "", outputs: [], details: [] }]),
) as unknown as ReadonlyMap<string, PartKind>;

const measured = (channel: string, anchor = false) => ({ channel, less: "", anchor, from: null, to: null });

test("a new test config is picked, and copies the picked one's channels; taken out, the one before is picked", () => {
    let network = feed();
    const first = addTest(network);
    network = changeTest(first.network, first.id, { dataset: 4, test: "Cold flow 3", start: 3 });
    network = setMeasured(network, "inj", "flow", measured("FM-1"));
    const second = addTest(network);
    expect(second.network.test).toBe(second.id);
    expect(activeTest(second.network)).toMatchObject({
        name: "Test 2",
        dataset: 4,
        measured: { "inj.flow": measured("FM-1") },
    });
    // Each config's channels are its own.
    network = setMeasured(second.network, "inj", "flow", measured("FM-2"));
    expect(network.tests[0]!.measured["inj.flow"]!.channel).toBe("FM-1");
    network = removeTest(network, second.id);
    expect(network.test).toBe(first.id);
    // A part taken out takes its measurements with it.
    expect(activeTest(removeItems(network, new Set(["inj"])))!.measured).toEqual({});
});

test("anchoring an edge's flow lets its ΔP go, as both move its CdA", () => {
    let network = addTest(feed()).network;
    network = setMeasured(network, "inj", "pressure_drop", measured("DP-1", true));
    network = setMeasured(network, "inj", "flow", measured("FM-1", true));
    expect(activeTest(network)!.measured["inj.pressure_drop"]!.anchor).toBe(false);
    expect(anchorsOf(network, CATALOG)).toEqual([{ part: "inj", link: "flow", start: null, end: null }]);
});

test("anchors that hold the model too tight are a red dot on the part they'd hold", () => {
    let network = addTest(feed()).network;
    network = setMeasured(network, "inj", "flow", measured("FM-1", true));
    expect(overConstrainedOf(network, CATALOG).size).toBe(0);
    // Every flow through the feed manifold anchored: what flows in has to flow out.
    network = setMeasured(network, "mov", "flow", measured("FM-2", true));
    expect(overConstrainedOf(network, CATALOG).get("feed")).toMatch(/^Every flow through it is anchored/);
    // Its pressure anchored instead holds it, so it can.
    expect(overConstrainedOf(setMeasured(network, "feed", "pressure", measured("PT-2", true)), CATALOG).size).toBe(0);
    // A ΔP between two held pressures: no CdA moves it.
    network = setMeasured(addTest(feed()).network, "feed", "pressure", measured("PT-2", true));
    network = setMeasured(network, "mov", "pressure_drop", measured("DP-1", true));
    expect(overConstrainedOf(network, CATALOG).get("mov")).toMatch(/held by the pressures at both its ends/);
});

test("a measured link with no channel, or one its test doesn't have, is an orange dot", () => {
    let network = addTest(feed()).network;
    network = setMeasured(network, "inj", "flow", measured(""));
    expect(testUnsetOf(network, CATALOG, null).get("inj")).toBe("Pick the channel its flow is measured by in Test 1");
    expect(testUnsetOf(network, CATALOG, null).get("")).toBe("Pick the Yorg test Test 1 is of");
    network = changeTest(setMeasured(network, "inj", "flow", measured("FM-9")), network.test, {
        dataset: 1,
        test: "Cold flow 3",
    });
    expect(testUnsetOf(network, CATALOG, new Set(["FM-1"])).get("inj")).toBe(
        "Cold flow 3 has no channel FM-9: pick another",
    );
});

test("what a fit found is applied in one change, marked fitted, until it's changed by hand", () => {
    let network = applyFound(
        feed(),
        [
            { part: "inj", key: "cda", value: 2e-5 },
            { part: "mov", key: "cda", value: 6e-5 },
        ],
        {
            how: "fit",
            test: "Test 1",
            at: "2026-12-18T03:00:00Z",
        },
    );
    expect(network.edges.map((one) => [one.settings.cda, one.fitted.cda?.test])).toEqual([
        [6e-5, "Test 1"],
        [2e-5, "Test 1"],
    ]);
    network = setSetting(network, "inj", "cda", 2.5e-5);
    expect(network.edges.find((one) => one.id === "inj")!.fitted).toEqual({});
    // Kept with the network, and read back.
    const read = readNetwork(JSON.parse(JSON.stringify(network)));
    expect(read.edges.find((one) => one.id === "mov")!.fitted.cda).toEqual({
        how: "fit",
        test: "Test 1",
        at: "2026-12-18T03:00:00Z",
        before: null,
    });
    // Reverted: what it was before the fit (here, none set: its default), and not fitted any more.
    const reverted = revertFit(read, "mov", "cda").edges.find((one) => one.id === "mov")!;
    expect([reverted.settings.cda, reverted.fitted]).toEqual([undefined, {}]);
});

test("a wire selected is taken out on its own: its edge stays, let go at that end", () => {
    let network = three();
    network = wire(network, { part: "p1", port: "e" }, { part: "p3", end: null });
    network = wire(network, { part: "p3", end: null }, { part: "p2", port: "w" });
    const cut = removeItems(network, new Set([wireKey("p3", "target")]));
    expect([edge(cut).source, edge(cut).target]).toEqual([{ node: "p1", port: "e" }, null]);
    expect(cut.nodes).toHaveLength(2);
    expect(wireOf("p3:source")).toEqual({ edge: "p3", end: "source" });
    expect(wireOf("p3")).toBeNull();
});

test("a run's error against what was measured is its root mean square, at the measured times within the run", () => {
    let network = addTest(feed()).network;
    network = setMeasured(network, "inj", "flow", measured("FM-1"));
    const errors = errorsOf(
        { "inj.flow": { name: "FM-1", t: [0, 0.5, 1, 5], v: [1, 1, 1, 9] } },
        { times: [0, 1], series: { "inj.mass_flow": [1, 3] } },
        network,
        CATALOG,
    );
    // At 0, 0.5, and 1 (5 is past the run): off by 0, 1, and 2.
    expect(errors["inj.flow"]).toBeCloseTo(Math.sqrt(5 / 3), 12);
});

// --- what a fluid node holds ---------------------------------------------------------------------------------------

const FLUIDS = new Map([
    ["user:3", { ref: "user:3", name: "Jet-A", phase: "liquid" as const, custom: true }],
    ["user:4", { ref: "user:4", name: "Argon mix", phase: "gas" as const, custom: true }],
]);
const NODE_KINDS = new Map(
    ["tank", "junction", "gas_junction", "source", "outlet"].map((type) => [
        type,
        { type, links: [link("pressure", "pressure", "boundary")], settings: [] } as unknown as PartKind,
    ]),
);

/** A boundary node, an interior node, and an edge from the first to the second, the nodes holding what's given. */
function holding(inside: string[], boundary: string[] = ["liquid:Water"]): Network {
    let network = three();
    network = wire(network, { part: "p2", port: "w" }, { part: "p3", end: null });
    network = wire(network, { part: "p3", end: null }, { part: "p1", port: "e" });
    const mix = (refs: string[]) => ({
        basis: "volume" as const,
        rows: refs.map((fluid) => ({ fluid, x: 1 / refs.length })),
    });
    network = setMix(network, "p1", mix(inside));
    network = setMix(network, "p2", mix(boundary));
    return { ...network, fluids: [...new Set([...inside, ...boundary])] };
}

const typeOf = (network: Network, id: string) => {
    const node = network.nodes.find((one) => one.id === id)!;
    return node.settings.mode ? `${node.type} (${node.settings.mode})` : node.type;
};

test("a fluid node runs as what it holds, where it is", () => {
    const settled = (inside: string[], boundary?: string[]) => settle(holding(inside, boundary), FLUIDS, NODE_KINDS);
    expect(typeOf(settled(["liquid:Water", "gas:Nitrogen"]), "p1")).toBe("tank (ullage)");
    expect(typeOf(settled(["gas:Helium"]), "p1")).toBe("gas_junction");
    expect(typeOf(settled(["user:3"]), "p1")).toBe("junction");
    expect(typeOf(settled(["liquid:Water"]), "p2")).toBe("tank (fixed)");
    expect(typeOf(settled(["gas:Helium"], ["gas:Nitrogen"]), "p2")).toBe("source");
    // A boundary the edges only point into is an outlet, whatever it holds, where another node says what's in the
    // lines; else it's what they're filled from, whichever way they're drawn.
    const into = (inside: string[]) => settle(reverse(holding(inside), "p3"), FLUIDS, NODE_KINDS);
    expect(typeOf(into(["liquid:Water", "gas:Nitrogen"]), "p2")).toBe("outlet");
    expect(typeOf(into(["liquid:Water"]), "p2")).toBe("tank (fixed)");
    // Not known yet (a user-defined fluid before the library's read): no type, and nothing changed.
    expect(typeOf(settle(holding(["user:3"]), new Map(), NODE_KINDS), "p1")).toBe("");
    const blank = three();
    expect(settle(blank, FLUIDS, NODE_KINDS)).toBe(blank);
});

test("a boundary's pressure and temperature over time are kept, whatever it holds or runs as", () => {
    const over = (value: number) => ({
        source: "table" as const,
        rows: [
            [0, value],
            [1, value * 2],
        ] as [number, number][],
    });
    let network = settle(holding(["liquid:Water"], ["liquid:Water"]), FLUIDS, NODE_KINDS);
    network = setInput(setInput(network, "p2", "pressure", over(2e6)), "p2", "temperature", over(250));
    // What it holds cleared, for another fluid to be picked; then a gas instead of a liquid.
    for (const rows of [[], [{ fluid: "gas:Helium", x: 1 }]]) {
        network = settle(setMix(network, "p2", { basis: "volume", rows }), FLUIDS, NODE_KINDS);
        expect(Object.keys(network.nodes.find((one) => one.id === "p2")!.inputs)).toEqual(["pressure", "temperature"]);
    }
});

test("a node saved with a wall, or a gas model of its own, is read without them", () => {
    const network = holding(["liquid:Water", "gas:Nitrogen"]);
    const wall = { wall: "vessel", wall_mass: 5, wall_specific_heat: 900, wall_temperature: 293, heat_transfer: 20 };
    const settings = { volume: 0.02, pressure: 2e6, temperature: 290 };
    const saved = {
        ...network,
        run: { mode: "transient", length: 2, dt: 0.01, rtol: 1e-6 },
        nodes: network.nodes.map((one) => ({ ...one, settings: { ...settings, ...wall, gas_model: "ideal" } })),
    };
    const read = readNetwork(JSON.parse(JSON.stringify(saved)));
    expect(read.nodes.map((one) => one.settings)).toEqual([settings, settings]);
    expect(read.run.gas_model).toBe("ideal"); // the network's now, as its nodes were
});

test("what a fluid node can't hold, or hasn't been given, makes it underdefined", () => {
    const problem = (network: Network, id = "p1") =>
        problemsOf(settle(network, FLUIDS, NODE_KINDS), NODE_KINDS, FLUIDS).get(id);
    expect(problem(three())).toBe("Pick what it holds: add a fluid to its concentration");
    let network = holding(["liquid:Water", "gas:Nitrogen"]);
    expect(problem(network)).toBe("Set its volume");
    network = setSetting(
        setSetting(setSetting(network, "p1", "volume", 0.02), "p1", "pressure", 2e6),
        "p1",
        "temperature",
        290,
    );
    expect(problem(network)).toBeUndefined();
    expect(problem({ ...network, fluids: ["liquid:Water"] })).toBe(
        "Nitrogen isn't one of the network's fluids: pick it in Properties > Fluids",
    );
    const rows = (mix: [string, number | null][]) =>
        setMix(network, "p1", { basis: "mass", rows: mix.map(([fluid, x]) => ({ fluid, x })) });
    expect(
        problem(
            rows([
                ["liquid:Water", 0.5],
                ["gas:Nitrogen", 0.4],
            ]),
        ),
    ).toBe("Its fractions add up to 0.9, not 1");
    expect(problem(rows([["liquid:Water", null]]))).toBe("Give each fluid it holds a fraction from 0 to 1");
    expect(problem(rows([["", 1]]))).toBe("Pick each fluid it holds");
    const many = { ...network, fluids: [...network.fluids, "gas:Helium", "user:4"] };
    const of = (mix: [string, number][]) =>
        problem(setMix(many, "p1", { basis: "mass", rows: mix.map(([fluid, x]) => ({ fluid, x })) }));
    expect(
        of([
            ["gas:Nitrogen", 0.5],
            ["gas:Helium", 0.5],
        ]),
    ).toBe("It holds a mix of gases: FullFlow runs one gas in a node, for now");
    expect(of([["user:4", 1]])).toBe("Argon mix is a user-defined gas: FullFlow doesn't run those yet");
    // A boundary has no volume, and may follow its pressure over time instead of a constant.
    expect(problem(network, "p2")).toBe("Set its pressure");
});

test("a network from before nodes held fluids gets what each held from its settings, or from upstream", () => {
    const old = {
        format: 1,
        nodes: [
            {
                id: "tank",
                type: "tank",
                name: "Tank",
                x: 0,
                y: 0,
                settings: {
                    fluid: "Ethanol",
                    mode: "ullage",
                    volume: 0.02,
                    liquid_volume: 0.005,
                    gas: "Helium",
                    gas_temperature: 280,
                },
            },
            { id: "feed", type: "junction", name: "Feed", x: 100, y: 0, settings: {} },
            { id: "copv", type: "source", name: "COPV", x: 0, y: 100, settings: {}, role: "boundary" },
            {
                id: "custom",
                type: "tank",
                name: "Custom",
                x: 0,
                y: 200,
                settings: { fluid: "Custom" },
                role: "boundary",
            },
            { id: "new", type: "", name: "New", x: 0, y: 300, settings: {} },
        ],
        edges: [
            { id: "mov", type: "valve", name: "MOV", x: 50, y: 0, source: { node: "tank" }, target: { node: "feed" } },
        ],
    };
    const network = readNetwork(old);
    const mixOf = (id: string) => network.nodes.find((one) => one.id === id)!.mix;
    expect(mixOf("tank")).toEqual({
        basis: "volume",
        rows: [
            { fluid: "liquid:Ethanol", x: 0.25 },
            { fluid: "gas:Helium", x: 0.75 },
        ],
    });
    expect(network.nodes[0]!.settings.temperature).toBe(280); // the ullage's, as its one temperature
    expect(mixOf("feed")).toEqual({ basis: "volume", rows: [{ fluid: "liquid:Ethanol", x: 1 }] });
    expect(mixOf("copv")).toEqual({ basis: "volume", rows: [{ fluid: "gas:Nitrogen", x: 1 }] });
    expect(mixOf("custom")!.rows).toEqual([{ fluid: "", x: 1 }]); // a Custom liquid: picked again
    expect(mixOf("new")).toEqual({ basis: "mass", rows: [] });
    expect(network.fluids).toEqual(["liquid:Ethanol", "gas:Helium", "gas:Nitrogen"]);
    // Read again (as it's saved), it's the same.
    expect(readNetwork(JSON.parse(JSON.stringify(network)))).toEqual(network);
});

test("a relief valve says what it lacks, and what its pressures can't be", () => {
    const setting = (key: string, more: object = {}) => ({
        ...{ key, label: key, quantity: "pressure_drop", default: null, optional: false, minimum: 1, maximum: 1e9 },
        ...{ choices: [], choice_labels: [], only_when: [], help: "", tunable: false },
        ...more,
    });
    const RELIEF = new Map([
        ...KINDS,
        [
            "relief_valve",
            {
                type: "relief_valve",
                settings: [
                    setting("cda", { label: "CdA fully open", minimum: 1e-12 }),
                    setting("set_pressure", { label: "Set pressure" }),
                    setting("cracking_pressure", { label: "Cracking pressure", optional: true }),
                    setting("cracking_margin", { label: "Cracking margin", optional: true, minimum: 0.001 }),
                    setting("reseat_pressure", { label: "Reseat pressure", optional: true }),
                ],
            },
        ] as never,
    ]);
    const says = (settings: Record<string, number | string>) => {
        const network = three();
        const ready = connect(connect(network, "p3", "source", { node: "p1", port: "e" }), "p3", "target", {
            node: "p2",
            port: "w",
        });
        const with_ = { ...ready, edges: ready.edges.map((one) => ({ ...one, type: "relief_valve", settings })) };
        return problemsOf(with_, RELIEF).get("p3");
    };
    expect(says({})).toBe("Set its CdA fully open");
    expect(says({ cda: 1e-5 })).toBe("Set its set pressure");
    const sized = { cda: 1e-5, set_pressure: 100 };
    expect(says(sized)).toBe("Set its cracking pressure, or its cracking margin");
    expect(says({ ...sized, cracking_pressure: 90, cracking_margin: 0.1 })).toMatch(/clear one/);
    expect(says({ ...sized, cracking_pressure: 100 })).toMatch(/has to be below its set pressure/);
    expect(says({ ...sized, cracking_margin: 0.1, reseat_pressure: 95 })).toMatch(/can't be above its cracking/);
    expect(says({ ...sized, cracking_margin: 0.1, reseat_pressure: 95, stay_open: "yes" })).toBeUndefined();
    expect(says({ ...sized, cracking_margin: 0.1, reseat_pressure: 90 })).toBeUndefined();
    expect(crackingOf({ set_pressure: 100, cracking_margin: 0.1 })).toEqual({ pressure: 90, margin: 0.1 });
    expect(crackingOf({ set_pressure: 100, cracking_pressure: 75 })).toEqual({ pressure: 75, margin: 0.25 });
    expect(crackingOf({ cracking_margin: 0.1 }).pressure).toBeNull();
});

test("solids: a heat edge between two solids is conduction, and its other types gray out by its nodes", () => {
    let network = emptyNetwork();
    network = addPart(network, { domain: "thermal", place: "interior" }, { x: 0, y: 0 }).network; // p1
    network = addPart(network, { domain: "thermal", place: "boundary" }, { x: 200, y: 0 }).network; // p2
    network = addPart(network, { domain: "fluid", place: "interior" }, { x: 0, y: 200 }).network; // p3
    network = wire(network, { part: "p1", port: "e" }, { part: "p2", port: "w" }); // p4
    network = wire(network, { part: "p1", port: "s" }, { part: "p3", port: "n" }); // p5
    network = settle(network, new Map(), KINDS);
    expect(network.nodes.map((one) => one.type)).toEqual(["solid", "solid_boundary", ""]);
    expect(edge(network, "p4")).toMatchObject({ domain: "thermal", type: "conduction" });
    expect(edge(network, "p5")).toMatchObject({ domain: "thermal", type: "" });
    const grayed = (id: string) =>
        heatChoices(network, edge(network, id))
            .filter((one) => one.disabled)
            .map((one) => one.type);
    expect(grayed("p4")).toEqual(["convection", "radiation"]);
    expect(grayed("p5")).toEqual(["conduction"]);
    // A solid boundary connects only to solids inside the network.
    network = connect(network, "p4", "source", { node: "p3", port: "e" });
    network = settle(network, new Map(), KINDS);
    expect(edge(network, "p4").type).toBe("");
    expect(problemsOf(network, KINDS).get("p4")).toBe(
        "Node 2 is a solid boundary: it connects only to solids inside the network",
    );
});

test("solids: a solid's mass or volume is worked out from its material's density, and what it lacks is said", () => {
    const steel = { ref: "material:Steel", name: "Steel", custom: false, density: 8000 };
    const materials = new Map([[steel.ref, steel]]);
    expect(sizeOf({ mass: 4 }, steel)).toEqual({ typed: "mass", mass: 4, volume: 0.0005 });
    expect(sizeOf({ volume: 0.001 }, steel)).toEqual({ typed: "volume", mass: 8, volume: 0.001 });
    expect(sizeOf({}, steel).typed).toBeNull();
    let network = addPart(emptyNetwork(), { domain: "thermal", place: "interior" }, { x: 0, y: 0 }).network;
    network = settle(network, new Map(), KINDS);
    const said = () => problemsOf(network, KINDS, new Map(), materials).get("p1");
    expect(said()).toBe("Pick its material");
    network = setSetting(network, "p1", "material", steel.ref);
    expect(said()).toBe("Steel isn't one of the network's materials: pick it in Properties > Materials");
    network = { ...network, materials: [steel.ref] };
    expect(said()).toBe("Set its temperature");
    network = setSetting(network, "p1", "temperature", 300);
    expect(said()).toBe("Set its mass or its volume");
    network = setSetting(network, "p1", "volume", 0.001);
    expect(said()).toBeUndefined();
});

test("solids: a heat edge's numbers are its type's, a convection edge's coefficient its correlation's", () => {
    let network = emptyNetwork();
    network = addPart(network, { domain: "thermal", place: "interior" }, { x: 0, y: 0 }).network;
    network = addPart(network, { domain: "fluid", place: "interior" }, { x: 200, y: 0 }).network;
    network = wire(network, { part: "p1", port: "e" }, { part: "p2", port: "w" });
    network = settle(network, new Map(), KINDS);
    const said = () => problemsOf(network, KINDS).get("p3");
    expect(said()).toBe("Pick its type");
    network = { ...network, edges: network.edges.map((one) => ({ ...one, type: "convection" })) };
    expect(said()).toBe("Set its area");
    network = setSetting(network, "p3", "area", 0.1);
    expect(said()).toBe("Set its coefficient");
    network = setSetting(network, "p3", "correlation", "VerticalPlateConvection");
    expect(said()).toBe("Set its characteristic length");
    network = setSetting(network, "p3", "characteristic_length", 0.3);
    expect(said()).toBeUndefined();
    network = setSetting(network, "p3", "correlation", "HorizontalPlateConvection");
    expect(said()).toBeUndefined();
    // Legacy FullFlow 5 correlation keys read back as VerticalPlateConvection.
    const legacy = readNetwork({
        ...network,
        edges: network.edges.map((one) => ({ ...one, settings: { ...one.settings, correlation: "ChurchillChu" } })),
    });
    expect(legacy.edges[0]!.settings.correlation).toBe("VerticalPlateConvection");
    const legacyNatural = readNetwork({
        ...network,
        edges: network.edges.map((one) => ({
            ...one,
            settings: { ...one.settings, correlation: "NaturalConvection" },
        })),
    });
    expect(legacyNatural.edges[0]!.settings.correlation).toBe("VerticalPlateConvection");
    network = { ...network, edges: network.edges.map((one) => ({ ...one, type: "radiation" })) };
    expect(said()).toBe("Set its solid's emissivity"); // its view factor is 1 until it's typed
    network = setSetting(network, "p3", "emissivity_solid", 1.5);
    expect(said()).toBe("Its solid's emissivity has to be more than 0 and at most 1");
});
