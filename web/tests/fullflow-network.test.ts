import { expect, test } from "vitest";
import {
    addPart,
    connect,
    copyItems,
    emptyNetwork,
    pasteItems,
    problemsOf,
    removeItems,
    wire,
    type Network,
    type NetworkEdge,
} from "../src/fullflow/network";
import { nearestAttach } from "../src/fullflow/shapes";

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

test("a wire between two nodes or two edges, or back to the node at the other end, changes nothing", () => {
    let network = three();
    network = addPart(network, { domain: "fluid", place: "edge" }, { x: 100, y: 100 }).network; // p4
    expect(wire(network, { part: "p1", port: "e" }, { part: "p2", port: "w" })).toBe(network);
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
