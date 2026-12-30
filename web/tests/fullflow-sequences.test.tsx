import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { seriesOf } from "../src/fullflow/inputs";
import {
    copyItems,
    duplicateItems,
    emptyNetwork,
    pasteItems,
    problemsOf,
    readNetwork,
    removeItems,
    STANDARD_UNITS,
    type Network,
} from "../src/fullflow/network";
import { setSegments, settleSegments as settled, spread } from "../src/fullflow/segments";
import {
    addSequence,
    changeSequence,
    joined,
    keptOutBy,
    linkParts,
    moveRank,
    rankedFor,
    sequenceById,
    sequenceProblem,
    setDoes,
    setSource,
    setTarget,
    setThrottle,
    summaryOf,
    THROTTLE_START,
} from "../src/fullflow/sequences";
import { renderApp, Team } from "./team";

// Sequences: what moves a network's valves as a run goes (src/fullflow/sequences.ts), and drawn over it,
// through the app. How they run is the server's (tests/test_fullflow_sequences.py).

beforeAll(async () => {
    await import("../src/fullflow/Editor");
});

const PSI = 6894.757293168;
const blank = { rotation: 0, flip: false, links: {}, fields: [], description: "", inputs: {} };
const mix = { basis: "mass", rows: [{ fluid: "gas:Nitrogen", x: 1 }] };
const node = (id: string, name: string, type: string, role: string, x: number, pressure: number, more = {}) => ({
    ...blank,
    ...{ id, name, type, role, domain: "fluid", x, y: 0, mix },
    settings: { temperature: 300, pressure, ...more },
});
const valve = (id: string, name: string, from: string, to: string, x: number, more = {}) => ({
    ...blank,
    ...{ id, name, type: "gas_valve", domain: "fluid", x, y: 0, settings: { cda: 2e-6 } },
    source: { node: from, port: "e" },
    target: { node: to, port: "w" },
    ...more,
});
const COMMAND = {
    source: "table",
    rows: [
        [0, 0],
        [0.5, 1],
    ],
};
/** A bottle that fills a tank through a valve (with a command over time, as networks kept them before sequences), and a
 * vent. */
const PLANT = {
    format: 1,
    fluids: ["gas:Nitrogen"],
    run: { mode: "transient", length: 1, dt: 0.01 },
    nodes: [
        node("p1", "COPV", "source", "boundary", 0, 7e6),
        node("p2", "Ullage", "gas_junction", "interior", 320, 1e5, { volume: 5e-3 }),
        node("p3", "Ambient", "outlet", "boundary", 640, 1e5),
    ],
    edges: [
        valve("p4", "Press valve", "p1", "p2", 160, { inputs: { command: COMMAND } }),
        valve("p5", "Vent", "p2", "p3", 480),
    ],
};
const plant = () => readNetwork(PLANT);
const names = (network: Network, valve: string) => rankedFor(network, valve).map((one) => one.name);

test("a valve's command from before sequences is a timer of its own, once", () => {
    const network = plant();
    expect(network.edges[0]!.inputs).toEqual({});
    expect(network.sequences).toMatchObject([
        { id: "s1", kind: "timer", name: "Press valve timer", target: "p4", input: COMMAND },
    ]);
    expect(summaryOf(network.sequences[0]!, STANDARD_UNITS)).toBe("Closed, open 0.5 s");
    // Saved and read back, it's as it was.
    expect(readNetwork(JSON.parse(JSON.stringify(network)))).toEqual(network);
});

test("a link reads a node or an edge and moves a valve, and is ranked over what always moves it", () => {
    const made = linkParts(plant(), "p2", "p4")!;
    const link = sequenceById(made.network, made.id)!;
    expect(link).toMatchObject({ source: "p2", reads: "pressure", target: "p4", does: "switch" });
    expect(names(made.network, "p4")).toEqual([link.name, "Press valve timer"]);
    expect(keptOutBy(made.network, link)).toBeNull();
    // Moved under the timer, which always has something to say, it never moves the valve.
    const under = moveRank(made.network, made.id, false);
    expect(names(under, "p4")).toEqual(["Press valve timer", link.name]);
    expect(keptOutBy(under, link)?.name).toBe("Press valve timer");
    expect(moveRank(under, made.id, false)).toBe(under); // it's the last
    // From an edge too, and only to a valve.
    const flow = linkParts(plant(), "p4", "p5")!;
    expect(sequenceById(flow.network, flow.id)!.reads).toBe("mass_flow");
    expect(linkParts(plant(), "p4", "p2")).toBeNull();
    // To a throttle valve, it holds a target.
    const throttled = linkParts(setThrottle(plant(), "p4", { curve: null }), "p2", "p4")!;
    expect(sequenceById(throttled.network, throttled.id)!.does).toBe("pid");
    // Made a safety instead, it goes over the timer it was under as a controller; a second controller stays under.
    expect(names(throttled.network, "p4")).toEqual(["Press valve timer", "Link 1"]);
    expect(names(setDoes(throttled.network, throttled.id, "hold"), "p4")).toEqual(["Link 1", "Press valve timer"]);
    expect(names(setDoes(throttled.network, throttled.id, "lqr"), "p4")).toEqual(["Press valve timer", "Link 1"]);
});

test("a line from a sequence connects it, and one drawn where it would change nothing doesn't", () => {
    const stop = addSequence(plant(), "stop", { x: 0, y: 200 });
    const read = joined(stop.network, { sequence: stop.id, end: "source" }, "p2")!;
    expect(sequenceById(read.network, stop.id)).toMatchObject({ source: "p2", reads: "pressure" });
    expect(joined(read.network, { sequence: stop.id, end: "source" }, "p2")).toBeNull();
    const timer = addSequence(plant(), "timer", { x: 0, y: 200 });
    const moves = joined(timer.network, { sequence: timer.id, end: "target" }, "p5")!;
    expect(sequenceById(moves.network, timer.id)!.target).toBe("p5");
    expect(joined(timer.network, { sequence: timer.id, end: "target" }, "p2")).toBeNull(); // no valve
});

test("what's set in one quantity goes when a link reads another", () => {
    const made = linkParts(plant(), "p2", "p4")!;
    const set = changeSequence(made.network, made.id, { open_at: 5e5, open_delay: 0.2 });
    expect(sequenceById(setSource(set, made.id, "p1"), made.id)!.open_at).toBe(5e5); // a pressure still
    const hot = sequenceById(setSource(set, made.id, "p2", "temperature"), made.id)!;
    expect(hot).toMatchObject({ reads: "temperature", open_at: null, open_delay: 0.2 });
});

test("an LQR's gains are for its reading and its valve", () => {
    const made = linkParts(
        setThrottle(setThrottle(plant(), "p4", { curve: null }), "p5", { curve: null }),
        "p2",
        "p4",
    )!;
    const gains = { proportional: 1e-6, integral: 2e-6, setpoint: 5e5, measured: { position: 0.3, reading: 4e5 } };
    const found = changeSequence(setDoes(made.network, made.id, "lqr"), made.id, gains);
    expect(sequenceProblem(found, sequenceById(found, made.id)!)).toBeNull();
    const moved = setTarget(found, made.id, "p5");
    expect(sequenceById(moved, made.id)).toMatchObject({ proportional: null, integral: null, measured: null });
    expect(sequenceProblem(moved, sequenceById(moved, made.id)!)).toMatch(/Work out its gains/);
});

test("what keeps a sequence from running is said, and steady it isn't, since none act", () => {
    const made = linkParts(plant(), "p2", "p4")!;
    const said = (network: Network, change: object = {}) => {
        const next = changeSequence(network, made.id, change);
        return sequenceProblem(next, sequenceById(next, made.id)!);
    };
    expect(said(made.network)).toMatch(/Set the value it opens/);
    expect(said(made.network, { source: null })).toMatch(/Connect it to the node or edge/);
    expect(said(made.network, { target: null })).toMatch(/Connect it to the valve/);
    expect(said(made.network, { open_at: 6e5, close_at: 5e5 })).toMatch(/leave a gap/);
    expect(said(made.network, { open_at: 5e5, close_at: 6e5 })).toBeNull();
    expect(said(made.network, { does: "hold", at: 5e5, until: 6e5 })).toMatch(/lower/);
    expect(said(made.network, { does: "pid", setpoint: 5e5 })).toMatch(/switch it to Throttle/);
    expect(said(setThrottle(made.network, "p4", { curve: null }), { does: "pid", setpoint: 5e5 })).toMatch(/gains/);
    expect(problemsOf(made.network, new Map()).has(made.id)).toBe(true);
    const steady: Network = { ...made.network, run: { ...made.network.run, mode: "steady" } };
    expect(problemsOf(steady, new Map()).has(made.id)).toBe(false);
});

test("sequences go with their valves: deleted, duplicated, copied, and pasted", () => {
    const made = linkParts(plant(), "p2", "p4")!;
    // Its valve gone, so is it; what it reads gone, it's there to be connected again.
    expect(removeItems(made.network, new Set(["p4"])).sequences).toEqual([]);
    const unread = removeItems(made.network, new Set(["p2"]));
    expect(sequenceById(unread, made.id)).toMatchObject({ source: null, target: "p4" });
    // A copy's move the copy, and read it where what they read came too.
    const both = duplicateItems(made.network, new Set(["p2", "p4"]), { x: 0, y: 200 });
    const copies = both.network.sequences.slice(made.network.sequences.length);
    const [valve, ullage] = [both.network.edges.at(-1)!, both.network.nodes.at(-1)!];
    expect(copies.map((one) => [one.kind, one.source, one.target])).toEqual([
        ["link", ullage.id, valve.id],
        ["timer", null, valve.id],
    ]);
    expect(new Set(both.network.sequences.map((one) => one.id)).size).toBe(4);
    const pasted = pasteItems(emptyNetwork(), copyItems(made.network, new Set(["p2", "p4"])), { x: 0, y: 0 });
    expect(pasted.network.sequences.map((one) => one.kind)).toEqual(["link", "timer"]);
});

test("a link reads one segment of a node cut into several", () => {
    const made = linkParts(plant(), "p2", "p4")!;
    const cut = settled(setSegments(made.network, "p2", 3));
    expect(sequenceById(cut, made.id)!.source).toBe("p2-s1"); // the first, of one read whole
    const read = setSource(cut, made.id, "p2-s2");
    expect(sequenceById(read, made.id)!.source).toBe("p2-s2");
    expect(spread(read).nodes.map((one) => one.id)).toContain("p2-s2");
    expect(sequenceById(settled(setSegments(read, "p2", null)), made.id)!.source).toBe("p2");
});

test("a controller's target over time is sent with a run, by its id, and nothing is in a steady one", async () => {
    const made = linkParts(setThrottle(plant(), "p5", { curve: null }), "p2", "p5")!;
    const rows: [number, number][] = [
        [0, 4e5],
        [1, 5e5],
    ];
    const over = changeSequence(made.network, made.id, { input: { source: "table", rows } });
    expect((await seriesOf(over, new Map()))[`${made.id}.target`]).toEqual({
        name: "Table",
        t: [0, 1],
        v: [4e5, 5e5],
    });
    expect(await seriesOf({ ...over, run: { ...over.run, mode: "steady" } }, new Map())).toEqual({});
});

/** Where a point of the drawing is on the page (jsdom lays nothing out, so the canvas is at its corner). */
function clientAt(x: number, y: number) {
    const drawn = document.querySelector(".ff-canvas g[transform^='scale']")!.getAttribute("transform")!;
    const [zoom, dx, dy] = [...drawn.matchAll(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)].map((one) => Number(one[0]));
    return { clientX: (x + dx!) * zoom!, clientY: (y + dy!) * zoom! };
}

test("sequences are always on the network: one is added, connected, set, ranked, and saved", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Pressing", PLANT);
    const saved = async () => readNetwork((await team.fullflowNetwork(team.chief, made.id)).network);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: /^Ullage/ }, { timeout: 5000 });
    expect(screen.getByRole("img", { name: "Press valve timer, Timer: Closed, open 0.5 s" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sequences" })).toBeNull();
    const library = within(screen.getByRole("group", { name: "Sequences" }));
    expect(library.getAllByRole("button").map((one) => one.textContent)).toEqual([
        "?",
        "Timer",
        "Control link",
        "Abort run",
    ]);

    // Added, and connected from its points: to the ullage it reads, and to its valve, not to anything else.
    await screen.findByText("Saved"); // wait for the editing lock so Control link is enabled
    await userEvent.click(library.getByRole("button", { name: "Control link" }));
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(await inspector.findByRole("heading", { name: "Control link" })).toBeTruthy();
    const pointer = { pointerId: 1, button: 0 };
    const canvas = document.querySelector(".ff-canvas")!;
    const connect = (end: "source" | "target", x: number) => {
        fireEvent.pointerDown(document.querySelector(`[data-join="s2:${end}"] circle`)!, {
            ...pointer,
            ...clientAt(0, -99),
        });
        fireEvent.pointerMove(canvas, { ...pointer, ...clientAt(x, -20) });
        fireEvent.pointerMove(canvas, { ...pointer, ...clientAt(x, 0) });
        fireEvent.pointerUp(canvas, { ...pointer, ...clientAt(x, 0) });
    };
    const controls = inspector.getByRole("combobox", { name: "Controls" }) as HTMLSelectElement;
    connect("source", 320);
    connect("target", 320); // a node: nothing
    expect(controls.value).toBe("");
    connect("target", 160);
    expect(controls.value).toBe("p4");
    expect((inspector.getByRole("combobox", { name: "Reads" }) as HTMLSelectElement).value).toBe("p2");
    expect((inspector.getByRole("combobox", { name: "Value it reads" }) as HTMLSelectElement).value).toBe("pressure");

    const does = inspector.getByRole("combobox", { name: "Function" });
    expect(
        within(does)
            .getAllByRole("option")
            .map((one) => one.textContent),
    ).toEqual([
        "Bang bang control",
        "Bounded control",
        "PID control loop (throttle valves)",
        "LQR control loop (throttle valves)",
        "Fixed schedule (throttle valves)",
    ]);
    await userEvent.selectOptions(does, "hold");
    const type = async (name: string, value: string) => {
        const box = inspector.getByRole("textbox", { name });
        await userEvent.clear(box);
        await userEvent.type(box, `${value}{Enter}`);
    };
    await type("Value it's kept past (psia)", "500");
    await type("Delay before it's kept (s)", "0.2");
    expect(screen.getByRole("img", { name: /Keep closed > 500 psia after 0.2 s/ })).toBeTruthy();
    const ranking = within(inspector.getByRole("list", { name: /^What controls Press valve/ }));
    expect(ranking.getAllByRole("listitem")).toHaveLength(2);
    await waitFor(async () => {
        const [link, timer] = (await saved()).sequences;
        expect(link).toMatchObject({ kind: "link", source: "p2", target: "p4", does: "hold", delay: 0.2 });
        expect(link!.at).toBeCloseTo(500 * PSI, 0);
        expect(timer!.kind).toBe("timer");
    });

    // Under the timer it never acts, and says so.
    await userEvent.click(ranking.getByRole("button", { name: /^Move Link 1 down/ }));
    expect(await ranking.findByText("Never acts, under Press valve timer")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));

    // Its lines are connections of their own: deleted with the key, or from the right-click menu, and its fields say so.
    const panel = () => within(screen.getByRole("region", { name: "Inspector" })); // another for each kind of thing
    const line = (key: string) => document.querySelector(`[data-item="${key}"] .ff-wire-hit`)!;
    const linkId = (await saved()).sequences.find((one) => one.kind === "link")!.id;
    fireEvent.pointerDown(line(`${linkId}:source`), { ...pointer, ...clientAt(240, -50) });
    fireEvent.pointerUp(canvas, { ...pointer, ...clientAt(240, -50) });
    await waitFor(() => expect(panel().getByRole("heading", { name: "Connection" })).toBeTruthy());
    expect(panel().getByText("Link 1 reads Ullage")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(() => expect(line(`${linkId}:source`)).toBeNull());
    fireEvent.contextMenu(line(`${linkId}:target`), { clientX: 10, clientY: 10 });
    await userEvent.click(screen.getByRole("menuitem", { name: /^Delete/ }));
    await waitFor(async () =>
        expect((await saved()).sequences.find((one) => one.kind === "link")).toMatchObject({
            source: null,
            target: null,
        }),
    );
    expect((await saved()).edges).toHaveLength(2);

    // Deleted with the key; the parts under it are still there to be moved.
    const block = screen.getByRole("img", { name: /^Link 1, Control link/ });
    await userEvent.pointer({ keys: "[MouseLeft]", target: block.querySelector("rect")! });
    for (const name of ["Reads", "Controls"]) {
        const field = panel().getByRole("combobox", { name }) as HTMLSelectElement;
        expect(field.selectedOptions[0]!.textContent).toBe("Not connected");
    }
    fireEvent.keyDown(document.body, { key: "Delete" });
    await waitFor(async () => expect((await saved()).sequences.map((one) => one.kind)).toEqual(["timer"]));
    const vent = screen.getByRole("img", { name: /^Vent,/ });
    fireEvent.pointerDown(vent.querySelector("circle")!, { ...pointer, ...clientAt(480, 0) });
    fireEvent.pointerMove(canvas, { ...pointer, ...clientAt(480, 100) });
    fireEvent.pointerUp(canvas, { ...pointer, ...clientAt(480, 100) });
    await waitFor(async () => expect((await saved()).edges[1]!.y).toBe(100));
});

test("a valve's commands and fixed position are on a line, and it has its CdA by position once it throttles", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Throttled", PLANT);
    const saved = async () => readNetwork((await team.fullflowNetwork(team.chief, made.id)).network).edges[1]!;
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const vent = await screen.findByRole("img", { name: /^Vent,/ }, { timeout: 5000 });
    await userEvent.pointer({ keys: "[MouseLeft]", target: vent.querySelector("circle")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    const box = (name: string) => inspector.getByRole("textbox", { name }) as HTMLInputElement;
    const line = box("Fixed position").closest(".ff-commands-line")! as HTMLElement;
    const all = within(line).getAllByRole("textbox") as HTMLInputElement[];
    expect(all).toEqual([box("Closed command"), box("Open command"), box("Fixed position")]);
    // No timer of its own follows a Yorg channel, which is all the two commands are for: grayed.
    expect(all.map((one) => [one.value, one.disabled])).toEqual([
        ["0", true],
        ["1", true],
        ["1", false],
    ]);
    await userEvent.clear(box("Fixed position"));
    await userEvent.type(box("Fixed position"), "0{Enter}");
    await waitFor(async () => expect((await saved()).settings.position).toBe(0));

    const throttle = inspector.getByRole("switch", { name: "Throttle valve" });
    await userEvent.click(throttle);
    const table = within(inspector.getByRole("group", { name: "CdA by position" }));
    expect(table.getByText("CdA (%)")).toBeTruthy();
    expect(table.getAllByRole("textbox").map((one) => (one as HTMLInputElement).value)).toEqual([
        "0",
        "0",
        "50",
        "50",
        "100",
        "100",
    ]);
    await waitFor(async () => expect((await saved()).throttle).toEqual({ curve: THROTTLE_START }));
    // Simple again, its table's gone.
    await userEvent.click(throttle);
    expect(inspector.queryByRole("group", { name: "CdA by position" })).toBeNull();
    await waitFor(async () => expect((await saved()).throttle).toBeNull());
});

test("a valve whose timer follows a Yorg channel has its closed and open commands to type", async () => {
    const team = await Team.create();
    const press = valve("p4", "Press valve", "p1", "p2", 160, {
        inputs: { command: { source: "yorg", dataset: 1, channel: "XV-1", test: "Test", start: null } },
    });
    const made = await team.network(team.chief, "Followed", { ...PLANT, edges: [press, PLANT.edges[1]] });
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const drawn = await screen.findByRole("img", { name: /^Press valve, (?!Timer)/ }, { timeout: 5000 });
    await userEvent.pointer({ keys: "[MouseLeft]", target: drawn.querySelector("circle")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    const open = inspector.getByRole("textbox", { name: "Open command" }) as HTMLInputElement;
    expect(open.disabled).toBe(false);
    await userEvent.clear(open);
    await userEvent.type(open, "5{Enter}");
    await waitFor(async () => {
        const { network } = await team.fullflowNetwork(team.chief, made.id);
        expect(readNetwork(network).edges[0]!.settings.open_value).toBe(5);
    });
});
