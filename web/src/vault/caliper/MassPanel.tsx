import { useState } from "react";
import { formatDate } from "../../format";
import type { CaliperMaterial, CaliperModel } from "../api";
import { AXES, massReadings, type MassUnits } from "./mass";
import { MATERIALS } from "./materials";
import type { Reading } from "./measure";
import type { Units } from "./model";
import type { Weighing } from "./weigh";

// A model's mass properties, over the view's corner, as SolidWorks' Mass Properties lists them: its material and
// density, mass, volume, and surface area; its center of mass; its principal moments of inertia and their axes; and its
// moments of inertia about its center of mass and about its origin. SolidWorks' own where Vault for SolidWorks gave
// them; else estimated, and where a part's or a STEP file's material isn't known, a material to pick.

export function MassPanel({
    model,
    weighing,
    units,
    massUnits,
    close,
    pick,
}: {
    model: CaliperModel | null; // null: a STEP, IGES, or STL file
    weighing: Weighing;
    units: Units;
    massUnits: MassUnits;
    close(): void;
    pick(material: { name: string; density: number } | null): Promise<void>;
}) {
    const { mass, estimated, left, material } = weighing;
    const assembly = model?.kind === "assembly";
    const inertiaUnits = `${massUnits}·${units}²`;
    const readings = mass ? massReadings(mass, units, massUnits) : null;
    return (
        <aside className="caliper-measure caliper-mass" aria-label="Mass properties">
            <div className="caliper-measure-head">
                <strong>Mass properties{estimated && mass ? ", estimated" : ""}</strong>
                <button type="button" className="button-small" onClick={close}>
                    Close
                </button>
            </div>
            <p className="muted">
                <WhereFrom model={model} weighing={weighing} />
            </p>
            {material && <Picker material={material} weighed={mass !== null} file={model === null} pick={pick} />}
            {mass && readings && (
                <>
                    {!assembly && (
                        <p>
                            {mass.materials.length === 0 ? (
                                <>No material set: SolidWorks takes the density of water.</>
                            ) : (
                                <>
                                    {mass.materials.length === 1 ? "Material" : "Materials"}:{" "}
                                    <strong>{mass.materials.join(", ")}</strong>
                                </>
                            )}
                        </p>
                    )}
                    {assembly && estimated && left > 0 && (
                        <p>
                            {left === 1 ? "1 part isn't" : `${left} parts aren't`} counted:{" "}
                            {left === 1 ? "its" : "their"} material isn't known. Open {left === 1 ? "it" : "each"} in
                            Caliper to pick one.
                        </p>
                    )}
                    <List readings={readings.summary} />
                    <h3>Center of mass</h3>
                    <List readings={readings.center} />
                    <h3>Principal moments of inertia</h3>
                    <p className="muted">
                        About the center of mass, along each principal axis (its direction in brackets).
                    </p>
                    <List readings={readings.principal} />
                    <h3>Moments of inertia ({inertiaUnits})</h3>
                    <p className="muted">About the center of mass, along the model's axes.</p>
                    <Matrix name="L" rows={readings.inertia} />
                    <p className="muted">About the origin.</p>
                    <Matrix name="I" rows={readings.atOrigin} />
                </>
            )}
        </aside>
    );
}

/** Where the numbers are from, and how far to trust them. */
function WhereFrom({ model, weighing }: { model: CaliperModel | null; weighing: Weighing }) {
    const { mass, estimated, material } = weighing;
    if (model && !estimated) {
        const assembly = model.kind === "assembly";
        return (
            <>
                From SolidWorks, when {model.created_by.name} made this view there on {formatDate(model.created_at)}: of
                the {assembly ? "assembly, with each part as it was then" : "part"}, in its {model.configuration}{" "}
                configuration, all of it, whatever's hidden here.
            </>
        );
    }
    const exact = model ? " Checking it in from SolidWorks gives its exact mass properties." : "";
    if (model?.kind === "assembly") {
        return (
            <>
                Estimated from its parts' 3D views and their files' materials, each part as it's shown here, hidden ones
                too: SolidWorks gave none for this version. Mass overrides aren't seen.{exact}
            </>
        );
    }
    if (!mass) {
        const why = model
            ? "it has several, and which body is which isn't in its 3D view"
            : "a STEP, IGES, or STL file names none";
        return (
            <>
                Its material isn't known ({why}), so its mass properties can't be estimated. Pick its material to
                estimate them.
            </>
        );
    }
    const from =
        material?.source === "picked" && material.picked
            ? `${material.picked.material}, which ${material.picked.created_by.name} picked`
            : material?.source === "none"
              ? "no material set, so the density of water, as SolidWorks takes"
              : Object.keys(material?.bodies ?? {}).length > 0
                ? "each body's material in the file"
                : "the material in the file";
    return (
        <>
            Estimated from the {model ? "3D view" : "file's shape"}, with {from}
            {model ? ": SolidWorks gave none for this version" : ""}. Mass overrides aren't seen, and curved faces'
            facets make it a little low.{exact}
        </>
    );
}

/** The material to estimate with, for everyone: where the file names none, and you may pick one. */
function Picker({
    material,
    weighed,
    file,
    pick,
}: {
    material: CaliperMaterial;
    weighed: boolean; // every body's material is known: the file's own (or what was picked)
    file: boolean; // a STEP, IGES, or STL file
    pick(material: { name: string; density: number } | null): Promise<void>;
}) {
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState<string | null>(null);
    const open = file || !weighed || material.source === "picked";
    if (!open || !material.can_pick) {
        return null;
    }
    const choose = (chosen: { name: string; density: number } | null) => {
        setSaving(true);
        setFailed(null);
        pick(chosen).then(
            () => setSaving(false),
            (error: Error) => {
                setSaving(false);
                setFailed(error.message);
            },
        );
    };
    const picked = material.source === "picked" ? (material.picked?.material ?? "") : "";
    return (
        <div className="caliper-mass-pick">
            <label>
                Material, for everyone{" "}
                <select
                    value={picked}
                    disabled={saving}
                    onChange={(event) => {
                        const name = event.target.value;
                        const density = MATERIALS.flatMap(([, items]) => items).find(([n]) => n === name)?.[1];
                        if (density !== undefined) {
                            choose({ name, density });
                        }
                    }}
                >
                    <option value="">Pick one…</option>
                    {MATERIALS.map(([classification, items]) => (
                        <optgroup key={classification} label={classification}>
                            {items.map(([name]) => (
                                <option key={name}>{name}</option>
                            ))}
                        </optgroup>
                    ))}
                </select>
            </label>{" "}
            {picked && (
                <button type="button" className="button-small" disabled={saving} onClick={() => choose(null)}>
                    Clear
                </button>
            )}
            {failed && <p className="error">{failed}</p>}
        </div>
    );
}

function List({ readings }: { readings: Reading[] }) {
    return (
        <dl>
            {readings.map((reading) => (
                <div key={reading.label}>
                    <dt>{reading.label}</dt>
                    <dd>{reading.value}</dd>
                </div>
            ))}
        </dl>
    );
}

/** A matrix of moments of inertia, each labeled as SolidWorks labels it: Lxx, Lxy, ... */
function Matrix({ name, rows }: { name: string; rows: string[][] }) {
    const axis = AXES.map((a) => a.toLowerCase());
    return (
        <table className="caliper-mass-matrix">
            <tbody>
                {rows.map((row, i) => (
                    <tr key={i}>
                        {row.map((value, j) => (
                            <td key={j}>
                                <span className="muted">
                                    {name}
                                    <sub>
                                        {axis[i]}
                                        {axis[j]}
                                    </sub>
                                </span>{" "}
                                {value}
                            </td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
