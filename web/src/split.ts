import { useSyncExternalStore } from "react";

// The split screen: one app beside another, put together by App.tsx: FullFlow's network on the left, Yorg's plots of
// its runs on the right; or Piper's diagram on the left, FullFlow's network on the right (piperSplit), its parts
// dragged across, as plain data: which diagram, and which of its parts and lines; or Caliper on the right, to measure
// for one of the network's fields (caliperSplit). One at a time. The apps don't import
// each other (CLAUDE.md), so they talk through this, in plain data: the left says what's plotted and what's picked out,
// the right says which run is chosen, which channel was clicked, and which run someone asked to delete (the left asks
// them, and deletes it).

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
        caliperSplit.close();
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

// --- whose keys they are ----------------------------------------------------------------------------------------

// Two editors side by side both have keys (Delete, R, Ctrl+C): they're for the side last clicked or typed in.
let used: Element | null = null; // its pane (SplitFrame.tsx)

export const paneKeys = {
    /** What's in this pane was just used: the keys are its editor's. */
    take(element: Element | null) {
        used = element?.closest(".split-pane") ?? null;
    },
    /** Whether the keys are for the editor an element's in: alone on the page, or on the side last used (before either
     * has been, the page's own). */
    mine(element: Element | null): boolean {
        const pane = element?.closest(".split-pane");
        const panes = pane?.parentElement?.querySelectorAll(":scope > .split-pane");
        if (!pane || !panes || panes.length < 2) {
            return true;
        }
        return used && [...panes].includes(used) ? used === pane : pane.classList.contains("split-page");
    },
};

// --- Piper beside FullFlow --------------------------------------------------------------------------------------

/** Piper's diagram beside FullFlow's network: whose (the network's key, "fullflow-12"), and which diagram. */
export interface PiperSplit {
    key: string;
    diagram: number;
    /** Opened from the diagram, by its FullFlow button: the network's side asks to connect it (by its name), once,
     * unless it's connected already. */
    connect?: { name: string };
}

/** What Piper sends across: its diagram, and its parts' and lines' ids. */
export interface PiperSent {
    diagram: number;
    ids: string[];
}

let piperState: PiperSplit | null = null;
const piperListeners = new Set<Listener>();
const senders = new Set<(sent: PiperSent) => void>();
const droppers = new Set<(sent: PiperSent, at: { x: number; y: number }) => void>();
const savers = new Set<(diagram: number) => void>();

function setPiper(next: PiperSplit | null) {
    piperState = next;
    piperListeners.forEach((listener) => listener());
}

export const piperSplit = {
    get: (): PiperSplit | null => piperState,
    open(next: PiperSplit) {
        set(null); // Yorg's beside it closes
        caliperSplit.close();
        setPiper(next);
    },
    close: () => setPiper(null),
    /** The ask to connect the diagram answered, one way or the other: not asked again. */
    answered() {
        if (piperState?.connect) {
            setPiper({ key: piperState.key, diagram: piperState.diagram });
        }
    },
    subscribe(listener: Listener): () => void {
        piperListeners.add(listener);
        return () => piperListeners.delete(listener);
    },
    /** Piper's parts dragged with the right mouse button and let go at a point in the window: the right side places
     * them there, if it's on its canvas (let go over Piper, or anywhere else, nothing comes of it). */
    drop(sent: PiperSent, at: { x: number; y: number }) {
        droppers.forEach((dropper) => dropper(sent, at));
    },
    onDrop(dropper: (sent: PiperSent, at: { x: number; y: number }) => void): () => void {
        droppers.add(dropper);
        return () => droppers.delete(dropper);
    },
    /** Piper's parts sent across without a drag (Add to FullFlow, in its right-click menu): the right side places
     * them. */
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

// --- Caliper beside FullFlow ------------------------------------------------------------------------------------

/** What a field wants of Caliper: a length; a diameter (a length, but never a radius); an area; a solid's volume; or the
 * space inside its faces, for what a fluid fills. */
export type CaliperWants = "length" | "diameter" | "area" | "volume" | "space";

/** Caliper beside FullFlow's network, to measure for one of its fields: over whatever else was there, which comes back
 * as it closes. */
export interface CaliperSplit {
    key: string; // whose field ("fullflow-12")
    file: number;
    configuration: string | null; // null: the one the file was saved in
    wants: CaliperWants;
    field: string; // what's to be filled: "Edge 1's area"
    unit: { label: string; scale: number }; // what the field shows an SI value in: times this, with this beside it
}

/** A measurement taken, for the field: what it came to, and what it was of. */
export interface CaliperTaken {
    file: number;
    name: string;
    version: number;
    configuration: string; // "" for a STEP, IGES, or STL file
    what: string; // "Cylinder, diameter"
    value: number; // SI: m, m², m³
    about: boolean; // worked out from a curved surface's flat facets, so not exactly
    sources: { file: number; version: number }[]; // every file it depends on: in an assembly, its parts' too
}

type Taker = (taken: CaliperTaken) => string | null;

let caliperState: CaliperSplit | null = null;
const caliperListeners = new Set<Listener>();
const takers = new Set<Taker>();

function setCaliper(next: CaliperSplit | null) {
    if (next !== caliperState) {
        caliperState = next;
        caliperListeners.forEach((listener) => listener());
    }
}

export const caliperSplit = {
    get: (): CaliperSplit | null => caliperState,
    open: (next: CaliperSplit) => setCaliper(next),
    close: () => setCaliper(null),
    subscribe(listener: Listener): () => void {
        caliperListeners.add(listener);
        return () => caliperListeners.delete(listener);
    },
    /** The reading clicked in Caliper, for the left side's field: why it can't be taken, or null, taken. */
    take: (taken: CaliperTaken): string | null =>
        [...takers].map((taker) => taker(taken)).find((problem) => problem !== null) ?? null,
    onTake(taker: Taker): () => void {
        takers.add(taker);
        return () => takers.delete(taker);
    },
};

/** Caliper beside FullFlow, as it changes: null while it's closed. */
export function useCaliperSplit(): CaliperSplit | null {
    return useSyncExternalStore(caliperSplit.subscribe, caliperSplit.get, caliperSplit.get);
}
