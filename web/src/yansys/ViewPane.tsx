import { useEffect, useEffectEvent, useRef, useState } from "react";
import { bands, css } from "./colors";
import type { Dims } from "./calc/units";
import { elementCount, METRICS, nodeCount, type Mesh, type Quality } from "./fea/mesh";
import type { Solution } from "./fea/run";
import { fieldValues, FIELDS, type FieldKey } from "./fea/results";
import type { Shape, Vec } from "./fea/shape";
import { faceName, NumberField } from "./fields";
import type { LoadCase, Model } from "./model";
import { said } from "./resolve";
import { Probe, type Chosen } from "./Probe";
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
export const FIRST_SHOWING: Showing = { field: "von_mises", mode: 0, scale: "auto", lines: true, playing: false };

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
        each: false,
        low,
        high,
        reversed: FIELDS[field].kind === "ratio",
        moved,
        times,
        lines: showing.lines,
    };
}

/** A plane the view's cut open along, as it's set: how far along an axis of what's shown, from 0 to 1. */
interface Opening {
    axis: 0 | 1 | 2;
    share: number;
    flip: boolean;
}
/** Where that is, in mm, to a round number, as a part's middle is rarely quite one in its triangles. */
const placeOf = ({ axis, share }: Opening, { low, high }: Shape) => {
    const wide = high[axis]! - low[axis]!;
    const round = 10 ** (Math.floor(Math.log10(wide || 1)) - 2);
    return Math.round((low[axis]! + share * wide) / round) * round;
};

/** A mesh alone: plain, or its elements colored by how good they are. */
export function shownMesh(mesh: Mesh, quality: Quality | null): Shown {
    const best = quality && METRICS[quality.metric].best;
    const out = quality && (quality.metric === "quality" || quality.metric === "skewness"); // of 1
    return {
        mesh,
        values: quality?.of ?? new Float32Array(elementCount(mesh)),
        each: true,
        low: quality ? (out ? 0 : 1) : 0,
        high: quality ? (out ? 1 : Math.max(quality.max, 1.01)) : 0,
        reversed: best === "high",
        moved: null,
        times: 0,
        lines: true,
    };
}

export function ViewPane({
    shape,
    look,
    mesh,
    quality,
    solved,
    one,
    model,
    strength,
    showing,
    onShowing,
    onPick,
    chosen,
    onChosen,
    waiting,
    empty,
}: {
    shape: Shape | null;
    look: Look;
    mesh: Mesh | null; // to show in place of the part
    quality: Quality | null; // its elements', by the metric picked
    solved: Solved | null; // to show in place of either
    one: LoadCase | null; // the load case it's of
    model: Model;
    strength: number | null; // yield, MPa
    showing: Showing;
    onShowing: (showing: Showing) => void;
    onPick: (face: number) => void;
    chosen: Chosen; // the nodes or elements picked out of what's shown
    onChosen: (chosen: Chosen) => void;
    waiting: string | null; // what's going on
    empty: string | null; // why there's no part to show
}) {
    const box = useRef<HTMLDivElement>(null);
    const view = useRef<View | null>(null);
    const [ready, setReady] = useState(false);
    const [broken, setBroken] = useState(false);
    const [under, setUnder] = useState<{ face?: number; value?: number; x: number; y: number } | null>(null);
    const [colored, setColored] = useState(false); // the mesh, by its metric
    const [opening, setOpening] = useState<Opening | null>(null); // a section, to see inside: of the view alone
    const pick = useEffectEvent(onPick);
    const probe = useEffectEvent((hit: { node: number; element: number }, more: boolean) => {
        const id = hit[chosen.kind];
        const had = chosen.ids.includes(id);
        const others = more ? chosen.ids.filter((each) => each !== id) : [];
        onChosen({ ...chosen, ids: had && (more || chosen.ids.length === 1) ? others : [...others, id] });
    });
    useEffect(() => {
        try {
            view.current = new View(box.current!, {
                pick: (face) => pick(face),
                probe: (hit, more) => probe(hit, more),
                hover: setUnder,
            });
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
    useEffect(() => {
        if (!opening || !shape) return view.current?.setSection(null);
        const along = (x: number) => [0, 1, 2].map((k) => (k === opening.axis ? x : 0)) as Vec;
        view.current?.setSection({ at: along(placeOf(opening, shape)), way: along(opening.flip ? 1 : -1) });
    }, [opening, shape, ready]);
    useEffect(() => view.current?.setLook(look), [look, ready]);
    const shown = one && solved && shape ? shownOf(one, solved, showing, shape, strength) : null;
    const playing = showing.playing && Boolean(shown);
    useEffect(() => {
        const plain = mesh && shownMesh(mesh, colored ? quality : null);
        view.current?.setResult(shown ?? plain);
        view.current?.play(playing);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- what shown is made of
    }, [mesh, quality, colored, solved, one?.id, one?.type, showing, shape, strength, ready]);
    const at = shown?.mesh ?? mesh;
    useEffect(() => {
        view.current?.mark({
            nodes: at && chosen.kind === "node" ? chosen.ids : [],
            elements: at && chosen.kind === "element" ? chosen.ids : [],
        });
    }, [chosen, at, ready]);
    const field = one?.type === "static" ? showing.field : "displacement";
    const filter = at && (
        <>
            <select
                aria-label="Selection filter"
                value={chosen.kind}
                onChange={(event) => onChosen({ kind: event.target.value as Chosen["kind"], ids: [] })}
            >
                <option value="node">Select nodes</option>
                <option value="element">Select elements</option>
            </select>
            <span className="yy-id">
                <NumberField
                    key={`${chosen.kind} ${chosen.ids.join()}`}
                    label={chosen.kind === "node" ? "Node ID" : "Element ID"}
                    value={chosen.ids.length === 1 ? chosen.ids[0]! + 1 : null}
                    placeholder="ID"
                    range={[1, chosen.kind === "node" ? nodeCount(at) : elementCount(at)]}
                    whole
                    onCommit={(id) => onChosen({ ...chosen, ids: id === null ? [] : [id - 1] })}
                />
            </span>
        </>
    );
    return (
        <div className="yy-view" aria-label="The part" role="region">
            <div className="yy-canvas" ref={box} />
            {broken && <p className="yy-view-note">No WebGL: select faces from their list.</p>}
            {empty && <p className="yy-view-note">{empty}</p>}
            {opening && shape && (
                <div className="yy-opening" role="group" aria-label="Section plane">
                    <select
                        aria-label="Section normal"
                        value={opening.axis}
                        onChange={(event) =>
                            setOpening({ ...opening, axis: Number(event.target.value) as Opening["axis"] })
                        }
                    >
                        {["X", "Y", "Z"].map((name, axis) => (
                            <option key={name} value={axis}>
                                {name}
                            </option>
                        ))}
                    </select>
                    <input
                        type="range"
                        aria-label="Section position"
                        aria-valuetext={said({ value: placeOf(opening, shape) / 1e3, dims: LENGTH }, model, 3)}
                        min={0}
                        max={1}
                        step={0.005}
                        value={opening.share}
                        onChange={(event) => setOpening({ ...opening, share: Number(event.target.value) })}
                    />
                    <output>{said({ value: placeOf(opening, shape) / 1e3, dims: LENGTH }, model, 3)}</output>
                    <button
                        type="button"
                        className="button-small"
                        onClick={() => setOpening({ ...opening, flip: !opening.flip })}
                    >
                        Flip
                    </button>
                </div>
            )}
            <div className="yy-views" role="group" aria-label="Views">
                <button
                    type="button"
                    className="button-small"
                    aria-pressed={Boolean(opening)}
                    disabled={!shape}
                    onClick={() => setOpening(opening ? null : { axis: 0, share: 0.5, flip: false })}
                >
                    Section
                </button>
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
                            aria-label="Result shown"
                            value={showing.field}
                            onChange={(event) => onShowing({ ...showing, field: event.target.value as FieldKey })}
                        >
                            {[...new Set(Object.values(FIELDS).map(({ group }) => group))].map((group) => (
                                <optgroup key={group} label={group}>
                                    {(Object.keys(FIELDS) as FieldKey[])
                                        .filter((key) => FIELDS[key].group === group)
                                        .filter((key) => key !== "yield_factor" || strength !== null)
                                        .map((key) => (
                                            <option key={key} value={key}>
                                                {FIELDS[key].label}
                                            </option>
                                        ))}
                                </optgroup>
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
                                          : `: ${mode.factor.toPrecision(4)}× loads`}
                                </option>
                            ))}
                        </select>
                    )}
                    <select
                        aria-label="Deformation scale"
                        value={showing.scale}
                        onChange={(event) => onShowing({ ...showing, scale: event.target.value as Showing["scale"] })}
                    >
                        <option value="auto">
                            Auto scale
                            {shown && one.type === "static" && showing.scale === "auto"
                                ? ` (${shown.times.toLocaleString("en-US")}×)`
                                : ""}
                        </option>
                        {one.type === "static" && <option value="true">True scale</option>}
                        <option value="none">Undeformed</option>
                    </select>
                    <label>
                        <input
                            type="checkbox"
                            checked={showing.lines}
                            onChange={(event) => onShowing({ ...showing, lines: event.target.checked })}
                        />{" "}
                        Show mesh
                    </label>
                    <button
                        type="button"
                        className="button-small"
                        aria-pressed={showing.playing}
                        onClick={() => onShowing({ ...showing, playing: !showing.playing })}
                    >
                        {showing.playing ? "Stop" : "Animate"}
                    </button>
                    {filter}
                </div>
            )}
            {!shown && mesh && (
                <div className="yy-showing" role="group" aria-label="What's shown">
                    <select
                        aria-label="Display style"
                        value={colored ? "metric" : "plain"}
                        onChange={(event) => setColored(event.target.value === "metric")}
                    >
                        <option value="plain">Body color</option>
                        <option value="metric">Mesh metric</option>
                    </select>
                    {filter}
                </div>
            )}
            {!shown && mesh && colored && quality && (
                <Legend
                    title={METRICS[quality.metric].label}
                    shown={shownMesh(mesh, quality)}
                    say={(value) => value.toFixed(2)}
                />
            )}
            {at && (
                <Probe
                    chosen={chosen}
                    mesh={at}
                    solved={shown ? solved : null}
                    one={one}
                    values={shown?.values ?? null}
                    title={one?.type === "static" ? FIELDS[field].label : "Mode shape"}
                    say={(value, key = field) => (one ? fieldSaid(key, value, one, model) : "")}
                    model={model}
                    strength={strength}
                    mode={Math.min(showing.mode, (solved?.solution.fields.modes.length ?? 1) - 1)}
                    onClear={() => onChosen({ ...chosen, ids: [] })}
                />
            )}
            {one && shown && (
                <Legend
                    title={one.type === "static" ? FIELDS[field].label : "Mode shape"}
                    shown={shown}
                    say={(value) => fieldSaid(field, value, one, model)}
                />
            )}
            {under && (under.value !== undefined ? shown || (mesh && colored) : under.face !== undefined) && (
                <div className="yy-under-mouse" style={{ left: under.x + 14, top: under.y + 14 }}>
                    {under.value !== undefined
                        ? one && shown
                            ? fieldSaid(field, under.value, one, model)
                            : under.value.toFixed(2)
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
