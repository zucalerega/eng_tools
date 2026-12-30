import {
    CONNECTION_SIZES,
    isPortEnd,
    readConnection,
    type Connection,
    type ConnectionSize,
    hasSex,
    type Drawing,
    type FittingChoice,
    JOINT_KINDS,
    type Joint,
    type JointKind,
    type Line,
    type LineKind,
    type Part,
    type Sex,
} from "./drawing";
import { turnDir } from "../diagram/geometry";
import { kindOf } from "./library/index";
import { linesOn } from "./ports";

// The fittings between tubes and what they connect. None is placed by hand: each is worked out from the port it's in
// and the tube on it, so it follows them as they're said, but for what's been chosen of it at the line's end
// (Line.fittings). A tube is a line that's physically one: pipe, tubing, flex hose, or a pneumatic line. A tube's line
// said to be a joint (Line.joint) has no tube at all: its ends are joined by one fitting, a thread straight in a port,
// a flange, or a weld. A side said to be Weld is welded on, not threaded: it has no sex, and a tube's end welded
// straight into a port needs no fitting, only the weld's filler.

export type LineEnd = "from" | "to";
export const LINE_ENDS: LineEnd[] = ["from", "to"];

const TUBES = new Set<LineKind>(["pipe", "tube", "hose", "pneumatic"]);
export const isTube = (line: Line): boolean => TUBES.has(line.kind);

/** How a line's ends are joined with no tube, if they are: only a tube's line can be (an electrical one can't). */
export const jointOf = (line: Line): Joint | null => (isTube(line) && line.joint ? line.joint : null);

/**
 * What a line is, as its panel's Type picks it: a kind of line, or a joint with no tube (a fitting, a weld, a flange, a
 * screw-in). A joint is kept as a tube's line with `joint` (Line.joint), so drawings from before read the same.
 */
export type LineType = LineKind | JointKind;
export const LINE_TYPES: { value: LineType; label: string }[] = [
    { value: "tube", label: "Tubing" },
    { value: "pipe", label: "Pipe" },
    { value: "hose", label: "Flex hose" },
    { value: "pneumatic", label: "Pneumatic signal" },
    { value: "electric", label: "Electrical signal" },
    { value: "signal", label: "Data link" },
    // The joints, in the order the team reaches for them (JOINT_KINDS names them).
    ...(["fitting", "weld", "flange", "screw"] as const).map((kind) =>
        JOINT_KINDS.find((entry) => entry.value === kind)!,
    ),
];
const JOINTS = new Set<string>(JOINT_KINDS.map((entry) => entry.value));

export const lineTypeOf = (line: Line): LineType => jointOf(line)?.kind ?? line.kind;
export const lineTypeLabel = (line: Line): string =>
    LINE_TYPES.find((entry) => entry.value === lineTypeOf(line))?.label ?? "Line";

/**
 * A line made the type picked. A joint stays on the tube's line it was (tubing, if it was a signal's), keeping what's
 * said of the joint (its material, mass, and filler); a kind of line is no joint.
 */
export function withType(line: Line, type: LineType): Line {
    if (JOINTS.has(type)) {
        return { ...line, kind: isTube(line) ? line.kind : "tube", joint: { ...line.joint, kind: type as JointKind } };
    }
    const next: Line = { ...line, kind: type as LineKind };
    delete next.joint;
    return next;
}

/** Whether a line is a length of tube, for the tubing list: a tube's line that isn't a joint. */
export const isTubing = (line: Line): boolean => isTube(line) && !jointOf(line);

/**
 * What a line that's a joint, with no tube, has no use for: its panel and its label leave them out. Its mass is its
 * fitting's, said under Fittings (Connections).
 */
export const NOT_ON_JOINTS: ReadonlySet<string> = new Set(["size", "wall", "material", "length", "mass"]);

/** A line's material as it's said, which its fittings are unless said otherwise. */
const lineMaterial = (line: Line): string => (line.props.material ?? "").trim();

/** Whether a part's ports are hardware a fitting goes in: not a tee (a fitting itself), nor a connector to a page. */
export const hasConnections = (part: Part): boolean =>
    part.kind !== "junction" && part.kind !== "offpage" && kindOf(part.kind).ports(part).length > 0;

/** A tube's size as one of the sizes, from what's said of it ('1/2 in', '1/2" OD', "0.25 in"); undefined if none. */
export function tubeSizeOf(text: string | undefined): ConnectionSize | undefined {
    const bare = (text ?? "")
        .trim()
        .toLowerCase()
        .replace(/\s*(od|nps|npt)$/, "")
        .replace(/\s*(inches|inch|in\.?|"|”)$/, "")
        .trim()
        .replace(/-(?=\d\/)/, " ");
    const inches = (size: string) =>
        size.split(" ").reduce((sum, part) => {
            const [top, bottom] = part.split("/").map(Number);
            return sum + (bottom === undefined ? top! : top! / bottom);
        }, 0);
    return CONNECTION_SIZES.find((size) => size === bare || (/^\d*\.\d+$/.test(bare) && Number(bare) === inches(size)));
}

/** What's said of a part's port. A flex hose's ends are its own size, until they're said otherwise. */
export function portConnection(part: Part, port: string): Connection {
    const found = readConnection(part.ports?.[port]);
    const hose = part.kind === "hose" ? tubeSizeOf(part.props.size) : undefined;
    return { ...(hose ? { size: hose } : {}), ...found };
}

/** What a port's called: its id, in words, and the side of the part it's on, as the part's turned. */
export function portName(part: Part, id: string): string {
    const words = id.replace(/-/g, " ");
    const name = words.length === 1 ? words.toUpperCase() : words.charAt(0).toUpperCase() + words.slice(1);
    const port = kindOf(part.kind)
        .ports(part)
        .find((entry) => entry.id === id);
    const side = port?.dir ? { up: "top", down: "bottom", left: "left", right: "right" }[turnDir(part, port.dir)] : "";
    return side && !name.toLowerCase().includes(side) ? `${name} (${side})` : name;
}

const opposite = (sex: Sex | undefined): Sex | undefined => sex && (sex === "male" ? "female" : "male");

const differ = (a: ConnectionSize | undefined, b: ConnectionSize | undefined) => !!a && !!b && a !== b;

const compact = (connection: { [K in keyof Connection]: Connection[K] | undefined }): Connection =>
    readConnection(connection);

/** A connection in words: "1/4 NPT male", with a "?" for what isn't said, and "unspecified" for a port not said. */
export function describe(connection: Connection): string {
    const { size, type, sex } = connection;
    if (type && !hasSex(type)) {
        return `${size ?? "?"} ${type}`;
    }
    if (!type && !sex) {
        return size ? `${size} unspecified` : "unspecified";
    }
    return `${size ?? "?"} ${type ?? "type ?"} ${sex ?? "(M/F ?)"}`;
}

/**
 * The tube's side of a fitting: male AN, until chosen otherwise, in the tube's size (else the port's). A tube on a port
 * that's welded on is welded straight to it, until chosen otherwise.
 */
function tubeSide(line: Line, choice: FittingChoice, port: Connection): Connection {
    const welded = port.type === "Weld" && !choice.tube?.type;
    return compact({
        type: choice.tube?.type ?? (welded ? "Weld" : "AN"),
        sex: choice.tube?.sex ?? "male",
        size: choice.tube?.size ?? tubeSizeOf(line.props.size) ?? port.size,
    });
}

/** Whether a side is welded on. */
export const isWeld = (connection: Connection): boolean => connection.type === "Weld";

/**
 * Whether a tube's end has a B-nut and sleeve: on male AN, unless it's a hose, whose ends are made on it. A tube welded
 * on never has one.
 */
const nutOn = (line: Line, choice: FittingChoice, tube: Connection): boolean =>
    !jointOf(line) &&
    !isWeld(tube) &&
    (choice.nut ?? (line.kind !== "hose" && tube.type === "AN" && tube.sex === "male"));

/** The fitting where a tube meets a component's port. */
export interface EndFitting {
    part: Part;
    port: string;
    inPort: Connection; // the side that goes in the component's port
    tube: Connection; // the side the tube's on
    adapter: boolean; // false: the port is what the tube goes on already, so there's nothing between them
    nut: boolean; // a B-nut and sleeve on the tube
    reducing: boolean; // its two sides are different sizes
    material: string; // its, and its B-nut and sleeve's: "" if not said
    welded: boolean; // a side of it is welded on (to the tube, or into the port), so a filler can be said
}

/** The fitting at a line's end, if it's a tube's end on a component's port. */
export function endFitting(parts: Map<string, Part>, line: Line, end: LineEnd): EndFitting | null {
    const at = line[end];
    const part = isPortEnd(at) ? parts.get(at.part) : undefined;
    if (!isTubing(line) || !isPortEnd(at) || !part || !hasConnections(part)) {
        return null;
    }
    const choice = line.fittings?.[end] ?? {};
    const port = portConnection(part, at.port);
    const tube = tubeSide(line, choice, port);
    const inPort = compact({
        type: choice.port?.type ?? port.type,
        sex: choice.port?.sex ?? opposite(port.sex),
        size: choice.port?.size ?? port.size ?? tube.size,
    });
    const direct = !choice.port && port.type === tube.type && port.sex === tube.sex && !differ(port.size, tube.size);
    return {
        part,
        port: at.port,
        inPort,
        tube,
        adapter: !direct,
        nut: nutOn(line, choice, tube),
        reducing: !direct && differ(inPort.size, tube.size),
        material: choice.material ?? lineMaterial(line),
        welded: isWeld(tube) || (!direct && isWeld(inPort)),
    };
}

/** One end of a joint: what's there, and the side of its fitting in it (none on what isn't a component's port). */
export interface JointSide {
    end: LineEnd;
    part: Part | null;
    port: string;
    side: Connection;
}

/** How a line's ends are joined with no tube between them: its fitting's two sides, or its flange's. */
export interface JointFitting {
    kind: Joint["kind"];
    sides: JointSide[]; // one for each end, from then to
    size: ConnectionSize | undefined; // a flange's: its sides'
    material: string; // the fitting's, or the flanges': "" if not said
    reducing: boolean;
}

/**
 * The joint a line is, if it is one. A fitting's side in a port is the port's type, of the other sex, in its size (as
 * a tube's end's fitting is), unless chosen at that end; a side on a tee, or on nothing, is only what's chosen. The
 * line's own size and material are its tube's, and its panel hides them, so a joint takes neither.
 */
export function jointFitting(parts: Map<string, Part>, line: Line): JointFitting | null {
    const joint = jointOf(line);
    if (!joint) {
        return null;
    }
    const sides = LINE_ENDS.map((end): JointSide => {
        const at = line[end];
        const found = isPortEnd(at) ? parts.get(at.part) : undefined;
        const part = found && hasConnections(found) ? found : null;
        const choice = line.fittings?.[end]?.port ?? {};
        const port = part && isPortEnd(at) ? portConnection(part, at.port) : {};
        return {
            end,
            part,
            port: isPortEnd(at) ? at.port : "",
            side: compact({
                type: choice.type ?? port.type,
                sex: choice.sex ?? opposite(port.sex),
                size: choice.size ?? port.size,
            }),
        };
    });
    const [a, b] = sides.map((entry) => entry.side.size);
    return {
        kind: joint.kind,
        sides,
        size: a ?? b,
        material: joint.material ?? "",
        reducing: joint.kind === "fitting" && differ(a, b),
    };
}

/** A joint in a few words: its fitting's sides, or what it is. */
export function jointSummary(joint: JointFitting): string {
    if (joint.kind === "screw") {
        return "Screwed straight in: no fitting";
    }
    if (joint.kind === "flange") {
        return `${joint.size ? `${joint.size} in` : "Unsized"} flanges, gasket & bolt set`;
    }
    if (joint.kind === "weld") {
        return "Welded together: no fitting";
    }
    return joint.sides.map((entry) => describe(entry.side)).join(" × ");
}

/** One tube's end at a tee. */
export interface Leg {
    line: Line;
    end: LineEnd;
    tube: Connection;
    nut: boolean;
    material: string; // its B-nut and sleeve's
}

/** The fitting where tubes meet each other: a union, a tee, a cross. */
export interface JunctionFitting {
    name: string;
    legs: Leg[];
    reducing: boolean;
    material: string; // as said on the tee, else its first leg's line's: "" if neither
}

export function junctionFitting(drawing: Drawing, part: Part): JunctionFitting | null {
    if (part.kind !== "junction") {
        return null;
    }
    const legs = linesOn(drawing, part.id)
        .filter(({ line }) => isTube(line))
        .map(({ line, end }) => {
            const choice = line.fittings?.[end] ?? {};
            const tube = tubeSide(line, choice, {});
            return { line, end, tube, nut: nutOn(line, choice, tube), material: choice.material ?? lineMaterial(line) };
        });
    if (legs.length < 2) {
        return null;
    }
    const name = ["Union", "Tee", "Cross"][legs.length - 2] ?? `${legs.length}-way fitting`;
    const sizes = new Set(legs.map((leg) => leg.tube.size).filter(Boolean));
    const material = (part.props.material ?? "").trim() || lineMaterial(legs[0]!.line);
    return { name, legs, reducing: sizes.size > 1, material };
}

/** What a B-nut and sleeve are called, for a tube's end. */
export const nutParts = (tube: Connection): { what: string; spec: string }[] =>
    ["B-nut", "Sleeve"].map((what) => ({ what, spec: `${tube.size ?? "?"} ${tube.type ?? "AN"}` }));

/** The fitting at an end in a few words: what's between the port and the tube. */
export function fittingSummary(fitting: EndFitting): string {
    const between = fitting.adapter ? `${describe(fitting.inPort)} × ${describe(fitting.tube)}` : "";
    const nut = fitting.nut ? "B-nut & sleeve" : "";
    const none = fitting.welded ? "None: welded straight in" : "None: connects directly";
    return [between, nut].filter(Boolean).join(" + ") || none;
}
