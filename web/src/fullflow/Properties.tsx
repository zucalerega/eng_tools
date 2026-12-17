import { useEffect, useState } from "react";
import { usePopover } from "../components";
import type { RunSettings } from "./network";

// The header's Properties: how the network runs. A switch between steady (one operating point: what the network
// settles to with its boundary values at their run-start values) and transient (over time), the run's length and time
// step, and the solver: FullFlow's one (backward Euler, each step solved by Newton's method), and how closely it solves
// each step.

export const SOLVERS: { rtol: number; label: string }[] = [
    { rtol: 1e-4, label: "Backward Euler, loose (1e-4): quickest" },
    { rtol: 1e-6, label: "Backward Euler, standard (1e-6)" },
    { rtol: 1e-8, label: "Backward Euler, tight (1e-8)" },
    { rtol: 1e-10, label: "Backward Euler, tightest (1e-10): slowest" },
];

/** A number typed in, set when it's left or Enter is pressed, if it's within its limits. */
function NumberBox({
    label,
    value,
    low,
    high,
    disabled,
    onSet,
}: {
    label: string;
    value: number;
    low: number;
    high: number;
    disabled: boolean;
    onSet: (value: number) => void;
}) {
    const [typed, setTyped] = useState(String(value));
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        setTyped(String(value));
        setProblem(null);
    }, [value]);
    const commit = () => {
        const read = Number(typed);
        if (typed.trim() === "" || !Number.isFinite(read)) {
            setProblem("That isn't a number");
        } else if (read < low || read > high) {
            setProblem(`From ${low} to ${high} s`);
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
                    aria-label={`${label} (s)`}
                    value={typed}
                    disabled={disabled}
                    aria-invalid={problem !== null}
                    onChange={(event) => setTyped(event.target.value)}
                    onBlur={commit}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.currentTarget.blur();
                        } else if (event.key === "Escape") {
                            setTyped(String(value));
                            setProblem(null);
                        }
                    }}
                />
                <span className="ff-unit">s</span>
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
    const solver = SOLVERS.find((one) => one.rtol === run.rtol);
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
                    <label className="field ff-field">
                        <span>Solver</span>
                        <select
                            value={String(run.rtol)}
                            disabled={readOnly}
                            onChange={(event) => onChange({ ...run, rtol: Number(event.target.value) })}
                        >
                            {!solver && <option value={String(run.rtol)}>Backward Euler ({run.rtol})</option>}
                            {SOLVERS.map((one) => (
                                <option key={one.rtol} value={String(one.rtol)}>
                                    {one.label}
                                </option>
                            ))}
                        </select>
                    </label>
                    <p className="muted ff-small">
                        FullFlow has one solver, backward Euler with Newton&apos;s method at each step; this is how
                        closely it solves each one (its tolerance).
                    </p>
                </div>
            )}
        </div>
    );
}
