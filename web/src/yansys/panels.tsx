import { useState, type ReactNode } from "react";
import { Notice, Time } from "../components";
import { onSite } from "../root";
import { yansys, type CaseResult, type Materials } from "./api";
import { formatNumber, sameDims, toUnit, type Dims, type Unit } from "./calc/units";
import { typedQuantity } from "./calc/book";
import { MEASURES } from "./fea/results";
import { sub, type Shape } from "./fea/shape";
import { Amount, Choice, Faces, Point, refs, TextField } from "./fields";
import { PROPERTIES, PROPERTY_KEYS, propertyUnit, type PropertyKey } from "./cards";
import { StressStrain } from "./Charts";
import {
    acts,
    AXES,
    CASE_TYPES,
    LOAD_TYPES,
    SUPPORT_TYPES,
    WHOLE,
    type Axis,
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
import {
    ANGLE,
    axisSaid,
    check,
    DENSITY,
    fieldUnit,
    gravityOf,
    LENGTH,
    LOAD_DIMS,
    measuresOf,
    ROOM,
    said,
    STIFFNESS,
    type Study,
} from "./resolve";

// The panels beside the part, one for whatever's selected in the outline: each shows its fields, and says each change as
// a new model.

interface PanelProps {
    study: Study;
    shape: Shape | null;
    change: (model: Model) => void;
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
                </label>
            )}
            {shape && sides && (
                <dl className="yy-facts">
                    <dt>Bounding box</dt>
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
                Replace geometry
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
        const value = properties[key] ?? null;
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
                        placeholder="Undefined"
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
                {!from && <option value="">Select…</option>}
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
                    <StressStrain materials={[material]} units={model.units} />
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
                    <p className="yy-source">
                        <strong>Source</strong> {material.source}
                    </p>
                    {material.changed.length > 0 && (
                        <div className="yy-actions">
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

// --- supports and loads -------------------------------------------------------------------------------------------

const WAYS = ["x", "y", "z"] as const;
const comment = (one: { note?: string }, onChange: (change: { note: string }) => void) => (
    <TextField label="Comment" multiline value={one.note ?? ""} onCommit={(note) => onChange({ note })} />
);

export function SupportPanel({
    study,
    shape,
    support,
    onChange,
    onType,
}: Omit<PanelProps, "change"> & {
    support: Support;
    onChange: (change: Partial<Support>) => void;
    onType: (type: SupportType) => void;
}) {
    const { type } = support;
    const free = (label: string, key: "x" | "y" | "z" | "rx" | "ry" | "rz", dims: Dims) => (
        <Amount
            key={key}
            label={label}
            value={support[key] ?? ""}
            dims={dims}
            study={study}
            optional
            placeholder="Free"
            onCommit={(typed) => onChange({ [key]: typed })}
        />
    );
    return (
        <>
            <Choice<SupportType> label="Type" value={type} of={SUPPORT_TYPES} onPick={onType} />
            <Faces faces={support.faces} shape={shape} onChange={(faces) => onChange({ faces: refs(shape, faces) })} />
            {(type === "displacement" || type === "remote") &&
                WAYS.map((way) => free(`${way.toUpperCase()} component`, way, LENGTH))}
            {type === "remote" && (
                <>
                    {WAYS.map((way) => free(`Rotation ${way.toUpperCase()}`, `r${way}`, ANGLE))}
                    <Point title="Location" at={support} {...{ study, shape, onChange }} blank="Centroid" />
                </>
            )}
            {type === "elastic" && (
                <Amount
                    label="Foundation stiffness"
                    value={support.stiffness ?? ""}
                    dims={STIFFNESS}
                    study={study}
                    onCommit={(stiffness) => onChange({ stiffness })}
                />
            )}
            {type === "cylindrical" &&
                (["radial", "axial", "tangential"] as const).map((way) => (
                    <Choice
                        key={way}
                        label={`${way[0]!.toUpperCase()}${way.slice(1)}`}
                        value={support[way] ? "fixed" : "free"}
                        of={{ fixed: { label: "Fixed" }, free: { label: "Free" } }}
                        onPick={(picked) => onChange({ [way]: picked === "fixed" })}
                    />
                ))}
            {comment(support, onChange)}
        </>
    );
}

/** What a load's one number is called, where it has one. */
const MAGNITUDES: Partial<Record<LoadType, string>> = {
    force: "Magnitude",
    pressure: "Magnitude",
    mass: "Total mass",
    temperature: "Temperature",
};

export function LoadPanel({
    study,
    shape,
    load,
    onChange,
    onType,
}: Omit<PanelProps, "change"> & {
    load: Load;
    onChange: (change: Partial<Load>) => void;
    onType: (type: LoadType) => void;
}) {
    const { type } = load;
    const dims = LOAD_DIMS[type];
    const pulled = type === "gravity" || type === "hydrostatic";
    const byParts = !pulled && (type === "force" ? load.direction !== "normal" : !MAGNITUDES[type]);
    const applied = study.model.cases.filter(
        (one) => acts(load, one.type) && one.loads.some((each) => each.load === load.id),
    );
    const amount = (
        label: string,
        key: "x" | "y" | "z" | "magnitude" | "density" | "level" | "reference",
        its: Dims,
        placeholder?: string,
    ) => (
        <Amount
            key={key}
            label={label}
            value={load[key] ?? ""}
            dims={its}
            study={study}
            optional={placeholder !== undefined}
            placeholder={placeholder}
            onCommit={(typed) => onChange({ [key]: typed })}
        />
    );
    return (
        <>
            <Choice<LoadType> label="Type" value={type} of={LOAD_TYPES} onPick={onType} />
            {!WHOLE.includes(type) && (
                <Faces faces={load.faces} shape={shape} onChange={(faces) => onChange({ faces: refs(shape, faces) })} />
            )}
            {type === "force" && (
                <Choice
                    label="Define by"
                    value={load.direction ?? "vector"}
                    of={{ vector: { label: "Components" }, normal: { label: "Normal to faces" } }}
                    onPick={(direction) => onChange({ direction })}
                />
            )}
            {byParts && WAYS.map((way) => amount(`${way.toUpperCase()} component`, way, dims, "0"))}
            {!pulled && !byParts && amount(MAGNITUDES[type]!, "magnitude", dims)}
            {type === "hydrostatic" && (
                <>
                    {amount("Fluid density", "density", DENSITY)}
                    {amount(`Free surface (${gravityOf(load)[1]!.toUpperCase()} coordinate)`, "level", LENGTH)}
                </>
            )}
            {pulled && (
                <>
                    <Choice
                        label={type === "gravity" ? "Direction" : "Gravity direction"}
                        value={gravityOf(load)}
                        of={DIRECTIONS}
                        onPick={(axis) => onChange({ axis })}
                    />
                    {amount("Acceleration", "magnitude", dims, "Standard (1 g)")}
                </>
            )}
            {type === "temperature" && amount("Reference temperature", "reference", dims, ROOM)}
            {(type === "remote_force" || type === "rotation" || type === "spin") && (
                <Point
                    title={type === "remote_force" ? "Location" : "Axis location"}
                    at={load}
                    {...{ study, shape, onChange }}
                    blank={type === "remote_force" ? "Centroid" : "0"}
                />
            )}
            {comment(load, onChange)}
            <dl className="yy-facts">
                <dt>Load cases</dt>
                <dd>{applied.map((one) => one.name).join(", ") || "None"}</dd>
            </dl>
        </>
    );
}
const DIRECTIONS = Object.fromEntries(AXES.map((axis) => [axis, { label: axisSaid(axis) }])) as Record<
    Axis,
    { label: string }
>;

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
    const loads = model.loads.filter((load) => acts(load, one.type));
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
                    <span className="yy-label">Max modes to find</span>
                    <input
                        aria-label="Max modes to find"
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
            {(one.type !== "modal" || loads.length > 0) && (
                <fieldset className="yy-checks yy-loads">
                    <legend className="yy-load-row yy-label">
                        <span>Loads</span> <span>Scale factor</span>
                    </legend>
                    {loads.length === 0 && <p className="muted">None</p>}
                    {loads.map((load) => {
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
                                        label={`${load.name} scale factor`}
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
            {comment(one, onChange)}
            {problems.length > 0 && (
                <div className="yy-todo">
                    <p>Missing inputs</p>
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
                    <button type="button" className="button-small" disabled={actions.busy} onClick={actions.converge}>
                        Check mesh convergence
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
                        <dt>Mode {i + 1} frequency</dt>
                        <dd>{said({ value, dims: MEASURES.first_frequency!.dims }, model)}</dd>
                    </div>
                ))}
                {list("buckling_factors")?.map((value, i) => (
                    <div key={i}>
                        <dt>Mode {i + 1} load multiplier</dt>
                        <dd>{formatNumber(value)}</dd>
                    </div>
                ))}
            </dl>
            {stress !== undefined && moved !== undefined && (
                <>
                    <h3>Mesh convergence</h3>
                    <dl className="yy-facts">
                        <dt>Equivalent stress change, away from supports</dt>
                        <dd>{percent(stress)}</dd>
                        <dt>Total deformation change</dt>
                        <dd>{percent(moved)}</dd>
                    </dl>
                    {Math.max(Math.abs(stress), Math.abs(moved)) > 0.05 && (
                        <Notice tone="warning">Over 5%: use a smaller element size.</Notice>
                    )}
                </>
            )}
            <h3>Solution</h3>
            <dl className="yy-facts">
                <dt>Nodes</dt>
                <dd>{result.mesh.nodes?.toLocaleString("en-US")}</dd>
                <dt>Elements</dt>
                <dd>{result.mesh.elements?.toLocaleString("en-US")}</dd>
                <dt>Solver</dt>
                <dd>{result.solver}</dd>
                <dt>Solve time</dt>
                <dd>{formatNumber(result.elapsed, 2)} s</dd>
                <dt>Solved</dt>
                <dd>
                    <Time at={result.solved_at} />
                    {result.solved_by && ` by ${result.solved_by.name}`}
                </dd>
            </dl>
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
            <TextField label="Requirement" multiline value={requirement.text} onCommit={(text) => onChange({ text })} />
            <TextField label="Source" value={requirement.source ?? ""} onCommit={(source) => onChange({ source })} />
            <Choice
                label="Verification"
                value={how.type}
                of={{
                    result: { label: "Load case result" },
                    formula: { label: "Formula" },
                    manual: { label: "Manual" },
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
                            {!chosen && <option value={how.case}>Select…</option>}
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
                            <option value="">Select…</option>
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
                    label="Status"
                    value={how.met === null ? "open" : how.met ? "yes" : "no"}
                    of={{ open: { label: "Open" }, yes: { label: "Met" }, no: { label: "Not met" } }}
                    onPick={(met) =>
                        onChange({ check: { type: "manual", met: met === "open" ? null : met === "yes" } })
                    }
                />
            ) : (
                <div className="yy-limit">
                    <Choice
                        label="Criterion"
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
            {comment(requirement, onChange)}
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
