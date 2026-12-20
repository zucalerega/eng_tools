/** A gold switch between two choices, both named inside it (Steady | Transient, Mass | Volume): on is the second. */
export function Switch({
    on,
    off: offLabel,
    onLabel,
    label,
    disabled,
    onChange,
}: {
    on: boolean;
    off: string;
    onLabel: string;
    label: string; // what it's called, as read aloud: on is the second choice
    disabled: boolean;
    onChange: () => void;
}) {
    return (
        <button
            type="button"
            role="switch"
            className="ff-mode"
            aria-checked={on}
            aria-label={label}
            disabled={disabled}
            onClick={onChange}
        >
            <span className="ff-mode-knob" aria-hidden="true" />
            <span className={`ff-mode-label${on ? "" : " ff-mode-chosen"}`}>{offLabel}</span>
            <span className={`ff-mode-label${on ? " ff-mode-chosen" : ""}`}>{onLabel}</span>
        </button>
    );
}
