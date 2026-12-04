import {
    CONNECTION_SIZES,
    isPortEnd,
    readConnection,
    type Connection,
    type ConnectionSize,
    type Drawing,
    type FittingChoice,
    type Line,
    type LineKind,
    type Part,
    type Sex,
} from "./drawing";
import { turnDir } from "./geometry";
import { kindOf } from "./library/index";
import { linesOn } from "./ports";

// The fittings between tubes and what they connect. None is placed by hand: each is worked out from the port it's in
// and the tube on it, so it follows them as they're said, but for what's been chosen of it at the line's end
// (Line.fittings). A tube is a line that's physically one: pipe, tubing, flex hose, or a pneumatic line.

export type LineEnd = "from" | "to";
export const LINE_ENDS: LineEnd[] = ["from", "to"];

const TUBES = new Set<LineKind>(["pipe", "tube", "hose", "pneumatic"]);
export const isTube = (line: Line): boolean => TUBES.has(line.kind);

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
    if (!type && !sex) {
        return size ? `${size} unspecified` : "unspecified";
    }
    return `${size ?? "?"} ${type ?? "type ?"} ${sex ?? "(M/F ?)"}`;
}

/** The tube's side of a fitting: male AN, until chosen otherwise, in the tube's size (else the port's). */
function tubeSide(line: Line, choice: FittingChoice, port: Connection): Connection {
    return compact({
        type: choice.tube?.type ?? "AN",
        sex: choice.tube?.sex ?? "male",
        size: choice.tube?.size ?? tubeSizeOf(line.props.size) ?? port.size,
    });
}

/** Whether a tube's end has a B-nut and sleeve: on male AN, unless it's a hose, whose ends are made on it. */
const nutOn = (line: Line, choice: FittingChoice, tube: Connection): boolean =>
    choice.nut ?? (line.kind !== "hose" && tube.type === "AN" && tube.sex === "male");

/** The fitting where a tube meets a component's port. */
export interface EndFitting {
    part: Part;
    port: string;
    inPort: Connection; // the side that goes in the component's port
    tube: Connection; // the side the tube's on
    adapter: boolean; // false: the port is what the tube goes on already, so there's nothing between them
    nut: boolean; // a B-nut and sleeve on the tube
    reducing: boolean; // its two sides are different sizes
}

/** The fitting at a line's end, if it's a tube's end on a component's port. */
export function endFitting(parts: Map<string, Part>, line: Line, end: LineEnd): EndFitting | null {
    const at = line[end];
    const part = isPortEnd(at) ? parts.get(at.part) : undefined;
    if (!isTube(line) || !isPortEnd(at) || !part || !hasConnections(part)) {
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
    };
}

/** One tube's end at a tee. */
export interface Leg {
    line: Line;
    end: LineEnd;
    tube: Connection;
    nut: boolean;
}

/** The fitting where tubes meet each other: a union, a tee, a cross. */
export interface JunctionFitting {
    name: string;
    legs: Leg[];
    reducing: boolean;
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
            return { line, end, tube, nut: nutOn(line, choice, tube) };
        });
    if (legs.length < 2) {
        return null;
    }
    const name = ["Union", "Tee", "Cross"][legs.length - 2] ?? `${legs.length}-way fitting`;
    const sizes = new Set(legs.map((leg) => leg.tube.size).filter(Boolean));
    return { name, legs, reducing: sizes.size > 1 };
}

/** What a B-nut and sleeve are called, for a tube's end. */
export const nutParts = (tube: Connection): { what: string; spec: string }[] =>
    ["B-nut", "Sleeve"].map((what) => ({ what, spec: `${tube.size ?? "?"} ${tube.type ?? "AN"}` }));

/** The fitting at an end in a few words: what's between the port and the tube. */
export function fittingSummary(fitting: EndFitting): string {
    const between = fitting.adapter ? `${describe(fitting.inPort)} × ${describe(fitting.tube)}` : "";
    const nut = fitting.nut ? "B-nut & sleeve" : "";
    return [between, nut].filter(Boolean).join(" + ") || "None: connects directly";
}
