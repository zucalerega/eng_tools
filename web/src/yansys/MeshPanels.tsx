import type { ReactNode } from "react";
import { Notice } from "../components";
import { formatNumber } from "./calc/units";
import { QualityChart } from "./Charts";
import { elementCount, kindsOf, METRICS, nodeCount, type Mesh, type Metric, type Quality } from "./fea/mesh";
import { suggestedSize, type Shape } from "./fea/shape";
import { Amount, Choice, Editing, faceName, Faces, NumberField, Point, refs, Section, TextField } from "./fields";
import {
    CONTROL_TYPES,
    FANS,
    GROWTH,
    METHODS,
    type ControlType,
    type MeshControl,
    type MeshSettings,
    type Model,
} from "./model";
import { LENGTH, said, type Study } from "./resolve";

// The mesh's panel, and its controls' (sizes on faces and edges, spheres of influence, refinements, faces left out),
// called what Ansys Meshing calls them.

const FIRST = { angle: 22.5, gap: 3 }; // when it's switched on
export const METRIC_KEYS = Object.keys(METRICS) as Metric[];

export function MeshPanel({
    study,
    shape,
    change,
    mesh,
    metric,
    quality,
    picked,
    busy,
    shown,
    onMesh,
    onMetric,
    onPick,
}: {
    study: Study;
    shape: Shape | null;
    change: (model: Model) => void;
    mesh: Mesh | null; // of the model as it is
    metric: Metric;
    quality: Quality | null;
    picked: ReadonlySet<number>; // elements
    busy: boolean;
    shown: boolean; // it's in the view, in place of the part
    onMesh: (show: boolean) => void;
    onMetric: (metric: Metric) => void;
    onPick: (elements: number[]) => void;
}) {
    const { model } = study;
    const settings = model.mesh;
    const set = (next: Partial<MeshSettings>) => change({ ...model, mesh: { ...settings, ...next } });
    const length = (mm: number) => said({ value: mm / 1e3, dims: LENGTH }, model, 3);
    const method = settings.method ?? "automatic";
    const size = shape ? suggestedSize(shape) : null;
    const tick = (label: string, on: boolean, change: (on: boolean) => void) => (
        <label className="yy-tick">
            <input type="checkbox" checked={on} onChange={(event) => change(event.target.checked)} /> {label}
        </label>
    );
    const faults: ReactNode[] = [];
    if (mesh?.fallback)
        faults.push("The surface couldn't be remeshed, so the mesh is of its CAD triangles. Try another element size.");
    if (settings.order === "linear" && method !== "sweep" && !mesh?.swept)
        faults.push(
            "Linear tetrahedrons are too stiff: they understate stress and deformation. Use quadratic to solve.",
        );
    return (
        <>
            <div className="yy-actions">
                <button
                    type="button"
                    className="button-small button-primary"
                    disabled={busy || !shape}
                    onClick={() => onMesh(!(mesh && shown))}
                >
                    {!mesh ? "Generate mesh" : shown ? "Show geometry" : "Show mesh"}
                </button>
            </div>
            {faults.map((fault, i) => (
                <Notice key={i} tone="warning">
                    {fault}
                </Notice>
            ))}
            <Editing>
                <Section title="Defaults">
                    <Amount
                        label="Element size"
                        value={settings.size}
                        dims={LENGTH}
                        study={study}
                        optional
                        placeholder={size ? `Default (${length(size)})` : "Default"}
                        onCommit={(typed) => set({ size: typed })}
                    />
                    <Choice
                        label="Element order"
                        value={settings.order ?? "quadratic"}
                        of={{ quadratic: { label: "Quadratic" }, linear: { label: "Linear" } }}
                        onPick={(order) => set({ order })}
                    />
                    <Choice label="Method" value={method} of={METHODS} onPick={(next) => set({ method: next })} />
                    {method !== "tetrahedra" && (
                        <>
                            <Choice
                                label="Free face mesh type"
                                value={settings.fan ?? "quad_tri"}
                                of={FANS}
                                onPick={(fan) => set({ fan })}
                            />
                            <NumberField
                                label="Sweep num divs"
                                value={settings.divisions || null}
                                placeholder="Default"
                                range={[1, 500]}
                                whole
                                onCommit={(divisions) => set({ divisions: divisions ?? 0 })}
                            />
                            <label className="yy-field">
                                <span className="yy-label">Source</span>
                                <select
                                    aria-label="Source"
                                    value={settings.source?.face ?? ""}
                                    onChange={(event) =>
                                        set({
                                            source:
                                                event.target.value === ""
                                                    ? null
                                                    : (refs(shape, [Number(event.target.value)])[0] ?? null),
                                        })
                                    }
                                >
                                    <option value="">Automatic</option>
                                    {shape?.faces.map(
                                        (face, i) =>
                                            face.kind === "flat" && (
                                                <option key={i} value={i}>
                                                    {faceName(shape, i)}
                                                </option>
                                            ),
                                    )}
                                </select>
                            </label>
                        </>
                    )}
                </Section>
                <Section title="Sizing">
                    <NumberField
                        label="Growth rate"
                        value={settings.growth ?? null}
                        placeholder={`Default (${GROWTH})`}
                        range={[1.05, 5]}
                        onCommit={(growth) => set({ growth: growth ?? undefined })}
                    />
                    {tick("Capture curvature", settings.curvature > 0, (on) =>
                        set({ curvature: on ? 360 / FIRST.angle : 0 }),
                    )}
                    {settings.curvature > 0 && (
                        <>
                            <NumberField
                                label="Curvature normal angle"
                                unit="°"
                                value={Number((360 / settings.curvature).toPrecision(4))}
                                range={[2, 90]}
                                onCommit={(angle) => set({ curvature: 360 / (angle ?? FIRST.angle) })}
                            />
                            <Amount
                                label="Curvature min size"
                                value={settings.smallest ?? ""}
                                dims={LENGTH}
                                study={study}
                                optional
                                placeholder="Default"
                                onCommit={(smallest) => set({ smallest })}
                            />
                        </>
                    )}
                    {tick("Capture proximity", Boolean(settings.gap), (on) => set({ gap: on ? FIRST.gap : 0 }))}
                    {Boolean(settings.gap) && (
                        <NumberField
                            label="Num cells across gap"
                            value={settings.gap!}
                            range={[1, 10]}
                            whole
                            onCommit={(gap) => set({ gap: gap ?? FIRST.gap })}
                        />
                    )}
                </Section>
                <Section title="Defeaturing">
                    {tick("Mesh defeaturing", Boolean(settings.defeature?.trim()), (on) =>
                        set({
                            defeature: on ? `${Number(((size ?? 2) / 2).toPrecision(2))} mm` : "",
                        }),
                    )}
                    {Boolean(settings.defeature?.trim()) && (
                        <Amount
                            label="Defeature size"
                            value={settings.defeature!}
                            dims={LENGTH}
                            study={study}
                            onCommit={(defeature) => set({ defeature })}
                        />
                    )}
                </Section>
            </Editing>
            {mesh && quality && (
                <>
                    <Section title="Quality">
                        <Choice label="Mesh metric" value={metric} of={METRICS} onPick={onMetric} />
                        <QualityChart quality={quality} picked={picked} onPick={onPick} />
                        <dl className="yy-facts">
                            {(
                                [
                                    ["Min", quality.min],
                                    ["Max", quality.max],
                                    ["Average", quality.average],
                                    ["Standard deviation", quality.deviation],
                                ] as const
                            ).map(([label, value]) => (
                                <div key={label}>
                                    <dt>{label}</dt>
                                    <dd>{formatNumber(value, 3)}</dd>
                                </div>
                            ))}
                        </dl>
                    </Section>
                    <Section title="Statistics">
                        <dl className="yy-facts">
                            <dt>Nodes</dt>
                            <dd>{nodeCount(mesh).toLocaleString("en-US")}</dd>
                            <dt>Elements</dt>
                            <dd>{elementCount(mesh).toLocaleString("en-US")}</dd>
                            {kindsOf(mesh).map(([kind, count]) => (
                                <div key={kind}>
                                    <dt>{kind}</dt>
                                    <dd>{count.toLocaleString("en-US")}</dd>
                                </div>
                            ))}
                            <dt>Defeatured faces</dt>
                            <dd>{mesh.became.filter(Boolean).length}</dd>
                        </dl>
                    </Section>
                </>
            )}
        </>
    );
}

export function ControlPanel({
    study,
    shape,
    control,
    onChange,
    onType,
}: {
    study: Study;
    shape: Shape | null;
    control: MeshControl;
    onChange: (change: Partial<MeshControl>) => void;
    onType: (type: ControlType) => void;
}) {
    const { type } = control;
    const size = (
        <Amount
            label="Element size"
            value={control.size ?? ""}
            dims={LENGTH}
            study={study}
            onCommit={(typed) => onChange({ size: typed })}
        />
    );
    return (
        <>
            <Choice<ControlType> label="Type" value={type} of={CONTROL_TYPES} onPick={onType} />
            {type === "body" ? (
                <>
                    <Point
                        title="Sphere center"
                        at={control}
                        study={study}
                        shape={shape}
                        blank="0"
                        onChange={onChange}
                    />
                    <Amount
                        label="Sphere radius"
                        value={control.radius ?? ""}
                        dims={LENGTH}
                        study={study}
                        onCommit={(radius) => onChange({ radius })}
                    />
                </>
            ) : (
                <Faces
                    faces={control.faces}
                    shape={shape}
                    onChange={(faces) => onChange({ faces: refs(shape, faces) })}
                />
            )}
            {type === "edge" && (
                <Choice
                    label="Define by"
                    value={control.divisions ? "divisions" : "size"}
                    of={{ size: { label: "Element size" }, divisions: { label: "Number of divisions" } }}
                    onPick={(by) => onChange({ divisions: by === "divisions" ? 10 : 0 })}
                />
            )}
            {type === "edge" && Boolean(control.divisions) ? (
                <NumberField
                    label="Number of divisions"
                    value={control.divisions!}
                    range={[1, 1000]}
                    whole
                    onCommit={(divisions) => onChange({ divisions: divisions ?? 10 })}
                />
            ) : (
                (type === "face" || type === "edge" || type === "body") && size
            )}
            {type === "refinement" && (
                <Choice
                    label="Refinement"
                    value={String(control.level ?? 1) as "1" | "2" | "3"}
                    of={{ 1: { label: "1" }, 2: { label: "2" }, 3: { label: "3" } }}
                    onPick={(level) => onChange({ level: Number(level) })}
                />
            )}
            <TextField label="Comment" multiline value={control.note ?? ""} onCommit={(note) => onChange({ note })} />
        </>
    );
}
