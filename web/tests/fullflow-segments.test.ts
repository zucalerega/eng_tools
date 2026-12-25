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
        friction_factor: 0.02,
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
        expect(line.settings).toEqual({ length: 0.5, diameter, friction_factor: 0.02, loss_coefficient: 0 });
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
    expect(problem(network)).toBe("Set its friction factor, to segmentize it");
    expect(problem(set(network, "p1", { friction_factor: 0.02 }))).toBeUndefined();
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

test("a plain solid connected to a segmentized fluid node is segmentized with it, an edge between each two", () => {
    let network = settled(setSegments(column(["fluid", "interior"], ["thermal", "interior"]), "p1", 5));
    network = join(network, "p2", "p1");
    expect(counts(network)).toEqual([5, 5]);
    const film = network.edges[0]!.id;
    network = set(network, film, { area: 0.5 });
    const between = membersOf(spread(network), film) as NetworkEdge[];
    expect(between.map((one) => [one.name, one.source!.node, one.target!.node, one.settings.area])).toEqual(
        [1, 2, 3, 4, 5].map((at) => [`Edge 1-${at}`, `p2-s${at}`, `p1-s${at}`, 0.1]),
    );
    // The solid is level with the fluid, each segment under its own; and its own box is around the edges.
    const drawn = spread(network);
    expect(node(drawn, "p2-s4").x).toBe(node(drawn, "p1-s4").x);
    expect(clumpsOf(drawn.edges).filter((one) => one.whole === film)).toMatchObject([{ edges: true }]);
    // One count for all: changed on either, and undone with the fluid.
    expect(counts(settled(setSegments(network, "p2", 3)))).toEqual([3, 3]);
    expect(counts(settled(setSegments(network, "p1", null)))).toEqual([null, null]);
});

test("a fluid node segmentized takes the plain solids it's connected to with it", () => {
    let network = column(["fluid", "interior"], ["thermal", "interior"], ["thermal", "boundary"]);
    network = join(network, "p2", "p1");
    network = join(network, "p2", "p3");
    network = settled(setSegments(network, "p1", 4));
    expect(counts(network)).toEqual([4, 4, null]);
    // The solid boundary stays one node, with an edge to each segment.
    const ends = membersOf(spread(network), network.edges[1]!.id) as NetworkEdge[];
    expect(ends.map((one) => [one.source!.node, one.target!.node])).toEqual(
        [1, 2, 3, 4].map((at) => [`p2-s${at}`, "p3"]),
    );
    expect(spread(network).nodes).toHaveLength(9);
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

test("a flow correlation reads a segmentized node's flow, and says so where there's none", () => {
    let network = join(column(["thermal", "interior"], ["fluid", "interior"]), "p1", "p2");
    const film = network.edges[0]!.id;
    network = { ...network, edges: [{ ...network.edges[0]!, type: "convection" }] };
    network = set(network, film, { area: 0.1, correlation: "Gnielinski" });
    const problem = (one: Network) => problemsOf(one, KINDS).get(film);
    expect(problem(network)).toBe("Gnielinski needs a flow past the solid: turn on Auto Segmentize for Node 2");
    const cut = set(settled(setSegments(network, "p2", 3)), "p2", { volume: 0.001, length: 2 });
    expect(problem(cut)).toBeUndefined();
    expect(flowPast(cut, edge(cut, film))).toBeCloseTo(Math.sqrt((4 * 0.001) / (Math.PI * 2)));
    expect(problem(set(cut, film, { correlation: "Bartz" }))).toContain("Bartz can't be used yet");
});
