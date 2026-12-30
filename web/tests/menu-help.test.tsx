import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { Dialog, usePopover } from "../src/components";
import { MenuHelp } from "../src/MenuHelp";

function DropdownWithHelp() {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    return (
        <div className="popover" ref={within}>
            <button type="button" onClick={() => setOpen(!open)}>
                Open menu
            </button>
            {open && (
                <div className="menu" role="menu" aria-label="Sample menu">
                    <div className="menu-top-row">
                        <button type="button" role="menuitem" className="menu-item">
                            First item
                        </button>
                        <MenuHelp
                            label="Sample menu"
                            title="Sample help"
                            bullets={["First bullet.", "Second bullet."]}
                            moreTo="/fullflow/help"
                        />
                    </div>
                </div>
            )}
            <button type="button">Outside</button>
        </div>
    );
}

test("clicking ? inside a dropdown opens its popover without closing the dropdown, and Escape closes only the popover", async () => {
    const user = userEvent.setup();
    render(<DropdownWithHelp />);

    await user.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByRole("menu", { name: "Sample menu" })).toBeTruthy();

    const helpButton = screen.getByRole("button", { name: "Help: Sample menu" });
    await user.click(helpButton);

    expect(screen.getByRole("menu", { name: "Sample menu" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Help: Sample help" })).toBeTruthy();
    expect(screen.getByText("First bullet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "More in Help →" }).getAttribute("href")).toBe("/fullflow/help");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Help: Sample help" })).toBeNull();
    expect(screen.getByRole("menu", { name: "Sample menu" })).toBeTruthy();

    await user.click(helpButton);
    expect(screen.getByRole("dialog", { name: "Help: Sample help" })).toBeTruthy();
    await user.click(helpButton);
    expect(screen.queryByRole("dialog", { name: "Help: Sample help" })).toBeNull();
    expect(screen.getByRole("menu", { name: "Sample menu" })).toBeTruthy();
});

test("clicking outside closes the help popover, and Escape inside a Dialog closes only the popover", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
        <>
            <Dialog
                title="Example dialog"
                onCancel={onCancel}
                help={<MenuHelp label="Example dialog" bullets={["Dialog help bullet."]} />}
            >
                <p>Body</p>
            </Dialog>
            <button type="button">Elsewhere</button>
        </>,
    );

    const helpButton = screen.getByRole("button", { name: "Help: Example dialog" });
    await user.click(helpButton);
    expect(screen.getByRole("dialog", { name: "Example dialog" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Help: Example dialog" })).toBeTruthy();
    expect(screen.getByText("Dialog help bullet.")).toBeTruthy();

    await user.keyboard("{Escape}");
    expect(screen.queryByText("Dialog help bullet.")).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();

    await user.click(helpButton);
    expect(screen.getByText("Dialog help bullet.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByText("Dialog help bullet.")).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
});
