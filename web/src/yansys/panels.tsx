import { useState, type ReactNode } from "react";
import { Notice, Time } from "../components";
import { onSite } from "../root";
import { yansys, type CaseResult, type Materials } from "./api";
import { formatNumber, sameDims, toUnit, type Unit } from "./calc/units";
import { typedQuantity } from "./calc/book";
import { elementCount, nodeCount, type Mesh, type MeshQuality } from "./fea/mesh";
import { MEASURES } from "./fea/results";
import { suggestedSize, sub, type Shape } from "./fea/shape";
import { Amount, Faces, TextField } from "./fields";
import { PROPERTIES, PROPERTY_KEYS, propertyUnit, type PropertyKey } from "./cards";
import {
    CASE_TYPES,
    LOAD_TYPES,
    SUPPORT_TYPES,
    type CaseType,
    type Load,
    type LoadCase,
    type LoadType,
    type MaterialProperties,
    type MaterialRef,
    type Model,
    type Requirement,
    type Support,
    type SupportType,
} from "./model";
import { message, PartPicker } from "./PartPicker";
import { check, fieldUnit, LENGTH, LOAD_DIMS, measuresOf, ROOM, said, type Study } from "./resolve";

// The panels beside the part, one for whatever's selected in the outline: each shows its fields, and says each change as
// a new model.

interface PanelProps {
    study: Study;
    shape: Shape | null;
    change: (model: Model) => void;
}

function Choice<T extends string>({
    label,
    value,
    of,
    onPick,
}: {
    label: string;
    value: T;
    of: Record<T, { label: string; hint?: string }>;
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
            {of[value].hint && <span className="yy-under">{of[value].hint}</span>}
        </label>
    );
}

// --- the part -----------------------------------------------------------------------------------------------------

export interface PartState {
    latest: number | null; // its latest version in Vault
    bodies: string[]; // its solids' names
    problem: string | null; // why its shape didn't load
}

export function PartPanel({
    study,
    shape,
    part,
    onPart,
}: PanelProps & { part: PartState; onPart: (part: Model["part"], keep: boolean) => void }) {
    const { model } = study;
    const [changing, setChanging] = useState(false);
    const at = model.part;
    if (!at || changing) {
        return (
            <>
                <PartPicker
                    picked={null}
                    onPick={(one) => {
                        setChanging(false);
                        onPart({ file: one.file, version: 0, path: one.path, configuration: "", body: 0 }, false);
                    }}
                />
                {changing && (
                    <button type="button" className="button-small" onClick={() => setChanging(false)}>
                        Keep {at?.path.split("/").at(-1)}
                    </button>
                )}
            </>
        );
    }
    const sides = shape && sub(shape.high, shape.low);
    const length = fieldUnit(LENGTH, model);
    const density = study.material?.properties.density;
    return (
        <>
            <p className="yy-part-name">
                <a href={onSite(`/vault/file/${at.file}`)}>{at.path.split("/").at(-1)}</a>{" "}
                <span className="muted">
                    v{at.version}
                    {at.configuration && `, ${at.configuration}`}
                </span>
            </p>
            {part.problem && <Notice tone="error">{part.problem}</Notice>}
            {part.latest !== null && part.latest > at.version && (
                <Notice tone="warning">
                    Vault has v{part.latest} now.{" "}
                    <button
                        type="button"
                        className="button-small"
                        onClick={() => onPart({ ...at, version: part.latest! }, true)}
                    >
                        Move to v{part.latest}
                    </button>
                </Notice>
            )}
            {part.bodies.length > 1 && (
                <label className="yy-field">
                    <span className="yy-label">Body</span>
                    <select
                        aria-label="Body"
                        value={at.body}
                        onChange={(event) => onPart({ ...at, body: Number(event.target.value) }, false)}
                    >
                        {part.bodies.map((name, i) => (
                            <option key={i} value={i}>
                                {name}
                            </option>
                        ))}
                    </select>
                    <span className="yy-under">
                        Yansys solves one solid at a time: the part&apos;s others aren&apos;t in it
                    </span>
                </label>
            )}
            {shape && sides && (
                <dl className="yy-facts">
                    <dt>Size</dt>
                    <dd>
                        {sides
                            .map((side) => formatNumber(toUnit({ value: side / 1e3, dims: LENGTH }, length), 4))
                            .join(" × ")}{" "}
                        {length.symbol}
                    </dd>
                    <dt>Volume</dt>
                    <dd>{said({ value: shape.volume * 1e-9, dims: [3, 0, 0, 0, 0] }, model)}</dd>
                    {density !== undefined && (
                        <>
                            <dt>Mass</dt>
                            <dd>{said({ value: shape.volume * 1e-9 * density, dims: [0, 1, 0, 0, 0] }, model)}</dd>
                        </>
                    )}
                    <dt>Faces</dt>
                    <dd>{shape.faces.length}</dd>
                </dl>
            )}
            <button type="button" className="button-small" onClick={() => setChanging(true)}>
                Change the part
            </button>
        </>
    );
}

// --- the material -------------------------------------------------------------------------------------------------

/** A property as it's typed: a number in its unit, or with one of its own; null where it's blank. */
export function readProperty(key: PropertyKey, text: string, unit: Unit): { value: number | null } | { error: string } {
    const { needed, dims, label } = PROPERTIES[key];
    if (!text.trim()) return needed ? { error: `A material needs its ${label.toLowerCase()}` } : { value: null };
    const typed = typedQuantity(text);
    if (!typed) return { error: "It isn't a number" };
    if (!typed.unit) return { value: typed.quantity.value * unit.scale };
    return sameDims(typed.quantity.dims, dims)
        ? { value: typed.quantity.value }
        : { error: `It's in ${unit.symbol || "no unit"}` };
}

export function PropertyFields({
    properties,
    changed = [],
    units,
    onChange,
    onReset,
}: {
    properties: MaterialProperties;
    changed?: PropertyKey[];
    units: Model["units"];
    onChange: (key: PropertyKey, value: number | null) => void;
    onReset?: (key: PropertyKey) => void;
}) {
    const [wrong, setWrong] = useState<Partial<Record<PropertyKey, string>>>({});
    return PROPERTY_KEYS.map((key) => {
        const unit = propertyUnit(key, { units });
        const value = properties[key];
        const shown = value === null ? "" : formatNumber(value / unit.scale, 5).replace(/,/g, "");
        return (
            <div key={key} className="yy-field yy-property">
                <span className="yy-label" aria-hidden="true">
                    {PROPERTIES[key].label}
                </span>
                <span className="yy-amount">
                    <TextField
                        hidden
                        label={PROPERTIES[key].label}
                        // Small ones as people type them, "2.36e-5", which can be read back.
                        value={
                            /×/.test(shown)
                                ? String(Number((value! / unit.scale).toPrecision(5)))
                                : shown.replace("−", "-")
                        }
                        placeholder="Not known"
                        bad={wrong[key] !== undefined}
                        onCommit={(text) => {
                            const read = readProperty(key, text, unit);
                            setWrong({ ...wrong, [key]: "error" in read ? read.error : undefined });
                            if ("value" in read) onChange(key, read.value);
                        }}
                    />
                    {unit.symbol && <span className="yy-unit">{unit.symbol}</span>}
                    {changed.includes(key) && (
                        <button
                            type="button"
                            className="yy-reset"
                            title="Changed here: put back the card's"
                            onClick={() => onReset?.(key)}
                        >
                            Reset<span className="visually-hidden"> {PROPERTIES[key].label}</span>
                        </button>
                    )}
                </span>
                {wrong[key] && <span className="yy-under yy-bad">{wrong[key]}</span>}
            </div>
        );
    });
}

export function MaterialSelect({
    from,
    all,
    onPick,
}: {
    from: string;
    all: Materials;
    onPick: (from: string) => void;
}) {
    return (
        <label className="yy-field">
            <span className="yy-label">Material</span>
            <select aria-label="Material" value={from} onChange={(event) => onPick(event.target.value)}>
                {!from && <option value="">Pick one…</option>}
                {all.cards.length > 0 && (
                    <optgroup label="The team's">
                        {all.cards
                            .filter((one) => !one.deleted_at || from === `card:${one.id}`)
                            .map((one) => (
                                <option key={one.id} value={`card:${one.id}`}>
                                    {one.name}
                                </option>
                            ))}
                    </optgroup>
                )}
                <optgroup label="Yansys's">
                    {all.library.map((one) => (
                        <option key={one.key} value={`library:${one.key}`}>
                            {one.name}
                        </option>
                    ))}
                </optgroup>
            </select>
        </label>
    );
}

export function MaterialPanel({
    study,
    change,
    all,
    onMaterials,
}: PanelProps & { all: Materials; onMaterials: () => Promise<void> }) {
    const { model, material } = study;
    const [naming, setNaming] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const ref = model.material;
    const set = (next: MaterialRef) => change({ ...model, material: next });
    const act = async (work: () => Promise<string>) => {
        setProblem(null);
        try {
            const from = await work();
            await onMaterials();
            set({ from });
            setNaming(null);
        } catch (error) {
            setProblem(message(error));
        }
    };
    return (
        <>
            <MaterialSelect from={ref?.from ?? ""} all={all} onPick={(from) => set({ from })} />
            {material && ref && (
                <>
                    {material.deleted && (
                        <Notice tone="warning">This card has been deleted: pick another, or keep it.</Notice>
                    )}
                    <PropertyFields
                        properties={material.properties}
                        changed={material.changed}
                        units={model.units}
                        onChange={(key, value) => set({ ...ref, overrides: { ...ref.overrides, [key]: value } })}
                        onReset={(key) => {
                            const { [key]: _, ...overrides } = ref.overrides ?? {};
                            set({ ...ref, overrides });
                        }}
                    />
                    <p className="yy-source">{material.source}</p>
                    {material.changed.length > 0 && (
                        <div className="yy-actions">
                            <p className="yy-under">Changed for this analysis only.</p>
                            {material.card && (
                                <button
                                    type="button"
                                    className="button-small"
                                    onClick={() =>
                                        void act(async () => {
                                            const card = material.card!;
                                            await yansys.changeMaterial(card.id, {
                                                revision: card.revision,
                                                properties: material.properties,
                                                note: "From an analysis",
                                            });
                                            return ref.from;
                                        })
                                    }
                                >
                                    Save to the team&apos;s card
                                </button>
                            )}
                            <button
                                type="button"
                                className="button-small"
                                onClick={() => setNaming(`${material.name} (team)`)}
                            >
                                Save as a new card
                            </button>
                        </div>
                    )}
                    {naming !== null && (
                        <form
                            className="yy-actions"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void act(
                                    async () =>
                                        `card:${
                                            (
                                                await yansys.createMaterial({
                                                    name: naming,
                                                    properties: material.properties,
                                                    source: material.source,
                                                })
                                            ).id
                                        }`,
                                );
                            }}
                        >
                            <input
                                autoFocus
                                aria-label="The new card's name"
                                value={naming}
                                onChange={(event) => setNaming(event.target.value)}
                            />
                            <button type="submit" className="button-small button-primary" disabled={!naming.trim()}>
                                Save card
                            </button>
                        </form>
                    )}
                </>
            )}
            {problem && <Notice tone="error">{problem}</Notice>}
        </>
    );
}

// --- the mesh -----------------------------------------------------------------------------------------------------

export function MeshPanel({
    study,
    shape,
    change,
    mesh,
    quality,
    busy,
    onMesh,
    picking,
    onPicking,
}: PanelProps & {
    mesh: Mesh | null; // of the model as it is
    quality: MeshQuality | null;
    busy: boolean;
    onMesh: () => void;
    picking: number | null; // which of its finer faces are being picked
    onPicking: (which: number | null) => void;
}) {
    const { model } = study;
    const settings = model.mesh;
    const set = (next: Partial<Model["mesh"]>) => change({ ...model, mesh: { ...settings, ...next } });
    return (
        <>
            <Amount
                label="Element size"
                value={settings.size}
                dims={LENGTH}
                study={study}
                optional
                placeholder={
                    shape
                        ? `${said({ value: suggestedSize(shape) / 1e3, dims: LENGTH }, model, 3)}, from the part's size`
                        : undefined
                }
                onCommit={(size) => set({ size })}
            />
            <label className="yy-field">
                <span className="yy-label">Curves</span>
                <select
                    aria-label="Curves"
                    value={settings.curvature}
                    onChange={(event) => set({ curvature: Number(event.target.value) })}
                >
                    <option value={0}>As coarse as the rest</option>
                    <option value={8}>8 elements around</option>
                    <option value={16}>16 elements around</option>
                    <option value={24}>24 elements around</option>
                    <option value={36}>36 elements around</option>
                </select>
            </label>
            {settings.faces.map((one, i) => (
                <fieldset
                    key={i}
                    className="yy-finer"
                    onFocus={() => onPicking(i)}
                    data-picking={picking === i || undefined}
                >
                    <legend>
                        Finer faces {i + 1}{" "}
                        <button
                            type="button"
                            className="yy-reset"
                            onClick={() => set({ faces: settings.faces.filter((_, at) => at !== i) })}
                        >
                            Take out
                        </button>
                    </legend>
                    <Amount
                        label="Element size there"
                        value={one.size}
                        dims={LENGTH}
                        study={study}
                        onCommit={(size) =>
                            set({ faces: settings.faces.map((each, at) => (at === i ? { ...each, size } : each)) })
                        }
                    />
                    <Faces
                        faces={one.faces}
                        shape={shape}
                        onChange={(faces) =>
                            set({
                                faces: settings.faces.map((each, at) =>
                                    at === i ? { ...each, faces: refs(shape, faces) } : each,
                                ),
                            })
                        }
                    />
                </fieldset>
            ))}
            <div className="yy-actions">
                <button
                    type="button"
                    className="button-small"
                    onClick={() => {
                        set({ faces: [...settings.faces, { faces: [], size: "" }] });
                        onPicking(settings.faces.length);
                    }}
                >
                    Finer on some faces
                </button>
                <button
                    type="button"
                    className="button-small button-primary"
                    disabled={busy || !shape}
                    onClick={onMesh}
                >
                    {mesh ? "Show the mesh" : "Mesh it"}
                </button>
            </div>
            {mesh && (
                <dl className="yy-facts">
                    <dt>Nodes</dt>
                    <dd>{nodeCount(mesh).toLocaleString("en-US")}</dd>
                    <dt>Elements</dt>
                    <dd>{elementCount(mesh).toLocaleString("en-US")}</dd>
                    {quality && (
                        <>
                            <dt title="1 is a perfect tetrahedron, and 0 a flat one">Worst element</dt>
                            <dd>{quality.worst.toFixed(2)}</dd>
                        </>
                    )}
                </dl>
            )}
            {mesh?.fallback && (
                <Notice tone="warning">
                    The part&apos;s surface couldn&apos;t be remeshed, so the mesh is of its CAD triangles: its elements
                    are poorer. Another size may do better.
                </Notice>
            )}
        </>
    );
}

export const refs = (shape: Shape | null, faces: number[]) =>
    faces.flatMap((face) => {
        const found = shape?.faces[face];
        return found ? [{ face, area: found.area, at: [...found.at] as [number, number, number] }] : [];
    });

// --- supports and loads -------------------------------------------------------------------------------------------

const WAYS = ["x", "y", "z"] as const;

export function SupportPanel({
    study,
    shape,
    support,
    onChange,
}: Omit<PanelProps, "change"> & { support: Support; onChange: (change: Partial<Support>) => void }) {
    return (
        <>
            <Choice<SupportType>
                label="Type"
                value={support.type}
                of={SUPPORT_TYPES}
                onPick={(type) => onChange({ type })}
            />
            <Faces faces={support.faces} shape={shape} onChange={(faces) => onChange({ faces: refs(shape, faces) })} />
            {support.type === "displacement" &&
                WAYS.map((way) => (
                    <Amount
                        key={way}
                        label={`Moves in ${way}`}
                        value={support[way] ?? ""}
                        dims={LENGTH}
                        study={study}
                        optional
                        placeholder="Free"
                        onCommit={(typed) => onChange({ [way]: typed })}
                    />
                ))}
            {support.type === "cylindrical" && (
                <fieldset className="yy-checks">
                    <legend className="yy-label">Held</legend>
                    {(
                        [
                            ["radial", "In and out (radially)"],
                            ["axial", "Along its axis"],
                            ["tangential", "Around its axis"],
                        ] as const
                    ).map(([key, label]) => (
                        <label key={key}>
                            <input
                                type="checkbox"
                                checked={Boolean(support[key])}
                                onChange={(event) => onChange({ [key]: event.target.checked })}
                            />{" "}
                            {label}
                        </label>
                    ))}
                </fieldset>
            )}
            <TextField
                label="Note"
                multiline
                value={support.note ?? ""}
                placeholder="What it stands for: the bolts, the seat"
                onCommit={(note) => onChange({ note })}
            />
        </>
    );
}

export function LoadPanel({
    study,
    shape,
    load,
    onChange,
}: Omit<PanelProps, "change"> & { load: Load; onChange: (change: Partial<Load>) => void }) {
    const dims = LOAD_DIMS[load.type];
    const whole = load.type === "acceleration" || load.type === "temperature";
    const straight = load.type === "force" && load.direction === "normal";
    const applied = study.model.cases.filter((one) => one.loads.some((each) => each.load === load.id));
    return (
        <>
            <Choice<LoadType> label="Type" value={load.type} of={LOAD_TYPES} onPick={(type) => onChange({ type })} />
            {!whole && (
                <Faces faces={load.faces} shape={shape} onChange={(faces) => onChange({ faces: refs(shape, faces) })} />
            )}
            {load.type === "force" && (
                <Choice
                    label="Direction"
                    value={load.direction ?? "vector"}
                    of={{ vector: { label: "By x, y, and z" }, normal: { label: "Straight into the faces" } }}
                    onPick={(direction) => onChange({ direction })}
                />
            )}
            {load.type === "pressure" || load.type === "temperature" || straight ? (
                <Amount
                    label={
                        load.type === "temperature" ? "Temperature" : load.type === "pressure" ? "Pressure" : "Force"
                    }
                    value={load.magnitude ?? ""}
                    dims={dims}
                    study={study}
                    onCommit={(magnitude) => onChange({ magnitude })}
                />
            ) : (
                WAYS.map((way) => (
                    <Amount
                        key={way}
                        label={load.type === "moment" ? `About ${way}` : `In ${way}`}
                        value={load[way] ?? ""}
                        dims={dims}
                        study={study}
                        optional
                        placeholder="0"
                        onCommit={(typed) => onChange({ [way]: typed })}
                    />
                ))
            )}
            {load.type === "temperature" && (
                <Amount
                    label="Free of stress at"
                    value={load.reference ?? ""}
                    dims={dims}
                    study={study}
                    optional
                    placeholder={ROOM}
                    onCommit={(reference) => onChange({ reference })}
                />
            )}
            <TextField
                label="Note"
                multiline
                value={load.note ?? ""}
                placeholder="Where it's from, and why it's this much"
                onCommit={(note) => onChange({ note })}
            />
            <p className="yy-under">
                {applied.length
                    ? `Applied in ${applied.map((one) => one.name).join(", ")}`
                    : "Not in any load case yet: tick it in one"}
            </p>
        </>
    );
}

// --- load cases ---------------------------------------------------------------------------------------------------

export interface CaseActions {
    solve: () => void;
    converge: () => void;
    busy: boolean; // something's being solved
    problem: string | null; // what went wrong the last time
}

export function CasePanel({
    study,
    one,
    onChange,
    actions,
}: {
    study: Study;
    one: LoadCase;
    onChange: (change: Partial<LoadCase>) => void;
    actions: CaseActions;
}) {
    const { model } = study;
    const { problems } = study.cases.get(one.id)!;
    const result = study.results.get(one.id);
    const stale = study.stale.get(one.id);
    const factorOf = (load: string) => one.loads.find((each) => each.load === load)?.factor;
    const setFactor = (load: string, factor: string | null) =>
        onChange({
            // In the model's own order, whichever was ticked first.
            loads: model.loads.flatMap(({ id }) => {
                const now = id === load ? factor : factorOf(id);
                return now === undefined || now === null ? [] : [{ load: id, factor: now }];
            }),
        });
    return (
        <>
            <Choice<CaseType> label="Type" value={one.type} of={CASE_TYPES} onPick={(type) => onChange({ type })} />
            {one.type !== "static" && (
                <label className="yy-field">
                    <span className="yy-label">Modes to find</span>
                    <input
                        aria-label="Modes to find"
                        type="number"
                        min={1}
                        max={30}
                        value={one.modes ?? (one.type === "modal" ? 6 : 3)}
                        onChange={(event) =>
                            onChange({ modes: Math.min(30, Math.max(1, Number(event.target.value) || 1)) })
                        }
                    />
                </label>
            )}
            {one.type !== "modal" && (
                <fieldset className="yy-checks yy-loads">
                    <legend className="yy-label">Loads, and what each is multiplied by</legend>
                    {model.loads.length === 0 && <p className="muted">There are no loads yet.</p>}
                    {model.loads.map((load) => {
                        const factor = factorOf(load.id);
                        const found = factor === undefined ? null : study.book.field(factor, [0, 0, 0, 0, 0], NO_UNIT);
                        return (
                            <div key={load.id} className="yy-load-row">
                                <label>
                                    <input
                                        type="checkbox"
                                        checked={factor !== undefined}
                                        onChange={(event) => setFactor(load.id, event.target.checked ? "1" : null)}
                                    />{" "}
                                    {load.name}
                                </label>
                                {factor !== undefined && (
                                    <TextField
                                        hidden
                                        label={`${load.name}'s factor`}
                                        list="yy-names"
                                        value={factor}
                                        bad={Boolean(found?.error)}
                                        onCommit={(typed) => setFactor(load.id, typed)}
                                    />
                                )}
                            </div>
                        );
                    })}
                </fieldset>
            )}
            <TextField
                label="Note"
                multiline
                value={one.note ?? ""}
                placeholder="What happens in it, and where its factors are from"
                onCommit={(note) => onChange({ note })}
            />
            {problems.length > 0 && (
                <div className="yy-todo">
                    <p>Before it can be solved:</p>
                    <ul>
                        {problems.map((problem) => (
                            <li key={problem}>{problem}</li>
                        ))}
                    </ul>
                </div>
            )}
            <div className="yy-actions">
                <button
                    type="button"
                    className="button-small button-primary"
                    disabled={problems.length > 0 || actions.busy}
                    onClick={actions.solve}
                >
                    {result ? "Solve again" : "Solve"}
                </button>
                {result && one.type === "static" && (
                    <button
                        type="button"
                        className="button-small"
                        title="Solve it on a finer mesh, to see how much the result still changes"
                        disabled={actions.busy}
                        onClick={actions.converge}
                    >
                        Check the mesh
                    </button>
                )}
            </div>
            {actions.problem && <Notice tone="error">{actions.problem}</Notice>}
            {(result ?? stale) && <ResultTable study={study} one={one} result={(result ?? stale)!} stale={!result} />}
        </>
    );
}

const NO_UNIT: Unit = { symbol: "", scale: 1, dims: [0, 0, 0, 0, 0] };

function ResultTable({
    study,
    one,
    result,
    stale,
}: {
    study: Study;
    one: LoadCase;
    result: CaseResult;
    stale: boolean;
}) {
    const { model } = study;
    const list = (key: string) => (Array.isArray(result.values[key]) ? (result.values[key] as number[]) : null);
    const [stress, moved] = [result.mesh.change_stress, result.mesh.change_displacement];
    return (
        <section className="yy-results" aria-label="Results">
            <h3>Results</h3>
            {stale && (
                <Notice tone="warning">The model has changed since this was solved: these are the old numbers.</Notice>
            )}
            <dl className={`yy-facts ${stale ? "yy-stale" : ""}`}>
                {measuresOf(one).map((key) => {
                    const value = result.values[key];
                    return (
                        typeof value === "number" && (
                            <div key={key}>
                                <dt>{MEASURES[key]!.label}</dt>
                                <dd>{said({ value, dims: MEASURES[key]!.dims }, model)}</dd>
                            </div>
                        )
                    );
                })}
                {list("frequencies")?.map((value, i) => (
                    <div key={i}>
                        <dt>Mode {i + 1}</dt>
                        <dd>{said({ value, dims: MEASURES.first_frequency!.dims }, model)}</dd>
                    </div>
                ))}
                {list("buckling_factors")?.map((value, i) => (
                    <div key={i}>
                        <dt>Buckling mode {i + 1}</dt>
                        <dd>{formatNumber(value)}</dd>
                    </div>
                ))}
            </dl>
            {stress !== undefined && moved !== undefined && (
                <p className={Math.max(Math.abs(stress), Math.abs(moved)) > 0.05 ? "yy-under yy-bad" : "yy-under"}>
                    On a finer mesh, the stress away from supports changed {percent(stress)}, and the displacement{" "}
                    {percent(moved)}.
                    {Math.max(Math.abs(stress), Math.abs(moved)) > 0.05 && " That's over 5%: use a finer mesh."}
                </p>
            )}
            <p className="yy-under">
                {result.mesh.nodes?.toLocaleString("en-US")} nodes, {result.solver}, {formatNumber(result.elapsed, 2)}{" "}
                s. <Time at={result.solved_at} />
                {result.solved_by && ` by ${result.solved_by.name}`}
            </p>
        </section>
    );
}

export const percent = (share: number) => `${(100 * share).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

// --- requirements -------------------------------------------------------------------------------------------------

export function RequirementPanel({
    study,
    requirement,
    onChange,
}: {
    study: Study;
    requirement: Requirement;
    onChange: (change: Partial<Requirement>) => void;
}) {
    const { model } = study;
    const { check: how } = requirement;
    const verdict = check(requirement, study);
    const chosen = how.type === "result" ? model.cases.find((one) => one.id === how.case) : undefined;
    return (
        <>
            <TextField
                label="Requirement"
                multiline
                value={requirement.text}
                placeholder="The bracket shall not yield at proof load"
                onCommit={(text) => onChange({ text })}
            />
            <TextField
                label="Source"
                value={requirement.source ?? ""}
                placeholder="Where it's from: a document, a rule"
                onCommit={(source) => onChange({ source })}
            />
            <Choice
                label="Checked by"
                value={how.type}
                of={{
                    result: { label: "A load case's result" },
                    formula: { label: "A sheet's value, or a formula" },
                    manual: { label: "Someone, by hand" },
                }}
                onPick={(type) =>
                    onChange({
                        check:
                            type === "result"
                                ? { type, case: model.cases[0]?.id ?? "", measure: "" }
                                : type === "formula"
                                  ? { type, text: "" }
                                  : { type, met: null },
                    })
                }
            />
            {how.type === "result" && (
                <>
                    <label className="yy-field">
                        <span className="yy-label">Load case</span>
                        <select
                            aria-label="Load case"
                            value={how.case}
                            onChange={(event) => onChange({ check: { ...how, case: event.target.value, measure: "" } })}
                        >
                            {!chosen && <option value={how.case}>Pick one…</option>}
                            {model.cases.map((one) => (
                                <option key={one.id} value={one.id}>
                                    {one.name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="yy-field">
                        <span className="yy-label">Result</span>
                        <select
                            aria-label="Result"
                            value={how.measure}
                            onChange={(event) => {
                                const measure = event.target.value;
                                // A factor or a frequency has to be enough; a stress or a displacement, not too much.
                                onChange({
                                    check: { ...how, measure },
                                    op: /factor|frequency/.test(measure) ? ">=" : "<=",
                                });
                            }}
                        >
                            <option value="">Pick one…</option>
                            {chosen &&
                                measuresOf(chosen).map((key) => (
                                    <option key={key} value={key}>
                                        {MEASURES[key]!.label}
                                    </option>
                                ))}
                        </select>
                    </label>
                </>
            )}
            {how.type === "formula" && (
                <TextField
                    label="Formula"
                    list="yy-names"
                    value={how.text}
                    placeholder="=MS_bearing"
                    onCommit={(text) => onChange({ check: { type: "formula", text } })}
                />
            )}
            {how.type === "manual" ? (
                <Choice
                    label="Met"
                    value={how.met === null ? "open" : how.met ? "yes" : "no"}
                    of={{ open: { label: "Not checked yet" }, yes: { label: "Yes" }, no: { label: "No" } }}
                    onPick={(met) =>
                        onChange({ check: { type: "manual", met: met === "open" ? null : met === "yes" } })
                    }
                />
            ) : (
                <div className="yy-limit">
                    <Choice
                        label="Has to be"
                        value={requirement.op}
                        of={{ ">=": { label: "At least" }, "<=": { label: "At most" } }}
                        onPick={(op) => onChange({ op })}
                    />
                    <TextField
                        label="Limit"
                        list="yy-names"
                        value={requirement.limit}
                        placeholder="1.5, 200 MPa, or =FOS"
                        onCommit={(limit) => onChange({ limit })}
                    />
                </div>
            )}
            <TextField
                label="Note"
                multiline
                value={requirement.note ?? ""}
                placeholder="How it's met, or what's being done about it"
                onCommit={(note) => onChange({ note })}
            />
            <VerdictLine study={study} verdict={verdict} requirement={requirement} />
        </>
    );
}

export function VerdictLine({
    study,
    verdict,
    requirement,
}: {
    study: Study;
    verdict: ReturnType<typeof check>;
    requirement: Requirement;
}) {
    const { met, value, limit, margin, why } = verdict;
    const parts: ReactNode[] = [];
    if (value) parts.push(said(value, study.model));
    if (limit) parts.push(`${requirement.op === ">=" ? "at least" : "at most"} ${said(limit, study.model)}`);
    if (margin !== null)
        parts.push(
            `${percent(Math.abs(margin))} ${margin >= 0 ? "to spare" : requirement.op === ">=" ? "short" : "over"}`,
        );
    return (
        <p className="yy-verdict">
            <Met met={met} /> <span>{why ?? parts.join(", ")}</span>
        </p>
    );
}

export const Met = ({ met }: { met: boolean | null }) => (
    <span className={`yy-met ${met === null ? "" : met ? "yy-met-yes" : "yy-met-no"}`}>
        {met === null ? "Open" : met ? "Met" : "Not met"}
    </span>
);
