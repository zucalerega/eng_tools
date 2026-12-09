import { formatDate } from "../../format";
import type { CaliperMass, CaliperModel } from "../api";
import { AXES, massReadings, type MassUnits } from "./mass";
import type { Reading } from "./measure";
import type { Units } from "./model";

// A model's mass properties, over the view's corner, as SolidWorks' Mass Properties lists them: its material and
// density, mass, volume, and surface area; its center of mass; its principal moments of inertia and their axes; and its
// moments of inertia about its center of mass and about its origin.

export function MassPanel({
    model,
    mass,
    units,
    massUnits,
    close,
}: {
    model: CaliperModel;
    mass: CaliperMass;
    units: Units;
    massUnits: MassUnits;
    close(): void;
}) {
    const readings = massReadings(mass, units, massUnits);
    const assembly = model.kind === "assembly";
    const inertiaUnits = `${massUnits}·${units}²`;
    return (
        <aside className="caliper-measure caliper-mass" aria-label="Mass properties">
            <div className="caliper-measure-head">
                <strong>Mass properties</strong>
                <button type="button" className="button-small" onClick={close}>
                    Close
                </button>
            </div>
            <p className="muted">
                From SolidWorks, when {model.created_by.name} made this view there on {formatDate(model.created_at)}: of
                the {assembly ? "assembly, with each part as it was then" : "part"}, in its {model.configuration}{" "}
                configuration, all of it, whatever's hidden here.
            </p>
            {!assembly && (
                <p>
                    {mass.materials.length === 0 ? (
                        <>No material set: SolidWorks took the density of water.</>
                    ) : (
                        <>
                            {mass.materials.length === 1 ? "Material" : "Materials"}:{" "}
                            <strong>{mass.materials.join(", ")}</strong>
                        </>
                    )}
                </p>
            )}
            <List readings={readings.summary} />
            <h3>Center of mass</h3>
            <List readings={readings.center} />
            <h3>Principal moments of inertia</h3>
            <p className="muted">About the center of mass, along each principal axis (its direction in brackets).</p>
            <List readings={readings.principal} />
            <h3>Moments of inertia ({inertiaUnits})</h3>
            <p className="muted">About the center of mass, along the model's axes.</p>
            <Matrix name="L" rows={readings.inertia} />
            <p className="muted">About the origin.</p>
            <Matrix name="I" rows={readings.atOrigin} />
        </aside>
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
