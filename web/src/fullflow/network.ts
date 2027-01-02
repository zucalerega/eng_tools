import { readSetup, STANDARD_SETUP, unitOf, type UnitSetup } from "../diagram/units";
import { snapToGrid, toLocal, type Point, type Rotation } from "../diagram/geometry";
import { applies, defaultsOf, type PartKind } from "../systemModels";
import { phaseOf, type FluidInfo, type MaterialInfo, type Phase } from "./fluids";
import {
    MOST_SEGMENTS,
    FEWEST_SEGMENTS,
    namesWithin,
    segmentsProblem,
    settleSegments,
    uniteEnds,
    wholeOf,
    type SegmentOf,
} from "./segments";
import {
    commandsAsTimers,
    freeSequenceName,
    nextSequenceId,
    readSequences,
    readThrottle,
    sequenceProblems,
    sharedMove,
    VALVES,
    type Sequence,
} from "./sequences";
import { settleSolids, solidProblem } from "./solids";
import { nextSuperId, readSupers, settleSupers, withContents, type Supernode } from "./supers";
import type { PiperModel, PiperSymbolOf } from "../piperLink";

// A FullFlow network as it's saved (server: fullflow/schemas.py): its nodes, where what flows is (an interior node, a
// box; a boundary node, a double box), its edges, what it flows through from one node to another (circles: lines,
// valves, orifices), and notes drawn beside them (text and shapes), which aren't part of the model. A part is in a
// domain (fluid, thermal, electrical, or custom); its settings are in SI. A fluid edge has a type, picked once it's
// placed, from Yorg's catalog of system models' parts (systemModels.ts). A fluid node has none to pick: it has a
// volume, a pressure, and a temperature, and holds fluids (its concentration: each fluid, picked from those the
// network uses, and its fraction, by mass or by volume), and it runs as the catalog's part that holds them (settle):
// inside the network, a tank with an ullage (a liquid and a gas, the liquid at the bottom), a gas junction (a gas), or
// a junction (a liquid); at its boundary, an outlet (where flow only leaves to), a gas supply (a gas), or a tank at a
// fixed pressure (a liquid). A custom part has fields of its own instead.
//
// Each node has 8 points to connect at (n, ne, e, se, s, sw, w, nw); an edge is connected to two nodes, by wires from
// their points to its middle. Its first connection is its inlet (source), and its second its outlet (target). A wire
// drawn from one node to another puts an edge between them; a wire can be selected and deleted. Every change to
// a network is a function here, which gives back a new network and leaves the one it was given as it was: the editor
// keeps the old ones, to undo to.

export type Values = Record<string, number | string>;
export type Domain = "fluid" | "thermal" | "electrical" | "custom";
export type Role = "interior" | "boundary";
export type Port = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
export type End = "source" | "target";
export type NoteKind = "text" | "rect" | "ellipse" | "triangle" | "line" | "arrow" | "double";

export const DOMAINS: Domain[] = ["fluid", "thermal", "electrical", "custom"];
// Fluid parts carry heat with what flows; solid parts are walls and their resistances, which take heat from a fluid
// where they meet it.
export const DOMAIN_LABELS: Record<Domain, string> = {
    fluid: "Fluid",
    thermal: "Solid",
    electrical: "Electric",
    custom: "Custom",
};
export const PORTS: Port[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];
export const SHAPES: NoteKind[] = ["rect", "ellipse", "triangle", "line", "arrow", "double"];
export const SHAPE_LABELS: Record<NoteKind, string> = {
    text: "Text",
    rect: "Rectangle",
    ellipse: "Ellipse",
    triangle: "Triangle",
    line: "Line",
    arrow: "Arrow",
    double: "Double arrow",
};

/**
 * A boundary value over time (a boundary node's pressure or temperature, a valve's position), in place of its
 * constant setting: a table typed in, a CSV file's rows, or a Yorg test's channel, read when the network runs. Rows are
 * (seconds from the run's start, SI value: a valve's position is 0 closed to 1 open), ramped between; a channel is
 * read from its test, `start` seconds in its own clock being the run's 0, and put in SI from its unit.
 */
export type BoundaryInput =
    | { source: "table"; rows: [number, number][] }
    | { source: "csv"; file: string; rows: [number, number][] }
    | { source: "yorg"; dataset: number; test: string; channel: string; start: number };

export const MOST_ROWS = 5000; // in a table or CSV file, which the network keeps (as the server holds it to)

/** How a network runs, from its Properties: steady (one operating point) or over time, for how long (s), in what time
 * steps (s), and how closely each step's solved (FullFlow's tolerance). */
export interface RunSettings {
    mode: "steady" | "transient";
    length: number;
    dt: number;
    rtol: number;
    gas_model: "real" | "ideal"; // how every gas in it is worked out: ThermoProp's properties, or pV = mRT
    // Whether a liquid alone at a node compresses, so a fast valve makes a pressure wave (over time only: steady, it
    // comes out the same), and where those nodes then start: from the steady solution, or at their own pressures.
    compressible: boolean;
    start_from: "steady" | "typed";
    // Whether its fluids boil and condense, which takes compressible liquids too (boils); and how much of one that boils
    // on its way flows through a valve, an orifice, or an injector: Dyer's model, or homogeneous equilibrium.
    two_phase: boolean;
    two_phase_flow: "dyer" | "equilibrium";
    // Whether a tank's liquid and its own gas over it can be kept apart, each at a temperature of its own, where the
    // node's set to (canBeApart).
    unmixed_tanks: boolean;
}

/** Whether a run's fluids boil and condense: Two-phase flow stays as it was set, grayed, while liquids don't compress. */
export const boils = (run: RunSettings): boolean => run.two_phase && run.compressible;

export const SHORTEST_STEP = 0.00001; // s, as the server takes it

export const DEFAULT_RUN: RunSettings = {
    mode: "transient",
    length: 1,
    dt: 0.01,
    rtol: 1e-6,
    gas_model: "real",
    compressible: false,
    start_from: "steady",
    two_phase: false,
    two_phase_flow: "dyer",
    unmixed_tanks: false,
};

/**
 * What a part is measured by in a test: one of its channels (a ΔP's can be two pressure channels' difference instead:
 * its inlet's, `channel`, less its outlet's, `less`), and whether the model's held to it, anchored, from and to
 * (seconds in the run; null: from its start, to its end). An anchored edge's CdA (a line's fittings' K) moves until its
 * flow or ΔP is what was measured; an anchored node's pressure (or temperature) is held to it.
 */
export interface Measured {
    channel: string;
    less: string; // "" unless a ΔP is two pressures' difference
    anchor: boolean;
    from: number | null;
    to: number | null;
}

/**
 * A test of the system the network models, and how the network's compared with it (its test config): the Yorg test,
 * where in it the run starts (s in the test's clock), what each part's measured by (by part id.link), and the channel
 * each boundary value linked to Yorg follows in this test (by part id.link; one not named follows the channel it was
 * linked to, by name). A network keeps a config for each test, to compare one system's tests in one file; the one
 * picked is what runs, fits, and the inspector use.
 */
export interface TestConfig {
    id: string;
    name: string;
    dataset: number | null; // its Yorg test, once picked
    test: string; // that test's name
    start: number;
    measured: Record<string, Measured>;
    follows: Record<string, string>;
}

/** A setting a fit (or an anchor) found, applied: in which test config, and when (ISO), and what it was before (null:
 * none set). A change by hand clears it; reverting puts back what it was. */
export interface Fitted {
    how: "fit" | "anchor";
    test: string;
    at: string;
    before?: number | string | null;
}

/** Where a setting's value was measured, in Caliper (Measure.tsx): the Vault file, at which version, and what of
 * it. It stands while the setting is still that value; the file changed since, it's only marked so, to measure again. */
export interface FromCaliper {
    file: number;
    name: string;
    version: number;
    configuration: string; // "" for a STEP, IGES, or STL file
    what: string; // "Cylinder, diameter"
    value: number; // SI, as it was put in
    about: boolean; // worked out from the 3D view's flat facets, so it's close, not exact
    at: string; // when it was taken
    sources: { file: number; version: number }[]; // every file it depends on: in an assembly, its parts' too
}

/** What a fluid node holds: each fluid (by reference, fluids.ts; "" until it's picked) and its fraction (null until
 * it's typed), by mass or by volume. */
export interface MixRow {
    fluid: string;
    x: number | null;
}

export interface Mix {
    basis: "mass" | "volume";
    rows: MixRow[];
}

export const EMPTY_MIX: Mix = { basis: "mass", rows: [] };
// The settings every fluid node has, whatever it runs as: its volume (a liquid's is what flows in mixes with), and its
// pressure and temperature, at the start, or, at the boundary, held (an outlet's temperature is what flows back in at).
export const NODE_SETTINGS = ["volume", "pressure", "temperature"] as const;

/** A custom part's field: what it's called, its value, and its unit, as typed. */
export interface CustomField {
    name: string;
    value: string;
    unit: string;
}

interface PartBase {
    id: string;
    domain: Domain;
    type: string; // the catalog's (tank, valve, ...); "" until it's picked
    name: string; // what FullFlow knows it by: no two share one
    x: number; // its middle, on the drawing
    y: number;
    rotation: Rotation; // which way its points face
    flip: boolean;
    settings: Values; // in SI; one that isn't here is at its default
    links: Record<string, string>; // a link's key: a test channel's name (later milestones)
    fields: CustomField[]; // a custom part's
    description: string;
    inputs: Record<string, BoundaryInput>; // a link's key (pressure, command): its value over time
    fitted: Record<string, Fitted>; // a setting's key: the fit (or anchor) its value came from
    caliper: Record<string, FromCaliper>; // a setting's key: where its value was measured
    mix: Mix | null; // what a fluid node holds; null for every other part
    piper: PiperLinkOf | null; // the Piper part it came from, and stays linked to; null for one made here
    within?: string; // the supernode it's drawn in (supers.ts), by its id; left out, on the main diagram
    segment?: SegmentOf; // on a network spread out (segments.ts): the whole it's a segment of, or an edge between two
}

/** What a part linked to Piper was when it was last taken from its diagram: what a change made here (its dot turns
 * gray) and a change made in Piper (it's marked to refresh) are told by. What Piper doesn't say (a setting that isn't
 * here, a fluid not picked, a fraction not typed) is the network's own to fill in: filling it in changes nothing of
 * Piper's, and refreshing or reverting leaves it. */
export interface Taken {
    name: string;
    type: string;
    settings: Values;
    mix: Mix | null;
}

/** The Piper part a part came from: its diagram, its id in the diagram's model (piperLink.ts), its symbol, and what it
 * was when it was last taken. */
export interface PiperLinkOf {
    diagram: number;
    id: string;
    from: string[]; // the Piper parts and lines it's made of, by their ids: what Piper marks (server: piper_uses)
    symbol: PiperSymbolOf | null;
    taken: Taken;
}

/** A Piper diagram the network's connected to (Import lists them): its name as last read, and the version of its
 * drawing its parts were last taken from (one saved since is marked, to refresh). */
export interface PiperDiagram {
    diagram: number;
    name: string;
    version: number;
}

/** The Vault file a solid node is linked to (solidLinks.ts), as it was when it was last taken: at which version and in
 * which configuration, and what the node took of it. */
export interface VaultLinkOf {
    file: number;
    name: string;
    version: number;
    configuration: string; // "" for a STEP, IGES, or STL file
    assembly: boolean;
    estimated: boolean; // its mass (or volume) is Vault's estimate from its shape, not SolidWorks'
    material: string; // what Vault calls the one it's of: "" with none, several, or an assembly
    materials: number; // how many it's of
    said: string; // why its mass isn't known, or what was taken for granted reading it ("" nothing)
    taken: Values; // its mass, or its volume (SI), and its material, by FullFlow's reference: those it gave
}

export interface NetworkNode extends PartBase {
    role: Role;
    vault: VaultLinkOf | null; // a solid's; null for one that isn't linked, and every other node
    segments: number | null; // how many it's cut into (Auto Segmentize: segments.ts); null in one piece
}

/** Where an edge's end is connected: a node, at one of its points; the wire runs from there to the edge's middle. */
export interface Attach {
    node: string;
    port: Port;
    // Which of the node's segments, from 1, or all of them (segments.ts); left out: all, for a heat edge, and for a fluid
    // one, the first where flow comes in and the last where it leaves.
    segment?: number | "all";
}

export interface NetworkEdge extends PartBase {
    source: Attach | null; // its inlet: where it was first connected
    target: Attach | null; // its outlet
    // A throttle valve's CdA by its position (rows: each a share of its travel, and of its CdA when open), or null in
    // proportion to it; null for a simple valve, which opens and closes, and for every other edge.
    throttle: { curve: [number, number][] | null } | null;
}

export type Part = NetworkNode | NetworkEdge;

/** Text or a shape drawn on the network: only to read, not part of the model. */
export interface Note {
    id: string;
    kind: NoteKind;
    x: number; // its middle
    y: number;
    w: number; // a line's or arrow's run, from its start to its end, is (w, h)
    h: number;
    text: string;
    rotation: Rotation;
    flip: boolean;
    within?: string; // as a part's
}

/** How a network's values are shown: in a unit setup, pressures always absolute. */
export interface NetworkUnits {
    setup: UnitSetup;
}

export interface Network {
    format: 1;
    nodes: NetworkNode[];
    edges: NetworkEdge[];
    sequences: Sequence[]; // what moves its valves as it runs (sequences.ts), a valve's ranked as they come
    notes: Note[];
    supers: Supernode[]; // what gathers parts out of the main diagram's way (supers.ts): only how it's drawn, never how it runs
    units: NetworkUnits;
    run: RunSettings;
    tests: TestConfig[];
    test: string; // the test config picked, by its id ("" with none)
    fluids: string[]; // the fluids it uses, by reference (Properties > Fluids): what its nodes' lists offer
    materials: string[]; // and the materials (Properties > Materials)
    piper: PiperDiagram[]; // the Piper diagrams it's connected to (Import)
}

export const ATMOSPHERE = 101325; // Pa: what a gauge channel (psig, barg, or plain psi or bar) reads above
export const STANDARD_UNITS: NetworkUnits = { setup: STANDARD_SETUP };

export const emptyNetwork = (): Network => ({
    format: 1,
    nodes: [],
    edges: [],
    sequences: [],
    notes: [],
    supers: [],
    units: STANDARD_UNITS,
    run: DEFAULT_RUN,
    tests: [],
    test: "",
    fluids: [],
    materials: [],
    piper: [],
});

// --- the types a part can be ------------------------------------------------------------------------------------

/** A type a part can be, in its domain and role: a catalog's part, maybe set up one way (a tank's mode). */
export interface TypeChoice {
    type: string;
    label: string;
    fixed: Values; // settings the choice holds (a tank inside the network has an ullage), not shown to change
}

/** The fluid parts of each place: inside the network, at its boundary, or between nodes. */
const FLUID: Record<Role | "edge", TypeChoice[]> = {
    interior: [
        { type: "junction", label: "Junction", fixed: {} },
        { type: "gas_junction", label: "Gas junction", fixed: {} },
        { type: "tank", label: "Tank, with an ullage", fixed: { mode: "ullage" } },
    ],
    boundary: [
        { type: "source", label: "Gas supply", fixed: {} },
        { type: "outlet", label: "Outlet", fixed: {} },
        { type: "tank", label: "Tank, at a fixed pressure", fixed: { mode: "fixed" } },
    ],
    edge: [
        { type: "line", label: "Line", fixed: {} },
        { type: "valve", label: "Valve", fixed: {} },
        { type: "orifice", label: "Orifice", fixed: {} },
        { type: "venturi", label: "Cavitating venturi", fixed: {} },
        { type: "gas_valve", label: "Gas valve", fixed: {} },
        { type: "gas_orifice", label: "Gas orifice", fixed: {} },
        { type: "regulator", label: "Regulator", fixed: {} },
        { type: "relief_valve", label: "Relief valve", fixed: {} },
        { type: "pump", label: "Pump", fixed: {} },
        { type: "gas_line", label: "Gas line", fixed: {} },
        { type: "turbine", label: "Gas turbine", fixed: {} },
        { type: "nozzle", label: "Nozzle", fixed: {} },
    ],
};

/** What a part can be: a fluid edge, the catalog's edges (those the catalog has); a fluid node is what it holds
 * (settle), and the other domains have none yet. */
export function typeChoices(part: Part, kinds: ReadonlyMap<string, PartKind>): TypeChoice[] {
    if (part.domain !== "fluid" || !isEdge(part)) {
        return [];
    }
    return FLUID.edge.filter((choice) => kinds.has(choice.type));
}

/** The choice a part is now, if it's one. */
export const choiceOf = (part: Part, kinds: ReadonlyMap<string, PartKind>): TypeChoice | undefined =>
    typeChoices(part, kinds).find(
        (choice) =>
            choice.type === part.type &&
            Object.entries(choice.fixed).every(([key, value]) => part.settings[key] === value),
    );

/** What a part is called, as the inspector heads it: "Fluid boundary node". */
export function placeOf(part: Part): string {
    const domain = DOMAIN_LABELS[part.domain];
    return isEdge(part) ? `${domain} edge` : `${domain} ${part.role} node`;
}

// --- reading -------------------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, otherwise = ""): string => (typeof value === "string" ? value : otherwise);
/** The supernode something's in, as saved: left out for what's on the main diagram. */
export const withinOf = (value: Record<string, unknown>): { within?: string } =>
    typeof value.within === "string" && value.within ? { within: value.within } : {};
const finite = (value: unknown, otherwise = 0): number =>
    typeof value === "number" && Number.isFinite(value) ? value : otherwise;
const rotation = (value: unknown): Rotation => ([90, 180, 270].includes(value as number) ? (value as Rotation) : 0);
const port = (value: unknown, otherwise: Port): Port => (PORTS.includes(value as Port) ? (value as Port) : otherwise);
const oneOf = <T extends string>(value: unknown, choices: readonly T[], otherwise: T): T =>
    choices.includes(value as T) ? (value as T) : otherwise;

function values(value: unknown): Values {
    const read: Values = {};
    if (isRecord(value)) {
        for (const [key, one] of Object.entries(value)) {
            if (typeof one === "string" || (typeof one === "number" && Number.isFinite(one))) {
                read[key] = one;
            }
        }
    }
    return read;
}

function rowsOf(value: unknown): [number, number][] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value
        .filter(
            (row): row is [number, number] =>
                Array.isArray(row) &&
                row.length === 2 &&
                row.every((one) => typeof one === "number" && Number.isFinite(one)),
        )
        .slice(0, MOST_ROWS)
        .map(([t, v]) => [t, v]);
}

function readInput(value: unknown): BoundaryInput | null {
    if (!isRecord(value)) {
        return null;
    }
    if (value.source === "yorg" && typeof value.dataset === "number" && typeof value.channel === "string") {
        return {
            source: "yorg",
            dataset: value.dataset,
            test: text(value.test),
            channel: value.channel,
            start: finite(value.start),
        };
    }
    const rows = rowsOf(value.rows);
    if (rows.length === 0) {
        return null;
    }
    return value.source === "csv"
        ? { source: "csv", file: text(value.file, "File.csv"), rows }
        : { source: "table", rows };
}

/** How a network runs, as saved; one from before the gases' model was the network's takes its nodes' (`ideal`: whether
 * any was set to ideal gas). */
function readRun(value: unknown, ideal: boolean): RunSettings {
    const found = isRecord(value) ? value : {};
    const within = (one: unknown, low: number, high: number, otherwise: number) =>
        typeof one === "number" && one >= low && one <= high ? one : otherwise;
    return {
        mode: found.mode === "steady" ? "steady" : "transient",
        length: within(found.length, 1e-6, 600, DEFAULT_RUN.length),
        dt: within(found.dt, SHORTEST_STEP, 1, DEFAULT_RUN.dt),
        rtol: within(found.rtol, 1e-10, 0.1, DEFAULT_RUN.rtol),
        gas_model: oneOf(found.gas_model, ["real", "ideal"] as const, ideal ? "ideal" : DEFAULT_RUN.gas_model),
        compressible: found.compressible === true,
        start_from: oneOf(found.start_from, ["steady", "typed"] as const, DEFAULT_RUN.start_from),
        two_phase: found.two_phase === true,
        two_phase_flow: oneOf(found.two_phase_flow, ["dyer", "equilibrium"] as const, DEFAULT_RUN.two_phase_flow),
        unmixed_tanks: found.unmixed_tanks === true,
    };
}

function strings(value: unknown): Record<string, string> {
    return Object.fromEntries(
        Object.entries(isRecord(value) ? value : {}).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
    );
}

const timeOrNull = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;

function readTest(value: Record<string, unknown>, index: number): TestConfig {
    const measured: Record<string, Measured> = {};
    for (const [key, one] of Object.entries(isRecord(value.measured) ? value.measured : {})) {
        if (isRecord(one)) {
            measured[key] = {
                channel: text(one.channel),
                less: text(one.less),
                anchor: one.anchor === true,
                from: timeOrNull(one.from),
                to: timeOrNull(one.to),
            };
        }
    }
    return {
        id: text(value.id) || `t${index + 1}`,
        name: text(value.name) || `Test ${index + 1}`,
        dataset: typeof value.dataset === "number" ? value.dataset : null,
        test: text(value.test),
        start: finite(value.start),
        measured,
        follows: strings(value.follows),
    };
}

function readMix(value: unknown): Mix | null {
    if (!isRecord(value)) {
        return null;
    }
    const rows = Array.isArray(value.rows) ? value.rows.filter(isRecord) : [];
    return {
        basis: value.basis === "volume" ? "volume" : "mass",
        rows: rows.slice(0, 50).map((one) => ({
            fluid: text(one.fluid),
            x: typeof one.x === "number" && Number.isFinite(one.x) ? one.x : null,
        })),
    };
}

function readTaken(value: unknown): Taken | null {
    if (!isRecord(value)) {
        return null;
    }
    return {
        name: text(value.name),
        type: text(value.type),
        settings: values(value.settings),
        mix: readMix(value.mix),
    };
}

function readPiperLink(value: unknown): PiperLinkOf | null {
    if (!isRecord(value) || typeof value.diagram !== "number" || typeof value.id !== "string") {
        return null;
    }
    const taken = readTaken(value.taken);
    const symbol = isRecord(value.symbol) && typeof value.symbol.kind === "string" ? value.symbol : null;
    return taken
        ? {
              diagram: value.diagram,
              id: value.id,
              from: Array.isArray(value.from)
                  ? value.from.filter((one): one is string => typeof one === "string").slice(0, 64)
                  : [],
              symbol: symbol ? { kind: symbol.kind as string, props: strings(symbol.props) } : null,
              taken,
          }
        : null;
}

function readVaultLink(value: unknown): VaultLinkOf | null {
    if (!isRecord(value) || typeof value.file !== "number") {
        return null;
    }
    return {
        file: value.file,
        name: text(value.name),
        version: finite(value.version),
        configuration: text(value.configuration),
        assembly: value.assembly === true,
        estimated: value.estimated === true,
        material: text(value.material),
        materials: finite(value.materials),
        said: text(value.said),
        taken: values(value.taken),
    };
}

function readPiperDiagrams(value: unknown): PiperDiagram[] {
    const seen = new Set<number>();
    return (Array.isArray(value) ? value.filter(isRecord) : []).flatMap((one) =>
        typeof one.diagram === "number" && !seen.has(one.diagram) && Boolean(seen.add(one.diagram))
            ? [{ diagram: one.diagram, name: text(one.name), version: finite(one.version) }]
            : [],
    );
}

// What nodes had once, and no longer do: a tank's wall, which every tank was given whether or not it had one (draw it
// as a solid node, with a heat edge), and a gas model of each node's own (the network's now: RunSettings).
const GONE = ["wall", "wall_mass", "wall_specific_heat", "wall_temperature", "heat_transfer", "gas_model"];
// And what every line, and every segmentized node, had: a friction factor, which its roughness makes as it runs.
const WORKED_OUT = ["friction_factor"];
const CORRELATION_ALIASES: Record<string, string> = {
    NaturalConvection: "VerticalPlateConvection",
    ChurchillChu: "VerticalPlateConvection",
};

const renamedCorrelation = (settings: Values): Values => {
    const old = settings.correlation;
    return typeof old === "string" && old in CORRELATION_ALIASES
        ? { ...settings, correlation: CORRELATION_ALIASES[old]! }
        : settings;
};

const without = <T>(from: Record<string, T>, keys: readonly string[]): Record<string, T> =>
    Object.fromEntries(Object.entries(from).filter(([key]) => !keys.includes(key)));

/** A part as saved, without what nodes (or edges) no longer have. */
function readFluid(value: Record<string, unknown>, gone: readonly string[]): PartBase {
    const part = readPart(value);
    if (part.domain !== "fluid") {
        return part;
    }
    const taken = part.piper && { ...part.piper.taken, settings: without(part.piper.taken.settings, gone) };
    return {
        ...part,
        settings: without(part.settings, gone),
        fitted: without(part.fitted, gone),
        piper: part.piper && taken && { ...part.piper, taken },
    };
}

function readPart(value: Record<string, unknown>): PartBase {
    const links: Record<string, string> = {};
    if (isRecord(value.links)) {
        for (const [key, one] of Object.entries(value.links)) {
            if (typeof one === "string") {
                links[key] = one;
            }
        }
    }
    return {
        id: text(value.id),
        domain: oneOf(value.domain, DOMAINS, "fluid"),
        type: text(value.type),
        name: text(value.name),
        x: finite(value.x),
        y: finite(value.y),
        rotation: rotation(value.rotation),
        flip: value.flip === true,
        settings: values(value.settings),
        links,
        fields: Array.isArray(value.fields)
            ? value.fields.filter(isRecord).map((one) => ({
                  name: text(one.name),
                  value: text(one.value),
                  unit: text(one.unit),
              }))
            : [],
        description: text(value.description),
        inputs: Object.fromEntries(
            Object.entries(isRecord(value.inputs) ? value.inputs : {})
                .map(([key, one]) => [key, readInput(one)] as const)
                .filter((entry): entry is [string, BoundaryInput] => entry[1] !== null),
        ),
        fitted: Object.fromEntries(
            Object.entries(isRecord(value.fitted) ? value.fitted : {}).flatMap(([key, one]) =>
                isRecord(one) && typeof one.at === "string"
                    ? [
                          [
                              key,
                              {
                                  how: one.how === "anchor" ? "anchor" : "fit",
                                  test: text(one.test),
                                  at: one.at,
                                  before:
                                      typeof one.before === "string" ||
                                      (typeof one.before === "number" && Number.isFinite(one.before))
                                          ? one.before
                                          : null,
                              },
                          ] as const,
                      ]
                    : [],
            ),
        ),
        caliper: Object.fromEntries(
            Object.entries(isRecord(value.caliper) ? value.caliper : {}).flatMap(([key, one]) => {
                const read = readFromCaliper(one);
                return read ? [[key, read] as const] : [];
            }),
        ),
        mix: readMix(value.mix),
        piper: readPiperLink(value.piper),
        ...withinOf(value),
    };
}

function readFromCaliper(value: unknown): FromCaliper | null {
    if (!isRecord(value) || !Number.isInteger(value.file) || typeof value.value !== "number") {
        return null;
    }
    return {
        file: value.file as number,
        name: text(value.name),
        version: finite(value.version),
        configuration: text(value.configuration),
        what: text(value.what),
        value: value.value,
        about: value.about === true,
        at: text(value.at),
        sources: (Array.isArray(value.sources) ? value.sources : [])
            .filter(isRecord)
            .filter((one) => Number.isInteger(one.file) && Number.isInteger(one.version))
            .map((one) => ({ file: one.file as number, version: one.version as number })),
    };
}

function readAttach(value: unknown, end: End): Attach | null {
    if (!isRecord(value) || typeof value.node !== "string") {
        return null;
    }
    const attach = { node: value.node, port: port(value.port, end === "source" ? "e" : "w") };
    if (value.segment === "all") {
        return { ...attach, segment: "all" };
    }
    const segment = finite(value.segment);
    return Number.isInteger(segment) && segment >= 1 ? { ...attach, segment } : attach;
}

/** A network as the server sent it, with anything missing at its default. */
export function readNetwork(raw: unknown): Network {
    const found = isRecord(raw) ? raw : {};
    const listed = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);
    const units = isRecord(found.units) ? found.units : {};
    const refs = (value: unknown) =>
        Array.isArray(value) ? [...new Set(value.filter((one): one is string => typeof one === "string"))] : [];
    const read = converted({
        format: 1,
        nodes: listed(found.nodes).map((one) => ({
            ...readFluid(one, [...GONE, ...WORKED_OUT]),
            role: oneOf(one.role, ["interior", "boundary"] as const, "interior"),
            vault: readVaultLink(one.vault),
            segments:
                Number.isInteger(one.segments) &&
                (one.segments as number) >= FEWEST_SEGMENTS &&
                (one.segments as number) <= MOST_SEGMENTS
                    ? (one.segments as number)
                    : null,
        })),
        edges: listed(found.edges).map((one) => {
            const edge = readFluid(one, WORKED_OUT);
            return {
                ...edge,
                settings: renamedCorrelation(edge.settings),
                source: readAttach(one.source, "source"),
                target: readAttach(one.target, "target"),
                throttle: readThrottle(one.throttle, rowsOf),
            };
        }),
        sequences: readSequences(found.sequences, readInput, rowsOf),
        notes: listed(found.notes).map((one) => ({
            id: text(one.id),
            kind: oneOf(one.kind, ["text", ...SHAPES] as const, "rect"),
            x: finite(one.x),
            y: finite(one.y),
            w: finite(one.w, 80),
            h: finite(one.h, 50),
            text: text(one.text),
            rotation: rotation(one.rotation),
            flip: one.flip === true,
            ...withinOf(one),
        })),
        supers: readSupers(found.supers),
        units: { setup: readSetup(units.setup) ?? STANDARD_SETUP },
        run: readRun(
            found.run,
            listed(found.nodes).some((one) => values(one.settings).gas_model === "ideal"),
        ),
        ...readTests(found),
        fluids: refs(found.fluids),
        materials: refs(found.materials),
        piper: readPiperDiagrams(found.piper),
    });
    return commandsAsTimers(read);
}

// --- networks from before nodes held fluids --------------------------------------------------------------------

// What an old network's node ran as where nobody had said: its defaults then.
const LIQUID_BEFORE = "liquid:Water";
const GAS_BEFORE = "gas:Nitrogen";

/** What an old fluid node held, as it was typed: a tank its liquid (and its ullage's gas, by the volume each filled), a
 * gas supply its gas; a junction, gas junction, or outlet held what comes to it, from upstream. saidOnly: what wasn't
 * said is left blank (a P&ID's), not at the default it ran at (an old network's). */
function heldBefore(node: NetworkNode, saidOnly: boolean): Mix | null {
    const s = node.settings;
    const liquid =
        s.fluid === undefined
            ? saidOnly
                ? ""
                : LIQUID_BEFORE
            : s.fluid === "Custom"
              ? ""
              : `liquid:${String(s.fluid)}`;
    const gas = s.gas === undefined ? (saidOnly ? "" : GAS_BEFORE) : `gas:${String(s.gas)}`;
    if (node.type === "tank" && s.mode === "ullage") {
        if (saidOnly && (typeof s.volume !== "number" || typeof s.liquid_volume !== "number")) {
            return {
                basis: "volume",
                rows: [
                    { fluid: liquid, x: null },
                    { fluid: gas, x: null },
                ],
            };
        }
        const volume = typeof s.volume === "number" ? s.volume : 0.02;
        const filled = typeof s.liquid_volume === "number" ? s.liquid_volume : 0.015;
        const x = volume > 0 ? Math.min(1, Math.max(0, filled / volume)) : 1;
        return {
            basis: "volume",
            rows: [
                { fluid: liquid, x },
                { fluid: gas, x: 1 - x },
            ],
        };
    }
    if (node.type === "tank") {
        return { basis: "volume", rows: [{ fluid: liquid, x: 1 }] };
    }
    if (node.type === "source") {
        return { basis: "volume", rows: [{ fluid: gas, x: 1 }] };
    }
    return null;
}

/** A network from before nodes held fluids, with what each fluid node held put in its concentration: a tank's and a
 * supply's from their settings, the rest from the node upstream of them that held something (a gas junction's gas, a
 * junction's liquid); one that can't be told is left for its fluid to be picked. The fluids found are the network's.
 * saidOnly: a P&ID's nodes, with nothing at a default it doesn't say. */
function converted(network: Network, saidOnly = false): Network {
    const old = network.nodes.filter((one) => one.domain === "fluid" && one.mix === null && one.type);
    const held = new Map<string, Mix | null>(old.map((one) => [one.id, heldBefore(one, saidOnly)]));
    const upstream = (id: string, want: Phase | null, seen: Set<string>): string => {
        for (const edge of network.edges) {
            const from = edge.source?.node;
            if (edge.target?.node !== id || !from || seen.has(from)) {
                continue;
            }
            seen.add(from);
            const rows = held.get(from)?.rows ?? [];
            const match = rows.find((row) => row.fluid && (want === null || row.fluid.startsWith(`${want}:`)));
            const found = match?.fluid ?? upstream(from, want, seen);
            if (found) {
                return found;
            }
        }
        return "";
    };
    for (const node of old) {
        if (held.get(node.id) === null) {
            const want: Phase | null =
                node.type === "junction" ? "liquid" : node.type === "gas_junction" ? "gas" : null;
            held.set(node.id, {
                basis: "volume",
                rows: [{ fluid: upstream(node.id, want, new Set([node.id])), x: 1 }],
            });
        }
    }
    const nodes = network.nodes.map((one) => {
        const mix = held.get(one.id);
        if (!mix) {
            return one.domain === "fluid" && one.mix === null ? { ...one, mix: EMPTY_MIX } : one;
        }
        const settings = { ...one.settings };
        if (one.type === "tank" && one.settings.mode === "ullage" && settings.temperature === undefined) {
            const temperature = one.settings.gas_temperature ?? (saidOnly ? undefined : 293.15);
            if (temperature !== undefined) {
                settings.temperature = temperature;
            }
        }
        return { ...one, mix, settings };
    });
    const used = nodes.flatMap((one) => (one.mix?.rows ?? []).map((row) => row.fluid).filter(Boolean));
    return { ...network, nodes, fluids: [...new Set([...network.fluids, ...used])] };
}

function readTests(found: Record<string, unknown>): Pick<Network, "tests" | "test"> {
    const tests = (Array.isArray(found.tests) ? found.tests.filter(isRecord) : []).map(readTest);
    const ids = new Set<string>();
    const unique = tests.filter((one) => !ids.has(one.id) && Boolean(ids.add(one.id)));
    const test = text(found.test);
    return { tests: unique, test: unique.some((one) => one.id === test) ? test : (unique[0]?.id ?? "") };
}

// --- finding -------------------------------------------------------------------------------------------------------

export const partsOf = (network: Network): Part[] => [...network.nodes, ...network.edges];

export const partById = (network: Network, id: string): Part | undefined =>
    network.nodes.find((one) => one.id === id) ?? network.edges.find((one) => one.id === id);

export const noteById = (network: Network, id: string): Note | undefined => network.notes.find((one) => one.id === id);

export const isEdge = (part: Part): part is NetworkEdge => "source" in part;

/** Everything selectable: parts, notes, sequences, and supernodes, with where each is. */
export const itemsOf = (network: Network): { id: string; x: number; y: number; within?: string }[] => [
    ...network.notes,
    ...partsOf(network),
    ...network.sequences,
    ...network.supers,
];

/** An id nothing has: p1, p2, ... */
function nextId(network: Network, taken: Set<string> = new Set()): string {
    let most = 0;
    for (const id of [...itemsOf(network).map((one) => one.id), ...taken]) {
        const number = /^p(\d+)$/.exec(id);
        if (number) {
            most = Math.max(most, Number(number[1]));
        }
    }
    return `p${most + 1}`;
}

/** A name no part has, as FullFlow needs: "Node 1", "Node 2", ...; or the name itself, if it's free. */
export function freeName(
    network: Network,
    wanted: string,
    taken: Set<string> = new Set(),
    skip: ReadonlySet<string> = new Set(), // parts whose names don't count, by id
): string {
    const names = new Set([
        ...partsOf(network)
            .filter((one) => !skip.has(one.id))
            .flatMap((one) => [one.name, ...namesWithin(network, one)]),
        ...taken,
    ]);
    if (wanted && !names.has(wanted)) {
        return wanted;
    }
    const base = wanted.replace(/\s+\d+$/, "") || "Part";
    for (let number = 1; ; number++) {
        const name = `${base} ${number}`;
        if (!names.has(name)) {
            return name;
        }
    }
}

// --- changes -------------------------------------------------------------------------------------------------------

/** What's put on a network from the library: a node (inside, or at the boundary) or an edge, in a domain. */
export type Block = { domain: Domain; place: Role | "edge" };

/** A new part from the library at a point, with no type yet: the network with it, and its id. */
export function addPart(network: Network, block: Block, at: Point): { network: Network; id: string } {
    const id = nextId(network);
    const base: PartBase = {
        id,
        domain: block.domain,
        type: "",
        name: freeName(network, block.place === "edge" ? "Edge 1" : "Node 1"),
        x: at.x,
        y: at.y,
        rotation: 0,
        flip: false,
        settings: {},
        links: {},
        fields: [],
        description: "",
        inputs: {},
        fitted: {},
        caliper: {},
        mix: block.domain === "fluid" && block.place !== "edge" ? EMPTY_MIX : null,
        piper: null,
    };
    if (block.place === "edge") {
        return {
            network: { ...network, edges: [...network.edges, { ...base, source: null, target: null, throttle: null }] },
            id,
        };
    }
    return {
        network: { ...network, nodes: [...network.nodes, { ...base, role: block.place, vault: null, segments: null }] },
        id,
    };
}

/** A new note (text, or a shape) at a point: the network with it, and its id. */
export function addNote(network: Network, kind: NoteKind, at: Point): { network: Network; id: string } {
    const id = nextId(network);
    const size =
        kind === "text"
            ? { w: 120, h: 24 }
            : kind === "line" || kind === "arrow" || kind === "double"
              ? { w: 100, h: 0 }
              : { w: 100, h: 60 };
    const note: Note = {
        id,
        kind,
        x: at.x,
        y: at.y,
        ...size,
        text: kind === "text" ? "Text" : "",
        rotation: 0,
        flip: false,
    };
    return { network: { ...network, notes: [...network.notes, note] }, id };
}

function changeItems(
    network: Network,
    ids: ReadonlySet<string>,
    part: <T extends Part>(one: T) => T,
    note: (one: Note) => Note = (one) => one,
): Network {
    return {
        ...network,
        nodes: network.nodes.map((one) => (ids.has(one.id) ? part(one) : one)),
        edges: network.edges.map((one) => (ids.has(one.id) ? part(one) : one)),
        notes: network.notes.map((one) => (ids.has(one.id) ? note(one) : one)),
    };
}

/** Parts, notes, and supernodes moved by (dx, dy). */
export const moveItems = (network: Network, ids: ReadonlySet<string>, dx: number, dy: number): Network =>
    movedSequences(
        changeItems(
            {
                ...network,
                supers: network.supers.map((one) => (ids.has(one.id) ? { ...one, x: one.x + dx, y: one.y + dy } : one)),
            },
            ids,
            (one) => ({ ...one, x: one.x + dx, y: one.y + dy }),
            (one) => ({ ...one, x: one.x + dx, y: one.y + dy }),
        ),
        (one) => ({ x: dx * sharedMove(one, ids), y: dy * sharedMove(one, ids) }),
    );

/** Sequences moved, each by so much. */
const movedSequences = (network: Network, by: (one: Sequence) => Point): Network =>
    network.sequences.length === 0
        ? network
        : {
              ...network,
              sequences: network.sequences.map((one) => {
                  const { x, y } = by(one);
                  return { ...one, x: one.x + x, y: one.y + y };
              }),
          };

const TURNED: Record<Rotation, Rotation> = { 0: 90, 90: 180, 180: 270, 270: 0 };

/** Parts and notes turned a quarter, clockwise, each about its middle. */
export const rotateItems = (network: Network, ids: ReadonlySet<string>): Network =>
    changeItems(
        network,
        ids,
        (one) => ({ ...one, rotation: TURNED[one.rotation] }),
        (one) => ({ ...one, rotation: TURNED[one.rotation] }),
    );

/** Parts and notes flipped left to right, each about its middle. */
export const flipItems = (network: Network, ids: ReadonlySet<string>): Network =>
    changeItems(
        network,
        ids,
        (one) => ({ ...one, flip: !one.flip }),
        (one) => ({ ...one, flip: !one.flip }),
    );

/** Parts and notes drawn over the rest (front) or under it. */
export function reorder(network: Network, ids: ReadonlySet<string>, front: boolean): Network {
    const sort = <T extends { id: string }>(list: T[]) => {
        const chosen = list.filter((one) => ids.has(one.id));
        const rest = list.filter((one) => !ids.has(one.id));
        return front ? [...rest, ...chosen] : [...chosen, ...rest];
    };
    return { ...network, nodes: sort(network.nodes), edges: sort(network.edges), notes: sort(network.notes) };
}

/** An edge's end connected to a node's point (null: let go), or to one of its segments' (by the segment's id), or all of them (segment). An edge can't
 * go from a node back to it: connecting an end to the node its other end is at changes nothing. */
export function connect(network: Network, edgeId: string, end: End, attach: Attach | null): Network {
    const other: End = end === "source" ? "target" : "source";
    const edge = network.edges.find((one) => one.id === edgeId);
    const { whole, index } = wholeOf(attach?.node ?? "");
    if (!edge || (attach !== null && edge[other]?.node === whole)) {
        return network;
    }
    const segment = index > 0 ? index : attach?.segment;
    const to = attach && { node: whole, port: attach.port, ...(segment === undefined ? {} : { segment }) };
    const edges = network.edges.map((one) => (one === edge ? { ...one, [end]: to } : one));
    return uniteEnds({ ...network, edges }, edgeId);
}

/** Where a wire's drawn from or to: a node's point, or an edge (one of its ends, or null: whichever is free). */
export type Hook = { part: string; port: Port; all?: boolean } | { part: string; end: End | null };

type NodeHook = Extract<Hook, { port: Port }>;

/** Where an end's connected, from a node's hook (the box around its segments: all of them, from the side of their row that
 * faces `to`). */
function attachOf(network: Network, hook: NodeHook, to: Point): Attach {
    const node = hook.all ? network.nodes.find((one) => one.id === hook.part) : undefined;
    if (!node) {
        return { node: hook.part, port: hook.port };
    }
    const along = hook.port === "e" || hook.port === "w"; // an end of the row, which its own edges run through
    return { node: hook.part, port: along ? (toLocal(node, to).y < 0 ? "n" : "s") : hook.port, segment: "all" };
}

/** A wire drawn on the canvas, between a node's point and an edge (either way round): it connects the edge's end it
 * was drawn from, or, drawn to the edge, its first free end (its inlet, then its outlet); an edge with neither free
 * isn't changed. Between two nodes, it puts a new edge (no type yet) halfway between them, from the first to the
 * second. An edge to an edge, or a node to itself, changes nothing. */
export function wire(network: Network, from: Hook, to: Hook): Network {
    if ("port" in from && "port" in to) {
        return wireNodes(network, from, to);
    }
    const ends = [from, to];
    const nodeHook = ends.find((one): one is NodeHook => "port" in one);
    const edgeHook = ends.find((one): one is { part: string; end: End | null } => "end" in one);
    if (!nodeHook || !edgeHook) {
        return network;
    }
    const node = network.nodes.find((one) => one.id === wholeOf(nodeHook.part).whole);
    const edge = network.edges.find((one) => one.id === wholeOf(edgeHook.part).whole);
    const end = edge && (edgeHook.end ?? freeEnd(edge));
    if (!node || !edge || !end) {
        return network;
    }
    return connect(network, edge.id, end, attachOf(network, nodeHook, edge));
}

/** The domain of an edge between two nodes: theirs, or, between a fluid node and a solid one, solid (heat moves
 * between them; no fluid flows). */
function edgeDomain(a: Domain, b: Domain): Domain {
    if (a === b) {
        return a;
    }
    return (a === "fluid" && b === "thermal") || (a === "thermal" && b === "fluid") ? "thermal" : a;
}

function wireNodes(network: Network, from: NodeHook, to: NodeHook): Network {
    const first = network.nodes.find((one) => one.id === wholeOf(from.part).whole);
    const second = network.nodes.find((one) => one.id === wholeOf(to.part).whole);
    if (!first || !second || first === second) {
        return network;
    }
    const at = { x: snapToGrid((first.x + second.x) / 2), y: snapToGrid((first.y + second.y) / 2) };
    const made = addPart(network, { domain: edgeDomain(first.domain, second.domain), place: "edge" }, at);
    const withEnds = connect(made.network, made.id, "source", attachOf(network, from, second));
    return connect(withEnds, made.id, "target", attachOf(network, to, first));
}

/** A wire drawn from a node's point and let go on nothing: a new node there, inside the network and in the node's domain, and
 * an edge to it, both with nothing filled in yet. The network with them, and the new node's id. */
export function wireNew(network: Network, from: Hook, at: Point): { network: Network; id: string } | null {
    const first = network.nodes.find((one) => one.id === wholeOf(from.part).whole);
    if (!first || !("port" in from)) {
        return null;
    }
    const made = addPart(network, { domain: first.domain, place: "interior" }, at);
    const node = made.network.nodes.find((one) => one.id === made.id)!;
    return { network: wireNodes(made.network, from, { part: node.id, port: toward(node, first) }), id: made.id };
}

/** A wire's key, as it's selected: its edge's id and which end ("p3:source"), or a sequence's, for its line ("s1:source"). */
export const wireKey = (edgeId: string, end: End): string => `${edgeId}:${end}`;

/** The edge (or sequence) and end a selected wire's key is of, or null for a part's or a note's id. */
export function wireOf(key: string): { edge: string; end: End } | null {
    const [edge, end] = key.split(":");
    return edge && (end === "source" || end === "target") ? { edge, end } : null;
}

/** Which end of an edge a new connection is: its inlet if it has none, else its outlet; null if it has both. */
export const freeEnd = (edge: NetworkEdge): End | null =>
    edge.source === null ? "source" : edge.target === null ? "target" : null;

/** An edge turned around: what flows goes the other way through it. */
export const reverse = (network: Network, edgeId: string): Network => ({
    ...network,
    edges: network.edges.map((one) => (one.id === edgeId ? { ...one, source: one.target, target: one.source } : one)),
});

/** Why a part can't have a name, or null if it can. */
export function nameProblem(network: Network, id: string, name: string): string | null {
    const wanted = name.trim();
    if (!wanted) {
        return "A part needs a name";
    }
    if (wanted.length > 100) {
        return "A part's name can be up to 100 characters";
    }
    const part = partById(network, id);
    const mine = [wanted, ...(part ? namesWithin(network, part, wanted) : [])];
    if (mine.some((one) => one.length > 100)) {
        return "A part's segments have its name with theirs after it, 100 characters at most: make it shorter";
    }
    const taken = partsOf(network).find(
        (one) => one.id !== id && [one.name, ...namesWithin(network, one)].some((name) => mine.includes(name)),
    );
    return taken ? `Another part is called ${wanted}: FullFlow needs each part's name to be its own` : null;
}

/** A part renamed (checked first, with nameProblem). */
export const rename = (network: Network, id: string, name: string): Network =>
    changeItems(network, new Set([id]), (part) => ({ ...part, name: name.trim() }));

/** A part made one of its type choices ("": none), with the settings that choice holds; the settings it had that the
 * new type doesn't have are let go. */
export function setType(network: Network, id: string, choice: TypeChoice | null, kind: PartKind | undefined): Network {
    return changeItems(network, new Set([id]), (part) => {
        if (choice === null) {
            return {
                ...part,
                type: "",
                settings: {},
                inputs: {},
                fitted: {},
                ...(isEdge(part) ? { throttle: null } : {}),
            };
        }
        const keys = new Set((kind?.settings ?? []).map((one) => one.key));
        const same = part.type === choice.type;
        const kept = same ? part.settings : {};
        const settings = Object.fromEntries(Object.entries(kept).filter(([key]) => keys.has(key)));
        return {
            ...part,
            type: choice.type,
            settings: { ...settings, ...choice.fixed },
            inputs: same ? part.inputs : {},
            fitted: same ? part.fitted : {},
            // A gas valve made a liquid one is still the throttle valve it was.
            ...(isEdge(part) ? { throttle: VALVES.includes(choice.type) ? part.throttle : null } : {}),
        };
    });
}

/** Whether another node says what's in the lines that reach a boundary node: following its edges, one at the boundary
 * that an edge points out of, or one inside holding a gas (a tank's ullage, or a gas alone). */
function fedByAnother(network: Network, node: NetworkNode, fluids: ReadonlyMap<string, FluidInfo>): boolean {
    const byId = new Map(network.nodes.map((one) => [one.id, one]));
    const seen = new Set([node.id]);
    const next = [node.id];
    while (next.length > 0) {
        const at = next.pop()!;
        for (const edge of network.edges) {
            const ends = [edge.source?.node, edge.target?.node];
            const other = byId.get(ends[0] === at ? (ends[1] ?? "") : ends[1] === at ? (ends[0] ?? "") : "");
            if (!other || other.domain !== "fluid" || seen.has(other.id)) {
                continue;
            }
            seen.add(other.id);
            if (other.role === "boundary") {
                if (network.edges.some((one) => one.source?.node === other.id)) {
                    return true;
                }
                continue; // held, as this one is: the lines past it are its own to say
            }
            if ((other.mix?.rows ?? []).some((row) => row.fluid && phaseOf(row.fluid, fluids) === "gas")) {
                return true;
            }
            next.push(other.id);
        }
    }
    return false;
}

/** What a fluid node runs as, from what it holds and where it is: the catalog's part and the setup it holds (a tank's
 * mode), or none ("") while what it holds can't be told (a fluid not picked yet, or not known: a user-defined one
 * before the library's read). It's only how the server works the node out, and changes nothing it's asked for or can do:
 * flow goes both ways through every one, at the temperature it holds. At the boundary, a node the edges only point into
 * is an outlet, unless nothing else says what's in the lines that reach it. */
export function runsAs(network: Network, node: NetworkNode, fluids: ReadonlyMap<string, FluidInfo>): TypeChoice | null {
    const phases = (node.mix?.rows ?? []).map((row) => (row.fluid ? phaseOf(row.fluid, fluids) : undefined));
    if (phases.length === 0 || phases.some((one) => one === undefined)) {
        return null;
    }
    const liquid = phases.includes("liquid");
    const gas = phases.includes("gas");
    if (node.role === "interior") {
        return liquid && gas
            ? { type: "tank", label: "Tank, with an ullage", fixed: { mode: "ullage" } }
            : gas
              ? { type: "gas_junction", label: "Gas junction", fixed: {} }
              : { type: "junction", label: "Junction", fixed: {} };
    }
    const into = network.edges.some((edge) => edge.target?.node === node.id);
    const outOf = network.edges.some((edge) => edge.source?.node === node.id);
    if (into && !outOf && fedByAnother(network, node, fluids)) {
        return { type: "outlet", label: "Outlet", fixed: {} };
    }
    return liquid
        ? { type: "tank", label: "Tank, at a fixed pressure", fixed: { mode: "fixed" } }
        : { type: "source", label: "Gas supply", fixed: {} };
}

/** A network with each fluid node's type what it runs as (runsAs): its settings, values over time, and fits kept
 * where the part it now runs as has them, and the node's own (volume, pressure, temperature) always. The editor
 * settles every change, so a node's type follows what it holds and how it's connected. While what it holds can't be
 * told, it keeps everything it had: which of it matters isn't known yet. */
export function settle(
    network: Network,
    fluids: ReadonlyMap<string, FluidInfo>,
    kinds: ReadonlyMap<string, PartKind>,
): Network {
    let changed = false;
    const nodes = network.nodes.map((node) => {
        if (node.domain !== "fluid" || node.mix === null) {
            return node;
        }
        const choice = runsAs(network, node, fluids);
        if (choice === null) {
            if (node.type === "") {
                return node;
            }
            changed = true;
            return { ...node, type: "" };
        }
        const { type, fixed } = choice;
        if (type === node.type && Object.entries(fixed).every(([key, value]) => node.settings[key] === value)) {
            return node;
        }
        changed = true;
        const kind = kinds.get(type);
        const keys = new Set<string>([
            ...NODE_SETTINGS,
            ...(node.segments !== null ? ["length", "roughness"] : []),
            ...(kind?.settings ?? []).map((one) => one.key),
        ]);
        // A boundary node's pressure and temperature may follow values over time whatever it runs as.
        const links = new Set([
            ...(kind?.links ?? []).map((one) => one.key),
            ...(node.role === "boundary" ? ["pressure", "temperature"] : []),
        ]);
        const keep = <T>(from: Record<string, T>, allowed: ReadonlySet<string>) =>
            Object.fromEntries(Object.entries(from).filter(([key]) => allowed.has(key)));
        return {
            ...node,
            type,
            settings: { ...keep(node.settings, keys), ...fixed },
            inputs: keep(node.inputs, links),
            fitted: keep(node.fitted, keys),
        };
    });
    // And the solids' types (solids.ts), the segments (segments.ts), and what's connected across a supernode (supers.ts).
    return settleSupers(settleSegments(settleSolids(changed ? { ...network, nodes } : network)));
}

/** What a fluid node holds, changed. */
export const setMix = (network: Network, id: string, mix: Mix): Network =>
    changeItems(network, new Set([id]), (part) => ({ ...part, mix }));

/** A node made one inside the network (its pressure worked out as it runs: a bottle that blows down) or at its boundary
 * (its pressure given). */
export const setRole = (network: Network, id: string, role: Role): Network => ({
    ...network,
    nodes: network.nodes.map((one) => (one.id === id ? { ...one, role } : one)),
});

/** The fluids (or materials) a network uses, picked in its Properties. */
export const setPicked = (network: Network, which: "fluids" | "materials", refs: string[]): Network => ({
    ...network,
    [which]: [...new Set(refs)],
});

/** A part's setting set (in SI), or put back to its default (undefined): set by hand, it's no longer what a fit found. */
export function setSetting(network: Network, id: string, key: string, value: number | string | undefined): Network {
    return changeItems(network, new Set([id]), (part) => {
        const settings = { ...part.settings };
        if (value === undefined) {
            delete settings[key];
        } else {
            settings[key] = value;
        }
        if (key === "cda") {
            delete settings.cd; // its Cd is this over its orifice's area from here on (cdOf)
        }
        const { [key]: _gone, ...fitted } = part.fitted;
        return { ...part, settings, fitted, caliper: stillMeasured(part.caliper, settings) };
    });
}

/** Where a part's settings were measured, but those that are no longer what was. */
const stillMeasured = (caliper: PartBase["caliper"], settings: Values): PartBase["caliper"] =>
    Object.fromEntries(Object.entries(caliper).filter(([key, one]) => settings[key] === one.value));

/** A setting filled in with what Caliper measured, and marked so. */
export function setMeasuredIn(network: Network, id: string, key: string, from: FromCaliper): Network {
    const filled = key === "bore" ? setCd(network, id, { bore: from.value }) : setSetting(network, id, key, from.value);
    return changeItems(filled, new Set([id]), (part) => ({ ...part, caliper: { ...part.caliper, [key]: from } }));
}

// --- a size: a CdA, however it's typed ----------------------------------------------------------------------------

const areaAcross = (diameter: number): number => (Math.PI * diameter ** 2) / 4;

/** The Cd a part's CdA comes to, through an orifice of its diameter; or, before both are known, the one typed (null: none). */
export function cdOf(settings: Values): number | null {
    const { cd, bore, cda } = settings;
    if (typeof cda === "number" && typeof bore === "number" && bore > 0) {
        return cda / areaAcross(bore);
    }
    return typeof cd === "number" ? cd : null;
}

/** A part's size given as a Cd and its orifice's diameter: one of them set (undefined: cleared), and the CdA the two make,
 * which is what's kept, run, and fitted. The first diameter given to a CdA typed before leaves it as it is: its Cd is told. */
export function setCd(
    network: Network,
    id: string,
    change: { cd?: number | undefined } | { bore?: number | undefined },
): Network {
    const part = partById(network, id);
    if (!part) {
        return network;
    }
    const was = cdOf(part.settings);
    const cd = "cd" in change ? (change.cd ?? null) : was;
    const bore = "bore" in change ? change.bore : part.settings.bore;
    let cda: number | undefined;
    if (cd !== null && typeof bore === "number") {
        cda = cd * areaAcross(bore);
    } else if ("bore" in change && was === null && typeof part.settings.cda === "number") {
        cda = part.settings.cda;
    }
    return changeItems(network, new Set([id]), (one) => {
        const settings = without(one.settings, ["cd", "bore", "cda"]) as Values;
        if (typeof bore === "number") {
            settings.bore = bore;
        }
        if (cda !== undefined) {
            settings.cda = Number(cda.toPrecision(12));
        } else if (cd !== null) {
            settings.cd = cd;
        }
        return {
            ...one,
            settings,
            fitted: without(one.fitted, ["cda"]),
            caliper: stillMeasured(one.caliper, settings),
        };
    });
}

// --- a tank whose liquid and gas aren't mixed ----------------------------------------------------------------------

/** Whether a node inside the network holds a liquid under its own gas, which can be kept apart (Non-mixed tank), or why
 * not. */
export function apartBlocked(node: NetworkNode): string | null {
    const held = (node.mix?.rows ?? []).map((row) => row.fluid);
    const liquid = held.find((one) => one.startsWith("liquid:"))?.slice("liquid:".length);
    return held.length === 2 && liquid !== undefined && held.includes(`gas:${liquid}`)
        ? null
        : "A non-mixed tank holds a liquid and its own gas: Nitrogen (LN2) and Nitrogen, say";
}

/** Whether a node runs with its liquid and gas kept apart: it's set to, and the network lets nodes be (Properties >
 * Models). */
export const isApart = (part: Part, run: RunSettings): boolean =>
    run.unmixed_tanks && part.type === "tank" && part.settings.mixing === "apart";

/** A node's liquid and gas kept apart, or mixed again. */
export function setApart(network: Network, id: string, apart: boolean): Network {
    return changeItems(network, new Set([id]), (part) => {
        const keys = apart ? ["collapse_factor"] : ["mixing", "surface_area", "surface_coefficient", "gas_temperature"];
        const settings = { ...without(part.settings, keys), ...(apart ? { mixing: "apart" } : {}) } as Values;
        return { ...part, settings, fitted: without(part.fitted, keys) };
    });
}

/** A part's settings as they're run: a tank set to be non-mixed is mixed while the network's nodes can't be. */
export const settingsRun = (part: Part, run: RunSettings): Values =>
    part.settings.mixing === "apart" && !isApart(part, run) ? { ...part.settings, mixing: "mixed" } : part.settings;

/** Settings a fit or an anchor found (SI), applied together (one change, to undo at once), each marked as found. */
export function applyFound(
    network: Network,
    found: readonly { part: string; key: string; value: number }[],
    fitted: Fitted,
): Network {
    // What's found on a segmentized node's edges (a friction factor) is the node's.
    const whole = (one: { part: string }) => wholeOf(one.part).whole;
    return changeItems(network, new Set(found.map(whole)), (part) => {
        const mine = found.filter((one) => whole(one) === part.id);
        return {
            ...part,
            settings: { ...part.settings, ...Object.fromEntries(mine.map((one) => [one.key, one.value])) },
            fitted: {
                ...part.fitted,
                ...Object.fromEntries(
                    // Fitted again, it still goes back to what it was before the first fit.
                    mine.map((one) => [
                        one.key,
                        { ...fitted, before: part.fitted[one.key]?.before ?? part.settings[one.key] ?? null },
                    ]),
                ),
            },
        };
    });
}

/** A part's value over time for a link (pressure, command) set, or let go (null: back to its constant). */
export function setInput(network: Network, id: string, key: string, input: BoundaryInput | null): Network {
    return changeItems(network, new Set([id]), (part) => {
        const inputs = { ...part.inputs };
        if (input === null) {
            delete inputs[key];
        } else {
            inputs[key] = input;
        }
        return { ...part, inputs };
    });
}

/** Every value over time a network has: a part's (pressure, temperature, heat), a timer's (its valve's command), and a
 * controller's target; each with what it's on, and its key in a run's series and a test config's follows. */
export const inputsOf = (network: Network): { id: string; key: string; follows: string; input: BoundaryInput }[] => [
    ...partsOf(network).flatMap((part) =>
        Object.entries(part.inputs).map(([key, input]) => ({ id: part.id, key, follows: `${part.id}.${key}`, input })),
    ),
    ...network.sequences.flatMap((one) =>
        one.input === null
            ? []
            : one.kind === "timer"
              ? [{ id: one.id, key: "command", follows: `${one.target ?? one.id}.command`, input: one.input }]
              : [{ id: one.id, key: "target", follows: `${one.id}.target`, input: one.input }],
    ),
];

/** A fitted setting put back to what it was before its fit (or anchor). */
export function revertFit(network: Network, id: string, key: string): Network {
    const part = partById(network, id);
    const before = part?.fitted[key]?.before;
    return part?.fitted[key] ? setSetting(network, id, key, before ?? undefined) : network;
}

/** A part's description, or a custom part's fields. */
export const describe = (network: Network, id: string, description: string): Network =>
    changeItems(network, new Set([id]), (part) => ({ ...part, description }));

export const setFields = (network: Network, id: string, fields: CustomField[]): Network =>
    changeItems(network, new Set([id]), (part) => ({ ...part, fields }));

/** A note changed: its text or size. */
export const changeNote = (network: Network, id: string, change: Partial<Pick<Note, "text" | "w" | "h">>): Network =>
    changeItems(
        network,
        new Set([id]),
        (one) => one,
        (one) => ({ ...one, ...change }),
    );

/** Parts, notes, and wires taken out, and supernodes, with what's in them: an edge that went to a node taken out, or whose
 * wire was, isn't connected there any more. */
export function removeItems(network: Network, chosen: ReadonlySet<string>): Network {
    const ids = withContents(network, chosen);
    const cut = new Set([...ids].filter((id) => wireOf(id) !== null)); // a sequence's lines are keyed as an edge's are
    const gone = (end: Attach | null) => (end !== null && ids.has(end.node) ? null : end);
    const loose = (edge: NetworkEdge, end: End) => (cut.has(wireKey(edge.id, end)) ? null : gone(edge[end]));
    const kept = <T>(keyed: Record<string, T>) =>
        Object.fromEntries(Object.entries(keyed).filter(([key]) => !ids.has(wholeOf(key.split(".", 1)[0]!).whole)));
    return {
        ...network,
        tests: network.tests.map((test) => ({ ...test, measured: kept(test.measured), follows: kept(test.follows) })),
        nodes: network.nodes.filter((one) => !ids.has(one.id)),
        edges: network.edges
            .filter((one) => !ids.has(one.id))
            .map((one) => ({ ...one, source: loose(one, "source"), target: loose(one, "target") })),
        // A valve's sequences go with it; one that read a part taken out reads nothing, until it's connected again.
        sequences: network.sequences
            .filter((one) => !ids.has(one.id) && !(one.target !== null && ids.has(one.target)))
            .map((one) => {
                const unread = one.source !== null && ids.has(wholeOf(one.source).whole);
                return {
                    ...one,
                    source: unread || cut.has(wireKey(one.id, "source")) ? null : one.source,
                    target: cut.has(wireKey(one.id, "target")) ? null : one.target,
                };
            }),
        notes: network.notes.filter((one) => !ids.has(one.id)),
        supers: network.supers
            .filter((one) => !ids.has(one.id))
            .map((one) =>
                one.joins.some((join) => ids.has(join.item))
                    ? { ...one, joins: one.joins.filter((join) => !ids.has(join.item)) }
                    : one,
            ),
    };
}

/** Copies of parts, notes, and supernodes with what's in them, `by` from them, each with an id (and a part, a name) of its own: an edge copied with the
 * nodes it goes to goes to their copies, and to the same node where only it was copied. A valve's sequences are copied with
 * it, and read the copy of what they read where that's copied too. The network with them, and their ids. */
export function duplicateItems(
    network: Network,
    chosen: ReadonlySet<string>,
    by: Point,
    skip: ReadonlySet<string> = new Set(), // parts whose names the copies can take, by id: those pasteItems takes out
): { network: Network; ids: Set<string> } {
    const ids = withContents(network, chosen);
    const newIds = new Map<string, string>();
    const takenIds = new Set<string>();
    const takenNames = new Set<string>();
    const supers: Supernode[] = [];
    const gems = network.supers.filter((each) => ids.has(each.id));
    for (const one of gems) {
        newIds.set(one.id, nextSuperId([...network.supers, ...[...newIds.values()].map((id) => ({ id }))]));
    }
    /** Where a copy goes: with its supernode, as it was in it, where that's copied; else `by` from the first. */
    const beside = <T extends Point & { within?: string }>(one: T): T => {
        const within = one.within === undefined ? undefined : newIds.get(one.within);
        return within === undefined ? { ...one, x: one.x + by.x, y: one.y + by.y } : { ...one, within };
    };
    supers.push(...gems.map((one) => ({ ...beside(one), id: newIds.get(one.id)! })));
    const place = <T extends { id: string; x: number; y: number; within?: string }>(one: T): T => {
        const id = nextId(network, takenIds);
        takenIds.add(id);
        newIds.set(one.id, id);
        return { ...beside(one), id };
    };
    const copy = <T extends Part>(part: T): T => {
        const name = freeName(network, part.name, takenNames, skip);
        takenNames.add(name);
        return { ...place(part), name, piper: null }; // a copy is FullFlow's own: its Piper part is the first's
    };
    const nodes = network.nodes.filter((one) => ids.has(one.id)).map(copy);
    const moved = (end: Attach | null) => (end === null ? null : { ...end, node: newIds.get(end.node) ?? end.node });
    const edges = network.edges
        .filter((one) => ids.has(one.id))
        .map(copy)
        .map((one) => ({ ...one, source: moved(one.source), target: moved(one.target) }))
        .map((one) =>
            one.source !== null && one.target !== null && one.source.node === one.target.node
                ? { ...one, target: null }
                : one,
        );
    const notes = network.notes.filter((one) => ids.has(one.id)).map(place);
    const reading = (source: string) => {
        const { whole } = wholeOf(source);
        return `${newIds.get(whole) ?? whole}${source.slice(whole.length)}`;
    };
    const sequences: Sequence[] = [];
    const kept = network.sequences.filter((one) => !skip.has(one.id));
    for (const one of sequencesWith(network, ids)) {
        const id = nextSequenceId([...network.sequences, ...sequences]);
        newIds.set(one.id, id);
        const target = one.target === null ? null : (newIds.get(one.target) ?? null);
        sequences.push({
            ...beside(one),
            id,
            name: freeSequenceName([...kept, ...sequences], one.name),
            source: one.source === null ? null : reading(one.source),
            // A valve has one timer: a copy of a timer alone has none to move yet.
            target: target ?? (one.kind === "link" ? one.target : null),
        });
    }
    const made = new Set(supers.map((one) => one.id));
    const inCopied = (one: { within?: string }) => one.within !== undefined && made.has(one.within);
    /** Whether something copied in a supernode, or in one in it, is still connected to a part outside it that wasn't copied. */
    const reached = (superId: string, item: string) => {
        const inner = withContents({ ...network, nodes, edges, notes, sequences, supers }, new Set([superId]));
        return (
            edges.some((one) => inner.has(one.id) && (one.source?.node === item || one.target?.node === item)) ||
            sequences.some(
                (one) => inner.has(one.id) && (one.target === item || wholeOf(one.source ?? "").whole === item),
            )
        );
    };
    return {
        network: {
            ...network,
            nodes: [...network.nodes, ...nodes],
            edges: [...network.edges, ...edges],
            sequences: [...network.sequences, ...sequences],
            notes: [...network.notes, ...notes],
            // What was connected across a copied supernode is across its copy where the copy has it too (settleSupers), or
            // where it was copied with it.
            supers: [
                ...network.supers,
                ...supers.map((one) => ({
                    ...one,
                    joins: one.joins.flatMap((join) => {
                        const item = newIds.get(join.item);
                        const across = item !== undefined || reached(one.id, join.item);
                        return across ? [{ ...join, item: item ?? join.item }] : [];
                    }),
                })),
            ],
        },
        // What's selected then: the copies, but for what's in a supernode.
        ids: new Set(
            [...newIds.values()].filter(
                (id) =>
                    ![...nodes, ...edges, ...notes, ...sequences, ...supers].some(
                        (one) => one.id === id && inCopied(one),
                    ),
            ),
        ),
    };
}

/** What's copied, to paste: parts and notes as they were. */
export interface Copied {
    nodes: NetworkNode[];
    edges: NetworkEdge[];
    sequences: Sequence[];
    notes: Note[];
    supers: Supernode[];
}

/** The sequences copied with parts: those picked, and what moves the valves that are. */
const sequencesWith = (network: Network, ids: ReadonlySet<string>): Sequence[] =>
    network.sequences.filter((one) => ids.has(one.id) || (one.target !== null && ids.has(one.target)));

export function copyItems(network: Network, chosen: ReadonlySet<string>): Copied {
    const ids = withContents(network, chosen);
    return {
        nodes: network.nodes.filter((one) => ids.has(one.id)),
        edges: network.edges.filter((one) => ids.has(one.id)),
        sequences: sequencesWith(network, ids),
        notes: network.notes.filter((one) => ids.has(one.id)),
        supers: network.supers.filter((one) => ids.has(one.id)),
    };
}

/** What's copied put in a network, its middle at `at`, as duplicateItems puts copies: an edge goes to the copy of a
 * node pasted with it, or to the node itself if it's still in the network. */
export function pasteItems(network: Network, copied: Copied, at: Point): { network: Network; ids: Set<string> } {
    const parts = [...copied.nodes, ...copied.edges, ...copied.notes, ...copied.supers];
    // Its middle is that of what's not in a supernode copied with it: what is stays as it was in there.
    const copiedSupers = new Set(copied.supers.map((one) => one.id));
    const outside = <T extends { within?: string }>(one: T) =>
        one.within === undefined || !copiedSupers.has(one.within);
    const placed: (Point & { within?: string })[] = parts;
    const all = parts.length > 0 ? placed.filter(outside) : copied.sequences;
    if (all.length === 0) {
        return { network, ids: new Set() };
    }
    const middle = {
        x: (Math.min(...all.map((one) => one.x)) + Math.max(...all.map((one) => one.x))) / 2,
        y: (Math.min(...all.map((one) => one.y)) + Math.max(...all.map((one) => one.y))) / 2,
    };
    // The copies, given ids and names in the network they're pasted in, by duplicating them there: an edge copied
    // without its nodes keeps going to them, if they're still there.
    const mark = (id: string) => `\u0000${id}`;
    const present = new Set(network.nodes.map((one) => one.id));
    const pastedNode = new Set(copied.nodes.map((one) => one.id));
    const end = (attach: Attach | null): Attach | null =>
        attach === null
            ? null
            : pastedNode.has(attach.node)
              ? { ...attach, node: mark(attach.node) }
              : present.has(attach.node)
                ? attach
                : null;
    const pastedPart = new Set([...copied.nodes, ...copied.edges].map((one) => one.id));
    const there = (id: string, whole: string): string | null =>
        pastedPart.has(whole) ? mark(id) : partById(network, whole) ? id : null;
    /** A copy to paste: in its supernode, where that's copied too, and otherwise wherever it's pasted. */
    const loose = <T extends { within?: string }>({ within, ...one }: T) => ({
        ...one,
        ...(within !== undefined && copiedSupers.has(within) ? { within: mark(within) } : {}),
    });
    const withCopied: Network = {
        ...network,
        nodes: [...network.nodes, ...copied.nodes.map((one) => ({ ...loose(one), id: mark(one.id) }))],
        edges: [
            ...network.edges,
            ...copied.edges.map((one) => ({
                ...loose(one),
                id: mark(one.id),
                source: end(one.source),
                target: end(one.target),
            })),
        ],
        sequences: [
            ...network.sequences,
            ...copied.sequences.map((one) => ({
                ...loose(one),
                id: mark(one.id),
                source: one.source === null ? null : there(one.source, wholeOf(one.source).whole),
                target: one.target === null ? null : there(one.target, one.target),
            })),
        ],
        notes: [...network.notes, ...copied.notes.map((one) => ({ ...loose(one), id: mark(one.id) }))],
        supers: [
            ...network.supers,
            ...copied.supers.map((one) => ({
                ...loose(one),
                id: mark(one.id),
                joins: one.joins.flatMap((join) => {
                    const known = pastedPart.has(join.item) || copied.sequences.some((each) => each.id === join.item);
                    return known ? [{ ...join, item: mark(join.item) }] : partById(network, join.item) ? [join] : [];
                }),
            })),
        ],
    };
    const temporary = new Set([...parts, ...copied.sequences].map((one) => mark(one.id)));
    const pasted = duplicateItems(withCopied, temporary, { x: at.x - middle.x, y: at.y - middle.y }, temporary);
    return { network: removeItems(pasted.network, temporary), ids: pasted.ids };
}

// --- Piper ---------------------------------------------------------------------------------------------------------

/** Where a node of a diagram's model goes: a tank at a fixed pressure, a gas supply, and an outlet are at the network's
 * boundary; a tank with an ullage and a point lines meet at are inside it. */
const roleOfModel = (type: string, settings: Values): Role =>
    type === "source" || type === "outlet" || (type === "tank" && settings.mode !== "ullage") ? "boundary" : "interior";

// A node's points by the way they face, a quarter turn at a time, from the right going clockwise (y is down).
const AROUND: Port[] = ["e", "se", "s", "sw", "w", "nw", "n", "ne"];

/** The point of a node at `from` that faces `to` (an edge's middle). */
function toward(from: Point, to: Point): Port {
    if ((from.x === to.x && from.y === to.y) || ![from.x, from.y, to.x, to.y].every(Number.isFinite)) {
        return "e";
    }
    const turns = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4));
    return AROUND[((turns % 8) + 8) % 8]!;
}

/** What a part is now, as a part linked to Piper is compared with what it was when it was taken. */
export const takenOf = (part: Part): Taken => ({
    name: part.name,
    type: part.type,
    settings: { ...part.settings },
    mix: part.mix,
});

const sameValue = (a: number | string | undefined, b: number | string | undefined): boolean =>
    typeof a === "number" && typeof b === "number"
        ? Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-30)
        : a === b;

/** Whether a node holds all that Piper says it does (said): each fluid it names, at its fraction, if that's said. What it
 * leaves blank can be anything. */
function hasMix(mix: Mix | null, said: Mix | null): boolean {
    if (mix === null || said === null) {
        return mix === said;
    }
    const known = said.rows.filter((row) => row.fluid);
    if (known.length === said.rows.length && known.every((row) => row.x !== null)) {
        return JSON.stringify(mix) === JSON.stringify(said);
    }
    return known.every((row) =>
        mix.rows.some(
            (one) => one.fluid === row.fluid && (row.x === null || (one.x === row.x && mix.basis === said.basis)),
        ),
    );
}

/** What a node holds made what Piper says it does (said), with what that leaves blank as it's filled in here (mix). */
function filledIn(said: Mix | null, mix: Mix | null): Mix | null {
    if (mix === null || said === null || hasMix(mix, said)) {
        return mix;
    }
    const amounts = said.rows.some((row) => row.x !== null);
    if (mix.rows.length !== said.rows.length || (amounts && mix.basis !== said.basis)) {
        return said;
    }
    return {
        basis: mix.basis,
        rows: said.rows.map((row, at) => ({
            fluid: row.fluid || mix.rows[at]!.fluid,
            x: row.x ?? mix.rows[at]!.x,
        })),
    };
}

/** Whether a setting's value over time stands in for it: a boundary value's. (A valve's timer leaves its fixed position as it
 * was.) */
const overTime = (part: Part, key: string): boolean => part.inputs[key] !== undefined;

/**
 * Whether a part is what it was taken as: its name, an edge's type, a node's concentration, and its settings, but for
 * what Piper doesn't say (filled in here), what the editor settles for itself (a node's type and its tank's mode, which
 * follow what it holds and how it's connected), and settings its type doesn't have (let go as it's settled).
 */
export function sameAsTaken(part: Part, taken: Taken, kind: PartKind | undefined): boolean {
    const now = takenOf(part);
    if (now.name !== taken.name || (isEdge(part) && now.type !== taken.type)) {
        return false;
    }
    if (!hasMix(now.mix, taken.mix)) {
        return false;
    }
    const node = !isEdge(part);
    const has = new Set<string>([...(kind?.settings ?? []).map((one) => one.key), ...(node ? NODE_SETTINGS : [])]);
    for (const key of Object.keys(taken.settings)) {
        if ((node && key === "mode") || (kind && !has.has(key))) {
            continue;
        }
        if (!sameValue(now.settings[key], taken.settings[key]) || overTime(part, key)) {
            return false;
        }
    }
    return true;
}

/**
 * A diagram's model (piperLink.ts) as parts of a network, settled as the editor settles them (a node runs as what it
 * holds, worked out as a network from before nodes held fluids is), each linked to its Piper part as it is now. Ids are
 * the model's: addFromPiper gives them the network's. Each part's name is its own, as FullFlow needs.
 */
export function partsOfModel(
    model: PiperModel,
    fluids: ReadonlyMap<string, FluidInfo>,
    kinds: ReadonlyMap<string, PartKind>,
): Network {
    const names = new Set<string>();
    const nameOf = (wanted: string): string => {
        let name = wanted.trim().slice(0, 100) || "Part";
        for (let number = 2; names.has(name); number++) {
            name = `${wanted.trim().slice(0, 90) || "Part"} ${number}`;
        }
        names.add(name);
        return name;
    };
    const base = (one: PiperModel["parts"][number]): PartBase => ({
        id: one.id,
        domain: "fluid",
        type: one.type,
        name: nameOf(one.name),
        x: snapToGrid(one.x),
        y: snapToGrid(one.y),
        rotation: 0,
        flip: false,
        settings: without(one.settings, WORKED_OUT) as Values,
        links: { ...one.links }, // what Piper's instruments on it read, by channel (measuredFromPiper)
        fields: [],
        description: "",
        inputs: {},
        fitted: {},
        caliper: {},
        mix: null,
        piper: null,
    });
    const nodes: NetworkNode[] = model.parts
        .filter((one) => one.place === "node")
        .map((one) => ({ ...base(one), role: roleOfModel(one.type, one.settings), vault: null, segments: null }));
    const at = new Map(nodes.map((one) => [one.id, one]));
    const attach = (node: string | null, edge: Point): Attach | null => {
        const found = node === null ? undefined : at.get(node);
        return found ? { node: found.id, port: toward(found, edge) } : null;
    };
    const edges: NetworkEdge[] = model.parts
        .filter((one) => one.place === "edge")
        .map((one) => {
            const made = base(one);
            return { ...made, source: attach(one.source, made), target: attach(one.target, made), throttle: null };
        });
    const settled = settle(converted({ ...emptyNetwork(), nodes, edges }, true), fluids, kinds);
    const of = new Map(model.parts.map((one) => [one.id, one]));
    const link = <T extends Part>(part: T): T => ({
        ...part,
        piper: {
            diagram: model.diagram,
            id: part.id,
            from: of.get(part.id)?.from.slice(0, 64) ?? [],
            symbol: of.get(part.id)?.symbol ?? null,
            taken: takenOf(part),
        },
    });
    return { ...settled, nodes: settled.nodes.map(link), edges: settled.edges.map(link) };
}

/** The parts of a network linked to a diagram, by their ids in its model. */
const linkedTo = (network: Network, diagram: number): Map<string, Part> =>
    new Map(partsOf(network).flatMap((one) => (one.piper?.diagram === diagram ? [[one.piper.id, one] as const] : [])));

/** A network connected to a diagram (listed under Import), or with its name and version as now read. */
export function connectDiagram(network: Network, diagram: PiperDiagram): Network {
    const others = network.piper.filter((one) => one.diagram !== diagram.diagram);
    const index = network.piper.findIndex((one) => one.diagram === diagram.diagram);
    const piper = [...others];
    piper.splice(index === -1 ? others.length : index, 0, diagram);
    return { ...network, piper };
}

/**
 * A diagram's parts (partsOfModel's) added to a network: all of them, or those picked (by their ids in its model),
 * with the nodes the picked edges go to. They're laid out as on the P&ID, their middle at `at` (null: to the right of
 * what's there). A part already in the network, linked to the same Piper part, isn't added again: what's added is
 * connected to it. The diagram's connected, at the version they were taken from. The network, and the ids added.
 */
export function addFromPiper(
    network: Network,
    made: Network,
    model: Pick<PiperModel, "diagram" | "name" | "version">,
    picked: ReadonlySet<string> | null,
    at: Point | null,
    level = "", // the supernode they're added in: laid out beside what's there
): { network: Network; ids: Set<string> } {
    const already = linkedTo(network, model.diagram);
    const chosen = new Set(picked ?? partsOf(made).map((one) => one.id));
    for (const edge of made.edges.filter((one) => chosen.has(one.id))) {
        for (const end of [edge.source, edge.target]) {
            if (end) {
                chosen.add(end.node);
            }
        }
    }
    const adding = partsOf(made).filter((one) => chosen.has(one.id) && !already.has(one.id));
    const connected = connectDiagram(network, { diagram: model.diagram, name: model.name, version: model.version });
    if (adding.length === 0) {
        return { network: connected, ids: new Set() };
    }
    const xs = adding.map((one) => one.x);
    const ys = adding.map((one) => one.y);
    const box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    const there = itemsOf(network).filter((one) => (one.within ?? "") === level);
    const shift =
        at !== null && Number.isFinite(at.x) && Number.isFinite(at.y)
            ? { x: at.x - (box.x0 + box.x1) / 2, y: at.y - (box.y0 + box.y1) / 2 }
            : there.length > 0
              ? {
                    x: Math.max(...there.map((one) => one.x)) + 160 - box.x0,
                    y: Math.min(...there.map((one) => one.y)) - box.y0,
                }
              : { x: 0, y: 0 };
    const dx = snapToGrid(shift.x);
    const dy = snapToGrid(shift.y);
    const takenIds = new Set<string>();
    const takenNames = new Set<string>();
    const ids = new Map<string, string>(); // a model id: its part's id in the network
    const place = <T extends Part>(part: T): T => {
        const id = nextId(connected, takenIds);
        takenIds.add(id);
        ids.set(part.id, id);
        const name = freeName(connected, part.name, takenNames);
        takenNames.add(name);
        const piper = part.piper && { ...part.piper, taken: { ...part.piper.taken, name } };
        return { ...part, id, name, x: part.x + dx, y: part.y + dy, piper };
    };
    const nodes = made.nodes.filter((one) => adding.includes(one)).map(place);
    const placed = new Map([...connected.nodes, ...nodes].map((one) => [one.id, one]));
    const end = (attach: Attach | null, edge: Point): Attach | null => {
        if (attach === null) {
            return null;
        }
        const id = ids.get(attach.node) ?? already.get(attach.node)?.id;
        const node = id === undefined ? undefined : placed.get(id);
        return node ? { node: node.id, port: toward(node, edge) } : null;
    };
    const edges = made.edges
        .filter((one) => adding.includes(one))
        .map(place)
        .map((one) => ({ ...one, source: end(one.source, one), target: end(one.target, one) }));
    return {
        network: {
            ...connected,
            nodes: [...connected.nodes, ...nodes],
            edges: [...connected.edges, ...edges],
            fluids: [...new Set([...connected.fluids, ...made.fluids])],
        },
        ids: new Set(ids.values()),
    };
}

/** How a linked part stands with its Piper part: changed here since it was taken (its dot gray: Revert to link puts
 * it back), changed in Piper since (marked to refresh), or gone from the diagram (the link's broken). */
export interface LinkState {
    edited: boolean;
    changed: boolean;
    broken: boolean;
}

/** A linked part's state, against its diagram's parts as they are now (fresh, by their ids in its model: undefined
 * while they haven't been read). Null for a part not linked. */
export function linkStateOf(
    part: Part,
    fresh: ReadonlyMap<string, Taken> | undefined,
    kind: PartKind | undefined,
): LinkState | null {
    if (!part.piper) {
        return null;
    }
    const now = fresh?.get(part.piper.id);
    const edited = !sameAsTaken(part, part.piper.taken, kind);
    const changed = now !== undefined && !sameTaken(now, part.piper.taken, kind);
    return { edited, changed, broken: fresh !== undefined && now === undefined };
}

/** One of a linked part's values, against what it was taken as: its name, an edge's type, a node's concentration
 * ("mix"), or a setting by its key. Null for one that isn't Piper's: the P&ID doesn't say it. */
export function linkedValue(part: Part, key: string): "linked" | "edited" | null {
    if (!part.piper) {
        return null;
    }
    const { taken } = part.piper;
    if (key === "mix") {
        const said = taken.mix?.rows.some((row) => row.fluid) ?? false;
        return !said ? null : hasMix(part.mix, taken.mix) ? "linked" : "edited";
    }
    if (key === "name" || key === "type") {
        return JSON.stringify(part[key]) === JSON.stringify(taken[key]) ? "linked" : "edited";
    }
    if (taken.settings[key] === undefined) {
        return null;
    }
    return !overTime(part, key) && sameValue(part.settings[key], taken.settings[key]) ? "linked" : "edited";
}

/** Whether a value a part was taken with was only a default, which parts came over with (as if Piper said it) until
 * they came over with what the P&ID says alone. Its being gone since is no change in Piper. */
const wasDefault = (kind: PartKind | undefined, key: string, value: number | string | undefined): boolean =>
    sameValue(value, kind?.settings.find((one) => one.key === key)?.default ?? undefined);

/** Whether what a node holds is the same in Piper as when it was taken, but for a default it was taken with. */
function sameMix(now: Mix | null, then: Mix | null): boolean {
    if (now === null || then === null) {
        return now === then;
    }
    return (
        now.basis === then.basis &&
        now.rows.length === then.rows.length &&
        now.rows.every((row, index) => {
            const was = then.rows[index]!;
            const fluid = row.fluid === was.fluid || (!row.fluid && [LIQUID_BEFORE, GAS_BEFORE].includes(was.fluid));
            return fluid && (row.x === was.x || row.x === null);
        })
    );
}

/** Whether a Piper part is as it was when it was taken. A type isn't told ("") while a node's fluid isn't said. */
const sameTaken = (now: Taken, then: Taken, kind: PartKind | undefined): boolean =>
    now.name === then.name &&
    (now.type === then.type || !now.type || !then.type) &&
    sameMix(now.mix, then.mix) &&
    [...new Set([...Object.keys(now.settings), ...Object.keys(then.settings)])].every(
        (key) =>
            sameValue(now.settings[key], then.settings[key]) ||
            (now.settings[key] === undefined && wasDefault(kind, key, then.settings[key])),
    );

/** A linked part made what its Piper part is (fresh: as it is now; else as it was taken): its name (unless another
 * part has it), an edge's type, a node's concentration, and its settings, which are no longer what a fit found, nor
 * values over time. What Piper doesn't say stays as it was filled in here. */
export function revertToLink(network: Network, id: string, fresh?: Taken, kind?: PartKind): Network {
    return changeItems(network, new Set([id]), (part) => {
        if (!part.piper) {
            return part;
        }
        const to = fresh ?? part.piper.taken;
        const name = freeName(network, to.name, new Set(), new Set([id]));
        const was = part.piper.taken.settings;
        const own = (key: string) =>
            !(key in to.settings) &&
            (!isEdge(part) || part.type === to.type) &&
            (!(key in was) || wasDefault(kind, key, was[key]));
        const owned = <T>(from: Record<string, T>) =>
            Object.fromEntries(Object.entries(from).filter(([key]) => own(key)));
        return {
            ...part,
            name,
            type: isEdge(part) ? to.type : part.type,
            settings: { ...owned(part.settings), ...to.settings },
            inputs: without(part.inputs, Object.keys(to.settings)),
            mix: filledIn(to.mix, part.mix),
            fitted: owned(part.fitted),
            piper: { ...part.piper, taken: { ...to, name } },
        };
    });
}

/** Every part linked to a diagram that its Piper part has changed since, and that hasn't been changed here, made what
 * it is now; and the diagram marked as read at that version. A part changed here is left for Revert to link. */
export function refreshDiagram(
    network: Network,
    diagram: PiperDiagram,
    fresh: ReadonlyMap<string, Taken>,
    kinds: ReadonlyMap<string, PartKind>,
): Network {
    let next = connectDiagram(network, diagram);
    for (const part of partsOf(network)) {
        const state = part.piper?.diagram === diagram.diagram ? linkStateOf(part, fresh, kinds.get(part.type)) : null;
        if (state && state.changed && !state.edited) {
            next = revertToLink(next, part.id, fresh.get(part.piper!.id), kinds.get(part.type));
        }
    }
    return next;
}

/** A diagram let go: no longer listed under Import, and its parts no longer linked to it (they stay as they are). */
export const disconnectDiagram = (network: Network, diagram: number): Network => ({
    ...network,
    piper: network.piper.filter((one) => one.diagram !== diagram),
    nodes: network.nodes.map((one) => (one.piper?.diagram === diagram ? { ...one, piper: null } : one)),
    edges: network.edges.map((one) => (one.piper?.diagram === diagram ? { ...one, piper: null } : one)),
});

// --- test configs --------------------------------------------------------------------------------------------------

/** The test config picked, if there is one. */
export const activeTest = (network: Network): TestConfig | undefined =>
    network.tests.find((one) => one.id === network.test);

/** A new test config, picked: a copy of the one picked (what each part's measured by, and follows), for another test
 * of the same system, whose channels are most often named the same; or an empty one. */
export function addTest(network: Network): { network: Network; id: string } {
    const taken = new Set(network.tests.map((one) => one.id));
    let number = network.tests.length + 1;
    while (taken.has(`t${number}`)) {
        number++;
    }
    const id = `t${number}`;
    const names = new Set(network.tests.map((one) => one.name));
    let name = `Test ${network.tests.length + 1}`;
    for (let more = network.tests.length + 2; names.has(name); more++) {
        name = `Test ${more}`;
    }
    const from = activeTest(network);
    const test: TestConfig = {
        id,
        name,
        dataset: from?.dataset ?? null,
        test: from?.test ?? "",
        start: from?.start ?? 0,
        measured: structuredClone(from?.measured ?? {}),
        follows: { ...(from?.follows ?? {}) },
    };
    return { network: { ...network, tests: [...network.tests, test], test: id }, id };
}

/** Which test config is picked ("": none). */
export const pickTest = (network: Network, id: string): Network => ({ ...network, test: id });

/** A test config renamed, or given its Yorg test and where in it the run starts. */
export const changeTest = (
    network: Network,
    id: string,
    change: Partial<Pick<TestConfig, "name" | "dataset" | "test" | "start">>,
): Network => ({ ...network, tests: network.tests.map((one) => (one.id === id ? { ...one, ...change } : one)) });

/** A test config taken out: the one before it is picked, if it was. */
export function removeTest(network: Network, id: string): Network {
    const at = network.tests.findIndex((one) => one.id === id);
    const tests = network.tests.filter((one) => one.id !== id);
    const test = network.test === id ? (tests[Math.max(0, at - 1)]?.id ?? "") : network.test;
    return { ...network, tests, test };
}

/** What a part's link is measured by in the picked test config, or not (null). Anchoring an edge's flow lets its ΔP
 * go, and its ΔP its flow: both move the same CdA. */
export function setMeasured(network: Network, partId: string, link: string, measured: Measured | null): Network {
    const test = activeTest(network);
    if (!test) {
        return network;
    }
    const key = `${partId}.${link}`;
    const next = { ...test.measured };
    if (measured === null) {
        delete next[key];
    } else {
        next[key] = measured;
        const part = partById(network, partId);
        if (measured.anchor && part && isEdge(part)) {
            for (const other of ["flow", "pressure_drop"].filter((one) => one !== link)) {
                const was = next[`${partId}.${other}`];
                if (was?.anchor) {
                    next[`${partId}.${other}`] = { ...was, anchor: false };
                }
            }
        }
    }
    return {
        ...network,
        tests: network.tests.map((one) => (one.id === test.id ? { ...one, measured: next } : one)),
    };
}

/** The channel a boundary value linked to Yorg follows in the picked test config (null: the one it was linked to). */
export function setFollows(network: Network, key: string, channel: string | null): Network {
    const test = activeTest(network);
    if (!test) {
        return network;
    }
    const follows = { ...test.follows };
    if (channel === null) {
        delete follows[key];
    } else {
        follows[key] = channel;
    }
    return { ...network, tests: network.tests.map((one) => (one.id === test.id ? { ...one, follows } : one)) };
}

/** What keeps a network from being run, part by part: a fluid part with no type yet, an edge that isn't connected at
 * both ends. Shown as a red dot on each (and what it says, on hover and in the inspector). */
/** What's wrong with a part's settings for a run, if anything: one that has no value (none set, and no default), or is
 * out of its limits; the settings that don't apply as it's set up aren't read. Its starting values too: an interior
 * node's pressure and temperature, say. */
function settingProblem(part: Part, kind: PartKind, network: Network): string | null {
    const all: Values = { ...defaultsOf(kind), ...settingsRun(part, network.run) };
    for (const setting of kind.settings) {
        if (!applies(setting.only_when, all)) {
            continue;
        }
        const value = all[setting.key];
        if (value === undefined || value === "" || (typeof value === "number" && !Number.isFinite(value))) {
            if (setting.optional) {
                continue;
            }
            if (setting.key === "cda" && all.size_by === "cd") {
                return cdOf(all) === null ? "Set its Cd" : "Set its orifice diameter";
            }
            return `Set its ${nameIn(sizeLabel(setting.label, all.size_by, network.units))}`;
        }
        if (typeof value === "number") {
            if (
                (setting.minimum !== null && value < setting.minimum) ||
                (setting.maximum !== null && value > setting.maximum)
            ) {
                return `Its ${nameIn(setting.label)} is out of its limits`;
            }
        } else if (setting.choices.length > 0 && !setting.choices.includes(value)) {
            return `Its ${nameIn(setting.label)} isn't one it can be`;
        }
    }
    if (!isEdge(part) && isApart(part, network.run)) {
        const blocked = apartBlocked(part);
        if (blocked || network.run.gas_model === "ideal") {
            return `${blocked ?? "A non-mixed tank needs real gases (Properties > Models)"}: turn Non-mixed tank off`;
        }
    }
    return part.type === "relief_valve" ? reliefProblem(part.settings) : null;
}

/** A CdA's label as it's given: "Cv when open" (or Kv, as the units have it), "Cd when open". */
export const sizeLabel = (label: string, by: number | string | undefined, units: NetworkUnits): string =>
    by === "cv"
        ? label.replace("CdA", unitOf("flowCoef", units.setup).label)
        : by === "cd"
          ? label.replace("CdA", "Cd")
          : label;

/** A setting's label as it reads in a sentence, its symbols as they are: "set pressure", "CdA fully open". */
const nameIn = (label: string): string =>
    label
        .split(" ")
        .map((word) => (word.length === 1 || /[A-Z]/.test(word.slice(1)) ? word : word.toLowerCase()))
        .join(" ");

const pressureOf = (value: number | string | undefined): number | null => (typeof value === "number" ? value : null);

/**
 * Where a relief valve starts to open and how far that is below its set pressure (a share of it), one from the other:
 * whichever is set (server: catalog.cracking_pressure). Null: what it takes isn't set yet.
 */
export function crackingOf(settings: Values): { pressure: number | null; margin: number | null } {
    const full = pressureOf(settings.set_pressure);
    const pressure = pressureOf(settings.cracking_pressure);
    const margin = pressureOf(settings.cracking_margin);
    return {
        pressure: pressure ?? (full !== null && margin !== null ? full * (1 - margin) : null),
        margin: margin ?? (full !== null && full > 0 && pressure !== null ? 1 - pressure / full : null),
    };
}

/** What keeps a relief valve from running, past each setting's own limits, as the server checks it (spec.py). */
function reliefProblem(settings: Values): string | null {
    if (settings.cracking_pressure === undefined && settings.cracking_margin === undefined) {
        return "Set its cracking pressure, or its cracking margin";
    }
    if (settings.cracking_pressure !== undefined && settings.cracking_margin !== undefined) {
        return "It has a cracking pressure and a cracking margin: clear one";
    }
    const { pressure, margin } = crackingOf(settings);
    if (margin !== null && margin < 0.001 - 1e-9) {
        return "Its cracking pressure has to be below its set pressure, by 0.1% of it at least";
    }
    const reseat = pressureOf(settings.reseat_pressure);
    if (settings.stay_open !== "yes" && reseat !== null && pressure !== null && reseat > pressure * (1 + 1e-9)) {
        return "Its reseat pressure can't be above its cracking pressure";
    }
    return null;
}

/**
 * What keeps each part from reading Yorg, as a run needs it (the orange dot): a value linked to a Yorg channel with no
 * test or channel picked, or whose test is gone from Yorg (tests: the ids Yorg lists, once they're read; null: not
 * known yet, so not said).
 */
export function yorgUnsetOf(network: Network, tests: ReadonlySet<number> | null): Map<string, string> {
    const unset = new Map<string, string>();
    const test = activeTest(network);
    const inTest = test !== undefined && test.dataset !== null; // its channel is read from the test config's test
    if (inTest && tests !== null && !tests.has(test.dataset!)) {
        unset.set("", `${test.test || test.name} isn't in Yorg anymore: pick another test for ${test.name}`);
    }
    for (const { id, key, follows, input } of inputsOf(network)) {
        if (input.source !== "yorg") {
            continue;
        }
        if (inTest) {
            if (!input.channel && !test.follows[follows]) {
                unset.set(id, `Pick the Yorg channel its ${key} follows`);
            }
        } else if (!input.dataset || !input.channel) {
            unset.set(id, `Pick the Yorg channel its ${key} follows`);
        } else if (tests !== null && !tests.has(input.dataset)) {
            unset.set(id, `Its ${key} follows ${input.test}, which isn't in Yorg anymore: link another test`);
        }
    }
    return unset;
}

/** What keeps a fluid node from running, if anything: what it holds (each fluid picked, from those the network uses,
 * with a fraction, adding up to 1; one liquid and one gas at most, for now, and no user-defined gas yet), and its
 * volume (inside the network), pressure, and temperature, which a new node starts without (a boundary's may follow a
 * value over time instead). */
function nodeProblem(network: Network, node: NetworkNode, fluids: ReadonlyMap<string, FluidInfo>): string | null {
    const rows = node.mix?.rows ?? [];
    if (rows.length === 0) {
        return "Pick what it holds: add a fluid to its concentration";
    }
    const picked = new Set(network.fluids);
    for (const row of rows) {
        if (!row.fluid) {
            return "Pick each fluid it holds";
        }
        if (!picked.has(row.fluid)) {
            const name = fluids.get(row.fluid)?.name ?? row.fluid.replace(/^\w+:/, "");
            return `${name} isn't one of the network's fluids: pick it in Properties > Fluids`;
        }
        if (row.fluid.startsWith("user:") && !fluids.has(row.fluid) && fluids.size > 0) {
            return "It holds a fluid that's gone (someone deleted it): pick another";
        }
        if (row.x === null || row.x < 0 || row.x > 1) {
            return "Give each fluid it holds a fraction from 0 to 1";
        }
    }
    const total = rows.reduce((sum, row) => sum + (row.x ?? 0), 0);
    if (Math.abs(total - 1) > 1e-6) {
        return `Its fractions add up to ${Number(total.toFixed(6))}, not 1`;
    }
    const phases = rows.map((row) => phaseOf(row.fluid, fluids));
    if (phases.filter((one) => one === "liquid").length > 1) {
        return "It holds two liquids: FullFlow runs one liquid in a node, for now";
    }
    if (phases.filter((one) => one === "gas").length > 1) {
        return "It holds a mix of gases: FullFlow runs one gas in a node, for now";
    }
    const customGas = rows.find((row) => row.fluid.startsWith("user:") && fluids.get(row.fluid)?.phase === "gas");
    if (customGas) {
        return `${fluids.get(customGas.fluid)!.name} is a user-defined gas: FullFlow doesn't run those yet`;
    }
    for (const key of NODE_SETTINGS) {
        if (key === "volume" && node.role === "boundary") {
            continue;
        }
        const value = node.settings[key];
        if (node.inputs[key] === undefined && (typeof value !== "number" || !Number.isFinite(value))) {
            return `Set its ${key}`;
        }
        if (typeof value === "number" && value <= 0 && node.inputs[key] === undefined) {
            return `Its ${key} has to be more than 0`;
        }
    }
    return null;
}

export function problemsOf(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    fluids: ReadonlyMap<string, FluidInfo> = new Map(),
    materials: ReadonlyMap<string, MaterialInfo> = new Map(),
): Map<string, string> {
    const problems = new Map<string, string>();
    for (const part of partsOf(network)) {
        const kind = kinds.get(part.type);
        if (part.domain === "thermal") {
            const wrong = solidProblem(network, part, materials) ?? (isEdge(part) ? null : segmentsProblem(part));
            if (wrong) {
                problems.set(part.id, wrong);
            }
            continue;
        }
        const solidEnd =
            part.domain === "fluid" && isEdge(part)
                ? [part.source, part.target]
                      .map((end) => network.nodes.find((one) => one.id === end?.node))
                      .find((one) => one?.domain === "thermal")
                : undefined;
        if (solidEnd) {
            problems.set(part.id, `${solidEnd.name} is a solid: a fluid edge connects fluid nodes`);
            continue;
        }
        const nodeWrong =
            part.domain === "fluid" && !isEdge(part) && part.mix ? nodeProblem(network, part, fluids) : null;
        if (nodeWrong) {
            problems.set(part.id, nodeWrong);
        } else if (part.domain === "fluid" && !part.type) {
            problems.set(part.id, "Pick its type");
        } else if (part.domain === "fluid" && !kind) {
            problems.set(part.id, `FullFlow has no part called ${part.type}`);
        } else if (kind) {
            const wrong = settingProblem(part, kind, network) ?? (isEdge(part) ? null : segmentsProblem(part));
            if (wrong) {
                problems.set(part.id, wrong);
            }
        }
    }
    for (const edge of network.edges) {
        if (edge.source === null || edge.target === null) {
            const missing =
                edge.source === null && edge.target === null
                    ? "either end"
                    : edge.source === null
                      ? "its inlet"
                      : "its outlet";
            problems.set(edge.id, problems.get(edge.id) ?? `Not connected at ${missing}`);
        }
    }
    for (const [id, wrong] of sequenceProblems(network)) {
        problems.set(id, problems.get(id) ?? wrong);
    }
    return problems;
}
