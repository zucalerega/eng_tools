import { useEffect, useState } from "react";
import { Dialog, Notice, Time } from "../components";
import { Link, navigate } from "../router";
import { vaultLink } from "../vaultLink";
import { analysisUrl, yansys, type AnalysisInfo } from "./api";
import { modelFrom, newId, type Model } from "./model";
import { message, PartPicker, type PartPick } from "./PartPicker";
import { UNPROVEN } from "./People";

// The analyses there are, and the deleted ones; and starting a new one, from a part of Vault's.

const nameOf = (path: string) => path.split("/").at(-1)!;

export function AnalysesPage({ deleted }: { deleted: boolean }) {
    const [analyses, setAnalyses] = useState<AnalysisInfo[] | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [find, setFind] = useState("");
    const [asking, setAsking] = useState<{ kind: "new" } | { kind: "delete"; of: AnalysisInfo } | null>(null);
    const load = () => yansys.analyses(deleted).then(setAnalyses, (error: unknown) => setProblem(message(error)));
    useEffect(() => {
        setAnalyses(null);
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- load is only of deleted
    }, [deleted]);
    const act = async (work: () => Promise<unknown>) => {
        setProblem(null);
        setAsking(null);
        try {
            await work();
        } catch (error) {
            setProblem(message(error));
        }
        await load();
    };
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = (analyses ?? []).filter((one) =>
        words.every((word) =>
            `${one.name} ${one.summary.part?.path ?? ""} ${one.created_by?.name ?? ""}`.toLowerCase().includes(word),
        ),
    );
    return (
        <section>
            <div className="page-head">
                <div className="page-title">
                    {deleted && (
                        <nav className="breadcrumbs" aria-label="Pages">
                            <Link to="/yansys">Analyses</Link>
                        </nav>
                    )}
                    <h1>{deleted ? "Deleted analyses" : "Analyses"}</h1>
                </div>
                {!deleted && (
                    <div className="page-actions">
                        <button type="button" className="button-primary" onClick={() => setAsking({ kind: "new" })}>
                            New analysis
                        </button>
                    </div>
                )}
            </div>
            {!deleted && (
                <Notice tone="warning">
                    <strong>Experimental.</strong> {UNPROVEN}
                </Notice>
            )}
            {problem && <Notice tone="error">{problem}</Notice>}
            {analyses === null && !problem && <p className="muted">Loading…</p>}
            {analyses && analyses.length > 0 && (
                <input
                    className="search yy-search"
                    type="search"
                    aria-label="Find an analysis"
                    placeholder="Find an analysis, or its part"
                    value={find}
                    onChange={(event) => setFind(event.target.value)}
                />
            )}
            {analyses && shown.length === 0 && (
                <p className="empty">
                    {analyses.length > 0
                        ? "Nothing has that."
                        : deleted
                          ? "Nothing's been deleted."
                          : "No analyses yet. Start one from a part in Vault."}
                </p>
            )}
            {shown.length > 0 && (
                <div className="table-scroll">
                    <table className="table">
                        <thead>
                            <tr>
                                <th>Name</th>
                                <th>Part</th>
                                <th>Made by</th>
                                <th className="numeric">Load cases</th>
                                <th className="numeric">Requirements</th>
                                <th>{deleted ? "Deleted" : "Changed"}</th>
                                <th>
                                    <span className="visually-hidden">Actions</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((one) => (
                                <tr key={one.id}>
                                    <td>{deleted ? one.name : <Link to={analysisUrl(one.id)}>{one.name}</Link>}</td>
                                    <td title={one.summary.part?.path}>
                                        {one.summary.part ? (
                                            <>
                                                {nameOf(one.summary.part.path)}{" "}
                                                <span className="muted">v{one.summary.part.version}</span>
                                            </>
                                        ) : (
                                            <span className="muted">None yet</span>
                                        )}
                                    </td>
                                    <td>{one.created_by?.name}</td>
                                    <td className="numeric">{one.summary.cases ?? 0}</td>
                                    <td className="numeric">{one.summary.requirements ?? 0}</td>
                                    <td>
                                        <Time at={one.deleted_at ?? one.updated_at} />
                                        {!deleted && one.updated_by && (
                                            <span className="muted"> by {one.updated_by.name}</span>
                                        )}
                                    </td>
                                    <td className="row-actions">
                                        {deleted ? (
                                            one.can_delete && (
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    onClick={() => void act(() => yansys.restore(one.id))}
                                                >
                                                    Restore
                                                </button>
                                            )
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    onClick={() =>
                                                        void act(async () =>
                                                            navigate(analysisUrl((await yansys.duplicate(one.id)).id)),
                                                        )
                                                    }
                                                >
                                                    Duplicate
                                                </button>
                                                {one.can_delete && (
                                                    <button
                                                        type="button"
                                                        className="button-small"
                                                        onClick={() => setAsking({ kind: "delete", of: one })}
                                                    >
                                                        Delete
                                                    </button>
                                                )}
                                            </>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {!deleted && analyses && (
                <p className="muted yy-foot">
                    <Link to="/yansys/deleted">Deleted analyses</Link>
                </p>
            )}
            {asking?.kind === "new" && <NewAnalysis onClose={() => setAsking(null)} />}
            {asking?.kind === "delete" && (
                <Dialog
                    title={`Delete ${asking.of.name}?`}
                    confirm="Delete"
                    danger
                    onConfirm={() => void act(() => yansys.delete(asking.of.id))}
                    onCancel={() => setAsking(null)}
                >
                    <p>It can be restored from Deleted analyses, with its history and its results.</p>
                </Dialog>
            )}
        </section>
    );
}

/** What a new analysis starts with: its part, and one static load case to fill in. */
export function firstModel(part: Model["part"]): Model {
    return {
        ...modelFrom({ part }),
        cases: [{ id: newId(), name: "Load case 1", type: "static", loads: [] }],
        sheets: [{ id: newId(), name: "Hand calcs", cells: {} }],
    };
}

function NewAnalysis({ onClose }: { onClose: () => void }) {
    const [part, setPart] = useState<PartPick | null>(null);
    const [name, setName] = useState<string | null>(null); // null: the part's, as long as it isn't typed over
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const called = name ?? (part ? part.name.replace(/\.[^.]*$/, "") : "");
    const create = async () => {
        if (!part) return;
        setBusy(true);
        setProblem(null);
        try {
            const shape = await vaultLink.shape(part.file, null, part.configuration);
            // The biggest of its bodies, to start with: another's picked in the part's panel.
            const sizes = shape.bodies.map((body) => body.indices.length);
            const made = await yansys.create(
                called.trim(),
                firstModel({
                    file: part.file,
                    version: shape.version,
                    path: shape.path,
                    configuration: shape.configuration,
                    body: sizes.indexOf(Math.max(...sizes)),
                }),
            );
            navigate(analysisUrl(made.id));
        } catch (error) {
            setProblem(message(error));
            setBusy(false);
        }
    };
    return (
        <Dialog
            title="New analysis"
            confirm="Create"
            busy={busy}
            disabled={!part || !called.trim()}
            onConfirm={() => void create()}
            onCancel={onClose}
        >
            <PartPicker picked={part} onPick={setPart} />
            <label className="field">
                <span>Name</span>
                <input value={called} maxLength={200} onChange={(event) => setName(event.target.value)} />
            </label>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}
