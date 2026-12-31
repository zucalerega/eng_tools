import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, onTestFinished, test, vi } from "vitest";
import { split } from "../src/split";
import { renderApp, Team } from "./team";

// FullFlow, through the app: everyone's, on the site's own page and in the switcher; only its analysts run networks.

// FullFlow's pages load when one's first opened (src/fullflow/index.tsx): loaded here first, not while a test waits.
beforeAll(async () => {
    await Promise.all([
        import("../src/fullflow/Networks"),
        import("../src/fullflow/Editor"),
        import("../src/fullflow/Help"),
    ]);
});

test("FullFlow is a fifth app: on the site's own page and in the switcher", async () => {
    const team = await Team.create();
    renderApp(team.chief, "/");
    const home = within(await screen.findByRole("main"));
    const card = await home.findByRole("link", { name: /^FullFlow/ });
    expect(card.getAttribute("href")).toBe("/fullflow");
    const switcher = screen.getByRole("navigation", { name: "Apps" });
    expect(switcher.textContent).toBe("Vault·Yorg·Piper·Buildflow·FullFlow·Yansys"); // a chief, an admin, sees Yansys too

    await userEvent.click(card);
    expect(await screen.findByRole("heading", { name: "Networks" })).toBeTruthy();
    await waitFor(() =>
        expect(screen.getByRole("heading", { name: "Networks" }).title).toMatch(
            /^Simulated with FullFlow \d+\.\d+\.\d+$/,
        ),
    );
    expect(document.title).toBe("FullFlow");
    const apps = within(switcher);
    expect(apps.getByRole("link", { name: "FullFlow" }).getAttribute("aria-current")).toBe("page");
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual(["Networks", "User-defined", "Help"]);

    await userEvent.click(nav.getByRole("link", { name: "Help" }));
    expect(await screen.findByRole("heading", { name: "What's coming" })).toBeTruthy();
});

test("anyone sees FullFlow, and opens it", async () => {
    const team = await Team.create();
    const member = await team.member("Reader");
    renderApp(member, "/");
    const home = within(await screen.findByRole("main"));
    expect((await home.findByRole("link", { name: /^FullFlow/ })).getAttribute("href")).toBe("/fullflow");
    expect(screen.getByRole("navigation", { name: "Apps" }).textContent).toBe("Vault·Yorg·Piper·Buildflow·FullFlow");
    await userEvent.click(home.getByRole("link", { name: /^FullFlow/ }));
    expect(await screen.findByRole("heading", { name: "Networks" })).toBeTruthy();
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual(["Networks", "User-defined", "Help"]);
});

test("someone who isn't an analyst edits a network, with Run and Fit to Data grayed", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", FEED);
    const viewer = await team.member("Drafter"); // never made an analyst
    renderApp(viewer, `/fullflow/networks/${made.id}`);
    expect(await screen.findByRole("img", { name: "LOX tank, Tank" })).toBeTruthy();
    const run = screen.getByRole("button", { name: "Run" });
    expect(run.hasAttribute("disabled")).toBe(true);
    expect(run.parentElement!.title).toBe("Only analysts can run networks. Ask an admin.");
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));
    const fit = within(screen.getByRole("menu", { name: "Tests/Studies" })).getByRole("menuitem", {
        name: "Fit to Data",
    });
    expect(fit.hasAttribute("disabled")).toBe(true);
    expect(fit.title).toBe("Only analysts can run networks. Ask an admin.");
    // They still edit it, and its script is theirs to see too: the server writes it for them (this one says what keeps
    // it from being written, the vent line's open end, rather than refusing them).
    await userEvent.click(screen.getByRole("button", { name: "Script" }));
    const dock = within(screen.getByRole("region", { name: "Script" }));
    expect(await dock.findByText(/Connect Vent line's outlet to a node/, {}, { timeout: 5000 })).toBeTruthy();
});

test("admins make analysts on Admin > Vault Access, and People says who is one", async () => {
    const team = await Team.create();
    const newcomer = await team.member("Modeler");
    await team.analyst(newcomer, false); // from an earlier run of this test, on the same server
    renderApp(team.chief, "/vault/admin/access");
    const box = await screen.findByRole("table", { name: "FullFlow analysts" });
    expect(within(box).queryByText(/Modeler/)).toBeNull();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Make an analyst" }), `${newcomer.user.id}`);
    await userEvent.click(screen.getByRole("button", { name: "Add analyst" }));
    const row = (await within(box).findByText("Modeler (modeler@rocketry.test)")).closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(within(box).queryByText(/Modeler/)).toBeNull());
});

test("Admin > People marks FullFlow's analysts", async () => {
    const team = await Team.create();
    await team.analyst(await team.member("Marked"));
    renderApp(team.chief, "/vault/admin");
    const cell = await screen.findByText("marked@rocketry.test");
    const name = cell.closest("tr")!.querySelector("td")!;
    expect([...name.querySelectorAll(".badge")].map((badge) => badge.textContent)).toEqual(["analyst"]);
});

test("someone who isn't an admin doesn't see the analysts box", async () => {
    const team = await Team.create();
    renderApp(await team.member("Reader"), "/vault/admin/access");
    expect(await screen.findByRole("heading", { name: "Admin" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "FullFlow analysts" })).toBeNull();
});

const part = { rotation: 0, flip: false, links: {}, fields: [], description: "" };
const FEED = {
    format: 1,
    nodes: [
        {
            ...part,
            id: "p1",
            domain: "fluid",
            role: "interior",
            type: "tank",
            name: "LOX tank",
            x: 0,
            y: 0,
            settings: { mode: "ullage", volume: 0.02, pressure: 2e6, temperature: 90 },
            mix: {
                basis: "volume",
                rows: [
                    { fluid: "liquid:Oxygen", x: 0.75 },
                    { fluid: "gas:Nitrogen", x: 0.25 },
                ],
            },
        },
        {
            ...part,
            id: "p2",
            domain: "fluid",
            role: "boundary",
            type: "outlet",
            name: "Chamber",
            x: 300,
            y: 0,
            settings: { pressure: 101325, temperature: 293.15 },
            mix: { basis: "mass", rows: [{ fluid: "liquid:Oxygen", x: 1 }] },
        },
    ],
    edges: [
        {
            ...part,
            id: "p3",
            domain: "fluid",
            type: "valve",
            name: "LOX MOV",
            x: 150,
            y: 0,
            settings: { cda: 5e-5 },
            source: { node: "p1", port: "e" },
            target: { node: "p2", port: "w" },
        },
        {
            ...part,
            id: "p4",
            domain: "fluid",
            type: "line",
            name: "Vent line",
            x: 150,
            y: 120,
            settings: { roughness: 1.5e-6 },
            source: { node: "p1", port: "s" },
            target: null,
        },
    ],
    notes: [],
    fluids: ["liquid:Oxygen", "gas:Nitrogen"],
};

test("networks are listed in their folders, and a duplicate opens in the editor", async () => {
    const team = await Team.create();
    const folder = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, "/fullflow");
    const row = (await screen.findByRole("link", { name: folder.name })).closest("tr")!;
    expect(
        within(row)
            .getAllByRole("cell")
            .map((cell) => cell.textContent)[2],
    ).toBe("2"); // its nodes
    await userEvent.click(within(row).getByRole("button", { name: `Duplicate ${folder.name}` }));
    expect(await screen.findByText(`${folder.name} copy`)).toBeTruthy();
    expect(await screen.findByRole("img", { name: "LOX MOV, Valve" })).toBeTruthy();
});

test("the editor draws a network, says what keeps it from running, and saves a part's settings", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    expect(await screen.findByRole("img", { name: "LOX tank, Tank" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Chamber, Outlet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeTruthy(); // in the header
    // The library: a block for each domain FullFlow runs, and place.
    const library = within(screen.getByRole("group", { name: "Parts" }));
    expect(library.getAllByRole("button")).toHaveLength(6);
    expect(library.getByRole("button", { name: "Solid boundary node" })).toBeTruthy();
    expect(await screen.findByRole("status")).toBeTruthy();
    // Studies: Fit to Data, Tests, and what's to come, grayed out.
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));
    const studies = within(screen.getByRole("menu", { name: "Tests/Studies" }));
    expect(
        studies.getAllByRole("menuitem").map((item) => [item.textContent, (item as HTMLButtonElement).disabled]),
    ).toEqual([
        ["Fit to Data", false],
        ["Tests▸", false],
        ["Sweeps▸", false],
        ["Monte Carlo▸", true],
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Tests/Studies" }));

    // Selected (as a click on the canvas does): its type, its ends, and its settings, in the network's units.
    const vent = screen.getByRole("img", { name: "Vent line, Line" });
    expect(vent.querySelector(".ff-problem")).toBeTruthy(); // not connected at its outlet
    await userEvent.pointer({ keys: "[MouseLeft]", target: vent.querySelector("circle")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.getByRole("heading", { name: "Fluid edge" })).toBeTruthy();
    expect(inspector.getByText("Not connected at its outlet")).toBeTruthy();
    const type = inspector.getByRole("combobox", { name: "Type" }) as HTMLSelectElement;
    expect(type.selectedOptions[0]!.textContent).toBe("Line");
    const to = inspector.getByRole("combobox", { name: "To (outlet)" }) as HTMLSelectElement;
    expect(to.value).toBe("");
    await userEvent.selectOptions(to, "Chamber");
    const length = inspector.getByRole("textbox", { name: "Length (in)" }) as HTMLInputElement;
    expect(length.value).toBe("39.3701"); // a meter, in inches
    await userEvent.clear(length);
    await userEvent.type(length, "24{Enter}");
    // Saved a moment later, in SI, connected at the chamber's point nearest it.
    await waitFor(async () => {
        const saved = await team.fullflowNetwork(team.chief, made.id);
        const line = (saved.network as typeof FEED).edges.find((edge) => edge.id === "p4")!;
        expect(line.target).toEqual({ node: "p2", port: "sw" }); // it is below and left of it
        expect(line.settings).toEqual({ length: 0.6096, roughness: 1.5e-6 });
    });
    expect(vent.querySelector(".ff-problem")).toBeNull();

    // A name another part has is refused, as FullFlow would.
    const name = inspector.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "LOX MOV{Enter}");
    expect(inspector.getByText(/Another part is called LOX MOV/)).toBeTruthy();

    // A valve's fixed position is a number.
    await userEvent.pointer({
        keys: "[MouseLeft]",
        target: screen.getByRole("img", { name: "LOX MOV, Valve" }).querySelector("circle")!,
    });
    expect(inspector.getByRole("textbox", { name: "Fixed position" })).toBeTruthy();
    await userEvent.pointer({
        keys: "[MouseLeft]",
        target: screen.getByRole("img", { name: "LOX tank, Tank" }).querySelector("rect")!,
    });
    expect(inspector.queryByRole("textbox", { name: "Fixed position" })).toBeNull();
});

test("a wire is clicked to select it, and deleted, and its right-click menu is only Delete", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "LOX tank, Tank" });
    const wire = document.querySelector<SVGGElement>('[data-item="p3:target"]')!;
    await userEvent.pointer({ keys: "[MouseLeft]", target: wire.querySelector(".ff-wire-hit")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.getByRole("heading", { name: "Connection" })).toBeTruthy();
    expect(inspector.getByText("Chamber (left) out of LOX MOV")).toBeTruthy();
    await userEvent.keyboard("{Delete}");
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as typeof FEED;
        expect(saved.edges.find((edge) => edge.id === "p3")!.target).toBeNull();
    });
    expect(screen.getByRole("img", { name: "LOX MOV, Valve" })).toBeTruthy(); // the edge stays

    // Right-clicked, a wire's menu is only Delete.
    fireEvent.contextMenu(document.querySelector('[data-item="p3:source"] .ff-wire-hit')!);
    const menu = within(screen.getByRole("menu", { name: "Right-click menu: a connection" }));
    expect(menu.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["DeleteDel"]);
});

test("a fluid node has no type to pick: it runs as what it holds, once that and its values are given", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "LOX tank, Tank" });
    await userEvent.click(screen.getByRole("button", { name: "Fluid boundary node" }));
    const added = await screen.findByRole("img", { name: "Node 1, no type yet" });
    expect(added.querySelector(".ff-problem")).toBeTruthy();
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.getByText("Pick what it holds: add a fluid to its concentration")).toBeTruthy();
    expect(inspector.queryByRole("combobox", { name: "Type" })).toBeNull();
    // Its pressure and temperature start empty: no values it wasn't given; either can follow a value over time.
    expect((inspector.getByRole("textbox", { name: "Pressure (psia)" }) as HTMLInputElement).value).toBe("");
    expect(inspector.getByRole("button", { name: "Add a row to temperature" })).toBeTruthy();

    // What it holds: the network's fluids (Properties > Fluids), liquids and gases apart.
    // There's a row for one already, blank.
    const fluid = inspector.getByRole("combobox", { name: "Fluid 1" }) as HTMLSelectElement;
    await waitFor(() =>
        expect([...fluid.querySelectorAll("optgroup")].map((group) => group.label)).toEqual(["Liquids", "Gases"]),
    );
    expect([...fluid.options].map((option) => option.textContent)).toEqual(["Pick a fluid", "Oxygen", "Nitrogen"]);
    await userEvent.selectOptions(fluid, "Oxygen");
    expect((inspector.getByRole("textbox", { name: "Fluid 1's fraction" }) as HTMLInputElement).value).toBe("1");
    expect(await screen.findByRole("img", { name: "Node 1, Tank" })).toBeTruthy();
    expect(inspector.queryByText(/Runs as/)).toBeNull(); // every node's the same
    expect(inspector.getByText("Set its pressure")).toBeTruthy();
    await userEvent.type(inspector.getByRole("textbox", { name: "Pressure (psia)" }), "300{Enter}");
    expect(inspector.getByText("Set its temperature")).toBeTruthy();
    await userEvent.type(inspector.getByRole("textbox", { name: "Temperature (K)" }), "90{Enter}");
    await waitFor(() => expect(added.querySelector(".ff-problem")).toBeNull());
    // By mass or by volume.
    const basis = inspector.getByRole("switch", { name: "By volume" });
    expect(basis.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(basis);
    await waitFor(async () => {
        const saved = await team.fullflowNetwork(team.chief, made.id);
        const node = (saved.network as typeof FEED).nodes.find((one) => one.name === "Node 1")!;
        expect(node).toMatchObject({
            domain: "fluid",
            role: "boundary",
            type: "tank",
            settings: { mode: "fixed", pressure: Number((300 * PSI).toPrecision(12)), temperature: 90 },
            mix: { basis: "volume", rows: [{ fluid: "liquid:Oxygen", x: 1 }] },
        });
    });
});

test("a custom part a network has has fields of its own, though the library doesn't offer one", async () => {
    const team = await Team.create();
    const custom = {
        ...FEED.nodes[0],
        id: "p90",
        name: "Node 2",
        domain: "custom",
        type: "",
        x: 0,
        y: 300,
        settings: {},
    };
    const made = await team.network(team.chief, "Feed system", { ...FEED, nodes: [...FEED.nodes, custom] });
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const part = await screen.findByRole("img", { name: "Node 2, no type yet" });
    expect(screen.queryByRole("button", { name: "Custom interior node" })).toBeNull();
    await userEvent.pointer({ keys: "[MouseLeft]", target: part.querySelector("rect")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.queryByRole("combobox", { name: "Type" })).toBeNull();
    await userEvent.click(inspector.getByRole("button", { name: "Add a field" }));
    await userEvent.type(inspector.getByRole("textbox", { name: "Field 1's name" }), "Heat leak{Enter}");
    await waitFor(async () => {
        const saved = await team.fullflowNetwork(team.chief, made.id);
        const node = (saved.network as typeof FEED).nodes.find((one) => one.name === "Node 2")!;
        expect(node.fields).toEqual([{ name: "Heat leak", value: "", unit: "" }]);
    });
});

test("an edge can be FullFlow's pump, gas line, gas turbine, or nozzle, each with its own settings", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const mov = await screen.findByRole("img", { name: "LOX MOV, Valve" });
    await userEvent.pointer({ keys: "[MouseLeft]", target: mov.querySelector("circle")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    const type = inspector.getByRole("combobox", { name: "Type" }) as HTMLSelectElement;
    expect([...type.options].map((option) => option.textContent).slice(-4)).toEqual([
        "Pump",
        "Gas line",
        "Gas turbine",
        "Nozzle",
    ]);
    await userEvent.selectOptions(type, "Pump");
    expect(await screen.findByRole("img", { name: "LOX MOV, Pump" })).toBeTruthy();
    for (const field of ["Speed (rpm)", "Rated speed (rpm)", "Shutoff head (in)", "Rated head (in)", "Efficiency"]) {
        expect(inspector.getByRole("textbox", { name: field })).toBeTruthy();
    }
    await userEvent.selectOptions(type, "Nozzle");
    expect(inspector.getByRole("textbox", { name: "Throat area (in²)" })).toBeTruthy();
    expect(inspector.getByRole("textbox", { name: "Expansion ratio" })).toBeTruthy();
    await waitFor(async () => {
        const saved = await team.fullflowNetwork(team.chief, made.id);
        expect((saved.network as typeof FEED).edges.find((edge) => edge.id === "p3")!.type).toBe("nozzle");
    });
});

test("a relief valve takes a cracking pressure or a margin, a CdA or a Cv, and can stay open once it pops", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const mov = await screen.findByRole("img", { name: "LOX MOV, Valve" });
    await userEvent.pointer({ keys: "[MouseLeft]", target: mov.querySelector("circle")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "Type" }), "Relief valve");
    const valve = await screen.findByRole("img", { name: "LOX MOV, Relief valve" });
    const box = (name: string) => inspector.getByRole("textbox", { name }) as HTMLInputElement;
    const type = async (name: string, value: string) => {
        await userEvent.clear(box(name));
        await userEvent.type(box(name), `${value}{Enter}`);
    };
    const saved = async () =>
        ((await team.fullflowNetwork(team.chief, made.id)).network as typeof FEED).edges.find((one) => one.id === "p3")!
            .settings as Record<string, unknown>;

    // Nothing's filled in for anyone, and it says what it needs.
    expect(box("Set pressure (psi)").value).toBe("");
    expect(valve.querySelector("title")!.textContent).toMatch(/Set its CdA fully open/);
    await type("Set pressure (psi)", "500");
    await type("Cracking margin (%)", "10");
    // The pressure's grayed, at what the margin makes it; cleared, the margin lets it be typed, and is grayed itself.
    expect(box("Cracking pressure (psi)").value).toBe("450");
    expect(box("Cracking pressure (psi)").disabled).toBe(true);
    await type("Cracking margin (%)", "");
    expect(box("Cracking pressure (psi)").value).toBe("");
    expect(box("Cracking pressure (psi)").disabled).toBe(false);
    await type("Cracking pressure (psi)", "400");
    expect(box("Cracking margin (%)").value).toBe("20");
    expect(box("Cracking margin (%)").disabled).toBe(true);

    // A Cv is kept as the CdA that passes the same water: 1 is 0.02632 in². Either's worked out from the other as it's
    // switched, one still being typed too.
    await userEvent.type(box("CdA fully open (in²)"), "0.05264");
    await userEvent.click(inspector.getByRole("radio", { name: "Cv" }));
    await waitFor(() => expect(Number(box("Cv fully open").value)).toBeCloseTo(2, 3));
    await type("Cv fully open", "1");
    await waitFor(async () => expect((await saved()).cda).toBeCloseTo(1.698e-5, 8));
    // A Cd, with its orifice's diameter: the first diameter tells the Cd, and either then changes the CdA.
    await userEvent.click(inspector.getByRole("radio", { name: "Cd" }));
    expect(box("Cd fully open").value).toBe("");
    expect(box("Orifice diameter (in)").getAttribute("aria-invalid")).toBe("true");
    await type("Orifice diameter (in)", "0.25");
    await waitFor(() => expect(Number(box("Cd fully open").value)).toBeCloseTo(0.02632 / (Math.PI / 64), 3));
    await type("Cd fully open", "0.6");
    await waitFor(async () => expect((await saved()).cda).toBeCloseTo((0.6 * Math.PI * 0.00635 ** 2) / 4, 10));
    await type("Orifice diameter (in)", "0.5");
    await waitFor(async () => expect((await saved()).cda).toBeCloseTo((0.6 * Math.PI * 0.0127 ** 2) / 4, 10));
    expect(box("Cd fully open").value).toBe("0.6");
    await userEvent.click(inspector.getByRole("radio", { name: "CdA" }));
    expect(Number(box("CdA fully open (in²)").value)).toBeCloseTo((0.6 * Math.PI) / 16, 5);

    // It reseats, unless it stays open.
    await type("Reseat pressure (psi)", "350");
    await userEvent.click(inspector.getByRole("checkbox", { name: "Stay open after pop" }));
    expect(inspector.queryByRole("textbox", { name: "Reseat pressure (psi)" })).toBeNull();
    await waitFor(async () => {
        const settings = await saved();
        expect(settings.stay_open).toBe("yes");
        expect(settings.cracking_pressure).toBeCloseTo(400 * 6894.757, 0);
        expect(settings).not.toHaveProperty("cracking_margin");
        expect(settings).not.toHaveProperty("size_by");
    });
});

test("a liquid under its own gas can be a non-mixed tank, where the network lets nodes be", async () => {
    const team = await Team.create();
    const tank = FEED.nodes[0]!;
    const own = [
        { fluid: "liquid:Oxygen", x: 0.75 },
        { fluid: "gas:Oxygen", x: 0.25 },
    ];
    const made = await team.network(team.chief, "Feed system", {
        ...FEED,
        nodes: [
            { ...tank, mix: { basis: "volume", rows: own } },
            { ...tank, id: "p9", name: "Fuel tank", y: 300 }, // under another gas
            FEED.nodes[1],
        ],
        fluids: [...FEED.fluids, "gas:Oxygen"],
    });
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const pick = async (name: string) => {
        const node = await screen.findByRole("img", { name });
        await userEvent.pointer({ keys: "[MouseLeft]", target: node.querySelector("rect")! });
        return node;
    };
    const drawn = await pick("LOX tank, Tank");
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    const toggle = () => inspector.queryByRole("checkbox", { name: "Non-mixed tank" }) as HTMLInputElement | null;
    expect(toggle()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Properties" }));
    await userEvent.click(screen.getByRole("tab", { name: "Models" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Non-mixed tanks" }));
    await userEvent.click(screen.getByRole("button", { name: "Properties" }));

    await userEvent.click(toggle()!);
    const box = (name: RegExp) => inspector.getByRole("textbox", { name }) as HTMLInputElement;
    expect(box(/^Liquid's surface area/).getAttribute("aria-invalid")).toBe("true");
    expect(drawn.querySelector("title")!.textContent).toContain("Set its liquid's surface area");
    await userEvent.type(box(/^Liquid's surface area/), "100{Enter}");
    expect(drawn.querySelector("title")!.textContent).toContain("Set its surface heat transfer coefficient");
    await userEvent.type(box(/^Surface heat transfer coefficient/), "0{Enter}"); // nothing crosses it
    expect(box(/^Gas temperature/).placeholder).toBe("90"); // blank: the node's own
    expect(box(/^Gas temperature/).getAttribute("aria-invalid")).toBe("false");
    await userEvent.type(box(/^Gas temperature/), "250{Enter}");
    await waitFor(() => expect(drawn.querySelector(".ff-problem")).toBeNull());
    await waitFor(async () => {
        const { network } = await team.fullflowNetwork(team.chief, made.id);
        expect((network as { run: object }).run).toMatchObject({ unmixed_tanks: true });
        expect((network as typeof FEED).nodes[0]!.settings).toMatchObject({
            mixing: "apart",
            surface_area: Number((100 * 0.0254 ** 2).toPrecision(12)),
            surface_coefficient: 0,
            gas_temperature: 250,
        });
    });
    await pick("Fuel tank, Tank");
    expect(toggle()!.disabled).toBe(true); // oxygen under nitrogen
});

test("a relief valve's Cv is a Kv where the network's units have that", async () => {
    const team = await Team.create();
    const relief = { cda: 1.698e-5, set_pressure: 2e6, cracking_margin: 0.1, size_by: "cv" };
    const { STANDARD_SETUP } = await import("../src/diagram/units");
    const made = await team.network(team.chief, "Feed system", {
        ...FEED,
        edges: FEED.edges.map((one) =>
            one.id === "p3" ? { ...one, name: "PRV-1", type: "relief_valve", settings: relief } : one,
        ),
        units: { setup: { ...STANDARD_SETUP, flowCoef: "Kv" } },
    });
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const valve = await screen.findByRole("img", { name: "PRV-1, Relief valve" });
    await userEvent.pointer({ keys: "[MouseLeft]", target: valve.querySelector("circle")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.getAllByRole("radio").map((one) => one.textContent)).toEqual(["CdA", "Kv", "Cd"]);
    // A Cv of 1 is a Kv of 0.865.
    const size = inspector.getByRole("textbox", { name: "Kv fully open" }) as HTMLInputElement;
    expect(Number(size.value)).toBeCloseTo(0.865, 3);
});

test("a solid node has a temperature, a material the network uses, and its mass or its volume", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", { ...FEED, materials: ["material:Inconel 718"] });
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "LOX tank, Tank" });
    await userEvent.click(screen.getByRole("button", { name: "Solid interior node" }));
    const added = await screen.findByRole("img", { name: "Node 1, Solid" });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.getByText("Pick its material")).toBeTruthy();
    const material = inspector.getByRole("combobox", { name: "Material" }) as HTMLSelectElement;
    await waitFor(() =>
        expect([...material.options].map((option) => option.textContent)).toEqual(["Pick a material", "Inconel 718"]),
    );
    await userEvent.selectOptions(material, "Inconel 718");
    expect(inspector.getByText("Set its temperature")).toBeTruthy();
    await userEvent.type(inspector.getByRole("textbox", { name: "Temperature (K)" }), "300{Enter}");
    expect(inspector.getByText("Set its mass or its volume")).toBeTruthy();
    // Its mass typed, its volume's worked out from Inconel's density, and grayed; emptied, both are typed again.
    await userEvent.type(inspector.getByRole("textbox", { name: "Mass (lbm)" }), "1{Enter}");
    const volume = inspector.getByRole("textbox", { name: "Volume (L)" }) as HTMLInputElement;
    await waitFor(() => expect(volume.disabled).toBe(true));
    await waitFor(() => expect(Number(volume.value)).toBeCloseTo(0.45359237 / 8190 / 1e-3, 4));
    await waitFor(() => expect(added.querySelector(".ff-problem")).toBeNull());
    // Its heat source is a boundary value, 0 until it's given.
    expect((inspector.getByRole("textbox", { name: "Heat source (kW)" }) as HTMLInputElement).value).toBe("0");
    await userEvent.clear(inspector.getByRole("textbox", { name: "Mass (lbm)" }));
    await userEvent.tab();
    await waitFor(() => expect(volume.disabled).toBe(false));
    await userEvent.type(volume, "2{Enter}");
    await waitFor(async () => {
        const saved = await team.fullflowNetwork(team.chief, made.id);
        const node = (saved.network as typeof FEED).nodes.find((one) => one.name === "Node 1")!;
        expect(node).toMatchObject({
            domain: "thermal",
            type: "solid",
            settings: { material: "material:Inconel 718", temperature: 300, volume: 0.002 },
        });
    });
});

test("a part is found by its name, and the right-click menu is Piper's", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "LOX tank, Tank" });
    const find = screen.getByRole("combobox", { name: "Find on the network" });
    await userEvent.type(find, "mov");
    expect(screen.getByRole("option", { name: /LOX MOV/ })).toBeTruthy();
    await userEvent.keyboard("{Enter}");
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect((inspector.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("LOX MOV");

    const valve = screen.getByRole("img", { name: "LOX MOV, Valve" });
    fireEvent.contextMenu(valve.querySelector("circle")!);
    const menu = screen.getByRole("menu", { name: "Right-click menu: 1 item" });
    expect(
        within(menu)
            .getAllByRole("menuitem")
            .map((item) => item.querySelector("span")!.textContent),
    ).toEqual([
        "Cut",
        "Copy",
        "Paste",
        "Duplicate",
        "Rotate",
        "Flip",
        "Bring to front",
        "Send to back",
        "Create supernode",
        "Zoom to",
        "Fit all",
        "Select all",
        "Delete",
    ]);
    const remove = within(menu).getByRole("menuitem", { name: /Delete/ });
    expect(remove.className).toContain("ff-menu-danger");
    await userEvent.click(remove);
    expect(screen.queryByRole("img", { name: "LOX MOV, Valve" })).toBeNull();
});

test("someone else's network being edited is only looked at", async () => {
    const team = await Team.create();
    const ada = await team.admin("Ada");
    const made = await team.network(team.chief, "Feed system", FEED);
    await team.editNetwork(ada, made.id);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    expect(await screen.findByText(/Ada is editing this network/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Fluid edge" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Take over" })).toBeTruthy();
});

const PSI = 6894.757293168;

/** A tank of water at 300 psig through an injector to the atmosphere, with nothing over time yet. */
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
};

type Saved = { nodes: { id: string; inputs?: Record<string, unknown>; settings: Record<string, unknown> }[] };

test("a boundary value is a constant, or rows over time added with +, and a row goes with its trash can", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Drain", DRAIN);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const outlet = await screen.findByRole("img", { name: "Atmosphere, Outlet" });
    await userEvent.pointer({ keys: "[MouseLeft]", target: outlet.querySelector("rect")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.getByRole("heading", { name: "Boundary values" })).toBeTruthy();
    expect((inspector.getByRole("textbox", { name: "Pressure (psia)" }) as HTMLInputElement).value).toBe("14.6959");
    // Its constant is no longer among its plain settings.
    expect(inspector.queryAllByRole("textbox", { name: /^Pressure/ })).toHaveLength(1);

    // +: a second row, and a time column beside it.
    await userEvent.click(inspector.getByRole("button", { name: "Add a row to pressure" }));
    const second = inspector.getByRole("textbox", { name: "Pressure: row 2's value" });
    await userEvent.clear(second);
    await userEvent.type(second, "100{Enter}");
    const time = inspector.getByRole("textbox", { name: "Pressure: row 2's time (s)" });
    await userEvent.clear(time);
    await userEvent.type(time, "0.5{Enter}");
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as Saved;
        expect(saved.nodes.find((one) => one.id === "p2")!.inputs).toEqual({
            pressure: {
                source: "table",
                rows: [
                    [0, 101325],
                    [0.5, Number((100 * PSI).toPrecision(12))],
                ],
            },
        });
    });
    // A time before the row above's is refused.
    await userEvent.clear(time);
    await userEvent.type(time, "-1{Enter}");
    expect(inspector.getByText("Times have to go up, row by row")).toBeTruthy();

    // Its trash can takes the row out: one row left is its constant again.
    await userEvent.click(inspector.getByRole("button", { name: "Take out row 2 of pressure" }));
    expect(inspector.getByRole("textbox", { name: "Pressure (psia)" })).toBeTruthy();
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as Saved;
        const node = saved.nodes.find((one) => one.id === "p2")!;
        expect(node.inputs).toEqual({});
        expect(node.settings).toEqual({ pressure: 101325, temperature: 293.15 });
    });
});

test("a boundary value can follow a Yorg test's channel, from where the run starts in it", async () => {
    const team = await Team.create();
    const test = await team.data(team.chief, "Cold flow", "Time (s),PT-ATM (psig)\n-1,0\n0,10\n1,20\n");
    const made = await team.network(team.chief, "Drain", DRAIN);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const outlet = await screen.findByRole("img", { name: "Atmosphere, Outlet" });
    await userEvent.pointer({ keys: "[MouseLeft]", target: outlet.querySelector("rect")! });
    await userEvent.click(screen.getByRole("button", { name: "Pressure: a value over time" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Link a Yorg channel…" }));
    // Yorg's tests, in their folders, open at once.
    const dialog = within(await screen.findByRole("dialog", { name: "Link a Yorg channel to pressure" }));
    await userEvent.click(await dialog.findByRole("button", { name: new RegExp(`^${test.name}`) }));
    const channel = (await dialog.findByRole("combobox", { name: "Channel" })) as HTMLSelectElement;
    await waitFor(() => expect(channel.value).toBe("PT-ATM"));
    const start = dialog.getByRole("textbox", { name: "The run starts at (s in the test)" }) as HTMLInputElement;
    expect(start.value).toBe("-1"); // its first sample
    expect(start.disabled).toBe(false);

    // Select from file: the channel in a mini viewer; a click there puts the start, and Escape goes back as it was.
    await userEvent.click(dialog.getByRole("button", { name: "Select from file" }));
    const plot = await dialog.findByRole("img", { name: "PT-ATM: click where the run starts" });
    expect(document.querySelector(".ff-viewer-read")?.textContent).toBe("Starts at −1 s · 0 psig");
    fireEvent.pointerDown(plot, { clientX: 180, pointerId: 1 });
    fireEvent.pointerUp(plot, { clientX: 180, pointerId: 1 });
    expect(document.querySelector(".ff-viewer-read")?.textContent).not.toContain("−1 s");
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Link a Yorg channel to pressure" })).toBeTruthy();
    expect(start.value).toBe("-1");
    await userEvent.click(dialog.getByRole("button", { name: "Select from file" }));
    const again = await dialog.findByRole("img", { name: "PT-ATM: click where the run starts" });
    fireEvent.pointerDown(again, { clientX: 180, pointerId: 1 });
    fireEvent.pointerUp(again, { clientX: 180, pointerId: 1 });
    await userEvent.click(dialog.getByRole("button", { name: "Use this start" }));
    const picked = Number(start.value);
    expect(picked).toBeGreaterThan(-1);
    expect(picked).toBeLessThan(1);

    await userEvent.click(dialog.getByRole("button", { name: "Link" }));
    expect(await screen.findByText(`${test.name}: PT-ATM`)).toBeTruthy();
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as Saved;
        expect(saved.nodes.find((one) => one.id === "p2")!.inputs).toEqual({
            pressure: { source: "yorg", dataset: test.id, test: test.name, channel: "PT-ATM", start: picked },
        });
    });
});

test("Properties run it steady, its values are shown beside each part, and its script and results can be had", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Drain", DRAIN);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "Injector, Orifice" });
    // Export: the results need a run, the script only a network with nothing missing.
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    const items = within(screen.getByRole("menu", { name: "Export" })).getAllByRole("menuitem") as HTMLButtonElement[];
    expect(items.map((item) => [item.textContent, item.disabled])).toEqual([
        ["Export last run as .csv", true],
        ["Export FullFlow script as .py", false],
        ["Copy diagram image", true],
        ["Set Yorg path…", false],
        ["Open Yorg", true],
    ]);
    // The script's saved as a file that runs on its own.
    const files: Blob[] = [];
    const names: string[] = [];
    vi.stubGlobal(
        "URL",
        Object.assign(class extends URL {}, {
            createObjectURL: (file: Blob) => `blob:${files.push(file)}`,
            revokeObjectURL: () => {},
        }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        names.push(this.download);
    });
    await userEvent.click(items[1]!);
    await waitFor(() => expect(names).toEqual([expect.stringMatching(/^Drain.*\.py$/)]), { timeout: 5000 });
    expect(await files[0]!.text()).toMatch(/fullflow/);
    click.mockRestore();
    vi.unstubAllGlobals();

    await userEvent.click(screen.getByRole("button", { name: "Properties" }));
    const properties = within(screen.getByRole("dialog", { name: "Properties" }));
    const transient = properties.getByRole("switch", { name: "Transient" });
    expect(transient.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(transient);
    expect(transient.getAttribute("aria-checked")).toBe("false");
    expect((properties.getByRole("textbox", { name: "Length (s)" }) as HTMLInputElement).disabled).toBe(true);
    expect((properties.getByRole("textbox", { name: "Time step (s)" }) as HTMLInputElement).disabled).toBe(true);
    expect(properties.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
        "Solver",
        "Models",
        "Fluids",
        "Materials",
        "Units",
    ]);
    // Models: the network's gases, real unless it's set otherwise.
    await userEvent.click(properties.getByRole("tab", { name: "Models" }));
    expect((properties.getByRole("radio", { name: "Real gas" }) as HTMLInputElement).checked).toBe(true);
    await userEvent.click(properties.getByRole("tab", { name: "Solver" }));
    // The solver residual, typed in: one out of its limits is refused.
    const residual = properties.getByRole("textbox", { name: "Solver residual" }) as HTMLInputElement;
    expect(residual.value).toBe("1e-6");
    await userEvent.clear(residual);
    await userEvent.type(residual, "1{Enter}");
    expect(properties.getByText("From 1e-10 to 0.1")).toBeTruthy();
    await userEvent.clear(residual);
    await userEvent.type(residual, "0.00000005{Enter}");
    expect(residual.value).toBe("5e-8");
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as {
            run?: { mode: string; rtol: number };
        };
        expect(saved.run?.mode).toBe("steady");
        expect(saved.run?.rtol).toBe(5e-8);
    });
    // Units: every dimension's, as the unit menu has them; a pick is the network's.
    await userEvent.click(properties.getByRole("tab", { name: "Units" }));
    const pressure = within(properties.getByRole("group", { name: "Pressure" }));
    await userEvent.click(pressure.getByRole("menuitemradio", { name: "bar" }));
    expect(pressure.getByRole("menuitemradio", { name: "bar" }).getAttribute("aria-checked")).toBe("true");
    await userEvent.click(pressure.getByRole("menuitemradio", { name: "psi" }));
    await userEvent.click(screen.getByRole("button", { name: "Properties" }));
    // Run is the header's first button, blue.
    const header = screen.getByRole("button", { name: "Run" }).parentElement!;
    expect(header.querySelector("button")!.textContent!.trim()).toBe("Run");
    expect(screen.getByRole("button", { name: "Run" }).className).toContain("button-primary");

    // The script, docked under the canvas, as the server writes it.
    await userEvent.click(screen.getByRole("button", { name: "Script" }));
    const dock = within(screen.getByRole("region", { name: "Script" }));
    expect(await dock.findByText(/A FullFlow network as a FullFlow script/, {}, { timeout: 5000 })).toBeTruthy();

    // Run: a steady run has nothing to overwrite yet, and goes in a new file, kept in the network, not in Yorg.
    await userEvent.click(screen.getByRole("button", { name: "Run" }));
    const runMenu = within(screen.getByRole("menu", { name: "Run" }));
    expect((runMenu.getByRole("menuitem", { name: "Overwrite last run file" }) as HTMLButtonElement).disabled).toBe(
        true,
    );
    expect(runMenu.queryByRole("menuitem", { name: "Run in new Yorg file" })).toBeNull();
    await userEvent.click(runMenu.getByRole("menuitem", { name: "New file" }));
    expect(await screen.findByText(/^Steady run at/, {}, { timeout: 60000 })).toBeTruthy();
    // Water through 3e-5 m² of CdA at 300 psi: about 1.93 kg/s, 4.25 lbm/s.
    expect(screen.getByText(/^ṁ 4\.2\d* lbm\/s$/)).toBeTruthy();
    expect(screen.getByText("P 314.7 psia")).toBeTruthy();
    await waitFor(async () => {
        const kept = await team.fullflowHistory(team.chief, made.id);
        expect(kept.map((one) => [one.number, one.mode, one.yorg_dataset_id])).toEqual([[1, "steady", null]]);
        expect(kept[0]!.values["p3.mass_flow"]).toBeGreaterThan(1.9);
    });
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    const runs = within(screen.getByRole("dialog", { name: "Run history" }));
    expect(runs.getByText("Run 1")).toBeTruthy();
    expect(runs.getByRole("button", { name: "Shown beside the parts" })).toBeTruthy();
    // What the run took for granted, listed: settings nobody set, and what the model leaves out.
    await userEvent.click(runs.getByRole("button", { name: "Assumptions" }));
    const assumed = within(screen.getByRole("dialog", { name: "What run 1 assumed" }));
    expect(assumed.getByRole("region", { name: "Settings left at their defaults" })).toBeTruthy();
    expect(assumed.getByRole("region", { name: "Flow direction" }).textContent).toMatch(/Flow goes either way/);
    expect(assumed.getByRole("region", { name: "Nodes" }).textContent).toMatch(/well mixed/);
    await userEvent.click(assumed.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "What run 1 assumed" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect((screen.getByRole("menuitem", { name: "Export last run as .csv" }) as HTMLButtonElement).disabled).toBe(
        false,
    );
}, 90000);

test("History says what a relief valve did in a run", async () => {
    const team = await Team.create();
    const runs = await team.dataFolder(team.chief, "Runs");
    const relief = { cda: 1e-6, set_pressure: 2e6, cracking_margin: 0.5, stay_open: "yes" };
    const made = await team.network(team.chief, "Drain", {
        ...DRAIN,
        edges: DRAIN.edges.map((one) => ({ ...one, name: "PRV-1", type: "relief_valve", settings: relief })),
        run: { mode: "transient", length: 0.05, dt: 0.01, rtol: 1e-6 },
    });
    await team.fullflowYorgPath(team.chief, made.id, runs.id);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "PRV-1, Relief valve" });
    await userEvent.click(screen.getByRole("button", { name: "Run" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Run in new Yorg file" }));
    await waitFor(async () => expect(await team.fullflowHistory(team.chief, made.id)).toHaveLength(1), {
        timeout: 60000,
    });
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    const history = within(screen.getByRole("dialog", { name: "Run history" }));
    const said = await history.findByRole("list", { name: "What run 1 says" });
    expect(said.textContent).toMatch(/PRV-1 cracked and popped at .* s, and stayed open\./);
});

test("liquids compress where Properties says so, starting from the steady solution or as typed", async () => {
    const team = await Team.create();
    const wet = { basis: "mass", rows: [{ fluid: "liquid:Water", x: 1 }] };
    const line = {
        ...DRAIN,
        nodes: [
            ...DRAIN.nodes,
            {
                ...part,
                id: "p4",
                domain: "fluid",
                role: "interior",
                type: "junction",
                name: "Line end",
                x: 150,
                y: 100,
                settings: { volume: 1e-4, pressure: 101325 + 300 * PSI, temperature: 293.15 },
                mix: wet,
            },
        ],
    };
    const made = await team.network(team.chief, "Hammer", line);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await userEvent.click(await screen.findByRole("button", { name: "Properties" }));
    const properties = within(screen.getByRole("dialog", { name: "Properties" }));
    expect(properties.queryByRole("radiogroup", { name: "Start from" })).toBeNull();
    await userEvent.click(properties.getByRole("tab", { name: "Models" }));
    const box = properties.getByRole("checkbox", { name: "Compressible liquids" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    await userEvent.click(box);
    await userEvent.click(properties.getByRole("tab", { name: "Solver" }));
    const starts = within(properties.getByRole("radiogroup", { name: "Start from" }));
    const steady = starts.getByRole("radio", { name: "Steady solution" }) as HTMLInputElement;
    expect(steady.checked).toBe(true);
    const step = properties.getByRole("textbox", { name: "Time step (s)" });
    await userEvent.clear(step);
    await userEvent.type(step, "0.0001{Enter}");
    // The node's Pressure says what it's for.
    await userEvent.click(screen.getByRole("img", { name: /^Line end/ }));
    const said = () => screen.getByRole("textbox", { name: /^Pressure/ }).closest("label")!.title;
    expect(said()).toMatch(/only a first guess/);
    await userEvent.click(screen.getByRole("button", { name: "Properties" }));
    await userEvent.click(screen.getByRole("radio", { name: "Typed pressures" }));
    expect(said()).toMatch(/starts at exactly this/);
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as { run?: object };
        expect(saved.run).toMatchObject({ compressible: true, start_from: "typed", dt: 0.0001 });
    });
    // Steady, nothing compresses, so there's no start to pick; the box stays, as Two-phase flow needs it.
    await userEvent.click(screen.getByRole("switch", { name: "Transient" }));
    expect(screen.queryByRole("radiogroup", { name: "Start from" })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Models" }));
    const kept = screen.getByRole("checkbox", { name: "Compressible liquids" }) as HTMLInputElement;
    expect([kept.checked, kept.disabled]).toEqual([true, false]);
});

test("two-phase flow is grayed until liquids compress, then has its flow model, and unlocks Boiling", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Nitrous", DRAIN);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await userEvent.click(await screen.findByRole("button", { name: "Properties" }));
    await userEvent.click(screen.getByRole("tab", { name: "Models" }));
    const compressible = screen.getByRole("checkbox", { name: "Compressible liquids" });
    const box = screen.getByRole("checkbox", { name: "Two-phase flow" }) as HTMLInputElement;
    expect([box.checked, box.disabled]).toEqual([false, true]);
    expect(box.closest("label")!.title).toBe("Turn on Compressible liquids first");
    await userEvent.click(compressible);
    expect([box.checked, box.disabled]).toEqual([false, false]); // never ticked for them
    expect(screen.queryByRole("radiogroup", { name: "Flow while boiling" })).toBeNull();
    await userEvent.click(box);
    const models = within(screen.getByRole("radiogroup", { name: "Flow while boiling" }));
    expect((models.getByRole("radio", { name: "Dyer" }) as HTMLInputElement).checked).toBe(true);
    await userEvent.click(models.getByRole("radio", { name: "Homogeneous equilibrium" }));
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as { run?: object };
        expect(saved.run).toMatchObject({ compressible: true, two_phase: true, two_phase_flow: "equilibrium" });
    });
    // Liquids that don't compress gray it again, as it was set.
    await userEvent.click(compressible);
    expect([box.checked, box.disabled]).toEqual([true, true]);
    expect(screen.queryByRole("radiogroup", { name: "Flow while boiling" })).toBeNull();
});

test("a run's highest and lowest liquid pressures, and where it stopped, are in its history", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Hammer", DRAIN);
    await team.fullflowRecord(team.chief, made.id, {
        mode: "transient",
        length: 0.04,
        dt: 0.0001,
        rtol: 1e-6,
        revision: 1,
        details: {
            peaks: [{ part: "n9", name: "MFV inlet", high: 1000 * PSI, high_at: 0.0064, low: 20 * PSI, low_at: 0.01 }],
            stopped: { part: "n9", name: "MFV inlet", at: 0.0101 },
        },
    });
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await userEvent.click(await screen.findByRole("button", { name: "History" }));
    const table = await screen.findByRole("table", { name: "Highest and lowest liquid pressures in run 1" });
    expect(within(table).getByRole("row", { name: /^MFV inlet/ }).textContent).toBe(
        "MFV inlet1000 at 6.4 ms20 at 10 ms",
    );
    expect(screen.getByText(/^Stopped at 10\.1 ms: MFV inlet's liquid fell/)).toBeTruthy();
});

test("a linked channel's start is its test's T0, where this browser's Yorg has one", async () => {
    const team = await Team.create();
    const test = await team.data(team.chief, "Cold flow", "Time (s),PT-ATM (psig)\n-1,0\n0,10\n1,20\n");
    window.localStorage.setItem(`yorg.layout.${test.id}`, JSON.stringify({ t0: 0.25 }));
    onTestFinished(() => window.localStorage.removeItem(`yorg.layout.${test.id}`));
    const made = await team.network(team.chief, "Drain", DRAIN);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const outlet = await screen.findByRole("img", { name: "Atmosphere, Outlet" });
    await userEvent.pointer({ keys: "[MouseLeft]", target: outlet.querySelector("rect")! });
    await userEvent.click(screen.getByRole("button", { name: "Pressure: a value over time" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Link a Yorg channel…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Link a Yorg channel to pressure" }));
    // Grayed out until a test is picked.
    const start = dialog.getByRole("textbox", { name: "The run starts at (s in the test)" }) as HTMLInputElement;
    expect(start.disabled).toBe(true);
    expect((dialog.getByRole("button", { name: "Select from file" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(await dialog.findByRole("button", { name: new RegExp(`^${test.name}`) }));
    await waitFor(() => expect(start.value).toBe("0.25"));
    await userEvent.click(dialog.getByRole("button", { name: "Select from file" }));
    // Times read from T0 there.
    await waitFor(() =>
        expect(document.querySelector(".ff-viewer-read")?.textContent).toBe("Starts at T0 · 12.5 psig"),
    );
});

test("a transient run is written to its Yorg folder as a test, new or over the last, and Run says what keeps it", async () => {
    const team = await Team.create();
    const runs = await team.dataFolder(team.chief, "Runs");
    const made = await team.network(team.chief, "Drain", {
        ...DRAIN,
        run: { mode: "transient", length: 0.05, dt: 0.01, rtol: 1e-6 },
    });
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "Injector, Orifice" });
    // No Yorg path: Run's orange dot, and its options grayed, saying why.
    const run = () => screen.getByRole("button", { name: "Run" }); // a new one once a run is done
    await waitFor(() => expect(run().querySelector(".ff-dot-orange")).toBeTruthy());
    expect(run().querySelector(".ff-dot-red")).toBeNull();
    await userEvent.click(run());
    let menu = within(screen.getByRole("menu", { name: "Run" }));
    expect((menu.getByRole("menuitem", { name: "Run in new Yorg file" }) as HTMLButtonElement).disabled).toBe(true);
    expect(menu.getByText("Yorg path not set")).toBeTruthy();
    await userEvent.click(run());

    // Export > Set Yorg path: a Yorg folder.
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Set Yorg path…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Set Yorg path" }));
    await userEvent.click(await dialog.findByRole("button", { name: "Yorg folder: Datasets" }));
    const chooser = within(await screen.findByRole("dialog", { name: "Yorg folder" }));
    await userEvent.click(chooser.getByRole("button", { name: `${runs.name}: folder` }));
    await userEvent.click(chooser.getByRole("button", { name: `Choose ${runs.name}` }));
    await userEvent.click(dialog.getByRole("button", { name: "Set" }));
    await waitFor(async () => expect((await team.fullflowNetwork(team.chief, made.id)).yorg_folder_id).toBe(runs.id));
    await waitFor(() => expect(run().querySelector(".ff-dot-orange")).toBeNull());

    const inRuns = async () =>
        (await team.datasets(team.chief)).filter((one) => one.folder_id === runs.id && !one.deleted_at);
    await userEvent.click(run());
    menu = within(screen.getByRole("menu", { name: "Run" }));
    await userEvent.click(menu.getByRole("menuitem", { name: "Run in new Yorg file" }));
    await waitFor(async () => expect((await inRuns()).map((one) => one.name)).toEqual([`${made.name} run 1`]), {
        timeout: 60000,
    });
    const first = (await inRuns())[0]!;
    await waitFor(async () =>
        expect((await team.fullflowHistory(team.chief, made.id)).map((one) => one.yorg_dataset_id)).toEqual([first.id]),
    );

    // Over the last: a new test of the same name, the old one deleted in Yorg, and the history's run 1 run again.
    await userEvent.click(run());
    menu = within(screen.getByRole("menu", { name: "Run" }));
    await userEvent.click(menu.getByRole("menuitem", { name: "Overwrite last run file" }));
    await waitFor(
        async () => {
            const now = await inRuns();
            expect(now.map((one) => one.name)).toEqual([`${made.name} run 1`]);
            expect(now[0]!.id).not.toBe(first.id);
        },
        { timeout: 60000 },
    );
    await waitFor(async () => {
        const kept = await team.fullflowHistory(team.chief, made.id);
        expect(kept.map((one) => [one.number, one.overwrites])).toEqual([[1, 1]]);
    });
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    expect(
        within(screen.getByRole("dialog", { name: "Run history" })).getByRole("link", { name: `${made.name} run 1` }),
    ).toBeTruthy();

    // Deleted, once it's asked: out of the history, and its test deleted in Yorg.
    const kept = (await inRuns())[0]!;
    await userEvent.click(screen.getByRole("button", { name: "Delete run 1" }));
    const asked = within(await screen.findByRole("dialog", { name: "Delete run 1?" }));
    expect(
        asked.getByText(`It goes from the history, and its Yorg test, ${kept.name}, is deleted in Yorg.`),
    ).toBeTruthy();
    await userEvent.click(asked.getByRole("button", { name: "Delete" }));
    await waitFor(async () => expect(await team.fullflowHistory(team.chief, made.id)).toEqual([]));
    expect(await inRuns()).toEqual([]);
}, 120000);

test("a part that keeps a run from going has a red dot, on Run too", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "LOX tank, Tank" });
    const run = screen.getByRole("button", { name: "Run" });
    expect(run.querySelector(".ff-dot-red")).toBeTruthy(); // its vent line isn't connected at its outlet
    await userEvent.click(run);
    const menu = within(screen.getByRole("menu", { name: "Run" }));
    expect((menu.getByRole("menuitem", { name: "Overwrite last run file" }) as HTMLButtonElement).disabled).toBe(true);
    expect(menu.getByText(/Underdefined\. Vent line: Not connected at its outlet/)).toBeTruthy();
});

test("Open Yorg puts the network's runs beside it, picks one or two to plot, and the two pick parts out together", async () => {
    const team = await Team.create();
    const runs = await team.dataFolder(team.chief, "Runs");
    const made = await team.network(team.chief, "Drain", {
        ...DRAIN,
        run: { mode: "transient", length: 0.03, dt: 0.01, rtol: 1e-6 },
    });
    await team.fullflowYorgPath(team.chief, made.id, runs.id);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "Injector, Orifice" });
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect((screen.getByRole("menuitem", { name: "Open Yorg" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    // A run over time opens Yorg beside the network, following it as it goes (over the last run, dashed), then at its
    // test once it's kept.
    for (const number of [1, 2]) {
        await userEvent.click(screen.getByRole("button", { name: "Run" }));
        await userEvent.click(screen.getByRole("menuitem", { name: "Run in new Yorg file" }));
        await waitFor(() => expect(split.get()?.live).toBeTruthy());
        expect(split.get()?.runs[0]?.label).toBe(`Run ${number} · running`);
        expect(split.get()?.dataset).toBe(split.get()?.live?.id);
        expect(split.get()?.overlay ?? null).toBe(number === 1 ? null : split.get()?.runs[1]?.dataset);
        await waitFor(async () => expect(await team.fullflowHistory(team.chief, made.id)).toHaveLength(number), {
            timeout: 60000,
        });
        await waitFor(() => expect(split.get()?.live ?? null).toBeNull());
    }
    let yorg = within(await screen.findByRole("region", { name: "Yorg" }));
    let row = within(yorg.getByRole("toolbar", { name: "Runs" }));
    await waitFor(() => expect(row.getByRole("button", { name: "Run 2" }).getAttribute("aria-pressed")).toBe("true"));
    expect(await yorg.findByText(/and Run 1, dashed/)).toBeTruthy();
    expect(row.queryByRole("button", { name: /running/ })).toBeNull();

    // Closed, and opened again: at its last run.
    await userEvent.click(yorg.getByRole("button", { name: "Close Yorg" }));
    const header = within(document.querySelector<HTMLElement>(".ff-toolbar")!);
    await userEvent.click(header.getByRole("button", { name: "Export" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Open Yorg" }));
    yorg = within(await screen.findByRole("region", { name: "Yorg" }));
    row = within(yorg.getByRole("toolbar", { name: "Runs" }));
    expect(row.getByRole("button", { name: "Run 2" }).getAttribute("aria-pressed")).toBe("true");
    expect(await yorg.findByRole("heading", { name: `${made.name} run 2` })).toBeTruthy();
    // Another run; and, shift-clicked, one beside it, dashed.
    await userEvent.click(row.getByRole("button", { name: "Run 1" }));
    expect(await yorg.findByRole("heading", { name: `${made.name} run 1` })).toBeTruthy();
    fireEvent.click(row.getByRole("button", { name: "Run 2" }), { shiftKey: true });
    expect(row.getByRole("button", { name: "Run 1" }).getAttribute("aria-pressed")).toBe("true");
    expect(row.getByRole("button", { name: "Run 2" }).getAttribute("aria-pressed")).toBe("true");
    expect(await yorg.findByText(/and Run 2, dashed/)).toBeTruthy();

    // A part selected picks its channels out in Yorg; a channel clicked there selects its part.
    await userEvent.pointer({
        keys: "[MouseLeft]",
        target: screen.getByRole("img", { name: "Injector, Orifice" }).querySelector("circle")!,
    });
    await waitFor(() => expect(split.get()?.highlight).toContain("Injector · Mass flow"));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(split.get()?.highlight).toEqual([]));
    const name = () => (screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value;
    expect(name()).not.toBe("Injector");
    act(() => split.pick("Injector · Mass flow"));
    await waitFor(() => expect(name()).toBe("Injector"));
    await waitFor(() => expect(split.get()?.highlight).toContain("Injector · Mass flow"));
    // A part deleted: its channels off Yorg's plots.
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(split.get()?.hidden).toContain("Injector · Mass flow"));

    // A run right-clicked in Yorg: Delete, asked first, takes it out of the row, and Yorg plots the other.
    fireEvent.contextMenu(row.getByRole("button", { name: "Run 1" }));
    await userEvent.click(within(screen.getByRole("menu", { name: "Run" })).getByRole("menuitem", { name: "Delete" }));
    await userEvent.click(
        within(await screen.findByRole("dialog", { name: "Delete run 1?" })).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(row.queryByRole("button", { name: "Run 1" })).toBeNull());
    expect(row.getByRole("button", { name: "Run 2" }).getAttribute("aria-pressed")).toBe("true");
    expect((await team.fullflowHistory(team.chief, made.id)).map((one) => one.number)).toEqual([2]);

    await userEvent.click(yorg.getByRole("button", { name: "Close Yorg" }));
    expect(screen.queryByRole("region", { name: "Yorg" })).toBeNull();
}, 120000);

test("User-defined keeps the team's own gases, liquids, and materials, which a network then picks to use", async () => {
    const team = await Team.create();
    const jet = `Jet-A ${team.folder}`;
    renderApp(team.chief, "/fullflow/library");
    expect(await screen.findByRole("heading", { name: "User-defined" })).toBeTruthy();
    const column = (name: string) => within(screen.getByRole("region", { name }));
    // Edges take none yet.
    expect((column("Edges").getByRole("button", { name: "Add +" }) as HTMLButtonElement).disabled).toBe(true);

    // A liquid: saved once each of its values is typed, then shown, with Edit.
    await userEvent.click(column("Liquids").getByRole("button", { name: "Add +" }));
    let dialog = within(screen.getByRole("dialog", { name: "A new liquid" }));
    const save = dialog.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), jet);
    await userEvent.type(dialog.getByRole("textbox", { name: "Density (kg/m³)" }), "804");
    expect(save.disabled).toBe(true);
    await userEvent.type(dialog.getByRole("textbox", { name: "Vapor pressure (Pa)" }), "1200");
    await userEvent.click(save);
    dialog = within(await screen.findByRole("dialog", { name: jet }));
    expect(dialog.getByText("804")).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Edit" }));
    const density = screen.getByRole("textbox", { name: "Density (kg/m³)" });
    await userEvent.clear(density);
    await userEvent.type(density, "810");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    dialog = within(await screen.findByRole("dialog", { name: jet }));
    expect(dialog.getByText("810")).toBeTruthy();
    // Its bulk modulus, which only a network whose liquids compress needs, was left out: it can be given, and taken out.
    // So is its viscosity, which only a line needs.
    expect(dialog.getAllByText("—")).toHaveLength(2);
    for (const [typed, shown, blank] of [
        ["1.4e9", "1400000000", 1],
        ["", "—", 2],
    ] as const) {
        await userEvent.click(dialog.getByRole("button", { name: "Edit" }));
        const stiffness = screen.getByRole("textbox", { name: "Bulk modulus (Pa)" });
        await userEvent.clear(stiffness);
        if (typed) {
            await userEvent.type(stiffness, typed);
        }
        await userEvent.click(screen.getByRole("button", { name: "Save" }));
        dialog = within(await screen.findByRole("dialog", { name: jet }));
        expect(dialog.getAllByText(shown)).toBeTruthy();
        expect(dialog.getAllByText("—")).toHaveLength(blank);
    }
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));

    // A material's conductivity over temperature: + adds a row, and a temperature column beside it.
    const steel = `Steel ${team.folder}`;
    await userEvent.click(column("Materials").getByRole("button", { name: "Add +" }));
    dialog = within(screen.getByRole("dialog", { name: "A new material" }));
    await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), steel);
    for (const [label, value] of [
        ["Density (kg/m³)", "7900"],
        ["Ultimate strength (Pa)", "5e8"],
        ["Yield strength (Pa)", "2e8"],
        ["Cp", "500"],
        ["K", "16"],
    ]) {
        await userEvent.type(dialog.getByRole("textbox", { name: label }), value!);
    }
    await userEvent.click(dialog.getByRole("button", { name: "Add a row to K" }));
    await userEvent.type(dialog.getByRole("textbox", { name: "K: row 1's temperature (K)" }), "300");
    await userEvent.type(dialog.getByRole("textbox", { name: "K: row 2's temperature (K)" }), "600");
    await userEvent.type(dialog.getByRole("textbox", { name: "K: row 2's value" }), "20");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    dialog = within(await screen.findByRole("dialog", { name: steel }));
    expect(dialog.getByText("300 K: 16, 600 K: 20")).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));

    // FullFlow's own, to read.
    await userEvent.click(column("Gases").getByRole("button", { name: "View database" }));
    dialog = within(screen.getByRole("dialog", { name: "FullFlow's gases" }));
    expect(dialog.getByRole("cell", { name: "Helium" })).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));

    // An admin deletes one, for the whole team.
    const argon = `Argon ${team.folder}`;
    await userEvent.click(column("Gases").getByRole("button", { name: "Add +" }));
    dialog = within(screen.getByRole("dialog", { name: "A new gas - assumed ideal" }));
    await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), argon);
    await userEvent.type(dialog.getByRole("textbox", { name: "Gamma" }), "1.67");
    await userEvent.type(dialog.getByRole("textbox", { name: "Molecular weight (kg/kmol)" }), "39.9");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await userEvent.click(
        within(await screen.findByRole("dialog", { name: argon })).getByRole("button", { name: "Close" }),
    );
    await userEvent.click(column("Gases").getByRole("button", { name: `Delete ${argon}` }));
    await userEvent.click(
        within(screen.getByRole("dialog", { name: `Delete ${argon}?` })).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(column("Gases").queryByRole("button", { name: argon })).toBeNull());

    // A network picks it in Properties > Fluids, tagged as the team's; its nodes' lists then offer it.
    const made = await team.network(team.chief, "Feed system", FEED);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    await screen.findByRole("img", { name: "LOX tank, Tank" });
    await userEvent.click(screen.getByRole("button", { name: "Properties" }));
    const properties = within(screen.getByRole("dialog", { name: "Properties" }));
    await userEvent.click(properties.getByRole("tab", { name: "Fluids" }));
    const custom = await properties.findByRole("checkbox", { name: `${jet} [custom]` });
    const liquids = within(properties.getByRole("region", { name: "Liquids" }));
    expect((liquids.getByRole("checkbox", { name: "Oxygen" }) as HTMLInputElement).checked).toBe(true);
    await userEvent.click(custom);
    await userEvent.click(properties.getByRole("tab", { name: "Materials" }));
    await userEvent.click(properties.getByRole("checkbox", { name: `${steel} [custom]` }));
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as {
            fluids: string[];
            materials: string[];
        };
        expect(saved.fluids).toHaveLength(3);
        expect(saved.fluids.at(-1)).toMatch(/^user:\d+$/);
        expect(saved.materials).toHaveLength(1);
    });
});

test("a network made of a Piper diagram keeps its parts linked, marked when Piper changes them; Piper marks them", async () => {
    const team = await Team.create();
    const { coldFlow } = await import("../src/piper/sim/examples");
    const diagram = await team.diagram(team.chief, "Cold flow", coldFlow());
    const user = userEvent.setup();
    renderApp(team.chief, "/fullflow");
    await user.click(await screen.findByRole("button", { name: "From Piper diagram" }));
    const picker = within(await screen.findByRole("dialog", { name: "Piper diagram" }));
    await user.click(await picker.findByRole("button", { name: new RegExp(`^${diagram.name}`) }));
    const dialog = within(screen.getByRole("dialog", { name: "New network from a Piper diagram" }));
    await user.click(dialog.getByRole("button", { name: "Make it" }));

    // Every part the model has, each linked: a blue dot, and the Piper part's symbol over it.
    const valve = await screen.findByRole("img", { name: "MOV-01, Valve" }, { timeout: 5000 });
    expect(screen.getByRole("img", { name: "INJ, Orifice" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "TK-1, Tank" })).toBeTruthy();
    expect(valve.querySelector(".ff-link-dot.ff-link-linked")).toBeTruthy();
    await userEvent.pointer({ keys: "[MouseLeft]", target: valve.querySelector("circle")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.getByText(diagram.name).closest(".ff-piper-link")?.textContent).toMatch(
        /Linked to its Piper part/,
    );

    // Changed here: gray, with Revert to link, which puts it back.
    const cda = inspector.getByRole("textbox", { name: /CdA/ });
    await user.clear(cda);
    await user.type(cda, "1{Enter}");
    await waitFor(() => expect(valve.querySelector(".ff-link-edited")).toBeTruthy());
    await user.click(inspector.getByRole("button", { name: "Revert to link" }));
    await waitFor(() => expect(valve.querySelector(".ff-link-linked")).toBeTruthy());

    // Piper's saved with the injector changed: marked as the page comes back into view, and refreshed from Import.
    const read = await team.piperDiagram(team.chief, diagram.id);
    await team.editDiagram(team.chief, diagram.id);
    const injector = read.read.parts.find((one) => one.tag === "INJ")!;
    await team.saveDrawing(
        team.chief,
        diagram.id,
        {
            ...read.read,
            parts: read.read.parts.map((one) =>
                one.id === injector.id ? { ...one, sim: { as: "", settings: { cda: 6e-5 } } } : one,
            ),
        },
        read.version,
    );
    fireEvent.focus(window);
    const orifice = screen.getByRole("img", { name: "INJ, Orifice" });
    // Piper's symbol is in the edge's circle, in place of its own.
    expect(orifice.querySelector(".ff-piper-symbol svg")).toBeTruthy();
    expect(orifice.querySelector(".ff-glyph")).toBeNull();
    await waitFor(() => expect(orifice.querySelector(".ff-link-changed")).toBeTruthy(), { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Import, changed in Piper" }));
    const menu = within(screen.getByRole("menu", { name: "Import" }));
    const row = menu.getByRole("menuitem", { name: diagram.name });
    expect(row.querySelector(".ff-link-changed")).toBeTruthy();
    expect(row.title).toMatch(/1 changed in Piper/);
    await user.click(row);
    const beside = within(screen.getByRole("menu", { name: diagram.name }));
    expect(beside.getAllByRole("menuitem").map((one) => one.textContent)).toEqual([
        "Show",
        "Add all parts",
        "Refresh",
        "Disconnect",
    ]);
    await user.click(beside.getByRole("menuitem", { name: "Refresh" }));
    await waitFor(() => expect(orifice.querySelector(".ff-link-linked")).toBeTruthy());

    // Piper marks the parts a network was made of.
    renderApp(team.chief, `/piper/diagrams/${diagram.id}`);
    await waitFor(() => expect(document.querySelector(`[data-fullflow="${injector.id}"]`)).toBeTruthy(), {
        timeout: 5000,
    });
});

test("Piper opens beside a network on its left, and its parts drag in, with the lines between them", async () => {
    const team = await Team.create();
    const { coldFlow } = await import("../src/piper/sim/examples");
    const diagram = await team.diagram(team.chief, "Cold flow", coldFlow());
    const made = await team.network(team.chief, "Feed system");
    const user = userEvent.setup();
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const network = await screen.findByRole("application", { name: "Network" });
    await waitFor(() =>
        expect((screen.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(false),
    );
    await user.click(screen.getByRole("button", { name: "Import" }));
    const connect = within(screen.getByRole("menu", { name: "Import" })).getByRole("menuitem", { name: /Connect/ });
    await waitFor(() => expect((connect as HTMLButtonElement).disabled).toBe(false));
    await user.click(connect);
    const picker = within(await screen.findByRole("dialog", { name: "Piper diagram" }));
    await user.click(await picker.findByRole("button", { name: new RegExp(`^${diagram.name}`) }));
    await user.click(
        within(screen.getByRole("dialog", { name: "Connect Piper diagram" })).getByRole("button", { name: "Connect" }),
    );

    // Piper, on the left: a valve lifted with the right button, and let go on the network.
    const piper = within(await screen.findByRole("region", { name: "Piper" }));
    const drawing = await piper.findByRole("application", { name: "Drawing" });
    const lift = (tag: string, to: { clientX: number; clientY: number }) => {
        const pointer = { pointerId: 1, button: 2 };
        fireEvent.pointerDown(within(drawing).getByRole("button", { name: tag }), {
            ...pointer,
            clientX: 50,
            clientY: 50,
        });
        fireEvent.pointerMove(drawing, { ...pointer, ...to });
        expect(piper.getByText("1 item to FullFlow")).toBeTruthy();
        fireEvent.pointerUp(drawing, { ...pointer, ...to });
        fireEvent.contextMenu(drawing, to); // Windows asks for the menu as the button's let go: not after a drag
        expect(screen.queryByRole("menu", { name: /Right-click menu/ })).toBeNull();
    };
    // Let go anywhere but on the network (which jsdom draws as a point, at 0, 0), nothing comes of it.
    lift("MOV-01", { clientX: 500, clientY: 90 });
    expect(within(network).queryByRole("img", { name: "MOV-01, Valve" })).toBeNull();
    lift("MOV-01", { clientX: 0, clientY: 0 });
    // The valve, and the nodes it goes between, linked.
    const valve = await screen.findByRole("img", { name: "MOV-01, Valve" });
    expect(valve.querySelector(".ff-link-linked")).toBeTruthy();
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as {
            nodes: unknown[];
            edges: unknown[];
            piper: { diagram: number }[];
        };
        expect([saved.nodes.length, saved.edges.length]).toEqual([2, 1]);
        expect(saved.piper.map((one) => one.diagram)).toEqual([diagram.id]);
    });

    // Add to FullFlow, in the right-click menu, the same without a drag: the orifice after it joins the node already
    // there. (A Mac asks for the menu as the button goes down: it opens once it's let go.)
    const injector = within(drawing).getByRole("button", { name: "INJ" });
    const still = { pointerId: 1, button: 2, clientX: 50, clientY: 50 };
    fireEvent.pointerDown(injector, still);
    fireEvent.contextMenu(injector, still);
    expect(screen.queryByRole("menu", { name: /Right-click menu/ })).toBeNull();
    fireEvent.pointerUp(drawing, still);
    await user.click(
        within(screen.getByRole("menu", { name: /Right-click menu/ })).getByRole("menuitem", {
            name: "Add to FullFlow",
        }),
    );
    expect(await screen.findByRole("img", { name: "INJ, Orifice" })).toBeTruthy();
    await waitFor(async () => {
        const saved = (await team.fullflowNetwork(team.chief, made.id)).network as { nodes: unknown[] };
        expect(saved.nodes).toHaveLength(3);
    });

    // The keys are for the side last used: Delete takes out the network's part, not Piper's.
    fireEvent.pointerDown(valve.querySelector("circle")!, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(network, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(within(network).queryByRole("img", { name: "MOV-01, Valve" })).toBeNull();
    expect(within(drawing).getByRole("button", { name: "MOV-01" })).toBeTruthy();
    // And in Piper, looked at, it does nothing to the network's: what's selected there stays.
    fireEvent.pointerDown(within(network).getByRole("img", { name: "INJ, Orifice" }).querySelector("circle")!, {
        pointerId: 1,
        button: 0,
        clientX: 0,
        clientY: 0,
    });
    fireEvent.pointerUp(network, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerDown(drawing, { pointerId: 1, button: 0, clientX: 900, clientY: 900 });
    fireEvent.pointerUp(drawing, { pointerId: 1, button: 0, clientX: 900, clientY: 900 });
    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(within(network).getByRole("img", { name: "INJ, Orifice" })).toBeTruthy();

    await user.click(piper.getByRole("button", { name: "Close Piper" }));
    expect(screen.queryByRole("region", { name: "Piper" })).toBeNull();
});

test("with nothing selected, the inspector says how to start, and a new network's Import comes first", async () => {
    const team = await Team.create();
    const made = await team.network(team.chief, "Feed system");
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    expect(
        await screen.findByRole("heading", { name: "Welcome to FullFlow, YJSP's fluid network software!" }),
    ).toBeTruthy();
    expect(screen.getByText("Powered by YVP & FullFlow 5.0.1.")).toBeTruthy();
    const where = document.querySelector(".ff-where")!;
    expect(where.querySelector("button, a")!.textContent).toBe("Import");
});
