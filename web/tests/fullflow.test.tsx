import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, test } from "vitest";
import { renderApp, Team } from "./team";

// FullFlow, through the app: for admins while it's built, on the site's own page and in the switcher only for them.

// FullFlow's pages load when one's first opened (src/fullflow/index.tsx): loaded here first, not while a test waits.
beforeAll(async () => {
    await Promise.all([import("../src/fullflow/Home"), import("../src/fullflow/Help")]);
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
    expect(await screen.findByRole("heading", { name: "FullFlow" })).toBeTruthy();
    expect(await screen.findByText(/^The server simulates with FullFlow \d+\.\d+\.\d+\.$/)).toBeTruthy();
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
