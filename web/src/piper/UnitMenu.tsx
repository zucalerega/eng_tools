import { usePopover } from "../components";
import { DIMENSION_NAMES, SETTABLE, SYSTEMS, UNITS, sameSetup, unitOf, type Dimension, type UnitSetup } from "./units";

// The unit menu: the unit systems (as engineering software lists them), the angle, rotational velocity, and temperature
// they use, and a unit for any one quantity of its own. Choosing changes what's shown, to the person who chose it; a
// person editing the diagram can make it the diagram's own, which everyone sees, and exports follow.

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
    const system = SYSTEMS.find((one) => one.id === setup.system) ?? SYSTEMS[SYSTEMS.length - 1]!;
    const us = system.family === "us";
    const differs = !sameSetup(setup, saved);
    const choice = (label: string, on: boolean, change: UnitSetup, disabled = false) => (
        <button
            key={label}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            disabled={disabled}
            className="menu-item piper-unit-choice"
            onClick={() => onChoose(change)}
        >
            <Check on={on} />
            {label}
        </button>
    );
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="menu-button"
                aria-haspopup="menu"
                aria-expanded={open}
                title={`Units: ${system.label}`}
                onClick={() => setOpen(!open)}
            >
                {us ? "US" : "Metric"} · {unitOf("length", setup).label}
            </button>
            {open && (
                <div className="menu piper-unit-menu" role="menu" aria-label="Units">
                    <p className="menu-label">Unit systems</p>
                    {SYSTEMS.map((one) =>
                        choice(one.label, one.id === setup.system, { ...setup, system: one.id, overrides: {} }),
                    )}
                    <p className="menu-label">Angle</p>
                    {choice("Degrees", setup.angle === "deg", { ...setup, angle: "deg" })}
                    {choice("Radians", setup.angle === "rad", { ...setup, angle: "rad" })}
                    <p className="menu-label">Rotational velocity</p>
                    {choice("rad/s", setup.speed === "rad/s", { ...setup, speed: "rad/s" })}
                    {choice("RPM", setup.speed === "rpm", { ...setup, speed: "rpm" })}
                    <p className="menu-label">Temperature</p>
                    {choice(
                        "Celsius (for metric systems)",
                        setup.temperature === "C",
                        { ...setup, temperature: "C" },
                        us,
                    )}
                    {choice(
                        "Kelvin (for metric systems)",
                        setup.temperature === "K",
                        { ...setup, temperature: "K" },
                        us,
                    )}
                    <p className="menu-label">A unit for one quantity</p>
                    <div className="piper-unit-each">
                        {SETTABLE.map((dimension: Dimension) => (
                            <label key={dimension}>
                                <span>{DIMENSION_NAMES[dimension]}</span>
                                <select
                                    value={setup.overrides[dimension] ?? ""}
                                    onChange={(event) => {
                                        const overrides = { ...setup.overrides };
                                        if (event.target.value) {
                                            overrides[dimension] = event.target.value;
                                        } else {
                                            delete overrides[dimension];
                                        }
                                        onChoose({ ...setup, overrides });
                                    }}
                                >
                                    <option value="">
                                        {
                                            unitOf(dimension, {
                                                ...setup,
                                                overrides: { ...setup.overrides, [dimension]: undefined },
                                            }).label
                                        }{" "}
                                        (the system's)
                                    </option>
                                    {UNITS[dimension].map((unit) => (
                                        <option key={unit.label} value={unit.label}>
                                            {unit.label}
                                        </option>
                                    ))}
                                </select>
                            </label>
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
                                title={`Back to the diagram's: ${(SYSTEMS.find((one) => one.id === saved.system) ?? system).label}`}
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
