import type { Link, Output, PartKind, Quantity, Setting } from "../systemModels";
import type { MaterialInfo } from "./fluids";
import { boils, type Network, type NetworkEdge, type NetworkNode, type Part, type Values } from "./network";
import { diameterOf } from "./segments";

// A network's solids (the Solid domain): solid nodes, the walls and parts that hold heat, and heat edges between them
// and the fluid nodes they touch. Neither has a type to pick but a heat edge's. A solid node inside the network has a
// temperature (at the start), a material (picked from those the network uses, Properties > Materials), a mass or a
// volume (either one: the other's worked out from the material's density), and a heat source (a boundary value: a
// constant, rows, a CSV file, or a Yorg channel); one at the boundary holds a temperature (a boundary value). A heat
// edge moves heat between its two nodes:
// - conduction, between two solids (and picked for them): through an area, over a distance, by the material's
//   conductivity;
// - convection, between a solid and a fluid: over an area, by a coefficient given, or one of FullFlow's correlations;
// - radiation, between a solid and a fluid: from an area, with a view factor and each side's emissivity.
// A solid boundary connects only to solids inside the network, and heat to the surroundings is a fluid boundary
// node and a radiation (or convection) edge to it. The server writes them into the run (fullflow/runs.py), as
// FullFlow's Solid, Conduction, Convection, and Radiation. Their kinds below are FullFlow's own, beside Yorg's catalog
// of fluid parts, so the inspector, a run's channels, and its CSV file read them as they read the catalog's.

export type HeatKind = "conduction" | "convection" | "radiation";
export const HEAT_KINDS: HeatKind[] = ["conduction", "convection", "radiation"];
export const HEAT_LABELS: Record<HeatKind, string> = {
    conduction: "Conduction",
    convection: "Convection",
    radiation: "Radiation",
};
// What a heat edge's circle shows, once its type is picked.
export const HEAT_GLYPHS: Record<HeatKind, string> = { conduction: "CD", convection: "CV", radiation: "R" };

/** A convection edge's coefficient: given, or one of FullFlow's correlations or the site's own (boiling), and what it needs: a length, or a flow past the
 * solid (as fast, and through as wide a tube, as a segmentized node's lines have it; past a node in one piece, the average of
 * what flows in and out of it, through a tube typed: PAST). */
export interface Correlation {
    key: string;
    label: string;
    needs: "coefficient" | "flow" | "characteristic_length";
    unread?: string; // why a run can't use it yet
    boils?: boolean; // only for a fluid that boils (Properties > Models, Two-phase flow)
    help?: string; // what it's for, on hover
}

export const CORRELATIONS: Correlation[] = [
    { key: "user", label: "User-specified", needs: "coefficient" },
    { key: "Gnielinski", label: "Gnielinski", needs: "flow" },
    {
        key: "Boiling",
        label: "Boiling",
        needs: "flow",
        boils: true,
        help: "A warm wall chilling down, or one that boils what flows past it: film, transition, or nucleate boiling, by how hot the wall is, and Gnielinski's with only liquid or gas",
    },
    {
        key: "Miropolskii",
        label: "Miropolskii",
        needs: "flow",
        unread: "It's only for film boiling. Boiling covers that and what follows as the wall cools",
    },
    { key: "Petukhov", label: "Petukhov", needs: "flow" },
    { key: "SiederTate", label: "Sieder-Tate", needs: "flow" },
    { key: "DittusBoelter", label: "Dittus-Boelter", needs: "flow" },
    {
        key: "Bartz",
        label: "Bartz",
        needs: "flow",
        unread: "It needs a chamber's combustion gas, which FullFlow doesn't have yet",
    },
    {
        key: "VerticalPlateConvection",
        label: "Vertical plate convection",
        needs: "characteristic_length",
        help: "Natural convection on a vertical surface (Churchill-Chu): characteristic length is the plate's height",
    },
    {
        key: "HorizontalPlateConvection",
        label: "Horizontal plate convection",
        needs: "characteristic_length",
        help: "Natural convection on a flat horizontal plate: characteristic length is area divided by perimeter",
    },
];

/** A solid part's number, as its inspector shows it: what it's called, what it measures, its limits, and a hint. */
export interface SolidField {
    key: string;
    label: string;
    quantity: Quantity;
    help: string;
    otherwise?: number; // what it is until it's typed (a view factor's 1); left out, it's blank, and red
    most?: number; // at most (an emissivity's 1)
    zero?: boolean; // it can be 0 (a smooth tube's roughness)
}

const AREA = (help: string): SolidField => ({ key: "area", label: "Area", quantity: "area", help });

/** Each heat edge's numbers, but a convection edge's coefficient and lengths (its correlation's: NEEDS). */
export const HEAT_FIELDS: Record<HeatKind, SolidField[]> = {
    conduction: [
        AREA("The area the heat goes through"),
        {
            key: "length",
            label: "Distance",
            quantity: "length",
            help: "How far the heat goes: from the middle of one solid to the middle of the other",
        },
    ],
    convection: [AREA("The solid's area the fluid touches")],
    radiation: [
        AREA("The solid's area that sees the fluid"),
        {
            key: "view_factor",
            label: "View factor",
            quantity: "number",
            help: "The share of what the solid gives off that reaches the fluid: 1 if it sees only the fluid",
            otherwise: 1,
            most: 1,
        },
        {
            key: "emissivity_solid",
            label: "Solid's emissivity",
            quantity: "number",
            help: "0 to 1: how much of a black body's radiation the solid's surface gives off",
            most: 1,
        },
        {
            key: "emissivity_fluid",
            label: "Fluid's emissivity",
            quantity: "number",
            help: "0 to 1: how much the fluid (or the surface beyond it) gives off and takes in",
            most: 1,
        },
    ],
};

export const NEEDS: Record<Exclude<Correlation["needs"], "flow">, SolidField> = {
    coefficient: {
        key: "coefficient",
        label: "Coefficient (h)",
        quantity: "heat_transfer",
        help: "The convection coefficient: heat per area, per degree between the solid and the fluid",
    },
    characteristic_length: {
        key: "characteristic_length",
        label: "Characteristic length",
        quantity: "length",
        help: "Vertical plate: its height. Horizontal plate: area divided by perimeter",
    },
};

export const correlationOf = (settings: Values): Correlation =>
    CORRELATIONS.find((one) => one.key === settings.correlation) ?? CORRELATIONS[0]!;

// The tube a fluid flows past the solid through, where its node's in one piece: a segmentized one's is its own.
const PAST: SolidField[] = [
    {
        key: "diameter",
        label: "Inner diameter",
        quantity: "diameter",
        help: "Of the tube the fluid flows past the solid through. The flow is the average of what goes into its node and what comes out",
    },
    {
        key: "roughness",
        label: "Absolute roughness",
        quantity: "roughness",
        help: "Of that tube's inside: the correlation reads the friction factor it makes. 0 is smooth",
        most: 0.01,
        zero: true,
    },
];
const ROUGH = ["Gnielinski", "Petukhov"]; // the correlations that read a friction factor

/** The numbers a heat edge of a kind has, as it's set up (a convection edge's: its coefficient, or its correlation's length;
 * or, whole, the tube its fluid's node is, for a correlation that reads its flow). */
export function heatFields(kind: HeatKind, settings: Values, whole = false): SolidField[] {
    const { needs, key } = correlationOf(settings);
    if (kind !== "convection") {
        return HEAT_FIELDS[kind];
    }
    const more = needs !== "flow" ? [NEEDS[needs]] : whole ? PAST.slice(0, ROUGH.includes(key) ? 2 : 1) : [];
    return [...HEAT_FIELDS.convection, ...more];
}

/** Whether a heat edge's fluid node is in one piece, so a correlation that reads its flow needs its tube typed. */
export const pastWhole = (network: Network, edge: NetworkEdge): boolean =>
    [edge.source?.node, edge.target?.node].some((id) => {
        const node = nodeAt(network, id);
        return node?.domain === "fluid" && node.segments === null;
    });

/** What a heat edge's fluid flows through past its solid, for a correlation that reads its flow: how wide a segmentized node's
 * lines are (its volume and length make it: null, one isn't set), or undefined where the node isn't segmentized. */
export function flowPast(network: Network, edge: NetworkEdge): number | null | undefined {
    const fluid = [edge.source?.node, edge.target?.node]
        .map((id) => nodeAt(network, id))
        .find((one) => one?.domain === "fluid");
    return fluid && fluid.segments !== null ? diameterOf(fluid.settings) : undefined;
}

// A solid node's numbers: its temperature at the start, and its mass or volume (MASS_AND_VOLUME).
export const SOLID_TEMPERATURE: SolidField = {
    key: "temperature",
    label: "Temperature",
    quantity: "temperature",
    help: "At the start",
};

// --- their kinds -------------------------------------------------------------------------------------------------

const setting = (key: string, label: string, quantity: Quantity, otherwise: number | string): Setting => ({
    key,
    label,
    quantity,
    default: otherwise,
    optional: false,
    minimum: null,
    maximum: null,
    tunable: false,
    choices: [],
    choice_labels: [],
    only_when: [],
    help: "",
});

const follows = (key: string, label: string, quantity: Quantity, help: string): Link => ({
    key,
    label,
    quantity,
    role: "boundary",
    help,
    only_when: [],
    start_when: null,
    network_only: true,
});

// A convection edge's, which a fit can turn, where it's given (Fit.tsx).
const COEFFICIENT: Setting = {
    ...setting("coefficient", NEEDS.coefficient.label, NEEDS.coefficient.quantity, ""),
    tunable: true,
};
const TEMPERATURE: Output = { key: "temperature", label: "Temperature", quantity: "temperature" };
const HEAT_IN: Output = { key: "heat_rate", label: "Heat in", quantity: "power" };

/** FullFlow's solid parts, as kinds beside the catalog's: what a run reports of each, and what each follows. */
export const SOLID_KINDS: PartKind[] = [
    {
        type: "solid",
        label: "Solid",
        kind: "node",
        phase: "any",
        help: "A part that holds heat at one temperature: a wall, a block, a plate",
        settings: [setting("heat", "Heat source", "power", 0)],
        links: [
            follows("heat", "Heat source", "power", "Heat put into it (W): a heater, a flame"),
            {
                ...follows("temperature", "Thermocouple", "temperature", "Compared with its temperature"),
                role: "sensor",
            },
        ],
        outputs: [TEMPERATURE, HEAT_IN],
    },
    {
        type: "solid_boundary",
        label: "Solid boundary",
        kind: "node",
        phase: "any",
        help: "A solid held at a temperature: what it touches gives heat to it, or takes heat from it",
        settings: [setting("temperature", "Temperature", "temperature", "")],
        links: [follows("temperature", "Temperature", "temperature", "What it's held at")],
        outputs: [TEMPERATURE, HEAT_IN],
    },
    ...HEAT_KINDS.map((kind): PartKind => ({
        type: kind,
        label: HEAT_LABELS[kind],
        kind: "edge",
        phase: "any",
        help: {
            conduction: "Heat through a solid, from one solid node to another",
            convection: "Heat between a solid and the fluid that touches it",
            radiation: "Heat a solid gives off to a fluid, or the surface beyond it, and takes back",
        }[kind],
        settings: kind === "convection" ? [COEFFICIENT] : [],
        links: [],
        outputs: [{ key: "heat_rate", label: "Heat", quantity: "power" }],
    })),
];

/** The catalog's kinds with FullFlow's solid ones beside them. */
export const withSolids = (kinds: readonly PartKind[]): Map<string, PartKind> =>
    new Map([...kinds, ...SOLID_KINDS].map((kind) => [kind.type, kind] as const));

// --- where they connect ------------------------------------------------------------------------------------------

const isEdge = (part: Part): part is NetworkEdge => "source" in part;
const nodeAt = (network: Network, id: string | undefined): NetworkNode | undefined =>
    id === undefined ? undefined : network.nodes.find((one) => one.id === id);
const solid = (node: NetworkNode | undefined) => node?.domain === "thermal";

/** A heat edge's types, each grayed (with why) where its nodes rule it out: conduction is between two solids, and
 * convection and radiation between a solid and a fluid. */
export function heatChoices(
    network: Network,
    edge: NetworkEdge,
): { type: HeatKind; label: string; disabled: string | null }[] {
    const ends = [nodeAt(network, edge.source?.node), nodeAt(network, edge.target?.node)];
    const solids = ends.filter(solid).length;
    const fluids = ends.filter((one) => one && one.domain === "fluid").length;
    return HEAT_KINDS.map((type) => ({
        type,
        label: HEAT_LABELS[type],
        disabled:
            type === "conduction"
                ? fluids > 0
                    ? "Conduction is between two solids"
                    : null
                : solids === 2
                  ? `${HEAT_LABELS[type]} is between a solid and a fluid`
                  : null,
    }));
}

/** The network with its solid parts' types as they must be: a solid node's from where it is, and a heat edge's
 * conduction between two solids, or none (to pick) where its nodes rule out the one it had. */
export function settleSolids(network: Network): Network {
    let changed = false;
    const nodes = network.nodes.map((node) => {
        const type = node.role === "boundary" ? "solid_boundary" : "solid";
        if (node.domain !== "thermal" || node.type === type) {
            return node;
        }
        changed = true;
        return { ...node, type, settings: {}, inputs: {}, fitted: {}, vault: null };
    });
    const settled = changed ? { ...network, nodes } : network;
    const edges = settled.edges.map((edge) => {
        if (edge.domain !== "thermal") {
            return edge;
        }
        const choices = heatChoices(settled, edge);
        const both = solid(nodeAt(settled, edge.source?.node)) && solid(nodeAt(settled, edge.target?.node));
        const type = both
            ? "conduction"
            : choices.some((one) => one.type === edge.type && one.disabled === null)
              ? edge.type
              : "";
        if (type === edge.type) {
            return edge;
        }
        changed = true;
        return { ...edge, type, settings: type === "" ? {} : edge.settings };
    });
    return changed ? { ...settled, edges } : network;
}

// --- a solid's size ------------------------------------------------------------------------------------------------

/** A solid node's mass (kg) and volume (m³): the one typed, and the other worked out from its material's density
 * (null: neither typed, or no density to work it out with). */
export function sizeOf(
    settings: Values,
    material: MaterialInfo | undefined,
): { typed: "mass" | "volume" | null; mass: number | null; volume: number | null } {
    const density = material?.density ?? null;
    if (typeof settings.mass === "number") {
        return { typed: "mass", mass: settings.mass, volume: density ? settings.mass / density : null };
    }
    if (typeof settings.volume === "number") {
        return { typed: "volume", mass: density ? settings.volume * density : null, volume: settings.volume };
    }
    return { typed: null, mass: null, volume: null };
}

/** A solid field's value: typed, or what it is until it's typed (undefined: blank). */
export const fieldValue = (field: SolidField, settings: Values): number | undefined =>
    typeof settings[field.key] === "number" ? (settings[field.key] as number) : field.otherwise;

// --- what keeps one from running -----------------------------------------------------------------------------------

function fieldProblem(field: SolidField, settings: Values): string | null {
    const value = fieldValue(field, settings);
    if (value === undefined || !Number.isFinite(value)) {
        return `Set its ${field.label.replace(/ \(.*\)$/, "").toLowerCase()}`;
    }
    const low = field.zero ? value < 0 : value <= 0;
    if (low || (field.most !== undefined && value > field.most)) {
        const most = field.quantity === "roughness" ? "10 mm" : field.most;
        return `Its ${field.label.replace(/ \(.*\)$/, "").toLowerCase()} has to be ${field.zero ? "0 or more" : "more than 0"}${field.most !== undefined ? ` and at most ${most}` : ""}`;
    }
    return null;
}

/** What keeps a solid part from running, if anything: a solid node's material (picked from the network's), its
 * temperature, and its mass or volume; a solid boundary's temperature; a heat edge's nodes (a solid at one end at
 * least, a solid boundary only to a solid inside the network), its type, and its numbers. */
export function solidProblem(
    network: Network,
    part: Part,
    materials: ReadonlyMap<string, MaterialInfo>,
): string | null {
    if (!isEdge(part)) {
        if (part.role === "boundary") {
            return part.inputs.temperature === undefined && typeof part.settings.temperature !== "number"
                ? "Set its temperature"
                : null;
        }
        const material = typeof part.settings.material === "string" ? part.settings.material : "";
        if (!material) {
            return "Pick its material";
        }
        if (!network.materials.includes(material)) {
            const name = materials.get(material)?.name ?? material.replace(/^\w+:/, "");
            return `${name} isn't one of the network's materials: pick it in Properties > Materials`;
        }
        if (materials.size > 0 && !materials.has(material)) {
            return "Its material is gone (someone deleted it): pick another";
        }
        const wrong = fieldProblem(SOLID_TEMPERATURE, part.settings);
        if (wrong) {
            return wrong;
        }
        const size = sizeOf(part.settings, materials.get(material));
        if (size.typed === null) {
            return "Set its mass or its volume";
        }
        if ((size.typed === "mass" ? size.mass! : size.volume!) <= 0) {
            return `Its ${size.typed} has to be more than 0`;
        }
        return null;
    }
    const ends = [nodeAt(network, part.source?.node), nodeAt(network, part.target?.node)];
    if (ends.every((one) => one !== undefined)) {
        if (!ends.some(solid)) {
            return "A heat edge needs a solid at one end at least";
        }
        const boundary = ends.find((one) => solid(one) && one!.role === "boundary");
        const other = ends.find((one) => one !== boundary);
        if (boundary && !(solid(other) && other!.role === "interior")) {
            return `${boundary.name} is a solid boundary: it connects only to solids inside the network`;
        }
    }
    if (!part.type) {
        return "Pick its type";
    }
    for (const field of heatFields(part.type as HeatKind, part.settings, pastWhole(network, part))) {
        const wrong = fieldProblem(field, part.settings);
        if (wrong) {
            return wrong;
        }
    }
    const correlation = correlationOf(part.settings);
    if (part.type === "convection" && correlation.needs === "flow") {
        if (correlation.unread) {
            return `${correlation.label} can't be used yet. ${correlation.unread}`;
        }
        if (correlation.boils && !boils(network.run)) {
            return `${correlation.label} needs Two-phase flow: turn it on in Properties > Models`;
        }
    }
    return null;
}
