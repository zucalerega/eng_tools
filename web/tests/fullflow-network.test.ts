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

test("an edge's first wire is its inlet, its second its outlet, from either end of the wire", () => {
    let network = three();
    network = wire(network, { part: "p1", port: "e" }, { part: "p3", port: "w" });
    expect(edge(network).source).toEqual({ node: "p1", port: "e", at: "w" });
    expect(edge(network).target).toBeNull();
    network = wire(network, { part: "p3", port: "e" }, { part: "p2", port: "w" });
    expect(edge(network).target).toEqual({ node: "p2", port: "w", at: "e" });
    expect(problemsOf(network, KINDS).get("p3")).toBe("Pick its type");
});

test("an edge's connected point dragged moves that end, or lets it go", () => {
    let network = three();
    network = wire(network, { part: "p1", port: "e" }, { part: "p3", port: "w" });
    network = wire(network, { part: "p3", port: "e" }, { part: "p2", port: "w" });
    // Its inlet's point, dragged to the node its outlet is at: refused (an edge can't go from a node back to it).
    expect(wire(network, { part: "p3", port: "w" }, { part: "p2", port: "n" })).toBe(network);
    // Its inlet's point, dragged to the first node's top: moved there.
    expect(edge(wire(network, { part: "p3", port: "w" }, { part: "p1", port: "n" })).source).toEqual({
        node: "p1",
        port: "n",
        at: "w",
    });
    // Its outlet's point, let go on nothing: let go.
    const loose = wire(network, { part: "p3", port: "e" }, null);
    expect(edge(loose).target).toBeNull();
    expect(problemsOf(loose, KINDS).get("p3")).toBe("Pick its type");
    // A node to a node, or an edge to itself, changes nothing.
    expect(wire(network, { part: "p1", port: "e" }, { part: "p2", port: "w" })).toBe(network);
    expect(connect(network, "p3", "source", { node: "p2", port: "n", at: "w" })).toBe(network);
});

test("removing a node lets go the edges connected to it, and pasting keeps what's copied together", () => {
    let network = three();
    network = wire(network, { part: "p1", port: "e" }, { part: "p3", port: "w" });
    network = wire(network, { part: "p3", port: "e" }, { part: "p2", port: "w" });
    expect(edge(removeItems(network, new Set(["p2"]))).target).toBeNull();

    const pasted = pasteItems(network, copyItems(network, new Set(["p1", "p3"])), { x: 0, y: 300 });
    const copy = pasted.network.edges.find((one) => pasted.ids.has(one.id))!;
    const node = pasted.network.nodes.find((one) => pasted.ids.has(one.id))!;
    expect(copy.source?.node).toBe(node.id); // to the pasted node
    expect(copy.target?.node).toBe("p2"); // and still to the one that wasn't copied
    expect(new Set(pasted.network.nodes.map((one) => one.name)).size).toBe(3);
});

test("an edge picked in the inspector connects at the points nearest each other", () => {
    const network = three();
    expect(nearestAttach(edge(network), network.nodes[1]!)).toEqual({ node: "p2", port: "w", at: "e" });
    expect(nearestAttach(edge(network), network.nodes[0]!)).toEqual({ node: "p1", port: "e", at: "w" });
});
