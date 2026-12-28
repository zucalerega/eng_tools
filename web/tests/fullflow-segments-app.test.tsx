import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { renderApp, Team } from "./team";

// Auto Segmentize, through the app: a node cut into segments in the inspector, drawn as them, run as them, and measured
// by them; and a node's button from one place to the other.

beforeAll(async () => {
    await import("../src/fullflow/Editor");
});

const PSI = 6894.757293168361;
const part = { rotation: 0, flip: false, links: {}, fields: [], description: "" };
const water = { basis: "mass", rows: [{ fluid: "liquid:Water", x: 1 }] };
const node = (id: string, name: string, type: string, x: number, settings: object, more: object = {}) => ({
    ...part,
    id,
    domain: "fluid",
    role: "boundary",
    type,
    name,
    x,
    y: 0,
    settings,
    mix: water,
    ...more,
});
const orifice = (id: string, name: string, x: number, source: string, target: string) => ({
    ...part,
    id,
    domain: "fluid",
    type: "orifice",
    name,
    x,
    y: 0,
    settings: { cda: 3e-5 },
    source: { node: source, port: "e" },
    target: { node: target, port: "w" },
});

/** Water from a tank through a tube, to the air, with the tube's wall beside it, touching nothing yet. */
const TUBE = {
    format: 1,
    nodes: [
        node("p1", "Water tank", "tank", 0, { mode: "fixed", pressure: 101325 + 300 * PSI, temperature: 293.15 }),
        node("p2", "Tube", "junction", 300, { volume: 1e-4, pressure: 1e6, temperature: 293.15 }, { role: "interior" }),
        node("p3", "Air", "outlet", 600, { pressure: 101325, temperature: 293.15 }),
        node(
            "p6",
            "Wall",
            "solid",
            300,
            { temperature: 320, material: "material:Inconel 718", mass: 0.5 },
            { domain: "thermal", role: "interior", mix: null, y: 200 },
        ),
    ],
    edges: [
        orifice("p4", "Inlet", 150, "p1", "p2"),
        orifice("p5", "Exit", 450, "p2", "p3"),
        {
            ...part,
            id: "p7",
            domain: "thermal",
            type: "convection",
            name: "Film",
            x: 300,
            y: 100,
            settings: { area: 0.05, coefficient: 500 },
            source: { node: "p6", port: "n" },
            target: { node: "p2", port: "s" },
        },
    ],
    notes: [],
    fluids: ["liquid:Water"],
    materials: ["material:Inconel 718"],
    run: { mode: "steady", length: 1, dt: 0.01, rtol: 1e-6 },
};

type Saved = {
    nodes: { id: string; role: string; segments?: number | null; settings: Record<string, number> }[];
    edges: { id: string; settings: Record<string, number | string> }[];
    tests: { measured: Record<string, { channel: string }> }[];
};

const pick = async (name: RegExp) => {
    const found = await screen.findByRole("img", { name });
    await userEvent.pointer({ keys: "[MouseLeft]", target: found.querySelector("rect, circle")! });
    return found;
};
const inspector = () => within(screen.getByRole("region", { name: "Inspector" }));

async function opened(network: object = TUBE) {
    const team = await Team.create();
    const made = await team.network(team.chief, "Tube", network);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: /^Tube/ });
    await screen.findByText("Saved"); // it's theirs to edit
    const saved = async () => (await team.fullflowNetwork(team.chief, made.id)).network as unknown as Saved;
    return { team, made, saved };
}

async function segmentize(count: string) {
    await pick(/^Tube, /);
    const box = inspector().getByRole("textbox", { name: "Segments" }) as HTMLInputElement;
    expect(box.disabled).toBe(true);
    await userEvent.click(inspector().getByRole("checkbox", { name: "Auto Segmentize" }));
    expect(box.disabled).toBe(false);
    await userEvent.clear(box);
    await userEvent.type(box, `${count}{Enter}`);
}

test("a node's cut into segments in the inspector, and its wall, and runs as them", async () => {
    const { team, made, saved } = await opened();
    await segmentize("1");
    const box = inspector().getByRole("textbox", { name: "Segments" }) as HTMLInputElement;
    expect(box.getAttribute("aria-invalid")).toBe("true"); // more than 1
    await userEvent.clear(box);
    await userEvent.type(box, "3{Enter}");
    // Its wall stays in one piece, with an edge to each segment, until it's cut too: into as many, an edge between each two.
    expect(screen.getByRole("img", { name: /^Film-3, / })).toBeTruthy();
    expect(screen.queryByRole("img", { name: /^Wall-segment-1/ })).toBeNull();
    await pick(/^Wall, /);
    await userEvent.click(inspector().getByRole("checkbox", { name: "Auto Segmentize" }));
    // Each is drawn, in a dotted box: the tube's, its wall's, and the edges between them.
    for (const name of ["Tube-segment-3", "Tube-edge-2", "Wall-segment-3", "Wall-edge-2", "Film-3"]) {
        expect(screen.getByRole("img", { name: new RegExp(`^${name}, `) })).toBeTruthy();
    }
    expect(screen.queryByRole("img", { name: /^Tube-segment-4/ })).toBeNull();
    for (const name of ["Tube", "Wall", "Film"]) {
        expect(document.querySelector(`[aria-label="${name}, its segments"]`)).toBeTruthy();
    }
    // What it needs, red until it's typed; its lines' diameter is worked out.
    await pick(/^Tube-segment-1, /);
    await userEvent.click(inspector().getByRole("button", { name: "Edit Tube" }));
    expect(inspector().getByText("Set its length, to segmentize it")).toBeTruthy();
    await userEvent.type(inspector().getByRole("textbox", { name: "Length (in)" }), "40{Enter}");
    await userEvent.type(inspector().getByRole("textbox", { name: "Absolute roughness (µin)" }), "59{Enter}");
    const wide = inspector().getByRole("textbox", { name: /^Inner diameter/ }) as HTMLInputElement;
    expect(wide.disabled).toBe(true);
    expect(Number(wide.value)).toBeCloseTo(Math.sqrt((4 * 1e-4) / (Math.PI * 1.016)) / 0.0254, 3);
    // Its place can't change while it's in segments.
    const convert = inspector().getByRole("button", { name: "Convert to boundary node" }) as HTMLButtonElement;
    expect(convert.disabled).toBe(true);

    // The film between them is one edge to set up: its total area, and a correlation that reads the flow.
    await pick(/^Film-2, /);
    expect(inspector().getByRole("heading", { name: "Film-2" })).toBeTruthy();
    await userEvent.click(inspector().getByRole("button", { name: "Edit Film" }));
    expect((inspector().getByRole("textbox", { name: /^Total area/ }) as HTMLInputElement).value).toBe("77.5002");
    const from = inspector().getByRole("combobox", { name: "Coefficient from" }) as HTMLSelectElement;
    expect([...from.options].filter((one) => one.disabled).map((one) => one.value)).toEqual([
        "Boiling",
        "Miropolskii",
        "Bartz",
    ]);
    await userEvent.selectOptions(from, "Gnielinski");
    const through = inspector().getByRole("textbox", { name: /^Hydraulic diameter/ }) as HTMLInputElement;
    expect([through.disabled, through.value]).toEqual([true, wide.value]);
    await pick(/^Wall-segment-1, /);
    await userEvent.click(inspector().getByRole("button", { name: "Edit Wall" }));
    await userEvent.type(inspector().getByRole("textbox", { name: "Length (in)" }), "40{Enter}");
    await waitFor(async () => {
        const now = await saved();
        expect(now.nodes.filter((one) => one.segments).map((one) => [one.id, one.segments])).toEqual([
            ["p2", 3],
            ["p6", 3],
        ]);
        expect(now.nodes.find((one) => one.id === "p6")!.settings.length).toBeCloseTo(1.016);
        expect(now.edges).toHaveLength(3); // the network keeps them whole
        expect(now.edges[2]!.settings).toMatchObject({ area: 0.05, correlation: "Gnielinski" });
    });

    // Run, each segment has its own values, by its name.
    await userEvent.click(screen.getByRole("button", { name: "Run" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "New file" }));
    expect(await screen.findByText(/^Steady run at/, {}, { timeout: 60000 })).toBeTruthy();
    await waitFor(async () => {
        const [run] = await team.fullflowHistory(team.chief, made.id);
        const at = (key: string) => run!.values[key]!;
        expect(at("p2-s1.pressure")).toBeGreaterThan(at("p2-s2.pressure"));
        expect(at("p2-s2.pressure")).toBeGreaterThan(at("p2-s3.pressure"));
        expect(at("p6-s3.temperature")).toBeCloseTo(293.15, 0); // steady, the wall's at the water's
    });
    await userEvent.click(screen.getByRole("button", { name: "Script" }));
    const dock = within(screen.getByRole("region", { name: "Script" }));
    expect((await dock.findAllByText(/Tube-segment-2/, {}, { timeout: 5000 })).length).toBeGreaterThan(0);
}, 90000);

test("a test channel is one segment's, and fewer segments ask before it's lost", async () => {
    const team = await Team.create();
    const flow = await team.data(team.chief, "Tube flow", "Time (s),PT-3 (psia)\n0,100\n1,100\n");
    const cut = structuredClone(TUBE);
    Object.assign(cut.nodes[1]!, { segments: 3 });
    Object.assign(cut.nodes[1]!.settings, { length: 1, roughness: 2e-6 });
    Object.assign(cut.nodes[3]!, { segments: 3 });
    Object.assign(cut.nodes[3]!.settings, { length: 1 });
    const tests = [
        { id: "t1", name: "Test 1", dataset: flow.id, test: flow.name, start: 0, measured: {}, follows: {} },
    ];
    const made = await team.network(team.chief, "Tube", { ...cut, tests, test: "t1" });
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const measured = async () =>
        ((await team.fullflowNetwork(team.chief, made.id)).network as unknown as Saved).tests[0]!.measured;
    await pick(/^Tube-segment-3, /);
    const channel = (await inspector().findByRole("combobox", { name: "Pressure transducer" })) as HTMLSelectElement;
    await waitFor(() => expect(channel.disabled).toBe(false));
    await userEvent.selectOptions(channel, "PT-3");
    await waitFor(async () => expect((await measured())["p2-s3.pressure"]?.channel).toBe("PT-3"));

    await userEvent.click(inspector().getByRole("button", { name: "Edit Tube" }));
    const box = inspector().getByRole("textbox", { name: "Segments" }) as HTMLInputElement;
    await userEvent.clear(box);
    await userEvent.type(box, "2{Enter}");
    const asked = within(await screen.findByRole("dialog", { name: "Segments with test channels" }));
    expect(asked.getByText(/^Tube-segment-3 is measured by a test/)).toBeTruthy();
    await userEvent.click(asked.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("img", { name: /^Tube-segment-3, / })).toBeTruthy();
    expect(box.value).toBe("3");
    await userEvent.clear(box);
    await userEvent.type(box, "2{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Change it anyway" }));
    expect(screen.queryByRole("img", { name: /^Tube-segment-3, / })).toBeNull();
    expect(screen.queryByRole("img", { name: /^Wall-segment-3, / })).toBeNull();
    await waitFor(async () => expect(await measured()).toEqual({}));
});

test("a segmentized node moves as one", async () => {
    const { saved } = await opened();
    await segmentize("3");
    await waitFor(async () => expect((await saved()).nodes[1]!.segments).toBe(3));
    const before = (await saved()).nodes[1] as unknown as { x: number; y: number };
    const second = screen.getByRole("img", { name: /^Tube-segment-2, / }).querySelector("rect")!;
    const canvas = document.querySelector('[aria-label="Network"]')!;
    fireEvent.pointerDown(second, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 300, pointerId: 1 });
    await waitFor(async () => {
        const after = (await saved()).nodes[1] as unknown as { x: number; y: number };
        expect(after.x).toBe(before.x);
        expect(after.y).toBeGreaterThan(before.y);
    });
});

test("a wire drawn off a node, or off the box around its segments, and let go on nothing makes a node there", async () => {
    const { saved } = await opened();
    const canvas = document.querySelector('[aria-label="Network"]')!;
    const draw = (from: Element) => {
        fireEvent.pointerDown(from, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
        fireEvent.pointerMove(canvas, { clientX: 100, clientY: 5000, pointerId: 1 });
        expect(document.querySelector(".ff-fresh")).toBeTruthy(); // what letting go makes
        fireEvent.pointerUp(canvas, { clientX: 100, clientY: 5000, pointerId: 1 });
    };
    await waitFor(() => expect(document.querySelector('[data-port="p2:s"]')).toBeTruthy()); // once it's ours to edit
    draw(document.querySelector('[data-port="p2:s"]')!);
    expect(await screen.findByRole("img", { name: "Node 1, no type yet" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Edge 1, no type yet" })).toBeTruthy();
    await segmentize("3");
    expect(document.querySelectorAll(".ff-area-port")).toHaveLength(4); // selected, at its sides
    draw(document.querySelector('[data-port="p2:bottom"]')!);
    expect(await screen.findByRole("img", { name: "Edge 2-3, no type yet" })).toBeTruthy(); // one from each segment
    await waitFor(async () => {
        const now = (await saved()) as unknown as { nodes: object[]; edges: { source: object }[] };
        expect(now.nodes).toHaveLength(6);
        expect(now.edges.at(-1)!.source).toEqual({ node: "p2", port: "s", segment: "all" });
    });
});

test("a fluid node goes from inside the network to its boundary, and back, by a button", async () => {
    const { saved } = await opened();
    await pick(/^Tube, /);
    await userEvent.click(inspector().getByRole("button", { name: "Convert to boundary node" }));
    expect(inspector().queryByRole("checkbox", { name: "Auto Segmentize" })).toBeNull();
    await waitFor(async () => expect((await saved()).nodes[1]!.role).toBe("boundary"));
    await userEvent.click(inspector().getByRole("button", { name: "Convert to interior node" }));
    expect(inspector().getByRole("checkbox", { name: "Auto Segmentize" })).toBeTruthy();
    await waitFor(async () => expect((await saved()).nodes[1]!.role).toBe("interior"));
    // A solid's isn't there: only fluid nodes have it.
    await pick(/^Wall, /);
    expect(inspector().queryByRole("button", { name: /^Convert to/ })).toBeNull();
});

test("a wide vessel in segments runs as lossless, and says so as it starts", async () => {
    const nitrogen = { basis: "mass", rows: [{ fluid: "gas:Nitrogen", x: 1 }] };
    const team = await Team.create();
    const made = await team.network(team.chief, "Tube", {
        format: 1,
        nodes: [
            node(
                "p1",
                "Tube",
                "gas_junction",
                0,
                { volume: 0.055, length: 1.13, roughness: 1.5e-6, pressure: 3.1e7, temperature: 293 },
                { role: "interior", mix: nitrogen, segments: 4 },
            ),
            node("p2", "Air", "outlet", 600, { pressure: 101325, temperature: 293 }, { mix: nitrogen }),
        ],
        edges: [{ ...orifice("p3", "Exit", 300, "p1", "p2"), type: "gas_orifice" }],
        notes: [],
        fluids: ["gas:Nitrogen"],
        run: { mode: "transient", length: 0.05, dt: 0.01, rtol: 1e-6 },
    });
    const runs = await team.dataFolder(team.chief, "FullFlow runs");
    await team.fullflowYorgPath(team.chief, made.id, runs.id);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await userEvent.click(await screen.findByRole("button", { name: "Run" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Run in new Yorg file" }));
    const said = await screen.findByText(/the fluid nodes in Tube are treated as lossless/, {}, { timeout: 20000 });
    await waitFor(async () => expect(await team.fullflowHistory(team.chief, made.id)).toHaveLength(1), {
        timeout: 60000,
    });
    // It stays until it's read.
    await userEvent.click(within(said.closest(".ff-banner")!).getByRole("button", { name: "OK" }));
    expect(screen.queryByText(/are treated as lossless/)).toBeNull();
}, 90000);
