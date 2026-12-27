import { expect, test } from "vitest";
import type { PartKind } from "../src/systemModels";
import type { FluidInfo } from "../src/fullflow/fluids";
import {
    addPart,
    addTest,
    copyItems,
    emptyNetwork,
    nameProblem,
    pasteItems,
    problemsOf,
    readNetwork,
    removeItems,
    setMeasured,
    setMix,
    setRole,
    setSetting,
    settle,
    wire,
    wireNew,
    type Domain,
    type Network,
    type NetworkEdge,
    type NetworkNode,
    type Role,
} from "../src/fullflow/network";
import {
    channelsLost,
    clumpsOf,
    defaultCount,
    diameterOf,
    membersOf,
    setSegments,
    spread,
    wholeOf,
} from "../src/fullflow/segments";
import { flowPast } from "../src/fullflow/solids";

// Auto Segmentize (src/fullflow/segments.ts): what a segmentized node's drawn and run as, and how what it's connected to
// follows.

const FLUIDS = new Map<string, FluidInfo>();
const KINDS = new Map<string, PartKind>();
const settled = (network: Network) => settle(network, FLUIDS, KINDS);

/** Nodes in a column, 200 apart: p1, p2, ... */
function column(...nodes: [Domain, Role][]): Network {
    return nodes.reduce(
        (network, [domain, place], at) => addPart(network, { domain, place }, { x: 0, y: at * 200 }).network,
        emptyNetwork(),
    );
}
const node = (network: Network, id: string) => network.nodes.find((one) => one.id === id) as NetworkNode;
const edge = (network: Network, id: string) => network.edges.find((one) => one.id === id) as NetworkEdge;
const counts = (network: Network) => network.nodes.map((one) => one.segments);
const join = (network: Network, from: string, to: string) =>
    settled(wire(network, { part: from, port: "s" }, { part: to, port: "n" }));
const set = (network: Network, id: string, values: Record<string, number | string>) =>
    Object.entries(values).reduce((next, [key, value]) => setSetting(next, id, key, value), network);

test("a segmentized fluid node is drawn and run as its segments, joined by lines as long, together, as it is", () => {
    let network = settled(
        setMix(column(["fluid", "interior"]), "p1", { basis: "mass", rows: [{ fluid: "liquid:Oxygen", x: 1 }] }),
    );
    network = settled(setSegments(network, "p1", 5));
    network = set(network, "p1", {
        volume: 0.001,
        length: 2,
        roughness: 2e-6,
        pressure: 2e6,
        temperature: 90,
    });
    expect(network.nodes).toHaveLength(1); // it's kept whole
    const drawn = spread(network);
    expect(spread(drawn)).toBe(drawn);
    expect(drawn.nodes.map((one) => one.name)).toEqual([1, 2, 3, 4, 5].map((at) => `Node 1-segment-${at}`));
    expect(drawn.edges.map((one) => one.name)).toEqual([1, 2, 3, 4].map((at) => `Node 1-edge-${at}`));
    expect(drawn.nodes.map((one) => one.settings.volume)).toEqual(Array(5).fill(0.0002));
    expect(drawn.nodes[4]!.settings).toMatchObject({ pressure: 2e6, temperature: 90 });
    const diameter = Math.sqrt((4 * 0.001) / (Math.PI * 2));
    for (const line of drawn.edges) {
        expect(line).toMatchObject({ type: "line", domain: "fluid" });
        expect(line.settings).toEqual({ length: 0.5, diameter, roughness: 2e-6, loss_coefficient: 0 });
    }
    expect(drawn.edges[1]).toMatchObject({ source: { node: "p1-s2" }, target: { node: "p1-s3" } });
    expect(diameterOf(network.nodes[0]!.settings)).toBe(diameter);
    expect(clumpsOf(drawn.nodes).map((one) => [one.whole, one.edges])).toEqual([["p1", false]]);
    expect(membersOf(drawn, "p1")).toHaveLength(9);
    expect(wholeOf("p1-e3")).toEqual({ whole: "p1", kind: "edge", index: 3 });
});

test("a segmentized node says what it still needs, and one with a liquid and a gas can't be", () => {
    let network = setSegments(column(["fluid", "interior"]), "p1", 3);
    network = set(network, "p1", { volume: 0.001, pressure: 2e6, temperature: 90 });
    network = settled(setMix(network, "p1", { basis: "mass", rows: [{ fluid: "liquid:Oxygen", x: 1 }] }));
    network = { ...network, fluids: ["liquid:Oxygen", "gas:Nitrogen"] };
    const kinds = new Map(
        ["junction", "tank"].map((type) => [type, { type, settings: [], links: [], outputs: [] } as never]),
    );
    const problem = (one: Network) => problemsOf(one, kinds).get("p1");
    expect(problem(network)).toBe("Set its length, to segmentize it");
    network = set(network, "p1", { length: 1 });
    expect(problem(network)).toBe("Set its absolute roughness, to segmentize it");
    expect(problem(set(network, "p1", { roughness: 2e-6 }))).toBeUndefined();
    const both = setMix(network, "p1", {
        basis: "mass",
        rows: [
            { fluid: "liquid:Oxygen", x: 0.5 },
            { fluid: "gas:Nitrogen", x: 0.5 },
        ],
    });
    expect(problem(settled(both))).toContain("turn Auto Segmentize off");
});

test("what flows in goes to the first segment, and out of the last, unless a wire's drawn to another", () => {
    let network = setSegments(column(["fluid", "boundary"], ["fluid", "interior"], ["fluid", "boundary"]), "p2", 4);
    network = join(join(network, "p1", "p2"), "p2", "p3");
    const [into, out] = network.edges.map((one) => one.id);
    let drawn = spread(network);
    expect(edge(drawn, into!).target).toMatchObject({ node: "p2-s1" });
    expect(edge(drawn, out!).source).toMatchObject({ node: "p2-s4" });
    // A tee off the third.
    network = settled(wire(network, { part: "p2-s3", port: "s" }, { part: "p3", port: "n" }));
    const tee = network.edges.at(-1)!;
    expect(tee.source).toMatchObject({ node: "p2", segment: 3 });
    drawn = spread(network);
    expect(edge(drawn, tee.id).source).toMatchObject({ node: "p2-s3" });
    // With fewer segments than that, it leaves the last.
    expect(edge(spread(settled(setSegments(network, "p2", 2))), tee.id).source).toMatchObject({ node: "p2-s2" });
});

const area = (whole: string, port: "n" | "s" | "e" | "w") => ({ part: whole, port, all: true });
const ends = (network: Network, id: string) =>
    (membersOf(spread(network), id) as NetworkEdge[]).map((one) => [one.source!.node, one.target!.node]);

test("a heat edge to the area of a segmentized node is one to each segment, and to one segment is one edge", () => {
    let network = settled(setSegments(column(["fluid", "interior"], ["thermal", "interior"]), "p1", 5));
    network = settled(wire(network, { part: "p2", port: "n" }, area("p1", "s")));
    expect(counts(network)).toEqual([5, null]); // the solid stays in one piece
    const film = network.edges[0]!.id;
    network = set(network, film, { area: 0.5 });
    const between = membersOf(spread(network), film) as NetworkEdge[];
    expect(between.map((one) => [one.name, one.source!.node, one.target!.node, one.settings.area])).toEqual(
        [1, 2, 3, 4, 5].map((at) => [`Edge 1-${at}`, "p2", `p1-s${at}`, 0.1]),
    );
    expect(clumpsOf(spread(network).edges).filter((one) => one.whole === film)).toMatchObject([{ edges: true }]);
    // To the fourth alone: one edge, with all its area.
    network = settled(wire(network, { part: "p2", port: "n" }, { part: "p1-s4", port: "s" }));
    const one = network.edges.at(-1)!;
    expect(one.target).toMatchObject({ node: "p1", segment: 4 });
    expect(ends(network, one.id)).toEqual([["p2", "p1-s4"]]);
    // With fewer segments, it's to the last; and it's to the node once that's in one piece.
    expect(ends(settled(setSegments(network, "p1", 2)), one.id)).toEqual([["p2", "p1-s2"]]);
    const whole = settled(setSegments(network, "p1", null));
    expect(counts(whole)).toEqual([null, null]);
    expect(ends(whole, one.id)).toEqual([["p2", "p1"]]);
});

test("two segmentized nodes joined area to area have an edge between each two, and as many segments", () => {
    let network = column(["fluid", "interior"], ["thermal", "interior"], ["thermal", "boundary"]);
    network = settled(setSegments(setSegments(network, "p1", 6), "p2", 4));
    network = settled(wire(network, area("p2", "n"), area("p1", "s")));
    expect(counts(network)).toEqual([4, 4, null]); // the one the wire's drawn from decides
    expect(ends(network, network.edges[0]!.id)).toEqual([1, 2, 3, 4].map((at) => [`p2-s${at}`, `p1-s${at}`]));
    // Changed on either, it's changed on both; put back in one piece, only that one is.
    expect(counts(settled(setSegments(network, "p1", 3)))).toEqual([3, 3, null]);
    const back = settled(setSegments(network, "p1", null));
    expect(counts(back)).toEqual([null, 4, null]);
    expect(ends(back, network.edges[0]!.id)).toEqual([1, 2, 3, 4].map((at) => [`p2-s${at}`, "p1"]));
    // A segment to a segment is one edge, whatever the counts, and ties neither.
    let one = settled(
        setSegments(setSegments(column(["fluid", "interior"], ["thermal", "interior"]), "p1", 6), "p2", 4),
    );
    one = settled(wire(one, { part: "p2-s4", port: "n" }, { part: "p1-s6", port: "s" }));
    expect(counts(one)).toEqual([6, 4]);
    expect(ends(one, one.edges[0]!.id)).toEqual([["p2-s4", "p1-s6"]]);
});

test("a fluid edge does the same: to a segment, or to them all, each edge with its settings whole", () => {
    let network = settled(setSegments(column(["fluid", "interior"], ["fluid", "interior"]), "p1", 3));
    network = settled(wire(network, { part: "p2", port: "n" }, area("p1", "e")));
    const id = network.edges[0]!.id;
    expect(network.edges[0]!.target).toEqual({ node: "p1", port: "s", segment: "all" }); // not from the row's end
    network = set(network, id, { cda: 1e-5 });
    expect(ends(network, id)).toEqual([1, 2, 3].map((at) => ["p2", `p1-s${at}`]));
    expect(membersOf(spread(network), id).map((one) => one.settings.cda)).toEqual([1e-5, 1e-5, 1e-5]);
    const kept = readNetwork(JSON.parse(JSON.stringify(network)));
    expect(kept.edges[0]!.target!.segment).toBe("all");
    // A test's channel is one of theirs, as it is a segment's.
    let tested = addTest(network).network;
    tested = setMeasured(tested, `${id}-s3`, "flow", { channel: "FM-1" } as never);
    expect(Object.keys(settled(tested).tests[0]!.measured)).toEqual([`${id}-s3.flow`]);
    expect(settled(setSegments(tested, "p1", 2)).tests[0]!.measured).toEqual({});
    // And area to area, one between each two.
    let both = settled(setSegments(setSegments(network, "p2", 3), "p1", 5));
    both = settled(wire({ ...both, edges: [] }, area("p1", "s"), area("p2", "n")));
    expect(counts(both)).toEqual([5, 5]);
    expect(ends(both, both.edges[0]!.id)).toHaveLength(5);
});

test("a wire let go on nothing makes a node there, and an edge to it, both blank", () => {
    const network = settled(setSegments(column(["fluid", "interior"], ["thermal", "interior"]), "p1", 3));
    const made = wireNew(network, { part: "p2", port: "e" }, { x: 200, y: 200 })!;
    const drawn = settled(made.network);
    expect(node(drawn, made.id)).toMatchObject({ domain: "thermal", role: "interior", x: 200, y: 200, settings: {} });
    expect(drawn.edges).toMatchObject([
        { domain: "thermal", type: "conduction", x: 100, y: 200, source: { node: "p2", port: "e" }, settings: {} },
    ]);
    expect(drawn.edges[0]!.target).toEqual({ node: made.id, port: "w" });
    // From one segment, one edge; from the area around them, one from each.
    const tee = wireNew(network, { part: "p1-s2", port: "n" }, { x: 0, y: -200 })!;
    expect(ends(tee.network, tee.network.edges[0]!.id)).toEqual([["p1-s2", tee.id]]);
    const all = wireNew(network, area("p1", "n"), { x: 0, y: -200 })!;
    expect(ends(all.network, all.network.edges[0]!.id)).toEqual([1, 2, 3].map((at) => [`p1-s${at}`, all.id]));
    expect(all.network.nodes.at(-1)!.mix).toEqual({ basis: "mass", rows: [] });
});

test("a solid boundary can't be segmentized, and a segmentized solid shares its heat with a plain fluid node", () => {
    let network = settled(setSegments(column(["thermal", "interior"], ["fluid", "interior"]), "p1", 3));
    network = set(network, "p1", { mass: 3, length: 0.6 });
    network = join(network, "p1", "p2");
    expect(counts(network)).toEqual([3, null]);
    const drawn = spread(network);
    expect((membersOf(drawn, network.edges[0]!.id) as NetworkEdge[]).map((one) => one.target!.node)).toEqual(
        Array(3).fill("p2"),
    );
    const inner = edge(drawn, "p1-e1");
    expect(inner.type).toBe("conduction");
    expect(inner.settings.length).toBeCloseTo(0.2);
    expect(node(drawn, "p1-s2").settings.mass).toBe(1);
    expect(counts(settled(setRole(network, "p1", "boundary")))).toEqual([null, null]);
});

test("of two segmentized nodes with different counts, the one the wire's drawn from decides", () => {
    let network = column(["fluid", "interior"], ["thermal", "interior"]);
    network = settled(setSegments(setSegments(network, "p1", 6), "p2", 3));
    expect(counts(network)).toEqual([6, 3]);
    expect(counts(join(network, "p1", "p2"))).toEqual([6, 6]);
    expect(counts(join(network, "p2", "p1"))).toEqual([3, 3]);
    expect(defaultCount(network, "p1")).toBe(5);
});

test("a test's channels are each segment's, and fewer segments say which would lose theirs", () => {
    let network = settled(setSegments(column(["fluid", "interior"]), "p1", 5));
    network = addTest(network).network;
    const channel = { channel: "PT-1", anchor: false, rate: null };
    network = setMeasured(network, "p1-s2", "pressure", channel as never);
    network = setMeasured(network, "p1-s5", "pressure", channel as never);
    const fewer = settled(setSegments(network, "p1", 3));
    expect(Object.keys(fewer.tests[0]!.measured)).toEqual(["p1-s2.pressure"]);
    expect(channelsLost(network, fewer)).toEqual(["Node 1-segment-5"]);
    expect(channelsLost(network, settled(setSegments(network, "p1", 8)))).toEqual([]);
    // What measured the node in one piece measures its first segment, and back.
    let whole = addTest(settled(column(["fluid", "interior"]))).network;
    whole = setMeasured(whole, "p1", "pressure", channel as never);
    const cut = settled(setSegments(whole, "p1", 3));
    expect(Object.keys(cut.tests[0]!.measured)).toEqual(["p1-s1.pressure"]);
    const back = settled(setSegments(cut, "p1", null));
    expect(Object.keys(back.tests[0]!.measured)).toEqual(["p1.pressure"]);
    expect(channelsLost(cut, back)).toEqual([]);
});

test("no part takes a segment's name, and a copy keeps its segments", () => {
    const network = settled(setSegments(column(["fluid", "interior"], ["fluid", "interior"]), "p1", 3));
    expect(nameProblem(network, "p2", "Node 1-segment-2")).toContain("Another part is called");
    expect(nameProblem(network, "p2", "Node 1-segment-4")).toBeNull();
    const pasted = pasteItems(network, copyItems(network, new Set(["p1"])), { x: 0, y: 900 }).network;
    expect(counts(pasted)).toEqual([3, null, 3]);
    expect(new Set(spread(pasted).nodes.map((one) => one.name)).size).toBe(7);
    expect(spread(removeItems(network, new Set(["p1"]))).nodes).toHaveLength(1);
});

test("a network's segments are read back as saved, and a count that can't be isn't", () => {
    const network = settled(setSegments(column(["fluid", "interior"]), "p1", 3));
    const saved = JSON.parse(JSON.stringify(network)) as Record<string, unknown>;
    expect(counts(readNetwork(saved))).toEqual([3]);
    const wrong = { ...saved, nodes: [{ ...network.nodes[0], segments: 1.5 }] };
    expect(counts(readNetwork(wrong))).toEqual([null]);
});

test("a flow correlation reads a segmentized node's flow, or a tube's typed where its node's in one piece", () => {
    let network = join(column(["thermal", "interior"], ["fluid", "interior"]), "p1", "p2");
    const film = network.edges[0]!.id;
    network = { ...network, edges: [{ ...network.edges[0]!, type: "convection" }] };
    network = set(network, film, { area: 0.1, correlation: "Gnielinski" });
    const problem = (one: Network) => problemsOf(one, KINDS).get(film);
    // In one piece, its node's flow is read through a tube that's typed.
    expect(problem(network)).toBe("Set its inner diameter");
    const typed = set(network, film, { diameter: 0.01 });
    expect(problem(typed)).toBe("Set its absolute roughness");
    expect(problem(set(typed, film, { roughness: 0 }))).toBeUndefined();
    expect(problem(set(typed, film, { roughness: 0.02 }))).toContain("at most 10 mm");
    expect(problem(set(typed, film, { correlation: "DittusBoelter" }))).toBeUndefined(); // it reads no friction factor
    const cut = set(settled(setSegments(network, "p2", 3)), "p2", { volume: 0.001, length: 2 });
    expect(problem(cut)).toBeUndefined();
    expect(flowPast(cut, edge(cut, film))).toBeCloseTo(Math.sqrt((4 * 0.001) / (Math.PI * 2)));
    expect(problem(set(cut, film, { correlation: "Bartz" }))).toContain("Bartz can't be used yet");
});
