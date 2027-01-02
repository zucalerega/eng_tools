import { useEffect, useState } from "react";
import { Notice } from "../components";
import { formatTime } from "../format";
import { formatNumber } from "./calc/units";
import { FIELDS, MEASURES } from "./fea/results";
import type { Shape } from "./fea/shape";
import { faceName } from "./fields";
import { PROPERTIES, PROPERTY_KEYS, propertyUnit } from "./cards";
import { acts, CASE_TYPES, CONTROL_TYPES, LOAD_TYPES, SUPPORT_TYPES, type Load, type Support } from "./model";
import { StressStrain } from "./Charts";
import { Met, percent } from "./panels";
import { UNPROVEN } from "./People";
import { RequirementsTable } from "./Requirements";
import {
    check,
    loadSaid,
    materialSaid,
    measuresOf,
    meshSaid,
    said,
    supportSaid,
    symmetrySaid,
    assumedOf,
    type Study,
} from "./resolve";
import { HandCalc } from "./Sheet";
import { pictures, strengthOf } from "./pictures";
import { fieldSaid, FIRST_SHOWING, Legend, shownOf, type Solved } from "./ViewPane";

// The analysis written up, to read or print: the part, its material, supports, loads, and load cases, what each came to
// (with a picture, where it's been solved since the page opened), the requirements, and the hand calculations.

export function Report({
    study,
    name,
    shape,
    piece,
    solved,
    onUnsolved,
    onSlides,
}: {
    study: Study;
    name: string;
    shape: Shape | null;
    piece: Shape | null; // what's solved of it
    solved: ReadonlyMap<string, Solved>;
    onUnsolved: (() => void) | null; // solve what isn't, or hasn't a picture; null: there's nothing to
    onSlides: () => void;
}) {
    const { model, material } = study;
    const [drawn, setDrawn] = useState<ReturnType<typeof pictures>>(null);
    useEffect(() => setDrawn(piece ? pictures(study, piece, solved) : null), [study, piece, solved]);
    const verdicts = model.requirements.map((one) => check(one, study));
    const failed = verdicts.filter((one) => one.met === false).length;
    const open = verdicts.filter((one) => one.met === null).length;
    const calcs = model.sheets.filter((sheet) => Object.values(sheet.cells).some((cell) => cell.name));
    const suppressed = [
        ...model.controls
            .filter((one) => one.suppressed)
            .map((one) => ({ id: one.id, name: one.name, type: CONTROL_TYPES[one.type].label })),
        ...model.supports
            .filter((one) => one.suppressed)
            .map((one) => ({ id: one.id, name: one.name, type: SUPPORT_TYPES[one.type].label })),
        ...model.loads
            .filter((one) => one.suppressed)
            .map((one) => ({ id: one.id, name: one.name, type: LOAD_TYPES[one.type].label })),
    ];
    return (
        <article className="yy-report">
            <div className="yy-report-bar">
                <button type="button" className="button-small" onClick={() => window.print()}>
                    Print, or save as a PDF
                </button>
                <button type="button" className="button-small button-primary" onClick={onSlides}>
                    Make slides
                </button>
                {onUnsolved && (
                    <button type="button" className="button-small" onClick={onUnsolved}>
                        Solve what isn&apos;t shown
                    </button>
                )}
            </div>
            <header>
                <h1>{name}</h1>
                <p className="muted">
                    {model.part ? `${model.part.path}, v${model.part.version}` : "No part yet"}
                    {model.part?.configuration && `, ${model.part.configuration}`}. Written{" "}
                    {formatTime(new Date().toISOString())}.
                </p>
                <p className="muted">Experimental. {UNPROVEN}</p>
                {verdicts.length > 0 && (
                    <p className="yy-verdict">
                        <Met met={failed ? false : open ? null : true} />{" "}
                        <span>
                            {verdicts.length - failed - open} of {verdicts.length} requirements met
                            {failed > 0 && `, ${failed} not met`}
                            {open > 0 && `, ${open} open`}
                        </span>
                    </p>
                )}
            </header>
            {model.note && <p className="yy-report-note">{model.note}</p>}

            {model.requirements.length > 0 && (
                <section>
                    <h2>Requirements</h2>
                    <RequirementsTable study={study} />
                </section>
            )}

            <section>
                <h2>Setup</h2>
                {drawn && <img src={drawn.setup.url} alt="The part, with its supports in blue and its loads in red" />}
                {symmetrySaid(model) && <p>Solved on {symmetrySaid(model)}. Its loads are the whole part&apos;s.</p>}
                {assumedOf(model, piece).length > 0 && (
                    <ul>
                        {assumedOf(model, piece).map(({ said }) => (
                            <li key={said}>{said}</li>
                        ))}
                    </ul>
                )}
                {suppressed.length > 0 && (
                    <>
                        <h3>Suppressed</h3>
                        <p className="muted">Disabled without deleting, and skipped when meshing and solving:</p>
                        <ul>
                            {suppressed.map((one) => (
                                <li key={one.id}>
                                    {one.name} <span className="muted">({one.type.toLowerCase()})</span>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
                <h3>Material</h3>
                {material ? (
                    <>
                        <p>
                            {material.name}. {material.source}
                        </p>
                        <StressStrain materials={[material]} units={model.units} />
                        <dl className="yy-facts">
                            {PROPERTY_KEYS.map((key) => {
                                const value = material.properties[key];
                                const unit = propertyUnit(key, model);
                                return (
                                    value != null && (
                                        <div key={key}>
                                            <dt>
                                                {PROPERTIES[key].label}
                                                {material.changed.includes(key) && " (changed for this analysis)"}
                                            </dt>
                                            <dd>
                                                {formatNumber(value / unit.scale, 4)} {unit.symbol}
                                            </dd>
                                        </div>
                                    )
                                );
                            })}
                        </dl>
                    </>
                ) : (
                    <p className="muted">None picked yet.</p>
                )}
                <h3>Supports</h3>
                <Items
                    items={model.supports.map((one) => ({
                        one,
                        type: SUPPORT_TYPES[one.type].label,
                        what: supportSaid(one, study) || "–",
                    }))}
                    shape={shape}
                />
                <h3>Loads</h3>
                <Items
                    items={model.loads.map((one) => ({
                        one,
                        type: LOAD_TYPES[one.type].label,
                        what: loadSaid(one, study),
                    }))}
                    shape={shape}
                />
                {model.loads.length > 0 && (
                    <>
                        <h3>Load cases</h3>
                        <div className="table-scroll">
                            <table className="table">
                                <thead>
                                    <tr>
                                        <th>Load case</th>
                                        {model.loads.map((load) => (
                                            <th
                                                key={load.id}
                                                className={`numeric${load.suppressed ? " yy-load-suppressed" : ""}`}
                                            >
                                                {load.name}
                                                {load.suppressed && <span className="muted"> (suppressed)</span>}
                                            </th>
                                        ))}
                                        <th>Comment</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {model.cases.map((one) => (
                                        <tr key={one.id}>
                                            <td>
                                                {one.name} <span className="muted">{CASE_TYPES[one.type].label}</span>
                                            </td>
                                            {model.loads.map((load) => {
                                                const its =
                                                    !load.suppressed && acts(load, one.type)
                                                        ? one.loads.find((each) => each.load === load.id)
                                                        : undefined;
                                                return (
                                                    <td
                                                        key={load.id}
                                                        className={`numeric${load.suppressed ? " yy-load-suppressed" : ""}`}
                                                    >
                                                        {its ? `× ${its.factor.replace(/^=/, "")}` : "–"}
                                                    </td>
                                                );
                                            })}
                                            <td>{one.note}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </>
                )}
            </section>

            <section>
                <h2>Results</h2>
                {model.cases.length === 0 && <p className="muted">No load cases yet.</p>}
                {model.cases.map((one) => {
                    const result = study.results.get(one.id);
                    const picture = drawn?.cases.find((each) => each.one.id === one.id);
                    const its = solved.get(one.id);
                    const shown =
                        picture && its && piece
                            ? shownOf(one, its, FIRST_SHOWING, piece, strengthOf(study, one))
                            : null;
                    return (
                        <section key={one.id} className="yy-report-case">
                            <h3>{one.name}</h3>
                            {!result ? (
                                <Notice tone="warning">
                                    {study.stale.has(one.id)
                                        ? "The model has changed since this was solved."
                                        : "This isn't solved yet."}
                                </Notice>
                            ) : (
                                <>
                                    {picture && shown && (
                                        <div className="yy-report-picture">
                                            <img
                                                src={picture.url}
                                                alt={`${one.name}: ${one.type === "static" ? FIELDS.von_mises.label : "its first mode"}`}
                                            />
                                            <Legend
                                                title={one.type === "static" ? FIELDS.von_mises.label : "Mode shape"}
                                                shown={shown}
                                                say={(value) => fieldSaid("von_mises", value, one, model)}
                                            />
                                        </div>
                                    )}
                                    <dl className="yy-facts">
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
                                    </dl>
                                    {materialSaid(study, one) && (
                                        <p className="yy-under">{materialSaid(study, one)}.</p>
                                    )}
                                    <p className="yy-under">
                                        {meshSaid(result.mesh, model)}. {result.solver}.{" "}
                                        {result.mesh.change_stress !== undefined
                                            ? `Mesh convergence: equivalent stress away from supports ${percent(result.mesh.change_stress)}, total deformation ${percent(result.mesh.change_displacement ?? 0)}.`
                                            : one.type === "static" && "Mesh convergence not checked."}
                                    </p>
                                </>
                            )}
                        </section>
                    );
                })}
            </section>

            {calcs.length > 0 && (
                <section>
                    <h2>Hand calculations</h2>
                    {calcs.map((sheet) => (
                        <section key={sheet.id}>
                            <h3>{sheet.name}</h3>
                            <HandCalc sheet={sheet} book={study.book} />
                        </section>
                    ))}
                </section>
            )}
        </article>
    );
}

function Items({
    items,
    shape,
}: {
    items: { one: Support | Load; type: string; what: string }[];
    shape: Shape | null;
}) {
    if (!items.length) return <p className="muted">None.</p>;
    return (
        <div className="table-scroll">
            <table className="table">
                <thead>
                    <tr>
                        <th>Name</th>
                        <th>Type</th>
                        <th>Definition</th>
                        <th>Geometry</th>
                        <th>Comment</th>
                    </tr>
                </thead>
                <tbody>
                    {items.map(({ one, type, what }) => (
                        <tr key={one.id} className={one.suppressed ? "yy-report-suppressed" : undefined}>
                            <td>
                                {one.name}
                                {one.suppressed && <span className="muted"> (suppressed)</span>}
                            </td>
                            <td>{type}</td>
                            <td>{what}</td>
                            <td>{one.faces.map((ref) => faceName(shape, ref.face)).join("; ") || "–"}</td>
                            <td>{one.note}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
