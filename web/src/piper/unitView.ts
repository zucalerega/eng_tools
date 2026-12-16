import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { Document } from "./drawing";
import { readSetup, sameSetup, STANDARD_SETUP, type UnitSetup } from "../diagram/units";

// A diagram has the unit setup it was saved with, and anyone looking can set another for themselves: kept in their
// browser, by diagram, and changing nothing in the diagram. What's shown and exported (a PDF, a CSV) is the one they
// see; saving the diagram's own is a change, made by someone editing it.

const key = (diagram: number | string): string => `piper.units.${diagram}`;
const CHANGED = "piper-units";

/** The setup someone's set for a diagram, if they have. Storage can be unavailable or hold anything: both are none. */
export function readView(diagram: number | string): UnitSetup | null {
    try {
        const text = window.localStorage.getItem(key(diagram));
        return text ? (readSetup(JSON.parse(text)) ?? null) : null;
    } catch {
        return null;
    }
}

function writeView(diagram: number | string, setup: UnitSetup | null): void {
    try {
        if (setup) {
            window.localStorage.setItem(key(diagram), JSON.stringify(setup));
        } else {
            window.localStorage.removeItem(key(diagram));
        }
    } catch {
        // A browser that keeps nothing: the view lasts as long as the page.
    }
    window.dispatchEvent(new Event(CHANGED));
}

const subscribe = (listener: () => void): (() => void) => {
    window.addEventListener(CHANGED, listener);
    window.addEventListener("storage", listener); // another tab (the parts page) set it
    return () => {
        window.removeEventListener(CHANGED, listener);
        window.removeEventListener("storage", listener);
    };
};

/** A document shown in a setup: what pageOf, and so everything drawn, listed, and exported, takes its units from. */
export const withUnits = (document: Document, setup: UnitSetup): Document => ({ ...document, units: setup });

export interface UnitView {
    setup: UnitSetup; // what's shown: the one set for the viewer, else the diagram's
    own: UnitSetup | null; // the viewer's, if it's set
    choose: (setup: UnitSetup) => void;
    reset: () => void;
}

/** The units a diagram is shown in to this viewer, and how they change them. */
export function useUnitView(diagram: number | string, saved: UnitSetup | undefined): UnitView {
    // The setup is kept as text, so that what's read is the same value each time (a snapshot has to be).
    const text = useSyncExternalStore(
        subscribe,
        () => window.localStorage?.getItem?.(key(diagram)) ?? "",
        () => "",
    );
    // Read again only when the text changes: a new object each render would be a change to whoever depends on it.
    const own = useMemo((): UnitSetup | null => {
        try {
            return text ? (readSetup(JSON.parse(text)) ?? null) : null;
        } catch {
            return null;
        }
    }, [text]);
    const base = saved ?? STANDARD_SETUP;
    // Saying what the diagram's already is isn't a setting of their own.
    const choose = useCallback(
        (setup: UnitSetup) => writeView(diagram, sameSetup(setup, base) ? null : setup),
        [diagram, base],
    );
    const reset = useCallback(() => writeView(diagram, null), [diagram]);
    return { setup: own ?? base, own, choose, reset };
}
