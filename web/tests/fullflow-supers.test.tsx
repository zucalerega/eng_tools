import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import {
    addPart,
    copyItems,
    duplicateItems,
    emptyNetwork,
    moveItems,
    pasteItems,
    readNetwork,
    removeItems,
    settle,
    wire,
    type Network,
} from "../src/fullflow/network";
import { setSegments, spread } from "../src/fullflow/segments";
import { addSequence, joined, sequenceById } from "../src/fullflow/sequences";
import {
    addSuper,
    domainsAcross,
    endWanted,
    enter,
    expel,
    flattened,
    joinKey,
    joinLines,
    joinTo,
    leave,
    levelOf,
    seen,
    superById,
    unjoined,
} from "../src/fullflow/supers";
import { renderApp, Team } from "./team";

// Supernodes: parts gathered out of the main diagram's way (src/fullflow/supers.ts), and drawn, opened, and connected across,
// through the app.

beforeAll(async () => {
    await import("../src/fullflow/Editor");
});

const blank = { rotation: 0, flip: false, links: {}, fields: [], description: "", inputs: {} };
const mix = { basis: "mass", rows: [{ fluid: "gas:Nitrogen", x: 1 }] };
const node = (id: string, name: string, type: string, role: string, x: number, pressure: number, more = {}) => ({
    ...blank,
    ...{ id, name, type, role, domain: "fluid", x, y: 0, mix },
    settings: { temperature: 300, pressure, volume: 5e-3 },
    ...more,
});
const valve = (id: string, name: string, from: string | null, to: string | null, x: number, more = {}) => ({
    ...blank,
    ...{ id, name, type: "gas_valve", domain: "fluid", x, y: 0, settings: { cda: 2e-6 } },
    source: from && { node: from, port: "e" },
    target: to && { node: to, port: "w" },
    ...more,
});
/** COPV - Press valve - Ullage - Vent - Ambient, with an empty supernode under them. */
const PLANT = {
    format: 1,
    fluids: ["gas:Nitrogen"],
    run: { mode: "transient", length: 1, dt: 0.01 },
    nodes: [
        node("p1", "COPV", "source", "boundary", 0, 7e6),
        node("p2", "Ullage", "gas_junction", "interior", 320, 1e5),
        node("p3", "Ambient", "outlet", "boundary", 640, 1e5),
    ],
    edges: [valve("p4", "Press valve", "p1", "p2", 160), valve("p5", "Vent", "p2", "p3", 480)],
    supers: [{ id: "g1", name: "Vent side", x: 320, y: 200, joins: [] }],
};
const plant = () => readNetwork(PLANT);
const tidy = (network: Network) => settle(network, new Map(), new Map());
/** The vent and what it vents to put in the supernode. */
const gathered = () =>
    tidy(
        readNetwork({
            ...PLANT,
            nodes: PLANT.nodes.map((one) => (one.id === "p3" ? { ...one, within: "g1" } : one)),
            edges: PLANT.edges.map((one) => (one.id === "p5" ? { ...one, within: "g1" } : one)),
        }),
    );
/** A change made as the editor makes it, in a supernode. */
const inside = (network: Network, change: (here: Network) => Network, level = "g1") =>
    tidy(leave(network, level, change(enter(network, level))));

test("a network with supernodes is saved and read back as it was", () => {
    const network = gathered();
    expect(readNetwork(JSON.parse(JSON.stringify(network)))).toEqual(network);
    expect(tidy(network)).toBe(network);
    expect(readNetwork({ ...PLANT, supers: undefined }).supers).toEqual([]);
    // In a supernode that isn't there: on the main diagram.
    const lost = tidy(readNetwork({ ...PLANT, supers: [], nodes: [{ ...PLANT.nodes[0], within: "g7" }], edges: [] }));
    expect(lost.nodes[0]!.within).toBeUndefined();
});

test("the main diagram shows a supernode and what's connected to it, and the supernode what's in it", () => {
    const network = gathered();
    expect(superById(network, "g1")!.joins).toMatchObject([{ item: "p2", port: "e" }]); // made for it
    const main = seen(network, "");
    expect(main.nodes.map((one) => one.name)).toEqual(["COPV", "Ullage"]);
    expect(main.edges.map((one) => one.name)).toEqual(["Press valve"]);
    expect(joinLines(network)).toMatchObject([{ key: "g1~p2", how: "flow", into: true }]);
    const within = seen(network, "g1");
    expect(within.nodes.map((one) => one.name)).toEqual(["Ullage", "Ambient"]);
    expect(within.edges.map((one) => one.name)).toEqual(["Vent"]);
    expect(within.supers).toEqual([]);
    // What's run is the same parts, connected the same.
    const { edges, nodes } = plant();
    expect(network.edges.map(({ source, target }) => ({ source, target }))).toEqual(
        edges.map(({ source, target }) => ({ source, target })),
    );
    expect(network.nodes.map((one) => one.id)).toEqual(nodes.map((one) => one.id));
});

test("a line to a supernode brings a node into it, to be connected in there", () => {
    const made = joinTo(plant(), { part: "p2", port: "s" }, { part: "g1", port: "n" })!;
    expect(made.id).toBe(joinKey("g1", "p2"));
    expect(joinLines(made.network)).toMatchObject([{ how: "open", into: null, join: { port: "s", at: "n" } }]);
    // Drawn again, it's the same one.
    expect(
        superById(joinTo(made.network, { part: "g1", port: "w" }, { part: "p2", port: "s" })!.network, "g1")!.joins,
    ).toHaveLength(1);
    const guest = seen(made.network, "g1").nodes[0]!;
    expect(guest.name).toBe("Ullage");
    // In there, a new edge and node from it.
    const added = inside(
        made.network,
        (here) => addPart(here, { domain: "fluid", place: "interior" }, { x: 0, y: 0 }).network,
    );
    const wired = inside(added, (here) => wire(here, { part: "p2", port: "e" }, { part: "p6", port: "w" }));
    expect([levelOf(wired, "p6"), levelOf(wired, "p7"), levelOf(wired, "p2")]).toEqual(["g1", "g1", ""]);
    expect(wired.edges[2]).toMatchObject({ source: { node: "p2" }, target: { node: "p6" } });
    expect(wired.edges[2]!.x).toBe(guest.x / 2); // halfway, as they're drawn in there
    expect(joinLines(wired)).toMatchObject([{ how: "flow", into: true }]);
});

test("what's joined to a supernode moves in there without moving on the main diagram", () => {
    const network = gathered();
    const was = superById(network, "g1")!.joins[0]!;
    const moved = inside(network, (here) => moveItems(here, new Set(["p2", "p5"]), 0, 40));
    expect(superById(moved, "g1")!.joins[0]).toEqual({ ...was, y: was.y + 40 });
    expect(moved.nodes[1]).toEqual(network.nodes[1]);
    expect(moved.edges[1]!.y).toBe(40);
    // A node cut into segments in there makes room in there alone.
    const cut = inside(tidy(expelled(network)), (here) => setSegments(here, "p2", 4), "");
    expect(cut.nodes[0]!.x).toBeLessThan(0);
    const alone = inside(
        tidy(
            readNetwork({
                ...PLANT,
                nodes: PLANT.nodes.map((one) => (one.id === "p2" ? { ...one, within: "g1" } : one)),
            }),
        ),
        (here) => setSegments(here, "p2", 4),
    );
    expect(alone.nodes[0]!.x).toBe(0);
    expect(spread(seen(alone, "g1")).nodes).toHaveLength(4);
});
const expelled = (network: Network) => expel(network, "g1").network;

test("an edge and a sequence outside are connected in a supernode too, and only the end that was drawn", () => {
    const loose = tidy(
        readNetwork({
            ...PLANT,
            nodes: PLANT.nodes.map((one) => (one.id === "p3" ? { ...one, within: "g1" } : one)),
            edges: [
                PLANT.edges[0],
                valve("p5", "Vent", null, null, 480, { within: "g1" }),
                valve("p6", "Drain", null, null, 0),
            ],
        }),
    );
    const drain = joinTo(loose, { part: "p6", end: "target" }, { part: "g1", port: "w" })!.network;
    const hook = endWanted(drain, "g1", { part: "p6", end: null });
    expect(hook).toEqual({ part: "p6", end: "target" });
    const wired = inside(drain, (here) => wire(here, { part: "p3", port: "n" }, hook));
    expect(wired.edges[2]).toMatchObject({ source: null, target: { node: "p3" } });
    // A timer out here, for the vent in there.
    const timer = addSequence(wired, "timer", { x: 0, y: 200 });
    const line = joinTo(timer.network, { part: timer.id, end: null }, { part: "g1", port: "s" })!.network;
    expect(seen(line, "g1").sequences.map((one) => one.id)).toEqual([timer.id]);
    const moves = inside(line, (here) => joined(here, { sequence: timer.id, end: "target" }, "p5")!.network);
    expect(sequenceById(moves, timer.id)!.target).toBe("p5");
    expect(joinLines(moves).find((one) => one.join.item === timer.id)).toMatchObject({ how: "sequence", into: true });
});

test("a line between two supernodes is an edge to connect in each, of heat once a solid's on it", () => {
    const two = addSuper(plant(), { x: 600, y: 200 });
    expect(superById(two.network, two.id)!.name).toBe("Supernode 1");
    const made = joinTo(two.network, { part: "g1", port: "e" }, { part: two.id, port: "w" })!;
    expect(made.network.edges[2]).toMatchObject({ id: made.id, x: 460, source: null, target: null });
    const solid = inside(
        made.network,
        (here) => addPart(here, { domain: "thermal", place: "interior" }, { x: 0, y: 0 }).network,
        two.id,
    );
    const id = solid.nodes.at(-1)!.id;
    const wired = inside(
        solid,
        (here) =>
            domainsAcross(wire(here, { part: id, port: "e" }, endWanted(solid, two.id, { part: made.id, end: null }))),
        two.id,
    );
    expect(wired.edges[2]).toMatchObject({ domain: "thermal", source: null, target: { node: id } });
});

test("a line to a supernode deleted takes its connections with it, and nothing else", () => {
    const network = gathered();
    for (const [level, picked] of [
        ["", "g1~p2"],
        ["g1", "p2"],
    ] as const) {
        const { network: cut, rest } = unjoined(network, level, new Set([picked]));
        expect(rest.size).toBe(0);
        expect(cut.nodes).toHaveLength(3);
        expect(cut.edges[1]).toMatchObject({ source: null, target: { node: "p3" } });
        expect(superById(tidy(cut), "g1")!.joins).toEqual([]);
    }
    // The part itself deleted, its line goes too.
    expect(superById(tidy(removeItems(network, new Set(["p2"]))), "g1")!.joins).toEqual([]);
});

test("a supernode is deleted, duplicated, and pasted with what's in it", () => {
    const network = gathered();
    const gone = tidy(removeItems(network, new Set(["g1"])));
    expect([gone.nodes.length, gone.edges.length, gone.supers.length]).toEqual([2, 1, 0]);

    const copied = duplicateItems(network, new Set(["g1"]), { x: 40, y: 40 });
    const twice = tidy(leave(network, "", copied.network));
    expect([...copied.ids]).toEqual(["g2"]);
    expect(superById(twice, "g2")).toMatchObject({ x: 360, y: 240, joins: [{ item: "p2" }] });
    const [vent, ambient] = [twice.edges[2]!, twice.nodes[3]!];
    expect(vent).toMatchObject({ within: "g2", x: 480, source: { node: "p2" }, target: { node: ambient.id } });
    expect(ambient.within).toBe("g2");

    const clipboard = copyItems(network, new Set(["g1"]));
    const pasted = pasteItems(network, clipboard, { x: 0, y: 400 });
    const with2 = tidy(leave(network, "", pasted.network));
    expect(superById(with2, "g2")).toMatchObject({ x: 0, y: 400, joins: [{ item: "p2" }] });
    expect(with2.edges[2]).toMatchObject({ within: "g2", x: 480, source: { node: "p2" } });
    expect(with2.supers).toHaveLength(2);
    // Another network has nothing it was connected to; in a supernode, what was in it goes in on its own.
    const other = tidy(leave(emptyNetwork(), "", pasteItems(emptyNetwork(), clipboard, { x: 0, y: 0 }).network));
    expect(other.supers).toMatchObject([{ id: "g1", joins: [] }]);
    const here = inside(network, (one) => pasteItems(one, flattened(clipboard), { x: 0, y: 0 }).network);
    expect(here.supers).toHaveLength(1);
    expect(here.nodes[3]!.within).toBe("g1");
});

test("a supernode's contents expelled are on the main diagram, clear of what's there, and connected as they were", () => {
    const network = gathered();
    const { network: out, ids } = expel(network, "g1");
    expect([...ids].sort()).toEqual(["p3", "p5"]);
    const done = tidy(out);
    expect(done.supers).toEqual([]);
    const [ambient, vent] = [done.nodes[2]!, done.edges[1]!];
    expect([ambient.within, vent.within]).toEqual([undefined, undefined]);
    expect(ambient.x - vent.x).toBe(160); // as they were laid out
    expect(vent).toMatchObject({ source: { node: "p2" }, target: { node: "p3" } });
    for (const one of [ambient, vent]) {
        for (const there of [...done.nodes.slice(0, 2), done.edges[0]!]) {
            expect(Math.max(Math.abs(one.x - there.x), Math.abs(one.y - there.y))).toBeGreaterThanOrEqual(60);
        }
    }
});

/** Where a point of the drawing is on the page (jsdom lays nothing out, so the canvas is at its corner). */
function clientAt(x: number, y: number) {
    const drawn = document.querySelector(".ff-canvas g[transform^='scale']")!.getAttribute("transform")!;
    const [zoom, dx, dy] = [...drawn.matchAll(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)].map((one) => Number(one[0]));
    return { clientX: (x + dx!) * zoom!, clientY: (y + dy!) * zoom! };
}

test("a supernode is added, connected, opened, filled, closed, and expelled in the editor", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Gathered", { ...PLANT, supers: [] });
    const saved = async () => readNetwork((await team.fullflowNetwork(team.chief, made.id)).network);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: /^Ullage/ }, { timeout: 5000 });
    const library = within(screen.getByRole("region", { name: "Library" }));
    const button = library.getByRole("button", { name: "Supernode" }) as HTMLButtonElement;
    await userEvent.click(button);
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    const name = inspector.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Fill cart{Enter}");
    expect(inspector.getAllByRole("button").map((one) => one.textContent)).toEqual(["Expel contents"]);

    // Moved clear of the rest, then a line from the ullage to it.
    const pointer = { pointerId: 1, button: 0 };
    const canvas = document.querySelector(".ff-canvas")!;
    const drag = (from: Element, a: [number, number], b: [number, number]) => {
        fireEvent.pointerDown(from, { ...pointer, ...clientAt(...a) });
        fireEvent.pointerMove(canvas, { ...pointer, ...clientAt(...b) });
        fireEvent.pointerUp(canvas, { ...pointer, ...clientAt(...b) });
    };
    const gem = () => screen.getByRole("img", { name: "Fill cart, supernode" });
    const at = (await waitFor(async () => {
        const [one] = (await saved()).supers;
        expect(one?.name).toBe("Fill cart");
        return one!;
    }))!;
    drag(gem().querySelector(".ff-gem-outline")!, [at.x, at.y], [320, 200]);
    drag(document.querySelector('[data-port="p2:s"] circle')!, [320, 20], [320, 190]);
    expect(await screen.findByRole("img", { name: /^Ullage to Fill cart: nothing's connected/ })).toBeTruthy();

    // Opened: the ullage is in it, and a wire from it to nothing makes a node and an edge in there.
    fireEvent.doubleClick(canvas, clientAt(320, 200));
    expect(await screen.findByRole("navigation", { name: "Supernode" })).toBeTruthy();
    expect(button.disabled).toBe(true);
    expect(screen.queryByRole("img", { name: /^COPV/ })).toBeNull();
    const join = (await saved()).supers[0]!.joins[0] ?? { x: -160, y: 0 };
    drag(document.querySelector('[data-port="p2:e"] circle')!, [join.x + 20, join.y], [join.x + 300, join.y]);
    expect(await screen.findByRole("img", { name: /^Node 1,/ })).toBeTruthy();
    await waitFor(async () => {
        const now = await saved();
        expect(now.nodes[3]).toMatchObject({ name: "Node 1", within: "g1" });
        expect(now.edges[2]).toMatchObject({ within: "g1", source: { node: "p2" } });
        expect(now.nodes[1]!.x).toBe(320);
    });

    // Escape lets go of what's selected, then goes back out.
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(await screen.findByRole("img", { name: /^COPV/ })).toBeTruthy();
    expect(screen.queryByRole("img", { name: /^Node 1,/ })).toBeNull();
    expect(screen.getByRole("img", { name: "Ullage to Fill cart" })).toBeTruthy();
    // Finding the node opens it again.
    await userEvent.type(screen.getByRole("combobox"), "Node 1{Enter}");
    expect(await screen.findByRole("img", { name: /^Node 1,/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "← Main diagram" }));

    await userEvent.click(screen.getByRole("button", { name: "Expel contents" }));
    expect(await screen.findByRole("img", { name: /^Node 1,/ })).toBeTruthy();
    await waitFor(async () => {
        const now = await saved();
        expect(now.supers).toEqual([]);
        expect(now.nodes[3]!.within).toBeUndefined();
        expect(now.edges[2]!.source).toMatchObject({ node: "p2" });
    });
});
