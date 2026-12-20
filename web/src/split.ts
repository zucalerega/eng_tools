import { useSyncExternalStore } from "react";

// The split screen: one app beside another, put together by App.tsx: FullFlow's network on the left, Yorg's plots of
// its runs on the right; or Piper's diagram on the left, FullFlow's network on the right (piperSplit), its parts
// dragged across, as plain data: which diagram, and which of its parts and lines (PIPER_DRAG). One at a time. The apps don't import each other (CLAUDE.md), so they talk through this, in plain data: the
// left says what's plotted and what's picked out, the right says which run is chosen, which channel was clicked, and
// which run someone asked to delete (the left asks them, and deletes it).

/** One of the left side's runs, as the right shows it: a test in Yorg. */
export interface SplitRun {
    label: string; // "Run 3"
    dataset: number;
}

/** The left side's run going, as it comes, for the right to plot as it goes: its channels' values so far, at times (in
 * their units, null for none), as a dataset of its own (id: negative, no test's). version: which update this is. */
export interface SplitLive {
    id: number;
    name: string;
    version: number;
    times: number[];
    columns: { name: string; unit: string; values: (number | null)[] }[];
}

export interface YorgSplit {
    key: string; // whose plots these are ("fullflow-12"): the layout's kept for it, from run to run
    runs: SplitRun[]; // the last first
    dataset: number; // the run plotted
    overlay: number | null; // another run beside it, dashed
    highlight: string[]; // channels picked out, by name (the rest drawn faint)
    hidden: string[]; // channels taken off the plots, by name (a part deleted on the left)
    live?: SplitLive | null; // the run going, plotted as dataset live.id
    starter?: SplitPlot[]; // the plots to start with, when there are none kept for the left side yet
}

/** A plot the left side starts its plots with: its title, and its channels, by name. A channel named "… (measured)"
 * is what a test measured, drawn dashed, in the color of the channel it's named for. */
export interface SplitPlot {
    title: string;
    channels: string[];
}

type Listener = () => void;

let state: YorgSplit | null = null;
const listeners = new Set<Listener>();
const pickers = new Set<(channel: string | null) => void>();
const deleters = new Set<(dataset: number) => void>();

function set(next: YorgSplit | null) {
    state = next;
    listeners.forEach((listener) => listener());
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((one, i) => one === b[i]);

export const split = {
    get: (): YorgSplit | null => state,
    open: (next: YorgSplit) => {
        piperSplit.close();
        set(next);
    },
    close: () => set(null),
    /** What's plotted or picked out changed (left as it is when nothing did, so nothing draws again). */
    update(change: Partial<YorgSplit>) {
        if (!state) {
            return;
        }
        const next = { ...state, ...change };
        const unchanged =
            next.key === state.key &&
            next.dataset === state.dataset &&
            next.overlay === state.overlay &&
            same(next.highlight, state.highlight) &&
            same(next.hidden, state.hidden) &&
            (next.live?.version ?? null) === (state.live?.version ?? null) &&
            same(
                next.runs.map((one) => `${one.dataset}:${one.label}`),
                state.runs.map((one) => `${one.dataset}:${one.label}`),
            );
        if (!unchanged) {
            set(next);
        }
    },
    subscribe(listener: Listener): () => void {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
    /** The right side's click on a channel (null: on none), for the left to pick out what it's of. */
    pick(channel: string | null) {
        pickers.forEach((picker) => picker(channel));
    },
    onPick(picker: (channel: string | null) => void): () => void {
        pickers.add(picker);
        return () => pickers.delete(picker);
    },
    /** The right side's ask to delete one of the left's runs, by its dataset: the left confirms, and deletes it. */
    askDelete(dataset: number) {
        deleters.forEach((deleter) => deleter(dataset));
    },
    onDelete(deleter: (dataset: number) => void): () => void {
        deleters.add(deleter);
        return () => deleters.delete(deleter);
    },
};

/** The split screen's state, as it changes: null while it's closed. */
export function useSplit(): YorgSplit | null {
    return useSyncExternalStore(split.subscribe, split.get, split.get);
}

// --- Piper beside FullFlow --------------------------------------------------------------------------------------

/** Piper's diagram beside FullFlow's network: whose (the network's key, "fullflow-12"), and which diagram. */
export interface PiperSplit {
    key: string;
    diagram: number;
}

/** What a drag from Piper carries (as JSON, under PIPER_DRAG): its diagram, and its parts' and lines' ids. */
export interface PiperSent {
    diagram: number;
    ids: string[];
}

export const PIPER_DRAG = "application/x-yjsp-piper";

let piperState: PiperSplit | null = null;
const piperListeners = new Set<Listener>();
const senders = new Set<(sent: PiperSent) => void>();
const savers = new Set<(diagram: number) => void>();

function setPiper(next: PiperSplit | null) {
    piperState = next;
    piperListeners.forEach((listener) => listener());
}

export const piperSplit = {
    get: (): PiperSplit | null => piperState,
    open(next: PiperSplit) {
        set(null); // Yorg's beside it closes
        setPiper(next);
    },
    close: () => setPiper(null),
    subscribe(listener: Listener): () => void {
        piperListeners.add(listener);
        return () => piperListeners.delete(listener);
    },
    /** Piper's parts sent across without a drag (its Add to FullFlow button): the right side places them. */
    send(sent: PiperSent) {
        senders.forEach((sender) => sender(sent));
    },
    onSend(sender: (sent: PiperSent) => void): () => void {
        senders.add(sender);
        return () => senders.delete(sender);
    },
    /** Piper saved the diagram: the right side reads it again, to mark what changed. */
    saved(diagram: number) {
        savers.forEach((saver) => saver(diagram));
    },
    onSaved(saver: (diagram: number) => void): () => void {
        savers.add(saver);
        return () => savers.delete(saver);
    },
};

/** Piper beside FullFlow, as it changes: null while it's closed. */
export function usePiperSplit(): PiperSplit | null {
    return useSyncExternalStore(piperSplit.subscribe, piperSplit.get, piperSplit.get);
}
