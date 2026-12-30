import { isPortEnd, type Document, type Drawing, type End, type Line, type Part, pageOf, LINE_KINDS } from "./drawing";
import {
    describe,
    endFitting,
    hasConnections,
    isTubing,
    jointFitting,
    junctionFitting,
    LINE_ENDS,
    nutParts,
    portConnection,
    portName,
    tubeSizeOf,
} from "./fittings";
import { fluidOf } from "./fluids";
import { csvOf, type PartsColumn, type PartsRow } from "./parts";
import { addMass, noMass, showMass, type MassTotal } from "./mass";
import { kindOf } from "./library/index";
import { setupOf } from "./labels";
import { linesOn, partsById } from "./ports";
import { formatNumber, isKept, quantityText, STANDARD_SETUP, unitOf, UNITS, type UnitSetup } from "../diagram/units";

// A diagram's fittings and its tubing, as the parts page lists them beside its parts: each one, and how many there are
// of each that's the same. A fitting or a tube at copies of parts drawn on another page too (left out of the parts
// list) is left out here as well, so a combined schematic's aren't counted twice.

/** A row of either list: the part a link to it opens the drawing at ("" if none), and what makes it the same as others. */
export interface ItemRow extends PartsRow {
    at: string;
    same: string;
}

const nameOf = (part: Part) => part.tag || kindOf(part.kind).name;

/** Where a tube's end is, in words. */
function endName(drawing: Drawing, parts: Map<string, Part>, end: End): string {
    const part = isPortEnd(end) ? parts.get(end.part) : undefined;
    if (!isPortEnd(end) || !part) {
        return "Open end";
    }
    if (part.kind === "junction") {
        return junctionFitting(drawing, part)?.name ?? "Junction";
    }
    return hasConnections(part) ? `${nameOf(part)} · ${portName(part, end.port)}` : nameOf(part);
}

/**
 * The lines of a page that are copies: of those joined through tees, all whose components, one at least, are left out
 * of the parts list.
 */
function copiedLines(drawing: Drawing, parts: Map<string, Part>): Set<string> {
    const copied = new Set<string>();
    const seen = new Set<string>();
    for (const first of drawing.lines) {
        if (seen.has(first.id)) {
            continue;
        }
        const run: Line[] = [];
        const components: Part[] = [];
        const queue = [first];
        seen.add(first.id);
        while (queue.length > 0) {
            const line = queue.pop()!;
            run.push(line);
            for (const end of [line.from, line.to]) {
                const part = isPortEnd(end) ? parts.get(end.part) : undefined;
                if (part?.kind === "junction") {
                    for (const { line: next } of linesOn(drawing, part.id)) {
                        if (!seen.has(next.id)) {
                            seen.add(next.id);
                            queue.push(next);
                        }
                    }
                } else if (part) {
                    components.push(part);
                }
            }
        }
        if (components.length > 0 && components.every((part) => part.unlisted)) {
            run.forEach((line) => copied.add(line.id));
        }
    }
    return copied;
}

function row(
    document: Document,
    drawing: Drawing,
    page: number,
    id: string,
    at: string,
    same: string,
    fluids: string[],
    cells: Record<string, string>,
): ItemRow {
    const carried = [...new Set(fluids.filter(Boolean))];
    return {
        id,
        at,
        same,
        page,
        kind: "",
        category: "",
        fields: [],
        fluids: carried,
        cells: {
            ...cells,
            page: document.pages[page]?.name ?? "",
            fluids: carried.map((fluid) => fluidOf(drawing, fluid)?.label ?? fluid).join(", "),
        },
    };
}

/**
 * Every fitting on a diagram's pages: adapters, B-nuts and sleeves, tees, the caps and reducers drawn on it, and the
 * fittings and flanges that join parts with no tube. Fittings the same but for their material aren't counted together.
 */
export function fittingsOf(document: Document): ItemRow[] {
    const rows = document.pages.flatMap((_, page) => {
        const drawing = pageOf(document, page);
        const parts = partsById(drawing);
        const copied = copiedLines(drawing, parts);
        const found: ItemRow[] = [];
        // What the thing being listed weighs, said once: by the first row it makes (an adapter, then its nuts), so a
        // fitting's mass isn't counted for each of its parts. Rows with none to say have no mass cell.
        let weight: string | undefined;
        const add = (
            id: string,
            at: string,
            what: string,
            spec: string,
            where: string,
            fluids: string[],
            material: string,
            note = "",
            same = spec,
        ) => {
            found.push(
                row(document, drawing, page, id, at, `${what}|${same}|${material.toLowerCase()}`, fluids, {
                    what,
                    spec,
                    material,
                    where,
                    note,
                    ...(weight === undefined
                        ? {}
                        : { mass: weight ? quantityText(weight, "mass", setupOf(drawing)) : "" }),
                }),
            );
            weight = undefined;
        };
        const addNuts = (
            id: string,
            at: string,
            tube: Parameters<typeof nutParts>[0],
            where: string,
            fluid: string,
            material: string,
        ) => nutParts(tube).forEach(({ what, spec }) => add(`${id}-${what}`, at, what, spec, where, [fluid], material));
        for (const line of drawing.lines) {
            for (const end of LINE_ENDS) {
                const fitting = endFitting(parts, line, end);
                if (!fitting || fitting.part.unlisted || copied.has(line.id)) {
                    continue;
                }
                const where = endName(drawing, parts, line[end]);
                weight = line.fittings?.[end]?.mass ?? "";
                if (fitting.adapter) {
                    const sides = [describe(fitting.inPort), describe(fitting.tube)];
                    add(
                        `${line.id}-${end}`,
                        fitting.part.id,
                        "Adapter",
                        sides.join(" × "),
                        where,
                        [line.fluid],
                        fitting.material,
                        fitting.reducing ? "Reducing" : "",
                        [...sides].sort().join(" × "), // either way round, it's the same fitting
                    );
                }
                if (fitting.nut) {
                    addNuts(`${line.id}-${end}`, fitting.part.id, fitting.tube, where, line.fluid, fitting.material);
                }
                weight = undefined;
            }
            const joint = jointFitting(parts, line);
            // Nothing's bought for a part screwed straight in, or for a weld (its filler is the shop's).
            if (!joint || joint.kind === "screw" || joint.kind === "weld" || copied.has(line.id)) {
                continue;
            }
            const at = joint.sides.find((entry) => entry.part)?.part?.id ?? "";
            weight = joint.kind === "fitting" ? (line.joint?.mass ?? "") : undefined; // a flange says none
            const where = `${endName(drawing, parts, line.from)} to ${endName(drawing, parts, line.to)}`;
            if (joint.kind === "fitting") {
                const sides = joint.sides.map((entry) => describe(entry.side));
                const note = joint.reducing ? "Reducing" : "";
                const same = [...sides].sort().join(" × ");
                add(line.id, at, "Adapter", sides.join(" × "), where, [line.fluid], joint.material, note, same);
            } else {
                const size = joint.size ? `${joint.size} in` : "unspecified";
                for (const side of joint.sides) {
                    add(`${line.id}-${side.end}`, at, "Flange", size, where, [line.fluid], joint.material);
                }
                // A gasket's and bolts' materials are rarely the flanges', so they aren't said to be.
                add(`${line.id}-gasket`, at, "Gasket", size, where, [line.fluid], "");
                add(`${line.id}-bolts`, at, "Bolt set", size, where, [line.fluid], "");
            }
            weight = undefined;
        }
        for (const part of drawing.parts) {
            const tee = junctionFitting(drawing, part);
            if (tee) {
                const legs = tee.legs.filter((leg) => !copied.has(leg.line.id));
                if (legs.length === 0) {
                    continue;
                }
                const sides = tee.legs.map((leg) => describe(leg.tube));
                const fluids = tee.legs.map((leg) => leg.line.fluid);
                weight = part.props.mass ?? "";
                add(
                    part.id,
                    part.id,
                    tee.name,
                    sides.join(" × "),
                    tee.name,
                    fluids,
                    tee.material,
                    tee.reducing ? "Reducing" : "",
                    [...sides].sort().join(" × "),
                );
                for (const leg of legs.filter((entry) => entry.nut)) {
                    const id = `${part.id}-${leg.line.id}-${leg.end}`;
                    weight = leg.line.fittings?.[leg.end]?.mass ?? "";
                    addNuts(id, part.id, leg.tube, tee.name, leg.line.fluid, leg.material);
                    weight = undefined;
                }
            } else if ((part.kind === "cap" || part.kind === "reducer") && !part.unlisted) {
                const ports = kindOf(part.kind)
                    .ports(part)
                    .map((port) => portConnection(part, port.id));
                const typed = part.props.sizes || part.props.size || "";
                const sides = ports.some((port) => Object.keys(port).length > 0) ? ports.map(describe) : [];
                const spec = sides.join(" × ") || typed || "unspecified";
                const fluids = linesOn(drawing, part.id).map(({ line }) => line.fluid);
                const material = (part.props.material ?? "").trim();
                const name = kindOf(part.kind).name;
                weight = part.props.mass ?? "";
                add(part.id, part.id, name, spec, nameOf(part), fluids, material, part.props.notes ?? "");
            }
        }
        return found;
    });
    return rows.sort((a, b) => compare(a.cells.what!, b.cells.what!) || compare(a.cells.spec!, b.cells.spec!));
}

/** Every tube on a diagram's pages: its lines that are tubes, and the flex hoses drawn as parts. */
export function tubingOf(document: Document): ItemRow[] {
    const rows = document.pages.flatMap((_, page) => {
        const drawing = pageOf(document, page);
        const parts = partsById(drawing);
        const copied = copiedLines(drawing, parts);
        const tube = (
            id: string,
            at: string,
            what: string,
            props: Record<string, string>,
            fluids: string[],
            cells: Record<string, string>,
        ) => {
            const size = tubeSizeOf(props.size);
            const setup = setupOf(drawing);
            const written = (key: string) => (props[key] ? quantityText(props[key], "length", setup) : "");
            const said = {
                what,
                size: size ? `${size} in` : (props.size ?? ""),
                wall: written("wall"),
                material: props.material ?? "",
            };
            const same = Object.values(said)
                .map((value) => value.trim().toLowerCase())
                .join("|");
            return row(document, drawing, page, id, at, same, fluids, {
                ...cells,
                ...said,
                length: written("length"),
                // What the total of tubes' lengths is added from, and in what unit it's said.
                lengthSI: isKept(props.length ?? "") ? props.length! : "",
                lengthUnit: unitOf("length", setup).label,
                mawp: props.mawp ? quantityText(props.mawp, "pressure", setup) : "",
                mass: props.mass ? quantityText(props.mass, "mass", setup) : "",
                notes: props.notes ?? "",
            });
        };
        const lines = drawing.lines
            .filter((line) => isTubing(line) && !copied.has(line.id))
            .map((line) => {
                const at = [line.from, line.to].find(isPortEnd);
                const kind = LINE_KINDS.find((entry) => entry.value === line.kind)!.label;
                return tube(line.id, at?.part ?? "", kind, line.props, [line.fluid], {
                    tag: line.tag,
                    from: endName(drawing, parts, line.from),
                    to: endName(drawing, parts, line.to),
                });
            });
        const hoses = drawing.parts
            .filter((part) => part.kind === "hose" && !part.unlisted)
            .map((part) =>
                tube(
                    part.id,
                    part.id,
                    kindOf(part.kind).name,
                    part.props,
                    linesOn(drawing, part.id).map(({ line }) => line.fluid),
                    { tag: part.tag, from: "", to: "" },
                ),
            );
        return [...lines, ...hoses];
    });
    return rows.sort(
        (a, b) =>
            compare(a.cells.what!, b.cells.what!) ||
            compare(a.cells.size!, b.cells.size!) ||
            compare(a.cells.tag || "￿", b.cells.tag || "￿"),
    );
}

const compare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

const columns = (rows: ItemRow[], all: [string, string, boolean?][]): PartsColumn[] =>
    all
        .filter(([key, , always]) => always || rows.some((entry) => entry.cells[key]))
        .map(([key, label]) => ({ key, label }));

export function fittingColumns(document: Document, rows: ItemRow[]): PartsColumn[] {
    return columns(rows, [
        ["what", "Fitting", true],
        ["spec", "Connections", true],
        ["material", "Material"],
        ["mass", "Mass", true],
        ["where", "At", true],
        ...(document.pages.length > 1 ? [["page", "Page", true] as [string, string, boolean]] : []),
        ["fluids", "Fluid"],
        ["note", "Notes"],
    ]);
}

export function tubingColumns(document: Document, rows: ItemRow[]): PartsColumn[] {
    return columns(rows, [
        ["tag", "Tag", true],
        ["what", "Type", true],
        ["size", "Size", true],
        ["wall", "Wall"],
        ["material", "Material"],
        ["length", "Length", true],
        ["mass", "Mass", true],
        ["from", "From", true],
        ["to", "To", true],
        ...(document.pages.length > 1 ? [["page", "Page", true] as [string, string, boolean]] : []),
        ["fluids", "Fluid"],
        ["mawp", "MAWP"],
        ["notes", "Notes"],
    ]);
}

/** The lengths of some tubes added up, in the diagram's unit, saying how many have none that can be read. */
function totalLength(rows: ItemRow[]): string {
    const lengths = rows.map((entry) => (entry.cells.lengthSI ? Number(entry.cells.lengthSI) : null));
    const known = lengths.filter((length) => length !== null);
    const missing = lengths.length - known.length;
    const unit = UNITS.length.find((one) => one.label === rows[0]?.cells.lengthUnit) ?? UNITS.length[0]!;
    const sum = known.reduce((total, length) => total + length, 0);
    const said = known.length > 0 ? `${formatNumber(Math.round(unit.fromSI(sum) * 100) / 100)} ${unit.label}` : "";
    return [said, missing > 0 ? `${missing} without a length` : ""].filter(Boolean).join(", ");
}

/** A group's mass, said: "" if none of it has one written. */
function massCell(group: ItemRow[], setup: UnitSetup): string {
    const total = massOfRows(group);
    const short = total.unset + total.unreadable;
    if (total.counted === 0) {
        return "";
    }
    return short > 0 ? `${showMass(total.kg, setup)} (${short} not set)` : showMass(total.kg, setup);
}

/** A diagram's whole fittings list as a CSV file's text. */
export function fittingsList(document: Document): string {
    const rows = fittingsOf(document);
    return csvOf(fittingColumns(document, rows), rows);
}

/** A diagram's whole tubing list as a CSV file's text. */
export function tubingList(document: Document): string {
    const rows = tubingOf(document);
    return csvOf(tubingColumns(document, rows), rows);
}

/** What some rows weigh, those that have a mass cell (a fitting's other parts have none: its first row says it). */
export function massOfRows(rows: PartsRow[]): MassTotal {
    const total = noMass();
    for (const entry of rows) {
        if (entry.cells.mass !== undefined) {
            addMass(total, entry.cells.mass);
        }
    }
    return total;
}

/** How many there are of each that's the same: a row of each, with its count (and tubes' length, and mass, together). */
export function totalsOf(
    rows: ItemRow[],
    list: "fittings" | "tubing",
    setup: UnitSetup = STANDARD_SETUP,
): { columns: PartsColumn[]; rows: ItemRow[] } {
    const groups = new Map<string, ItemRow[]>();
    for (const entry of rows) {
        groups.set(entry.same, [...(groups.get(entry.same) ?? []), entry]);
    }
    const totals = [...groups.values()].map((group) => ({
        ...group[0]!,
        cells: {
            ...group[0]!.cells,
            count: String(group.length),
            total: list === "tubing" ? totalLength(group) : "",
            mass: massCell(group, setup),
        },
    }));
    const shown: [string, string, boolean?][] =
        list === "fittings"
            ? [
                  ["count", "Qty", true],
                  ["what", "Fitting", true],
                  ["spec", "Connections", true],
                  ["material", "Material"],
                  ["mass", "Mass", true],
              ]
            : [
                  ["count", "Qty", true],
                  ["what", "Type", true],
                  ["size", "Size", true],
                  ["wall", "Wall"],
                  ["material", "Material"],
                  ["total", "Total length", true],
                  ["mass", "Mass", true],
              ];
    return { columns: columns(totals, shown), rows: totals };
}
