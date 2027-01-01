import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import type { Dims } from "./calc/units";
import type { Piece } from "./calc/typeset";
import { toMathML } from "./calc/typeset";
import type { FaceRef, Located } from "./model";
import { amountSaid, fieldUnit, LENGTH, type Study } from "./resolve";
import type { Shape } from "./fea/shape";

// The fields Yansys's panels are made of: one that's kept as it's left, one that's a quantity, and one that's faces.

/** Whether the analysis open is someone's who only reads it (the server decides: can_edit). */
export const ReadOnly = createContext(false);

/** Fields that change the analysis, which can't be used by someone who only reads it. What's around them still can: what
 * shows a mesh or a graph, and solving, which nothing's kept of. */
export const Editing = ({ children }: { children: ReactNode }) =>
    useContext(ReadOnly) ? (
        <fieldset className="yy-read-only" disabled>
            {children}
        </fieldset>
    ) : (
        children
    );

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

export function Choice<T extends string>({
    label,
    value,
    of,
    onPick,
}: {
    label: string;
    value: T;
    of: Record<T, { label: string }>;
    onPick: (value: T) => void;
}) {
    return (
        <label className="yy-field">
            <span className="yy-label">{label}</span>
            <select aria-label={label} value={value} onChange={(event) => onPick(event.target.value as T)}>
                {(Object.keys(of) as T[]).map((key) => (
                    <option key={key} value={key}>
                        {of[key].label}
                    </option>
                ))}
            </select>
        </label>
    );
}

/** A plain number in a range; blank is null, where a placeholder says what that means. */
export function NumberField({
    label,
    value,
    range: [least, most],
    whole = false,
    unit,
    placeholder,
    onCommit,
}: {
    label: string;
    value: number | null;
    range: [number, number];
    whole?: boolean;
    unit?: string;
    placeholder?: string;
    onCommit: (value: number | null) => void;
}) {
    const [bad, setBad] = useState(false);
    const text = value === null ? "" : String(value);
    return (
        <div className="yy-field">
            <span className="yy-label" aria-hidden="true">
                {label}
            </span>
            <span className="yy-amount">
                <TextField
                    hidden
                    label={label}
                    value={text}
                    placeholder={placeholder}
                    bad={bad}
                    onCommit={(typed) => {
                        const read = Number(typed);
                        const good = typed.trim() ? read >= least && read <= most : placeholder !== undefined;
                        setBad(!good);
                        if (good) onCommit(typed.trim() ? (whole ? Math.round(read) : read) : null);
                    }}
                />
                {unit && <span className="yy-unit">{unit}</span>}
            </span>
            {bad && (
                <span className="yy-under yy-bad">
                    From {least} to {most}
                </span>
            )}
        </div>
    );
}

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
    <fieldset className="yy-section">
        <legend>{title}</legend>
        {children}
    </fieldset>
);

/** The model's own record of faces: enough of each to find it again in the part's next version. */
export const refs = (shape: Shape | null, faces: number[]): FaceRef[] =>
    faces.flatMap((face) => {
        const found = shape?.faces[face];
        return found ? [{ face, area: found.area, at: [...found.at] as [number, number, number] }] : [];
    });

/** A point: its coordinates typed, or put at the middle of a face. */
export function Point({
    title,
    at,
    study,
    shape,
    blank,
    onChange,
}: {
    title: string;
    at: Located;
    study: Study;
    shape: Shape | null;
    blank: string; // what a coordinate left blank is
    onChange: (change: Located) => void;
}) {
    return (
        <Section title={title}>
            {(["x", "y", "z"] as const).map((way) => (
                <Amount
                    key={way}
                    label={`${way.toUpperCase()} coordinate`}
                    value={at[`p${way}`] ?? ""}
                    dims={LENGTH}
                    study={study}
                    optional
                    placeholder={blank}
                    onCommit={(typed) => onChange({ [`p${way}`]: typed })}
                />
            ))}
            {shape && (
                <select
                    className="yy-from-face"
                    aria-label={`${title} from a face`}
                    value=""
                    onChange={(event) => {
                        const [px, py, pz] = shape.faces[Number(event.target.value)]!.at.map(
                            (x) => `${Number(x.toFixed(4))} mm`,
                        );
                        onChange({ px, py, pz });
                    }}
                >
                    <option value="">Centroid of face…</option>
                    {shape.faces.map((_, face) => (
                        <option key={face} value={face}>
                            {faceName(shape, face)}
                        </option>
                    ))}
                </select>
            )}
        </Section>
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
                        ? `= ${amountSaid(found.quantity, dims, study.model)}`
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
            ? found.whole
                ? `${found.inside ? "hole" : "cylinder"} ⌀${(2 * found.radius!).toPrecision(3)} mm`
                : `${found.inside ? "concave" : "convex"} R${found.radius!.toPrecision(3)} mm`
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
                {faces.length === 0 && <span className="muted">Select faces in the view</span>}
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
