import { useEffect, useState } from "react";
import { Dialog, Notice, Time } from "../components";
import { useSession } from "../session";
import { yansys, type LibraryMaterial, type MaterialCard, type MaterialRevision, type Materials } from "./api";
import { formatNumber, type UnitSystem } from "./calc/units";
import { TextField } from "./fields";
import { propertyUnit, PROPERTIES, PROPERTY_KEYS } from "./cards";
import type { MaterialProperties } from "./model";
import { PropertyFields } from "./panels";
import { message } from "./PartPicker";

// The materials: the team's cards, which anyone here adds and changes (each change kept), and Yansys's own, which a card
// can start from.

const EMPTY: MaterialProperties = {
    youngs_modulus: 70e9,
    poissons_ratio: 0.33,
    density: 2700,
    yield_strength: null,
    ultimate_strength: null,
    thermal_expansion: null,
    conductivity: null,
};

type Draft = { card: MaterialCard | null; name: string; properties: MaterialProperties; source: string; note: string };

export function MaterialsPage() {
    const { me } = useSession();
    const [all, setAll] = useState<Materials | null>(null);
    const [units, setUnits] = useState<UnitSystem>("SI");
    const [draft, setDraft] = useState<Draft | null>(null);
    const [history, setHistory] = useState<{ card: MaterialCard; revisions: MaterialRevision[] } | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const load = () => yansys.materials().then(setAll, (error: unknown) => setProblem(message(error)));
    useEffect(() => void load(), []);
    const act = async (work: () => Promise<unknown>) => {
        setProblem(null);
        try {
            await work();
            await load();
        } catch (error) {
            setProblem(message(error));
        }
    };
    const start = (from: LibraryMaterial | null) =>
        setDraft({
            card: null,
            name: from ? `${from.name} (team)` : "",
            properties: from ? from.properties : EMPTY,
            source: from ? from.source : "",
            note: "",
        });
    const cards = all?.cards.filter((one) => !one.deleted_at) ?? [];
    const table = <T extends { name: string; properties: MaterialProperties; source: string }>(
        items: T[],
        keyOf: (one: T) => string,
        actions: (one: T) => React.ReactNode,
    ) => (
        <div className="table-scroll">
            <table className="table">
                <thead>
                    <tr>
                        <th>Name</th>
                        {PROPERTY_KEYS.map((key) => (
                            <th key={key} className="numeric yy-property-head">
                                {PROPERTIES[key].label} <span>{propertyUnit(key, { units }).symbol}</span>
                            </th>
                        ))}
                        <th>
                            <span className="visually-hidden">Actions</span>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {items.map((one) => (
                        <tr key={keyOf(one)}>
                            <td title={one.source}>{one.name}</td>
                            {PROPERTY_KEYS.map((key) => {
                                const value = one.properties[key];
                                return (
                                    <td key={key} className="numeric">
                                        {value === null
                                            ? "–"
                                            : formatNumber(value / propertyUnit(key, { units }).scale, 4)}
                                    </td>
                                );
                            })}
                            <td className="row-actions">{actions(one)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
    return (
        <section className="yy-materials">
            <div className="page-head">
                <div className="page-title">
                    <h1>Materials</h1>
                </div>
                <div className="page-actions">
                    <select
                        aria-label="Units"
                        value={units}
                        onChange={(event) => setUnits(event.target.value as UnitSystem)}
                    >
                        <option value="SI">SI</option>
                        <option value="US">US</option>
                    </select>
                    <button type="button" className="button-primary" onClick={() => start(null)}>
                        New card
                    </button>
                </div>
            </div>
            {problem && <Notice tone="error">{problem}</Notice>}
            {!all && !problem && <p className="muted">Loading…</p>}
            {all && (
                <>
                    <h2>The team&apos;s cards</h2>
                    {cards.length === 0 ? (
                        <p className="empty">
                            No cards yet. Start one from a material below, with the values you&apos;ve tested or bought
                            to.
                        </p>
                    ) : (
                        table(
                            cards,
                            (one) => String(one.id),
                            (one) => (
                                <>
                                    <button
                                        type="button"
                                        className="button-small"
                                        onClick={() =>
                                            setDraft({
                                                card: one,
                                                name: one.name,
                                                properties: one.properties,
                                                source: one.source,
                                                note: "",
                                            })
                                        }
                                    >
                                        Edit
                                    </button>
                                    <button
                                        type="button"
                                        className="button-small"
                                        onClick={() =>
                                            void act(async () =>
                                                setHistory({
                                                    card: one,
                                                    revisions: await yansys.materialRevisions(one.id),
                                                }),
                                            )
                                        }
                                    >
                                        History
                                    </button>
                                    {me?.is_admin && (
                                        <button
                                            type="button"
                                            className="button-small"
                                            onClick={() => void act(() => yansys.deleteMaterial(one.id))}
                                        >
                                            Delete
                                        </button>
                                    )}
                                </>
                            ),
                        )
                    )}
                    <h2>Yansys&apos;s materials</h2>
                    <p className="muted">
                        Typical published values, to start with. Check them against your stock&apos;s certificate, or
                        the standard it&apos;s bought to, before trusting a margin.
                    </p>
                    {table(
                        all.library,
                        (one) => one.key,
                        (one) => (
                            <button type="button" className="button-small" onClick={() => start(one)}>
                                Copy to a card
                            </button>
                        ),
                    )}
                </>
            )}
            {draft && (
                <Dialog
                    title={draft.card ? `Edit ${draft.card.name}` : "New card"}
                    confirm="Save"
                    tall
                    disabled={!draft.name.trim()}
                    onCancel={() => setDraft(null)}
                    onConfirm={() =>
                        void act(async () => {
                            const { card, name, properties, source, note } = draft;
                            if (card)
                                await yansys.changeMaterial(card.id, {
                                    revision: card.revision,
                                    name,
                                    properties,
                                    source,
                                    note,
                                });
                            else await yansys.createMaterial({ name, properties, source });
                            setDraft(null);
                        })
                    }
                >
                    <label className="yy-field">
                        <span className="yy-label">Name</span>
                        <input
                            value={draft.name}
                            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                        />
                    </label>
                    <PropertyFields
                        properties={draft.properties}
                        units={units}
                        onChange={(key, value) =>
                            setDraft((now) => now && { ...now, properties: { ...now.properties, [key]: value } })
                        }
                    />
                    <TextField
                        label="Source"
                        multiline
                        value={draft.source}
                        placeholder="The standard, certificate, or test the values are from"
                        onCommit={(source) => setDraft((now) => now && { ...now, source })}
                    />
                    {draft.card && (
                        <TextField
                            label="What changed"
                            value={draft.note}
                            placeholder="Why, for the card's history"
                            onCommit={(note) => setDraft((now) => now && { ...now, note })}
                        />
                    )}
                    {problem && <Notice tone="error">{problem}</Notice>}
                </Dialog>
            )}
            {history && (
                <Dialog
                    title={`${history.card.name}'s history`}
                    wide
                    tall
                    cancel="Close"
                    onCancel={() => setHistory(null)}
                >
                    <ul className="yy-history">
                        {history.revisions.map((one) => (
                            <li key={one.number}>
                                <strong>Revision {one.number}</strong> <Time at={one.saved_at} />
                                {one.author && ` by ${one.author.name}`}
                                {one.note && <p>{one.note}</p>}
                                <p className="muted">
                                    {PROPERTY_KEYS.filter((key) => one.properties[key] !== null)
                                        .map((key) => {
                                            const unit = propertyUnit(key, { units });
                                            return `${PROPERTIES[key].label} ${formatNumber(one.properties[key]! / unit.scale)} ${unit.symbol}`.trim();
                                        })
                                        .join(", ")}
                                </p>
                            </li>
                        ))}
                    </ul>
                </Dialog>
            )}
        </section>
    );
}
