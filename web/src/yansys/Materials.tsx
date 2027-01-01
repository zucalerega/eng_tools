import { useEffect, useState } from "react";
import { Dialog, Notice, Time } from "../components";
import { useSession } from "../session";
import { yansys, type LibraryMaterial, type MaterialCard, type MaterialRevision, type Materials } from "./api";
import { formatNumber, type UnitSystem } from "./calc/units";
import { MaterialCharts, MOST_CURVES, type Graph } from "./Charts";
import { TextField } from "./fields";
import { propertyUnit, PROPERTIES, PROPERTY_KEYS, rangeSaid, type PropertyKey } from "./cards";
import { heldToUltimate, PropertyFields, withData, withValue } from "./MaterialPanels";
import type { MaterialProperties, Rows } from "./model";
import { message } from "./PartPicker";

// The materials: the team's cards, which admins add and change (each change kept), and Yansys's own, which a card can
// start from.

const EMPTY: MaterialProperties = {
    youngs_modulus: 70e9,
    poissons_ratio: 0.33,
    density: 2700,
    yield_strength: null,
    ultimate_strength: null,
    elongation: null,
    thermal_expansion: null,
    conductivity: null,
};

/** What the list has room for: a card's own page has them all. */
const LISTED: PropertyKey[] = ["youngs_modulus", "density", "yield_strength", "ultimate_strength", "elongation"];
/** The temperatures any of a card's tables have. */
function covers({ tables }: MaterialProperties): Rows | null {
    const all = Object.values(tables ?? {}).flat();
    return all.length ? all.sort((a, b) => a[0] - b[0]) : null;
}

type Draft = { card: MaterialCard | null; name: string; properties: MaterialProperties; source: string; note: string };

export function MaterialsPage() {
    const { me } = useSession();
    const [all, setAll] = useState<Materials | null>(null);
    const [units, setUnits] = useState<UnitSystem>("SI");
    const [draft, setDraft] = useState<Draft | null>(null);
    const [graph, setGraph] = useState<Graph>("stress_strain");
    const [viewed, setViewed] = useState<(LibraryMaterial | MaterialCard) | null>(null);
    const [history, setHistory] = useState<{ card: MaterialCard; revisions: MaterialRevision[] } | null>(null);
    const [graphed, setGraphed] = useState<string[] | null>(null); // the rows ticked; null: the first there is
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
    const rows = [
        ...cards.map((one) => ({ key: `card:${one.id}`, ...one })),
        ...(all?.library ?? []).map((one) => ({ ...one, key: `library:${one.key}` })),
    ];
    const ticked = (graphed ?? rows.slice(0, 1).map((one) => one.key)).filter((key) =>
        rows.some((one) => one.key === key),
    );
    const table = <T extends LibraryMaterial | MaterialCard>(
        items: T[],
        keyOf: (one: T) => string,
        actions: (one: T) => React.ReactNode,
    ) => (
        <div className="table-scroll">
            <table className="table">
                <thead>
                    <tr>
                        <th>Name</th>
                        {LISTED.map((key) => (
                            <th key={key} className="numeric yy-property-head">
                                {PROPERTIES[key].label} <span>{propertyUnit(key, { units }).symbol}</span>
                            </th>
                        ))}
                        <th className="numeric yy-property-head">Temperature data</th>
                        <th>
                            <span className="visually-hidden">Actions</span>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {items.map((one) => (
                        <tr key={keyOf(one)}>
                            <td title={one.source}>
                                <label className="yy-pick">
                                    <input
                                        type="checkbox"
                                        aria-label={`Graph ${one.name}`}
                                        checked={ticked.includes(keyOf(one))}
                                        disabled={!ticked.includes(keyOf(one)) && ticked.length >= MOST_CURVES}
                                        onChange={(event) =>
                                            setGraphed(
                                                event.target.checked
                                                    ? [...ticked, keyOf(one)]
                                                    : ticked.filter((key) => key !== keyOf(one)),
                                            )
                                        }
                                    />{" "}
                                    {one.name}
                                </label>
                            </td>
                            {LISTED.map((key) => {
                                const value = one.properties[key] ?? null;
                                return (
                                    <td key={key} className="numeric">
                                        {value === null
                                            ? "–"
                                            : formatNumber(value / propertyUnit(key, { units }).scale, 4)}
                                    </td>
                                );
                            })}
                            <td className="numeric yy-covers">
                                {covers(one.properties) ? rangeSaid(covers(one.properties)!, units) : "–"}
                            </td>
                            <td className="row-actions">
                                <button
                                    type="button"
                                    className="button-small"
                                    aria-label={`View ${one.name}`}
                                    onClick={() => setViewed(one)}
                                >
                                    View
                                </button>
                                {actions(one)}
                            </td>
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
                    {me?.is_admin && (
                        <button type="button" className="button-primary" onClick={() => start(null)}>
                            New card
                        </button>
                    )}
                </div>
            </div>
            {problem && <Notice tone="error">{problem}</Notice>}
            {!all && !problem && <p className="muted">Loading…</p>}
            {all && (
                <>
                    {ticked.length > 0 && (
                        <MaterialCharts
                            materials={ticked.map((key) => rows.find((one) => one.key === key)!)}
                            graph={graph}
                            onGraph={setGraph}
                            units={units}
                            width={720}
                            height={300}
                        />
                    )}
                    <h2>The team&apos;s cards</h2>
                    {cards.length === 0 ? (
                        <p className="empty">
                            {me?.is_admin
                                ? "No cards yet. Start one from a material below, with the values you've tested or bought to."
                                : "No cards yet. An admin can add one, with the values the team has tested or bought to."}
                        </p>
                    ) : (
                        table(
                            cards,
                            (one) => `card:${one.id}`,
                            (one) => (
                                <>
                                    {me?.is_admin && (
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
                                    )}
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
                        Design minimums from MIL-HDBK-5G (1994) where it has the material, and NIST&apos;s data for the
                        cold: View has each property&apos;s source, or that it isn&apos;t checked against one. Check
                        them against your stock&apos;s certificate before trusting a margin.
                    </p>
                    {table(
                        all.library,
                        (one) => `library:${one.key}`,
                        (one) =>
                            me?.is_admin && (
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
                            const { card, name, source, note } = draft;
                            const properties = heldToUltimate(draft.properties);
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
                    <MaterialCharts materials={[draft]} units={units} graph={graph} onGraph={setGraph} />
                    <PropertyFields
                        properties={draft.properties}
                        units={units}
                        onData={(key, data) =>
                            setDraft((now) => now && { ...now, properties: withData(now.properties, key, data) })
                        }
                        onChange={(key, value) =>
                            setDraft(
                                (now) => now && { ...now, properties: withValue(now.properties, key, value, units) },
                            )
                        }
                    />
                    <TextField
                        label="Source"
                        multiline
                        value={draft.source}
                        onCommit={(source) => setDraft((now) => now && { ...now, source })}
                    />
                    {draft.card && (
                        <TextField
                            label="Change note"
                            value={draft.note}
                            onCommit={(note) => setDraft((now) => now && { ...now, note })}
                        />
                    )}
                    {problem && <Notice tone="error">{problem}</Notice>}
                </Dialog>
            )}
            {viewed && (
                <Dialog title={viewed.name} wide tall cancel="Close" onCancel={() => setViewed(null)}>
                    <CardView {...viewed} units={units} />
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
                                    {PROPERTY_KEYS.filter((key) => (one.properties[key] ?? null) !== null)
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

/** All of a card: its graphs, and each property with where it's from. */
function CardView({
    name,
    properties,
    source,
    units,
}: Pick<MaterialCard, "name" | "properties" | "source"> & { units: UnitSystem }) {
    const [graph, setGraph] = useState<Graph>("stress_strain");
    return (
        <>
            <MaterialCharts
                materials={[{ name, properties }]}
                units={units}
                graph={graph}
                onGraph={setGraph}
                width={720}
                height={280}
            />
            <p className="yy-source">
                <strong>Card source</strong> {source || "Not said"}
            </p>
            <table className="table yy-card">
                <thead>
                    <tr>
                        <th>Property</th>
                        <th className="numeric">At 20 °C</th>
                        <th className="numeric">Temperature data</th>
                    </tr>
                </thead>
                {/* A property's source is a sentence or two: on a line of its own, under it. */}
                {PROPERTY_KEYS.map((key) => {
                    const [unit, value] = [propertyUnit(key, { units }), properties[key] ?? null];
                    const rows = properties.tables?.[key];
                    return (
                        <tbody key={key}>
                            <tr>
                                <td>{PROPERTIES[key].label}</td>
                                <td className="numeric">
                                    {value === null
                                        ? "–"
                                        : `${formatNumber(value / unit.scale, 4)} ${unit.symbol}`.trim()}
                                </td>
                                <td className="numeric">{rows ? rangeSaid(rows, units) : "–"}</td>
                            </tr>
                            {properties.sources?.[key] && (
                                <tr className="yy-from">
                                    <td colSpan={3}>{properties.sources[key]}</td>
                                </tr>
                            )}
                        </tbody>
                    );
                })}
            </table>
        </>
    );
}
