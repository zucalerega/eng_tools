import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { clockText, frameCount, frameTime, RATES, SIZES, SPEEDS } from "../src/yorg/video";
import { renderApp, Team } from "./team";

// Export > Video: the plots played from the start of the time in view, at 0.1× to 2×, with the time from T0 in the
// corner. jsdom can't encode video (it has no WebCodecs), so the frames and the file are checked in a browser; here,
// what the dialog offers, and the arithmetic behind it.

const HOTFIRE = ["Time (s),PT-OX-01 (psi)", ...Array.from({ length: 50 }, (_, i) => [i / 100, 300 + i].join(","))].join(
    "\n",
);

test("speeds go from 0.1× to 2× in tenths, and sizes and frame rates no higher than 1080p at 30 fps", () => {
    expect(SPEEDS).toHaveLength(20);
    expect(SPEEDS[0]).toBe(0.1);
    expect(SPEEDS[9]).toBe(1);
    expect(SPEEDS[19]).toBe(2);
    expect(SPEEDS.map((speed) => speed.toFixed(1))).toEqual(
        Array.from({ length: 20 }, (_, i) => ((i + 1) / 10).toFixed(1)),
    );
    expect(Math.max(...SIZES.map((size) => size.height))).toBe(1080);
    expect(SIZES.every((size) => size.width % 2 === 0 && size.height % 2 === 0)).toBe(true);
    expect(Math.max(...RATES)).toBe(30);
});

test("a video has a frame at the start of the view and every frame after, to its end", () => {
    // 10 s at 1×, 30 fps: 10 s of video, 301 frames; at 2×, half; at 0.5×, twice.
    expect(frameCount([10, 20], 1, 30)).toBe(301);
    expect(frameCount([10, 20], 2, 30)).toBe(151);
    expect(frameCount([10, 20], 0.5, 30)).toBe(601);
    expect(frameCount([10, 10], 1, 30)).toBe(1);
    expect(frameTime([10, 20], 1, 30, 0)).toBe(10);
    expect(frameTime([10, 20], 2, 30, 15)).toBe(11);
    expect(frameTime([10, 20], 0.5, 30, 600)).toBe(20);
    expect(frameTime([10, 20], 1, 30, 1000)).toBe(20); // never past the view
});

test("the clock says the time from T0, or from the start without one", () => {
    expect(clockText(-2, true)).toBe("T−2.00 s");
    expect(clockText(0, true)).toBe("T+0.00 s");
    expect(clockText(-0.001, true)).toBe("T+0.00 s");
    expect(clockText(12.345, true)).toBe("T+12.35 s");
    expect(clockText(12.5, false)).toBe("t = 12.50 s");
    expect(clockText(-0, false)).toBe("t = 0.00 s");
});

test("Export > Video offers how it plays, its speed, size, and frame rate, and says how long it'll be", async () => {
    const team = await Team.create();
    const data = await team.data(team.chief, "Video", HOTFIRE);
    const user = userEvent.setup();
    renderApp(team.chief, `/yorg/datasets/${data.id}`);
    const channels = within(await screen.findByRole("complementary", { name: "Channels" }));
    await user.click(await channels.findByRole("button", { name: /PT-OX-01/ }));
    await screen.findByRole("group", { name: "Plot 1: channels" });
    await user.click(screen.getByRole("button", { name: "T0" }));
    await user.click(screen.getByRole("menuitem", { name: "Set T0 at the start of the window" }));

    await user.click(screen.getByRole("button", { name: "Export" }));
    await user.click(screen.getByRole("menuitem", { name: "Video of the plots (MP4)…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Export a video of the plots" }));
    expect((dialog.getByLabelText("The channels draw in as time passes") as HTMLInputElement).checked).toBe(true);
    await user.click(dialog.getByLabelText("The channels are whole, and a cursor sweeps across them"));
    expect((dialog.getByLabelText("The channels draw in as time passes") as HTMLInputElement).checked).toBe(false);

    const speed = dialog.getByLabelText("Speed") as HTMLSelectElement;
    expect([...speed.options].map((option) => option.textContent)).toEqual(
        SPEEDS.map((one) => `${one.toFixed(1)}×${one === 1 ? " (real time)" : ""}`),
    );
    expect(speed.value).toBe("1");
    expect([...(dialog.getByLabelText("Size") as HTMLSelectElement).options].map((one) => one.text)).toEqual([
        "1080p",
        "720p",
        "480p",
        "360p",
    ]);
    expect([...(dialog.getByLabelText("Frame rate") as HTMLSelectElement).options].map((one) => one.text)).toEqual([
        "30 fps",
        "24 fps",
        "15 fps",
        "10 fps",
    ]);

    // From T0 over the 0.49 s in view: at 1×, 15 frames; at 0.5×, twice as long.
    expect(
        dialog.getByText(/From T0 to T\+0\.49 s, the time in view: .* video of 15 frames, with the time from T0/),
    ).toBeTruthy();
    await user.selectOptions(speed, "0.5");
    expect(dialog.getByText(/video of 30 frames/)).toBeTruthy();

    // jsdom can't encode video: it says so, and won't start.
    expect(await dialog.findByText(/This browser can't make MP4 video at this size/)).toBeTruthy();
    expect((dialog.getByRole("button", { name: "Make the video" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
