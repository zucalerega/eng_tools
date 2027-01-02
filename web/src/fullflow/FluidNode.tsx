import { useEffect, useState, type ReactNode } from "react";
import type { Quantity } from "../systemModels";
import { labelOf, type FluidInfo } from "./fluids";
import { boils, type Mix, type NetworkUnits, type RunSettings, type Values } from "./network";
import { Switch } from "./Switch";
import { useMeasurable } from "./caliper";
import { MeasureButton } from "./Measure";
import { shownText, typedValue, unitLabel } from "./units";

// A fluid node's own fields in the inspector: its volume (inside the network), pressure, and temperature, which a new
// node starts without (red until they're typed), and what it holds (its concentration): rows of a fluid, from those
// the network uses (Properties > Fluids), and its fraction, by mass or by volume.

const NODE_VALUES: { key: string; label: string; quantity: Quantity; help: string }[] = [
    {
        key: "volume",
        label: "Volume",
        quantity: "volume",
        help: "What it holds fits in: a tank's, a vessel's, the tubing's. A gas's pressure moves with what's in it; a liquid alone doesn't compress, so its volume only sets how fast what flows in changes its temperature",
    },
    {
        key: "pressure",
        label: "Pressure",
        quantity: "pressure",
        help: "At the start (absolute). A liquid alone doesn't compress: its pressure is worked out from those around it",
    },
    { key: "temperature", label: "Temperature", quantity: "temperature", help: "At the start, of all it holds" },
];

// A liquid's, where the network's liquids compress (Properties > Models), in place of those above.
const COMPRESSED: Record<string, string> = {
    volume: "What it holds fits in: a tank's, a vessel's, the tubing's. A liquid alone compresses in it, so give it the line's own volume (a node of several drawn by hand, its share): too much, and a spike comes out low",
};
const COMPRESSED_PRESSURE: Record<RunSettings["start_from"], string> = {
    steady: "At the start (absolute). For a liquid alone it's only a first guess, as the run starts from the steady solution (Properties > Solver), unless the node's closed off on all sides then: that one starts at it",
    typed: "At the start (absolute). A liquid alone starts at exactly this (Properties > Solver, Start from)",
};

// Where its fluids boil and condense (Two-phase flow).
const BOILING_PRESSURE =
    ". A tank of a liquid and its own gas starts at that liquid's boiling pressure at its temperature instead";

/** What a value is, on hover, as the network runs. */
function helpOf(one: { key: string; help: string }, run: RunSettings): string {
    const own = one.key === "pressure" && boils(run) ? BOILING_PRESSURE : "";
    if (!run.compressible || run.mode === "steady") {
        return one.help + own;
    }
    return one.key === "pressure" ? COMPRESSED_PRESSURE[run.start_from] + own : (COMPRESSED[one.key] ?? one.help);
}

/** A number in the network's units, empty until it's typed, set when it's left or Enter is pressed: more than 0, or 0 too (and
 * at most `most`); emptied, it's let go, where it's clearable. Locked, it shows what it's worked out to, grayed. */
export function ValueBox({
    label,
    quantity,
    value,
    units,
    help,
    disabled,
    onSet,
    clearable = false,
    most,
    zero = false,
    optional = false,
    placeholder,
    locked,
    mark,
    measure,
    action,
}: {
    label: string;
    quantity: Quantity;
    value: number | undefined;
    units: NetworkUnits;
    help: string;
    disabled: boolean;
    onSet: (value: number | undefined) => void;
    clearable?: boolean;
    most?: number;
    zero?: boolean; // it can be 0
    optional?: boolean; // blank is something it can be: not red
    placeholder?: string; // what it's taken as, blank
    locked?: { value: number | null; why: string }; // worked out from another field: shown, not typed
    mark?: ReactNode; // after its name: the dot of a value linked to Piper
    measure?: string; // the setting it is, where Caliper can measure it (caliper.ts)
    action?: (reset: () => void) => ReactNode; // an inline button beside the input (e.g. Link Vault file)
}) {
    const dot = useMeasurable()?.dot(measure ?? "") ?? null;
    const shown = locked ? (locked.value ?? undefined) : value;
    const text = shown === undefined ? "" : shownText(quantity, shown, units);
    const [typed, setTyped] = useState(text);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        setTyped(text);
        setProblem(null);
    }, [text]);
    const unit = unitLabel(quantity, units);
    const problemOf = (si: number): string | null => {
        if ((zero ? si >= 0 : si > 0) && (most === undefined || si <= most)) {
            return null;
        }
        const low = zero ? "0 or more" : "More than 0";
        return most !== undefined ? `${low}, at most ${shownText(quantity, most, units)}${unit && ` ${unit}`}` : low;
    };
    const commit = () => {
        if (typed === text) {
            return;
        }
        if (clearable && typed.trim() === "") {
            setProblem(null);
            onSet(undefined);
            return;
        }
        const read = typedValue(quantity, typed, units);
        const wrong = read === null ? "That isn't a number" : problemOf(read);
        setProblem(wrong);
        if (read !== null && wrong === null) {
            onSet(read);
        }
    };
    return (
        <label className="field ff-field" title={locked ? `${help}. ${locked.why}` : help}>
            <span>
                {label}
                {dot ?? mark}
            </span>
            <span className="ff-input">
                <input
                    aria-label={unit ? `${label} (${unit})` : label}
                    value={typed}
                    placeholder={placeholder}
                    disabled={disabled || locked !== undefined}
                    aria-invalid={!locked && (problem !== null || (value === undefined && !optional))}
                    onChange={(event) => setTyped(event.target.value)}
                    onBlur={commit}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.currentTarget.blur();
                        } else if (event.key === "Escape") {
                            setTyped(text);
                            setProblem(null);
                        }
                    }}
                />
                {measure !== undefined && !disabled && !locked && (
                    <MeasureButton
                        field={{ key: measure, label, quantity, problemOf }}
                        onOpen={() => {
                            setTyped(text);
                            setProblem(null);
                        }}
                    />
                )}
                {!disabled &&
                    !locked &&
                    action?.(() => {
                        setTyped(text);
                        setProblem(null);
                    })}
                {unit && <span className="ff-unit">{unit}</span>}
            </span>
            {problem && <span className="ff-field-problem">{problem}</span>}
        </label>
    );
}

/** A fluid node's volume, pressure, and temperature, but those shown elsewhere (a boundary's values it follows). */
export function NodeValues({
    settings,
    interior,
    skip,
    units,
    run,
    disabled,
    onSet,
    mark,
}: {
    settings: Values;
    interior: boolean; // a boundary node has no volume
    skip: ReadonlySet<string>; // shown as boundary values instead
    units: NetworkUnits;
    run: RunSettings;
    disabled: boolean;
    onSet: (key: string, value: number) => void;
    mark: (key: string) => ReactNode;
}) {
    const shown = NODE_VALUES.filter((one) => (interior || one.key !== "volume") && !skip.has(one.key));
    return (
        <>
            {shown.map((one) => (
                <ValueBox
                    key={one.key}
                    label={one.label}
                    quantity={one.quantity}
                    value={typeof settings[one.key] === "number" ? (settings[one.key] as number) : undefined}
                    units={units}
                    help={interior ? helpOf(one, run) : one.help}
                    disabled={disabled}
                    mark={mark(one.key)}
                    measure={one.key}
                    onSet={(value) => value !== undefined && onSet(one.key, value)}
                />
            ))}
        </>
    );
}

/** A fraction from 0 to 1, typed in. */
function FractionBox({
    label,
    value,
    disabled,
    onSet,
}: {
    label: string;
    value: number | null;
    disabled: boolean;
    onSet: (value: number | null) => void;
}) {
    const text = value === null ? "" : String(value);
    const [typed, setTyped] = useState(text);
    useEffect(() => setTyped(text), [text]);
    const read = Number(typed);
    const wrong = typed.trim() !== "" && (!Number.isFinite(read) || read < 0 || read > 1);
    return (
        <input
            className="ff-mix-x"
            aria-label={label}
            placeholder="0–1"
            value={typed}
            disabled={disabled}
            aria-invalid={wrong || value === null}
            title={wrong ? "A fraction from 0 to 1" : undefined}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={() => {
                if (typed === text || wrong) {
                    return;
                }
                onSet(typed.trim() === "" ? null : read);
            }}
            onKeyDown={(event) => {
                if (event.key === "Enter") {
                    event.currentTarget.blur();
                } else if (event.key === "Escape") {
                    setTyped(text);
                }
            }}
        />
    );
}

/** What a fluid node holds: a switch between fractions by mass and by volume, and a row for each fluid, picked from
 * those the network uses, with its fraction. A liquid and a gas make a tank (the liquid at the bottom). */
export function Concentration({
    mix: held,
    picked,
    fluids,
    disabled,
    onChange,
    mark,
}: {
    mix: Mix;
    picked: readonly string[]; // the network's fluids (Properties > Fluids)
    fluids: ReadonlyMap<string, FluidInfo>;
    disabled: boolean;
    onChange: (mix: Mix) => void;
    mark: (index: number) => ReactNode; // a row's: the dot of one linked to Piper
}) {
    // There's always a fluid to pick: an empty row, the network's once it's filled in.
    const mix = held.rows.length > 0 ? held : { ...held, rows: [{ fluid: "", x: 1 }] };
    const byVolume = mix.basis === "volume";
    const offered = (phase: "liquid" | "gas") =>
        picked.flatMap((ref) => {
            const info = fluids.get(ref);
            return info && info.phase === phase ? [info] : [];
        });
    const setRow = (index: number, change: Partial<Mix["rows"][number]>) =>
        onChange({ ...mix, rows: mix.rows.map((one, at) => (at === index ? { ...one, ...change } : one)) });
    return (
        <div className="ff-settings ff-mix">
            <div className="ff-mix-head">
                <h3 title="What it holds: each fluid's fraction, adding up to 1. A liquid and a gas make a tank: the liquid at the bottom, the gas its ullage">
                    Fluid concentration
                </h3>
                <span className="ff-mix-basis">
                    <Switch
                        on={byVolume}
                        off="Mass"
                        onLabel="Volume"
                        label="By volume"
                        disabled={disabled}
                        onChange={() => onChange({ ...mix, basis: byVolume ? "mass" : "volume" })}
                    />
                </span>
            </div>
            {mix.rows.map((row, index) => {
                const known = fluids.get(row.fluid);
                const unpicked = row.fluid !== "" && !picked.includes(row.fluid);
                return (
                    <div key={index} className="ff-mix-row">
                        {mark(index)}
                        <select
                            aria-label={`Fluid ${index + 1}`}
                            value={row.fluid}
                            disabled={disabled}
                            aria-invalid={row.fluid === "" || unpicked}
                            onChange={(event) => setRow(index, { fluid: event.target.value })}
                        >
                            <option value="">
                                {picked.length === 0 ? "Pick fluids in Properties" : "Pick a fluid"}
                            </option>
                            {unpicked && (
                                <option value={row.fluid}>{known ? labelOf(known) : row.fluid} (not picked)</option>
                            )}
                            {(["liquid", "gas"] as const).map((phase) => {
                                const some = offered(phase);
                                return (
                                    some.length > 0 && (
                                        <optgroup key={phase} label={phase === "liquid" ? "Liquids" : "Gases"}>
                                            {some.map((info) => (
                                                <option key={info.ref} value={info.ref}>
                                                    {labelOf(info)}
                                                </option>
                                            ))}
                                        </optgroup>
                                    )
                                );
                            })}
                        </select>
                        <FractionBox
                            label={`Fluid ${index + 1}'s fraction`}
                            value={row.x}
                            disabled={disabled}
                            onSet={(x) => setRow(index, { x })}
                        />
                        <button
                            type="button"
                            className="ff-reset"
                            disabled={disabled}
                            aria-label={`Take out fluid ${index + 1}`}
                            hidden={held.rows.length === 0}
                            title="Take this fluid out"
                            onClick={() => onChange({ ...mix, rows: mix.rows.filter((_, at) => at !== index) })}
                        >
                            ×
                        </button>
                    </div>
                );
            })}
            <button
                type="button"
                className="ff-mix-add"
                disabled={disabled}
                aria-label="Add a fluid"
                title="Add a fluid"
                onClick={() => onChange({ ...mix, rows: [...mix.rows, { fluid: "", x: null }] })}
            >
                +
            </button>
        </div>
    );
}

/** A tank's liquid and its own gas over it, kept apart: Non-mixed tank, where the network lets nodes be (Properties >
 * Models), grayed for what can't be, and what it then needs: where the two meet, how fast heat crosses there, and what its
 * gas starts at. */
export function NonMixedTank({
    on,
    settings,
    blocked,
    units,
    disabled,
    fitted,
    onApart,
    onSet,
}: {
    on: boolean;
    settings: Values;
    blocked: string | null; // why it can't be
    units: NetworkUnits;
    disabled: boolean;
    fitted: (key: string, label: string) => ReactNode;
    onApart: (apart: boolean) => void;
    onSet: (key: string, value: number | undefined) => void;
}) {
    const box = (
        key: string,
        label: string,
        quantity: Quantity,
        help: string,
        more: Partial<Pick<Parameters<typeof ValueBox>[0], "zero" | "optional" | "clearable" | "placeholder">> = {},
    ) => (
        <ValueBox
            label={label}
            quantity={quantity}
            value={typeof settings[key] === "number" ? (settings[key] as number) : undefined}
            units={units}
            help={help}
            disabled={disabled}
            mark={fitted(key, label)}
            measure={key}
            onSet={(value) => onSet(key, value)}
            {...more}
        />
    );
    return (
        <div className="ff-settings ff-apart">
            <label
                className="ff-check"
                title={
                    blocked ??
                    "Its liquid at the bottom and its own gas over it, each at a temperature of its own, trading heat and mass only where they meet"
                }
            >
                <input
                    type="checkbox"
                    checked={on}
                    disabled={disabled || (blocked !== null && !on)}
                    onChange={(event) => onApart(event.target.checked)}
                />{" "}
                Non-mixed tank
            </label>
            {on && (
                <>
                    {box(
                        "surface_area",
                        "Liquid's surface area",
                        "area",
                        "Where the liquid meets the gas: the tank's cross-section, if it stands upright",
                    )}
                    {box(
                        "surface_coefficient",
                        "Surface heat transfer coefficient",
                        "heat_transfer",
                        "From the gas to the surface, and from the surface to the liquid: what boils or condenses there is what the two don't balance. 0: no heat or mass crosses it",
                        { zero: true },
                    )}
                    {box(
                        "gas_temperature",
                        "Gas temperature",
                        "temperature",
                        "The gas's, at the start. Blank: the node's own temperature, as its liquid's",
                        {
                            optional: true,
                            clearable: true,
                            placeholder:
                                typeof settings.temperature === "number"
                                    ? shownText("temperature", settings.temperature, units)
                                    : undefined,
                        },
                    )}
                </>
            )}
        </div>
    );
}
