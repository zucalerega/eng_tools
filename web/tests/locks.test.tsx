import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { dialogClosed, renderApp, Team } from "./team";

test("your check-outs are checked in together from Checked out", async () => {
    // Someone no other test signs in as, so only their check-outs are theirs.
    const team = await Team.create();
    const quinn = await team.member("Quinn");
    const [valve, seat] = await team.checkin(team.chief, {
        "Valve/Valve.SLDPRT": "valve v1",
        "Valve/Seat.STEP": "seat v1",
    });
    await team.checkin(team.chief, { "Fins/Fin.SLDPRT": "fin v1" });
    await team.checkout(quinn, "Valve/Valve.SLDPRT", "web");
    await team.checkout(quinn, "Valve/Seat.STEP", "web");
    await team.checkout(team.chief, "Fins/Fin.SLDPRT", "CHIEF-PC");

    renderApp(quinn, "/vault/locks");
    // Only your own check-outs can be picked.
    await screen.findByText(team.path("Valve/Valve.SLDPRT"));
    expect(screen.queryByRole("checkbox", { name: `Select ${team.path("Fins/Fin.SLDPRT")}` })).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all of yours" }));
    const bar = within(screen.getByRole("toolbar", { name: "Selected" }));
    expect(bar.getByText("2 selected")).toBeTruthy();
    await userEvent.click(bar.getByRole("button", { name: "Check in…" }));

    const dialog = within(screen.getByRole("dialog"));
    const confirm = dialog.getByRole("button", { name: "Check in" }) as HTMLButtonElement;
    fireEvent.change(dialog.getByLabelText(`New ${team.path("Valve/Valve.SLDPRT")}`), {
        target: { files: [new File(["valve v2"], "Valve.SLDPRT")] },
    });
    await dialog.findByText(/It becomes v2 of Valve.SLDPRT/);
    expect(confirm.disabled).toBe(true); // the seat's new version isn't picked yet
    fireEvent.change(dialog.getByLabelText(`New ${team.path("Valve/Seat.STEP")}`), {
        target: { files: [new File(["seat v1"], "Seat.STEP")] },
    });
    await dialog.findByText(/It's the same as v1/);
    await userEvent.type(dialog.getByRole("textbox", { name: /What changed/ }), "thicker seat");
    await userEvent.click(confirm);
    await dialogClosed();

    const [checkedIn, unchanged] = [await team.file(valve!.id), await team.file(seat!.id)];
    expect([checkedIn.version, checkedIn.checked_out]).toEqual([2, null]);
    expect([unchanged.version, unchanged.checked_out]).toEqual([1, null]);
    await waitFor(() => expect(screen.queryByText(team.path("Valve/Valve.SLDPRT"))).toBeNull());
    expect(screen.queryByRole("toolbar", { name: "Selected" })).toBeNull();
});

test("check-outs on a computer are undone together, but checked in there", async () => {
    const team = await Team.create();
    const rowan = await team.member("Rowan");
    const [valve, seat] = await team.checkin(team.chief, { "Valve.SLDPRT": "valve", "Seat.SLDPRT": "seat" });
    await team.checkout(rowan, "Valve.SLDPRT", "ROWAN-PC");
    await team.checkout(rowan, "Seat.SLDPRT", "web");

    renderApp(rowan, "/vault/locks");
    await userEvent.click(await screen.findByRole("checkbox", { name: `Select ${team.path("Valve.SLDPRT")}` }));
    await userEvent.click(screen.getByRole("checkbox", { name: `Select ${team.path("Seat.SLDPRT")}` }));
    const bar = within(screen.getByRole("toolbar", { name: "Selected" }));
    const checkIn = bar.getByRole("button", { name: "Check in…" }) as HTMLButtonElement;
    expect(checkIn.disabled).toBe(true);
    expect(checkIn.title).toBe("Check in what's checked out on ROWAN-PC from SolidWorks there");
    expect(bar.getByText(/check in what.s checked out on ROWAN-PC from SolidWorks there/)).toBeTruthy();

    await userEvent.click(bar.getByRole("button", { name: "Undo 2 check-outs" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/Changes you made on ROWAN-PC stay there/)).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: "Undo check-out" }));
    await dialogClosed();
    expect((await team.file(valve!.id)).checked_out).toBeNull();
    expect((await team.file(seat!.id)).checked_out).toBeNull();
    await waitFor(() => expect(screen.queryByText(team.path("Seat.SLDPRT"))).toBeNull());
});
