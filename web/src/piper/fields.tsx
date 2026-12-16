import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Palette } from "./colors";
import type { Drawing } from "./drawing";
import { setupOf } from "./labels";
import { fluidOf, fluidsOf } from "./fluids";
import type { Field, Option } from "./library/kinds";
import {
    formatNumber,
    keepTyped,
    readOldValue,
    shownNumber,
    symbolOf,
    unitOf,
    type Dimension,
    type UnitSetup,
} from "../diagram/units";
import type { TestChannel } from "./testdata";

// The inspector's fields: text with its units, choices, a valve's normal state, a fluid, a test's channel, and whether
// a property shows on the drawing.

/**
 * A test channel's name: typed, or picked from the test's channels, which narrow to what's typed. Its list is the
 * page's own, in its colors, as the find box's is: a datalist's is the browser's, white and plain on Windows, with each
 * name in it twice. Without a test, it's a box to type in.
 */
export function ChannelInput({
    id,
    value,
    channels,
    placeholder,
    onChange,
}: {
    id: string;
    value: string;
    channels: TestChannel[] | null; // the test the drawing's read against's, if there is one
    placeholder: string;
    onChange: (value: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const list = useId();
    const typed = value.trim().toLowerCase();
    const matches = useMemo(() => {
        if (!channels) {
            return [];
        }
        // A channel's whole name shows them all, to pick another; part of one, those it's in.
        const whole = channels.some((channel) => channel.name.toLowerCase() === typed);
        return typed && !whole ? channels.filter((channel) => channel.name.toLowerCase().includes(typed)) : channels;
    }, [channels, typed]);
    const showing = open && matches.length > 0;

    function pick(channel: TestChannel | undefined) {
        if (channel) {
            onChange(channel.name);
            setOpen(false);
        }
    }

    function onKey(event: KeyboardEvent<HTMLInputElement>) {
        if (!channels) {
            return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!showing) {
                setOpen(true);
                setActive(0);
                return;
            }
            const step = event.key === "ArrowDown" ? 1 : matches.length - 1;
            setActive((now) => (now + step) % matches.length);
        } else if (event.key === "Enter" && showing) {
            event.preventDefault();
            pick(matches[active]);
        } else if (event.key === "Escape" && showing) {
            event.stopPropagation(); // closes the list, not the inspector or the selection
            setOpen(false);
        }
    }

    return (
        <div className="piper-combo">
            <input
                id={id}
                role={channels ? "combobox" : undefined}
                aria-autocomplete={channels ? "list" : undefined}
                aria-expanded={channels ? showing : undefined}
                aria-controls={channels ? list : undefined}
                aria-activedescendant={showing ? `${list}-${active}` : undefined}
                autoComplete="off"
                value={value}
                placeholder={placeholder}
                onChange={(event) => {
                    onChange(event.target.value);
                    setActive(0);
                    setOpen(true);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={onKey}
            />
            {showing && (
                <ul
                    id={list}
                    role="listbox"
                    aria-label="The test's channels"
                    className="piper-find-pop piper-combo-pop"
                >
                    {matches.map((channel, index) => (
                        <li
                            key={channel.name}
                            id={`${list}-${index}`}
                            role="option"
                            aria-selected={index === active}
                            onMouseDown={(event) => {
                                event.preventDefault(); // the box keeps its focus as it's picked
                                pick(channel);
                            }}
                            onMouseEnter={() => setActive(index)}
                        >
                            <strong>{channel.name}</strong>
                            <span className="muted">{channel.kind === "state" ? "state" : channel.unit}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/** Whether a property shows under its part's tag on the drawing. */
export function ShowToggle({ label, on, onToggle }: { label: string; on: boolean; onToggle: () => void }) {
    return (
        <button
            type="button"
            className="piper-show"
            aria-pressed={on}
            aria-label={`Show ${label} on the drawing`}
            title={on ? "Shown on the drawing: click to hide" : "Click to show it on the drawing"}
            onClick={onToggle}
        >
            <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden="true">
                <path
                    d="M1 8s2.6-5 7-5 7 5 7 5-2.6 5-7 5-7-5-7-5Z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.4}
                    strokeLinejoin="round"
                />
                <circle cx={8} cy={8} r={on ? 2.4 : 1.2} fill="currentColor" />
                {!on && <path d="M2 14 14 2" stroke="currentColor" strokeWidth={1.4} />}
            </svg>
        </button>
    );
}

/**
 * A size, as a percentage of the standard one (100: a part's own size, or labels' standard size), typed. A number in
 * range is taken as it's typed; one that isn't goes back to the size it is once the field's left. With a placeholder,
 * it can be left empty, for no size of its own (null): the placeholder says what it is then.
 */
export function PercentInput({
    id,
    value,
    min,
    max,
    placeholder,
    onChange,
}: {
    id: string;
    value: number | null; // as a fraction: 1 is 100%
    min: number; // fractions too
    max: number;
    placeholder?: string;
    onChange: (value: number | null) => void;
}) {
    const shown = value === null ? "" : String(Math.round(value * 100));
    const [typed, setTyped] = useState<string | null>(null); // while it's being typed in; else it shows the size
    return (
        <span className="piper-percent">
            <input
                id={id}
                type="number"
                inputMode="numeric"
                min={Math.round(min * 100)}
                max={Math.round(max * 100)}
                step={5}
                value={typed ?? shown}
                placeholder={placeholder}
                onFocus={() => setTyped(shown)}
                onBlur={() => setTyped(null)}
                onChange={(event) => {
                    const text = event.target.value;
                    setTyped(text);
                    if (text.trim() === "") {
                        if (placeholder !== undefined) {
                            onChange(null);
                        }
                        return;
                    }
                    const size = Number(text) / 100;
                    if (Number.isFinite(size) && size >= min && size <= max) {
                        onChange(size);
                    }
                }}
            />
            <span className="muted" aria-hidden="true">
                %
            </span>
        </span>
    );
}

/** A labeled row: its label over its input, with what goes beside the input (a show toggle, a remove button). */
export function Row({
    label,
    children,
    after,
}: {
    label: string;
    children: (id: string) => ReactNode;
    after?: ReactNode;
}) {
    const id = useId();
    return (
        <div className="piper-row">
            <label htmlFor={id}>{label}</label>
            <div className="piper-row-input">
                {children(id)}
                {after}
            </div>
        </div>
    );
}

/**
 * A valve's normal state: open (NO), closed (NC), failing in place (FIP), or not said, each in the color it's drawn in.
 * Given its field's options, only those, as they say them (a spring-return valve can't fail in place).
 */
export function StatePicker({
    value,
    palette,
    onChange,
    options,
}: {
    value: string;
    palette: Palette;
    onChange: (value: string) => void;
    options?: Option[];
}) {
    const choices: [string, string, string][] = (
        [
            ["NO", "Normally open", palette.no],
            ["NC", "Normally closed", palette.nc],
            ["FIP", "Fails in place (double-acting)", palette.fip],
            ["", "Not set", palette.muted],
        ] as [string, string, string][]
    )
        .filter(([choice]) => !options || options.some((option) => option.value === choice))
        .map(([choice, label, color]) => [
            choice,
            options?.find((option) => option.value === choice)?.label ?? label,
            color,
        ]);
    return (
        <div className="piper-states" role="group" aria-label="Normal state">
            {choices.map(([choice, label, color]) => (
                <button
                    key={choice || "none"}
                    type="button"
                    aria-pressed={value === choice}
                    title={label}
                    onClick={() => onChange(choice)}
                    style={value === choice ? { borderColor: color, color } : undefined}
                >
                    <span
                        className="piper-swatch"
                        style={{ background: choice ? color : "transparent", borderColor: color }}
                    />
                    {choice || "—"}
                </button>
            ))}
        </div>
    );
}

/** A fluid, chosen from the diagram's: its color beside it. */
export function FluidSelect({
    id,
    drawing,
    value,
    onChange,
    none = "None",
}: {
    id?: string;
    drawing: Drawing;
    value: string;
    onChange: (value: string) => void;
    none?: string;
}) {
    const color = fluidOf(drawing, value)?.color;
    return (
        <span className="piper-fluid-select">
            <span className="piper-swatch" style={{ background: color ?? "transparent" }} aria-hidden="true" />
            <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
                <option value="">{none}</option>
                {fluidsOf(drawing).map((fluid) => (
                    <option key={fluid.id} value={fluid.id}>
                        {fluid.label && fluid.label !== fluid.name ? `${fluid.label} (${fluid.name})` : fluid.name}
                    </option>
                ))}
            </select>
        </span>
    );
}

/** An example in the diagram's unit, rounded to what a person would write: "0 °F" in Celsius is -17.8, and what the
 * conversion leaves of a round number (0 °C as kelvin and back) is that number, not a hair off it. */
function exampleShown(example: string, dimension: Dimension, setup: UnitSetup): string | undefined {
    const shown = shownNumber(example, dimension, setup);
    if (shown === null) {
        return undefined;
    }
    const number = Number(shown);
    return formatNumber(Math.abs(number) < 1e-6 ? 0 : Number(number.toPrecision(4)));
}

/**
 * A value with a unit: its number, typed in the diagram's unit for what it measures, and that unit beside it. What's
 * kept is the SI number (units.ts), so a different unit setup shows the same value another way. Where a number would be
 * written with its unit ("500 psi"), it's read, so a value pasted in any unit is converted to the one shown. Text from
 * before units that couldn't be read is shown as it was, marked, until a number replaces it.
 */
export function UnitInput({
    id,
    field,
    dimension,
    value,
    setup,
    unit = true,
    onChange,
    name,
}: {
    id: string;
    field: Field;
    dimension: Dimension;
    value: string;
    setup: UnitSetup;
    unit?: boolean; // its unit's shown beside it (not on a range's low end, whose high end has it)
    onChange: (value: string) => void;
    name?: string; // what it's called, where its row's label is another's (a range's high end)
}) {
    const label = symbolOf(unitOf(dimension, setup));
    const shown = value === "" ? "" : shownNumber(value, dimension, setup);
    const unread = value !== "" && shown === null;
    const [typed, setTyped] = useState<string | null>(null); // while it's being typed in; else it shows the value
    const example = field.placeholder ? readOldValue(field.placeholder, dimension) : null;
    return (
        <span className="piper-unit-input">
            <input
                id={id}
                inputMode="decimal"
                autoComplete="off"
                value={typed ?? shown ?? value}
                placeholder={example !== null ? exampleShown(example, dimension, setup) : field.placeholder}
                aria-label={name}
                aria-invalid={unread || undefined}
                aria-describedby={unit ? `${id}-unit` : undefined}
                title={
                    unread
                        ? "This was written before values had units, and isn't a number: type one to replace it."
                        : undefined
                }
                onFocus={() => setTyped(shown ?? value)}
                onBlur={() => setTyped(null)}
                onChange={(event) => {
                    const text = event.target.value;
                    setTyped(text);
                    if (text.trim() === "") {
                        onChange("");
                        return;
                    }
                    const kept = keepTyped(text, dimension, setup) ?? readOldValue(text, dimension);
                    if (kept !== null) {
                        onChange(kept);
                    }
                }}
            />
            {unit && (
                <span id={`${id}-unit`} className="piper-unit muted">
                    {label}
                </span>
            )}
        </span>
    );
}

export { setupOf };
