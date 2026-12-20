import { usePopover } from "../components";
import { CHOSEN, DIMENSION_NAMES, UNITS, sameSetup, setupText, type UnitSetup } from "./units";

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
    onChoose,
}: {
    setup: UnitSetup;
    disabled?: boolean;
    onChoose: (setup: UnitSetup) => void;
}) {
    return (
        <div className="unit-sections">
            {CHOSEN.map((dimension) => (
                <div key={dimension} role="group" aria-label={DIMENSION_NAMES[dimension]}>
                    <p className="menu-label">{DIMENSION_NAMES[dimension]}</p>
                    {UNITS[dimension].map((unit) => {
                        const on = setup[dimension] === unit.label;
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
    onChoose,
    onSave,
    onReset,
}: {
    setup: UnitSetup;
    saved?: UnitSetup; // the diagram's, where what's shown can differ from it
    canSave?: boolean; // it's being edited
    disabled?: boolean; // only to look at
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
                <div className="menu unit-menu" role="menu" aria-label="Units">
                    <UnitChoices setup={setup} disabled={disabled} onChoose={onChoose} />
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
