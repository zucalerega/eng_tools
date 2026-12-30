import { createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, onTestFinished, test, vi } from "vitest";
import type { Diagram } from "../src/piper/api";
import { LIGHT } from "../src/piper/colors";
import { emptyDrawing, type Drawing } from "../src/piper/drawing";
import { addPart, connect, readClip } from "../src/piper/edit";
import { example } from "../src/piper/example";
import { snapPoint } from "../src/diagram/geometry";
import { boxOf, presetOf } from "../src/piper/library/index";
import { drag } from "./drag";
import { renderApp, Team } from "./team";
import { jpegHeader, rgbaPng } from "./pngs";
import { FEED, GLUE, vsdx } from "./visio";

// Piper, through the app: its diagrams, the editor (placing parts, drawing lines, a valve into a line, the inspector),
// saving and its conflicts, history, a test from Yorg on the drawing, deleting, importing Visio, and the PDF export.

// Piper's pages load when one's first opened (src/piper/index.tsx). Loaded here first, the editor's code is compiled
// before the tests, not while the first one to open it waits for it.
beforeAll(async () => {
    await Promise.all([import("../src/piper/Diagrams"), import("../src/piper/Editor"), import("../src/piper/Help")]);
});

const drawingArea = () => screen.getByRole("application", { name: "Drawing" });

/**
 * A point of the drawing, as the pointer's there. The canvas is a pixel wide in jsdom (it lays nothing out), so the
 * view's box is a pixel over its zoom wide: a point is where it is in that box.
 */
function at(x: number, y: number) {
    const [vx, vy, vw] = drawingArea().getAttribute("viewBox")!.split(" ").map(Number) as [number, number, number];
    const zoom = 1 / vw;
    return { clientX: (x - vx) * zoom, clientY: (y - vy) * zoom, pointerId: 1, button: 0 };
}

/** A part placed in a drawing made for a test: its id. */
function place(drawing: { value: Drawing }, preset: string, x: number, y: number): string {
    const added = addPart(drawing.value, presetOf(preset)!, { x, y });
    drawing.value = added.drawing;
    return added.id;
}

/** Edit, on a diagram opened to be looked at: it's yours to change, with the library to place parts from. */
async function startEditing() {
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("button", { name: "Done editing" });
}

/** What a test's badge beside a part says. */
const badge = (part: string) => drawingArea().querySelector(`[data-live="${part}"] text`)?.textContent ?? null;

/**
 * What `read` says the moment `shown` first finds something on the page: in the microtask after the change that showed
 * it, before anything the app put off until later has run. That's when Testing Library's waits see a change, and when a
 * test (or someone quick) can act on it, so what the page shows has to be true of the editor by then.
 */
function atFirstSight<T>(shown: () => unknown, read: () => T): Promise<T> {
    return new Promise((resolve) => {
        const observer = new MutationObserver(() => {
            if (shown()) {
                observer.disconnect();
                resolve(read());
            }
        });
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
        onTestFinished(() => observer.disconnect());
    });
}

const button = (name: string) => () =>
    Array.from(document.querySelectorAll("button")).find((found) => found.textContent?.trim() === name);

test("Piper is the site's third app: its diagrams, in their folders", async () => {
    const team = await Team.create();
    await team.diagram(team.chief, "Feed system", undefined, "Vespula/Prop");
    await team.diagram(team.chief, "Cold flow stand");
    renderApp(team.chief, "/piper");
    const apps = await screen.findByRole("navigation", { name: "Apps" });
    expect(within(apps).getByRole("link", { name: "Piper" }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByRole("heading", { name: "Diagrams" })).toBeTruthy();
    expect(document.title).toBe("Piper");
    // Found by a word of their names (and here, of this test's), in every folder: each says which it's in.
    await userEvent.type(await screen.findByRole("searchbox", { name: "Find diagrams" }), team.folder);
    const table = within(await screen.findByRole("table", { name: "Diagrams" }));
    const feed = (await table.findByRole("link", { name: team.named("Feed system") })).closest("tr")!;
    expect(within(feed).getByText("in Vespula/Prop")).toBeTruthy();
    const loose = table.getByRole("link", { name: team.named("Cold flow stand") }).closest("tr")!;
    expect(within(loose).getByText("in Diagrams")).toBeTruthy(); // the top
});

test("folders: made, moved into by choosing or dragging, opened, renamed, and kept while they hold something", async () => {
    const team = await Team.create();
    const loose = await team.diagram(team.chief, "Cold flow stand");
    const other = await team.diagram(team.chief, "Fill line");
    renderApp(team.chief, "/piper");
    const table = within(await screen.findByRole("table", { name: "Diagrams" }));
    const row = (diagram: Diagram) => table.getByRole("link", { name: diagram.name }).closest("tr")!;
    await table.findByRole("link", { name: loose.name });

    const folder = team.named("Prop");
    await userEvent.click(screen.getByRole("button", { name: "New folder" }));
    const made = within(await screen.findByRole("dialog", { name: "New folder" }));
    await userEvent.type(made.getByLabelText("Name"), folder);
    await userEvent.click(made.getByRole("button", { name: "Make it" }));
    const folderRow = async () => (await table.findByRole("link", { name: folder })).closest("tr")!;
    expect(within(await folderRow()).getByText("0 diagrams")).toBeTruthy();

    // One chosen and moved there; another dragged onto it.
    await userEvent.click(within(row(loose)).getByRole("checkbox", { name: `Choose ${loose.name}` }));
    expect(screen.getByText("1 diagram chosen")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Move to…" }));
    const move = within(await screen.findByRole("dialog", { name: "Move a diagram" }));
    await userEvent.click(move.getByRole("radio", { name: folder }));
    await userEvent.click(move.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(table.queryByRole("link", { name: loose.name })).toBeNull());
    drag(row(other), () => table.getByRole("link", { name: folder }).closest("tr")!);
    await waitFor(() => expect(table.queryByRole("link", { name: other.name })).toBeNull());
    expect(within(await folderRow()).getByText("2 diagrams")).toBeTruthy();
    expect((await team.piperDiagram(team.chief, other.id)).folder).toBe(folder);

    // A folder with diagrams in it isn't deleted: the server says why.
    await userEvent.click(within(await folderRow()).getByRole("button", { name: `Delete ${folder}` }));
    await userEvent.click(
        within(await screen.findByRole("dialog", { name: `Delete ${folder}?` })).getByRole("button", {
            name: "Delete",
        }),
    );
    expect(await screen.findByText(`${folder} isn't empty: move what's in it out first`)).toBeTruthy();

    // In it: its diagrams, the way back up, and a new diagram made there.
    await userEvent.click(within(await folderRow()).getByRole("link", { name: folder }));
    expect(await screen.findByRole("heading", { name: folder })).toBeTruthy();
    const inside = within(await screen.findByRole("table", { name: "Diagrams" }));
    expect(await inside.findByRole("link", { name: loose.name })).toBeTruthy();
    expect(inside.getByRole("link", { name: other.name })).toBeTruthy();
    const crumbs = within(screen.getByRole("navigation", { name: "Folders" }));
    expect(crumbs.getByRole("link", { name: "Diagrams" }).getAttribute("href")).toBe("/piper");
    await userEvent.click(screen.getByRole("button", { name: "New diagram" }));
    const dialog = within(await screen.findByRole("dialog", { name: `New diagram in ${folder}` }));
    await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), team.named("Oxidizer side"));
    await userEvent.click(dialog.getByRole("button", { name: "Make it" }));
    await screen.findByRole("application", { name: "Drawing" });
    const fresh = await team.piperDiagram(team.chief, Number(window.location.pathname.split("/").pop()));
    expect(fresh.folder).toBe(folder);
});

test("a folder renamed keeps its diagrams; an empty one is deleted", async () => {
    const team = await Team.create();
    const kept = await team.piperFolder(team.chief, "Stand");
    const empty = await team.piperFolder(team.chief, "Spare");
    const inside = await team.diagram(team.chief, "Hotfire", undefined, kept.path);
    renderApp(team.chief, "/piper");
    const table = within(await screen.findByRole("table", { name: "Diagrams" }));
    const rowOf = async (name: string) => (await table.findByRole("link", { name })).closest("tr")!;

    await userEvent.click(within(await rowOf(kept.name)).getByRole("button", { name: `Rename ${kept.name}` }));
    const rename = within(await screen.findByRole("dialog", { name: `Rename ${kept.name}` }));
    await userEvent.clear(rename.getByLabelText("Name"));
    await userEvent.type(rename.getByLabelText("Name"), team.named("Hotfire stand"));
    await userEvent.click(rename.getByRole("button", { name: "Rename" }));
    expect(within(await rowOf(team.named("Hotfire stand"))).getByText("1 diagram")).toBeTruthy();
    expect((await team.piperDiagram(team.chief, inside.id)).folder).toBe(team.named("Hotfire stand"));

    await userEvent.click(within(await rowOf(empty.name)).getByRole("button", { name: `Delete ${empty.name}` }));
    await userEvent.click(
        within(await screen.findByRole("dialog", { name: `Delete ${empty.name}?` })).getByRole("button", {
            name: "Delete",
        }),
    );
    await waitFor(() => expect(table.queryByRole("link", { name: empty.name })).toBeNull());
});

test("New diagram opens the editor: a part placed from the library is tagged, renamed, and saved", async () => {
    const team = await Team.create();
    renderApp(team.chief, "/piper");
    await userEvent.click(await screen.findByRole("button", { name: "New diagram" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New diagram" }));
    await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), team.named("Stand"));
    await userEvent.click(dialog.getByRole("button", { name: "Make it" }));
    const svg = await screen.findByRole("application", { name: "Drawing" });
    expect(await screen.findByRole("button", { name: "Done editing" })).toBeTruthy(); // made just now: to edit
    expect(screen.getByRole("heading", { name: "An empty diagram" })).toBeTruthy(); // what to do first

    await userEvent.click(screen.getByRole("button", { name: "Pressure transducer" }));
    fireEvent.pointerDown(svg, at(103, 48));
    fireEvent.pointerUp(svg, at(103, 48));
    expect(await within(svg).findByRole("button", { name: "PT-1" })).toBeTruthy();
    // It's selected: the inspector says what it is, and its tag's to type.
    expect(screen.getByRole("heading", { name: "Pressure transducer" })).toBeTruthy();
    const tag = screen.getByRole("textbox", { name: "Tag" });
    await userEvent.clear(tag);
    await userEvent.type(tag, "PT-OX-01");
    const id = Number(window.location.pathname.split("/").pop());
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, id)).read;
        expect(saved.parts.map((part) => [part.kind, part.tag, part.x, part.y])).toEqual([
            ["instrument", "PT-OX-01", 100, 50],
        ]);
    });
});

test("a part dragged from the library goes where it's let go, and the drag doesn't start placing", async () => {
    const team = await Team.create();
    const made = await team.diagram(team.chief, "Dragged onto");
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    // jsdom lays nothing out: the drawing's box is given as reaching right and down from where at() measures from, and
    // the library's left of it.
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1e6, 1e6));
    const item = screen.getByRole("button", { name: "Pressure transducer" });
    const pointer = { pointerId: 1, isPrimary: true, button: 0 };
    fireEvent.pointerDown(item, { ...pointer, clientX: -120, clientY: 300 });
    fireEvent.pointerMove(item, { ...pointer, clientX: -60, clientY: 200 }); // over the library still: no part yet
    expect(within(svg).queryByRole("button", { name: "PT-1" })).toBeNull();
    fireEvent.pointerMove(item, { ...pointer, ...at(203, 98) });
    expect(within(svg).getByRole("button", { name: "PT-1" })).toBeTruthy(); // shown where it would go
    fireEvent.pointerUp(item, { ...pointer, ...at(203, 98) });
    fireEvent.click(item); // the click a drag ends with
    expect(item.getAttribute("aria-pressed")).toBe("false");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.parts.map((part) => [part.tag, part.x, part.y])).toEqual([["PT-1", 200, 100]]);
    });
});

test("3/2 and 5/2 solenoid valves, a diffuser, and a manifold come from the library; a manifold's ports are chosen", async () => {
    const team = await Team.create();
    const made = await team.diagram(team.chief, "Pneumatics panel");
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    for (const [name, x] of [
        ["3/2 solenoid valve", 0],
        ["5/2 solenoid valve", 200],
        ["Diffuser", 400],
        ["Manifold", 600],
    ] as const) {
        await userEvent.click(screen.getByRole("button", { name }));
        fireEvent.pointerDown(svg, at(x, 0));
        fireEvent.pointerUp(svg, at(x, 0));
    }
    // The manifold, placed last, is selected: six ports on its top, two on its bottom, and three on its supply's end
    // for it, on the right, its bore drawn out to each.
    expect(screen.getByRole("heading", { name: "Manifold" })).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Top ports" }), "6");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Bottom ports" }), "2");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Left ports" }), "3");
    expect((screen.getByRole("combobox", { name: "Right ports" }) as HTMLSelectElement).selectedOptions[0]!.text).toBe(
        "1",
    );
    const bore = svg.querySelector('[data-kind="manifold"] path[stroke-dasharray]')!.getAttribute("d")!;
    expect(bore.match(/V-28/g)).toHaveLength(6);
    expect(bore.match(/V28/g)).toHaveLength(2);
    expect(bore).toContain("M-60 -20 V20");
    // A 3/2 is normally closed or open, never failing in place: its spring returns it.
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "SV-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    const states = within(await screen.findByRole("group", { name: "Normal state" }));
    expect(states.getAllByRole("button").map((button) => button.textContent)).toEqual(["NO", "NC", "—"]);
    expect(states.getByRole("button", { name: "NC" }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(
            saved.parts.map((part) => [part.kind, part.tag, part.props.normal ?? "", part.props.outlets ?? ""]),
        ).toEqual([
            ["valve32", "SV-1", "NC", ""], // normally closed, as a pilot valve usually is
            ["valve52", "SV-2", "", ""],
            ["diffuser", "DIFF-1", "", ""],
            ["manifold", "MAN-1", "", "6"],
        ]);
        expect(saved.parts[3]!.props).toMatchObject({ bottomPorts: "2", leftPorts: "3" });
    });
});

test("a tank's ports on its top and its bottom are chosen on the right, and a line drawn to one of them stays on it", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const tank = place(drawing, "tank", 0, 0); // TK-1
    const made = await team.diagram(team.chief, "Run tank", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "TK-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    expect(await screen.findByRole("heading", { name: "Tank" })).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Top ports" }), "4");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Bottom ports" }), "2");
    // Each port off its middle drawn as a nozzle out from its head.
    const drawn = [...svg.querySelectorAll('[data-kind="tank"] path')].map((path) => path.getAttribute("d") ?? "");
    expect(drawn.find((d) => d.includes("V-60"))!.match(/M/g)).toHaveLength(6);
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.parts[0]!.props).toMatchObject({ topPorts: "4", bottomPorts: "2" });
    });
    // The pointer on the tank shows its new ports, to drag a line from.
    fireEvent.pointerMove(within(svg).getByRole("button", { name: "TK-1" }), at(0, 0));
    const port = await waitFor(() => {
        const found = svg.querySelector(`[data-hit="port:${tank}:top-4"]`);
        expect(found).not.toBeNull();
        return found!;
    });
    fireEvent.pointerDown(port, at(20, -60));
    fireEvent.pointerMove(svg, at(20, -100));
    fireEvent.pointerUp(svg, at(20, -140));
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.lines.map((line) => line.from)).toEqual([{ part: tank, port: "top-4" }]);
    });
});

test("an engine's injector ports and its fields are set on the right, and a line drawn to a port stays on it", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const engine = place(drawing, "engine", 0, 0); // ENG-1
    const made = await team.diagram(team.chief, "Hotfire", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "ENG-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    expect(await screen.findByRole("heading", { name: "Engine" })).toBeTruthy();
    expect(svg.querySelector('[data-kind="engine"] rect[height="8"]')).toBeNull(); // its injector as an engine's always was
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Fuel manifold ports" }), "2");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Ox manifold ports" }), "1");
    await userEvent.type(screen.getByRole("textbox", { name: "Injector stiffness" }), "20");
    await userEvent.type(screen.getByRole("textbox", { name: "Element type" }), "Unlike doublet");
    // Its injector reaches out under its taps, past its chamber.
    expect(svg.querySelector('[data-kind="engine"] rect[height="8"]')!.getAttribute("width")).toBe("60");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.parts[0]!.props).toMatchObject({
            fuelTaps: "2",
            oxTaps: "1",
            stiffness: "20",
            injector: "Unlike doublet",
        });
    });
    // The pointer on the engine shows its new ports, to drag a line from.
    fireEvent.pointerMove(within(svg).getByRole("button", { name: "ENG-1" }), at(0, 0));
    const port = await waitFor(() => {
        const found = svg.querySelector(`[data-hit="port:${engine}:fuel-tap-2"]`);
        expect(found).not.toBeNull();
        return found!;
    });
    fireEvent.pointerDown(port, at(-30, -50));
    fireEvent.pointerMove(svg, at(-30, -90));
    fireEvent.pointerUp(svg, at(-30, -130));
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.lines.map((line) => line.from)).toEqual([{ part: engine, port: "fuel-tap-2" }]);
    });
});

test("a line drawn from a pneumatic valve's actuator is its air, a pneumatic signal", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const valve = place(drawing, "pneumatic-valve", 0, 0); // PV-1
    const made = await team.diagram(team.chief, "Main valve", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    // The pointer on the valve shows the port on top of its actuator's box, to drag a line from.
    fireEvent.pointerMove(within(svg).getByRole("button", { name: "PV-1" }), at(0, 0));
    const port = await waitFor(() => {
        const found = svg.querySelector(`[data-hit="port:${valve}:actuator"]`);
        expect(found).not.toBeNull();
        return found!;
    });
    fireEvent.pointerDown(port, at(0, -30));
    fireEvent.pointerMove(svg, at(0, -80));
    fireEvent.pointerUp(svg, at(0, -120));
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.lines.map((line) => [line.from, line.kind])).toEqual([
            [{ part: valve, port: "actuator" }, "pneumatic"],
        ]);
    });
});

test("a line drawn from one part's port to another's is routed, and carries the fluid it's drawn from", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const bottle = place(drawing, "bottle", 0, 0); // nitrogen; its neck's port up, at (0, -50)
    const valve = place(drawing, "ball-valve", 200, -120); // its first port at (180, -120)
    const made = await team.diagram(team.chief, "Pressurant", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    // The pointer on the bottle shows its ports, to drag a line from.
    fireEvent.pointerMove(within(svg).getByRole("button", { name: "B-1" }), at(0, 0));
    const port = await waitFor(() => {
        const found = svg.querySelector(`[data-hit="port:${bottle}:top"]`);
        expect(found).not.toBeNull();
        return found!;
    });
    fireEvent.pointerDown(port, at(0, -50));
    fireEvent.pointerMove(svg, at(100, -100));
    fireEvent.pointerMove(svg, at(181, -119)); // near the valve's port: the line goes to it
    fireEvent.pointerUp(svg, at(181, -119));
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.lines).toHaveLength(1);
        expect(saved.lines[0]).toMatchObject({
            from: { part: bottle, port: "top" },
            to: { part: valve, port: "a" },
            fluid: "gn2",
            auto: true,
        });
        expect(saved.lines[0]!.points.length).toBeGreaterThan(0); // up out of the bottle, then across
    });
    expect(screen.getByRole("heading", { name: "Tubing" })).toBeTruthy(); // the new line's selected, and tubing
});

test("a valve dropped on a line goes into it; deleting it joins the line up again", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const left = place(drawing, "ball-valve", 0, 0);
    const right = place(drawing, "ball-valve", 300, 0);
    drawing.value = connect(drawing.value, { part: left, port: "b" }, { part: right, port: "a" })!.drawing;
    const made = await team.diagram(team.chief, "Into a line", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    await userEvent.click(screen.getByRole("button", { name: "Check valve" }));
    fireEvent.pointerMove(svg, at(150, 3));
    fireEvent.pointerDown(svg, at(150, 3));
    fireEvent.pointerUp(svg, at(150, 3));
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        const check = saved.parts.find((part) => part.kind === "check")!;
        expect([check.x, check.y, check.rotation]).toEqual([150, 0, 0]);
        expect(saved.lines).toHaveLength(2);
    });
    await userEvent.keyboard("{Delete}");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.parts.map((part) => part.kind)).toEqual(["valve", "valve"]);
        expect(saved.lines).toHaveLength(1);
        expect(saved.lines[0]).toMatchObject({ from: { part: left, port: "b" }, to: { part: right, port: "a" } });
    });
});

test("the inspector says what a part is: its normal state, what it shows, and fields of the team's own", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const valve = place(drawing, "ball-valve", 0, 0);
    const made = await team.diagram(team.chief, "Inspector", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const part = within(svg).getByRole("button", { name: "BV-1" });
    fireEvent.pointerDown(part, at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    expect(inspector.getByRole("heading", { name: "Ball valve" })).toBeTruthy();
    await userEvent.click(
        within(inspector.getByRole("group", { name: "Normal state" })).getByRole("button", { name: /NC/ }),
    );
    await userEvent.type(inspector.getByRole("textbox", { name: "Size" }), "1/4 in");
    await userEvent.click(inspector.getByRole("button", { name: "Show Size on the drawing" }));
    await userEvent.click(inspector.getByRole("button", { name: "+ Add a field" }));
    await userEvent.type(inspector.getByRole("textbox", { name: "New field's name" }), "Part number");
    await userEvent.click(inspector.getByRole("button", { name: "Add" }));
    await userEvent.type(inspector.getByRole("textbox", { name: "Part number" }), "SS-45S8");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts.find((entry) => entry.id === valve)!;
        expect(saved.props).toMatchObject({ normal: "NC", size: "1/4 in", "Part number": "SS-45S8" });
        expect(saved.shown).toEqual(["size"]);
    });
    // Under its tag on the drawing: its size. Its state's in its color, not written beside it too, unless it's shown.
    expect(within(svg).getByText("1/4 in")).toBeTruthy();
    expect(within(svg).queryByText("NC")).toBeNull();
});

test("a shape from the library takes its fill, outline, and transparency from the inspector", async () => {
    const team = await Team.create();
    const made = await team.diagram(team.chief, "Shapes", emptyDrawing());
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    await userEvent.click(screen.getByRole("button", { name: "Ellipse" }));
    fireEvent.pointerMove(svg, at(100, 100));
    fireEvent.pointerDown(svg, at(100, 100));
    fireEvent.pointerUp(svg, at(100, 100));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    expect(inspector.getByRole("heading", { name: "Ellipse" })).toBeTruthy();
    // Nothing a part of the system has: no tag, nothing shown under one, no fields of the team's own.
    expect(inspector.queryByRole("textbox", { name: "Tag" })).toBeNull();
    expect(inspector.queryByRole("button", { name: /^Show / })).toBeNull();
    expect(inspector.queryByRole("button", { name: "+ Add a field" })).toBeNull();
    expect(inspector.getByText("No fill")).toBeTruthy();
    fireEvent.input(inspector.getByLabelText("Fill"), { target: { value: "#3366cc" } });
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Transparency" }), "50%");
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Outline style" }), "No outline");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts;
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({
            kind: "shape",
            x: 100,
            y: 100,
            w: 120,
            h: 80,
            props: { shape: "ellipse", fill: "#3366cc", transparency: "50", dash: "none" },
        });
    });
    const ellipse = svg.querySelector('g[data-kind="shape"] path')!;
    expect(ellipse.getAttribute("fill")).toBe("#3366cc");
    expect(ellipse.getAttribute("fill-opacity")).toBe("0.5");
    // Back to none: its button unsets it.
    await userEvent.click(inspector.getByRole("button", { name: "No fill" }));
    await waitFor(() => expect(svg.querySelector('g[data-kind="shape"] path')!.getAttribute("fill")).toBe("none"));
});

test("a part links to pages about it: added on the right, opened from it, only http, https, or mailto", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    place(drawing, "pneumatic-valve", 0, 0);
    const made = await team.diagram(team.chief, "Elytra", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const select = () => {
        fireEvent.pointerDown(within(svg).getByRole("button", { name: "PV-1" }), at(0, 0));
        fireEvent.pointerUp(svg, at(0, 0));
    };
    select();
    const links = within(await screen.findByRole("region", { name: "Links" }));
    await userEvent.click(links.getByRole("button", { name: "+ Add a link" }));
    await userEvent.type(links.getByRole("textbox", { name: "Link's name" }), "Notion");
    // Nothing that would run in the site when it's opened: only http, https, and mailto.
    const address = links.getByRole("textbox", { name: "Link's address" });
    await userEvent.type(address, "javascript:alert(1)");
    expect(links.getByRole("button", { name: "Add link" })).toHaveProperty("disabled", true);
    expect(links.getByText(/A link starts with https:\/\/, http:\/\/, or mailto:/)).toBeTruthy();
    await userEvent.clear(address);
    await userEvent.type(address, "https://www.notion.so/yjsp/FMV-1234");
    await userEvent.click(links.getByRole("button", { name: "Add link" }));
    // It opens in a tab of its own, and the part's marked as having links.
    const link = links.getByRole("link", { name: "Notion" });
    expect(link.getAttribute("href")).toBe("https://www.notion.so/yjsp/FMV-1234");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(svg.querySelector("[data-links]")).not.toBeNull();
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.parts[0]!.links).toEqual([{ label: "Notion", url: "https://www.notion.so/yjsp/FMV-1234" }]);
    });
    // Looked at, not edited: it's still there to open, and nothing changes it.
    await userEvent.click(screen.getByRole("button", { name: "Done editing" }));
    await screen.findByRole("button", { name: "Edit" });
    select();
    const looked = within(await screen.findByRole("region", { name: "Links" }));
    expect(looked.getByRole("link", { name: "Notion" }).getAttribute("href")).toBe(
        "https://www.notion.so/yjsp/FMV-1234",
    );
    expect(looked.queryByRole("button", { name: "+ Add a link" })).toBeNull();
    expect(looked.queryByRole("button", { name: /Remove the link/ })).toBeNull();
});

test("the diagram's labels: their size, and fluids and valve states written everywhere or nowhere at once", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const left = place(drawing, "solenoid-valve", 0, 0);
    const right = place(drawing, "ball-valve", 200, 0);
    const made = connect(drawing.value, { part: left, port: "b" }, { part: right, port: "a" })!;
    drawing.value = {
        ...made.drawing,
        lines: made.drawing.lines.map((line) => ({ ...line, fluid: "lox", shown: ["fluid"] })),
    };
    const diagram = await team.diagram(team.chief, "Labels", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${diagram.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    expect(inspector.getByText("Fluids written on lines: 1 of 1")).toBeTruthy();
    await userEvent.click(inspector.getByRole("button", { name: "Hide on every line" }));
    await userEvent.click(inspector.getByRole("button", { name: "Show on every valve" }));
    const labelSize = inspector.getByRole("spinbutton", { name: "Label size" });
    await userEvent.clear(labelSize);
    await userEvent.type(labelSize, "85"); // any size: 8 isn't one (it's under half), so it waits for the 5
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, diagram.id)).read;
        expect(saved.lines[0]!.shown).toEqual([]);
        expect(saved.parts.map((part) => part.shown.includes("normal"))).toEqual([true, true]);
        expect(saved.style.labels).toBe(0.85);
    });
    expect(within(svg).getByText("NC")).toBeTruthy(); // the solenoid valve's state, written beside it now
    // A double-acting valve fails in place: FIP, in a color of its own.
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "BV-1" }), at(200, 0));
    fireEvent.pointerUp(svg, at(200, 0));
    await userEvent.click(
        within(await screen.findByRole("group", { name: "Normal state" })).getByRole("button", { name: /FIP/ }),
    );
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, diagram.id)).read;
        expect(saved.parts.find((part) => part.id === right)!.props.normal).toBe("FIP");
    });
    expect(within(svg).getByText("FIP")).toBeTruthy();
});

test("a part's drawn bigger or smaller, its label too, and a text block's set in its font and weight", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const valve = place(drawing, "ball-valve", 0, 0);
    const note = place(drawing, "text", 0, 200);
    const made = await team.diagram(team.chief, "Sizes", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "BV-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    // Its handle drags it to any size, in steps of 5%: here under a third of its own, smaller than sizes once went.
    const handle = svg.querySelector(`[data-hit='scale:${valve}']`)!;
    const [hx, hy] = ["cx", "cy"].map((name) => Number(handle.getAttribute(name)));
    fireEvent.pointerDown(handle, at(hx!, hy!));
    fireEvent.pointerMove(svg, at(hx! * 0.3, hy! * 0.3));
    fireEvent.pointerUp(svg, at(hx! * 0.3, hy! * 0.3));
    const size = inspector.getByRole("spinbutton", { name: "Size" }) as HTMLInputElement;
    await waitFor(() => expect(size.value).toBe("30"));
    // Or typed: a size, and a label size of its own (left empty, it's the diagram's).
    await userEvent.clear(size);
    await userEvent.type(size, "35");
    const label = inspector.getByRole("spinbutton", { name: "Label size" }) as HTMLInputElement;
    expect(label.placeholder).toBe("100, the diagram's");
    await userEvent.type(label, "140");

    fireEvent.pointerDown(svg, at(400, 400)); // nothing: then the note
    fireEvent.pointerUp(svg, at(400, 400));
    fireEvent.pointerDown(svg.querySelector(`[data-hit='part:${note}']`)!, at(0, 200));
    fireEvent.pointerUp(svg, at(0, 200));
    const noteInspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    await userEvent.selectOptions(await noteInspector.findByRole("combobox", { name: "Font" }), "serif");
    await userEvent.selectOptions(noteInspector.getByRole("combobox", { name: "Weight" }), "bold");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        const [one, two] = [valve, note].map((id) => saved.parts.find((part) => part.id === id)!);
        expect([one!.scale, one!.labelSize]).toEqual([0.35, 1.4]);
        expect(two!.props).toMatchObject({ font: "serif", weight: "bold" });
    });
});

test("a part's sent to the back, under what overlaps it and the lines, or brought to the front, from the inspector or ] and [", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    place(drawing, "picture", 0, 0);
    place(drawing, "ball-valve", 0, 0); // over the picture
    const made = await team.diagram(team.chief, "Overlaid", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const order = async () =>
        (await team.piperDiagram(team.chief, made.id)).read.parts.map(
            (part) => `${part.kind}${part.back ? " (back)" : ""}`,
        );

    // The valve to the back, under the picture: from the inspector.
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "BV-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    await userEvent.click(inspector.getByRole("button", { name: "Send to back" }));
    await waitFor(async () => expect(await order()).toEqual(["valve (back)", "picture"]));
    // And to the front again, with ].
    fireEvent.keyDown(document, { key: "]", code: "BracketRight" });
    await waitFor(async () => expect(await order()).toEqual(["picture", "valve"]));
    fireEvent.keyDown(document, { key: "[", code: "BracketLeft" });
    await waitFor(async () => expect(await order()).toEqual(["valve (back)", "picture"]));
});

/** The drawing's right-click menu, open: its items by name, and whether each can be clicked. */
function rightClick(target: Element, x: number, y: number) {
    fireEvent.contextMenu(target, at(x, y));
    const menu = screen.getByRole("menu", { name: /^Right-click menu/ });
    const items = within(menu).getAllByRole("menuitem") as HTMLButtonElement[];
    const names = items.map((item) => item.querySelector("span")!.textContent);
    return {
        menu,
        names,
        enabled: items.filter((item) => !item.disabled).map((item) => item.querySelector("span")!.textContent),
        click: (name: string) => fireEvent.click(items[names.indexOf(name)]!),
    };
}

test("a right-click opens a menu for what's under it: copy, paste where it was clicked, zoom to, and delete", async () => {
    window.localStorage.removeItem("piper.copied");
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    place(drawing, "ball-valve", 0, 0);
    place(drawing, "ball-valve", 300, 0);
    const made = await team.diagram(team.chief, "Right-clicked", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const saved = async () => (await team.piperDiagram(team.chief, made.id)).read;

    // On nothing, with nothing copied: only what's for the whole drawing.
    let menu = rightClick(svg, 150, 200);
    expect(menu.names).toEqual([
        "Cut",
        "Copy",
        "Paste",
        "Duplicate",
        "Rotate",
        "Flip",
        "Bring to front",
        "Send to back",
        "Zoom to",
        "Fit all",
        "Select all",
        "Delete",
    ]);
    expect(menu.enabled).toEqual(["Fit all", "Select all"]);
    expect(within(menu.menu).getByText("Ctrl+C").tagName).toBe("KBD");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

    // On a valve: it's selected, and copied, and pasted where the next right-click was, on the grid.
    menu = rightClick(within(svg).getByRole("button", { name: "BV-1" }), 0, 0);
    expect(menu.menu.getAttribute("aria-label")).toBe("Right-click menu: 1 item");
    expect(menu.enabled).not.toContain("Paste");
    expect(menu.enabled).toContain("Copy");
    menu.click("Copy");
    expect(screen.queryByRole("menu")).toBeNull();
    menu = rightClick(svg, 103, 198);
    expect(menu.enabled).toEqual(["Paste", "Fit all", "Select all"]);
    menu.click("Paste");
    await waitFor(async () => expect((await saved()).parts).toHaveLength(3));
    const [first, , pasted] = (await saved()).parts;
    const valve = boxOf(first!, drawing.value);
    expect(pasted).toMatchObject({ tag: "BV-3" });
    // Its corner where it was clicked (100, 200), moved by what keeps it on the grid.
    expect({ x: pasted!.x - first!.x, y: pasted!.y - first!.y }).toEqual(
        snapPoint({ x: 100 - valve.x0, y: 200 - valve.y0 }),
    );

    // Zoom to puts what's selected in the middle of the view.
    menu = rightClick(within(svg).getByRole("button", { name: "BV-2" }), 300, 0);
    menu.click("Zoom to");
    const [vx, vy, vw, vh] = svg.getAttribute("viewBox")!.split(" ").map(Number) as [number, number, number, number];
    const second = boxOf((await saved()).parts[1]!, drawing.value);
    expect(vx + vw / 2).toBeCloseTo((second.x0 + second.x1) / 2);
    expect(vy + vh / 2).toBeCloseTo((second.y0 + second.y1) / 2);

    // A right-click on one of what's selected keeps them all; Delete, in red, deletes them.
    await userEvent.keyboard("{Control>}a{/Control}");
    menu = rightClick(within(svg).getByRole("button", { name: "BV-2" }), 300, 0);
    expect(menu.menu.getAttribute("aria-label")).toBe("Right-click menu: 3 items");
    expect(within(menu.menu).getByText("Delete").closest("button")!.className).toContain("piper-menu-danger");
    menu.click("Delete");
    await waitFor(async () => expect((await saved()).parts).toHaveLength(0));
});

test("on a diagram only looked at, the right-click menu only copies and zooms", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    place(drawing, "ball-valve", 0, 0);
    const made = await team.diagram(team.chief, "Looked at", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    const menu = rightClick(within(svg).getByRole("button", { name: "BV-1" }), 0, 0);
    expect(menu.names).toEqual(["Copy", "Zoom to", "Fit all", "Select all"]);
    expect(menu.enabled).toEqual(menu.names);
    menu.click("Copy");
    expect(readClip(window.localStorage.getItem("piper.copied") ?? "")?.parts.map((part) => part.tag)).toEqual([
        "BV-1",
    ]);
});

test("a save from another window is caught: Keep mine saves over it, and the other stays in the history", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    const drawing = { value: emptyDrawing() };
    place(drawing, "ball-valve", 0, 0);
    const made = await team.diagram(bob, "Shared", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const theirs = { value: drawing.value };
    place(theirs, "pressure-transducer", 100, 100);
    await team.saveDrawing(team.chief, made.id, theirs.value, made.version); // in another window

    await userEvent.click(screen.getByRole("button", { name: "Pressure gauge" }));
    fireEvent.pointerDown(svg, at(200, 0));
    fireEvent.pointerUp(svg, at(200, 0));
    expect(await screen.findByText(/You saved this diagram in another window at/)).toBeTruthy();
    expect(screen.getByText("Someone else saved it")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.parts.map((part) => part.kind).sort()).toEqual(["gauge", "valve"]);
    });
    const revisions = await team.revisions(team.chief, made.id);
    expect(revisions.map((revision) => [revision.number, revision.author?.name])).toEqual([
        [3, team.chief.user.name],
        [2, team.chief.user.name], // the other window's, kept
        [1, "Bob"],
    ]);
});

test("one person edits a diagram at a time: the others look, see what's saved, and edit once they're done", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    const drawing = { value: emptyDrawing() };
    place(drawing, "ball-valve", 0, 0);
    const made = await team.diagram(team.chief, "Taking turns", drawing.value);
    await team.editDiagram(bob, made.id);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });

    // Opened to look at: no library, nothing to undo, and the inspector only says what's there.
    expect(await screen.findByText("Bob is editing")).toBeTruthy();
    const editButton = screen.getByRole("button", { name: "Edit" }) as HTMLButtonElement;
    expect(editButton.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Pressure gauge" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "BV-1" }), at(0, 0));
    fireEvent.pointerMove(svg, at(100, 0)); // a drag moves the view, not the valve
    fireEvent.pointerUp(svg, at(100, 0));
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "BV-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0)); // a click selects it
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    expect(inspector.getByRole("textbox", { name: "Tag" }).matches(":disabled")).toBe(true);
    fireEvent.keyDown(document, { key: "Delete" });
    expect(within(svg).getByRole("button", { name: "BV-1" })).toBeTruthy();

    // What Bob saves shows as soon as the tab's come back to.
    const his = { value: drawing.value };
    place(his, "pressure-transducer", 100, 100);
    await team.saveDrawing(bob, made.id, his.value, made.version);
    fireEvent.focus(window);
    expect(await within(svg).findByRole("button", { name: "PT-1" })).toBeTruthy();

    // Once he's done, it's anyone's to edit: Edit makes it yours, and the list says so.
    await team.doneEditing(bob, made.id);
    fireEvent.focus(window);
    await waitFor(() => expect(editButton.disabled).toBe(false));
    await startEditing();
    expect(screen.getByRole("button", { name: "Pressure gauge" })).toBeTruthy();
    expect((await team.piperDiagram(bob, made.id)).editing?.by.name).toBe(team.chief.user.name);
    const refused = team.saveDrawing(bob, made.id, drawing.value, 2);
    await expect(refused).rejects.toThrow(`${team.chief.user.name} is editing`);

    // Done editing lets it go.
    await userEvent.click(screen.getByRole("button", { name: "Done editing" }));
    await screen.findByRole("button", { name: "Edit" });
    expect((await team.piperDiagram(bob, made.id)).editing).toBeNull();
});

test("an admin takes over editing from someone, once they've said they mean to", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    const made = await team.diagram(bob, "Taken over");
    await team.editDiagram(bob, made.id);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await userEvent.click(await screen.findByRole("button", { name: "Take over" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Take over editing" }));
    expect(dialog.getByText(/Bob is editing this diagram/)).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Take over" }));
    await screen.findByRole("button", { name: "Done editing" });
    expect((await team.piperDiagram(bob, made.id)).editing?.by.name).toBe(team.chief.user.name);
});

test("a change made after someone took over editing isn't saved over theirs: it's kept as a diagram of its own", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    const drawing = { value: emptyDrawing() };
    place(drawing, "ball-valve", 0, 0);
    const made = await team.diagram(bob, "Taken from", drawing.value);
    renderApp(bob, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull(); // nobody's editing it
    await startEditing();
    await team.editDiagram(team.chief, made.id, true); // an admin takes it over

    await userEvent.click(screen.getByRole("button", { name: "Pressure gauge" }));
    fireEvent.pointerDown(svg, at(200, 0));
    fireEvent.pointerUp(svg, at(200, 0));
    expect(await screen.findByText(new RegExp(`${team.chief.user.name} is editing this diagram now`))).toBeTruthy();
    expect(screen.getByText("Someone else is editing it")).toBeTruthy();
    expect(screen.getByText(`${team.chief.user.name} is editing`)).toBeTruthy(); // who, at the top too
    expect((await team.piperDiagram(bob, made.id)).read.parts.map((part) => part.kind)).toEqual(["valve"]);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeTruthy(); // only looked at here now

    await userEvent.click(screen.getByRole("button", { name: "Save mine as a new diagram" }));
    await screen.findByRole("button", { name: "Done editing" }); // the copy's his, to go on editing
    const copy = Number(window.location.pathname.split("/").pop());
    expect(copy).not.toBe(made.id);
    const kept = await team.piperDiagram(bob, copy);
    expect([kept.name, kept.read.parts.map((part) => part.kind).sort()]).toEqual([
        `${made.name} (my changes)`,
        ["gauge", "valve"],
    ]);
});

test("the moment it says it's being edited, the drawing takes changes", async () => {
    const team = await Team.create();
    const made = await team.diagram(team.chief, "At once");
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    const lookedAt = atFirstSight(button("Done editing"), () => drawingArea().classList.contains("piper-looked-at"));
    await startEditing();
    expect(await lookedAt).toBe(false); // never Done editing on a drawing that won't take a part, a line, or a picture
});

test("the moment its save is refused, it says who's editing it instead, at the top too", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    const made = await team.diagram(bob, "Refused at once");
    renderApp(bob, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    await team.editDiagram(team.chief, made.id, true); // an admin takes it over
    const named = atFirstSight(
        () => screen.queryByText("Someone else is editing it"),
        () => screen.queryByText(`${team.chief.user.name} is editing`) !== null,
    );
    await userEvent.click(screen.getByRole("button", { name: "Pressure gauge" }));
    fireEvent.pointerDown(svg, at(200, 0));
    fireEvent.pointerUp(svg, at(200, 0));
    expect(await named).toBe(true);
});

test("a diagram deleted while it's open says so, and restoring it saves the change it wouldn't take", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    place(drawing, "ball-valve", 0, 0);
    const made = await team.diagram(team.chief, "Deleted while open", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    await team.deleteDiagram(team.chief, made.id); // in another window

    await userEvent.click(screen.getByRole("button", { name: "Pressure gauge" }));
    fireEvent.pointerDown(svg, at(200, 0));
    fireEvent.pointerUp(svg, at(200, 0));
    expect(await screen.findByText("This diagram is deleted: it can be looked at, but not changed.")).toBeTruthy();
    expect(screen.getByText("Deleted: not saved")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Restore it" }));
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read;
        expect(saved.parts.map((part) => part.kind).sort()).toEqual(["gauge", "valve"]);
    });
    expect(await screen.findByText("Saved")).toBeTruthy();
});

test("a drawing the server won't take says why, and the change that fixes it is saved", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const valve = place(drawing, "ball-valve", 0, 0);
    const made = await team.diagram(team.chief, "Too big", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "BV-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    const size = inspector.getByRole("textbox", { name: "Size" });
    fireEvent.change(size, { target: { value: "x".repeat(3 << 20) } }); // over the 2 MB a drawing can be
    expect(await screen.findByText("Not saved: A drawing can be up to 2 MB")).toBeTruthy();

    fireEvent.change(size, { target: { value: "1/4 in" } });
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts.find((part) => part.id === valve)!;
        expect(saved.props).toMatchObject({ size: "1/4 in" });
    });
    expect(await screen.findByText("Saved")).toBeTruthy();
});

test("Find goes to a part by its tag and selects it; a search on the diagrams' list opens at what it found", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const regulator = place(drawing, "regulator", 0, 0);
    drawing.value = {
        ...drawing.value,
        parts: drawing.value.parts.map((part) =>
            part.id === regulator ? { ...part, tag: `PUREG${team.folder}` } : part,
        ),
    };
    place(drawing, "pressure-transducer", 400, 0);
    const made = await team.diagram(team.chief, "Found", drawing.value);
    const listed = renderApp(team.chief, "/piper");
    await userEvent.type(await screen.findByRole("searchbox", { name: "Find diagrams" }), `pureg${team.folder}`);
    const link = await screen.findByRole("link", { name: made.name });
    expect(link.getAttribute("href")).toBe(
        `/piper/diagrams/${made.id}?find=${encodeURIComponent(`pureg${team.folder}`)}`,
    );
    await userEvent.click(link);
    // Opened at it, selected: the inspector says what it is.
    expect(await screen.findByRole("heading", { name: "Pressure regulator" })).toBeTruthy();
    listed.unmount();

    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    const box = screen.getByRole("combobox", { name: "Find on the drawing" });
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(box);
    await userEvent.type(box, "pt");
    expect(within(screen.getByRole("listbox", { name: "Found on the drawing" })).getByText("PT-1")).toBeTruthy();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Pressure transducer" })).toBeTruthy();
});

test("a diagram's pages: added and renamed from their tabs, saved, and an off-page connector goes to another", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    place(drawing, "offpage", 0, 0);
    const made = await team.diagram(team.chief, "Pages", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const tabs = screen.getByRole("tablist", { name: "Pages" });
    expect(within(tabs).getByRole("tab", { name: "Page 1", selected: true })).toBeTruthy();

    // A page added is the one worked on; a valve placed on it is on it alone.
    await userEvent.click(within(tabs).getByRole("button", { name: "Add a page" }));
    expect(within(tabs).getByRole("tab", { name: "Page 2", selected: true })).toBeTruthy();
    expect(within(svg).queryByRole("button", { name: "Off-page connector" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Ball valve" }));
    fireEvent.pointerDown(svg, at(300, 0));
    fireEvent.pointerUp(svg, at(300, 0));
    expect(await within(svg).findByRole("button", { name: "BV-1" })).toBeTruthy();
    await userEvent.click(within(tabs).getByRole("button", { name: "Page 2's menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const rename = within(await screen.findByRole("dialog", { name: "Rename the page" }));
    await userEvent.clear(rename.getByRole("textbox", { name: "Name" }));
    await userEvent.type(rename.getByRole("textbox", { name: "Name" }), "Ground");
    await userEvent.click(rename.getByRole("button", { name: "Rename" }));
    expect(within(tabs).getByRole("tab", { name: "Ground", selected: true })).toBeTruthy();
    await waitFor(async () => {
        const saved = await team.piperDiagram(team.chief, made.id);
        expect(saved.document.pages.map((page) => [page.name, page.parts.map((part) => part.tag)])).toEqual([
            ["Page 1", [""]],
            ["Ground", ["BV-1"]],
        ]);
        expect(saved.pages).toBe(2);
    });

    // The connector on the first page goes to the valve on the other: its words say where, and Go goes there.
    await userEvent.click(within(tabs).getByRole("tab", { name: "Page 1" }));
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "Off-page connector" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "To page" }), "Ground");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Goes to" }).value).toBe("TO GROUND");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "At" }), "BV-1");
    await userEvent.click(screen.getByRole("button", { name: "Go to Ground" }));
    expect(within(tabs).getByRole("tab", { name: "Ground", selected: true })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Ball valve" })).toBeTruthy(); // it's selected
    // What it arrives at says where it comes from, to go back.
    await userEvent.click(screen.getByRole("button", { name: "TO GROUND, on Page 1" }));
    expect(within(tabs).getByRole("tab", { name: "Page 1", selected: true })).toBeTruthy();

    // Find looks through every page, and goes to the one what it found is on.
    await userEvent.click(within(tabs).getByRole("tab", { name: "Page 1" }));
    await userEvent.type(screen.getByRole("combobox", { name: "Find on the drawing" }), "bv-1");
    const found = within(screen.getByRole("listbox", { name: "Found on the drawing" }));
    expect(found.getByText(/on Ground/)).toBeTruthy();
    await userEvent.keyboard("{Enter}");
    expect(within(tabs).getByRole("tab", { name: "Ground", selected: true })).toBeTruthy();

    // A page deleted takes what's on it; undo brings it back, and its connector's link.
    await userEvent.click(within(tabs).getByRole("button", { name: "Ground's menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await userEvent.click(
        within(await screen.findByRole("dialog", { name: "Delete Ground?" })).getByRole("button", { name: "Delete" }),
    );
    expect(within(tabs).queryByRole("tab", { name: "Ground" })).toBeNull();
    await waitFor(async () => {
        const saved = await team.piperDiagram(team.chief, made.id);
        expect([saved.pages, saved.document.pages[0]!.parts[0]!.props.page]).toEqual([1, ""]);
    });
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(within(tabs).getByRole("tab", { name: "Ground", selected: true })).toBeTruthy();
    await waitFor(async () => {
        const { document: saved } = await team.piperDiagram(team.chief, made.id);
        expect(saved.pages[0]!.parts[0]!.props).toMatchObject({
            page: saved.pages[1]!.id,
            part: saved.pages[1]!.parts[0]!.id,
        });
    });
});

test("a picture dropped on the drawing is added there, in its shape; the inspector replaces it", async () => {
    const team = await Team.create();
    const made = await team.diagram(team.chief, "Pictures");
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 1, 1); // the drawing's a pixel wide in jsdom, as at() says

    // A file that isn't a picture says so, and isn't put on the drawing.
    // jsdom's drop is a plain event: where it's let go is put on it, as a browser's drag event has it.
    const drop = (file: File) => {
        const event = createEvent.drop(svg, { dataTransfer: { types: ["Files"], files: [file], dropEffect: "copy" } });
        const { clientX, clientY } = at(100, 50);
        Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY } });
        fireEvent(svg, event);
    };
    drop(new File(["just words"], "notes.txt", { type: "text/plain" }));
    expect(await screen.findByText(/notes\.txt isn't on the drawing: That isn't a PNG or a JPEG picture/)).toBeTruthy();

    const png = await rgbaPng([
        [
            [255, 0, 0, 255],
            [0, 0, 255, 128],
        ],
    ]);
    drop(new File([png], "injector.png", { type: "image/png" }));
    expect(await within(svg).findByRole("button", { name: "Picture" })).toBeTruthy();
    expect(await screen.findByText("2 × 1 pixels")).toBeTruthy(); // selected: the inspector says what it shows
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", png)), (byte) =>
        byte.toString(16).padStart(2, "0"),
    ).join("");
    await waitFor(async () => {
        const part = (await team.piperDiagram(team.chief, made.id)).read.parts[0]!;
        expect([part.kind, part.props.image, part.w, part.h, part.x, part.y]).toEqual([
            "picture",
            sha,
            40,
            20,
            100,
            50,
        ]);
    });

    // Replaced, it keeps its width and takes the new one's shape.
    await userEvent.upload(
        screen.getByLabelText("Picture to show"),
        new File([jpegHeader(400, 400)], "tca.jpg", { type: "image/jpeg" }),
    );
    expect(await screen.findByText("400 × 400 pixels")).toBeTruthy();
    await waitFor(async () => {
        const part = (await team.piperDiagram(team.chief, made.id)).read.parts[0]!;
        expect([part.w, part.h, part.props.imageWidth]).toEqual([40, 40, "400"]);
    });
});

test("Parts opens a page of every part: sorted by any column, narrowed to a kind or a fluid, and a tag opens the drawing at it", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const first = place(drawing, "ball-valve", 200, 0);
    place(drawing, "ball-valve", 400, 0);
    const tank = place(drawing, "tank", 0, 0);
    const sensor = place(drawing, "pressure-transducer", 200, 200);
    drawing.value = {
        ...drawing.value,
        parts: drawing.value.parts.map((part) =>
            part.id === first ? { ...part, props: { ...part.props, mawp: "3000 psi", model: "SS-45S8" } } : part,
        ),
    };
    const pipe = connect(drawing.value, { part: tank, port: "right-upper" }, { part: first, port: "a" })!;
    drawing.value = {
        ...pipe.drawing,
        lines: pipe.drawing.lines.map((line) => ({ ...line, fluid: "lox", tag: "L-1" })),
    };
    const made = await team.diagram(team.chief, "Listed", drawing.value);

    // From the drawing, in a tab of its own.
    const editor = renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const link = (await screen.findByRole("link", { name: "Parts" })) as HTMLAnchorElement;
    expect([link.getAttribute("href"), link.target]).toEqual([`/piper/diagrams/${made.id}/parts`, "_blank"]);
    editor.unmount();

    renderApp(team.chief, `/piper/diagrams/${made.id}/parts`);
    expect(await screen.findByRole("heading", { name: "Parts" })).toBeTruthy();
    const table = within(await screen.findByRole("table", { name: "Parts" }));
    const tags = () =>
        table
            .getAllByRole("row")
            .slice(1)
            .map((row) => within(row).getAllByRole("cell")[0]!.textContent);
    // Its parts, in the library's order (valves, tanks, instruments); not its line (L-1), which isn't a part.
    expect(tags()).toEqual(["BV-1", "BV-2", "TK-1", "PT-1"]);
    const heads = table.getAllByRole("columnheader").map((head) => head.textContent);
    expect(heads.slice(0, 3)).toEqual(["Tag", "What", "Fluid"]);
    expect(heads).toEqual(expect.arrayContaining(["MAWP", "Model"])); // what every part has, said or not
    expect(within(table.getAllByRole("row")[1]!).getByText("3000 psi")).toBeTruthy();
    expect(within(table.getAllByRole("row")[1]!).getByText("LOX")).toBeTruthy(); // the fluid on its line

    // Sorted by a column, then the other way.
    await userEvent.click(table.getByRole("button", { name: "Tag" }));
    expect(table.getByRole("columnheader", { name: "Tag" }).getAttribute("aria-sort")).toBe("ascending");
    await userEvent.click(table.getByRole("button", { name: "Tag" }));
    expect(tags()).toEqual(["TK-1", "PT-1", "BV-2", "BV-1"]);

    // Narrowed to valves, or to what's on LOX.
    const kinds = within(screen.getByRole("group", { name: "Show" }));
    await userEvent.click(kinds.getByRole("button", { name: /^Valves/ }));
    expect(tags()).toEqual(["BV-2", "BV-1"]);
    await userEvent.click(kinds.getByRole("button", { name: /^All/ }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Fluid" }), "lox");
    expect(tags().sort()).toEqual(["BV-1", "TK-1"]);
    expect(kinds.getByRole("button", { name: /^Instruments/ }).textContent).toBe("Instruments 0");

    // A tag opens the drawing at its part.
    const bv1 = table.getByRole("link", { name: "BV-1" });
    expect(bv1.getAttribute("href")).toBe(`/piper/diagrams/${made.id}?part=${first}`);
    await userEvent.click(bv1);
    expect(await screen.findByRole("heading", { name: "Ball valve" })).toBeTruthy(); // selected, in the inspector
    expect(sensor).toBeTruthy();
});

test("a part drawn again, on a combined schematic, is taken out of the parts list from the inspector", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    place(drawing, "ball-valve", 0, 0);
    const copy = place(drawing, "ball-valve", 200, 0);
    // The same valve drawn twice: warned of, until one's out of the list.
    drawing.value = {
        ...drawing.value,
        parts: drawing.value.parts.map((part) => (part.id === copy ? { ...part, tag: "BV-1" } : part)),
    };
    const made = await team.diagram(team.chief, "Combined", drawing.value);
    const editor = renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getAllByRole("button", { name: "BV-1" })[1]!, at(200, 0));
    fireEvent.pointerUp(svg, at(200, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    expect(inspector.getByText(/Another part is tagged BV-1 too\. If it's the same part drawn again/)).toBeTruthy();
    const listed = inspector.getByRole("checkbox", { name: "In the parts list" }) as HTMLInputElement;
    expect(listed.checked).toBe(true);
    await userEvent.click(listed);
    expect(listed.checked).toBe(false);
    expect(inspector.queryByText(/is tagged BV-1 too/)).toBeNull();
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts.find((part) => part.id === copy)!;
        expect(saved.unlisted).toBe(true);
    });
    editor.unmount();

    // The list has it once, and says one's left out.
    renderApp(team.chief, `/piper/diagrams/${made.id}/parts`);
    const table = within(await screen.findByRole("table", { name: "Parts" }));
    expect(table.getAllByRole("row").slice(1)).toHaveLength(1);
    expect(screen.getByText(/1 part is left out: a copy of one drawn on another page too/)).toBeTruthy();
});

test("a sensor's fields fit what it measures: a thermocouple's type and probe, and what it said before stays its own", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const sensor = place(drawing, "pressure-transducer", 0, 0);
    drawing.value = {
        ...drawing.value,
        parts: drawing.value.parts.map((part) =>
            part.id === sensor ? { ...part, props: { ...part.props, outputLow: "0.5", outputHigh: "4.5" } } : part,
        ),
    };
    const made = await team.diagram(team.chief, "Sensed", drawing.value);
    const editor = renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "PT-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    expect(inspector.getByRole("textbox", { name: "Model" }).getAttribute("placeholder")).toBe("Omega PX309-1KG5V");
    expect(inspector.getByRole("textbox", { name: "MAWP" })).toBeTruthy();
    expect(inspector.queryByRole("combobox", { name: "Thermocouple type" })).toBeNull();
    expect(inspector.getByRole("combobox", { name: "Sensors" })).toBeTruthy(); // how many on its tap, whatever they are
    // Its output: a signal, and its range in that signal's unit.
    expect((inspector.getByRole("combobox", { name: "Output signal" }) as HTMLSelectElement).value).toBe("");
    expect((inspector.getByRole("textbox", { name: "Output" }) as HTMLInputElement).value).toBe("0.5");
    expect((inspector.getByRole("textbox", { name: "Output max" }) as HTMLInputElement).value).toBe("4.5");

    // A thermocouple now: its own fields, and its output, which it said as a transducer, kept as its own.
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Measures" }), "temperature");
    expect(await inspector.findByRole("combobox", { name: "Thermocouple type" })).toBeTruthy();
    expect(inspector.getByRole("textbox", { name: "Probe" })).toBeTruthy();
    // Its range is two numbers in a row, with the unit after them: an example of the low end, in the diagram's units.
    expect(inspector.getByRole("textbox", { name: "Range" }).getAttribute("placeholder")).toBe("300");
    expect(inspector.getByRole("textbox", { name: "Range max" }).getAttribute("placeholder")).toBe("1300");
    expect((inspector.getByRole("textbox", { name: "Output" }) as HTMLInputElement).value).toBe("0.5–4.5 V");
    expect(inspector.getByRole("button", { name: "Remove Output" })).toBeTruthy();
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Thermocouple type" }), "K");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts.find((part) => part.id === sensor)!;
        expect(saved.props).toMatchObject({ type: "temperature", tc: "K", Output: "0.5–4.5 V" });
        expect(saved.props.outputHigh).toBeUndefined();
    });
    editor.unmount();

    // On the parts page, its type is a column of its own.
    renderApp(team.chief, `/piper/diagrams/${made.id}/parts`);
    const table = within(await screen.findByRole("table", { name: "Parts" }));
    expect(table.getByRole("columnheader", { name: "Thermocouple type" })).toBeTruthy();
    expect(table.getByText("Type K")).toBeTruthy();
    expect(table.getByText("Thermocouple")).toBeTruthy();
});

test("a value is typed as a number in the diagram's unit, and switching the unit setup converts it, here and on the parts page", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    place(drawing, "pressure-transducer", 0, 0);
    const made = await team.diagram(team.chief, "Unitful", drawing.value);
    const editor = renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "PT-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    await userEvent.type(inspector.getByRole("textbox", { name: "MAWP" }), "1000");
    // The unit is beside the box, and the value is kept in SI, whatever it's shown in.
    expect(inspector.getAllByText("psi", { selector: ".piper-unit" }).length).toBeGreaterThan(0);
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts[0]!;
        expect(Number(saved.props.mawp)).toBeCloseTo(6894757.29, 0);
    });
    await userEvent.click(screen.getByRole("button", { name: "Units (in, lbm, lbf, psi, K, V, mA)" }));
    // Each quantity has its own: pressure in MPa, the rest as they were.
    const menu = within(screen.getByRole("menu", { name: "Units" }));
    await userEvent.click(
        within(menu.getByRole("group", { name: "Pressure" })).getByRole("menuitemradio", { name: "MPa" }),
    );
    expect(screen.getByRole("button", { name: "Units (in, lbm, lbf, MPa, K, V, mA)" })).toBeTruthy();
    expect((inspector.getByRole("textbox", { name: "MAWP" }) as HTMLInputElement).value).toBe("6.89476");
    expect(inspector.getAllByText("MPa", { selector: ".piper-unit" }).length).toBeGreaterThan(0);
    editor.unmount();

    // On the parts page, the same choice (kept for the diagram by this browser) shows the value in it.
    renderApp(team.chief, `/piper/diagrams/${made.id}/parts`);
    const table = within(await screen.findByRole("table", { name: "Parts" }));
    expect(await table.findByText(/6\.89476 MPa/)).toBeTruthy();
});

test("a diagram takes a scheme's colors, and says when the scheme has changed since", async () => {
    const team = await Team.create();
    const blue = { id: "lox", name: "Liquid oxygen", label: "LOX", color: "#0000ff", gas: false };
    const scheme = await team.scheme(team.chief, "Stand", [blue]);
    const drawing = { value: emptyDrawing() };
    const valve = place(drawing, "ball-valve", 0, 0);
    const made = connect(drawing.value, { part: valve, port: "b" }, { x: 200, y: 0 })!;
    drawing.value = { ...made.drawing, lines: made.drawing.lines.map((line) => ({ ...line, fluid: "lox" })) };
    const diagram = await team.diagram(team.chief, "Schemed", drawing.value);
    const first = renderApp(team.chief, `/piper/diagrams/${diagram.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Colors from" }), String(scheme.id));
    const saved = async () => (await team.piperDiagram(team.chief, diagram.id)).read;
    await waitFor(async () => {
        const read = await saved();
        expect(read.style.scheme).toBe(String(scheme.id));
        expect(read.fluids.find((fluid) => fluid.id === "lox")?.color).toBe("#0000ff");
    });
    first.unmount();

    // The scheme changes: the diagram says so, and takes the new colors when asked.
    await team.changeScheme(team.chief, scheme.id, { fluids: [{ ...blue, color: "#00aaff" }] });
    renderApp(team.chief, `/piper/diagrams/${diagram.id}`);
    await startEditing();
    await userEvent.click(await screen.findByRole("button", { name: "Take its colors again" }));
    await waitFor(async () =>
        expect((await saved()).fluids.find((fluid) => fluid.id === "lox")?.color).toBe("#00aaff"),
    );
});

test("Schemes lists the team's color schemes; one's changed there, its fluids and states together", async () => {
    const team = await Team.create();
    const scheme = await team.scheme(team.chief, "Cold flow", [
        { id: "water", name: "Water", label: "H2O", color: "#22a6d6", gas: false },
    ]);
    renderApp(team.chief, "/piper/schemes");
    expect(await screen.findByRole("heading", { name: "Color schemes" })).toBeTruthy();
    const card = within(await screen.findByRole("article", { name: scheme.name }));
    await userEvent.click(card.getByRole("button", { name: "Edit" }));
    const form = within(await screen.findByRole("form", { name: `Editing ${scheme.name}` }));
    await userEvent.clear(form.getByRole("textbox", { name: "Water's label" }));
    await userEvent.type(form.getByRole("textbox", { name: "Water's label" }), "WATER");
    await userEvent.click(form.getByRole("checkbox", { name: "Gas" }));
    await userEvent.click(form.getByRole("button", { name: "+ Add a fluid" }));
    await userEvent.click(form.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
        const found = (await team.changeScheme(team.chief, scheme.id, {})).fluids;
        expect(found.map((fluid) => [fluid.label, fluid.gas])).toEqual([
            ["WATER", true],
            ["NEW", false],
        ]);
    });
});

test("on Schemes, only whoever made a scheme, or an admin, can change or delete it", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    const water = [{ id: "water", name: "Water", label: "H2O", color: "#22a6d6", gas: false }];
    const chiefs = await team.scheme(team.chief, "The chief's", water);
    const his = await team.scheme(bob, "Bob's", water);
    renderApp(bob, "/piper/schemes");
    const mine = within(await screen.findByRole("article", { name: his.name }));
    expect(mine.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(mine.getByRole("button", { name: "Delete…" })).toBeTruthy();
    const theirs = within(await screen.findByRole("article", { name: chiefs.name }));
    expect(theirs.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(theirs.queryByRole("button", { name: "Delete…" })).toBeNull();
});

test("History lists the revisions; looking at one shows it, and restoring it makes it the drawing again", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    const drawing = { value: emptyDrawing() };
    place(drawing, "tank", 0, 0);
    const made = await team.diagram(team.chief, "Tanks", drawing.value);
    const later = { value: drawing.value };
    place(later, "tank", 200, 0);
    await team.saveDrawing(bob, made.id, later.value, made.version);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    const history = within(await screen.findByRole("complementary", { name: "History" }));
    const first = (await history.findByText("Revision 1")).closest("li")!;
    expect(history.getByText("Revision 2").closest("li")!.textContent).toContain("Latest");
    await userEvent.click(within(first).getByRole("button", { name: "Look" }));
    const still = await screen.findByRole("img", { name: "Drawing" }); // a revision's only looked at
    expect(within(still).queryAllByRole("button", { hidden: true })).toHaveLength(0);
    expect(screen.getByText(/^Revision 1, by/)).toBeTruthy();
    await userEvent.click(within(first).getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("Revision 1 is the drawing again, as revision 3.")).toBeTruthy();
    const saved = await team.piperDiagram(team.chief, made.id);
    expect(saved.read.parts).toHaveLength(1);
    expect((await team.revisions(team.chief, made.id))[0]).toMatchObject({ number: 3, restored_from: 1 });
});

test("a revision's released once its approvers approve it: Rev A, kept as it is", async () => {
    const team = await Team.create();
    const approver = await team.member(`Approver${team.folder.slice(5)}`);
    const made = await team.diagram(team.chief, "Released");
    const asChief = renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    const history = within(await screen.findByRole("complementary", { name: "History" }));
    await userEvent.click(await history.findByRole("button", { name: "Release…" }));
    const form = within(history.getByRole("form", { name: "Release revision 1" }));
    await userEvent.type(form.getByRole("textbox", { name: "What it's for" }), "For HF-3");
    expect((form.getByRole("button", { name: "Ask for approval" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(await form.findByRole("checkbox", { name: approver.user.name }));
    await userEvent.click(form.getByRole("button", { name: "Ask for approval" }));
    const waiting = within(await history.findByRole("region", { name: "Release waiting for approval" }));
    expect(waiting.getByText("For HF-3")).toBeTruthy();
    expect(waiting.getByRole("button", { name: "Withdraw" })).toBeTruthy();
    expect(waiting.queryByRole("button", { name: "Approve" })).toBeNull(); // not the chief's to approve
    expect(history.queryByRole("button", { name: "Release…" })).toBeNull(); // one waits at a time
    expect(history.getByText("Waiting for approval")).toBeTruthy();
    asChief.unmount();

    renderApp(approver, `/piper/diagrams/${made.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    const theirs = within(await screen.findByRole("complementary", { name: "History" }));
    await userEvent.click(await theirs.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Rev A, released")).toBeTruthy(); // beside the diagram's name
    const past = within(await theirs.findByRole("region", { name: "Releases" }));
    expect(past.getByText(new RegExp(`revision 1, approved by ${approver.user.name}`))).toBeTruthy();
    expect(theirs.queryByRole("button", { name: "Name" })).toBeNull(); // released: kept as it is, its name too
    expect((await team.revisions(team.chief, made.id))[0]).toMatchObject({ number: 1, released: "A" });
});

test("a test from Yorg on the drawing: each instrument's value and each valve's state at the time on its timeline", async () => {
    const team = await Team.create();
    const csv = [
        "Time (s),PT-1 (psi),SV-1",
        ...Array.from({ length: 11 }, (_, i) =>
            [i / 10, (300 + i * 10).toFixed(1), i < 5 ? "CLOSED" : "OPEN"].join(","),
        ),
    ].join("\n");
    const data = await team.data(team.chief, "Cold flow", csv);
    const drawing = { value: emptyDrawing() };
    const sensor = place(drawing, "pressure-transducer", 0, 0);
    const valve = place(drawing, "solenoid-valve", 100, 0);
    place(drawing, "pressure-transducer", 0, 100); // PT-2: the test has no channel for it
    const made = await team.diagram(team.chief, "Cold flow", drawing.value);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    onTestFinished(() => open.mockRestore());
    renderApp(team.chief, `/piper/diagrams/${made.id}?test=${data.id}&t=0.3`);
    const panel = within(await screen.findByRole("region", { name: "Test data" }));
    // Each channel comes as it's fetched, so the valve's may come after the sensor's.
    await waitFor(() => expect(badge(sensor)).toBe("330.0 psi"));
    await waitFor(() => expect(badge(valve)).toBe("CLOSED"));
    expect(panel.getByText(/has no channel for PT-2/)).toBeTruthy();
    // Each on a leader to its part, in its color: a valve's, its state's.
    const leader = (part: string) => drawingArea().querySelector(`[data-leader="${part}"]`);
    expect([leader(sensor), leader(valve)].every(Boolean)).toBe(true);
    expect(leader(valve)!.getAttribute("stroke")).toBe(LIGHT.nc);
    expect(await panel.findByRole("button", { name: `Test: ${data.name}` })).toBeTruthy();

    fireEvent.change(panel.getByRole("slider", { name: "Time" }), { target: { value: "0.8" } });
    await waitFor(() => expect(badge(valve)).toBe("OPEN"));
    expect(badge(sensor)).toBe("380.0 psi");
    await userEvent.click(panel.getByRole("button", { name: "Plot in Yorg" }));
    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(String(open.mock.calls[0]![0])).toMatch(new RegExp(`^/yorg/datasets/${data.id}\\?plots=`));
});

test("a diagram opens again to the test it was read against, at its time, until Test data is closed", async () => {
    const team = await Team.create();
    const csv = [
        "Time (s),PT-1 (psi)",
        ...Array.from({ length: 11 }, (_, i) => [i / 10, (300 + i * 10).toFixed(1)].join(",")),
    ].join("\n");
    const data = await team.data(team.chief, "Kept between openings", csv);
    const drawing = { value: emptyDrawing() };
    const sensor = place(drawing, "pressure-transducer", 0, 0);
    const made = await team.diagram(team.chief, "Kept between openings", drawing.value);
    const first = renderApp(team.chief, `/piper/diagrams/${made.id}?test=${data.id}&t=0.3`);
    await waitFor(() => expect(badge(sensor)).toBe("330.0 psi"));
    first.unmount();

    // Opened again with nothing in its address, as from the diagrams' list: the same test, at the same time.
    const again = renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await waitFor(() => expect(badge(sensor)).toBe("330.0 psi"));
    expect(new URLSearchParams(window.location.search).get("test")).toBe(String(data.id));

    // Closing Test data unlinks it: the next time, it opens without a test.
    await userEvent.click(await screen.findByRole("button", { name: "Close test data" }));
    again.unmount();
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    expect(screen.queryByRole("region", { name: "Test data" })).toBeNull();
    expect(new URLSearchParams(window.location.search).has("test")).toBe(false);
});

test("a part's test channel is picked from the test's channels, in a list that narrows to what's typed", async () => {
    const team = await Team.create();
    const csv = ["Time (s),PT-1 (psi),PT-OX-INJ (psi),TC-1 (K)", "0,300,250,80", "0.1,310,260,81"].join("\n");
    const data = await team.data(team.chief, "Channels to pick", csv);
    const drawing = { value: emptyDrawing() };
    place(drawing, "pressure-transducer", 0, 0);
    const made = await team.diagram(team.chief, "Channels to pick", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}?test=${data.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "PT-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    const box = await inspector.findByRole("combobox", { name: "Test channel" }); // a list once the test's here
    const names = () =>
        within(screen.getByRole("listbox", { name: "The test's channels" }))
            .getAllByRole("option")
            .map((option) => option.firstChild?.textContent);

    await userEvent.click(box);
    expect(names()).toEqual(["PT-1", "PT-OX-INJ", "TC-1"]); // all of them, each with its unit beside it
    await userEvent.type(box, "ox");
    expect(names()).toEqual(["PT-OX-INJ"]);
    await userEvent.click(screen.getByRole("option", { name: /PT-OX-INJ/ }));
    expect(box).toHaveProperty("value", "PT-OX-INJ");
    expect(screen.queryByRole("listbox")).toBeNull();

    // Or with the keyboard: the first that matches, with Enter.
    await userEvent.clear(box);
    await userEvent.type(box, "tc{Enter}");
    expect(box).toHaveProperty("value", "TC-1");
    await waitFor(async () =>
        expect((await team.piperDiagram(team.chief, made.id)).read.parts[0]?.props.channel).toBe("TC-1"),
    );
});

test("a duplicated transducer shows both its channels' values", async () => {
    const team = await Team.create();
    const csv = ["Time (s),PT-7A (psi),PT-7B (psi)", "0,100.0,101.5", "1,200.0,201.5"].join("\n");
    const data = await team.data(team.chief, "Redundant", csv);
    const drawing = { value: emptyDrawing() };
    const sensor = place(drawing, "pressure-transducer-2", 0, 0);
    drawing.value = {
        ...drawing.value,
        parts: drawing.value.parts.map((part) => (part.id === sensor ? { ...part, tag: "PT-7" } : part)),
    };
    const made = await team.diagram(team.chief, "Redundant", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}?test=${data.id}&t=0.5`);
    await waitFor(() => expect(badge(sensor)).toBe("100.0 psi / 101.5 psi"));
});

test("chosen diagrams are deleted together by whoever made them, and restored together", async () => {
    const team = await Team.create();
    const bob = await team.member("Bob");
    const first = await team.diagram(team.chief, "Old stand");
    const second = await team.diagram(team.chief, "Old panel");
    const asBob = renderApp(bob, "/piper");
    await userEvent.type(await screen.findByRole("searchbox", { name: "Find diagrams" }), team.folder);
    let table = within(await screen.findByRole("table", { name: "Diagrams" }));
    await table.findByRole("link", { name: first.name });
    // Bob can choose them, to move, but not delete them: they're the chief's.
    await userEvent.click(table.getByRole("checkbox", { name: "Choose every diagram here" }));
    expect(screen.getByText("2 diagrams chosen")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Delete…" }).disabled).toBe(true);
    asBob.unmount();

    renderApp(team.chief, "/piper");
    await userEvent.type(await screen.findByRole("searchbox", { name: "Find diagrams" }), team.folder);
    table = within(await screen.findByRole("table", { name: "Diagrams" }));
    await table.findByRole("link", { name: first.name });
    await userEvent.click(table.getByRole("checkbox", { name: "Choose every diagram here" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Delete 2 diagrams?" }));
    const listed = within(dialog.getByRole("list", { name: "Diagrams to delete" }));
    expect(listed.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
        expect.arrayContaining([first.name, second.name]),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: first.name })).toBeNull());
    expect(screen.queryByText(/diagrams? chosen/)).toBeNull();

    await userEvent.click(screen.getByRole("link", { name: "Deleted diagrams" }));
    expect(await screen.findByRole("heading", { name: "Deleted diagrams" })).toBeTruthy();
    const deleted = within(await screen.findByRole("table", { name: "Deleted diagrams" }));
    await userEvent.click(within((await deleted.findByText(first.name)).closest("tr")!).getByRole("checkbox"));
    await userEvent.click(within(deleted.getByText(second.name).closest("tr")!).getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.queryByText(first.name)).toBeNull());
    expect(screen.queryByText(second.name)).toBeNull();
    expect((await team.piperDiagram(team.chief, first.id)).deleted_at).toBeNull();
});

test("Import Visio makes a diagram of a drawing, in the folder it's imported in, and says what became of its shapes", async () => {
    const team = await Team.create();
    const place = await team.piperFolder(team.chief, "Imported");
    renderApp(team.chief, `/piper/folders/${place.id}`);
    // Import Visio… asks for the file first, as Yorg's Upload data does; the dialog shows it, to change.
    const picker = await screen.findByLabelText<HTMLInputElement>("Visio drawing to import");
    const click = vi.spyOn(picker, "click");
    await userEvent.click(screen.getByRole("button", { name: "Import Visio…" }));
    expect(click).toHaveBeenCalled();
    await userEvent.upload(picker, new File(["not this one"], "Other.vsdx"));
    const dialog = within(await screen.findByRole("dialog", { name: "Import a Visio drawing" }));
    expect(dialog.getByText("Other.vsdx")).toBeTruthy();
    await userEvent.upload(
        dialog.getByLabelText("Another Visio drawing"),
        new File([vsdx(FEED, GLUE)], `Feed ${team.folder}.vsdx`),
    );
    expect(dialog.getByText(`Feed ${team.folder}.vsdx`)).toBeTruthy();
    expect(dialog.queryByText("Other.vsdx")).toBeNull();
    expect(dialog.getByText(new RegExp(`It becomes a diagram in ${place.name}`))).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Import" }));
    const done = within(await screen.findByRole("dialog", { name: "Imported" }));
    expect(done.getByText(/3 parts, 4 lines, 1 note, 1 shape drawn as in Visio/)).toBeTruthy();
    await userEvent.click(done.getByRole("link", { name: `Feed ${team.folder}` }));
    const svg = await screen.findByRole("application", { name: "Drawing" });
    expect(within(svg).getByRole("button", { name: "V-1" })).toBeTruthy();
    expect(within(svg).getByRole("button", { name: "PT-101" })).toBeTruthy();
    const imported = await team.piperDiagram(team.chief, Number(window.location.pathname.split("/").pop()));
    expect(imported.folder_id).toBe(place.id);
});

test("Export, PDF: the drawing on a drawing sheet, as a PDF file", async () => {
    const team = await Team.create();
    const made = await team.diagram(team.chief, "Sheet", example(), "Vespula");
    const saved: Blob[] = [];
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = (blob: Blob) => (saved.push(blob), "blob:piper");
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    onTestFinished(() => {
        URL.createObjectURL = createObjectURL;
        URL.revokeObjectURL = revokeObjectURL;
        click.mockRestore();
    });
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "PDF…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Save as PDF" }));
    await userEvent.selectOptions(dialog.getByRole("combobox", { name: "Paper" }), "letter");
    expect(dialog.getByRole("checkbox", { name: /On a drawing sheet/ })).toHaveProperty("checked", true);
    await userEvent.click(dialog.getByRole("button", { name: "Save PDF" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const text = Array.from(new Uint8Array(await saved[0]!.arrayBuffer()), (byte) => String.fromCharCode(byte)).join(
        "",
    );
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("/MediaBox [0 0 792 612]"); // letter, landscape
    expect(click).toHaveBeenCalled();
});

test("Export, an image or a print: with a legend beside the drawing if it's asked for, and asked again next time", async () => {
    const team = await Team.create();
    const made = await team.diagram(team.chief, "Legend", example());
    const saved: Blob[] = [];
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = (blob: Blob) => (saved.push(blob), "blob:piper");
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    onTestFinished(() => {
        URL.createObjectURL = createObjectURL;
        URL.revokeObjectURL = revokeObjectURL;
        click.mockRestore();
    });
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    await screen.findByRole("application", { name: "Drawing" });
    const svgWith = async (legend: boolean) => {
        await userEvent.click(screen.getByRole("button", { name: "Export" }));
        await userEvent.click(screen.getByRole("menuitem", { name: "SVG image…" }));
        const dialog = within(await screen.findByRole("dialog", { name: "Save as SVG" }));
        const check = dialog.getByRole("checkbox", { name: /With a legend/ });
        expect(check).toHaveProperty("checked", !legend); // as it was last time: none, the first
        await userEvent.click(check);
        await userEvent.click(dialog.getByRole("button", { name: "Save SVG" }));
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save as SVG" })).toBeNull());
        return saved[saved.length - 1]!.text();
    };
    // (The example has a legend part of its own, of its fluids and states: the export's is the one beside it.)
    const withLegend = await svgWith(true);
    expect(withLegend).toContain('class="piper-legend"');
    expect(withLegend).toContain('data-legend="Pressure transducer"');
    expect(withLegend).toContain('data-legend="Normally closed"');
    expect(await svgWith(false)).not.toContain('class="piper-legend"');
    // The PDF's dialog asks too, as the last export was.
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "PDF…" }));
    const pdf = within(await screen.findByRole("dialog", { name: "Save as PDF" }));
    expect(pdf.getByRole("checkbox", { name: /With a legend/ })).toHaveProperty("checked", false);
});

test("Help says what Piper does, and how", async () => {
    const team = await Team.create();
    renderApp(team.chief, "/piper/help");
    expect(await screen.findByRole("heading", { name: "Help" })).toBeTruthy();
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(nav.getByRole("link", { name: "Help" }).getAttribute("aria-current")).toBe("page");
    for (const topic of [
        "Parts",
        "Lines",
        "Snapping",
        "Into a line",
        "Fluids and states",
        "Test data from Yorg",
        "Pages and sheets",
        "Importing from Visio",
        "Exports",
        "Keys",
    ]) {
        expect(screen.getByRole("region", { name: topic })).toBeTruthy();
    }
});

test("a port said in the inspector makes its tube's fitting, which the Fittings and Tubing tabs list and total", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const first = place(drawing, "ball-valve", 0, 0);
    const second = place(drawing, "ball-valve", 200, 0);
    drawing.value = connect(drawing.value, { part: first, port: "b" }, { part: second, port: "a" })!.drawing;
    const made = await team.diagram(team.chief, "Fitted", drawing.value);

    const editor = renderApp(team.chief, `/piper/diagrams/${made.id}?part=${first}`);
    await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    await userEvent.click(inspector.getByText("Ports"));
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Port B (right) type" }), "NPT");
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Port B (right) size" }), "1/4");
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Port B (right) sex" }), "female");
    // On the drawing, an adapter at each end of the tube.
    expect(drawingArea().querySelectorAll('[data-fitting="adapter"]')).toHaveLength(2);
    expect(drawingArea().textContent).toContain("1/4 NPT male × 1/4 AN male + B-nut & sleeve");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts.find((part) => part.id === first)!;
        expect(saved.ports).toEqual({ b: { type: "NPT", size: "1/4", sex: "female" } });
    });
    editor.unmount();

    renderApp(team.chief, `/piper/diagrams/${made.id}/parts`);
    await userEvent.click(await screen.findByRole("tab", { name: "Fittings" }));
    const fittings = () => within(screen.getByRole("table", { name: "Fittings" }));
    expect(fittings().getAllByRole("row").slice(1)).toHaveLength(6); // two adapters, each with a B-nut and a sleeve
    await userEvent.click(screen.getByRole("button", { name: "Totals" }));
    expect(fittings().getByRole("columnheader", { name: "Qty" })).toBeTruthy();
    expect(fittings().getByText("1/4 NPT male × 1/4 AN male")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Tubing" }));
    const tubing = within(screen.getByRole("table", { name: "Tubing" }));
    expect(tubing.getByText("1 without a length")).toBeTruthy();
});

test("a selected tank has handles on its sides and corners that stretch it, and what it's stretched to is saved", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const tank = place(drawing, "tank", 0, 0); // TK-1
    const made = await team.diagram(team.chief, "Stretched", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}`);
    const svg = await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    fireEvent.pointerDown(within(svg).getByRole("button", { name: "TK-1" }), at(0, 0));
    fireEvent.pointerUp(svg, at(0, 0));
    expect(await screen.findByRole("heading", { name: "Tank" })).toBeTruthy();
    // Four sides and four corners; and no handle to size it as a whole, which its panel's Size does.
    expect(svg.querySelectorAll(".piper-stretch")).toHaveLength(8);
    expect(svg.querySelector(`[data-hit="scale:${tank}"]`)).toBeNull();
    const bottom = svg.querySelector(`[data-hit="stretch:${tank}:0:1"]`)!;
    fireEvent.pointerDown(bottom, at(0, 60));
    fireEvent.pointerMove(svg, at(0, 100));
    fireEvent.pointerUp(svg, at(0, 100));
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts[0]!;
        expect([saved.w, saved.h, saved.x, saved.y]).toEqual([0, 160, 0, 20]);
    });
    // Its outline is drawn to its new height.
    const drawn = [...svg.querySelectorAll('[data-kind="tank"] path')].map((path) => path.getAttribute("d") ?? "");
    expect(drawn.some((d) => d.includes("V65"))).toBe(true);
});

test("a diffuser put inside a tank from its panel is drawn just inside the tank's port, and saved there", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const tank = place(drawing, "tank", 0, 0); // TK-1
    const diffuser = place(drawing, "diffuser", 200, 0);
    const made = await team.diagram(team.chief, "Inside", drawing.value);
    renderApp(team.chief, `/piper/diagrams/${made.id}?part=${diffuser}`);
    await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const inside = await screen.findByRole("combobox", { name: "Inside" });
    await userEvent.selectOptions(inside, `${tank}|top`);
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts.find((part) => part.id === diffuser)!;
        expect([saved.inside, saved.x, saved.y, saved.rotation]).toEqual([{ part: tank, port: "top" }, 0, -40, 90]);
    });
    // Its own ports are gone, so nothing's drawn to them.
    expect(drawingArea().querySelector(`[data-hit^="port:${diffuser}:"]`)).toBeNull();
    expect(screen.queryByText("Ports")).toBeNull();
    await userEvent.selectOptions(inside, "");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts.find((part) => part.id === diffuser)!;
        expect(saved.inside).toBeUndefined();
    });
});

test("a line made a flange hides what's only its tube's, and takes a flange size when its ports have none", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const first = place(drawing, "ball-valve", 0, 0);
    const second = place(drawing, "ball-valve", 200, 0);
    const drawn = connect(drawing.value, { part: first, port: "b" }, { part: second, port: "a" })!;
    const made = await team.diagram(team.chief, "Flanged", drawn.drawing);

    renderApp(team.chief, `/piper/diagrams/${made.id}?part=${first}`);
    await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const hit = drawingArea().querySelector(`[data-hit^="segment:${drawn.id}:"]`)!;
    fireEvent.pointerDown(hit, at(100, 0));
    fireEvent.pointerUp(hit, at(100, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    const shown = () =>
        ["Type", "Size", "Wall", "Material", "Length"].filter(
            (label) => inspector.queryAllByLabelText(label, { selector: "input, select" }).length > 0,
        );
    await inspector.findByRole("combobox", { name: "Type" });
    expect(shown()).toEqual(["Type", "Size", "Wall", "Material", "Length"]);
    // The Type picks a joint: there's no other choice of connection.
    expect(inspector.queryByRole("combobox", { name: "Connection" })).toBeNull();
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Type" }), "flange");
    expect(inspector.getByRole("heading", { name: "Flange" })).toBeTruthy();
    expect(inspector.queryByLabelText("Wall", { selector: "input" })).toBeNull();
    expect(inspector.queryByLabelText("Length", { selector: "input" })).toBeNull();
    for (const label of ["Tag", "Fluid", "Flow arrows", "MAWP", "Notes"]) {
        expect(inspector.getByLabelText(label, { selector: "input, select, textarea" })).toBeTruthy();
    }
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Flange size" }), "1/2");
    expect(inspector.getByText("1/2 in flanges, gasket & bolt set")).toBeTruthy();
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Type" }), "tube");
    expect(shown()).toEqual(["Type", "Size", "Wall", "Material", "Length"]);
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.lines[0]!;
        expect(saved.kind).toBe("tube");
        expect(saved.joint).toBeUndefined();
    });
});

test("a line made a weld is drawn with a wave across it, and says only its filler", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const first = place(drawing, "ball-valve", 0, 0);
    const second = place(drawing, "ball-valve", 200, 0);
    const drawn = connect(drawing.value, { part: first, port: "b" }, { part: second, port: "a" })!;
    const made = await team.diagram(team.chief, "Welded", drawn.drawing);

    renderApp(team.chief, `/piper/diagrams/${made.id}?part=${first}`);
    await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const hit = drawingArea().querySelector(`[data-hit^="segment:${drawn.id}:"]`)!;
    fireEvent.pointerDown(hit, at(100, 0));
    fireEvent.pointerUp(hit, at(100, 0));
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    await userEvent.selectOptions(await inspector.findByRole("combobox", { name: "Type" }), "weld");
    expect(inspector.getByText("Welded together: no fitting")).toBeTruthy();
    expect(drawingArea().querySelectorAll('[data-fitting="weld"] path')).toHaveLength(1);
    expect(drawingArea().querySelector('[data-fitting="adapter"]')).toBeNull();
    // No fitting to say the material or mass of: only the weld's filler.
    expect(inspector.queryByRole("textbox", { name: "Fitting material" })).toBeNull();
    expect(inspector.queryByLabelText("Fitting mass")).toBeNull();
    await userEvent.type(inspector.getByRole("textbox", { name: "Weld filler" }), "ER316L");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.lines[0]!;
        expect(saved.joint).toEqual({ kind: "weld", filler: "ER316L" });
    });
});

test("a tube on a port said to be welded is welded straight in: no sex to choose, a wave, and its filler", async () => {
    const team = await Team.create();
    const drawing = { value: emptyDrawing() };
    const first = place(drawing, "ball-valve", 0, 0);
    const second = place(drawing, "ball-valve", 200, 0);
    drawing.value = connect(drawing.value, { part: first, port: "b" }, { part: second, port: "a" })!.drawing;
    const made = await team.diagram(team.chief, "Welded in", drawing.value);

    renderApp(team.chief, `/piper/diagrams/${made.id}?part=${first}`);
    await screen.findByRole("application", { name: "Drawing" });
    await startEditing();
    const inspector = within(await screen.findByRole("complementary", { name: "Inspector" }));
    await userEvent.click(inspector.getByText("Ports"));
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Port B (right) type" }), "Weld");
    expect(inspector.queryByRole("combobox", { name: "Port B (right) sex" })).toBeNull();
    // That end's welded straight in; the other end still has its adapter.
    expect(drawingArea().querySelectorAll('[data-fitting="weld"]')).toHaveLength(1);
    expect(drawingArea().querySelectorAll('[data-fitting="adapter"]')).toHaveLength(1);
    expect(drawingArea().textContent).toContain("None: welded straight in");
    await waitFor(async () => {
        const saved = (await team.piperDiagram(team.chief, made.id)).read.parts.find((part) => part.id === first)!;
        expect(saved.ports).toEqual({ b: { type: "Weld" } });
    });
    // The line's tube side, worked out as welded, says so at the top of its choices, and isn't listed twice.
    const hit = drawingArea().querySelector(`[data-hit^="segment:"]`)!;
    fireEvent.pointerDown(hit, at(100, 0));
    fireEvent.pointerUp(hit, at(100, 0));
    const tubeSide = await inspector.findAllByRole("combobox", { name: /tube side type$/ });
    const options = [...tubeSide[0]!.querySelectorAll("option")].map((option) => option.textContent);
    expect(options).toEqual(["Weld", "NPT", "AN", "Swage", "ORB", "ORFS", "Flange"]);
    expect(inspector.queryAllByRole("combobox", { name: /tube side sex$/ })).toHaveLength(1);
});
