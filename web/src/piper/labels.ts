import type { Drawing, Line, Part, Point } from "./drawing";
import { jointOf, NOT_ON_JOINTS } from "./fittings";
import { fluidOf } from "./fluids";
import { inBox, segmentsOf, toWorld, type Box } from "../diagram/geometry";
import { boxOf, fieldsOf, kindOf } from "./library/index";
import { MASS, MAWP, type Field, TUBE_SIZE } from "./library/kinds";
import { linesOn, portOf, portsOf, runLines } from "./ports";
import { isKept, quantityText, shownNumber, STANDARD_SETUP, symbolOf, unitOf, type UnitSetup } from "../diagram/units";

// What's written beside parts and on lines: a part's tag and the properties it shows, a line's tag, fluid, and size.

export const LINE_FIELDS: Field[] = [
    TUBE_SIZE,
    { key: "wall", label: "Wall", type: "text", placeholder: "0.035 in", quantity: "length" },
    { key: "material", label: "Material", type: "text", placeholder: "316 SS" },
    { key: "length", label: "Length", type: "text", placeholder: "36 in", quantity: "length" },
    MAWP,
    MASS,
    { key: "notes", label: "Notes", type: "long" },
];

/**
 * The sizes of what's written beside parts and on lines, in the drawing's units, at its label size: well under the
 * parts' own (a valve's body is 20 high), so the symbols read first.
 */
export function textSizes(drawing: Drawing, part?: Part): { tag: number; row: number; line: number; gap: number } {
    const scale = part?.labelSize ?? drawing.style.labels;
    return { tag: 8 * scale, row: 7 * scale, line: 7 * scale, gap: 9 * scale };
}

/** The units a drawing is shown in: its page's, which are its document's unless someone looking set their own. */
export const setupOf = (drawing: Drawing): UnitSetup => drawing.units ?? STANDARD_SETUP;

/**
 * What a group of fields (a range's ends, a probe's diameter and length) says as one value: "0–69 bar", "3.175 mm ×
 * 152.4 mm", "24 × Ø1.016 mm". Nothing if none of them says anything.
 */
export function groupText(drawing: Drawing, fields: Field[], id: string, props: Record<string, string>): string {
    const members = fields.filter((field) => field.group?.id === id);
    const values = members.map((field) => props[field.key] ?? "");
    const first = members[0];
    if (!first?.group || values.every((value) => !value)) {
        return "";
    }
    const setup = setupOf(drawing);
    const quantity = first.quantity;
    // A range's ends are in one unit: said once.
    if (quantity && first.group.join === "–" && values.every((value) => isKept(value))) {
        const unit = symbolOf(unitOf(quantity, setup));
        return `${values.map((value) => shownNumber(value, quantity, setup)).join("–")} ${unit}`;
    }
    return values
        .map((value, at) => {
            const field = members[at]!;
            return value && field.quantity ? quantityText(value, field.quantity, setup) : value;
        })
        .filter(Boolean)
        .join(first.group.join);
}

/**
 * A part changed to what it was (a sensor that measures something else now, or puts out another signal), with what it
 * said in a field whose unit isn't that field's any more (a pressure transducer's range, of a thermocouple; an output in
 * volts, of one in milliamps) kept as text, as it read: in a field of the same name that takes text, if it has one and
 * it's empty, else as a property of its own by that name. A number is never read as another kind of thing.
 */
export function keptAcross(drawing: Drawing, before: Part, after: Part): Part {
    const was = fieldsOf(before);
    const now = fieldsOf(after);
    const moved = was.filter(
        (field) =>
            field.quantity &&
            after.props[field.key] &&
            now.find((other) => other.key === field.key)?.quantity !== field.quantity,
    );
    if (moved.length === 0) {
        return after;
    }
    const props = { ...after.props };
    let shown = [...after.shown];
    const done = new Set<string>();
    for (const field of moved) {
        if (done.has(field.key)) {
            continue;
        }
        const group = field.group;
        const members = group ? was.filter((other) => other.group?.id === group.id) : [field];
        const text = group
            ? groupText(drawing, was, group.id, before.props)
            : quantityText(before.props[field.key]!, field.quantity!, setupOf(drawing));
        const label = group?.label ?? field.label;
        const target =
            now.find((other) => other.label === label && !other.quantity && other.type === "text" && !props[other.key])
                ?.key ?? label;
        for (const member of members) {
            done.add(member.key);
            delete props[member.key];
        }
        props[target] = text;
        if (members.some((member) => shown.includes(member.key))) {
            shown = [...shown.filter((key) => !members.some((member) => member.key === key)), target];
        }
    }
    return { ...after, props, shown };
}

/** A property as it reads on the drawing: a choice's short name, a fluid's label, a value with its prefix. */
export function readValue(drawing: Drawing, fields: Field[], key: string, value: string): string {
    if (!value) {
        return "";
    }
    const field = fields.find((entry) => entry.key === key);
    if (!field) {
        return `${key} ${value}`; // one of the team's own: named, since nothing else says what it is
    }
    switch (field.type) {
        case "select": {
            const option = field.options?.find((entry) => entry.value === value);
            return option ? (option.short ?? option.label) : value;
        }
        case "fluid":
            return fluidOf(drawing, value)?.label || value;
        default:
            return `${field.prefix ?? ""}${field.quantity ? quantityText(value, field.quantity, setupOf(drawing)) : value}`;
    }
}

/** The lines of a part's label: its tag (unless it's in its symbol), then what it shows. */
export function partLabel(drawing: Drawing, part: Part): { text: string; tag: boolean }[] {
    const kind = kindOf(part.kind);
    if (kind.tag === "none") {
        return [];
    }
    const rows: { text: string; tag: boolean }[] = [];
    if ((kind.tag === "beside" || kind.tag === "side") && part.tag) {
        rows.push({ text: part.tag, tag: true });
    }
    const fields = fieldsOf(part);
    const grouped = new Set<string>(); // a group of fields (a range's ends) is one row, where any of them is shown
    for (const key of part.shown) {
        const group = fields.find((field) => field.key === key)?.group;
        if (group && grouped.has(group.id)) {
            continue;
        }
        if (group) {
            grouped.add(group.id);
        }
        const text = group
            ? groupText(drawing, fields, group.id, part.props)
            : readValue(drawing, fields, key, part.props[key] ?? "");
        if (text) {
            rows.push({ text, tag: false });
        }
    }
    return rows;
}

/**
 * Where a part's label goes, if it hasn't been dragged there: off the line a part in a line is in (under it, if the
 * line goes across; beside it, if it goes down), under other wide parts, and beside tall ones, at their top; an
 * instrument's at its side, the side its lines don't leave it from (drawing: where they are). size: its tag's
 * (textSizes), which it's set clear of the part by.
 */
export function labelPlace(
    part: Part,
    box: Box,
    size = 8,
    drawing?: Drawing,
): { at: Point; anchor: "middle" | "start" | "end" } {
    if (part.label) {
        return { at: { x: part.x + part.label.x, y: part.y + part.label.y }, anchor: "middle" };
    }
    const kind = kindOf(part.kind);
    const below = box.y1 + size + 2;
    if (part.inside) {
        // Inside a tank (a diffuser at its port): past its face, the way in, so it's in the tank and not across its wall.
        switch (part.rotation) {
            case 90:
                return { at: { x: part.x, y: below }, anchor: "middle" };
            case 270:
                return { at: { x: part.x, y: box.y0 - 4 }, anchor: "middle" };
            case 180:
                return { at: { x: box.x0 - 4, y: part.y + size / 3 }, anchor: "end" };
            default:
                return { at: { x: box.x1 + 4, y: part.y + size / 3 }, anchor: "start" };
        }
    }
    if (kind.tag === "side") {
        const y = part.y + size / 3;
        const sides = drawing ? tappedSides(drawing, part, box) : new Set<string>();
        return sides.has("right") && !sides.has("left")
            ? { at: { x: box.x0 - 5, y }, anchor: "end" }
            : { at: { x: box.x1 + 5, y }, anchor: "start" };
    }
    if (kind.inline) {
        const across = part.rotation === 0 || part.rotation === 180;
        return across
            ? { at: { x: part.x, y: below }, anchor: "middle" }
            : { at: { x: box.x1 + 6, y: part.y + size / 3 }, anchor: "start" };
    }
    if (kind.tagX !== undefined && (part.rotation === 0 || part.rotation === 180)) {
        return { at: { x: toWorld(part, { x: kind.tagX, y: 0 }).x, y: below }, anchor: "middle" };
    }
    const wide = box.x1 - box.x0 >= box.y1 - box.y0 || kind.tag === "inside";
    // A wide part with ports along its bottom (a manifold's) has lines going down from there: its label goes past its
    // lower right corner, clear of them.
    if (wide && portsOf(part).some((port) => port.at.y >= box.y1)) {
        return { at: { x: box.x1 + 4, y: below }, anchor: "start" };
    }
    return wide
        ? { at: { x: (box.x0 + box.x1) / 2, y: below }, anchor: "middle" }
        : { at: { x: box.x1 + 6, y: box.y0 + size + 2 }, anchor: "start" };
}

/** The sides of a part a line leaves it from, as it's drawn, however it's turned: "left", "right", or both. */
function tappedSides(drawing: Drawing, part: Part, box: Box): Set<string> {
    const sides = new Set<string>();
    for (const { port } of linesOn(drawing, part.id)) {
        const at = portOf(part, port)?.at;
        if (at && at.x >= box.x1) {
            sides.add("right");
        } else if (at && at.x <= box.x0) {
            sides.add("left");
        }
    }
    return sides;
}

/** About where a part's label is: the box around its words, at about 0.6 of their size a letter. */
export function labelBox(drawing: Drawing, part: Part): Box | null {
    const rows = partLabel(drawing, part);
    if (rows.length === 0) {
        return null;
    }
    const sizes = textSizes(drawing, part);
    const { at, anchor } = labelPlace(part, boxOf(part, drawing), sizes.tag, drawing);
    const width = Math.max(...rows.map((row) => row.text.length * (row.tag ? sizes.tag * 0.62 : sizes.row * 0.58)));
    const x0 = anchor === "middle" ? at.x - width / 2 : anchor === "end" ? at.x - width : at.x;
    return {
        x0,
        y0: at.y - sizes.tag * 0.75,
        x1: x0 + width,
        y1: at.y + (rows.length - 1) * sizes.gap + sizes.row * 0.25,
    };
}

/**
 * Where a part's live value is drawn (Test data's, a simulation's): its badge, by its middle and its left edge, or its
 * right edge if it's on the part's left (end); and its leader, the line that ties it to the part, from about the part's
 * outline (toward the corner the badge is off) to the badge's corner nearest the part.
 */
export interface BadgePlace {
    x: number;
    y: number;
    end: boolean;
    from: Point;
    to: Point;
}

// How far a badge stands off its part's corner: room for its leader to show, near enough to read as the part's.
const OFF_X = 8;
const OFF_Y = 6;
// Where a leader starts, of the way from the part's middle to its box's corner: about where a round or a boxed symbol's
// outline is (what's drawn of a part over its leader hides the rest).
const OUTLINE = 0.7;

/** Whether two boxes overlap by more than a unit: a badge just touching a line or a label isn't in its way. */
const overlaps = (a: Box, b: Box): boolean => a.x0 + 1 < b.x1 && b.x0 + 1 < a.x1 && a.y0 + 1 < b.y1 && b.y0 + 1 < a.y1;

/**
 * Where parts' live values go: off a part's top right corner, unless something's in the way there (another part, a
 * label, a line), then off whichever of its other corners has least in the way. It's decided by the drawing and the
 * width a badge usually is, not by what it says, so a badge stays put as its values change.
 */
export function badgePlacer(
    drawing: Drawing,
    paths: ReadonlyMap<string, Point[]>,
): (part: Part, width: number) => BadgePlace {
    // What's in the way, found when a badge is first placed: a drawing without a test shows none.
    let found: { parts: { id: string; box: Box }[]; labels: Box[]; segments: Box[] } | null = null;
    const inTheWayOf = () =>
        (found ??= {
            parts: drawing.parts
                .filter((part) => !kindOf(part.kind).behind && !kindOf(part.kind).aside) // a region's around what's in it
                .map((part) => ({ id: part.id, box: boxOf(part, drawing) })),
            labels: drawing.parts.flatMap((part) => labelBox(drawing, part) ?? []),
            segments: [...paths.values()].flatMap((path) =>
                segmentsOf(path).map(({ a, b }) => ({
                    x0: Math.min(a.x, b.x),
                    y0: Math.min(a.y, b.y),
                    x1: Math.max(a.x, b.x),
                    y1: Math.max(a.y, b.y),
                })),
            ),
        });
    // Each part's, once for the drawing: the badges are drawn again at every step of a test played.
    const known = new Map<string, BadgePlace>();
    return (part, width) => {
        const key = `${part.id} ${width}`;
        const already = known.get(key);
        if (already) {
            return already;
        }
        const { parts, labels, segments } = inTheWayOf();
        const box = boxOf(part, drawing);
        const middle = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
        // Not the part, nor what it's drawn on (a picture under it).
        const others = parts.filter((one) => one.id !== part.id && !inBox(middle, one.box)).map((one) => one.box);
        // Off its top right, top left, bottom right, and bottom left (sx: which way across, sy: up or down).
        const corners = (
            [
                [1, -1],
                [-1, -1],
                [1, 1],
                [-1, 1],
            ] as const
        ).map(([sx, sy]): BadgePlace => {
            const corner = { x: sx > 0 ? box.x1 : box.x0, y: sy < 0 ? box.y0 : box.y1 };
            const near = { x: corner.x + sx * OFF_X, y: corner.y + sy * OFF_Y }; // the badge's corner nearest the part
            return {
                x: near.x,
                y: sy < 0 ? near.y - 7 : near.y + 8, // a badge is 15 high, from its middle 8 up and 7 down
                end: sx < 0,
                from: {
                    x: middle.x + (corner.x - middle.x) * OUTLINE,
                    y: middle.y + (corner.y - middle.y) * OUTLINE,
                },
                to: { x: near.x + sx * 4, y: near.y }, // along its edge, clear of its rounded corner
            };
        });
        const inTheWay = (place: BadgePlace): number => {
            const badge = {
                x0: place.end ? place.x - width : place.x,
                y0: place.y - 8,
                x1: place.end ? place.x : place.x + width,
                y1: place.y + 7,
            };
            const count = (boxes: Box[]) => boxes.filter((one) => overlaps(badge, one)).length;
            return 2 * count(others) + 2 * count(labels) + count(segments);
        };
        const scores = corners.map(inTheWay);
        const place = corners[scores.indexOf(Math.min(...scores))]!;
        known.set(key, place);
        return place;
    };
}

/** What a line's label says: what it shows, of its tag, fluid, and properties. */
export function lineLabel(drawing: Drawing, line: Line): string {
    const hidden = jointOf(line) ? NOT_ON_JOINTS : null;
    return line.shown
        .filter((key) => !hidden?.has(key))
        .map((key) => {
            if (key === "tag") {
                return line.tag;
            }
            if (key === "fluid") {
                return fluidOf(drawing, line.fluid)?.label ?? "";
            }
            return readValue(drawing, LINE_FIELDS, key, line.props[key] ?? "");
        })
        .filter(Boolean)
        .join(" · ");
}

/** Where a line's label is written: beside the middle of its longest stretch, across it or down it. */
export interface LineLabelPlace {
    line: string;
    fluid: string; // the line's, for the label's color
    text: string;
    at: Point;
    level: boolean;
}

/**
 * Where lines' labels go: each beside the middle of its line's longest stretch with room for it, and nothing over it
 * (a part's drawn over lines, so its label would be hidden), or if every stretch with room is covered, the longest. A
 * label that's the same along a run (its fluid, or the tag a pipe's pieces share) is written once for the run, on its
 * best stretch: a run cut into pieces by the valves on it doesn't say it on every piece, and moving a part along it,
 * which makes room on a piece, doesn't write it again.
 */
export function lineLabelPlaces(drawing: Drawing, paths: Map<string, Point[]>): LineLabelPlace[] {
    const size = textSizes(drawing).line;
    const lines = new Map(drawing.lines.map((line) => [line.id, line]));
    const texts = new Map(drawing.lines.map((line) => [line.id, lineLabel(drawing, line)]));
    const over = drawing.parts
        .filter((part) => !kindOf(part.kind).behind && !kindOf(part.kind).aside)
        .map((part) => boxOf(part, drawing));
    const done = new Set<string>();
    const places: LineLabelPlace[] = [];
    for (const line of drawing.lines) {
        const text = texts.get(line.id)!;
        if (!text || done.has(line.id)) {
            continue;
        }
        const width = text.length * size * 0.65;
        let best: { place: LineLabelPlace; clear: boolean; length: number } | null = null;
        for (const id of runLines(drawing, line.id)) {
            if (texts.get(id) !== text) {
                continue;
            }
            done.add(id);
            for (const { a, b } of segmentsOf(paths.get(id) ?? [])) {
                const length = Math.hypot(b.x - a.x, b.y - a.y);
                // Only where there's room for it beside the line: a short run between two parts goes without.
                if (length < Math.max(50, width + 30)) {
                    continue;
                }
                const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
                const level = Math.abs(a.y - b.y) < 1e-6;
                // Where its words are: above a line across, to the right of one down (as DiagramView writes them).
                const words: Box = level
                    ? { x0: at.x - width / 2, y0: at.y - 5 - size, x1: at.x + width / 2, y1: at.y - 5 }
                    : { x0: at.x + 5, y0: at.y - size / 2, x1: at.x + 5 + width, y1: at.y + size / 2 };
                const clear = !over.some((box) => overlaps(words, box));
                const better = !best || (clear && !best.clear) || (clear === best.clear && length > best.length + 1e-6);
                if (better) {
                    best = { place: { line: id, fluid: lines.get(id)?.fluid ?? "", text, at, level }, clear, length };
                }
            }
        }
        if (best) {
            places.push(best.place);
        }
    }
    return places;
}
