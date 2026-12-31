import { useEffect, useEffectEvent, useRef, useState } from "react";
import { bands, css } from "./colors";
import type { Dims } from "./calc/units";
import type { Mesh } from "./fea/mesh";
import type { Solution } from "./fea/run";
import { fieldValues, FIELDS, type FieldKey } from "./fea/results";
import type { Shape } from "./fea/shape";
import { faceName } from "./fields";
import type { LoadCase, Model } from "./model";
import { said } from "./resolve";
import { View, VIEWS, type Look, type Shown } from "./View";

// The part in the middle of the editor (View.ts draws it): its faces to pick, its mesh, or a load case's result, with
// the legend, and what's shown of it.

export interface Solved {
    mesh: Mesh;
    solution: Solution;
}

/** How a result's shown: kept from one load case to the next. */
export interface Showing {
    field: FieldKey;
    mode: number;
    scale: "auto" | "true" | "none"; // how its movement's shown
    lines: boolean;
    playing: boolean;
}
export const FIRST_SHOWING: Showing = { field: "von_mises", mode: 0, scale: "auto", lines: false, playing: false };

const STRESS: Dims = [-1, 1, -2, 0, 0];
const LENGTH: Dims = [1, 0, 0, 0, 0];

/** A field's value in words; a mode's shape has a size, but no meaning in millimeters. */
export function fieldSaid(key: FieldKey, value: number, one: LoadCase, model: Model): string {
    const { kind } = FIELDS[key];
    if (one.type !== "static") return value.toFixed(2);
    if (kind === "ratio") return value.toFixed(2);
    return kind === "stress"
        ? said({ value: value * 1e6, dims: STRESS }, model, 3)
        : said({ value: value / 1e3, dims: LENGTH }, model, 3);
}

/** What to draw of a load case, and the range its colors are of. */
export function shownOf(
    one: LoadCase,
    solved: Solved,
    showing: Showing,
    shape: Shape,
    strength: number | null,
): Shown | null {
    const field = one.type === "static" ? showing.field : "displacement";
    const { fields } = solved.solution;
    const mode = Math.min(showing.mode, fields.modes.length - 1);
    let values = fieldValues(fields, field, mode, strength);
    if (!values) return null;
    let [low, high] = [Infinity, -Infinity];
    for (const value of values) [low, high] = [Math.min(low, value), Math.max(high, value)];
    if (one.type !== "static" && high > 0) {
        values = values.map((value) => value / high); // its shape: how far each point moves, next to the furthest
        [low, high] = [0, 1];
    }
    const moved = fields.modes[mode]!.displacement;
    let furthest = 0;
    for (let i = 0; i < moved.length; i += 3)
        furthest = Math.max(furthest, Math.hypot(moved[i]!, moved[i + 1]!, moved[i + 2]!));
    const across = Math.hypot(...shape.high.map((x, k) => x - shape.low[k]!));
    const auto = furthest > 0 ? (0.08 * across) / furthest : 0;
    // Exaggerated so it can be seen, to a round number; never shown smaller than it is.
    const round = Number(auto.toPrecision(1));
    const times =
        showing.scale === "none"
            ? 0
            : showing.scale === "true" && one.type === "static"
              ? 1
              : one.type === "static"
                ? Math.max(1, round)
                : auto;
    return {
        mesh: solved.mesh,
        values,
        low,
        high,
        reversed: FIELDS[field].kind === "ratio",
        moved,
        times,
        lines: showing.lines,
    };
}

export function ViewPane({
    shape,
    look,
    mesh,
    solved,
    one,
    model,
    strength,
    showing,
    onShowing,
    onPick,
    waiting,
    empty,
}: {
    shape: Shape | null;
    look: Look;
    mesh: Mesh | null; // to show in place of the part
    solved: Solved | null; // to show in place of either
    one: LoadCase | null; // the load case it's of
    model: Model;
    strength: number | null; // yield, MPa
    showing: Showing;
    onShowing: (showing: Showing) => void;
    onPick: (face: number) => void;
    waiting: string | null; // what's going on
    empty: string | null; // why there's no part to show
}) {
    const box = useRef<HTMLDivElement>(null);
    const view = useRef<View | null>(null);
    const [ready, setReady] = useState(false);
    const [broken, setBroken] = useState(false);
    const [under, setUnder] = useState<{ face?: number; value?: number; x: number; y: number } | null>(null);
    const pick = useEffectEvent(onPick);
    useEffect(() => {
        try {
            view.current = new View(box.current!, { pick: (face) => pick(face), hover: setUnder });
            setReady(true);
        } catch {
            setBroken(true); // no WebGL: the faces can still be picked from their lists
        }
        return () => {
            view.current?.dispose();
            view.current = null;
        };
    }, []);
    useEffect(() => view.current?.setShape(shape), [shape, ready]);
    useEffect(() => view.current?.setLook(look), [look, ready]);
    const shown = one && solved && shape ? shownOf(one, solved, showing, shape, strength) : null;
    const playing = showing.playing && Boolean(shown);
    useEffect(() => {
        const plain: Shown | null = mesh && {
            mesh,
            values: new Float32Array(mesh.nodes.length / 3),
            low: 0,
            high: 0,
            reversed: false,
            moved: null,
            times: 0,
            lines: true,
        };
        view.current?.setResult(shown ?? plain);
        view.current?.play(playing);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- what shown is made of
    }, [mesh, solved, one?.id, one?.type, showing, shape, strength, ready]);
    const field = one?.type === "static" ? showing.field : "displacement";
    return (
        <div className="yy-view" aria-label="The part" role="region">
            <div className="yy-canvas" ref={box} />
            {broken && (
                <p className="yy-view-note">This browser can&apos;t draw in 3D: pick faces from their list instead.</p>
            )}
            {empty && <p className="yy-view-note">{empty}</p>}
            <div className="yy-views" role="group" aria-label="Views">
                {VIEWS.map((name) => (
                    <button
                        key={name}
                        type="button"
                        className="button-small"
                        onClick={() => view.current?.setView(name)}
                    >
                        {name === "iso" ? "Iso" : name[0]!.toUpperCase() + name.slice(1)}
                    </button>
                ))}
            </div>
            {one && solved && (
                <div className="yy-showing" role="group" aria-label="What's shown">
                    {one.type === "static" ? (
                        <select
                            aria-label="Show"
                            value={showing.field}
                            onChange={(event) => onShowing({ ...showing, field: event.target.value as FieldKey })}
                        >
                            {(Object.keys(FIELDS) as FieldKey[])
                                .filter((key) => key !== "yield_factor" || strength !== null)
                                .map((key) => (
                                    <option key={key} value={key}>
                                        {FIELDS[key].label}
                                    </option>
                                ))}
                        </select>
                    ) : (
                        <select
                            aria-label="Mode"
                            value={Math.min(showing.mode, solved.solution.fields.modes.length - 1)}
                            onChange={(event) => onShowing({ ...showing, mode: Number(event.target.value) })}
                        >
                            {solved.solution.fields.modes.map((mode, i) => (
                                <option key={i} value={i}>
                                    Mode {i + 1}
                                    {mode.factor === undefined
                                        ? ""
                                        : one.type === "modal"
                                          ? `: ${mode.factor.toPrecision(4)} Hz`
                                          : `: ${mode.factor.toPrecision(4)} × the loads`}
                                </option>
                            ))}
                        </select>
                    )}
                    <select
                        aria-label="Movement"
                        value={showing.scale}
                        onChange={(event) => onShowing({ ...showing, scale: event.target.value as Showing["scale"] })}
                    >
                        <option value="auto">
                            Moved
                            {shown && one.type === "static" && showing.scale === "auto"
                                ? `, ×${shown.times.toLocaleString("en-US")}`
                                : ""}
                        </option>
                        {one.type === "static" && <option value="true">Moved, to scale</option>}
                        <option value="none">Not moved</option>
                    </select>
                    <label>
                        <input
                            type="checkbox"
                            checked={showing.lines}
                            onChange={(event) => onShowing({ ...showing, lines: event.target.checked })}
                        />{" "}
                        Mesh
                    </label>
                    <button
                        type="button"
                        className="button-small"
                        aria-pressed={showing.playing}
                        onClick={() => onShowing({ ...showing, playing: !showing.playing })}
                    >
                        {showing.playing ? "Stop" : "Play"}
                    </button>
                </div>
            )}
            {one && shown && (
                <Legend
                    title={one.type === "static" ? FIELDS[field].label : "Mode shape"}
                    shown={shown}
                    say={(value) => fieldSaid(field, value, one, model)}
                />
            )}
            {under && (under.value !== undefined || under.face !== undefined) && (
                <div className="yy-under-mouse" style={{ left: under.x + 14, top: under.y + 14 }}>
                    {under.value !== undefined
                        ? one && shown && fieldSaid(field, under.value, one, model)
                        : faceName(shape, under.face!)}
                </div>
            )}
            {waiting && (
                <div className="yy-waiting" role="status">
                    <span className="yy-spinner" aria-hidden="true" /> {waiting}
                </div>
            )}
        </div>
    );
}

export function Legend({ title, shown, say }: { title: string; shown: Shown; say: (value: number) => string }) {
    const colors = bands(shown.reversed);
    const step = (shown.high - shown.low) / colors.length;
    return (
        <figure className="yy-legend">
            <figcaption>{title}</figcaption>
            <ol>
                {[...colors].reverse().map((color, i) => (
                    <li key={i}>
                        <span className="yy-swatch" style={{ background: css(color) }} />
                        <span>{say(shown.high - i * step)}</span>
                    </li>
                ))}
                <li className="yy-legend-low">
                    <span className="yy-swatch" />
                    <span>{say(shown.low)}</span>
                </li>
            </ol>
        </figure>
    );
}
