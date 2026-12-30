import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import type { MeasuredField } from "./caliper";
import { MeasureButton } from "./Measure";

/** A text field that changes what it's for only when it's left or Enter is pressed (Escape: back as it was). */
export function CommitField({
    label,
    value,
    disabled,
    suffix,
    problemOf,
    onCommit,
    multiline = false,
    after,
    before,
    wanted = false,
    mark,
    measure,
}: {
    label: string;
    value: string;
    disabled: boolean;
    suffix?: string;
    problemOf?: (typed: string) => string | null;
    onCommit: (typed: string) => void;
    multiline?: boolean;
    after?: ReactNode; // in line with the box, after its unit: a tag, a button
    before?: ReactNode; // in line with the box, before it: what it's given as
    wanted?: boolean; // blank, it's red: a run needs it
    mark?: ReactNode; // after its name: the dot of a value linked to Piper
    measure?: MeasuredField; // one Caliper can measure
}) {
    const [typed, setTyped] = useState(value);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        setTyped(value);
        setProblem(null);
    }, [value]);
    const commit = () => {
        if (typed === value) {
            setProblem(null);
            return;
        }
        const wrong = problemOf?.(typed) ?? null;
        setProblem(wrong);
        if (!wrong) {
            onCommit(typed);
        }
    };
    const key = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        if (event.key === "Enter" && !multiline) {
            event.currentTarget.blur();
        } else if (event.key === "Escape") {
            setTyped(value);
            setProblem(null);
        }
    };
    const Field = before ? "div" : "label"; // a label would press the first button in it
    return (
        <Field className="field ff-field">
            <span>
                {label}
                {mark}
            </span>
            <span className="ff-input">
                {before}
                {multiline ? (
                    <textarea
                        rows={3}
                        value={typed}
                        disabled={disabled}
                        aria-invalid={problem !== null}
                        onChange={(event) => setTyped(event.target.value)}
                        onBlur={commit}
                        onKeyDown={key}
                    />
                ) : (
                    <input
                        aria-label={suffix ? `${label} (${suffix})` : label}
                        value={typed}
                        disabled={disabled}
                        aria-invalid={problem !== null || (wanted && value === "")}
                        onChange={(event) => setTyped(event.target.value)}
                        onBlur={commit}
                        onKeyDown={key}
                    />
                )}
                {measure && !disabled && (
                    <MeasureButton
                        field={measure}
                        onOpen={() => {
                            setTyped(value);
                            setProblem(null);
                        }}
                    />
                )}
                {suffix && <span className="ff-unit">{suffix}</span>}
                {after}
            </span>
            {problem && <span className="ff-field-problem">{problem}</span>}
        </Field>
    );
}
