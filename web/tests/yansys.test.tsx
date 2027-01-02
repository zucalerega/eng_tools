import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { wasmFrom } from "../src/vault/caliper/step";
import { kernelsFrom } from "../src/yansys/fea/kernels";
import { modelFrom, type MaterialProperties, type Model } from "../src/yansys/model";
import type { AnalysisDetail } from "../src/yansys/api";
import { renderApp, Team, type Member } from "./team";

// Yansys, through the app, against the real server, and solved by the real kernels.

const here = (path: string) => resolve(import.meta.dirname, path);
const bytes = async (path: string) => (await readFile(here(path))).buffer as ArrayBuffer;

beforeAll(async () => {
    wasmFrom(() => bytes("../node_modules/occt-import-js/dist/occt-import-js.wasm"));
    kernelsFrom((kernel) => bytes(`../src/yansys/kernels/${kernel}.wasm`));
    // Its pages load when one's first opened: loaded here first, not while a test waits.
    await Promise.all([
        import("../src/yansys/Analyses"),
        import("../src/yansys/Editor"),
        import("../src/yansys/Materials"),
        import("../src/yansys/Help"),
    ]);
});

/** A field, typed into and left. */
function fill(label: string | RegExp, text: string, within_ = within(document.body)) {
    const box = within_.getByLabelText(label);
    fireEvent.change(box, { target: { value: text } });
    fireEvent.blur(box);
}
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** A material's row in the list of them. */
const rowOf = async (name: string) => (await screen.findByRole("button", { name: `View ${name}` })).closest("tr")!;
const outline = () => within(screen.getByRole("navigation", { name: "Outline" }));
const outlined = (name: RegExp) => waitFor(() => outline().getByRole("button", { name }), { timeout: 20_000 });
const details = () => within(screen.getByRole("complementary", { name: "Details" }));

async function tab(team: Team) {
    const [file] = await team.checkin(team.chief, { "Tab.STEP": await readFile(here("fixtures/tab.step"), "utf8") });
    return file!;
}
async function analysis(team: Team, who: Member, name: string, model: Partial<Model> = {}): Promise<AnalysisDetail> {
    return team.yansys<AnalysisDetail>(who, "POST", "/analyses", { name, model: modelFrom({ ...model }) });
}
const stored = (team: Team, id: number) => team.yansys<AnalysisDetail>(team.chief, "GET", `/analyses/${id}`);

test("anyone opens Yansys, and is told it's experimental; only admins change the materials' cards", async () => {
    const team = await Team.create();
    const app = renderApp(await team.member("Reader"), "/");
    await userEvent.click(await within(await screen.findByRole("main")).findByRole("link", { name: /^Yansys/ }));
    expect(await screen.findByRole("heading", { name: "Analyses" })).toBeTruthy();
    expect(screen.getByText("Experimental.")).toBeTruthy();
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    await userEvent.click(nav.getByRole("link", { name: "Materials" }));
    await rowOf("Aluminum 6061-T6");
    for (const name of ["New card", "Edit", "Delete", "Copy to a card"])
        expect(screen.queryByRole("button", { name })).toBeNull();
    await userEvent.click(nav.getByRole("link", { name: "Help" }));
    expect(await screen.findByRole("heading", { name: "What it can't tell you" })).toBeTruthy();
    app.unmount();

    renderApp(team.chief, "/yansys/materials");
    expect(await screen.findByRole("button", { name: "New card" })).toBeTruthy();
});

/** Whether a field's one that can be used: a fieldset around it can lock it. */
const usable = (field: HTMLElement) => !field.matches(":disabled");

test("someone else's analysis is read, and solved without keeping it; being added to it makes it theirs to edit", async () => {
    const team = await Team.create();
    const file = await tab(team);
    const maker = await team.member("Maker");
    const reader = await team.member("Helper");
    const made = await analysis(team, maker, `Shared ${team.folder}`, {
        part: { file: file.id, version: 1, path: file.path, configuration: "", body: 0 },
        material: { from: "library:al-6061-t6" },
        mesh: { size: "4", curvature: 0 },
        supports: [{ id: "s1", name: "Held", type: "fixed", faces: [{ face: 0, area: 1, at: [0, 0, 0] }] }],
        loads: [{ id: "l1", name: "Spin", type: "gravity", faces: [], magnitude: "5" }],
        cases: [{ id: "c1", name: "Proof", type: "static", loads: [{ load: "l1", factor: "1" }] }],
        sheets: [{ id: "h1", name: "Loads", cells: { A1: { text: "2 kN", name: "F_limit" } } }],
    });
    const app = renderApp(reader, `/yansys/analyses/${made.id}`);
    expect(await screen.findByText("View only")).toBeTruthy();
    expect(outline().queryByRole("button", { name: "Add a load" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(usable(screen.getByLabelText("The analysis's name"))).toBe(false);
    await userEvent.click(outline().getByRole("button", { name: /^Held/ }));
    expect(usable(details().getByLabelText("Type"))).toBe(false);
    await userEvent.click(outline().getByRole("button", { name: /^Loads/ }));
    fireEvent.keyDown(screen.getByRole("grid"), { key: "Delete" });
    expect(screen.getByRole("gridcell", { name: "A1" }).textContent).toBe("2 kN");

    await userEvent.click(outline().getByRole("button", { name: /^Proof/ }));
    expect(usable(details().getByLabelText("Spin scale factor"))).toBe(false);
    await waitFor(() => expect(usable(details().getByRole("button", { name: "Solve" }))).toBe(true), {
        timeout: 20_000,
    });
    await userEvent.click(details().getByRole("button", { name: "Solve" }));
    await waitFor(() => expect(details().getByRole("region", { name: "Results" })).toBeTruthy(), { timeout: 60_000 });
    const kept = await stored(team, made.id);
    expect([kept.version, kept.results]).toEqual([1, []]);
    app.unmount();

    const theirs = renderApp(maker, `/yansys/analyses/${made.id}`);
    await userEvent.click(await screen.findByRole("button", { name: "People" }));
    const option = await screen.findByRole("option", { name: "Helper" });
    fireEvent.change(screen.getByLabelText("Add someone"), { target: { value: (option as HTMLOptionElement).value } });
    expect(await screen.findByRole("button", { name: "Remove Helper" })).toBeTruthy();
    theirs.unmount();

    renderApp(reader, `/yansys/analyses/${made.id}`);
    await screen.findByLabelText("The analysis's name");
    fill("The analysis's name", `Ours ${team.folder}`);
    await waitFor(async () => expect((await stored(team, made.id)).name).toBe(`Ours ${team.folder}`));
    expect(screen.queryByText("View only")).toBeNull();
    // They can take themselves off it, and are back to reading it.
    await userEvent.click(screen.getByRole("button", { name: "People" }));
    expect(screen.queryByLabelText("Add someone")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Remove Helper" }));
    expect(await screen.findByText("View only")).toBeTruthy();
});

test("a part is held, loaded, and solved, and a requirement checked; a change makes the result old", async () => {
    const team = await Team.create();
    const file = await tab(team);
    const made = await analysis(team, team.chief, `Tab ${team.folder}`, {
        part: { file: file.id, version: 1, path: file.path, configuration: "", body: 0 },
        mesh: { size: "4", curvature: 0 },
        cases: [{ id: "c1", name: "Proof", type: "static", loads: [] }],
        sheets: [{ id: "h1", name: "Loads", cells: { A1: { text: "2 kN", name: "F_limit" } } }],
    });
    renderApp(team.chief, `/yansys/analyses/${made.id}`);
    await waitFor(() => expect(outline().getByRole("button", { name: /^Material/ })).toBeTruthy(), { timeout: 20_000 });

    await userEvent.click(outline().getByRole("button", { name: /^Material/ }));
    choose("Material", "library:al-6061-t6");
    await userEvent.click(outline().getByRole("button", { name: "Add a support" }));
    await waitFor(() => expect(details().getByLabelText("Add a face")).toBeTruthy(), { timeout: 30_000 });
    const flat = [...(details().getByLabelText("Add a face") as HTMLSelectElement).options].filter((one) =>
        one.text.includes("flat"),
    );
    choose("Add a face", flat[0]!.value);
    await userEvent.click(outline().getByRole("button", { name: "Add a load" }));
    choose("Add a face", flat[1]!.value);
    fill("X component", "=F_limit");
    expect(details().getByText("= 2,000 N")).toBeTruthy();

    await userEvent.click(outline().getByRole("button", { name: /^Proof/ }));
    const ticks = details().getAllByRole("checkbox");
    if (!(ticks[0] as HTMLInputElement).checked) await userEvent.click(ticks[0]!);
    fill("Force scale factor", "1.5");
    await waitFor(() =>
        expect((details().getByRole("button", { name: "Solve" }) as HTMLButtonElement).disabled).toBe(false),
    );
    await userEvent.click(details().getByRole("button", { name: "Solve" }));
    await waitFor(() => expect(details().getByRole("region", { name: "Results" })).toBeTruthy(), { timeout: 60_000 });
    // The support pushes back as hard as the load pushes: 1.5 x 2 kN.
    expect(details().getByText("Force reaction X").nextSibling?.textContent).toMatch(/^−3,000 N/);

    await userEvent.click(outline().getByRole("button", { name: "Add a requirement" }));
    fill("Requirement", "The tab shall not yield");
    choose("Load case", "c1");
    choose("Result", "yield_factor");
    fill("Limit", "0.001");
    await waitFor(() => expect(details().getByText("Met")).toBeTruthy());

    // It's all kept: the model, and what the load case came to.
    await waitFor(async () => {
        const kept = await stored(team, made.id);
        expect((kept.model as unknown as Model).requirements[0]?.limit).toBe("0.001");
        expect(kept.results[0]?.values.reaction_x).toBeCloseTo(-3000, 0);
    });

    // Twice the load: the result's of the old one, so it says so, and meets nothing.
    await userEvent.click(outline().getByRole("button", { name: /^Force/ }));
    fill("X component", "4 kN");
    await userEvent.click(outline().getByRole("button", { name: /^Proof/ }));
    expect(details().getByText(/The model has changed since this was solved/)).toBeTruthy();
    await userEvent.click(outline().getByRole("button", { name: /^REQ-1|^Requirement 1/ }));
    expect(details().getByText("Open")).toBeTruthy();
    // And undone, it's good again.
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await userEvent.click(outline().getByRole("button", { name: /^REQ-1|^Requirement 1/ }));
    expect(details().getByText("Met")).toBeTruthy();
}, 120_000);

test("half of a symmetric part is solved in place of it, and the view's cut open", async () => {
    const team = await Team.create();
    const file = await tab(team);
    const at = (face: number) => [{ face, area: 1, at: [0, 0, 0] as [number, number, number] }];
    const made = await analysis(team, team.chief, `Half ${team.folder}`, {
        part: { file: file.id, version: 1, path: file.path, configuration: "", body: 0 },
        material: { from: "library:al-6061-t6" },
        mesh: { size: "4", curvature: 0 },
        supports: [{ id: "s1", name: "Held", type: "fixed", faces: at(0) }],
        loads: [{ id: "l1", name: "Weight", type: "gravity", faces: [], magnitude: "5" }],
        cases: [
            { id: "c1", name: "Proof", type: "static", loads: [{ load: "l1", factor: "1" }] },
            { id: "c2", name: "Ring", type: "modal", loads: [] },
        ],
    });
    renderApp(team.chief, `/yansys/analyses/${made.id}`);
    await userEvent.click(await outlined(/^Geometry/));
    await waitFor(() => expect(details().getByLabelText("Solve")).toBeTruthy(), { timeout: 30_000 });
    choose("Solve", "half");
    choose("Plane normal", "x");
    expect(await details().findByText(/Solves half of the part, on the \+X side, by symmetry/)).toBeTruthy();
    fill("Position", "1000 mm");
    expect(await details().findByText(/The cut leaves nothing of the part/)).toBeTruthy();
    fill("Position", "");
    await waitFor(() => expect(details().queryByText(/The cut leaves nothing/)).toBeNull());

    await userEvent.click(outline().getByRole("button", { name: /^Ring/ }));
    expect(details().getByText(/A modal load case needs the whole part/)).toBeTruthy();
    await userEvent.click(outline().getByRole("button", { name: /^Proof/ }));
    expect(details().getByText(/force reactions are of that piece alone/)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Section" }));
    fireEvent.change(screen.getByLabelText("Section position"), { target: { value: "0.25" } });
    choose("Section normal", "2");
    expect(screen.getByRole("group", { name: "Section plane" }).textContent).toMatch(/mm/);
    await userEvent.click(screen.getByRole("button", { name: "Section" }));
    expect(screen.queryByLabelText("Section position")).toBeNull();

    await userEvent.click(outline().getByRole("button", { name: /^Geometry/ }));
    choose("Solve", "sector");
    fill("Number of sectors", "8");
    await waitFor(async () =>
        expect((await stored(team, made.id)).model.symmetry).toMatchObject({ type: "sector", axis: "x", count: 8 }),
    );
    choose("Solve", "none");
    await waitFor(async () => expect((await stored(team, made.id)).model.symmetry).toBeNull());
}, 120_000);

test("a mesh is controlled, made, and read: its quality, its nodes, and its elements, and a result's at them", async () => {
    const team = await Team.create();
    const file = await tab(team);
    const made = await analysis(team, team.chief, `Mesh ${team.folder}`, {
        part: { file: file.id, version: 1, path: file.path, configuration: "", body: 0 },
        material: { from: "library:al-6061-t6" },
        mesh: { size: "4", curvature: 0 },
        cases: [{ id: "c1", name: "Proof", type: "static", loads: [] }],
    });
    renderApp(team.chief, `/yansys/analyses/${made.id}`);
    await waitFor(() => expect(outline().getByRole("button", { name: "Mesh settings" })).toBeTruthy());
    await userEvent.click(outline().getByRole("button", { name: "Mesh settings" }));
    const generate = async () => {
        const button = await waitFor(() => {
            const found = details().getByRole("button", { name: "Generate mesh" }) as HTMLButtonElement;
            expect(found.disabled).toBe(false);
            return found;
        });
        await userEvent.click(button);
        await waitFor(() => expect(details().getByText("Nodes")).toBeTruthy(), { timeout: 30_000 });
        return Number(details().getByText("Elements", { selector: "dt" }).nextSibling!.textContent!.replace(",", ""));
    };
    choose("Method", "tetrahedra");
    const coarse = await generate();
    expect(details().getByText("Tet10").nextSibling?.textContent).toBe(coarse.toLocaleString("en-US"));

    // Its worst elements, picked out of the histogram.
    choose("Mesh metric", "skewness");
    const bars = details().getAllByRole("button", { name: /elements$/ });
    const counts = bars.map((bar) =>
        Number(/: ([\d,]+) elements/.exec(bar.getAttribute("aria-label")!)![1]!.replace(",", "")),
    );
    expect(counts.reduce((a, b) => a + b, 0)).toBe(coarse);
    const some = counts.findIndex((count) => count > 1);
    await userEvent.click(bars[some]!);
    const picked = () => within(screen.getByRole("region", { name: "Selection" }));
    expect(picked().getByText(`${counts[some]!.toLocaleString("en-US")} elements selected`)).toBeTruthy();

    // A refinement on a face makes more of them, and the mesh there was isn't the model's any more.
    await userEvent.click(outline().getByRole("button", { name: "Add a mesh control" }));
    choose("Type", "refinement");
    expect(outline().getByRole("button", { name: /^Refinement/ })).toBeTruthy(); // named for what it is
    const flat = [...(details().getByLabelText("Add a face") as HTMLSelectElement).options].filter((one) =>
        one.text.includes("flat"),
    );
    choose("Add a face", flat[0]!.value);
    await userEvent.click(outline().getByRole("button", { name: "Mesh settings" }));
    expect(await generate()).toBeGreaterThan(coarse);

    // One node, by its number: where it is, and once it's solved, what it does.
    await userEvent.click(outline().getByRole("button", { name: "Add a support" }));
    choose("Add a face", flat[0]!.value);
    await userEvent.click(outline().getByRole("button", { name: "Add a load" }));
    choose("Type", "pressure");
    choose("Add a face", flat[1]!.value);
    fill("Magnitude", "2");
    await userEvent.click(outline().getByRole("button", { name: /^Proof/ }));
    const tick = details().getByRole("checkbox", { name: "Pressure" }) as HTMLInputElement;
    if (!tick.checked) await userEvent.click(tick);
    await userEvent.click(details().getByRole("button", { name: "Solve" }));
    await waitFor(() => expect(details().getByRole("region", { name: "Results" })).toBeTruthy(), { timeout: 60_000 });
    expect((screen.getByLabelText("Show mesh") as HTMLInputElement).checked).toBe(true);
    choose("Selection filter", "node");
    fill("Node ID", "12");
    expect(picked().getByText("Node 12")).toBeTruthy();
    expect(picked().getByText("X coordinate").nextSibling?.textContent).toMatch(/mm$/);
    expect(picked().getByText("Equivalent (von Mises) stress").nextSibling?.textContent).toMatch(/Pa$/);
    choose("Selection filter", "element");
    fill("Element ID", "3");
    expect(picked().getByText("Type").nextSibling?.textContent).toBe("Tet10");
    expect(picked().getByText("Nodes").nextSibling?.textContent!.split(", ")).toHaveLength(10);
    await userEvent.click(picked().getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("region", { name: "Selection" })).toBeNull();
}, 120_000);

test("a change undone before it's saved leaves nothing to save", async () => {
    const team = await Team.create();
    const made = await analysis(team, team.chief, `Undone ${team.folder}`);
    renderApp(team.chief, `/yansys/analyses/${made.id}`);
    await waitFor(() => expect(outline().getByRole("button", { name: "Mesh settings" })).toBeTruthy());
    await userEvent.click(outline().getByRole("button", { name: "Mesh settings" }));
    fill("Element size", "3");
    expect(screen.getByText("Saving…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Saved", {}, { timeout: 5000 })).toBeTruthy();
});

test("a sheet's cells are typed, named, and worked out with their units", async () => {
    const team = await Team.create();
    const made = await analysis(team, team.chief, `Calcs ${team.folder}`, {
        sheets: [{ id: "h1", name: "Hand calcs", cells: {} }],
    });
    renderApp(team.chief, `/yansys/analyses/${made.id}`);
    await waitFor(() => expect(outline().getByRole("button", { name: "Hand calcs" })).toBeTruthy());
    await userEvent.click(outline().getByRole("button", { name: "Hand calcs" }));
    const type = (cell: string, text: string, name?: string) => {
        fireEvent.mouseDown(screen.getByRole("gridcell", { name: cell }));
        const box = screen.getByLabelText(`${cell}'s text`);
        fireEvent.change(box, { target: { value: text } });
        fireEvent.blur(box);
        if (name) {
            const named = screen.getAllByLabelText("Name").find((one) => one.getAttribute("placeholder") === cell)!;
            fireEvent.change(named, { target: { value: name } });
            fireEvent.blur(named);
        }
    };
    type("A1", "4 kN", "F");
    type("A2", "50 mm^2", "A_net");
    type("A3", "=F/A_net", "sigma");
    expect(screen.getByRole("gridcell", { name: "A3" }).textContent).toMatch(/80 MPa/);
    type("A4", "=F+A_net");
    expect(screen.getByRole("alert").textContent).toMatch(/^A4: /);
    await waitFor(async () => {
        const kept = (await stored(team, made.id)).model as unknown as Model;
        expect(kept.sheets[0]!.cells.A3).toEqual({ text: "=F/A_net", name: "sigma" });
    });
});

test("someone else's save isn't written over: it says so, and keeps what you did", async () => {
    const team = await Team.create();
    const ann = await team.admin("Ann");
    const made = await analysis(team, team.chief, `Shared ${team.folder}`);
    renderApp(team.chief, `/yansys/analyses/${made.id}`);
    await waitFor(() => expect(outline().getByRole("button", { name: /^Mesh/ })).toBeTruthy());
    await team.yansys(ann, "PUT", `/analyses/${made.id}/model`, {
        model: { ...made.model, note: "Ann's" },
        version: made.version,
    });
    await userEvent.click(outline().getByRole("button", { name: /^Mesh/ }));
    await act(async () => fill("Element size", "3"));
    expect(await screen.findByText(/Ann saved .* after you opened it/)).toBeTruthy();
    expect(((await stored(team, made.id)).model as unknown as Model).note).toBe("Ann's");
    expect((screen.getByLabelText("Element size") as HTMLInputElement).value).toBe("3");
});

test("materials' curves are drawn from their cards, together where they're ticked", async () => {
    const team = await Team.create();
    renderApp(team.chief, "/yansys/materials");
    await userEvent.click(await screen.findByLabelText("Graph Aluminum 7075-T6"));
    const drawn = () => screen.getByRole("img", { name: /yield/ }).getAttribute("aria-label");
    expect(drawn()).toContain("Aluminum 7075-T6: yield 461.9 MPa, ultimate 524 MPa");
    await userEvent.click(screen.getByLabelText("Graph Steel A36"));
    expect(drawn()).toMatch(/7075.*; Steel A36: yield 250 MPa/);
    expect(screen.getByText("Ramberg–Osgood approximation")).toBeTruthy(); // it isn't test data, and says so
});

test("a material's card is made from one Yansys comes with, changed, and used", async () => {
    const team = await Team.create();
    renderApp(team.chief, "/yansys/materials");
    const row = await rowOf("Aluminum 6061-T6");
    await userEvent.click(within(row).getByRole("button", { name: "Copy to a card" }));
    const dialog = within(await screen.findByRole("dialog"));
    const name = `Heat ${team.folder}`;
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: name } });
    fill("Tensile yield strength", "290", dialog);
    fill("Tensile ultimate strength", "317", dialog);
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const card = await rowOf(name);
    expect(card.textContent).toContain("290");
    const { cards } = await team.yansys<{ cards: { name: string; properties: MaterialProperties }[] }>(
        team.chief,
        "GET",
        "/materials",
    );
    const { yield_strength, sources } = cards.find((one) => one.name === name)!.properties;
    expect(yield_strength).toBeCloseTo(290e6, 0);
    expect(sources!.yield_strength).toMatch(/^Scaled to 290 MPa at 20 °C, and held .* MIL-HDBK-5G/);
});

test("a card's property is typed by temperature, graphed, and what a cold load case uses", async () => {
    const team = await Team.create();
    const app = renderApp(team.chief, "/yansys/materials");
    const row = await rowOf("Aluminum 6061-T6");
    await userEvent.click(within(row).getByRole("button", { name: "Copy to a card" }));
    const dialog = within(await screen.findByRole("dialog"));
    const name = `Cold ${team.folder}`;
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: name } });
    await userEvent.click(dialog.getByRole("button", { name: "Table of Tensile yield strength" }));
    const rows = "Temperature (°C), tensile yield strength (MPa)";
    fill(rows, "20\t280\ncold\t320", dialog);
    expect(dialog.getByText("Line 2: it takes a temperature and a value")).toBeTruthy();
    fill(rows, "20\t280\n-80\t300", dialog);
    fill("Tensile yield strength source", "Coupon test 12", dialog);
    // Its value at 20 °C is the table's, so the two can't disagree.
    expect((dialog.getByLabelText("Tensile yield strength") as HTMLInputElement).value).toBe("280");
    fireEvent.change(dialog.getByLabelText("Graph"), { target: { value: "yield_strength" } });
    expect(dialog.getByRole("img", { name: /300 MPa at −80 °C to 280 MPa at 20 °C/ })).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const card = await rowOf(name);
    expect(card.textContent).toContain("−269 °C to 526 °C"); // any of its tables': the conductivity's, here
    await userEvent.click(within(card).getByRole("button", { name: `View ${name}` }));
    expect(within(await screen.findByRole("dialog")).getByText("Coupon test 12")).toBeTruthy();
    app.unmount();

    const { cards } = await team.yansys<{ cards: { id: number; name: string }[] }>(team.chief, "GET", "/materials");
    const id = cards.find((one) => one.name === name)!.id;
    const made = await analysis(team, team.chief, "Cold", {
        material: { from: `card:${id}` },
        loads: [{ id: "t", name: "Chill", type: "temperature", faces: [], magnitude: "-150" }],
        cases: [{ id: "c", name: "Cold", type: "static", loads: [{ load: "t", factor: "1" }] }],
    } as unknown as Partial<Model>);
    renderApp(team.chief, `/yansys/analyses/${made.id}`);
    await userEvent.click(await screen.findByRole("button", { name: /^Cold/ }, { timeout: 20_000 }));
    expect(details().getByText("−150 °C")).toBeTruthy();
    expect(details().getByText(/tensile yield strength isn't known at −150 °C/)).toBeTruthy();
});

test("outline right-click menu copies, pastes, duplicates, suppresses, and deletes; view-only shows only Copy", async () => {
    window.localStorage.removeItem("yansys.copied");
    const team = await Team.create();
    const maker = await team.member("Maker");
    const viewer = await team.member("Viewer");
    const made = await analysis(team, maker, `Menu ${team.folder}`, {
        controls: [{ id: "m1", name: "Edge sizing", type: "edge", faces: [], size: "2" }],
        supports: [{ id: "s1", name: "Held", type: "fixed", faces: [{ face: 0, area: 1, at: [0, 0, 0] }] }],
        loads: [{ id: "l1", name: "Push", type: "force", faces: [{ face: 1, area: 1, at: [0, 0, 0] }], x: "10" }],
        cases: [{ id: "c1", name: "Proof", type: "static", loads: [{ load: "l1", factor: "1" }] }],
    });

    const app = renderApp(maker, `/yansys/analyses/${made.id}`);
    const loadRow = await outlined(/^Push/);

    // Right-click a load: Paste starts disabled, Delete is styled red, Suppress is present.
    fireEvent.contextMenu(loadRow, { clientX: 100, clientY: 120 });
    const menu = within(screen.getByRole("menu", { name: "Right-click menu: Push" }));
    expect(menu.getByRole("menuitem", { name: /^Copy/ })).toBeTruthy();
    expect((menu.getByRole("menuitem", { name: /^Paste/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(menu.getByRole("menuitem", { name: /^Duplicate/ })).toBeTruthy();
    expect(menu.getByRole("menuitem", { name: "Suppress" })).toBeTruthy();
    const deleteItem = menu.getByRole("menuitem", { name: /^Delete/ });
    expect(deleteItem.className).toContain("yy-menu-danger");

    // Copy then Paste creates Push 2 without auto-adding it to the existing load case.
    await userEvent.click(menu.getByRole("menuitem", { name: /^Copy/ }));
    fireEvent.contextMenu(outline().getByRole("button", { name: /^Push/ }), { clientX: 100, clientY: 120 });
    const menu2 = within(screen.getByRole("menu", { name: "Right-click menu: Push" }));
    expect((menu2.getByRole("menuitem", { name: /^Paste/ }) as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(menu2.getByRole("menuitem", { name: /^Paste/ }));
    await outlined(/^Push 2/);

    // Right-clicking a section heading offers Paste only for matching kinds.
    fireEvent.contextMenu(outline().getByText("Supports"), { clientX: 80, clientY: 80 });
    const supportSectionMenu = within(screen.getByRole("menu", { name: "Right-click menu: Supports" }));
    expect((supportSectionMenu.getByRole("menuitem", { name: /^Paste/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

    // Suppress via context menu dims the item and flips both menu and panel button to Unsuppress.
    fireEvent.contextMenu(outline().getByRole("button", { name: /^Push$/ }), { clientX: 100, clientY: 120 });
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Suppress" }));
    const suppressedRow = outline().getByRole("button", { name: /^Push\s*Suppressed$/ });
    expect(suppressedRow.className).toContain("yy-outline-suppressed");
    expect(details().getByRole("button", { name: "Unsuppress Push" })).toBeTruthy();

    // Report lists suppressed items clearly.
    await userEvent.click(outline().getByRole("button", { name: /^Report/ }));
    expect(screen.getByRole("heading", { name: "Suppressed" })).toBeTruthy();
    expect(screen.getAllByText(/Push/).length).toBeGreaterThan(0);

    // Toggle back to active via the details panel Suppress/Unsuppress button.
    await userEvent.click(outline().getByRole("button", { name: /^Push\s*Suppressed$/ }));
    await userEvent.click(details().getByRole("button", { name: "Unsuppress Push" }));
    expect(outline().getByRole("button", { name: /^Push$/ }).className).not.toContain("yy-outline-suppressed");

    // Load cases only have Copy, Paste, Duplicate, Delete (no Suppress).
    fireEvent.contextMenu(outline().getByRole("button", { name: /^Proof/ }), { clientX: 100, clientY: 120 });
    const caseMenu = within(screen.getByRole("menu", { name: "Right-click menu: Proof" }));
    expect(caseMenu.queryByRole("menuitem", { name: /suppress/i })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });

    // Duplicate & Delete via context menu, and verify Push 2 wasn't added to Proof.
    fireEvent.contextMenu(outline().getByRole("button", { name: /^Push 2$/ }), { clientX: 100, clientY: 120 });
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /^Duplicate/ }));
    await outlined(/^Push 3$/);
    fireEvent.contextMenu(outline().getByRole("button", { name: /^Push 3$/ }), { clientX: 100, clientY: 120 });
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /^Delete/ }));
    expect(outline().queryByRole("button", { name: /^Push 3$/ })).toBeNull();

    // Saved model has Push and Push 2, and Proof still only references l1.
    await waitFor(async () => {
        const saved = await stored(team, made.id);
        const m = modelFrom(saved.model);
        expect(m.loads.map((one) => one.name)).toEqual(["Push", "Push 2"]);
        expect(m.cases[0]!.loads).toEqual([{ load: "l1", factor: "1" }]);
    });

    // Keyboard Ctrl+D duplicates and Delete removes the duplicate.
    await userEvent.click(outline().getByRole("button", { name: /^Edge sizing/ }));
    fireEvent.keyDown(window, { key: "d", ctrlKey: true });
    await outlined(/^Edge sizing 2/);
    fireEvent.keyDown(window, { key: "Delete" });
    expect(outline().queryByRole("button", { name: /^Edge sizing 2/ })).toBeNull();
    app.unmount();

    // View-only user sees only Copy in the context menu, and no Suppress toggle in details.
    renderApp(viewer, `/yansys/analyses/${made.id}`);
    await outlined(/^Push$/);
    fireEvent.contextMenu(outline().getByRole("button", { name: /^Push$/ }), { clientX: 100, clientY: 120 });
    const viewerMenu = within(screen.getByRole("menu", { name: "Right-click menu: Push" }));
    expect(viewerMenu.getAllByRole("menuitem")).toHaveLength(1);
    expect(viewerMenu.getByRole("menuitem", { name: /^Copy/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(usable(details().getByRole("button", { name: "Suppress Push" }))).toBe(false);
});
