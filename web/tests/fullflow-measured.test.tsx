import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { renderApp, Team } from "./team";

// FullFlow against a test, through the app: a test config picks a Yorg test, each part's Measured by rows pick its
// channels, an anchor holds the model to one (and finds the knob that does), and a fit turns knobs until the model
// matches; what either found is applied with a Fitted mark.

beforeAll(async () => {
    await import("../src/fullflow/Editor");
});

const PSI = 6894.757293168;
const part = { rotation: 0, flip: false, links: {}, fields: [], description: "" };
// Water at 300 psig through an injector to the atmosphere, run steady; its CdA is off from the test's.
const DRAIN = {
    format: 1,
    nodes: [
        {
            ...part,
            id: "p1",
            domain: "fluid",
            role: "boundary",
            type: "tank",
            name: "Water tank",
            x: 0,
            y: 0,
            settings: { mode: "fixed", pressure: 101325 + 300 * PSI, temperature: 293.15 },
            mix: { basis: "mass", rows: [{ fluid: "liquid:Water", x: 1 }] },
        },
        {
            ...part,
            id: "p2",
            domain: "fluid",
            role: "boundary",
            type: "outlet",
            name: "Atmosphere",
            x: 300,
            y: 0,
            settings: { pressure: 101325, temperature: 293.15 },
            mix: { basis: "mass", rows: [{ fluid: "liquid:Water", x: 1 }] },
        },
    ],
    edges: [
        {
            ...part,
            id: "p3",
            domain: "fluid",
            type: "orifice",
            name: "Injector",
            x: 150,
            y: 0,
            settings: { cda: 3e-5 },
            source: { node: "p1", port: "e" },
            target: { node: "p2", port: "w" },
        },
    ],
    notes: [],
    fluids: ["liquid:Water"],
    run: { mode: "steady", length: 1, dt: 0.01, rtol: 1e-6 },
};
// What a CdA of 2e-5 m² flows at 300 psi: CdA · √(2ρΔP), in kg/s.
const FLOW = 2e-5 * Math.sqrt(2 * 998.2 * 300 * PSI);

type Saved = { edges: { id: string; settings: Record<string, number>; fitted?: Record<string, { how: string }> }[] };

/** The network open, with a test config of a cold flow whose flow meter read FLOW, and the injector measured by it. */
async function measured() {
    const team = await Team.create();
    const coldFlow = await team.data(team.chief, "Cold flow", `Time (s),FM-1 (kg/s)\n0,${FLOW}\n1,${FLOW}\n`);
    const made = await team.network(team.chief, "Drain", DRAIN);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const injector = await screen.findByRole("img", { name: "Injector, Orifice" });
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Tests" }));
    await userEvent.click(screen.getByRole("button", { name: "Add a test config" }));
    const dialog = within(await screen.findByRole("dialog", { name: "The Yorg test Test 1 is of" }));
    await userEvent.click(await dialog.findByRole("button", { name: new RegExp(`^${coldFlow.name}`) }));
    await waitFor(() =>
        expect(
            (dialog.getByRole("textbox", { name: "The run starts at (s in the test)" }) as HTMLInputElement).value,
        ).toBe("0"),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Use this test" }));
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));
    expect(await screen.findByRole("menuitem", { name: "Tests: Test 1" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));

    await userEvent.pointer({ keys: "[MouseLeft]", target: injector.querySelector("circle")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(await inspector.findByText(`Test 1: ${coldFlow.name}`)).toBeTruthy();
    const meter = inspector.getByRole("combobox", { name: "Flow meter" }) as HTMLSelectElement;
    await waitFor(() => expect(meter.disabled).toBe(false));
    await userEvent.selectOptions(meter, "FM-1");
    return { team, made, coldFlow, injector, inspector };
}

const cdaOf = async (team: Team, id: number) =>
    ((await team.fullflowNetwork(team.chief, id)).network as Saved).edges.find((one) => one.id === "p3")!;

test("an anchored flow holds the model to it, and finds the CdA that does, to apply", async () => {
    const { team, made, coldFlow, injector, inspector } = await measured();
    expect(injector.parentElement!.querySelector(".ff-gauge-measured")).toBeTruthy();
    await userEvent.click(inspector.getByRole("checkbox", { name: "Anchor its flow meter" }));
    await waitFor(() => expect(injector.parentElement!.querySelector(".ff-gauge-anchored")).toBeTruthy());
    expect(inspector.getByText("Anchored")).toBeTruthy(); // its CdA moves in each run

    await userEvent.click(screen.getByRole("button", { name: "Run" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "New file" }));
    await waitFor(async () => expect(await team.fullflowHistory(team.chief, made.id)).toHaveLength(1), {
        timeout: 60000,
    });
    const [run] = await team.fullflowHistory(team.chief, made.id);
    expect(run!.test_name).toBe("Test 1");
    expect(run!.details.found![0]).toMatchObject({ part: "p3", key: "cda", how: "anchor" });
    expect(run!.details.found![0]!.value!).toBeCloseTo(2e-5, 6);

    // History says what it found, and Apply sets it: one change, marked.
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    const history = within(screen.getByRole("dialog", { name: "Run history" }));
    expect(history.getByText(/revision \d+ · Test 1/)).toBeTruthy();
    // Anchored, the model's flow is what was measured.
    const off = history.getByRole("table", { name: "How far run 1 was from the test" }).textContent ?? "";
    expect(Math.abs(Number(/Mass flow(\S+) lbm\/s/.exec(off)![1]!.replace("−", "-")))).toBeLessThan(1e-3);
    expect(history.getByRole("table", { name: "What run 1 found" }).textContent).toContain("Injector · CdA");
    await userEvent.click(history.getByRole("button", { name: "Apply" }));
    await waitFor(async () => expect((await cdaOf(team, made.id)).settings.cda).toBeCloseTo(2e-5, 6));
    expect((await cdaOf(team, made.id)).fitted?.cda?.how).toBe("anchor");
    // Unanchored, its CdA shows it was found; changed by hand, it isn't any more.
    await userEvent.click(inspector.getByRole("checkbox", { name: "Anchor its flow meter" }));
    const tag = await inspector.findByText("Fitted");
    expect(tag.getAttribute("title")).toContain("Found by an anchor to Test 1");
    const cda = inspector.getByRole("textbox", { name: /^CdA \(/ });
    await userEvent.clear(cda);
    await userEvent.type(cda, "0.04{Enter}");
    await waitFor(() => expect(inspector.queryByText("Fitted")).toBeNull());
    expect(coldFlow.name).toBeTruthy();
}, 120000);

test("Fit to Data turns the knobs picked until the model matches the test, keeps its best run, and applies what it found", async () => {
    const { team, made } = await measured();
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Fit to Data" }));
    let dialog = within(await screen.findByRole("dialog", { name: "Fit the network to the test" }));
    expect((dialog.getByRole("button", { name: "Fit" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(dialog.getByRole("checkbox", { name: /Injector · CdA/ }));
    await userEvent.click(dialog.getByRole("button", { name: "Fit" }));
    dialog = within(await screen.findByRole("dialog", { name: "Fit done" }, { timeout: 90000 }));
    await waitFor(() => expect(dialog.getByText(/kept as Run 1 · fit/)).toBeTruthy(), { timeout: 30000 });
    const [run] = await team.fullflowHistory(team.chief, made.id);
    expect(run!.method).toBe("fit");
    expect(run!.details.found![0]!.value!).toBeCloseTo(2e-5, 6);
    await userEvent.click(dialog.getByRole("button", { name: "Apply" }));
    await waitFor(async () => expect((await cdaOf(team, made.id)).settings.cda).toBeCloseTo(2e-5, 6));
    expect((await cdaOf(team, made.id)).fitted?.cda?.how).toBe("fit");
    // One change: undone at once.
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await cdaOf(team, made.id)).settings.cda).toBe(3e-5));
}, 180000);
