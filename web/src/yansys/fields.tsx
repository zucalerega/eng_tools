import { useEffect, useId, useState, type ReactNode } from "react";
import type { Dims } from "./calc/units";
import type { Piece } from "./calc/typeset";
import { toMathML } from "./calc/typeset";
import type { FaceRef } from "./model";
import { fieldUnit, said, type Study } from "./resolve";
import type { Shape } from "./fea/shape";

// The fields Yansys's panels are made of: one that's kept as it's left, one that's a quantity, and one that's faces.

/** Text that's kept when it's left, or Enter's pressed; Escape puts it back. */
export function TextField({
    label,
    value,
    onCommit,
    placeholder,
    multiline = false,
    hidden = false,
    list,
    bad = false,
    described,
}: {
    label: string;
    value: string;
    onCommit: (typed: string) => void;
    placeholder?: string;
    multiline?: boolean;
    hidden?: boolean; // its label's only for screen readers
    list?: string;
    bad?: boolean;
    described?: string;
}) {
    const [typed, setTyped] = useState(value);
    useEffect(() => setTyped(value), [value]);
    const shared = {
        "aria-label": label,
        "aria-invalid": bad || undefined,
        "aria-describedby": described,
        value: typed,
        placeholder,
        onBlur: () => typed !== value && onCommit(typed),
    };
    const box = multiline ? (
        <textarea {...shared} rows={3} onChange={(event) => setTyped(event.target.value)} />
    ) : (
        <input
            {...shared}
            list={list}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") setTyped(value);
            }}
        />
    );
    if (hidden) return box;
    return (
        <label className="yy-field">
            <span className="yy-label">{label}</span>
            {box}
        </label>
    );
}

/** A quantity: a number (in the unit beside it), a number with a unit, or a formula of the sheets' names. What a formula
 * comes to, or what's wrong with it, shows under it. */
export function Amount({
    label,
    value,
    dims,
    study,
    onCommit,
    optional = false,
    placeholder,
    after,
}: {
    label: string;
    value: string;
    dims: Dims;
    study: Study;
    onCommit: (typed: string) => void;
    optional?: boolean; // empty says something: placeholder says what
    placeholder?: string;
    after?: ReactNode;
}) {
    const unit = fieldUnit(dims, study.model);
    const found = value.trim() ? study.book.field(value, dims, unit) : null;
    const about = useId();
    const plain = /^[-+\d.,e\s]*$/i.test(value); // a number alone is in the unit beside it, and needs nothing under it
    return (
        <div className="yy-field">
            <span className="yy-label" aria-hidden="true">
                {label}
            </span>
            <span className="yy-amount">
                <TextField
                    hidden
                    label={label}
                    value={value}
                    placeholder={placeholder}
                    list="yy-names"
                    bad={Boolean(found?.error) || (!optional && !value.trim())}
                    described={about}
                    onCommit={onCommit}
                />
                {plain && unit.symbol && <span className="yy-unit">{unit.symbol === "g₀" ? "g" : unit.symbol}</span>}
                {after}
            </span>
            <span id={about} className={found?.error ? "yy-under yy-bad" : "yy-under"}>
                {found?.error ??
                    (found?.quantity && !plain && value.trim().startsWith("=")
                        ? `= ${said(found.quantity, study.model)}`
                        : null)}
            </span>
        </div>
    );
}

export function faceName(shape: Shape | null, face: number): string {
    const found = shape?.faces[face];
    if (!found) return `Face ${face + 1}`;
    const kind =
        found.kind === "round"
            ? `${found.inside ? "hole" : "round"} ⌀${(2 * found.radius!).toPrecision(3)} mm`
            : found.kind === "flat"
              ? "flat"
              : "curved";
    return `Face ${face + 1}: ${kind}, ${Number(found.area.toPrecision(3)).toLocaleString("en-US")} mm²`;
}

/** The faces something's on: picked in the 3D view while this is open, or from the list. */
export function Faces({
    faces,
    shape,
    onChange,
    wanted = true,
}: {
    faces: FaceRef[];
    shape: Shape | null;
    onChange: (faces: number[]) => void;
    wanted?: boolean;
}) {
    const picked = faces.map((ref) => ref.face);
    return (
        <div className="yy-field" role="group" aria-label="Faces">
            <span className="yy-label">Faces</span>
            <div className={`yy-faces ${wanted && !faces.length ? "yy-faces-none" : ""}`}>
                {faces.length === 0 && <span className="muted">Click faces on the part to pick them</span>}
                {picked.map((face) => (
                    <span key={face} className="yy-chip">
                        {faceName(shape, face)}
                        <button
                            type="button"
                            aria-label={`Take out face ${face + 1}`}
                            onClick={() => onChange(picked.filter((one) => one !== face))}
                        >
                            ×
                        </button>
                    </span>
                ))}
            </div>
            <span className="yy-faces-more">
                {shape && (
                    <select
                        aria-label="Add a face"
                        value=""
                        onChange={(event) => onChange([...picked, Number(event.target.value)])}
                    >
                        <option value="">Add a face…</option>
                        {shape.faces.map(
                            (_, face) =>
                                !picked.includes(face) && (
                                    <option key={face} value={face}>
                                        {faceName(shape, face)}
                                    </option>
                                ),
                        )}
                    </select>
                )}
                {faces.length > 1 && (
                    <button type="button" className="button-small" onClick={() => onChange([])}>
                        Clear
                    </button>
                )}
            </span>
        </div>
    );
}

/** An equation, as the browser typesets it. */
export const Equation = ({ piece }: { piece: Piece }) => (
    // toMathML escapes all the text it's given.
    <span
        className="yy-math"
        dangerouslySetInnerHTML={{ __html: `<math displaystyle="true">${toMathML(piece)}</math>` }}
    />
);
