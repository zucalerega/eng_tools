import type { Drawing, Line, Part } from "./drawing";
import { isPortEnd } from "./drawing";
import { endFitting, jointFitting, isTubing, junctionFitting, LINE_ENDS } from "./fittings";
import { kindOf } from "./library/index";
import { addMass, noMass, type MassSystem, type MassTotal } from "./mass";
import { partsById } from "./ports";

// What a selection weighs: its parts, its tubes, and the fittings at the tubes' ends (the adapter, B-nut, and sleeve
// at an end, said together by the tube's end; a flange or fitting joining parts with no tube, by its line). What a
// parts page lists weighs the same by its own rows (parts.ts, lists.ts); this is for what's picked on the drawing.

export interface SelectionMass {
    parts: MassTotal;
    tubing: MassTotal;
    fittings: MassTotal;
    all: MassTotal;
}

/** Whether a part has a mass to say: what's hardware, not what's written or drawn (a note, a region, a shape). */
export const hasMass = (part: Part): boolean => kindOf(part.kind).fields.some((field) => field.key === "mass");

/** Whether a line has a mass of its own to say: a length of tube (not a joint with none, nor a wire). */
export const lineHasMass = (line: Line): boolean => isTubing(line);

/**
 * What some parts and lines weigh, each counted once. A copy of a part drawn on another page too (left out of the parts
 * list) isn't counted, as the list doesn't count it.
 */
export function weighSelection(drawing: Drawing, parts: Part[], lines: Line[], system: MassSystem): SelectionMass {
    const found = partsById(drawing);
    const result: SelectionMass = { parts: noMass(), tubing: noMass(), fittings: noMass(), all: noMass() };
    for (const part of parts) {
        if (hasMass(part) && !part.unlisted) {
            addMass(result.parts, part.props.mass, system);
        }
    }
    for (const line of lines) {
        if (lineHasMass(line)) {
            addMass(result.tubing, line.props.mass, system);
        }
        const joint = jointFitting(found, line);
        if (joint && joint.kind !== "screw") {
            addMass(result.fittings, line.joint?.mass, system);
        }
        for (const end of LINE_ENDS) {
            const at = line[end];
            const fitting = endFitting(found, line, end);
            const there = isPortEnd(at) ? found.get(at.part) : undefined;
            const leg =
                there && junctionFitting(drawing, there)?.legs.find((e) => e.line.id === line.id && e.end === end);
            if ((fitting && !fitting.part.unlisted && (fitting.adapter || fitting.nut)) || (leg && leg.nut)) {
                addMass(result.fittings, line.fittings?.[end]?.mass, system);
            }
        }
    }
    for (const each of [result.parts, result.tubing, result.fittings]) {
        result.all.kg += each.kg;
        result.all.counted += each.counted;
        result.all.unset += each.unset;
        result.all.unreadable += each.unreadable;
    }
    return result;
}
