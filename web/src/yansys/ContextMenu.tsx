import { useEffect, useLayoutEffect, useRef } from "react";
import { placeMenuAt } from "../components";
import { isSuppressibleKind, readClip, type CopiedItem, type Kind } from "./model";

// The menu a right-click on the outline opens, at the pointer, styled like Piper's and FullFlow's: Copy, Paste,
// Duplicate, Suppress/Unsuppress (for mesh controls, supports, and loads), and Delete (red). Right-clicking a section
// heading offers Paste when something of that kind is copied. View-only analyses show only Copy.

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = MAC ? "⌘" : "Ctrl+";
export const DELETE_KEY = MAC ? "⌫" : "Del";

const COPIED_KEY = "yansys.copied";
let memoryClip: CopiedItem | null = null;

/** Keep the last copied outline item so Paste knows synchronously whether it's available, across tabs too. */
export function rememberClip(clip: CopiedItem): string {
    memoryClip = clip;
    const text = JSON.stringify(clip);
    try {
        window.localStorage.setItem(COPIED_KEY, text);
    } catch {
        // Storage may be full or disabled; the in-memory copy still lets this tab paste.
    }
    return text;
}

/** What was last copied from an analysis outline, if anything. */
export function copiedClip(): CopiedItem | null {
    try {
        const stored = readClip(window.localStorage.getItem(COPIED_KEY) ?? "");
        if (stored) return stored;
    } catch {
        // Ignore storage errors and fall back to memory.
    }
    return memoryClip;
}

export type OutlineMenuTarget =
    | { target: "item"; kind: Kind; id: string; name: string; suppressed: boolean }
    | { target: "section"; kind: Kind; label: string };

export interface OutlineMenuState {
    at: { left: number; top: number };
    on: OutlineMenuTarget;
}

export interface OutlineMenuProps {
    menu: OutlineMenuState;
    readOnly: boolean;
    onCopy(): void;
    onPaste(): void;
    onDuplicate(): void;
    onSuppress(): void;
    onDelete(): void;
    close(): void;
}

export function OutlineContextMenu({
    menu,
    readOnly,
    onCopy,
    onPaste,
    onDuplicate,
    onSuppress,
    onDelete,
    close,
}: OutlineMenuProps) {
    const element = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (element.current) {
            placeMenuAt(element.current, menu.at.left, menu.at.top);
        }
    }, [menu.at]);
    useEffect(() => {
        // Closed by a click outside, the wheel, Escape (handled here so nothing else reacts), blur, or resize.
        const away = (event: Event) => {
            if (!(event.target instanceof Node && element.current?.contains(event.target))) {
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

    const { on } = menu;
    const clip = copiedClip();
    const canPaste = !readOnly && clip !== null && (on.target === "item" || clip.kind === on.kind);
    const what = on.target === "item" ? on.name : on.label;

    /** One of the menu's items: its name, its shortcut hint on the right, grayed out when unavailable. */
    const item = (name: string, run: () => void, can: boolean, hint?: string, danger = false) => (
        <button
            type="button"
            className={`menu-item${danger ? " yy-menu-danger" : ""}`}
            role="menuitem"
            disabled={!can}
            onClick={() => {
                close();
                run();
            }}
        >
            <span>{name}</span>
            {hint && (
                <kbd className="yy-menu-hint" aria-hidden="true">
                    {hint}
                </kbd>
            )}
        </button>
    );

    return (
        <div
            className="menu yy-menu"
            role="menu"
            aria-label={`Right-click menu: ${what}`}
            ref={element}
            onContextMenu={(event) => event.preventDefault()}
        >
            {on.target === "section" ? (
                item("Paste", onPaste, canPaste, `${MOD}V`)
            ) : readOnly ? (
                item("Copy", onCopy, true, `${MOD}C`)
            ) : (
                <>
                    {item("Copy", onCopy, true, `${MOD}C`)}
                    {item("Paste", onPaste, canPaste, `${MOD}V`)}
                    {item("Duplicate", onDuplicate, true, `${MOD}D`)}
                    {isSuppressibleKind(on.kind) && (
                        <>
                            <hr />
                            {item(on.suppressed ? "Unsuppress" : "Suppress", onSuppress, true)}
                        </>
                    )}
                    <hr />
                    {item("Delete", onDelete, true, DELETE_KEY, true)}
                </>
            )}
        </div>
    );
}
