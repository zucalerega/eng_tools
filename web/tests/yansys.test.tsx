import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { wasmFrom } from "../src/vault/caliper/step";
import { kernelsFrom } from "../src/yansys/fea/kernels";
import { modelFrom, type Model } from "../src/yansys/model";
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
const outline = () => within(screen.getByRole("navigation", { name: "Outline" }));
const details = () => within(screen.getByRole("complementary", { name: "Details" }));

async function tab(team: Team) {
    const [file] = await team.checkin(team.chief, { "Tab.STEP": await readFile(here("fixtures/tab.step"), "utf8") });
    return file!;
}
async function analysis(team: Team, who: Member, name: string, model: Partial<Model> = {}): Promise<AnalysisDetail> {
    return team.yansys<AnalysisDetail>(who, "POST", "/analyses", { name, model: modelFrom({ ...model }) });
}
const stored = (team: Team, id: number) => team.yansys<AnalysisDetail>(team.chief, "GET", `/analyses/${id}`);

test("Yansys is for admins while it's built", async () => {
    const team = await Team.create();
    const app = renderApp(await team.member("Reader"), "/");
    const home = within(await screen.findByRole("main"));
    await home.findByRole("link", { name: /^Vault/ });
    expect(home.queryByRole("link", { name: /^Yansys/ })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Apps" }).textContent).not.toContain("Yansys");
    app.unmount();

    renderApp(team.chief, "/");
    await userEvent.click(await within(await screen.findByRole("main")).findByRole("link", { name: /^Yansys/ }));
    expect(await screen.findByRole("heading", { name: "Analyses" })).toBeTruthy();
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    await userEvent.click(nav.getByRole("link", { name: "Help" }));
    expect(await screen.findByRole("heading", { name: "What it can't tell you" })).toBeTruthy();
});

test("a part is held, loaded, and solved, and a requirement checked; a change makes the result old", async () => {
    const team = await Team.create();
    const file = await tab(team);
    const made = await analysis(team, team.chief, `Tab ${team.folder}`, {
        part: { file: file.id, version: 1, path: file.path, configuration: "", body: 0 },
        mesh: { size: "4", curvature: 0, faces: [] },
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
    fill("In x", "=F_limit");
    expect(details().getByText("= 2,000 N")).toBeTruthy();

    await userEvent.click(outline().getByRole("button", { name: /^Proof/ }));
    const ticks = details().getAllByRole("checkbox");
    if (!(ticks[0] as HTMLInputElement).checked) await userEvent.click(ticks[0]!);
    fill("Load 1's factor", "1.5");
    await waitFor(() =>
        expect((details().getByRole("button", { name: "Solve" }) as HTMLButtonElement).disabled).toBe(false),
    );
    await userEvent.click(details().getByRole("button", { name: "Solve" }));
    await waitFor(() => expect(details().getByRole("region", { name: "Results" })).toBeTruthy(), { timeout: 60_000 });
    // The support pushes back as hard as the load pushes: 1.5 x 2 kN.
    expect(details().getByText("Supports' force in x").nextSibling?.textContent).toMatch(/^−3,000 N/);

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
    await userEvent.click(outline().getByRole("button", { name: /^Load 1/ }));
    fill("In x", "4 kN");
    await userEvent.click(outline().getByRole("button", { name: /^Proof/ }));
    expect(details().getByText(/The model has changed since this was solved/)).toBeTruthy();
    await userEvent.click(outline().getByRole("button", { name: /^REQ-1|^Requirement 1/ }));
    expect(details().getByText("Open")).toBeTruthy();
    // And undone, it's good again.
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await userEvent.click(outline().getByRole("button", { name: /^REQ-1|^Requirement 1/ }));
    expect(details().getByText("Met")).toBeTruthy();
}, 120_000);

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

test("a material's card is made from one Yansys comes with, changed, and used", async () => {
    const team = await Team.create();
    renderApp(team.chief, "/yansys/materials");
    const row = (await screen.findByText(/6061-T6/)).closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "Copy to a card" }));
    const dialog = within(await screen.findByRole("dialog"));
    const name = `Heat ${team.folder}`;
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: name } });
    fill("Yield strength", "290", dialog);
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const card = (await screen.findByText(name)).closest("tr")!;
    expect(card.textContent).toContain("290");
    const { cards } = await team.yansys<{ cards: { name: string; properties: { yield_strength: number } }[] }>(
        team.chief,
        "GET",
        "/materials",
    );
    expect(cards.find((one) => one.name === name)!.properties.yield_strength).toBeCloseTo(290e6, 0);
});
