import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { renderApp, Team } from "./team";

// FullFlow, through the app: for admins while it's built, on the site's own page and in the switcher only for them.

// FullFlow's pages load when one's first opened (src/fullflow/index.tsx): loaded here first, not while a test waits.
beforeAll(async () => {
    await Promise.all([
        import("../src/fullflow/Networks"),
        import("../src/fullflow/Editor"),
        import("../src/fullflow/Help"),
    ]);
});

test("FullFlow is a fifth app for admins: on the site's own page and in the switcher", async () => {
    const team = await Team.create();
    renderApp(team.chief, "/");
    const home = within(await screen.findByRole("main"));
    const card = await home.findByRole("link", { name: /^FullFlow/ });
    expect(card.getAttribute("href")).toBe("/fullflow");
    const switcher = screen.getByRole("navigation", { name: "Apps" });
    expect(switcher.textContent).toBe("Vault·Yorg·Piper·Buildflow·FullFlow");

    await userEvent.click(card);
    expect(await screen.findByRole("heading", { name: "Networks" })).toBeTruthy();
    expect(await screen.findByText(/The server simulates with FullFlow \d+\.\d+\.\d+\.$/)).toBeTruthy();
    expect(document.title).toBe("FullFlow");
    const apps = within(switcher);
    expect(apps.getByRole("link", { name: "FullFlow" }).getAttribute("aria-current")).toBe("page");
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual(["Networks", "Help"]);

    await userEvent.click(nav.getByRole("link", { name: "Help" }));
    expect(await screen.findByRole("heading", { name: "What's coming" })).toBeTruthy();
});

test("anyone else doesn't see FullFlow, and is told it's for admins", async () => {
    const team = await Team.create();
    const member = await team.member("Reader");
    renderApp(member, "/");
    const home = within(await screen.findByRole("main"));
    expect(home.queryByRole("link", { name: /^FullFlow/ })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Apps" }).textContent).toBe("Vault·Yorg·Piper·Buildflow");
});

test("FullFlow's address, for anyone else, says it's for admins", async () => {
    const team = await Team.create();
    renderApp(await team.member("Reader"), "/fullflow");
    expect(await screen.findByText("FullFlow is for admins, while it's being built.")).toBeTruthy();
    expect(within(screen.getByRole("navigation", { name: "Main" })).queryAllByRole("link")).toEqual([]);
});

const FEED = {
    format: 1,
    nodes: [
        { id: "p1", type: "tank", name: "LOX tank", x: 0, y: 0, settings: { fluid: "Oxygen" }, links: {} },
        { id: "p2", type: "outlet", name: "Chamber", x: 300, y: 0, settings: {}, links: {} },
    ],
    edges: [
        { id: "p3", type: "valve", name: "LOX MOV", x: 150, y: 0, settings: {}, links: {}, source: "p1", target: "p2" },
        {
            id: "p4",
            type: "line",
            name: "Vent line",
            x: 150,
            y: 120,
            settings: {},
            links: {},
            source: "p1",
            target: null,
        },
    ],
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
    // The parts library has the catalog's parts.
    const library = within(screen.getByRole("region", { name: "Parts" }));
    expect(library.getByRole("button", { name: "Regulator" })).toBeTruthy();
    expect(await screen.findByRole("status")).toBeTruthy();

    // Selected (by the inspector, as a click on the canvas does): its settings, in the network's units.
    const vent = screen.getByRole("img", { name: "Vent line, Line" });
    expect(vent.querySelector(".ff-problem")).toBeTruthy(); // not connected at its outlet
    await userEvent.pointer({ keys: "[MouseLeft]", target: vent.querySelector("rect")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    expect(inspector.getByText("Not connected at its outlet")).toBeTruthy();
    expect((inspector.getByRole("combobox", { name: "To" }) as HTMLSelectElement).value).toBe("");
    await userEvent.selectOptions(inspector.getByRole("combobox", { name: "To" }), "Chamber");
    const length = inspector.getByRole("textbox", { name: "Length (in)" }) as HTMLInputElement;
    expect(length.value).toBe("39.3701"); // a meter, in inches
    await userEvent.clear(length);
    await userEvent.type(length, "24{Enter}");
    // Saved a moment later, in SI.
    await waitFor(async () => {
        const saved = await team.fullflowNetwork(team.chief, made.id);
        const line = (saved.network as typeof FEED).edges.find((edge) => edge.id === "p4")!;
        expect(line.target).toBe("p2");
        expect(line.settings).toEqual({ length: 0.6096 });
    });
    expect(vent.querySelector(".ff-problem")).toBeNull();

    // A name another part has is refused, as FullFlow would.
    const name = inspector.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "LOX MOV{Enter}");
    expect(inspector.getByText(/Another part is called LOX MOV/)).toBeTruthy();
});

test("someone else's network being edited is only looked at", async () => {
    const team = await Team.create();
    const ada = await team.admin("Ada");
    const made = await team.network(team.chief, "Feed system", FEED);
    await team.editNetwork(ada, made.id);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    expect(await screen.findByText(/Ada is editing this network/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Regulator" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Take over" })).toBeTruthy();
});
