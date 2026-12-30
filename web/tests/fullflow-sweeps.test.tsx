import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { fluidsOf } from "../src/fullflow/fluids";
import { partById, readNetwork, STANDARD_UNITS, type Network } from "../src/fullflow/network";
import { setSegments } from "../src/fullflow/segments";
import { withSolids } from "../src/fullflow/solids";
import { bandsOf, levelsOf, rangeOf, ticksOf } from "../src/fullflow/SweepPlots";
import {
    axisOf,
    changesOf,
    coarseFirst,
    networkAt,
    partsNamed,
    pointWords,
    settingsOf,
    sidesOf,
    slopesOf,
    stepped,
    sweepCsv,
    sweepPoints,
    usePoint,
    usualRange,
    usualResult,
    type Axis,
    type Result,
    type Sweep,
    type Sweepable,
} from "../src/fullflow/sweeps";
import { renderApp, Team } from "./team";

// Sweeps: what can be swept and what each run changes (src/fullflow/sweeps.ts), and setting one up, its plots beside the
// network, and picking a run out of them, through the app. How the server runs one is tests/test_fullflow_sweeps.py's.

beforeAll(async () => {
    await import("../src/fullflow/Editor");
});

const BAR = 1e5;
const blank = { rotation: 0, flip: false, links: {}, fields: [], description: "", inputs: {} };
const water = { basis: "mass", rows: [{ fluid: "liquid:Water", x: 1 }] };
const nitrogen = { basis: "mass", rows: [{ fluid: "gas:Nitrogen", x: 1 }] };
const node = (id: string, name: string, type: string, role: string, x: number, mix: object, settings: object) => ({
    ...blank,
    ...{ id, name, type, role, domain: "fluid", x, y: 0, mix, settings: { temperature: 293, ...settings } },
});
const edge = (id: string, name: string, type: string, from: string, to: string, x: number, settings: object) => ({
    ...blank,
    ...{ id, name, type, domain: "fluid", x, y: 0, settings },
    source: { node: from, port: "e" },
    target: { node: to, port: "w" },
});
/** Water from a tank at 40 bar out through two orifices, steady. */
const FEED = {
    format: 1,
    fluids: ["liquid:Water"],
    run: { mode: "steady", rtol: 1e-8 },
    nodes: [
        node("p1", "Run tank", "tank", "boundary", 0, water, { pressure: 40 * BAR }),
        node("p2", "Manifold", "junction", "interior", 320, water, { pressure: 30 * BAR, volume: 1e-4 }),
        node("p3", "Chamber", "outlet", "boundary", 640, water, { pressure: BAR }),
    ],
    edges: [
        edge("p4", "Inlet", "orifice", "p1", "p2", 160, { cda: 3e-5 }),
        edge("p5", "Injector", "orifice", "p2", "p3", 480, { cda: 2e-5 }),
    ],
};
/** A bottle of nitrogen emptying through a vent, over time. */
const BOTTLE = {
    format: 1,
    fluids: ["gas:Nitrogen"],
    run: { mode: "transient", length: 0.1, dt: 0.005 },
    nodes: [
        node("p1", "Bottle", "gas_junction", "interior", 0, nitrogen, { pressure: 50 * BAR, volume: 1e-3 }),
        node("p2", "Ambient", "outlet", "boundary", 320, nitrogen, { pressure: BAR }),
    ],
    edges: [edge("p3", "Vent", "gas_valve", "p1", "p2", 160, { cda: 5e-6 })],
};

async function parts() {
    const team = await Team.create();
    const { catalog, library } = await team.fullflowParts(team.chief);
    const kinds = withSolids(catalog.parts);
    const fluids = fluidsOf(library);
    const of = (network: Network) => settingsOf(network, kinds, fluids);
    return { kinds, fluids, of, keys: (network: Network) => of(network).map((one) => one.key) };
}
const named = (settings: Sweepable[], key: string) => settings.find((one) => one.key === key)!;

test("what can be swept is what the run reads: no starting pressures steady, and nothing that follows a series", async () => {
    const { keys } = await parts();
    const feed = readNetwork(FEED);
    const steady = keys(feed);
    expect(steady).toEqual(
        expect.arrayContaining(["p1.pressure", "p1.temperature", "p3.pressure", "p4.cda", "p5.cda"]),
    );
    expect(steady.filter((one) => one.startsWith("p2."))).toEqual([]); // a node between is worked out
    const over = keys({ ...feed, run: { ...feed.run, mode: "transient" } });
    expect(over).toEqual(expect.arrayContaining(["p2.pressure", "p2.temperature", "p2.volume"]));
    // A tank's pressure over time has no one value to step.
    const following = readNetwork({
        ...FEED,
        nodes: FEED.nodes.map((one) =>
            one.id === "p1"
                ? {
                      ...one,
                      inputs: {
                          pressure: {
                              source: "table",
                              rows: [
                                  [0, 1e6],
                                  [1, 2e6],
                              ],
                          },
                      },
                  }
                : one,
        ),
    });
    expect(keys(following)).not.toContain("p1.pressure");
    expect(keys(following)).toContain("p1.temperature");
    // A valve's timer's delay is there over time, and not steady, which its sequences sit out.
    const timed = readNetwork({
        ...BOTTLE,
        sequences: [
            {
                id: "s1",
                kind: "timer",
                name: "Vent timer",
                target: "p3",
                x: 0,
                y: -100,
                delay: 0.02,
                input: { source: "table", rows: [[0, 1]] },
            },
        ],
    });
    expect(keys(timed)).toContain("s1.delay");
    expect(keys(timed)).not.toContain("p3.position"); // the timer moves it
    expect(keys(readNetwork(BOTTLE))).toContain("p3.position");
    expect(keys({ ...timed, run: { ...timed.run, mode: "steady" } })).not.toContain("s1.delay");
});

test("a run's changes are the setting's alone, and a node in segments has all its pieces'", async () => {
    const { kinds, fluids, of } = await parts();
    const feed = readNetwork(FEED);
    const injector = named(of(feed), "p5.cda");
    expect(usualRange(injector)).toEqual([1.6e-5, 2.4e-5]);
    expect(usualRange(named(of(feed), "p1.temperature"))).toEqual([278.35, 307.65]);
    const axis = axisOf(injector, stepped(1e-5, 3e-5, 3));
    const points = sweepPoints([axis], [injector], true);
    expect(points.map((one) => one.role)).toEqual(["base", "side", "side", "grid", "grid", "grid"]);
    const changes = changesOf(feed, [injector], [axis], points, kinds, fluids).map((one) => one.changes);
    // What the slope's made of is solved closer than the network asks, and the sweep itself as it asks.
    const tight = { where: "run", path: ["rtol"], value: 1e-9 };
    const cda = (value: number) => ({ where: "edges", id: "p5", path: ["settings", "cda"], value });
    expect(changes).toEqual([
        [tight],
        [tight, cda(2.01e-5)],
        [tight, cda(1.99e-5)],
        [cda(1e-5)],
        [cda(3e-5)],
        [], // the middle one's the network as it is
    ]);

    const piped = setSegments(
        readNetwork({
            ...FEED,
            nodes: FEED.nodes.map((one) =>
                one.id === "p2" ? { ...one, settings: { ...one.settings, length: 1, roughness: 1e-6 } } : one,
            ),
        }),
        "p2",
        4,
    );
    const volume = named(of(piped), "p2.volume");
    const [half] = changesOf(
        piped,
        [volume],
        [axisOf(volume, [volume.value / 2])],
        [{ role: "grid", at: [0] }],
        kinds,
        fluids,
    );
    const volumes = half!.changes.filter((one) => one.where === "nodes" && one.path.at(-1) === "volume");
    expect(volumes).toHaveLength(4);
    expect(volumes.map((one) => one.value)).toEqual(volumes.map(() => volume.value / 2 / 4));
});

test("an orifice sized by its hole sweeps its Cd and its diameter, each keeping the other", async () => {
    const { of } = await parts();
    const feed = readNetwork({
        ...FEED,
        edges: FEED.edges.map((one) =>
            one.id === "p5" ? { ...one, settings: { size_by: "cd", cda: 0.8 * Math.PI * 1e-6, bore: 2e-3 } } : one,
        ),
    });
    const [cd, bore] = [named(of(feed), "p5.cd"), named(of(feed), "p5.bore")];
    expect(cd.value).toBeCloseTo(0.8, 9);
    const both = networkAt(feed, [cd, bore], [axisOf(cd, [0.6]), axisOf(bore, [4e-3])], { role: "grid", at: [0, 0] });
    expect(partById(both, "p5")!.settings.cda).toBeCloseTo(0.6 * Math.PI * 4e-6, 12);
});

test("the first thing plotted answers to what's swept, not a pressure that's held", () => {
    const result = (part: string, key: string) => ({
        key: `${part}.${key}`,
        part,
        name: "",
        output: { key },
        main: true,
    });
    const results = [
        result("p1", "pressure"),
        result("p2", "pressure"),
        result("p4", "mass_flow"),
        result("p5", "mass_flow"),
    ] as unknown as Result[];
    const feed = readNetwork(FEED);
    const of = (...keys: string[]) => ({
        ...{ format: 1 as const, points: [], parts: partsNamed(feed) },
        axes: keys.map((key) => ({ key, part: key.split(".")[0] }) as unknown as Axis),
    });
    expect(usualResult(results, [], of("p5.cda"), true)).toBe("p5.mass_flow");
    expect(usualResult(results, [], of("p1.temperature"), true)).toBe("p4.mass_flow");
    expect(usualResult(results, ["p2"], of("p5.cda"), true)).toBe("p2.pressure"); // the part selected
    expect(usualResult(results, ["p1"], of("p1.pressure"), true)).toBe("p4.mass_flow"); // never against itself
    expect(usualResult(results, [], of("p2.pressure"), false)).toBe("p2.pressure"); // where it goes from there
});

test("a sweep's runs cover its range from the start, and a setting at its limit has one side", () => {
    expect(coarseFirst(5)).toEqual([0, 4, 2, 1, 3]);
    for (const count of [1, 2, 3, 4, 7, 11, 12, 101]) {
        expect([...coarseFirst(count)].sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, at) => at));
    }
    const full = { value: 1, least: 0, most: 1 } as Sweepable;
    expect(sidesOf(full, 2)).toEqual([{ role: "side", axis: 2, value: 0.995 }]);
    expect(sidesOf({ ...full, value: 0 }, 0)).toEqual([]);
});

test("slopes, words, a CSV, and a run's settings come out of what a sweep kept", async () => {
    const { kinds, of } = await parts();
    const feed = readNetwork(FEED);
    const injector = named(of(feed), "p5.cda");
    const axis = axisOf(injector, [1e-5, 3e-5]);
    const points = sweepPoints([axis], [injector], true);
    const sweep = {
        mode: "steady",
        kind: "sweep",
        setup: { format: 1, axes: [axis], points, parts: partsNamed(feed) },
        names: ["p5.mass_flow"],
        records: new Map([
            [0, { point: 0, notes: [], last: [2] }],
            [1, { point: 1, notes: [], last: [2.006] }],
            [2, { point: 2, notes: [], last: [1.994] }],
            [3, { point: 3, notes: [], failed: 'It said "no", twice' }],
        ]),
    } as unknown as Sweep;
    const { slopes, failed } = slopesOf(sweep, "p5.mass_flow", "last");
    expect(failed.size).toBe(0);
    expect(slopes).toHaveLength(1);
    expect(slopes[0]!.share).toBeCloseTo(0.6, 9); // 0.3% of it for 0.5% of the setting
    expect(slopes[0]!.curved).toBe(false);
    const bent = new Map(sweep.records).set(2, { point: 2, notes: [], last: [2] });
    expect(slopesOf({ ...sweep, records: bent }, "p5.mass_flow", "last").slopes[0]!.curved).toBe(true);

    const si = { ...STANDARD_UNITS };
    expect(pointWords(sweep.setup, points[0]!, si)).toBe("As the network was");
    expect(pointWords(sweep.setup, points[4]!, si)).toMatch(/^Injector · CdA 0\.0465 in²$/);
    const rows = sweepCsv(sweep, kinds, si).trim().split("\n");
    expect(rows[0]).toMatch(/^Run,Injector · CdA \(in²\),Injector · Mass flow \(lbm\/s\),Notes$/);
    expect(rows).toHaveLength(5); // and the run not made yet isn't there
    expect(rows[4]).toContain('"Failed: It said ""no"", twice"');

    const used = usePoint(feed, sweep.setup, points[4]!, of(feed))!;
    expect(partById(used, "p5")!.settings.cda).toBe(3e-5);
    expect(usePoint(feed, sweep.setup, points[4]!, [])).toBeNull(); // the part's gone
});

test("a map's colors change along lines through its runs, and leave out a cell with a failed corner", () => {
    const grid = [0, 1, 2];
    const plane = (column: number, row: number) => column + row;
    const levels = levelsOf([0, 4]);
    expect([levels[0], levels.at(-1)]).toEqual([0, 4]);
    const area = (found: ReturnType<typeof bandsOf>) =>
        found.reduce((sum, { shape }) => {
            const twice = shape.reduce((all, one, at) => {
                const next = shape[(at + 1) % shape.length]!;
                return all + one.x * next.y - next.x * one.y;
            }, 0);
            return sum + Math.abs(twice) / 2;
        }, 0);
    const bands = bandsOf(grid, grid, plane, levels);
    expect(area(bands)).toBeCloseTo(4, 9); // it's all there, once
    for (const { band, shape } of bands) {
        for (const one of shape) {
            expect(one.x + one.y).toBeGreaterThanOrEqual(levels[band]! - 1e-9);
            expect(one.x + one.y).toBeLessThanOrEqual(levels[band + 1]! + 1e-9);
        }
    }
    const holed = bandsOf(grid, grid, (column, row) => (column === 2 && row === 2 ? null : plane(column, row)), levels);
    expect(area(holed)).toBeCloseTo(3, 9);
    expect(ticksOf(0, 1, 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    const [low, high] = rangeOf([5, 5]);
    expect(low).toBeLessThan(5);
    expect(high).toBeGreaterThan(5);
});

async function openStudy(item: RegExp) {
    await userEvent.click(screen.getByRole("button", { name: /^Tests\/Studies/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Sweeps/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}
const viewer = () => within(screen.getByRole("region", { name: "Sweep" }));
async function done() {
    await screen.findByRole("region", { name: "Sweep" }, { timeout: 5000 });
    await viewer().findByText(/· took/, {}, { timeout: 25_000 });
}

test("a sweep is set up, plotted beside the network, and a run's settings used, and undone", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: /^Manifold/ }, { timeout: 5000 });
    await openStudy(/^New sweep/);
    const dialog = within(await screen.findByRole("dialog", { name: "New sweep" }));
    await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Setting" }), "Injector · CdA");
    const [from, points] = [dialog.getByLabelText("From"), dialog.getByLabelText("Points")];
    const start = dialog.getByRole("button", { name: "Start" }) as HTMLButtonElement;
    await userEvent.clear(from);
    expect(start.disabled).toBe(true);
    expect(dialog.getByText("Type what to take Injector · CdA from and to")).toBeTruthy();
    await userEvent.type(from, "-1");
    expect(dialog.getByText(/^Injector · CdA can be at least /)).toBeTruthy();
    await userEvent.clear(from);
    await userEvent.type(from, "0.02");
    await userEvent.clear(points);
    await userEvent.type(points, "3");
    expect(dialog.getByText("6 runs, steady")).toBeTruthy();
    await userEvent.click(start);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await done();
    expect(viewer().getByRole("heading", { name: "Injector · CdA" })).toBeTruthy();
    const plot = within(viewer().getByRole("group", { name: "Injector · Mass flow by Injector · CdA" }));
    expect(plot.getAllByRole("button")).toHaveLength(3);
    expect(viewer().getByText("Linearized at now")).toBeTruthy();

    await userEvent.click(plot.getByRole("button", { name: /Injector · CdA 0\.02 in²/ }));
    const run = within(viewer().getByRole("region", { name: "Run" }));
    expect(run.getByRole("heading", { name: "Injector · CdA 0.02 in²" })).toBeTruthy();
    // Another result is plotted from the run's list.
    await userEvent.click(run.getByRole("button", { name: "Manifold · Pressure" }));
    expect(viewer().getByRole("group", { name: "Manifold · Pressure by Injector · CdA" })).toBeTruthy();
    await userEvent.click(run.getByRole("button", { name: "Use these settings" }));
    const cda = async () =>
        partById(readNetwork((await team.fullflowNetwork(team.chief, made.id)).network), "p5")!.settings.cda as number;
    await waitFor(async () => expect(await cda()).toBeCloseTo(0.02 * 0.0254 ** 2, 12), { timeout: 5000 });
    await userEvent.click(screen.getByRole("button", { name: /^Undo/ }));
    await waitFor(async () => expect(await cda()).toBe(2e-5), { timeout: 5000 });

    await userEvent.click(viewer().getByRole("radio", { name: "Table" }));
    expect(viewer().getAllByRole("row", { name: /^\d/ }).length).toBeGreaterThanOrEqual(3);
    await userEvent.click(viewer().getByRole("button", { name: "Assumptions" }));
    expect(screen.getByRole("dialog", { name: "What this sweep assumed" }).textContent).toContain(
        "measured from two runs",
    );
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));

    // Closed, it's in the menu, to open again or delete.
    await userEvent.click(viewer().getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Sweep" })).toBeNull();
    await openStudy(/^Injector · CdA/);
    await done();
    await userEvent.click(viewer().getByRole("button", { name: "Delete" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Sweep" })).toBeNull());
    expect(await team.fullflowSweeps(team.chief, made.id)).toEqual([]);
});

test("a sensitivity ranks what moves a result, says what doesn't, and picks its part out on the network", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Ranked", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: /^Manifold/ }, { timeout: 5000 });
    await openStudy(/^Sensitivity/);
    const dialog = within(await screen.findByRole("dialog", { name: "Sensitivity" }));
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    await done();
    const bars = within(viewer().getByRole("list", { name: "Inlet · Mass flow for 1% more of each setting" }));
    const shown = bars.getAllByRole("button");
    // Two orifices in series: the flow goes 9/13 with the smaller's CdA, 4/13 with the other's, and 1/2·40/39 with the
    // tank's pressure.
    expect(shown.slice(0, 3).map((one) => one.textContent)).toEqual([
        expect.stringMatching(/^Injector · CdA\+0\.69\d%/),
        expect.stringMatching(/^Run tank · Pressure\+0\.51\d%/),
        expect.stringMatching(/^Inlet · CdA\+0\.30\d%/),
    ]);
    expect(viewer().getByText("No effect:").parentElement!.textContent).toContain("Chamber · Temperature");
    await userEvent.click(shown[0]!);
    expect(shown[0]!.getAttribute("aria-pressed")).toBe("true");
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect((inspector.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Injector");
    // The keys are the plots' while they're the side in use: Delete leaves the part be.
    await userEvent.keyboard("{Delete}");
    expect(screen.getByRole("img", { name: /^Injector/ })).toBeTruthy();
});

test("a supernode changes nothing swept, and a sensitivity's bar opens the one its part is in", async () => {
    // The manifold and what's after it in a supernode, the injector in another in that.
    const gathered = {
        ...FEED,
        nodes: FEED.nodes.map((one) => (one.id === "p1" ? one : { ...one, within: "g1" })),
        edges: FEED.edges.map((one) => (one.id === "p5" ? { ...one, within: "g2" } : one)),
        supers: [
            { id: "g1", name: "Engine", x: 320, y: 200, joins: [] },
            { id: "g2", name: "Injection", x: 480, y: 200, joins: [], within: "g1" },
        ],
    };
    const { kinds, fluids, of } = await parts();
    const changes = [FEED, gathered].map((one) => {
        const network = readNetwork(one);
        const swept = of(network);
        const axes = swept.map((each) => axisOf(each));
        return changesOf(
            network,
            swept,
            axes,
            axes.flatMap((_, at) => sidesOf(swept[at]!, at)),
            kinds,
            fluids,
        );
    });
    expect(changes[1]!.length).toBeGreaterThan(0);
    expect(changes[1]).toEqual(changes[0]);

    const team = await Team.create();
    const made = await team.network(team.chief, "Gathered", gathered);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "Engine, supernode" }, { timeout: 5000 });
    expect(screen.queryByRole("img", { name: /^Injector/ })).toBeNull();
    await openStudy(/^Sensitivity/);
    const dialog = within(await screen.findByRole("dialog", { name: "Sensitivity" }));
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    await done();
    const bar = (name: RegExp) => viewer().getByRole("button", { name });
    await userEvent.click(bar(/^Injector · CdA/));
    expect(await screen.findByRole("img", { name: /^Injector/ })).toBeTruthy();
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect((inspector.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Injector");
    // And one on the main diagram goes back out to it.
    await userEvent.click(bar(/^Run tank · Pressure/));
    expect(await screen.findByRole("img", { name: "Engine, supernode" })).toBeTruthy();
    expect((inspector.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Run tank");
    expect(bar(/^Run tank · Pressure/).getAttribute("aria-pressed")).toBe("true");
});

test("two settings over time make a map, lines, and each run over time", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Blowdown", BOTTLE);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: /^Bottle/ }, { timeout: 5000 });
    await openStudy(/^New sweep/);
    const dialog = within(await screen.findByRole("dialog", { name: "New sweep" }));
    await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Setting" }), "Bottle · Pressure");
    await userEvent.click(dialog.getByRole("button", { name: "+ Second setting" }));
    await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Setting 2" }), "Bottle · Volume");
    for (const which of ["Points 1", "Points 2"]) {
        await userEvent.clear(dialog.getByLabelText(which));
        await userEvent.type(dialog.getByLabelText(which), "2");
    }
    expect(dialog.getByText("5 runs, each 0.1 s long")).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    await done();
    // What the bottle's pressure ends at, by what it started at: the first thing plotted.
    const map = within(
        viewer().getByRole("group", { name: "Bottle · Pressure, final by Bottle · Pressure and Bottle · Volume" }),
    );
    expect(map.getAllByRole("button")).toHaveLength(4);
    const time = within(await viewer().findByRole("region", { name: "Over time" }));
    await waitFor(() =>
        expect(time.getByRole("group", { name: "Bottle · Pressure over time" }).querySelectorAll("path")).toHaveLength(
            2,
        ),
    );
    await userEvent.selectOptions(viewer().getByRole("combobox", { name: "Reading" }), "Highest");
    await userEvent.click(viewer().getByRole("radio", { name: "Lines" }));
    const lines = viewer().getByRole("group", { name: "Bottle · Pressure, highest by Bottle · Pressure" });
    expect(within(lines).getAllByRole("button")).toHaveLength(4);
});

test("only analysts start sweeps, and anyone sees them", async () => {
    const team = await Team.create();
    const bob = await team.member("bob-sweeps");
    const made = await team.network(bob, "Shared", FEED);
    renderApp(bob, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: /^Manifold/ }, { timeout: 5000 });
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^Sweeps/ }));
    for (const name of ["New sweep…", "Sensitivity…"]) {
        expect((screen.getByRole("menuitem", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
});
