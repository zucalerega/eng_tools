import { useEffect, useState, type ReactNode } from "react";
import { MenuHelp } from "../MenuHelp";
import type { MaterialInfo } from "./fluids";
import { ValueBox } from "./FluidNode";
import { isEdge, type Network, type NetworkNode, type NetworkUnits, type Part } from "./network";
import {
    defaultCount,
    diameterOf,
    FEWEST_SEGMENTS,
    MANY_SEGMENTS,
    MOST_SEGMENTS,
    segmentsBlocked,
    type SegmentOf,
} from "./segments";
import { correlationOf, heatFields, sizeOf, type HeatKind } from "./solids";

// Auto Segmentize in the inspector (segments.ts): on a node inside the network, a checkbox and how many segments, with what
// they need past the node's own (their length, and a fluid's roughness) once it's on; and a segment, or an edge between
// two, picked on the canvas: its share of its node, grayed, as it's the node that's changed.

/** Auto Segmentize's checkbox and count, and the fields a segmentized node has. */
export function SegmentsPanel({
    network,
    node,
    materials,
    disabled,
    mark,
    onSegments,
    onSet,
}: {
    network: Network;
    node: NetworkNode;
    materials: ReadonlyMap<string, MaterialInfo>;
    disabled: boolean;
    mark: (key: string) => ReactNode; // the tag of a value a fit found
    onSegments: (count: number | null) => void;
    onSet: (key: string, value: number | undefined) => void;
}) {
    const on = node.segments !== null;
    const usual = defaultCount(network, node.id);
    const blocked = segmentsBlocked(node);
    const fluid = node.domain === "fluid";
    const value = (key: string) =>
        typeof node.settings[key] === "number" ? (node.settings[key] as number) : undefined;
    return (
        <div className="ff-settings ff-segments">
            <div className="ff-segments-row">
                <label
                    className="ff-check"
                    title={
                        blocked ??
                        (fluid
                            ? "Cut it into equal segments along its length, joined by lines. Click one on the canvas for its test channels"
                            : "Cut it into equal segments along its length, joined by conduction. Click one on the canvas for its test channels")
                    }
                >
                    <input
                        type="checkbox"
                        checked={on}
                        disabled={disabled || (blocked !== null && !on)}
                        onChange={(event) => onSegments(event.target.checked ? usual : null)}
                    />
                    Auto Segmentize
                </label>
                <CountBox count={node.segments ?? usual} disabled={disabled || !on} onCount={onSegments} />
            </div>
            {on && (
                <>
                    {node.segments! > MANY_SEGMENTS && (
                        <p className="muted ff-small">
                            Runs over time get slow past {MANY_SEGMENTS} segments, a gas&apos;s most of all.
                        </p>
                    )}
                    <ValueBox
                        label="Length"
                        quantity="length"
                        value={value("length")}
                        units={network.units}
                        help="From end to end, all its segments together"
                        measure="length"
                        disabled={disabled}
                        onSet={(length) => onSet("length", length)}
                    />
                    {fluid ? (
                        <>
                            <ValueBox
                                label="Absolute roughness"
                                mark={mark("roughness")}
                                quantity="roughness"
                                value={value("roughness")}
                                units={network.units}
                                help="Of its inside, for the lines between its segments: their friction factor is worked out from it and the Reynolds number as they run, by Colebrook's equation. 0 is smooth"
                                disabled={disabled}
                                most={0.01}
                                zero
                                onSet={(roughness) => onSet("roughness", roughness)}
                            />
                            <ValueBox
                                label="Inner diameter"
                                quantity="diameter"
                                value={undefined}
                                units={network.units}
                                help="Of the lines between its segments"
                                disabled={disabled}
                                locked={{
                                    value: diameterOf(node.settings),
                                    why: "Worked out from its volume and its length, as a round tube's",
                                }}
                                onSet={() => undefined}
                            />
                        </>
                    ) : (
                        <ValueBox
                            label="Section area"
                            quantity="area"
                            value={undefined}
                            units={network.units}
                            help="What heat goes through from one segment to the next"
                            disabled={disabled}
                            locked={{
                                value: sectionOf(node, materials),
                                why: "Worked out from its volume and its length",
                            }}
                            onSet={() => undefined}
                        />
                    )}
                </>
            )}
        </div>
    );
}

/** A segmentized solid's section: its volume over its length (null: one isn't known). */
function sectionOf(node: NetworkNode, materials: ReadonlyMap<string, MaterialInfo>): number | null {
    const { volume } = sizeOf(node.settings, materials.get(String(node.settings.material ?? "")));
    const { length } = node.settings;
    return volume !== null && typeof length === "number" && length > 0 ? volume / length : null;
}

/** How many segments: a whole number, more than 1, set as it's left or Enter is pressed. */
function CountBox({
    count,
    disabled,
    onCount,
}: {
    count: number;
    disabled: boolean;
    onCount: (count: number) => void;
}) {
    const [typed, setTyped] = useState(String(count));
    const [wrong, setWrong] = useState(false);
    useEffect(() => {
        setTyped(String(count));
        setWrong(false);
    }, [count]);
    const commit = () => {
        const read = Number(typed);
        const fits = typed.trim() !== "" && Number.isInteger(read) && read >= FEWEST_SEGMENTS && read <= MOST_SEGMENTS;
        setWrong(!fits);
        if (fits && read !== count) {
            onCount(read);
            setTyped(String(count)); // until it's changed: what it has linked may have to be asked about first
        }
    };
    return (
        <input
            className="ff-segments-count"
            aria-label="Segments"
            inputMode="numeric"
            title={`How many segments: ${FEWEST_SEGMENTS} to ${MOST_SEGMENTS}. A node whose segments are joined to these one to one has as many`}
            value={typed}
            disabled={disabled}
            aria-invalid={wrong}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
                if (event.key === "Enter") {
                    event.preventDefault(); // or it'd press the button of the dialog this may open
                    event.currentTarget.blur();
                } else if (event.key === "Escape") {
                    setTyped(String(count));
                    setWrong(false);
                }
            }}
        />
    );
}

const FLUID_VALUES = [
    { key: "volume", label: "Volume", quantity: "volume" },
    { key: "pressure", label: "Pressure", quantity: "pressure" },
    { key: "temperature", label: "Temperature", quantity: "temperature" },
] as const;
const SOLID_VALUES = [
    { key: "temperature", label: "Temperature", quantity: "temperature" },
    { key: "mass", label: "Mass", quantity: "mass" },
    { key: "volume", label: "Volume", quantity: "volume" },
    { key: "heat", label: "Heat source", quantity: "power" },
] as const;
const LINE_VALUES = [
    { key: "length", label: "Length", quantity: "length" },
    { key: "diameter", label: "Inner diameter", quantity: "diameter" },
    { key: "roughness", label: "Absolute roughness", quantity: "roughness" },
] as const;

/** A segment (or an edge between two), picked on the canvas: its name, its share of its whole's values, and what a test
 * measures it by (children). */
export function SegmentPanel({
    part,
    segment,
    whole,
    units,
    problem,
    onWhole,
    children,
}: {
    part: Part;
    segment: SegmentOf;
    whole: Part;
    units: NetworkUnits;
    problem: string | undefined; // the whole's
    onWhole: () => void;
    children: ReactNode;
}) {
    const inner = segment.kind === "edge";
    const fields = !isEdge(part)
        ? part.domain === "fluid"
            ? FLUID_VALUES
            : SOLID_VALUES
        : part.domain === "fluid"
          ? LINE_VALUES
          : inner
            ? [{ key: "length", label: "Distance", quantity: "length" } as const]
            : part.type
              ? heatFields(part.type as HeatKind, part.settings)
              : [];
    return (
        <section className="ff-inspector" aria-label="Inspector">
            <div className="ff-inspector-head">
                <h2>{part.name}</h2>
                <MenuHelp
                    label="Segment"
                    title={inner ? "Segment edge" : "Segment"}
                    bullets={[
                        `Part of ${whole.name}, created by Auto Segmentize.`,
                        `Values shown are read-only shares—click Edit ${whole.name} to change them.`,
                        "Use Measured by below to attach a test channel to this specific segment.",
                    ]}
                    moreTo="/fullflow/help"
                />
            </div>
            {problem && <p className="ff-field-problem">{problem}</p>}
            <button type="button" className="button-small" onClick={onWhole}>
                Edit {whole.name}
            </button>
            <div className="ff-settings">
                {fields
                    .filter((one) => part.settings[one.key] !== undefined)
                    .map((one) => (
                        <ValueBox
                            key={one.key}
                            label={one.label}
                            quantity={one.quantity}
                            value={undefined}
                            units={units}
                            help={`${part.name}'s own`}
                            disabled
                            locked={{
                                value:
                                    typeof part.settings[one.key] === "number"
                                        ? (part.settings[one.key] as number)
                                        : null,
                                why: `From ${whole.name}: change it there`,
                            }}
                            onSet={() => undefined}
                        />
                    ))}
                {part.type === "convection" && correlationOf(part.settings).key !== "user" && (
                    <p className="muted ff-small">Its coefficient is {correlationOf(part.settings).label}&apos;s.</p>
                )}
            </div>
            {children}
        </section>
    );
}
