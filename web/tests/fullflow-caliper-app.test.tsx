import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { changedSince, measuredAt, wantsOf } from "../src/fullflow/caliper";
import {
    addPart,
    emptyNetwork,
    partById,
    readNetwork,
    setMeasuredIn,
    setSetting,
    type FromCaliper,
} from "../src/fullflow/network";
import type { Mesh } from "../src/vault/caliper/format";
import { renderApp, Team } from "./team";

// A FullFlow field filled in from Caliper, through the app: the file picked, Caliper beside the network, the reading
// clicked, and its dot as the value and the file change. jsdom draws no 3D, so what's clicked in the view isn't here
// (caliper-space.test.ts and caliper-geometry.test.ts have what comes of it): a part's volume needs no click in it.

beforeAll(async () => {
    await Promise.all([import("../src/fullflow/Editor"), import("../src/vault/caliper/Beside")]);
});

const CORNER: Mesh = {
    positions: new Float32Array([0, 0, 0, 30, 0, 0, 0, 30, 0, 0, 0, 30]),
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
    bodies: [{ name: "Fin", solid: true, color: [0.5, 0.5, 0.5], opacity: 1, faces: [{ first: 0, count: 4 }] }],
};
const VOLUME = 0.03 ** 3 / 6; // m³

const FROM: FromCaliper = {
    file: 3,
    name: "Fin.SLDPRT",
    version: 2,
    configuration: "Default",
    what: "Plane, area",
    value: 0.25,
    about: false,
    at: "2026-12-28T00:00:00Z",
    sources: [
        { file: 3, version: 2 },
        { file: 9, version: 5 },
    ],
};

test("a measured value is marked while it's what was measured, and its file as it was", () => {
    const made = addPart(emptyNetwork(), { domain: "thermal", place: "edge" }, { x: 0, y: 0 });
    const filled = setMeasuredIn(made.network, made.id, "area", FROM);
    const part = partById(filled, made.id)!;
    expect(part.settings.area).toBe(0.25);
    expect(measuredAt(part, "area")).toEqual(FROM);
    expect(partById(readNetwork(JSON.parse(JSON.stringify(filled))), made.id)!.caliper).toEqual({ area: FROM });
    // Typed over, it's nobody's; so is it typed back.
    const typed = setSetting(filled, made.id, "area", 0.3);
    expect(measuredAt(partById(setSetting(typed, made.id, "area", 0.25), made.id)!, "area")).toBeNull();

    // Changed: any file it was on is newer, or in the trash. One that can't be seen says nothing.
    const at = (...versions: [number, number | null][]) => changedSince(FROM, new Map(versions));
    expect(at([3, 2], [9, 5])).toBe(false);
    expect(at([3, 3], [9, 5])).toBe(true);
    expect(at([3, 2], [9, 6])).toBe(true);
    expect(at([3, null], [9, 5])).toBe(true);
    expect(at([9, 5])).toBe(false);
    expect(changedSince(FROM, null)).toBe(false);
});

test("sizes on a drawing can be measured, not what only shares their units", () => {
    const edge = addPart(emptyNetwork(), { domain: "fluid", place: "edge" }, { x: 0, y: 0 });
    const part = partById(edge.network, edge.id)!;
    expect(wantsOf(part, "diameter", "diameter")).toBe("diameter");
    expect(wantsOf(part, "bore", "diameter")).toBe("diameter");
    expect(wantsOf(part, "cda", "area")).toBeNull();
    expect(wantsOf(part, "rated_head", "length")).toBeNull();
    expect(wantsOf(part, "roughness", "roughness")).toBeNull();
    const node = (domain: "fluid" | "thermal") => {
        const made = addPart(emptyNetwork(), { domain, place: "interior" }, { x: 0, y: 0 });
        return wantsOf(partById(made.network, made.id)!, "volume", "volume");
    };
    expect(node("fluid")).toBe("space");
    expect(node("thermal")).toBe("volume");
});

test("a solid's volume is taken from Caliper, and its dot goes gray once the file changes", async () => {
    const team = await Team.create();
    const [fin] = await team.checkin(team.chief, { "CAD/Measured fin.SLDPRT": "fin" });
    await team.model(team.chief, fin!, { mesh: CORNER });
    const { network } = addPart(emptyNetwork(), { domain: "thermal", place: "interior" }, { x: 0, y: 0 });
    const made = await team.network(team.chief, "Measured", network);
    const saved = async () => ((await team.fullflowNetwork(team.chief, made.id)).network as typeof network).nodes[0]!;
    renderApp(team.chief, `/fullflow/networks/${made.id}`);
    const solid = await screen.findByRole("img", { name: /^Node 1/ }, { timeout: 5000 });
    await userEvent.pointer({ keys: "[MouseLeft]", target: solid.querySelector("rect")! });
    const inspector = within(screen.getByRole("region", { name: "Inspector" }));
    const measure = "Volume: take a measurement from Caliper";
    await userEvent.click(await inspector.findByRole("button", { name: measure }, { timeout: 5000 }));

    // The file, then Caliper beside the network.
    const dialog = () => within(screen.getByRole("dialog", { name: "Take a measurement from Caliper" }));
    await userEvent.type(await dialog().findByRole("searchbox", { name: "Find a file" }), "Measured fin");
    await userEvent.click(await dialog().findByRole("button", { name: /^Measured fin/ }));
    await waitFor(() => expect(dialog().getByRole("button", { name: "Measure" }).hasAttribute("disabled")).toBe(false));
    await userEvent.click(dialog().getByRole("button", { name: "Measure" }));
    const beside = within(await screen.findByRole("region", { name: "Caliper" }));
    await userEvent.click(await beside.findByRole("button", { name: /^The whole part/ }, { timeout: 10000 }));

    // Filled in, and Caliper gone.
    await waitFor(() => expect(screen.queryByRole("region", { name: "Caliper" })).toBeNull());
    const dot = await inspector.findByRole("img", { name: "Measured in Caliper" });
    expect(dot.title).toMatch(/Measured fin\.SLDPRT v1/);
    const box = inspector.getByRole("textbox", { name: "Volume (L)" }) as HTMLInputElement;
    expect(Number(box.value)).toBeCloseTo(VOLUME * 1000, 6);
    await waitFor(async () => {
        const node = await saved();
        expect(node.settings.volume).toBeCloseTo(VOLUME, 9);
        expect(node.caliper.volume).toMatchObject({ file: fin!.id, version: 1, about: true });
    });

    // A new version: gray, the value as it was, and nothing to refresh.
    await team.checkout(team.chief, "CAD/Measured fin.SLDPRT", "TEST-PC");
    await team.checkin(team.chief, { "CAD/Measured fin.SLDPRT": "fin, thicker" });
    fireEvent.focus(window);
    const gray = await inspector.findByRole("img", { name: /changed since/ }, { timeout: 5000 });
    expect(gray.classList).toContain("ff-link-edited");
    expect(Number(box.value)).toBeCloseTo(VOLUME * 1000, 6);
    expect(inspector.queryByRole("button", { name: "Refresh" })).toBeNull();

    // Measured again, it starts at the file it was on.
    await userEvent.click(inspector.getByRole("button", { name: measure }));
    expect(await dialog().findByRole("button", { name: "File: Measured fin.SLDPRT" })).toBeTruthy();
    await userEvent.click(dialog().getByRole("button", { name: "Cancel" }));

    // Typed over: no dot.
    await userEvent.clear(box);
    await userEvent.type(box, "5{Enter}");
    await waitFor(() => expect(inspector.queryByRole("img", { name: /Measured in Caliper/ })).toBeNull());
    await waitFor(async () => expect((await saved()).caliper).toEqual({}));
});
