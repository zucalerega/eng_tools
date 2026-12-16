import { usePopover } from "../components";
import { CHOSEN, DIMENSION_NAMES, UNITS, sameSetup, setupText, type UnitSetup } from "../diagram/units";

// The unit menu: a unit for each thing Piper measures, each chosen on its own. Choosing changes what's shown, to the
// person who chose it; a person editing the diagram can make it the diagram's own, which everyone sees, and exports
// follow.

function Check({ on }: { on: boolean }) {
    return (
        <span className="piper-check" aria-hidden="true">
            {on ? "✓" : ""}
        </span>
    );
}

export function UnitMenu({
    setup,
    saved,
    canSave,
    onChoose,
    onSave,
    onReset,
}: {
    setup: UnitSetup;
    saved: UnitSetup; // the diagram's
    canSave: boolean; // it's being edited
    onChoose: (setup: UnitSetup) => void;
    onSave: (setup: UnitSetup) => void;
    onReset: () => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const differs = !sameSetup(setup, saved);
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="menu-button piper-unit-button"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={`Units ${setupText(setup)}`}
                title={`Units: ${setupText(setup, CHOSEN)}`}
                onClick={() => setOpen(!open)}
            >
                {setupText(setup)}
            </button>
            {open && (
                <div className="menu piper-unit-menu" role="menu" aria-label="Units">
                    <div className="piper-unit-sections">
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
                                            className="menu-item piper-unit-choice"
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
                    {differs && (
                        <div className="piper-unit-actions">
                            {canSave && (
                                <button
                                    type="button"
                                    className="button-small"
                                    title="Everyone who opens the diagram sees it in these units, and exports use them"
                                    onClick={() => {
                                        onSave(setup);
                                        onReset();
                                    }}
                                >
                                    Make the diagram's
                                </button>
                            )}
                            <button
                                type="button"
                                className="button-small"
                                title={`Back to the diagram's: ${setupText(saved, CHOSEN)}`}
                                onClick={onReset}
                            >
                                Back to the diagram's
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
