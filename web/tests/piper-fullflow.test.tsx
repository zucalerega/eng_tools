import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import type { DiagramDetail } from "../src/piper/api";
import { addPart, updatePart } from "../src/piper/edit";
import { emptyDrawing } from "../src/piper/drawing";
import { fieldsOf, presetOf } from "../src/piper/library/index";
import { coldFlow } from "../src/piper/sim/examples";
import { renderApp, Team, type Member } from "./team";

// FullFlow's button in Piper's bar, through the app: a new network for the diagram, or one there is, opened with the
// diagram beside it, where it's asked to be connected; and the networks connected already, to open.

beforeAll(async () => {
    await Promise.all([
        import("../src/piper/Diagrams"),
        import("../src/piper/Editor"),
        import("../src/fullflow/Editor"),
        import("../src/fullflow/PiperButton"),
    ]);
});

/** A diagram opened in Piper, and its FullFlow menu. */
async function openMenu(who: Member, diagram: DiagramDetail) {
    renderApp(who, `/piper/diagrams/${diagram.id}`);
    const bar = within(await screen.findByRole("toolbar", { name: "Tools" }));
    // Loading, a button of its own stands in for it.
    const button = () => bar.getByRole("button", { name: "FullFlow" }) as HTMLButtonElement;
    await waitFor(() => expect(button().disabled).toBe(false));
    await userEvent.click(button());
    return within(await screen.findByRole("menu", { name: "FullFlow" }));
}

interface Saved {
    nodes: { name: string }[];
    piper: { diagram: number }[];
}

test("a new network is made in a folder of FullFlow's, and opens beside the diagram, asking to connect it", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob"); // anyone's: running is what's analysts'
    const diagram = await team.diagram(bob, "Cold flow", coldFlow());
    const menu = await openMenu(bob, diagram);
    expect(menu.queryByRole("group", { name: "Connected networks" })).toBeNull();
    await userEvent.click(menu.getByRole("menuitem", { name: "New FullFlow network…" }));
    const dialog = within(screen.getByRole("dialog", { name: "New FullFlow network" }));
    expect((dialog.getByLabelText("Name") as HTMLInputElement).value).toBe(diagram.name);
    await waitFor(() =>
        expect((dialog.getByRole("button", { name: /^Folder/ }) as HTMLButtonElement).disabled).toBe(false),
    );
    await userEvent.click(dialog.getByRole("button", { name: /^Folder/ }));
    await userEvent.click(await screen.findByRole("button", { name: "New folder" }));
    const folder = team.named("Stand");
    await userEvent.type(screen.getByLabelText("The new folder's name"), `${folder}{Enter}`);
    await dialog.findByRole("button", { name: `Folder: ${folder}` });
    await userEvent.click(dialog.getByRole("button", { name: "Make it" }));

    // FullFlow, the diagram on its left, and the dialog Import has, the diagram in it not to be changed.
    const connect = within(await screen.findByRole("dialog", { name: "Connect Piper diagram" }, { timeout: 5000 }));
    expect(window.location.pathname).toMatch(/^\/fullflow\/networks\/\d+$/);
    const id = Number(window.location.pathname.split("/").at(-1));
    expect(screen.getByRole("region", { name: "Piper" })).toBeTruthy();
    const locked = connect.getByLabelText("Diagram") as HTMLInputElement;
    expect([locked.value, locked.disabled]).toEqual([diagram.name, true]);
    await userEvent.click(connect.getByRole("checkbox", { name: /^Add all parts now/ }));
    await userEvent.click(connect.getByRole("button", { name: "Connect" }));
    expect(await screen.findByRole("img", { name: "MOV-01, Valve" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Connect Piper diagram" })).toBeNull();
    expect(screen.getByRole("region", { name: "Piper" })).toBeTruthy();
    await waitFor(async () => {
        const made = await team.fullflowNetwork(bob, id);
        expect([made.name, made.folder]).toEqual([diagram.name, folder]);
        expect((made.network as unknown as Saved).piper.map((one) => one.diagram)).toEqual([diagram.id]);
    });
});

test("one there is is picked from FullFlow's folders; not connecting it leaves it open, and isn't asked again", async () => {
    const team = await Team.create();
    const diagram = await team.diagram(team.chief, "Cold flow", coldFlow());
    const network = await team.network(team.chief, "Feed system");
    const menu = await openMenu(team.chief, diagram);
    await userEvent.click(menu.getByRole("menuitem", { name: "Connect to existing network…" }));
    const picker = within(await screen.findByRole("dialog", { name: "FullFlow network" }));
    await userEvent.click(await picker.findByRole("button", { name: new RegExp(`^${network.name}`) }));
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const connect = within(await screen.findByRole("dialog", { name: "Connect Piper diagram" }, { timeout: 5000 }));
    expect(window.location.pathname).toBe(`/fullflow/networks/${network.id}`);
    await userEvent.click(connect.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Connect Piper diagram" })).toBeNull();
    expect(screen.getByRole("region", { name: "Piper" })).toBeTruthy();
    expect((await team.fullflowNetwork(team.chief, network.id)).piper).toBe(0);
});

test("connected networks are listed, with how many parts are outdated, and open with nothing asked", async () => {
    const team = await Team.create();
    const drawing = coldFlow();
    const diagram = await team.diagram(team.chief, "Cold flow", drawing);
    const injector = drawing.parts.find((part) => part.tag === "INJ")!;
    const taken = { name: "INJ", type: "orifice", settings: { cda: 1e-5 }, mix: null };
    const network = await team.network(team.chief, "Feed system", {
        format: 1,
        nodes: [],
        edges: [
            {
                id: "p1",
                domain: "fluid",
                role: "edge",
                type: "orifice",
                name: "INJ",
                x: 0,
                y: 0,
                rotation: 0,
                flip: false,
                settings: { cda: 1e-5 },
                source: null,
                target: null,
                piper: { diagram: diagram.id, id: injector.id, from: [injector.id], symbol: null, taken },
            },
        ],
        piper: [{ diagram: diagram.id, name: diagram.name, version: 1 }],
    });
    const bare = await team.network(team.chief, "Bare", {
        format: 1,
        nodes: [],
        edges: [],
        piper: [{ diagram: diagram.id, name: diagram.name, version: 1 }],
    });
    const menu = await openMenu(team.chief, diagram);
    const list = within(await menu.findByRole("group", { name: "Connected networks" }));
    expect(list.getByRole("menuitem", { name: bare.name })).toBeTruthy(); // no parts taken: listed all the same
    const row = await list.findByRole("menuitem", { name: new RegExp(`^${network.name}.*1 outdated$`) });
    await userEvent.click(row);
    expect(await screen.findByRole("application", { name: "Network" }, { timeout: 5000 })).toBeTruthy();
    expect(window.location.pathname).toBe(`/fullflow/networks/${network.id}`);
    expect(await screen.findByRole("region", { name: "Piper" })).toBeTruthy();
    expect(await screen.findByRole("img", { name: "INJ, Orifice" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
});

test("a network someone else is editing opens, and says it can't be connected until they're done", async () => {
    const team = await Team.create();
    const ada = await team.admin("Ada");
    const diagram = await team.diagram(team.chief, "Cold flow", coldFlow());
    const network = await team.network(team.chief, "Feed system");
    await team.editNetwork(ada, network.id);
    const menu = await openMenu(team.chief, diagram);
    await userEvent.click(menu.getByRole("menuitem", { name: "Connect to existing network…" }));
    const picker = within(await screen.findByRole("dialog", { name: "FullFlow network" }));
    await userEvent.click(await picker.findByRole("button", { name: new RegExp(`^${network.name}`) }));
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const said = await screen.findByText(/Ada is editing this network/, {}, { timeout: 5000 });
    expect(said.textContent).toContain(`connect ${diagram.name} to it`);
    expect(screen.queryByRole("dialog", { name: "Connect Piper diagram" })).toBeNull();
    // Taken over, it's yours: now it asks.
    await userEvent.click(screen.getByRole("button", { name: "Take over" }));
    expect(await screen.findByRole("dialog", { name: "Connect Piper diagram" })).toBeTruthy();
});

test("what's being changed in Piper is saved before FullFlow opens, and the diagram let go", async () => {
    const team = await Team.create();
    const diagram = await team.diagram(team.chief, "Cold flow", coldFlow());
    const network = await team.network(team.chief, "Feed system", {
        format: 1,
        nodes: [],
        edges: [],
        piper: [{ diagram: diagram.id, name: diagram.name, version: 1 }],
    });
    renderApp(team.chief, `/piper/diagrams/${diagram.id}`);
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("button", { name: "Done editing" });
    const drawing = screen.getByRole("application", { name: "Drawing" });
    const [x, y, width] = drawing.getAttribute("viewBox")!.split(" ").map(Number) as [number, number, number];
    const at = { clientX: (0 - x) / width, clientY: (60 - y) / width, pointerId: 1, button: 0 };
    fireEvent.pointerDown(within(drawing).getByRole("button", { name: "MOV-01" }), at);
    fireEvent.pointerUp(drawing, at);
    const tag = within(screen.getByRole("complementary", { name: "Inspector" })).getByLabelText("Tag");
    await userEvent.clear(tag);
    await userEvent.type(tag, "MOV-09{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "FullFlow" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: new RegExp(`^${network.name}`) }));
    await waitFor(() => expect(window.location.pathname).toBe(`/fullflow/networks/${network.id}`));
    const kept = await team.piperDiagram(team.chief, diagram.id);
    expect(kept.read.parts.some((part) => part.tag === "MOV-09")).toBe(true);
    expect(kept.editing).toBeNull();
});

test("there's no Simulation in Piper, and every field that documents a part is still in its inspector", async () => {
    const team = await Team.create();
    // One of each of the kinds that Simulation mode had settings for.
    const presets = [
        ...["tank", "bottle", "engine", "regulator", "relief-valve", "ball-valve", "orifice", "cavitating-venturi"],
        ...["flow-meter", "pump", "filter", "check-valve", "burst-disc", "pressure-transducer", "vent"],
    ];
    let drawing = emptyDrawing();
    presets.forEach((preset, index) => {
        const added = addPart(drawing, presetOf(preset)!, { x: index * 300, y: 0 });
        drawing = updatePart(added.drawing, added.id, (part) => ({ ...part, tag: `T-${index}` }));
    });
    const made = await team.diagram(team.chief, "All parts", drawing);
    // An old link, to Simulation mode, opens the diagram.
    renderApp(team.chief, `/piper/diagrams/${made.id}?sim=1`);
    const bar = within(await screen.findByRole("toolbar", { name: "Tools" }));
    expect(bar.queryByRole("button", { name: "Simulation" })).toBeNull();
    expect(bar.getByRole("button", { name: "Test data" })).toBeTruthy();
    const area = screen.getByRole("application", { name: "Drawing" });
    const inspector = within(screen.getByRole("complementary", { name: "Inspector" }));
    for (const part of drawing.parts) {
        const [x, y, width] = area.getAttribute("viewBox")!.split(" ").map(Number) as [number, number, number];
        const at = { clientX: (part.x - x) / width, clientY: (part.y - y) / width, pointerId: 1, button: 0 };
        fireEvent.pointerDown(within(area).getByRole("button", { name: part.tag }), at);
        fireEvent.pointerUp(area, at);
        expect((inspector.getByLabelText("Tag") as HTMLInputElement).value).toBe(part.tag);
        expect(inspector.queryByRole("region", { name: "Simulation settings" })).toBeNull();
        const text = screen.getByRole("complementary", { name: "Inspector" }).textContent!;
        const fields = fieldsOf(part);
        expect(fields.length, part.kind).toBeGreaterThan(0);
        for (const field of fields) {
            const label = field.group?.label ?? field.label; // a range's two ends are one row
            expect(text, `${part.kind}: ${label}`).toContain(label);
        }
    }
});

test("New diagram has the example P&IDs for anyone, opened as any diagram is", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    renderApp(bob, "/piper");
    await userEvent.click(await screen.findByRole("button", { name: "New diagram" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/^A pressurized flow/)).toBeTruthy();
    expect(dialog.getByText(/^Vespula's prop system/)).toBeTruthy();
    await userEvent.type(dialog.getByLabelText("Name"), team.named("Stand A"));
    await userEvent.click(dialog.getByText(/^A cold flow/));
    await userEvent.click(dialog.getByRole("button", { name: "Make it" }));
    expect(await screen.findByRole("button", { name: "Done editing" })).toBeTruthy(); // made just now: yours to edit
    expect(window.location.search).toBe("");
    const drawing = within(screen.getByRole("application", { name: "Drawing" }));
    expect(drawing.getByRole("button", { name: "MOV-01" })).toBeTruthy();
});
