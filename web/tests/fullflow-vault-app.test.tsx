import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { addPart, emptyNetwork } from "../src/fullflow/network";
import type { Mesh } from "../src/vault/caliper/format";
import { renderApp, Team } from "./team";

// A FullFlow solid linked to a Vault file, through the app: picked, its dot, refreshed, broken, and seen from Vault.

beforeAll(async () => {
    await Promise.all([import("../src/fullflow/Editor"), import("../src/vault/caliper/solid")]);
});

const fixture = (name: string) =>
    readFile(resolve(import.meta.dirname, "../../server/tests/fixtures/solidworks", name));

/** What SolidWorks says a part or assembly weighs. */
const massOf = (mass: number, volume: number, materials: string[]) => ({
    mass,
    volume,
    area: 0.01,
    density: mass / volume,
    center: [0, 0, 0],
    inertia: [1e-6, 0, 0, 0, 2e-6, 0, 0, 0, 3e-6],
    inertia_at_origin: [1e-6, 0, 0, 0, 2e-6, 0, 0, 0, 3e-6],
    principal_moments: [1e-6, 2e-6, 3e-6],
    principal_axes: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    materials,
});

/** One corner of a cube: a closed body, 10 mm a side. */
const CORNERS = [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10];
const CORNER: Mesh = {
    positions: new Float32Array(CORNERS),
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
    bodies: [{ name: "Fin", solid: true, color: [0.5, 0.5, 0.5], opacity: 1, faces: [{ first: 0, count: 4 }] }],
};

/** A network of one solid, open, with the solid picked. */
async function open(team: Team, name = "Feed system") {
    const { network } = addPart(emptyNetwork(), { domain: "thermal", place: "interior" }, { x: 0, y: 0 });
    const made = await team.network(team.chief, name, network);
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const solid = await screen.findByRole("img", { name: /^Node 1/ }, { timeout: 5000 });
    await userEvent.pointer({ keys: "[MouseLeft]", target: solid.querySelector("rect")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    await waitFor(() => expect(inspector.getByRole("button", { name: "Mass: link a Vault file" })).toBeTruthy());
    expect(inspector.getByRole("button", { name: "Material: link a Vault file" })).toBeTruthy();
    expect(inspector.queryByRole("button", { name: "Link Vault file…" })).toBeNull();
    const value = (label: string) => (inspector.getByRole("textbox", { name: label }) as HTMLInputElement).value;
    const material = () => {
        const select = inspector.getByRole("combobox", { name: "Material" }) as HTMLSelectElement;
        return select.options[select.selectedIndex]!.textContent;
    };
    const saved = async () => ((await team.fullflowNetwork(team.chief, made.id)).network as typeof network).nodes[0]!;
    return { made, solid, inspector, value, material, saved };
}

/** Link the picked solid to a file, by name; what the dialog said of it. */
async function link(
    inspector: ReturnType<typeof within>,
    file: string,
    via: "Mass" | "Material" = "Mass",
    alreadyPicked?: string,
): Promise<string> {
    await userEvent.click(inspector.getByRole("button", { name: `${via}: link a Vault file` }));
    const dialog = within(screen.getByRole("dialog", { name: "Link Node 1 to a Vault file" }));
    if (alreadyPicked !== undefined) {
        expect(await dialog.findByRole("button", { name: `File: ${alreadyPicked}` })).toBeTruthy();
        await userEvent.click(dialog.getByRole("button", { name: `File: ${alreadyPicked}` }));
    }
    const search = await dialog.findByRole("searchbox", { name: "Find a file" });
    await userEvent.clear(search);
    await userEvent.type(search, file);
    await userEvent.click(await dialog.findByRole("button", { name: new RegExp(`^${file}`) }));
    const gives = await dialog.findByLabelText("What it gives", {}, { timeout: 10000 });
    const said = gives.parentElement!.textContent!;
    await userEvent.click(dialog.getByRole("button", { name: "Link" }));
    return said;
}

test("a solid linked to a part takes its mass and material, and is marked as either side changes", async () => {
    const team = await Team.create();
    const [fin] = await team.checkin(team.chief, { "CAD/Solid fin.SLDPRT": "fin" });
    await team.model(team.chief, fin!, { mesh: CORNER, mass: massOf(1.5, 1.5 / 2700, ["6061-T6 (SS)"]) });
    const { made, solid, inspector, value, material, saved } = await open(team);
    expect(await link(inspector, "Solid fin.SLDPRT")).toMatch(/Aluminum 6061 \(6061-T6 \(SS\) in Vault\)/);

    await waitFor(() => expect(solid.querySelector(".ff-link-dot.ff-link-linked")).toBeTruthy());
    expect(Number(value("Mass (lbm)"))).toBeCloseTo(1.5 / 0.45359237, 3);
    await waitFor(() => expect(material()).toBe("Aluminum 6061"));
    expect(inspector.getByRole("link", { name: "Solid fin.SLDPRT" }).getAttribute("href")).toBe(
        `/vault/file/${fin!.id}`,
    );
    expect(inspector.getByRole("link", { name: "Open Solid fin.SLDPRT in Vault" }).getAttribute("href")).toBe(
        `/vault/file/${fin!.id}`,
    );
    await waitFor(async () =>
        expect(await saved()).toMatchObject({
            settings: { mass: 1.5, material: "material:Aluminum 6061" },
            vault: { file: fin!.id, version: 1, estimated: false },
        }),
    );

    // Changed here: gray, and Revert to link takes Vault's again.
    const mass = inspector.getByRole("textbox", { name: "Mass (lbm)" });
    await userEvent.clear(mass);
    await userEvent.type(mass, "9{Enter}");
    await waitFor(() => expect(solid.querySelector(".ff-link-edited")).toBeTruthy());
    await userEvent.click(inspector.getByRole("button", { name: "Revert to link" }));
    await waitFor(() => expect(solid.querySelector(".ff-link-linked")).toBeTruthy());

    // A new version: marked as the page comes back into view, and refreshed from Import.
    await team.checkout(team.chief, "CAD/Solid fin.SLDPRT", "TEST-PC");
    const [newer] = await team.checkin(team.chief, { "CAD/Solid fin.SLDPRT": "fin, thicker" });
    await team.model(team.chief, newer!, { mesh: CORNER, mass: massOf(2, 2 / 2700, ["6061-T6 (SS)"]) });
    fireEvent.focus(window);
    await waitFor(() => expect(solid.querySelector(".ff-link-changed")).toBeTruthy(), { timeout: 5000 });
    await userEvent.click(screen.getByRole("button", { name: "Import, changed in Vault" }));
    const row = within(screen.getByRole("menu", { name: "Import" })).getByRole("menuitem", {
        name: "Solid fin.SLDPRT",
    });
    expect(row.querySelector(".ff-link-changed")).toBeTruthy();
    await userEvent.click(row);
    const beside = within(screen.getByRole("menu", { name: "Solid fin.SLDPRT" }));
    expect(beside.getAllByRole("menuitem").map((one) => one.textContent)).toEqual([
        "Open in Vault",
        "Refresh",
        "Unlink",
    ]);
    await userEvent.click(beside.getByRole("menuitem", { name: "Refresh" }));
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(solid.querySelector(".ff-link-linked")).toBeTruthy());
    await waitFor(async () => expect(await saved()).toMatchObject({ settings: { mass: 2 }, vault: { version: 2 } }));

    // Its page in Vault lists the network; in the trash, the link's broken, and what it gave stays.
    renderApp(team.chief, `/vault/file/${fin!.id}`);
    const uses = within(await screen.findByRole("region", { name: "Used in FullFlow" }, { timeout: 5000 }));
    expect(uses.getByRole("link").getAttribute("href")).toBe(`/fullflow/networks/${made.id}`);
    expect(uses.getByText(": Node 1")).toBeTruthy();
    await team.trash(team.chief, "CAD/Solid fin.SLDPRT");
    fireEvent.focus(window);
    await waitFor(() => expect(solid.querySelector(".ff-link-broken")).toBeTruthy(), { timeout: 5000 });
    expect((await saved()).settings.mass).toBe(2);
});

test("a part with no material gives its volume; its mass is worked out once one's picked", async () => {
    const team = await Team.create();
    const [plain] = await team.checkin(team.chief, { "CAD/Solid plain.SLDPRT": "plain" });
    await team.model(team.chief, plain!, { mesh: CORNER, mass: massOf(0.2, 2e-4, []) });
    const { solid, inspector, value, material, saved } = await open(team);
    expect(await link(inspector, "Solid plain.SLDPRT")).toMatch(/no material in Vault/);
    await waitFor(() => expect(solid.querySelector(".ff-link-linked")).toBeTruthy());
    expect(value("Volume (L)")).toBe("0.2");
    expect(value("Mass (lbm)")).toBe("");
    expect(material()).toBe("Pick materials in Properties first");
    expect(await inspector.findByTitle(/no material in Vault, so its mass isn't known/)).toBeTruthy();
    await waitFor(async () => expect((await saved()).settings).toEqual({ volume: 2e-4 }));
});

test("a part Vault for SolidWorks never weighed gives an estimate, and says so", async () => {
    const team = await Team.create();
    await team.checkin(team.chief, { "CAD/Solid block.SLDPRT": await fixture("Block-6061.SLDPRT") });
    const { inspector, material, saved } = await open(team);
    expect(await link(inspector, "Solid block.SLDPRT")).toMatch(/\(estimated\)/);
    await waitFor(() => expect(material()).toBe("Aluminum 6061"));
    expect(inspector.getByTitle(/mass is Vault's estimate from its 3D shape/)).toBeTruthy();
    // 2 x 3 x 1 in of 6061, at 2700 kg/m³.
    await waitFor(async () => expect((await saved()).settings.mass).toBeCloseTo(6 * 0.0254 ** 3 * 2700, 4));
});

test("an assembly gives its mass and no material; one with a part of no material gives neither", async () => {
    const team = await Team.create();
    const [fin, bare] = await team.checkin(team.chief, {
        "CAD/Solid rib.SLDPRT": "fin",
        "CAD/Solid bare.SLDPRT": "bare",
    });
    await team.model(team.chief, fin!, { mesh: CORNER, mass: massOf(1, 1 / 2700, ["6061-T6 (SS)"]) });
    await team.model(team.chief, bare!, { mesh: CORNER, mass: massOf(1, 1e-3, []) });
    const [good, wet] = await team.checkin(
        team.chief,
        { "CAD/Solid good.SLDASM": "good", "CAD/Solid wet.SLDASM": "wet" },
        {
            refs: {
                "CAD/Solid good.SLDASM": ["CAD/Solid rib.SLDPRT"],
                "CAD/Solid wet.SLDASM": ["CAD/Solid bare.SLDPRT"],
            },
        },
    );
    const holding = (file: typeof fin) => [
        {
            name: `${file!.name}-1`,
            path: file!.path,
            configuration: "Default",
            transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
        },
    ];
    await team.model(team.chief, good!, { components: holding(fin), mass: massOf(1, 1 / 2700, ["6061-T6 (SS)"]) });
    await team.model(team.chief, wet!, { components: holding(bare), mass: massOf(1, 1e-3, []) });
    const { inspector, value, saved } = await open(team);
    await link(inspector, "Solid good.SLDASM");
    expect(await inspector.findByTitle(/An assembly's material isn't filled in/)).toBeTruthy();
    await waitFor(async () => expect((await saved()).settings).toEqual({ mass: 1 }));
    // Unlinked, what it gave stays; another linked in its place via Material (starting at the last file used), that
    // goes, as this one can't give a mass of its own.
    await userEvent.click(inspector.getByRole("button", { name: "Unlink" }));
    expect(value("Mass (lbm)")).not.toBe("");
    expect(await link(inspector, "Solid wet.SLDASM", "Material", "Solid good.SLDASM")).toMatch(/weighs those as water/);
    await waitFor(async () => expect(await saved()).toMatchObject({ settings: {}, vault: { file: wet!.id } }));
    expect((await saved()).settings).toEqual({});
});

test("a material FullFlow doesn't have is added to User-defined from the link, and taken", async () => {
    const team = await Team.create();
    const name = "PTFE (general)";
    await team.checkin(team.chief, { "CAD/Solid seal.SLDPRT": await fixture("Block-PTFE.SLDPRT") });
    const { solid, inspector, material, saved } = await open(team);
    await link(inspector, "Solid seal.SLDPRT");
    expect(await inspector.findByTitle(/which FullFlow's materials don't include/)).toBeTruthy();
    expect(material()).toBe("Pick materials in Properties first");
    await userEvent.click(inspector.getByRole("button", { name: `Add ${name} to User-defined…` }));
    const dialog = within(await screen.findByRole("dialog"));
    expect((dialog.getByRole("textbox", { name: /Name/ }) as HTMLInputElement).value).toBe(name);
    const typed = (label: string | RegExp) => dialog.getByRole("textbox", { name: label }) as HTMLInputElement;
    expect(typed("Density (kg/m³)").value).toBe("2320");
    // What Vault doesn't know of it is typed.
    for (const [label, value] of [
        [/^Ultimate/, "9e8"],
        [/^Yield/, "8e8"],
        ["Cp", "560"],
        ["K", "7"],
    ] as const) {
        await userEvent.type(typed(label), value);
    }
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(material()).toContain(name), { timeout: 5000 });
    expect(solid.querySelector(".ff-link-linked")).toBeTruthy();
    expect(inspector.queryByTitle(/which FullFlow's materials don't include/)).toBeNull();
    await waitFor(async () =>
        expect((await saved()).settings).toMatchObject({ material: expect.stringMatching(/^user:/) }),
    );
});
