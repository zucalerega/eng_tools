import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "./router";

// A compact circular "?" help button with a floating popover, shared across menus, submenus, dialogs, and panels.
// Clicking it never closes a parent dropdown or dialog, Escape closes only the popover, and it auto-flips/clamps
// inside the viewport.

const EDGE = 8;
const GAP = 6;
const openClosers = new Set<() => void>();

function placePopover(popover: HTMLElement, anchor: HTMLElement): void {
    popover.style.maxHeight = "";
    const from = anchor.getBoundingClientRect();
    const { width, height } = popover.getBoundingClientRect();
    const left = Math.max(EDGE, Math.min(from.right - width, window.innerWidth - EDGE - width));
    const below = window.innerHeight - EDGE - (from.bottom + GAP);
    const above = from.top - GAP - EDGE;
    const goAbove = height > below && above > below;
    const room = goAbove ? above : below;
    const top = goAbove ? Math.max(EDGE, from.top - GAP - Math.min(height, room)) : from.bottom + GAP;
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
    if (height > room) {
        popover.style.maxHeight = `${Math.max(room, 96)}px`;
    }
}

export function MenuHelp({
    label,
    title,
    bullets,
    moreTo,
    className,
}: {
    label: string;
    title?: string;
    bullets: readonly ReactNode[];
    moreTo?: string;
    className?: string;
}) {
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const popRef = useRef<HTMLDivElement>(null);

    // Stop native bubble mousedown on the button and popover so document-level bubble listeners
    // (such as usePopover) don't treat clicks here as "outside" and close the parent menu.
    useEffect(() => {
        const button = buttonRef.current;
        if (!button) {
            return;
        }
        const stop = (event: MouseEvent) => event.stopPropagation();
        button.addEventListener("mousedown", stop);
        return () => button.removeEventListener("mousedown", stop);
    }, []);

    useEffect(() => {
        if (!open) {
            return;
        }
        const pop = popRef.current;
        const stop = (event: MouseEvent) => event.stopPropagation();
        pop?.addEventListener("mousedown", stop);

        const close = () => setOpen(false);
        openClosers.add(close);

        const onDown = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (target && (buttonRef.current?.contains(target) || popRef.current?.contains(target))) {
                return;
            }
            setOpen(false);
        };
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                buttonRef.current?.focus();
            }
        };
        document.addEventListener("mousedown", onDown, true);
        window.addEventListener("keydown", onKey, true);
        return () => {
            pop?.removeEventListener("mousedown", stop);
            openClosers.delete(close);
            document.removeEventListener("mousedown", onDown, true);
            window.removeEventListener("keydown", onKey, true);
        };
    }, [open]);

    useLayoutEffect(() => {
        if (!open || !buttonRef.current || !popRef.current) {
            return;
        }
        const place = () => {
            if (buttonRef.current && popRef.current) {
                placePopover(popRef.current, buttonRef.current);
            }
        };
        place();
        window.addEventListener("resize", place);
        document.addEventListener("scroll", place, true);
        return () => {
            window.removeEventListener("resize", place);
            document.removeEventListener("scroll", place, true);
        };
    }, [open, title, bullets, moreTo]);

    const name = `Help: ${label}`;
    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                className={`menu-help-button${className ? ` ${className}` : ""}`}
                data-menu-help=""
                aria-label={name}
                title={name}
                aria-expanded={open}
                onClick={(event) => {
                    event.stopPropagation();
                    if (!open) {
                        for (const other of [...openClosers]) {
                            other();
                        }
                    }
                    setOpen((now) => !now);
                }}
            >
                ?
            </button>
            {open &&
                createPortal(
                    <div
                        ref={popRef}
                        className="menu-help-pop"
                        data-menu-help=""
                        role="dialog"
                        aria-label={`Help: ${title ?? label}`}
                    >
                        {title && <p className="menu-help-title">{title}</p>}
                        <ul className="menu-help-list">
                            {bullets.map((bullet, index) => (
                                <li key={index}>{bullet}</li>
                            ))}
                        </ul>
                        {moreTo && (
                            <Link to={moreTo} className="menu-help-more" onClick={() => setOpen(false)}>
                                More in Help →
                            </Link>
                        )}
                    </div>,
                    document.body,
                )}
        </>
    );
}
