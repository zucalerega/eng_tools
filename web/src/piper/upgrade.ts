import type { Document, Line, Part } from "./drawing";
import { fieldsOf } from "./library/index";
import type { Field } from "./library/kinds";
import { LINE_FIELDS } from "./labels";
import { isKept, keep, METRIC_SETUP, readOldRange, readOldValue, type Dimension } from "../diagram/units";

// A drawing from before units (format 8 or earlier) has every value as text with its unit ("500 psi", "0.062 in", "0-1000 psi",
// "24 × 0.040 in"). Opening it reads each into the number it's kept as (units.ts), field by field, and splits the ones
// that were two values written as one: a range, a probe, a diameter and its holes. What can't be read (a unit of
// another dimension, words) stays as it was written, marked where it's edited, for someone to fix; and it's said how many.

/** A percentage as it was written: "20 %", or "0.2", which the simulation read as a fraction of one. */
function readOldPercent(text: string): string | null {
    const found = /^\s*(\d*\.?\d+)\s*(%?)\s*$/.exec(text);
    if (!found) {
        return null;
    }
    const number = Number(found[1]);
    return found[2] ? keep(number) : number <= 1 ? keep(number * 100) : null;
}

/** A mass written as a number alone was in the diagram's units: pounds, or kilograms if its simulation was in SI. */
type BareMass = "lbm" | "kg";

const readOld = (text: string, dimension: Dimension, mass: BareMass = "lbm"): string | null =>
    dimension === "percent"
        ? readOldPercent(text)
        : readOldValue(text, dimension, dimension === "mass" ? mass : undefined);

/** The pair a legacy value that was written as one is split into, by its group's id; null if it isn't written as two. */
function split(group: string, text: string, fields: Field[]): Record<string, string> | null {
    const members = fields.filter((field) => field.group?.id === group);
    const [first, second] = members;
    if (!first || !second) {
        return null;
    }
    if (group === "output") {
        // "0.5-4.5 V", "4-20 mA", "2 mV/V": its signal is what its unit measures, if not the one its kind usually has.
        for (const signal of ["voltage", "current", "ratio"] as const) {
            const range = readOldRange(text, signal);
            const one = range ? null : readOldValue(text, signal);
            if (!range && one === null) {
                continue;
            }
            const read = range ?? (signal === "ratio" ? [keep(0), one!] : null);
            return {
                ...(signal === first.quantity ? {} : { signal }),
                ...(read ? { [first.key]: read[0], [second.key]: read[1] } : { [second.key]: one! }),
            };
        }
        return null;
    }
    if (group === "range") {
        const range = readOldRange(text, first.quantity!);
        if (range) {
            return { [first.key]: range[0], [second.key]: range[1] };
        }
        const one = readOld(text, first.quantity!);
        return one !== null ? { [second.key]: one } : null;
    }
    const pair = /^\s*(.+?)\s*[×x]\s*(.+?)\s*$/i.exec(text);
    if (!pair) {
        return null;
    }
    if (group === "holes") {
        // 24 × 0.040 in: a count, then a diameter.
        const diameter = readOldValue(pair[2]!, "length");
        return /^\d+$/.test(pair[1]!) && diameter !== null ? { [first.key]: pair[1]!, [second.key]: diameter } : null;
    }
    const [one, two] = [readOldValue(pair[1]!, first.quantity!), readOldValue(pair[2]!, second.quantity!)];
    return one !== null && two !== null ? { [first.key]: one, [second.key]: two } : null;
}

/** What a written-before-units property key was, for the group it became: probe, holes, range. */
const LEGACY_KEYS: Record<string, string> = { probe: "probe", holes: "holes", range: "range", output: "output" };

/** A thing's properties, with its values' units read; and its shown ones with them. */
function upgradeProps(
    fields: Field[],
    props: Record<string, string>,
    shown: string[],
    mass: BareMass,
): { props: Record<string, string>; shown: string[] } {
    const next = { ...props };
    let showing = [...shown];
    const filled = new Set<string>(); // keys filled from a value written as two: already numbers
    for (const [legacy, group] of Object.entries(LEGACY_KEYS)) {
        const text = next[legacy];
        const members = fields.filter((field) => field.group?.id === group);
        if (text === undefined || members.length === 0 || fields.some((field) => field.key === legacy)) {
            continue;
        }
        delete next[legacy];
        const parts = text.trim() === "" ? {} : (split(group, text, fields) ?? { [members[0]!.key]: text });
        for (const [key, value] of Object.entries(parts)) {
            next[key] ??= value;
            filled.add(key);
        }
        if (showing.includes(legacy)) {
            showing = showing.flatMap((key) => (key === legacy ? members.map((member) => member.key) : [key]));
        }
    }
    for (const field of fields) {
        const value = next[field.key];
        if (field.quantity && value && !filled.has(field.key)) {
            next[field.key] = readOld(value, field.quantity, mass) ?? value;
        }
    }
    return { props: next, shown: [...new Set(showing)] };
}

const upgradePart = (part: Part, mass: BareMass): Part => ({
    ...part,
    ...upgradeProps(fieldsOf(part), part.props, part.shown, mass),
});

/** A line, its fittings' and joint's masses read too: they're not among its fields, but are kept in kg as they are. */
function upgradeLine(line: Line, mass: BareMass): Line {
    const read = (text: string | undefined) => (text ? (readOld(text, "mass", mass) ?? text) : text);
    const fittings = line.fittings
        ? Object.fromEntries(
              Object.entries(line.fittings).map(([end, choice]) => [
                  end,
                  choice?.mass ? { ...choice, mass: read(choice.mass) } : choice,
              ]),
          )
        : undefined;
    return {
        ...line,
        ...upgradeProps(LINE_FIELDS, line.props, line.shown, mass),
        ...(fittings ? { fittings } : {}),
        ...(line.joint?.mass ? { joint: { ...line.joint, mass: read(line.joint.mass) } } : {}),
    };
}

/** A document with its values' units read, if it's of an earlier format: every number kept in SI. */
export function upgradeUnits(document: Document): Document {
    if (document.format === 9) {
        return document;
    }
    const mass: BareMass = document.sim?.units === "si" ? "kg" : "lbm";
    return {
        ...document,
        format: 9,
        // A simulation that was shown in SI is a diagram that was: it starts in metric.
        ...(!document.units && document.sim?.units === "si" ? { units: METRIC_SETUP } : {}),
        pages: document.pages.map((page) => ({
            ...page,
            parts: page.parts.map((part) => upgradePart(part, mass)),
            lines: page.lines.map((line) => upgradeLine(line, mass)),
        })),
    };
}

export interface Unread {
    page: number;
    tag: string; // the part's or line's tag ("" if it has none)
    label: string; // the field
    text: string; // what it says
}

/** The values a person has to fix, where they're text in a field that takes a number. */
export function unreadValues(document: Document): Unread[] {
    const found: Unread[] = [];
    document.pages.forEach((page, index) => {
        const look = (tag: string, fields: Field[], props: Record<string, string>) => {
            for (const field of fields) {
                const text = props[field.key];
                if (field.quantity && text && !isKept(text)) {
                    found.push({ page: index, tag, label: field.label, text });
                }
            }
        };
        page.parts.forEach((part) => look(part.tag, fieldsOf(part), part.props));
        page.lines.forEach((line) => {
            look(line.tag, LINE_FIELDS, line.props);
            const masses = {
                fromMass: line.fittings?.from?.mass,
                toMass: line.fittings?.to?.mass,
                jointMass: line.joint?.mass,
            };
            const labels = { fromMass: "Fitting's mass", toMass: "Fitting's mass", jointMass: "Joint's mass" };
            for (const [key, text] of Object.entries(masses)) {
                if (text && !isKept(text)) {
                    found.push({ page: index, tag: line.tag, label: labels[key as keyof typeof labels], text });
                }
            }
        });
    });
    return found;
}
