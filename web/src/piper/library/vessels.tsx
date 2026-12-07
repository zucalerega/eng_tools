import { ink, Letters } from "./draw";
import {
    HOLDS,
    MATERIAL,
    MAWP,
    MEOP,
    MODEL,
    NOTES,
    stretchedSize,
    VOLUME,
    type DrawContext,
    type Field,
    type Kind,
    type Port,
} from "./kinds";
import type { Part } from "../drawing";

// Vessels: what holds a fluid. Each shows what it holds in that fluid's color: a tank's liquid in its lower part, a gas
// filling it, with the fluid's label inside. Each can be stretched wider or taller (Kind.stretch): drawn to its width
// and height, its ports where its sides and ends are, as many as it has.

/** A vessel's half width and half height, stretched or its own. */
function halves(part: Part, own: readonly [number, number]): { hw: number; hh: number } {
    const [w, h] = stretchedSize(part, own);
    return { hw: w / 2, hh: h / 2 };
}

const snap = (value: number) => Math.round(value / 10) * 10;

/** Stretched in steps of 20, so a vessel's middle and its ports stay on the grid, from its own size. */
const stretching = (own: readonly [number, number], least: readonly [number, number]) => ({
    step: 20,
    own: () => own,
    least: () => least,
});

/** Ports around a vessel: top and bottom, and two on each side, halfway out from its middle. */
function around(halfWidth: number, halfHeight: number, side = snap(halfHeight / 2)): Port[] {
    return [
        { id: "top", x: 0, y: -halfHeight, dir: "up", inset: 0 },
        { id: "bottom", x: 0, y: halfHeight, dir: "down", inset: 0 },
        { id: "left-upper", x: -halfWidth, y: -side, dir: "left", inset: 0 },
        { id: "right-upper", x: halfWidth, y: -side, dir: "right", inset: 0 },
        { id: "left-lower", x: -halfWidth, y: side, dir: "left", inset: 0 },
        { id: "right-lower", x: halfWidth, y: side, dir: "right", inset: 0 },
    ];
}

/** A tank's outline: a cylinder with elliptical heads. */
const capsule = (w: number, h: number, head: number) =>
    `M${-w} ${-h + head} A${w} ${head} 0 0 1 ${w} ${-h + head} V${h - head} A${w} ${head} 0 0 1 ${-w} ${h - head} Z`;

/** What a vessel holds: its fluid's color over what it fills (a liquid up to its level), and its label in it. */
function Contents({
    part,
    context,
    liquid,
    level,
    gas,
    labelAt,
}: {
    part: Part;
    context: DrawContext;
    liquid: string;
    level: string;
    gas: string;
    labelAt: number;
}) {
    if (!context.fluid) {
        return null;
    }
    return (
        <>
            <path d={context.gas ? gas : liquid} fill={context.fluid} fillOpacity={0.2} stroke="none" />
            {!context.gas && <path d={level} stroke={context.fluid} strokeWidth={1} />}
            <Letters part={part} x={0} y={labelAt} size={9} fill={context.fluid} bold>
                {context.fluidLabel}
            </Letters>
        </>
    );
}

/** A tank's ports on its top or its bottom: 1 to 5, 1 until it's said. */
function endPorts(part: Part, key: "topPorts" | "bottomPorts"): number {
    const count = Number(part.props[key]);
    return Number.isInteger(count) && count >= 1 && count <= 5 ? count : 1;
}

/**
 * Where a tank's ports on an end sit across it, as many as it has: on the grid, spread over its head, symmetric. A
 * wider tank spreads them wider.
 */
const ACROSS: Record<number, number[]> = {
    1: [0],
    2: [-10, 10],
    3: [-20, 0, 20],
    4: [-20, -10, 10, 20],
    5: [-20, -10, 0, 10, 20],
};

/**
 * A tank's ports on one end, named "top" (or "bottom"), then "top-2" to "top-5": the first is the one nearest the
 * middle, the rest outward from it, left before right. So a tank from before, with one, keeps its "top" where it was,
 * and a port taken away is the last one added.
 */
function endPortsOf(part: Part, end: "top" | "bottom"): Port[] {
    const { hw, hh } = halves(part, TANK);
    const xs = ACROSS[endPorts(part, end === "top" ? "topPorts" : "bottomPorts")]!.map((x) => snap((x * hw) / 30)).sort(
        (a, b) => Math.abs(a) - Math.abs(b) || a - b,
    );
    return xs.map((x, index) => ({
        id: index === 0 ? end : `${end}-${index + 1}`,
        x,
        y: end === "top" ? -hh : hh,
        dir: end === "top" ? ("up" as const) : ("down" as const),
        inset: 0,
    }));
}

/** A port on a tank's top (its first, or another set there): above its liquid, its ullage. */
export const isTopPort = (port: string): boolean => port === "top" || /^top-\d$/.test(port);

const portCount = (key: string, label: string): Field => ({
    key,
    label,
    type: "select",
    options: ["", "2", "3", "4", "5"].map((value) => ({ value, label: value || "1" })),
});

const TOP_PORTS = portCount("topPorts", "Top ports");
const BOTTOM_PORTS = portCount("bottomPorts", "Bottom ports");

/**
 * The nozzles to a tank's ports off its middle: from its head out to the end of its box, where the port is, so each
 * stays on the grid however the head curves under it.
 */
function nozzles(part: Part): string {
    const { hw, hh, head: cap } = tankShape(part);
    const head = (x: number) => Math.round(100 * (hh - cap + cap * Math.sqrt(1 - (x / hw) ** 2))) / 100;
    return [...endPortsOf(part, "top"), ...endPortsOf(part, "bottom")]
        .filter((port) => port.x !== 0)
        .map((port) => `M${port.x} ${Math.sign(port.y) * head(port.x)} V${port.y}`)
        .join(" ");
}

/** A tank's own width and height, before it's stretched. */
const TANK = [60, 120] as const;

/** A tank's half width and half height, and its heads' depth: half its half width, but never most of its height. */
function tankShape(part: Part): { hw: number; hh: number; head: number } {
    const { hw, hh } = halves(part, TANK);
    return { hw, hh, head: Math.min(hw / 2, hh / 3) };
}

export const tank: Kind = {
    id: "tank",
    name: "Tank",
    box: (part) => {
        const { hw, hh } = halves(part, TANK);
        return [-hw, -hh, hw, hh];
    },
    // Its sides' ports, and its ends' as many as it's set to have.
    ports: (part) => {
        const { hw, hh } = halves(part, TANK);
        return [
            ...endPortsOf(part, "top"),
            ...endPortsOf(part, "bottom"),
            ...around(hw, hh).filter((port) => port.id !== "top" && port.id !== "bottom"),
        ];
    },
    fields: [HOLDS, VOLUME, MEOP, MAWP, MATERIAL, TOP_PORTS, BOTTOM_PORTS, MODEL, NOTES],
    tag: "beside",
    // No narrower than its own, for the ports across its ends.
    stretch: stretching(TANK, [60, 80]),
    draw: (part, context) => {
        const { hw, hh, head } = tankShape(part);
        const outline = capsule(hw, hh, head);
        const bottom = hh - head;
        return (
            <>
                <path d={outline} fill={context.paper} stroke="none" />
                <Contents
                    part={part}
                    context={context}
                    liquid={`M${-hw} 0 H${hw} V${bottom} A${hw} ${head} 0 0 1 ${-hw} ${bottom} Z`}
                    level={`M${-hw} 0 H${hw}`}
                    gas={outline}
                    labelAt={Math.round((22 * bottom) / 45)}
                />
                <path d={outline} fill="none" {...ink(context)} />
                {nozzles(part) && <path d={nozzles(part)} fill="none" {...ink(context)} />}
            </>
        );
    },
};

export const dewar: Kind = {
    id: "dewar",
    name: "Dewar",
    box: (part) => {
        const { hw, hh } = halves(part, TANK);
        return [-hw, -hh, hw, hh];
    },
    ports: (part) => {
        const { hw, hh } = halves(part, TANK);
        return around(hw, hh);
    },
    fields: [HOLDS, VOLUME, MEOP, MAWP, MODEL, NOTES],
    tag: "beside",
    stretch: stretching(TANK, [40, 80]),
    draw: (part, context) => {
        const { hw, hh, head } = tankShape(part);
        // Its inner vessel, inside its vacuum jacket.
        const inner = { hw: hw - 6, hh: hh - 6, head: head * 0.8 };
        const bottom = inner.hh - inner.head;
        return (
            <>
                <path d={capsule(hw, hh, head)} fill={context.paper} stroke="none" />
                <Contents
                    part={part}
                    context={context}
                    liquid={`M${-inner.hw} 4 H${inner.hw} V${bottom} A${inner.hw} ${inner.head} 0 0 1 ${-inner.hw} ${bottom} Z`}
                    level={`M${-inner.hw} 4 H${inner.hw}`}
                    gas={capsule(inner.hw, inner.hh, inner.head)}
                    labelAt={Math.round((24 * bottom) / 42)}
                />
                <path d={capsule(hw, hh, head)} fill="none" {...ink(context)} />
                <path
                    d={capsule(inner.hw, inner.hh, inner.head)}
                    fill="none"
                    strokeDasharray="4 3"
                    {...ink(context, 1.2)}
                />
            </>
        );
    },
};

const SPHERE = [80, 80] as const;

/** A spherical tank: stretched, an ellipsoidal one. */
export const sphere: Kind = {
    id: "sphere",
    name: "Spherical tank",
    box: (part) => {
        const { hw, hh } = halves(part, SPHERE);
        return [-hw, -hh, hw, hh];
    },
    ports: (part) => {
        const { hw, hh } = halves(part, SPHERE);
        return [
            { id: "top", x: 0, y: -hh, dir: "up", inset: 0 },
            { id: "bottom", x: 0, y: hh, dir: "down", inset: 0 },
            { id: "left", x: -hw, y: 0, dir: "left", inset: 0 },
            { id: "right", x: hw, y: 0, dir: "right", inset: 0 },
        ];
    },
    fields: [HOLDS, VOLUME, MEOP, MAWP, MATERIAL, MODEL, NOTES],
    tag: "beside",
    stretch: stretching(SPHERE, [40, 40]),
    draw: (part, context) => {
        const { hw: rx, hh: ry } = halves(part, SPHERE);
        // A path, not an ellipse, which the PDF export draws as it does every vessel's outline.
        const outline = `M${-rx} 0 A${rx} ${ry} 0 0 1 ${rx} 0 A${rx} ${ry} 0 0 1 ${-rx} 0 Z`;
        return (
            <>
                <path d={outline} fill={context.paper} stroke="none" />
                <Contents
                    part={part}
                    context={context}
                    liquid={`M${-rx} 0 H${rx} A${rx} ${ry} 0 0 1 ${-rx} 0 Z`}
                    level={`M${-rx} 0 H${rx}`}
                    gas={outline}
                    labelAt={Math.round((16 * ry) / 40)}
                />
                <path d={outline} fill="none" {...ink(context)} />
            </>
        );
    },
};

/** A bottle's own width and height (its neck's top to its base), before it's stretched. */
const BOTTLE = [40, 110] as const;

/**
 * A bottle's half width, and where its neck's top and its base are: stretched taller, it grows as much at each end, so
 * its middle stays where it was.
 */
function bottleShape(part: Part): { hw: number; top: number; base: number } {
    const [w, h] = stretchedSize(part, BOTTLE);
    const more = (h - BOTTLE[1]) / 2;
    return { hw: w / 2, top: -50 - more, base: 60 + more };
}

/** A gas bottle's outline: a domed cylinder, under its valve's neck. */
function bottleOutline({ hw, top, base }: { hw: number; top: number; base: number }): string {
    const shoulder = top + 30;
    const corner = Math.min(10, hw);
    return (
        `M${-hw} ${shoulder} A${hw} 20 0 0 1 ${hw} ${shoulder} V${base - corner} ` +
        `A${corner} ${corner} 0 0 1 ${hw - corner} ${base} H${-hw + corner} ` +
        `A${corner} ${corner} 0 0 1 ${-hw} ${base - corner} Z`
    );
}

/** A COPV's wrap: bands across it, 14 apart, from under its dome down to its base. */
function wrapOf({ hw, top, base }: { hw: number; top: number; base: number }): string {
    const bands: string[] = [];
    for (let y = top + 44; y <= base - 10; y += 14) {
        bands.push(`M${-hw} ${y} L${hw} ${y - 14}`);
    }
    return bands.join(" ");
}

/** A bottle: a gas cylinder, or a COPV (composite-wrapped), whose wrap is drawn across it. */
export const bottle: Kind = {
    id: "bottle",
    name: "Gas bottle",
    box: (part) => {
        const { hw, top, base } = bottleShape(part);
        return [-hw, top, hw, base];
    },
    ports: (part) => [{ id: "top", x: 0, y: bottleShape(part).top, dir: "up", inset: 0 }],
    fields: [
        HOLDS,
        VOLUME,
        MEOP,
        MAWP,
        {
            key: "wrap",
            label: "Construction",
            type: "select",
            options: [
                { value: "", label: "Metal cylinder" },
                { value: "composite", label: "Composite overwrapped (COPV)", short: "COPV" },
            ],
        },
        MODEL,
        NOTES,
    ],
    title: (part) => (part.props.wrap === "composite" ? "COPV" : "Gas bottle"),
    tag: "beside",
    stretch: stretching(BOTTLE, [20, 70]),
    draw: (part, context) => {
        const shape = bottleShape(part);
        const outline = bottleOutline(shape);
        return (
            <>
                <rect x={-5} y={shape.top} width={10} height={11} fill={context.paper} {...ink(context)} />
                <path d={outline} fill={context.paper} stroke="none" />
                {context.fluid && <path d={outline} fill={context.fluid} fillOpacity={0.2} stroke="none" />}
                {part.props.wrap === "composite" && <path d={wrapOf(shape)} {...ink(context, 0.8)} />}
                <path d={outline} fill="none" {...ink(context)} />
                {context.fluid && (
                    <Letters part={part} x={0} y={14} size={8} fill={context.fluid} bold>
                        {context.fluidLabel}
                    </Letters>
                )}
            </>
        );
    },
};

export const VESSEL_KINDS: Kind[] = [tank, dewar, sphere, bottle];
