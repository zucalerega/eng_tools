import { beforeAll, expect, test } from "vitest";
import { measuredFromPiper } from "../src/fullflow/measured";
import {
    addFromPiper,
    addTest,
    disconnectDiagram,
    emptyNetwork,
    isEdge,
    linkedValue,
    linkStateOf,
    NODE_SETTINGS,
    partsOf,
    partsOfModel,
    readNetwork,
    refreshDiagram,
    revertToLink,
    setInput,
    setMix,
    setRole,
    setSetting,
    settle,
    type Network,
    type NetworkNode,
    type Part,
    type Taken,
} from "../src/fullflow/network";
import { withSolids } from "../src/fullflow/solids";
import { documentOf, emptyDrawing, type Drawing } from "../src/piper/drawing";
import { addPart, connect, updateLine, updatePart } from "../src/piper/edit";
import { presetOf } from "../src/piper/library/index";
import { modelOf } from "../src/piper/linking";
import { coldFlow, pressurizedFlow } from "../src/piper/sim/examples";
import type { Catalog } from "../src/systemModels";
import { Team } from "./team";

// A Piper diagram's parts in a FullFlow network (src/piper/linking.tsx, src/fullflow/network.ts): what each is, where
// it goes, and how a part taken from Piper stands with its Piper part, as either side changes.

let catalog: Catalog;
let kinds: Map<string, Catalog["parts"][number]>;
const FLUIDS = new Map(); // FullFlow's own fluids are told apart by their references alone

beforeAll(async () => {
    catalog = await (await Team.create()).networkCatalog();
    kinds = withSolids(catalog.parts);
});

const DIAGRAM = { id: 7, name: "Cold flow", version: 3 };
const made = (drawing: Drawing, version = 3) => {
    const model = modelOf(documentOf(drawing), catalog, { ...DIAGRAM, version });
    return { model, made: partsOfModel(model, FLUIDS, kinds) };
};
const named = (network: Network, name: string): Part => partsOf(network).find((one) => one.name === name)!;
const freshOf = (network: Network) =>
    new Map<string, Taken>(partsOf(network).map((one) => [one.piper!.id, one.piper!.taken]));

test("a P&ID's model comes over as nodes and edges, laid out as drawn, each linked to its Piper part", () => {
    const { model, made: parts } = made(coldFlow());
    expect(model.findings).toEqual([]);
    const types = model.parts.map((one) => `${one.place} ${one.type}`).sort();
    expect(types).toContain("node tank");
    expect(types).toContain("edge valve");
    // Each node holds what the P&ID says: the tank its water (and its ullage's gas), the points between parts what
    // comes to them, and each is placed where its Piper part is.
    for (const node of parts.nodes) {
        expect(node.mix?.rows.length).toBeGreaterThan(0);
        expect(node.mix?.rows.every((row) => row.fluid)).toBe(true);
    }
    const tank = model.parts.find((one) => one.type === "tank")!;
    expect(tank.symbol?.kind).toBe("tank");
    expect(tank.from.length).toBeGreaterThan(0);
    for (const edge of parts.edges) {
        expect(edge.source).not.toBeNull();
        expect(edge.target).not.toBeNull();
    }
    expect(new Set(partsOf(parts).map((one) => one.name)).size).toBe(partsOf(parts).length);
    expect(partsOf(parts).every((one) => one.piper?.diagram === 7)).toBe(true);
});

test("a P&ID's parts are spread out as FullFlow draws them: none on top of another", () => {
    // FullFlow draws a point between parts as a box, where Piper drew lines meeting, so a line modeled as one and
    // the point it runs into mustn't both sit halfway along it.
    const { model } = made(coldFlow());
    for (const [i, one] of model.parts.entries()) {
        for (const other of model.parts.slice(i + 1)) {
            expect(
                Math.hypot(one.x - other.x, one.y - other.y),
                `${one.name} and ${other.name}`,
            ).toBeGreaterThanOrEqual(80);
        }
    }
});

test("what nobody set in Piper is left blank to fill in, not at a default that looks like Piper's", () => {
    const { model, made: parts } = made(pressurizedFlow());
    const blank = (network: Network, name: string) => {
        const node = named(network, name);
        const wrong = isEdge(node) ? [] : NODE_SETTINGS.filter((key) => node.settings[key] === undefined);
        return wrong.sort();
    };
    expect(model.parts.find((one) => one.type === "outlet")!.settings).toEqual({});
    expect(blank(parts, "TK-1")).toEqual(["temperature"]); // its volume and pressure are set in Piper
    expect(blank(parts, "PT-PRESS")).toEqual(["temperature", "volume"]);
    expect(blank(parts, "Vent")).toContain("pressure");

    // A tank whose fluid and ullage nobody gave: no water, no nitrogen, and no fraction.
    const drawing = pressurizedFlow();
    const bare = made({
        ...drawing,
        parts: drawing.parts.map((part) =>
            part.tag === "TK-1" ? { ...part, sim: undefined, props: { ...part.props, fluid: "" } } : part,
        ),
    });
    const tank = named(bare.made, "TK-1") as NetworkNode;
    expect(tank.mix!.rows).toEqual([
        { fluid: "", x: null },
        { fluid: "gas:Nitrogen", x: null }, // the gas its lines carry
    ]);
    expect(blank(bare.made, "TK-1")).toEqual(["pressure", "temperature", "volume"]);
});

test("what Piper doesn't say, filled in here, is the network's own: not marked, and kept as Piper changes", () => {
    const drawing = pressurizedFlow();
    const unsaid = (fluid: string): Drawing => ({
        ...drawing,
        parts: drawing.parts.map((part) =>
            part.tag === "TK-1" ? { ...part, sim: undefined, props: { ...part.props, fluid } } : part,
        ),
    });
    const { model, made: parts } = made(unsaid("water"));
    let network = addFromPiper(emptyNetwork(), parts, model, null, null).network;
    const tank = () => named(network, "TK-1") as NetworkNode;
    network = setSetting(network, tank().id, "pressure", 2e6);
    network = setMix(network, tank().id, {
        basis: "volume",
        rows: [
            { fluid: "liquid:Water", x: 0.75 },
            { fluid: "gas:Nitrogen", x: 0.25 },
        ],
    });
    network = settle(network, FLUIDS, kinds);
    const state = (fresh: Map<string, Taken>) => linkStateOf(tank(), fresh, kinds.get(tank().type));
    expect(state(freshOf(parts))).toEqual({ edited: false, changed: false, broken: false });
    expect(linkedValue(tank(), "pressure")).toBeNull();
    expect(linkedValue(tank(), "mix")).toBe("linked"); // it's the water Piper says

    // Its liquid changed in Piper: refreshed, with what was filled in here kept.
    const later = freshOf(made(unsaid("ethanol"), 4).made);
    expect(state(later)?.changed).toBe(true);
    network = refreshDiagram(network, { diagram: 7, name: "Pressurized", version: 4 }, later, kinds);
    expect(tank().settings.pressure).toBe(2e6);
    expect(tank().mix).toEqual({
        basis: "volume",
        rows: [
            { fluid: "liquid:Ethanol", x: 0.75 },
            { fluid: "gas:Nitrogen", x: 0.25 },
        ],
    });
});

test("a relief valve comes over as one, with its Set field's pressure and the rest blank to fill in", () => {
    const relieved = (props: Record<string, string>, port = "right-upper", fluid = "gn2") => {
        let drawing = pressurizedFlow();
        const tank = drawing.parts.find((one) => one.tag === "TK-1")!;
        const valve = addPart(drawing, presetOf("relief-valve")!, { x: tank.x + 300, y: tank.y - 200 });
        const vent = addPart(valve.drawing, presetOf("vent")!, { x: tank.x + 420, y: tank.y - 200 });
        drawing = updatePart(vent.drawing, valve.id, (part) => ({
            ...part,
            tag: "PRV-1",
            props: { ...part.props, ...props },
        }));
        for (const [from, to] of [
            [
                { part: tank.id, port },
                { part: valve.id, port: "in" },
            ],
            [
                { part: valve.id, port: "out" },
                { part: vent.id, port: "in" },
            ],
        ] as const) {
            const joined = connect(drawing, from, to)!;
            drawing = updateLine(joined.drawing, joined.id, (line) => ({ ...line, fluid }));
        }
        return made(drawing);
    };
    // 500 psig, as Piper keeps it (Pa).
    const { model, made: parts } = relieved({ set: "3447378.64659" });
    const valve = named(parts, "PRV-1");
    expect(valve.type).toBe("relief_valve");
    expect(valve.settings).toEqual({ set_pressure: 3447378.64659 });
    expect(model.left.filter((one) => one.includes("PRV-1"))).toEqual([]);
    expect(named(relieved({ set: "" }).made, "PRV-1").settings).toEqual({});

    // Worked by a channel of its own, it follows that, and Import says so.
    const driven = relieved({ set: "3447378.64659", channel: "RV-1 command" });
    expect(named(driven.made, "PRV-1").type).toBe("gas_valve");
    expect(driven.model.left.join()).toMatch(/PRV-1 comes in as a valve its Test data channel opens/);

    // Straight off the tank's liquid, FullFlow would take the ullage's gas: said too.
    expect(relieved({}, "right-lower", "water").model.left.join()).toMatch(/PRV-1 is in liquid lines straight off/);
});

test("a part taken when defaults came over with it isn't marked for their being gone, and keeps them", () => {
    const { model, made: parts } = made(coldFlow());
    let network = addFromPiper(emptyNetwork(), parts, model, null, null).network;
    const vent = network.nodes.find((one) => one.type === "outlet")!;
    network = {
        ...network,
        nodes: network.nodes.map((node) =>
            node.id === vent.id
                ? {
                      ...node,
                      settings: { pressure: 101325 },
                      piper: { ...node.piper!, taken: { ...node.piper!.taken, settings: { pressure: 101325 } } },
                  }
                : node,
        ),
    };
    const now = () => network.nodes.find((one) => one.id === vent.id)!;
    const fresh = freshOf(parts);
    expect(linkStateOf(now(), fresh, kinds.get("outlet"))).toEqual({ edited: false, changed: false, broken: false });
    network = revertToLink(network, vent.id, fresh.get(vent.piper!.id), kinds.get("outlet"));
    expect(now().settings.pressure).toBe(101325);
});

test("an edge brings only what's set in Piper, and what FullFlow has no such setting for is said", () => {
    const drawing = coldFlow();
    const valve = drawing.parts.find((one) => one.tag === "MOV-01")!;
    const tank = drawing.parts.find((one) => one.kind === "tank")!;
    const set = (id: string, settings: Record<string, number | string>) => (one: Drawing["parts"][number]) =>
        one.id === id ? { ...one, sim: { as: "", settings } } : one;
    const { model } = made({
        ...drawing,
        parts: drawing.parts.map(set(valve.id, { cda: 5e-5 })).map(set(tank.id, { mode: "ullage", wall_mass: 9 })),
    });
    expect(model.parts.find((one) => one.name === "MOV-01")!.settings).toEqual({ cda: 5e-5, position: 0 }); // normally closed
    const taken = model.parts.find((one) => one.type === "tank")!;
    expect(Object.keys(taken.settings).filter((key) => key.includes("wall") || key === "gas_model")).toEqual([]);
    expect(model.left).toEqual([
        `${taken.name}'s wall isn't taken: draw it in FullFlow as a solid node, with a heat edge.`,
    ]);
});

test("each value of a linked part says whether it's as in Piper, or changed here", () => {
    const { model, made: parts } = made(coldFlow());
    const network = addFromPiper(emptyNetwork(), parts, model, null, null).network;
    const tank = network.nodes.find((one) => one.type === "tank")!;
    const at = (of: Network, key: string) => {
        const part = partsOf(of).find((one) => one.id === tank.id)!;
        return linkedValue(part, key);
    };
    expect([at(network, "name"), at(network, "pressure"), at(network, "mix")]).toEqual(["linked", "linked", "linked"]);
    expect(at(network, "temperature")).toBeNull(); // not set in Piper
    expect(at(setSetting(network, tank.id, "temperature", 280), "temperature")).toBeNull(); // so it's typed here
    const changed = setSetting(network, tank.id, "pressure", 2e5);
    expect([at(changed, "pressure"), at(changed, "name")]).toEqual(["edited", "linked"]);
    // Over time, it isn't Piper's value either: the part says so too, until it's reverted.
    const rows: [number, number][] = [
        [0, 1e5],
        [1, 2e5],
    ];
    const followed = setInput(network, tank.id, "pressure", { source: "table", rows });
    expect(at(followed, "pressure")).toBe("edited");
    const part = (of: Network) => partsOf(of).find((one) => one.id === tank.id)!;
    expect(linkStateOf(part(followed), freshOf(parts), kinds.get("tank"))?.edited).toBe(true);
    const back = revertToLink(followed, tank.id);
    expect([at(back, "pressure"), part(back).inputs]).toEqual(["linked", {}]);
});

test("added to a network, a diagram's parts are linked, connected, and added only once", () => {
    const { model, made: parts } = made(coldFlow());
    const first = addFromPiper(emptyNetwork(), parts, model, null, null);
    expect(first.network.piper).toEqual([{ diagram: 7, name: "Cold flow", version: 3 }]);
    expect(first.ids.size).toBe(partsOf(parts).length);
    const fresh = freshOf(parts);
    for (const part of partsOf(first.network)) {
        expect(linkStateOf(part, fresh, kinds.get(part.type))).toEqual({
            edited: false,
            changed: false,
            broken: false,
        });
    }
    // Every edge goes to nodes of the network, by their ids there.
    const ids = new Set(first.network.nodes.map((one) => one.id));
    expect(first.network.edges.every((one) => ids.has(one.source!.node) && ids.has(one.target!.node))).toBe(true);
    // Again: nothing's added twice.
    const again = addFromPiper(first.network, parts, model, null, null);
    expect(again.ids.size).toBe(0);
    expect(partsOf(again.network)).toHaveLength(partsOf(first.network).length);
    // Kept and read back, the links are as they were.
    const read = readNetwork(JSON.parse(JSON.stringify(first.network)));
    expect(read.piper).toEqual(first.network.piper);
    expect(partsOf(read).map((one) => one.piper)).toEqual(partsOf(first.network).map((one) => one.piper));
});

test("one edge picked brings the nodes it goes to, and connects to those already there", () => {
    const { model, made: parts } = made(coldFlow());
    const valve = parts.edges.find((one) => one.type === "valve")!;
    const picked = addFromPiper(emptyNetwork(), parts, model, new Set([valve.id]), { x: 500, y: 500 });
    expect(picked.network.edges).toHaveLength(1);
    expect(picked.network.nodes).toHaveLength(2);
    const others = parts.edges.filter((one) => one.id !== valve.id && one.source?.node === valve.target?.node);
    if (others.length > 0) {
        const more = addFromPiper(picked.network, parts, model, new Set([others[0]!.id]), null);
        const edge = more.network.edges.find((one) => one.piper?.id === others[0]!.id)!;
        const shared = picked.network.nodes.find((one) => one.piper?.id === valve.target?.node)!;
        expect(edge.source?.node).toBe(shared.id);
    }
});

test("changed here, a part's dot goes gray until it's reverted; changed in Piper, it's refreshed", () => {
    const drawing = coldFlow();
    const { model, made: parts } = made(drawing);
    const valve = parts.edges.find((one) => one.type === "valve")!;
    let network = addFromPiper(emptyNetwork(), parts, model, null, null).network;
    const mine = network.edges.find((one) => one.piper?.id === valve.id)!;
    const fresh = freshOf(parts);

    const edited = setSetting(network, mine.id, "cda", 4.2e-5);
    expect(linkStateOf(named(edited, mine.name), fresh, kinds.get("valve"))?.edited).toBe(true);
    const reverted = revertToLink(edited, mine.id);
    expect(linkStateOf(named(reverted, mine.name), fresh, kinds.get("valve"))?.edited).toBe(false);
    expect(named(reverted, mine.name).settings.cda).toBe(mine.settings.cda);

    // In Piper, the valve's CdA changes: marked, and refreshed (a part changed here is left for Revert to link).
    const piperPart = drawing.parts.find((one) => valve.piper!.from.includes(one.id))!;
    const changed = {
        ...drawing,
        parts: drawing.parts.map((one) =>
            one.id === piperPart.id ? { ...one, sim: { as: "", settings: { ...one.sim?.settings, cda: 9e-5 } } } : one,
        ),
    };
    const later = made(changed, 4);
    const now = freshOf(later.made);
    expect(linkStateOf(mine, now, kinds.get("valve"))).toEqual({ edited: false, changed: true, broken: false });
    network = refreshDiagram(network, { diagram: 7, name: "Cold flow", version: 4 }, now, kinds);
    expect(named(network, mine.name).settings.cda).toBe(9e-5);
    expect(network.piper[0]!.version).toBe(4);
    expect(linkStateOf(named(network, mine.name), now, kinds.get("valve"))).toEqual({
        edited: false,
        changed: false,
        broken: false,
    });

    // Gone from Piper: its link's broken, and it stays.
    const gone = new Map([...now].filter(([id]) => id !== valve.id));
    expect(linkStateOf(named(network, mine.name), gone, kinds.get("valve"))?.broken).toBe(true);

    // Disconnected: no longer listed, and its parts are FullFlow's own.
    const let_go = disconnectDiagram(network, 7);
    expect(let_go.piper).toEqual([]);
    expect(partsOf(let_go).every((one) => one.piper === null)).toBe(true);
});

test("a pump in liquid lines is FullFlow's pump", () => {
    let drawing = emptyDrawing();
    const place = (preset: string, x: number) => {
        const added = addPart(drawing, presetOf(preset)!, { x, y: 0 });
        drawing = added.drawing;
        return added.id;
    };
    const tank = place("tank", 0);
    const pump = place("pump", 200);
    const vent = place("vent", 400);
    drawing = updatePart(drawing, tank, (part) => ({ ...part, props: { ...part.props, fluid: "water" } }));
    drawing = updatePart(drawing, pump, (part) => ({ ...part, tag: "P-1", props: { ...part.props, flow: "0.002" } }));
    for (const [from, fromPort, to, toPort] of [
        [tank, "bottom", pump, "in"],
        [pump, "out", vent, "in"],
    ] as const) {
        const joined = connect(drawing, { part: from, port: fromPort }, { part: to, port: toPort })!;
        drawing = updateLine(joined.drawing, joined.id, (line) => ({ ...line, fluid: "water" }));
    }
    const model = modelOf(documentOf(drawing), catalog, DIAGRAM);
    const pumped = model.parts.find((one) => one.type === "pump");
    expect(pumped?.name).toBe("P-1");
    expect(pumped?.settings.rated_flow).toBe(0.002);
});

test("what Piper's instruments read is what the parts are measured by, once there's a test config", () => {
    const { model, made: parts } = made(coldFlow());
    const added = addFromPiper(emptyNetwork(), parts, model, null, null);
    expect(measuredFromPiper(added.network, kinds, added.ids)).toBe(added.network); // no test config yet
    const tested = measuredFromPiper(addTest(added.network).network, kinds);
    const measured = Object.entries(tested.tests[0]!.measured).map(([key, one]) => {
        const [id, link] = key.split(".");
        return `${partsOf(tested).find((part) => part.id === id)!.name} ${link} ${one.channel}`;
    });
    // The manifold's transducer is what its node's measured by; the tank's pressure, at its boundary, is what it's
    // given, not what's measured.
    expect(measured).toEqual(["PT-MANIFOLD pressure PT-MANIFOLD"]);
    // Set by hand, it's left as it is.
    const key = Object.keys(tested.tests[0]!.measured)[0]!;
    const mine = {
        ...tested,
        tests: [{ ...tested.tests[0]!, measured: { [key]: { ...tested.tests[0]!.measured[key]!, channel: "PT-2" } } }],
    };
    expect(measuredFromPiper(mine, kinds).tests[0]!.measured[key]!.channel).toBe("PT-2");
});

test("a bottle, a supply at a given pressure as it comes over, can be made one that blows down", () => {
    const { model, made: parts } = made(pressurizedFlow());
    let network = addFromPiper(emptyNetwork(), parts, model, null, null).network;
    const bottle = () => named(network, "B-1") as NetworkNode;
    expect([bottle().role, bottle().type]).toEqual(["boundary", "source"]);
    network = settle(setRole(network, bottle().id, "interior"), FLUIDS, kinds);
    expect([bottle().role, bottle().type]).toEqual(["interior", "gas_junction"]);
    expect(bottle().settings.pressure).toBeCloseTo(2000 * 6894.757293168 + 101325, 0); // what it starts at
    expect(linkStateOf(bottle(), freshOf(parts), kinds.get("gas_junction"))).toEqual({
        edited: false,
        changed: false,
        broken: false,
    });
});
