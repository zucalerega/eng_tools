import { useContext } from "react";
import { ReadOnly } from "./fields";
import type { Requirement } from "./model";
import { Met, percent } from "./panels";
import { check, checksOf, said, type Study } from "./resolve";

// The requirements, as a table: what each says, what it's checked by, and whether it's met.

export function RequirementsTable({
    study,
    selected,
    onSelect,
    onAdd,
}: {
    study: Study;
    selected?: string;
    onSelect?: (id: string) => void;
    onAdd?: () => void;
}) {
    const { model } = study;
    const reading = useContext(ReadOnly);
    const met = model.requirements.map((one) => check(one, study));
    const count = (is: boolean | null) => met.filter((one) => one.met === is).length;
    return (
        <div className="yy-requirements">
            {onAdd && (
                <div className="yy-requirements-head">
                    <h2>Requirements</h2>
                    {met.length > 0 && (
                        <span className="muted">
                            {count(true)} met, {count(false)} not met, {count(null)} open
                        </span>
                    )}
                    {!reading && (
                        <button type="button" className="button-small button-primary" onClick={onAdd}>
                            Add a requirement
                        </button>
                    )}
                </div>
            )}
            {model.requirements.length === 0 ? (
                <p className="empty">
                    What the part has to do, each checked against a load case&apos;s result, a sheet&apos;s value, or by
                    hand.
                </p>
            ) : (
                <div className="table-scroll">
                    <table className="table">
                        <thead>
                            <tr>
                                <th>Number</th>
                                <th>Requirement</th>
                                <th>Checked by</th>
                                <th className="numeric">Value</th>
                                <th className="numeric">Limit</th>
                                <th className="numeric">Margin</th>
                                <th>Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {model.requirements.map((one, i) => (
                                <Row
                                    key={one.id}
                                    study={study}
                                    one={one}
                                    verdict={met[i]!}
                                    selected={one.id === selected}
                                    onSelect={onSelect}
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}

function Row({
    study,
    one,
    verdict,
    selected,
    onSelect,
}: {
    study: Study;
    one: Requirement;
    verdict: ReturnType<typeof check>;
    selected: boolean;
    onSelect?: (id: string) => void;
}) {
    const { value, limit, margin, met, why } = verdict;
    return (
        <tr className={selected ? "yy-selected" : undefined} onClick={onSelect && (() => onSelect(one.id))}>
            <td>
                {onSelect ? (
                    <button type="button" className="yy-link" onClick={() => onSelect(one.id)}>
                        {one.name}
                    </button>
                ) : (
                    one.name
                )}
            </td>
            <td>
                {one.text || <span className="muted">Nothing said yet</span>}
                {one.source && <span className="yy-under"> {one.source}</span>}
                {!onSelect && one.note && <span className="yy-under"> {one.note}</span>}
            </td>
            <td>{checksOf(one, study.model)}</td>
            <td className="numeric">{value ? said(value, study.model) : "–"}</td>
            <td className="numeric">{limit ? `${one.op === ">=" ? "≥" : "≤"} ${said(limit, study.model)}` : "–"}</td>
            <td className="numeric">
                {margin === null ? "–" : `${margin < 0 ? "−" : "+"}${percent(Math.abs(margin))}`}
            </td>
            <td title={why ?? undefined}>
                <Met met={met} />
                {why && <span className="yy-under"> {why}</span>}
            </td>
        </tr>
    );
}
