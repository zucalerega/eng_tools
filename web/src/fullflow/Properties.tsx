import { useEffect, useState } from "react";
import { usePopover } from "../components";
import type { RunSettings } from "./network";

// The header's Properties: how the network runs. A switch between steady (one operating point: what the network
// settles to with its boundary values at their run-start values) and transient (over time), the run's length and time
// step, and the solver residual: FullFlow has one solver (backward Euler, each step solved by Newton's method), and
// this is the most (scaled) residual it accepts at each step, typed in (1e-6, or 0.000001).

/** The solver residual's limits, as the server takes them. */
export const RESIDUAL = { low: 1e-10, high: 0.1 };

/** A number typed in, set when it's left or Enter is pressed, if it's within its limits. */
function NumberBox({
    label,
    value,
    low,
    high,
    disabled,
    unit = "s",
    show = String,
    onSet,
}: {
    label: string;
    value: number;
    low: number;
    high: number;
    disabled: boolean;
    unit?: string; // "" for none
    show?: (value: number) => string;
    onSet: (value: number) => void;
}) {
    const [typed, setTyped] = useState(show(value));
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        setTyped(show(value));
        setProblem(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- show is the same for a box
    }, [value]);
    const commit = () => {
        const read = Number(typed);
        if (typed.trim() === "" || !Number.isFinite(read)) {
            setProblem("That isn't a number");
        } else if (read < low || read > high) {
            setProblem(`From ${show(low)} to ${show(high)}${unit ? ` ${unit}` : ""}`);
        } else {
            setProblem(null);
            if (read !== value) {
                onSet(read);
            }
        }
    };
    return (
        <label className="field ff-field">
            <span>{label}</span>
            <span className="ff-input">
                <input
                    aria-label={unit ? `${label} (${unit})` : label}
                    value={typed}
                    disabled={disabled}
                    aria-invalid={problem !== null}
                    onChange={(event) => setTyped(event.target.value)}
                    onBlur={commit}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.currentTarget.blur();
                        } else if (event.key === "Escape") {
                            setTyped(show(value));
                            setProblem(null);
                        }
                    }}
                />
                <span className="ff-unit">{unit}</span>
            </span>
            {problem && <span className="ff-field-problem">{problem}</span>}
        </label>
    );
}

export function PropertiesMenu({
    run,
    readOnly,
    onChange,
}: {
    run: RunSettings;
    readOnly: boolean;
    onChange: (run: RunSettings) => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const steady = run.mode === "steady";
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="ff-menu-button"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                Properties
            </button>
            {open && (
                <div className="menu ff-properties" role="dialog" aria-label="Properties">
                    <div className="ff-switch-row">
                        <span className={steady ? "ff-switch-on" : ""}>Steady</span>
                        <button
                            type="button"
                            role="switch"
                            className="ff-switch"
                            aria-checked={!steady}
                            aria-label="Transient"
                            disabled={readOnly}
                            onClick={() => onChange({ ...run, mode: steady ? "transient" : "steady" })}
                        >
                            <span className="ff-switch-knob" />
                        </button>
                        <span className={steady ? "" : "ff-switch-on"}>Transient</span>
                    </div>
                    <p className="muted ff-small">
                        {steady
                            ? "One operating point: what the network settles to, with its boundary values at their values at the run's start."
                            : "Over time: the network from its starting state, following its boundary values."}
                    </p>
                    <NumberBox
                        label="Length"
                        value={run.length}
                        low={0.001}
                        high={600}
                        disabled={readOnly || steady}
                        onSet={(length) => onChange({ ...run, length })}
                    />
                    <NumberBox
                        label="Time step"
                        value={run.dt}
                        low={0.0005}
                        high={1}
                        disabled={readOnly}
                        onSet={(dt) => onChange({ ...run, dt })}
                    />
                    <NumberBox
                        label="Solver residual"
                        value={run.rtol}
                        low={RESIDUAL.low}
                        high={RESIDUAL.high}
                        disabled={readOnly}
                        unit=""
                        show={(value) => (value >= 0.001 ? String(value) : value.toExponential())}
                        onSet={(rtol) => onChange({ ...run, rtol })}
                    />
                    <p className="muted ff-small">
                        The most residual FullFlow&apos;s solver (backward Euler, Newton&apos;s method at each step)
                        accepts at each step: smaller is closer and slower. 1e-6 is its own default.
                    </p>
                </div>
            )}
        </div>
    );
}
