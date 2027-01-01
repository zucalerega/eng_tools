import { Notice } from "../components";
import type { Shape } from "./fea/shape";
import { Amount, Choice, faceName, NumberField, refs, Section } from "./fields";
import { SYMMETRY_TYPES, type Symmetry, type SymmetryType } from "./model";
import type { PanelProps } from "./panels";
import { ANGLE, LENGTH, symmetrySaid, wholeOf, type Assumed } from "./resolve";

// Symmetry, with the part's geometry: the piece that's solved in place of all of it.

export interface PieceState {
    piece: Shape | null; // what's solved; all of the part, without symmetry
    problem: string | null; // why it can't be cut so
    assumed: Assumed[]; // what it takes for granted of the rest of the part
    wholeShown: boolean;
    onWholeShown: (shown: boolean) => void;
}

const TYPES = { none: { label: "Whole part" }, ...SYMMETRY_TYPES };
const AXES = { x: { label: "X" }, y: { label: "Y" }, z: { label: "Z" } };
const SIDES = { "+": { label: "Positive" }, "-": { label: "Negative" } };

export function SymmetrySection({ study, shape, change, cut }: PanelProps & { cut: PieceState }) {
    const { model } = study;
    const { symmetry } = model;
    const set = (next: Partial<Symmetry>) => change({ ...model, symmetry: { ...symmetry!, ...next } });
    const pick = (type: SymmetryType | "none") =>
        change({
            ...model,
            symmetry:
                type === "none"
                    ? null
                    : { axis: "z", ...symmetry, type, ...(type === "sector" && { count: symmetry?.count ?? 4 }) },
        });
    const middle = symmetry?.middle?.face ?? null;
    return (
        <Section title="Symmetry">
            <Choice label="Solve" value={symmetry?.type ?? "none"} of={TYPES} onPick={pick} />
            {symmetry && (
                <Choice
                    label={symmetry.type === "half" ? "Plane normal" : "Axis"}
                    value={symmetry.axis}
                    of={AXES}
                    onPick={(axis) => set({ axis })}
                />
            )}
            {symmetry?.type === "half" && (
                <>
                    <Amount
                        label="Position"
                        value={symmetry.position ?? ""}
                        dims={LENGTH}
                        study={study}
                        optional
                        placeholder="Middle"
                        onCommit={(position) => set({ position })}
                    />
                    <Choice
                        label="Side kept"
                        value={symmetry.keep ?? "+"}
                        of={SIDES}
                        onPick={(keep) => set({ keep })}
                    />
                </>
            )}
            {symmetry?.type === "sector" && (
                <>
                    <NumberField
                        label="Number of sectors"
                        value={symmetry.count ?? null}
                        range={[2, 360]}
                        whole
                        onCommit={(count) => count && set({ count })}
                    />
                    <label className="yy-field">
                        <span className="yy-label">Middle face</span>
                        <select
                            aria-label="Middle face"
                            value={middle ?? ""}
                            onChange={(event) =>
                                set({
                                    middle:
                                        event.target.value === ""
                                            ? null
                                            : (refs(shape, [Number(event.target.value)])[0] ?? null),
                                })
                            }
                        >
                            <option value="">None</option>
                            {middle !== null && middle < 0 && <option value={middle}>Pick it again</option>}
                            {shape?.faces.map((_, face) => (
                                <option key={face} value={face}>
                                    {faceName(shape, face)}
                                </option>
                            ))}
                        </select>
                    </label>
                    <Amount
                        label="Angle"
                        value={symmetry.angle ?? ""}
                        dims={ANGLE}
                        study={study}
                        optional
                        placeholder="0"
                        onCommit={(angle) => set({ angle })}
                    />
                    {(["x", "y", "z"] as const)
                        .filter((way) => way !== symmetry.axis)
                        .map((way) => (
                            <Amount
                                key={way}
                                label={`Axis ${way.toUpperCase()} coordinate`}
                                value={symmetry[`p${way}`] ?? ""}
                                dims={LENGTH}
                                study={study}
                                optional
                                placeholder="Auto"
                                onCommit={(typed) => set({ [`p${way}`]: typed })}
                            />
                        ))}
                </>
            )}
            {symmetry && cut.problem && <Notice tone="error">{cut.problem}</Notice>}
            {symmetry && cut.piece && (
                <>
                    <p className="yy-under">
                        Solves {symmetrySaid(model)}. Type loads as the whole part&apos;s: the piece takes its share.
                    </p>
                    {cut.assumed.map(({ said }) => (
                        <Notice key={said} tone="warning">
                            {said}
                        </Notice>
                    ))}
                </>
            )}
        </Section>
    );
}

/** Whether the view shows the piece, or all of the part. Anyone's, as it changes nothing. */
export const WholeShown = ({ cut }: { cut: PieceState }) =>
    cut.piece && wholeOf(cut.piece) !== cut.piece ? (
        <label className="yy-whole-shown">
            <input
                type="checkbox"
                checked={cut.wholeShown}
                onChange={(event) => cut.onWholeShown(event.target.checked)}
            />{" "}
            Show the whole part
        </label>
    ) : null;
