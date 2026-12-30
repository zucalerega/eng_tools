import { type ReactNode } from "react";
import { usePopover } from "../components";
import {
    CHOSEN,
    DIMENSION_NAMES,
    FULLFLOW_NAMES,
    UNITS,
    sameSetup,
    setupText,
    unitOf,
    type FullFlows,
    type UnitSetup,
} from "./units";

// The unit menu, Piper's and FullFlow's: a unit for each thing measured, each chosen on its own, with a check beside the
// one in use, as engineering software has them. In Piper, choosing changes what's shown, to the person who chose it,
// and a person editing the diagram can make it the diagram's own (saved, canSave, onSave, onReset); in FullFlow,
// choosing changes the network's units. The choices are also shown on their own (UnitChoices), as FullFlow's
// Properties has them.

function Check({ on }: { on: boolean }) {
    return (
        <span className="unit-check" aria-hidden="true">
            {on ? "✓" : ""}
        </span>
    );
}

/** Every dimension's units, the one in use checked, in columns. */
export function UnitChoices({
    setup,
    disabled = false,
    also = [],
    onChoose,
}: {
    setup: UnitSetup;
    disabled?: boolean;
    also?: readonly FullFlows[]; // FullFlow's own, after those
    onChoose: (setup: UnitSetup) => void;
}) {
    const names: Partial<Record<keyof UnitSetup, string>> = { ...DIMENSION_NAMES, ...FULLFLOW_NAMES };
    return (
        <div className="unit-sections">
            {[...CHOSEN, ...also].map((dimension) => (
                <div key={dimension} role="group" aria-label={names[dimension]}>
                    <p className="menu-label">{names[dimension]}</p>
                    {UNITS[dimension].map((unit) => {
                        const on = unitOf(dimension, setup) === unit;
                        return (
                            <button
                                key={unit.label}
                                type="button"
                                role="menuitemradio"
                                aria-checked={on}
                                className="menu-item unit-choice"
                                disabled={disabled}
                                onClick={() => onChoose({ ...setup, [dimension]: unit.label })}
                            >
                                <Check on={on} />
                                {unit.label}
                            </button>
                        );
                    })}
                </div>
            ))}
        </div>
    );
}

export function UnitMenu({
    setup,
    saved = setup,
    canSave = false,
    disabled = false,
    also,
    help,
    onChoose,
    onSave,
    onReset,
}: {
    setup: UnitSetup;
    saved?: UnitSetup; // the diagram's, where what's shown can differ from it
    canSave?: boolean; // it's being edited
    disabled?: boolean; // only to look at
    also?: readonly FullFlows[]; // FullFlow's own, after those
    help?: ReactNode; // optional "?" button placed in the top-right corner
    onChoose: (setup: UnitSetup) => void;
    onSave?: (setup: UnitSetup) => void;
    onReset?: () => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const differs = onReset !== undefined && !sameSetup(setup, saved);
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="menu-button unit-button"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={`Units ${setupText(setup)}`}
                title={`Units: ${setupText(setup, CHOSEN)}`}
                onClick={() => setOpen(!open)}
            >
                {setupText(setup)}
            </button>
            {open && (
                <div className={`menu unit-menu${help ? " unit-menu-has-help" : ""}`} role="menu" aria-label="Units">
                    {help && <div className="unit-menu-help">{help}</div>}
                    <UnitChoices setup={setup} disabled={disabled} also={also} onChoose={onChoose} />
                    {differs && (
                        <div className="unit-actions">
                            {canSave && onSave && (
                                <button
                                    type="button"
                                    className="button-small"
                                    title="Everyone who opens the diagram sees it in these units, and exports use them"
                                    onClick={() => {
                                        onSave(setup);
                                        onReset();
                                    }}
                                >
                                    Make the diagram&apos;s
                                </button>
                            )}
                            <button
                                type="button"
                                className="button-small"
                                title={`Back to the diagram's: ${setupText(saved, CHOSEN)}`}
                                onClick={onReset}
                            >
                                Back to the diagram&apos;s
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
