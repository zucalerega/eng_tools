import { useEffect, useLayoutEffect, useRef } from "react";
import { placeMenuAt } from "../components";
import { copied, type Commands } from "./commands";
import type { Point } from "./drawing";

// The menu a right-click on the drawing opens, at the pointer: for what was right-clicked (and what's selected with
// it), or, on nothing, for the drawing. What can't be done there is grayed out: Copy with nothing under the pointer,
// Paste with nothing copied. A drawing only looked at has only what doesn't change it. Beside FullFlow, Add to FullFlow
// comes first.

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? "⌘" : "Ctrl+";
const DELETE = MAC ? "⌫" : "Del";

export interface ContextMenuProps {
    commands: Commands;
    at: { left: number; top: number }; // the pointer, in the window
    point: Point; // the pointer, on the drawing: where Paste puts what's copied
    items: number; // how many parts and lines it's for: 0 on nothing
    parts: boolean; // whether any of them is a part (what turns, flips, and goes to the front)
    readOnly: boolean;
    onSend: (() => void) | null; // beside FullFlow: what's selected added to its network
    close(): void;
}

export function ContextMenu(props: ContextMenuProps) {
    const menu = useRef<HTMLDivElement>(null);
    const { commands, at, close } = props;
    useLayoutEffect(() => {
        if (menu.current) {
            placeMenuAt(menu.current, at.left, at.top);
        }
    }, [at]);
    useEffect(() => {
        // Closed by a click anywhere else, the wheel, the window losing focus, or Escape (which doesn't also clear
        // the selection, as it would with no menu open: the editor's keys skip a key that's been taken).
        const away = (event: Event) => {
            if (!(event.target instanceof Node && menu.current?.contains(event.target))) {
                close();
            }
        };
        const key = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                close();
            }
        };
        document.addEventListener("mousedown", away, true);
        document.addEventListener("wheel", away, true);
        document.addEventListener("keydown", key, true);
        window.addEventListener("blur", close);
        window.addEventListener("resize", close);
        return () => {
            document.removeEventListener("mousedown", away, true);
            document.removeEventListener("wheel", away, true);
            document.removeEventListener("keydown", key, true);
            window.removeEventListener("blur", close);
            window.removeEventListener("resize", close);
        };
    }, [close]);
    const some = props.items > 0;
    const pasteable = copied() !== null;
    const what = props.items === 0 ? "the drawing" : props.items === 1 ? "1 item" : `${props.items} items`;

    /** One of the menu's items: its name, its key (lighter and smaller, on the right), grayed out if it can't be. */
    const item = (name: string, run: () => void, can: boolean, hint?: string, danger = false) => (
        <button
            type="button"
            className={`menu-item${danger ? " piper-menu-danger" : ""}`}
            role="menuitem"
            disabled={!can}
            onClick={() => {
                close();
                run();
            }}
        >
            <span>{name}</span>
            {hint && (
                <kbd className="piper-menu-hint" aria-hidden="true">
                    {hint}
                </kbd>
            )}
        </button>
    );
    const copy = () => {
        const text = commands.copy();
        // Onto the clipboard too, so Ctrl+V and other tabs paste it: a click lets the page write it, never read it.
        if (text) {
            navigator.clipboard?.writeText(text).catch(() => undefined);
        }
    };
    const cut = () => {
        const text = commands.cut();
        if (text) {
            navigator.clipboard?.writeText(text).catch(() => undefined);
        }
    };

    return (
        <div
            className="menu piper-menu"
            role="menu"
            aria-label={`Right-click menu: ${what}`}
            ref={menu}
            onContextMenu={(event) => event.preventDefault()}
        >
            {props.onSend && (
                <>
                    {item("Add to FullFlow", props.onSend, some)}
                    <hr />
                </>
            )}
            {props.readOnly ? (
                <>
                    {item("Copy", copy, some, `${MOD}C`)}
                    <hr />
                    {item("Zoom to", () => commands.zoomToSelection(), some)}
                    {item("Fit all", () => commands.fit(), true, "0")}
                    {item("Select all", () => commands.selectAll(), true, `${MOD}A`)}
                </>
            ) : (
                <>
                    {item("Cut", cut, some, `${MOD}X`)}
                    {item("Copy", copy, some, `${MOD}C`)}
                    {item("Paste", () => commands.pasteAt(props.point), pasteable, `${MOD}V`)}
                    {item("Duplicate", () => commands.duplicate(), some, `${MOD}D`)}
                    <hr />
                    {item("Rotate", () => commands.turn(true), props.parts, "R")}
                    {item("Flip", () => commands.flip(), props.parts, "F")}
                    {item("Bring to front", () => commands.bringToFront(), props.parts, "]")}
                    {item("Send to back", () => commands.sendToBack(), props.parts, "[")}
                    <hr />
                    {item("Zoom to", () => commands.zoomToSelection(), some)}
                    {item("Fit all", () => commands.fit(), true, "0")}
                    {item("Select all", () => commands.selectAll(), true, `${MOD}A`)}
                    <hr />
                    {item("Delete", () => commands.remove(), some, DELETE, true)}
                </>
            )}
        </div>
    );
}
