import { expect, test } from "vitest";
import { channelToSI, followedOf, readCsv, seriesOf, windowOf } from "../src/fullflow/inputs";
import { channelName, detailsOf, liveColumns, resultCsv } from "../src/fullflow/runs";
import {
    addPart,
    emptyNetwork,
    problemsOf,
    readNetwork,
    setInput,
    setType,
    STANDARD_UNITS,
    yorgUnsetOf,
    type Network,
} from "../src/fullflow/network";
import { addSequence, changeSequence, setTarget, setThrottle } from "../src/fullflow/sequences";
import type { PartKind } from "../src/systemModels";

// A network's boundary values over time (src/fullflow/inputs.ts): CSV files read in the field's unit, Yorg channels
// put in SI from theirs and cut to the run, and what a run is sent.

const PSI = 6894.757293168;
const ATMOSPHERE = 101325;

const setting = (key: string, quantity: string, value: number | string) =>
    ({ key, label: key, quantity, default: value, minimum: null, maximum: null, only_when: [] }) as never;
const link = (key: string, quantity: string, role: string) =>
    ({
        key,
        label: key[0]!.toUpperCase() + key.slice(1),
        quantity,
        role,
        help: "",
        only_when: [],
        start_when: null,
    }) as never;

const KINDS = new Map<string, PartKind>([
    [
        "outlet",
        {
            type: "outlet",
            settings: [setting("pressure", "pressure", ATMOSPHERE)],
            links: [link("pressure", "pressure", "boundary")],
            outputs: [{ key: "pressure", label: "Pressure", quantity: "pressure" }],
            details: [{ key: "density", label: "Density", quantity: "density" }],
        } as unknown as PartKind,
    ],
    [
        "valve",
        {
            type: "valve",
            settings: [
                setting("closed_value", "number", 0),
                setting("open_value", "number", 1),
                setting("position", "ratio", 1),
            ],
            links: [link("command", "command", "command")],
            outputs: [],
        } as unknown as PartKind,
    ],
]);

test("a CSV file is two columns, a time and a value in the field's unit, with a header or not", () => {
    const read = readCsv("Time (s),Chamber (psia)\n0,15\n0.5,100\n1;200\n", "pressure", STANDARD_UNITS);
    expect(read).toEqual({
        rows: [
            [0, Number((15 * PSI).toPrecision(12))],
            [0.5, Number((100 * PSI).toPrecision(12))],
            [1, Number((200 * PSI).toPrecision(12))],
        ],
    });
    expect(readCsv("0,1\nnope,2\n", "pressure", STANDARD_UNITS)).toEqual({
        problem: "Row 2 isn't two numbers: a time (s), then a value",
    });
    expect(readCsv("1,1\n0,2\n", "pressure", STANDARD_UNITS)).toEqual({
        problem: "Row 2's time is before the row above's: times have to go up",
    });
    expect(readCsv("Time,Value\n", "pressure", STANDARD_UNITS)).toMatchObject({ problem: /no rows/ });
});

test("a Yorg channel is put in SI from its unit, and cut to the run, on its clock", () => {
    expect(channelToSI("pressure", "psig", 100, STANDARD_UNITS)).toBeCloseTo(ATMOSPHERE + 100 * PSI);
    expect(channelToSI("pressure", "bara", 2, STANDARD_UNITS)).toBeCloseTo(2e5);
    expect(channelToSI("pressure", "psi", 100, STANDARD_UNITS)).toBeCloseTo(ATMOSPHERE + 100 * PSI); // as transducers read
    expect(channelToSI("pressure", "", 100, STANDARD_UNITS)).toBeCloseTo(100 * PSI); // as the network's: absolute
    expect(channelToSI("temperature", "°F", 32, STANDARD_UNITS)).toBeCloseTo(273.15);
    expect(channelToSI("command", "V", 5, STANDARD_UNITS)).toBe(5);
    const samples = { t: Float64Array.from([-1, 0, 1, 2, 3, 4]), v: Float64Array.from([0, 1, Number.NaN, 3, 4, 5]) };
    // From the last sample before its start to the first after its end, with no value left out.
    expect(windowOf(samples, 0.5, 2, (value) => value * 10)).toEqual({ t: [-0.5, 1.5, 2.5], v: [10, 30, 40] });
});

test("a boundary node's and a valve's values over time are sent as series, a valve's timer as its command", async () => {
    let network: Network = emptyNetwork();
    network = addPart(network, { domain: "fluid", place: "boundary" }, { x: 0, y: 0 }).network; // p1
    network = addPart(network, { domain: "fluid", place: "edge" }, { x: 100, y: 0 }).network; // p2
    network = setType(network, "p1", { type: "outlet", label: "Outlet", fixed: {} }, KINDS.get("outlet"));
    network = setType(network, "p2", { type: "valve", label: "Valve", fixed: {} }, KINDS.get("valve"));
    const outlet = network.nodes[0]!;
    expect(followedOf(outlet, KINDS.get("outlet")).map((one) => [one.link.key, one.setting])).toEqual([
        ["pressure", "pressure"],
    ]);
    expect(followedOf(network.edges[0]!, KINDS.get("valve")).map((one) => [one.label, one.quantity])).toEqual([
        ["Position", "ratio"],
    ]);
    network = setInput(network, "p1", "pressure", {
        source: "csv",
        file: "Back.csv",
        rows: [
            [0, 1e5],
            [1, 2e5],
        ],
    });
    const timer = addSequence(network, "timer", { x: 100, y: -60 });
    network = changeSequence(setTarget(timer.network, timer.id, "p2"), timer.id, {
        input: {
            source: "table",
            rows: [
                [0, 0],
                [0.5, 1],
            ],
        },
    });
    network = {
        ...network,
        edges: network.edges.map((one) => ({ ...one, settings: { closed_value: 5, open_value: 0 } })),
    };
    expect(await seriesOf(network, KINDS)).toEqual({
        "p1.pressure": { name: "Back.csv", t: [0, 1], v: [1e5, 2e5] },
        "p2.command": { name: "Table", t: [0, 0.5, 0.5], v: [5, 5, 0] }, // closed at 5, open at 0, from 0.5 s on
    });
    // A throttle valve travels from one row's position to the next's.
    const throttled = setThrottle(network, "p2", { curve: null });
    expect((await seriesOf(throttled, KINDS))["p2.command"]).toMatchObject({ t: [0, 0.5], v: [5, 0] });
    // A Yorg channel, for the script: one point, reading no test.
    network = setInput(network, "p1", "pressure", {
        source: "yorg",
        dataset: 9,
        test: "CF3",
        channel: "PT-1",
        start: 0,
    });
    expect((await seriesOf(network, KINDS, false))["p1.pressure"]).toEqual({ name: "CF3: PT-1", t: [0], v: [0] });
    // Another type lets them go.
    const changed = setType(network, "p2", { type: "line", label: "Line", fixed: {} }, undefined);
    expect(changed.edges[0]!.inputs).toEqual({});
});

test("a network's values over time and its Properties are read back, and what's wrong is let go", () => {
    const read = readNetwork({
        format: 1,
        nodes: [
            {
                id: "p1",
                name: "Chamber",
                inputs: {
                    pressure: {
                        source: "table",
                        rows: [
                            [0, 1],
                            [1, "x"],
                            [2, 3],
                        ],
                    },
                    temperature: { source: "csv", rows: [] },
                    other: { source: "yorg", dataset: 3, channel: "PT", test: "CF", start: -1 },
                },
            },
        ],
        edges: [],
        run: { mode: "steady", length: 900, dt: 0.02 },
    });
    expect(read.nodes[0]!.inputs).toEqual({
        pressure: {
            source: "table",
            rows: [
                [0, 1],
                [2, 3],
            ],
        },
        other: { source: "yorg", dataset: 3, channel: "PT", test: "CF", start: -1 },
    });
    expect(read.run).toEqual({
        mode: "steady",
        length: 1,
        dt: 0.02,
        rtol: 1e-6,
        gas_model: "real",
        compressible: false,
        start_from: "steady",
        two_phase: false,
        two_phase_flow: "dyer",
        unmixed_tanks: false,
    }); // 900 s is past the most
});

test("a setting out of its limits makes a part underdefined, and a Yorg channel not set or gone is said", () => {
    const limited = new Map<string, PartKind>([
        [
            "outlet",
            {
                ...KINDS.get("outlet")!,
                settings: [{ ...(setting("pressure", "pressure", ATMOSPHERE) as object), minimum: 0, maximum: 1e8 }],
            } as unknown as PartKind,
        ],
    ]);
    let network: Network = emptyNetwork();
    network = addPart(network, { domain: "fluid", place: "boundary" }, { x: 0, y: 0 }).network; // p1
    // Typed by hand, as a node was before nodes held fluids: its catalog settings are what's checked.
    network = { ...network, nodes: network.nodes.map((one) => ({ ...one, mix: null })) };
    network = setType(network, "p1", { type: "outlet", label: "Outlet", fixed: {} }, limited.get("outlet"));
    expect(problemsOf(network, limited).get("p1")).toBeUndefined();
    const below = { ...network, nodes: network.nodes.map((one) => ({ ...one, settings: { pressure: -5 } })) };
    expect(problemsOf(below, limited).get("p1")).toBe("Its pressure is out of its limits");

    expect(yorgUnsetOf(network, new Set()).size).toBe(0);
    network = setInput(network, "p1", "pressure", {
        source: "yorg",
        dataset: 7,
        test: "Cold flow",
        channel: "",
        start: 0,
    });
    expect(yorgUnsetOf(network, null).get("p1")).toBe("Pick the Yorg channel its pressure follows");
    network = setInput(network, "p1", "pressure", {
        source: "yorg",
        dataset: 7,
        test: "Cold flow",
        channel: "PT",
        start: 0,
    });
    expect(yorgUnsetOf(network, null).size).toBe(0); // Yorg's tests not read yet
    expect(yorgUnsetOf(network, new Set([7])).size).toBe(0);
    expect(yorgUnsetOf(network, new Set([8])).get("p1")).toMatch(/follows Cold flow, which isn't in Yorg anymore/);
});

test("a run's channels are each part's outputs and details, named by part, as written and as they come", () => {
    let network: Network = emptyNetwork();
    network = addPart(network, { domain: "fluid", place: "boundary" }, { x: 0, y: 0 }).network; // p1
    network = setType(network, "p1", { type: "outlet", label: "Outlet", fixed: {} }, KINDS.get("outlet"));
    network = { ...network, nodes: network.nodes.map((node) => ({ ...node, name: "Chamber" })) };
    expect(channelName({ name: "Chamber" }, { key: "mass_flow", label: "Flow" })).toBe("Chamber · Mass flow");
    const result = {
        times: [0, 1],
        series: { "p1.pressure": [ATMOSPHERE, ATMOSPHERE + 100 * PSI], "p1.density": [1000, null] },
        notes: [],
        steps: 2,
        elapsed: 0,
    };
    expect(resultCsv(network, KINDS, result).split("\n").slice(0, 3)).toEqual([
        "Time (s),Chamber · Pressure (psia),Chamber · Density (lbm/ft³)",
        "0,14.69594878,62.42796058",
        "1,114.6959488,",
    ]);
    // As a run goes: the outputs it reports, by part.output (a knob's left out), each step's time and their values.
    const live = liveColumns(
        network,
        KINDS,
        ["p1.pressure", "p1.knob"],
        [
            [0, ATMOSPHERE, 1],
            [0.5, null, 1],
        ],
    );
    expect(live).toEqual({
        times: [0, 0.5],
        columns: [{ name: "Chamber · Pressure", unit: "psia", values: [ATMOSPHERE / PSI, null] }],
    });
});

test("a run keeps each liquid node's highest and lowest pressure by name, and where it stopped", () => {
    const network = {
        ...emptyNetwork(),
        nodes: [{ id: "n1", name: "MFV inlet", segments: null }],
    } as unknown as Network;
    const peak = { high: 7e6, high_at: 0.0064, low: 1e5, low_at: 0.01 };
    const result = { times: [0], series: {}, notes: [], steps: 1, elapsed: 1 };
    const found = detailsOf(network, KINDS, { ...result, peaks: { n1: peak }, stopped: { part: "n1", at: 0.01 } }, {});
    expect(found.peaks).toEqual([{ part: "n1", name: "MFV inlet", ...peak }]);
    expect(found.stopped).toEqual({ part: "n1", name: "MFV inlet", at: 0.01 });
    expect(detailsOf(network, KINDS, result, {})).toEqual({ found: [], errors: [] }); // nothing compressed: neither
});
