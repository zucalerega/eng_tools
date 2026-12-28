import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { fullflow } from "../src/fullflow/api";
import { fluidsOf, materialsOf } from "../src/fullflow/fluids";
import { EXAMPLES_FOLDER, networkFrom } from "../src/fullflow/NewNetwork";
import { partById, problemsOf, readNetwork } from "../src/fullflow/network";
import { withSolids } from "../src/fullflow/solids";
import { renderApp, Team } from "./team";

// New network > Start with: a network made as one of the examples, whole, from the app. What the server hands out is
// tests/test_fullflow_examples.py's.

beforeAll(async () => {
    await import("../src/fullflow/Editor");
});

const cdaOf = async (team: Team, id: number) =>
    partById(readNetwork((await team.fullflowNetwork(team.chief, id)).network), "p3")!.settings.cda;
const idShown = () => Number(/\/networks\/(\d+)/.exec(window.location.pathname)![1]);

async function startWith(name: RegExp, called?: string) {
    await userEvent.click(await screen.findByRole("button", { name: "New network" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New network" }));
    await userEvent.click(await dialog.findByRole("radio", { name }));
    const field = dialog.getByRole<HTMLInputElement>("textbox", { name: "Name" });
    expect(field.value).toBe("Simple blowdown"); // the example's name, until it's given another
    if (called) {
        await userEvent.clear(field);
        await userEvent.type(field, called);
    }
    await userEvent.click(dialog.getByRole("button", { name: "Make it" }));
    await screen.findByRole("img", { name: /^Orifice, / }, { timeout: 15_000 });
    return idShown();
}

test("a new network starts as an example, with its run, its sweep, and a test that Fit to Data fits", async () => {
    const team = await Team.create();
    renderApp(team.chief, "/fullflow");
    const id = await startWith(/^Simple blowdown:/, "My bottle");
    const made = await team.fullflowNetwork(team.chief, id);
    expect(made.name).toBe("My bottle");
    expect(made.description).toContain("10 L nitrogen bottle");

    // Its run is in the history, and its results in Yorg.
    const [run] = await team.fullflowHistory(team.chief, id);
    const inYorg = async () =>
        (await team.datasets(team.chief)).filter((one) => /^Simple blowdown/.test(one.name) && !one.deleted_at);
    expect((await inYorg()).map((one) => one.name).sort()).toEqual([
        "Simple blowdown run 1",
        "Simple blowdown test (made up)",
    ]);
    expect((await inYorg()).map((one) => one.id)).toContain(run!.yorg_dataset_id);
    expect(await team.fullflowSweeps(team.chief, id)).toMatchObject([{ name: "Orifice CdA", state: "done" }]);

    // The run deleted from its history stays in Yorg, where it's every copy's.
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete run 1" }));
    const asked = within(await screen.findByRole("dialog", { name: "Delete run 1?" }));
    expect(asked.getByText(/stays: every network made from the example has it/)).toBeTruthy();
    await userEvent.click(asked.getByRole("button", { name: "Delete" }));
    await waitFor(async () => expect(await team.fullflowHistory(team.chief, id)).toEqual([]));
    expect(await inYorg()).toHaveLength(2);
    await userEvent.keyboard("{Escape}");

    // Its orifice is wrong, and the test says by how much: 2 mm², not 1.5.
    expect(await cdaOf(team, id)).toBeCloseTo(1.5e-6, 12);
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Fit to Data" }));
    let dialog = within(await screen.findByRole("dialog", { name: "Fit the network to the test" }));
    await userEvent.click(dialog.getByRole("checkbox", { name: /Orifice · CdA/ }));
    await userEvent.click(dialog.getByRole("button", { name: "Fit" }));
    dialog = within(await screen.findByRole("dialog", { name: "Fit done" }, { timeout: 90_000 }));
    await waitFor(() => expect(dialog.getByText(/kept as Run 1 · fit/)).toBeTruthy(), { timeout: 30_000 });
    const [fit] = await team.fullflowHistory(team.chief, id);
    expect(fit!.details.found![0]!.value! * 1e6).toBeCloseTo(2, 1);
}, 150_000);

test("every example is a network with nothing wrong in it, and copies share its tests in Yorg", async () => {
    const team = await Team.create();
    renderApp(await team.member("Reader"), "/fullflow"); // not an analyst: anyone can make one
    await screen.findByRole("button", { name: "New network" });
    const [catalog, examples] = await Promise.all([fullflow.catalog(), fullflow.examples()]);
    expect(examples).toHaveLength(6);
    const kinds = withSolids(catalog.parts);
    for (const example of examples) {
        const first = await networkFrom(example, example.name, null);
        const second = await networkFrom(example, example.name, null);
        const library = await fullflow.library();
        const network = readNetwork(first.network);
        expect([example.key, ...problemsOf(network, kinds, fluidsOf(library), materialsOf(library))]).toEqual([
            example.key,
        ]);
        const [one, other] = await Promise.all([fullflow.history(first.id), fullflow.history(second.id)]);
        expect(one).toHaveLength(1);
        expect(other[0]!.yorg_dataset_id).toBe(one[0]!.yorg_dataset_id);
    }
    const folders = (await team.yorgFolders(team.chief)).filter((one) => one.name === EXAMPLES_FOLDER);
    expect(folders).toHaveLength(1);
}, 60_000);
