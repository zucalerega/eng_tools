import { request, requestAsLeaving, requestBytes, type UserRef } from "../api";
import type { Catalog } from "../systemModels";
import type { Network } from "./network";

// FullFlow's API (/api/fullflow, server/src/yjsp_server/fullflow/schemas.py): everyone's, but only analysts run.

/** The FullFlow package the server simulates with. */
export interface About {
    fullflow: string; // its version
}

/** Who's editing a network: only they change it until they're done (server: fullflow/networks.py). */
export interface Editing {
    by: UserRef;
    since: string;
}

export interface NetworkInfo {
    id: number;
    name: string;
    folder: string; // its folder's path, "Vespula/Feed system"; "" at the top
    folder_id: number | null;
    description: string;
    version: number; // each save names the version it changed, and gets the next
    revision: number; // its latest revision's number
    nodes: number;
    edges: number;
    piper: number; // the Piper diagrams it's connected to
    yorg_folder_id: number | null; // the Yorg folder its runs' results go to
    created_at: string;
    created_by: UserRef | null;
    updated_at: string;
    updated_by: UserRef | null;
    deleted_at: string | null;
    deleted_by: UserRef | null;
    can_delete: boolean; // yours, or you're an admin
    editing: Editing | null;
}

export interface NetworkDetail extends NetworkInfo {
    network: unknown; // network.ts reads it
}

/**
 * One of a network's runs, as its history keeps it (server: fullflow/history.py): how it ran, the revision it ran, and
 * where its results are: a transient run's in a Yorg test (by its id and name), a steady run's here (its last value of
 * each output, by part.output, in SI).
 */
export interface RunRecord {
    number: number;
    method: "run" | "fit"; // a fit's best run, or a run (anchored or not)
    test_name: string; // the test config it ran with ("" none)
    details: RunDetails;
    mode: "steady" | "transient";
    length: number;
    dt: number;
    rtol: number;
    revision: number;
    yorg_dataset_id: number | null;
    yorg_name: string;
    values: Record<string, number | null>;
    notes: string[];
    steps: number;
    elapsed: number;
    created_at: string;
    ran_at: string;
    ran_by: UserRef | null;
    overwrites: number; // how many times it was run again over itself
}

/** What a run found (its anchors' knobs, where they held them; a fit's knobs) and how far it was from each channel
 * it's measured by (SI), as its history keeps them. */
export interface RunDetails {
    found?: { part: string; key: string; value: number | null; start: number | null; how: "anchor" | "fit" }[];
    errors?: { name: string; key: string; rms: number | null; rms_start: number | null }[];
    assumptions?: Assumptions; // none kept for a run from before they were
    // Each node of compressed liquid's highest and lowest pressure (Pa), at any step, and when (s); and the node whose
    // liquid fell to its boiling pressure, or got as cold as it freezes, or a non-mixed tank's that ran out of its liquid or its gas (why), where that stopped the run.
    peaks?: { part: string; name: string; high: number; high_at: number; low: number; low_at: number }[];
    stopped?: { part: string; name: string; at: number; why?: "freezing" | "emptied" | "sequence" | null } | null;
    // The run an example comes with: its Yorg test is every copy's, so it's never deleted with a network's run.
    example?: boolean;
}

/** What a run took for granted (server: fullflow/assumptions.py): the settings nobody set, each at its default (SI), and
 * what the model of the network leaves out or simplifies, each about something. */
export interface Assumptions {
    defaults: { part: string; name: string; key: string; value: number | string }[];
    model: { about: string; text: string }[];
}

export type RunRecordIn = Pick<
    RunRecord,
    | "method"
    | "test_name"
    | "details"
    | "mode"
    | "length"
    | "dt"
    | "rtol"
    | "revision"
    | "yorg_dataset_id"
    | "yorg_name"
    | "values"
    | "notes"
    | "steps"
    | "elapsed"
> & { overwrite: boolean };

/** An example a new network can start as (server: fullflow/examples.py), and the files it needs in Yorg: each a CSV file,
 * and what its test is called there. */
export interface ExampleInfo {
    key: string;
    label: string; // what it is, after its name
    name: string;
    files: { file: string; name: string }[];
}

/** A folder of networks, in another folder or at the top (parent_id null). */
export interface NetworkFolder {
    id: number;
    parent_id: number | null;
    name: string;
    path: string;
    created_at: string;
    created_by: UserRef | null;
}

/** A material property: a constant, or rows of temperature (K) and value, as typed or from a CSV file. */
export interface Curve {
    value: number | null;
    rows: [number, number][];
    file: string;
}

/** A user-defined gas, liquid, or material (Properties > User-defined), its properties in SI: a gas's gamma and molar
 * mass (kg/kmol); a liquid's density and vapor pressure; a material's density, strengths, and specific heat and
 * conductivity. */
export interface LibraryEntry {
    id: number;
    kind: "gas" | "liquid" | "material";
    name: string;
    properties: Record<string, number | Curve>;
    created_at: string;
    created_by: UserRef | null;
    updated_at: string;
    updated_by: UserRef | null;
}

/** FullFlow's own (its database, read only: a material's at room temperature, null where it has none) and the
 * team's. */
export interface Library {
    database: {
        gases: { name: string; gamma: number; molar_mass: number }[];
        liquids: { name: string; label: string }[];
        materials: {
            name: string;
            density: number | null;
            ultimate_strength: number | null;
            yield_strength: number | null;
            specific_heat: number | null;
            conductivity: number | null;
            corrected?: string | null; // where its specific heat's from, where ThermoProp's is wrong
        }[];
    };
    entries: LibraryEntry[];
    can_delete: boolean;
}

/** One of a network's sweeps, as its list has it (server: fullflow/sweeps.py). */
export interface SweepInfo {
    number: number;
    name: string;
    kind: "sweep" | "sensitivity";
    mode: "steady" | "transient";
    length: number; // s each run covers
    revision: number;
    points: number; // how many runs it's to make
    state: "running" | "done" | "stopped" | "failed";
    message: string; // why it stopped or failed
    elapsed: number;
    created_at: string;
    created_by: UserRef | null;
}

/** What one of a sweep's runs came to: which of its points it is, each output's value at its end, highest, lowest, and
 * average (in names' order, SI), or why it failed; what was said of it, and where it ended early. */
export interface SweepRecord {
    point: number;
    last?: (number | null)[];
    high?: (number | null)[];
    low?: (number | null)[];
    mean?: (number | null)[];
    failed?: string;
    notes: string[];
    elapsed?: number;
    stopped?: { part: string; at: number; why?: "freezing" | "emptied" | "sequence" | null };
}

/** A sweep, with what was swept (sweeps.ts reads it) and its runs from the one asked for on, in the order they were made;
 * count: how many there are. */
export interface SweepDetail extends SweepInfo {
    setup: Record<string, unknown>;
    samples: number; // times kept of each output over time; 0: steady
    assumptions: Assumptions;
    warnings: string[];
    names: string[];
    records: SweepRecord[];
    count: number;
}

const BASE = "/api/fullflow";
const one = (id: number) => `${BASE}/networks/${id}`;

export const fullflow = {
    about: () => request<About>("GET", `${BASE}/about`),
    /** The parts a network can have: the site's catalog, as Yorg's system models have it (anyone's, here). */
    catalog: () => request<Catalog>("GET", `${BASE}/catalog`),

    networks: (deleted = false) => request<NetworkInfo[]>("GET", `${BASE}/networks${deleted ? "?deleted=true" : ""}`),
    network: (id: number) => request<NetworkDetail>("GET", one(id)),
    create: (body: { name: string; folder_id: number | null; description?: string; network?: Network }) =>
        request<NetworkDetail>("POST", `${BASE}/networks`, body),
    change: (
        id: number,
        body: { name?: string; description?: string; folder_id?: number | null; yorg_folder_id?: number | null },
    ) => request<NetworkInfo>("PATCH", one(id), body),
    /** The examples, the simplest first; one of one's files for Yorg; and a new network as an example is, once those are
     * in Yorg (tests: each one's test there, by its file). */
    examples: () => request<ExampleInfo[]>("GET", `${BASE}/examples`),
    exampleFile: async (key: string, file: string) =>
        new TextDecoder().decode(await requestBytes(`${BASE}/examples/${key}/files/${encodeURIComponent(file)}`)),
    createExample: (
        key: string,
        body: { name: string; folder_id: number | null; yorg_folder_id: number | null; tests: Record<string, number> },
    ) => request<NetworkDetail>("POST", `${BASE}/examples/${key}`, body),
    duplicate: (id: number, body: { name?: string; folder_id?: number | null } = {}) =>
        request<NetworkDetail>("POST", `${one(id)}/duplicate`, body),
    moveAll: (ids: number[], folder: number | null) =>
        request<NetworkInfo[]>("POST", `${BASE}/networks/move`, { networks: ids, folder_id: folder }),
    removeAll: (ids: number[]) => request<NetworkInfo[]>("POST", `${BASE}/networks/delete`, { networks: ids }),
    restoreAll: (ids: number[]) => request<NetworkInfo[]>("POST", `${BASE}/networks/restore`, { networks: ids }),

    /** Saved, if it's still at version; fresh: as a new revision, even if the latest is yours. */
    save: (id: number, network: Network, version: number, fresh = false) =>
        request<NetworkInfo>("PUT", `${one(id)}/network`, { network, version, fresh }),
    /** Start editing it, or say you're still at it (every minute); force: an admin taking it over. */
    edit: (id: number, force = false) => request<NetworkInfo>("POST", `${one(id)}/lock`, { force }),
    doneEditing: (id: number) => request<NetworkInfo>("DELETE", `${one(id)}/lock`),
    /** Done editing, as the page closes: sent even as it goes, and not waited for. */
    doneEditingAsLeaving: (id: number) => requestAsLeaving("DELETE", `${one(id)}/lock`),

    /** One of its revisions, as it was drawn then. */
    revision: (id: number, number: number) =>
        request<{ number: number; network: unknown }>("GET", `${one(id)}/revisions/${number}`),
    /** Its runs, the last first. */
    history: (id: number) => request<RunRecord[]>("GET", `${one(id)}/history`),
    /** A run, done, in its history: a new one, or over its last run of the same mode. */
    record: (id: number, body: RunRecordIn) => request<RunRecord>("POST", `${one(id)}/history`, body),
    forget: (id: number, number: number) => request<void>("DELETE", `${one(id)}/history/${number}`),

    /** Its sweeps, the last first, and one of them, its runs from since on. */
    sweeps: (id: number) => request<SweepInfo[]>("GET", `${one(id)}/sweeps`),
    sweep: (id: number, number: number, since = 0) =>
        request<SweepDetail>("GET", `${one(id)}/sweeps/${number}?since=${since}`),
    /** One output over time in each run of a sweep: its times (s), and its values (SI) by the point the run is. */
    sweepTraces: (id: number, number: number, output: string) =>
        request<{ t: number[]; traces: Record<string, (number | null)[]> }>(
            "GET",
            `${one(id)}/sweeps/${number}/traces?output=${encodeURIComponent(output)}`,
        ),
    startSweep: (id: number, body: SweepIn) => request<SweepInfo>("POST", `${one(id)}/sweeps`, body),
    stopSweep: (id: number, number: number) => request<SweepInfo>("POST", `${one(id)}/sweeps/${number}/stop`),
    removeSweep: (id: number, number: number) => request<void>("DELETE", `${one(id)}/sweeps/${number}`),

    /** The networks connected to a Piper diagram, the most recently changed first. */
    piperUses: (diagram: number) => request<PiperUse[]>("GET", `${BASE}/piper/${diagram}/uses`),

    folders: () => request<NetworkFolder[]>("GET", `${BASE}/folders`),
    addFolder: (name: string, parent: number | null) =>
        request<NetworkFolder>("POST", `${BASE}/folders`, { name, parent_id: parent }),
    changeFolder: (id: number, body: { name?: string; parent_id?: number | null }) =>
        request<NetworkFolder>("PATCH", `${BASE}/folders/${id}`, body),
    removeFolder: (id: number) => request<void>("DELETE", `${BASE}/folders/${id}`),

    library: () => request<Library>("GET", `${BASE}/library`),
    addEntry: (body: { kind: LibraryEntry["kind"]; name: string; properties: LibraryEntry["properties"] }) =>
        request<LibraryEntry>("POST", `${BASE}/library`, body),
    changeEntry: (id: number, body: { name?: string; properties?: LibraryEntry["properties"] }) =>
        request<LibraryEntry>("PATCH", `${BASE}/library/${id}`, body),
    removeEntry: (id: number) => request<void>("DELETE", `${BASE}/library/${id}`),
};

/** A sweep to start: the network as it's run (spread out), its series and anchors as a run's, what's swept, and what each
 * of its runs changes. */
export interface SweepIn {
    name: string;
    kind: SweepInfo["kind"];
    revision: number;
    network: Network;
    series: Record<string, unknown>;
    anchors: unknown[];
    setup: unknown;
    points: { changes: unknown[] }[];
}

/** A network connected to a Piper diagram, and which of its parts and lines the network's were taken from. */
export interface PiperUse {
    id: number;
    name: string;
    folder: string;
    parts: string[];
}

/** A Piper diagram, as Piper's API lists it (FullFlow reads only what it needs, as any client of Piper's API). */
export interface PiperDiagramInfo {
    id: number;
    name: string;
    folder_id?: number | null;
    version: number; // each save of its drawing is the next
    deleted_at: string | null;
}

export interface PiperFolderInfo {
    id: number;
    parent_id: number | null;
    name: string;
}

/** Piper's diagrams and their folders, through Piper's API: to connect a network to one (Import). */
export const piperDiagrams = {
    list: () => request<PiperDiagramInfo[]>("GET", "/api/piper/diagrams"),
    folders: () => request<PiperFolderInfo[]>("GET", "/api/piper/folders"),
};
