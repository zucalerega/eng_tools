import { useState } from "react";
import { Notice } from "../components";
import { useSession } from "../session";
import { yansys, type Materials } from "./api";
import { typedQuantity } from "./calc/book";
import { formatNumber, fromUnit, sameDims, toUnit, type Unit } from "./calc/units";
import {
    between,
    PROPERTIES,
    PROPERTY_KEYS,
    propertyUnit,
    propertyWords,
    ROOM_K,
    temperatureUnit,
    type PropertyKey,
} from "./cards";
import { MaterialCharts, type Graph } from "./Charts";
import { Editing, TextField } from "./fields";
import type { MaterialProperties, MaterialRef, Model, Rows } from "./model";
import type { PanelProps } from "./panels";
import { message } from "./PartPicker";

// The material's panel, and what a card's properties are typed in: each at 20 °C, and by temperature where the card has a
// table of it.

/** A property as it's typed: a number in its unit, or with one of its own; null where it's blank. */
export function readProperty(key: PropertyKey, text: string, unit: Unit): { value: number | null } | { error: string } {
    const { needed, dims } = PROPERTIES[key];
    if (!text.trim()) return needed ? { error: `A material needs its ${propertyWords(key)}` } : { value: null };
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
    onGraph,
    onData,
}: {
    properties: MaterialProperties;
    changed?: PropertyKey[];
    units: Model["units"];
    onChange: (key: PropertyKey, value: number | null) => void;
    onReset?: (key: PropertyKey) => void;
    onGraph?: (key: PropertyKey) => void; // its table's
    /** Set where the card itself is being changed: a property's table, and where it's from. */
    onData?: (key: PropertyKey, data: { rows?: Rows | null; source?: string }) => void;
}) {
    const [open, setOpen] = useState<PropertyKey | null>(null); // the one whose table's open
    const [wrong, setWrong] = useState<Partial<Record<PropertyKey, string>>>({});
    return PROPERTY_KEYS.map((key) => {
        const unit = propertyUnit(key, { units });
        const value = properties[key] ?? null;
        const shown = value === null ? "" : formatNumber(value / unit.scale, 5).replace(/,/g, "");
        const rows = properties.tables?.[key];
        const { label } = PROPERTIES[key];
        return (
            <div key={key} className="yy-field yy-property" title={properties.sources?.[key]}>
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
                    {rows && onGraph && (
                        <button
                            type="button"
                            className="yy-reset"
                            aria-label={`Graph ${label}`}
                            onClick={() => onGraph(key)}
                        >
                            Graph
                        </button>
                    )}
                    {onData && key !== "density" && (
                        <button
                            type="button"
                            className="yy-reset"
                            aria-label={`Table of ${label}`}
                            aria-expanded={open === key}
                            onClick={() => setOpen(open === key ? null : key)}
                        >
                            Table
                        </button>
                    )}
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
                {onData && open === key && (
                    <TableEditor
                        property={key}
                        rows={rows ?? null}
                        source={properties.sources?.[key] ?? ""}
                        units={units}
                        onData={(data) => onData(key, data)}
                    />
                )}
            </div>
        );
    });
}

/** Rows as they're typed, or pasted from a spreadsheet: a temperature and a value to a line, in the units shown. */
export function readRows(key: PropertyKey, text: string, units: Model["units"]): { rows: Rows } | { error: string } {
    const [degrees, unit] = [temperatureUnit(units), propertyUnit(key, { units })];
    const rows: Rows = [];
    for (const [i, line] of text.split(/\r?\n/).entries()) {
        if (!line.trim()) continue;
        const read = line
            .replace(/−/g, "-")
            .trim()
            .split(/[\s,;]+/)
            .map(Number);
        if (read.length !== 2 || read.some((one) => !Number.isFinite(one)))
            return { error: `Line ${i + 1}: it takes a temperature and a value` };
        rows.push([
            Number(fromUnit(read[0]!, degrees).value.toFixed(4)),
            Number((read[1]! * unit.scale).toPrecision(8)),
        ]);
    }
    rows.sort((a, b) => a[0] - b[0]);
    if (rows.length === 1) return { error: "A table takes at least 2 temperatures" };
    if (rows.some(([kelvin], i) => i > 0 && kelvin === rows[i - 1]![0]))
        return { error: "A temperature's there twice" };
    return { rows };
}
export function writeRows(key: PropertyKey, rows: Rows, units: Model["units"]): string {
    const [degrees, unit] = [temperatureUnit(units), propertyUnit(key, { units })];
    return rows
        .map(([kelvin, value]) => [
            Number(toUnit({ value: kelvin, dims: degrees.dims }, degrees).toFixed(2)),
            Number((value / unit.scale).toPrecision(6)),
        ])
        .map((row) => row.join("\t"))
        .join("\n");
}

function TableEditor({
    property,
    rows,
    source,
    units,
    onData,
}: {
    property: PropertyKey;
    rows: Rows | null;
    source: string;
    units: Model["units"];
    onData: (data: { rows?: Rows | null; source?: string }) => void;
}) {
    const [error, setError] = useState<string | null>(null);
    const { label } = PROPERTIES[property];
    const symbol = propertyUnit(property, { units }).symbol;
    return (
        <div className="yy-table-editor">
            <TextField
                label={`Temperature (${temperatureUnit(units).symbol}), ${propertyWords(property)}${symbol && ` (${symbol})`}`}
                multiline
                value={rows ? writeRows(property, rows, units) : ""}
                bad={error !== null}
                onCommit={(typed) => {
                    const read = readRows(property, typed, units);
                    setError("error" in read ? read.error : null);
                    if ("rows" in read) onData({ rows: read.rows.length ? read.rows : null });
                }}
            />
            {error && <span className="yy-under yy-bad">{error}</span>}
            <TextField label={`${label} source`} value={source} onCommit={(typed) => onData({ source: typed })} />
        </div>
    );
}

/** A card's properties with a table, or a source, put in or taken out; its one value is the table's own at 20 °C. */
export function withData(
    properties: MaterialProperties,
    key: PropertyKey,
    { rows, source }: { rows?: Rows | null; source?: string },
): MaterialProperties {
    const made = { ...properties, tables: { ...properties.tables }, sources: { ...properties.sources } };
    if (rows) {
        made.tables[key] = rows;
        const room = between(rows, ROOM_K);
        if (room !== null) Object.assign(made, { [key]: Number(room.toPrecision(6)) });
    } else if (rows === null) delete made.tables[key];
    if (source?.trim()) made.sources[key] = source.trim();
    else if (source !== undefined) delete made.sources[key];
    return made;
}

const HELD = ", and held to the ultimate strength";
const SCALED = new RegExp(`^Scaled to .*? at 20 °C(${HELD})?\\. ?`);
/**
 * A card's properties with one typed anew, at 20 °C. Its table keeps its shape, as handbooks give strengths by temperature
 * (a percentage of room temperature's), and its source says it was scaled. A value alone isn't its old source's any more.
 */
export function withValue(
    properties: MaterialProperties,
    key: PropertyKey,
    value: number | null,
    units: Model["units"],
): MaterialProperties {
    if (value === (properties[key] ?? null)) return properties;
    const made = {
        ...properties,
        [key]: value,
        tables: { ...properties.tables },
        sources: { ...properties.sources },
    };
    const rows = made.tables[key];
    const room = rows ? between(rows, ROOM_K) : null;
    if (value !== null && rows && room) {
        const unit = propertyUnit(key, { units });
        made.tables[key] = rows.map(([kelvin, was]) => [kelvin, Number(((was * value) / room).toPrecision(6))]);
        const said = `${formatNumber(value / unit.scale, 5)}${unit.symbol && ` ${unit.symbol}`}`;
        const source = (made.sources[key] ?? "").replace(SCALED, "");
        made.sources[key] = `Scaled to ${said} at 20 °C. ${source}`.trim().slice(0, 500);
    } else if (value === null || !rows) {
        delete made.tables[key];
        delete made.sources[key];
    }
    return made;
}

/** As it's saved: a yield table that was scaled is held to the ultimate strength, which the two scaled apart could pass. */
export function heldToUltimate(properties: MaterialProperties): MaterialProperties {
    const { yield_strength: yields, ultimate_strength: ultimate } = properties.tables ?? {};
    const { yield_strength: source, ultimate_strength: other } = properties.sources ?? {};
    if (!yields || !ultimate || !(SCALED.test(source ?? "") || SCALED.test(other ?? ""))) return properties;
    if ((properties.yield_strength ?? 0) > (properties.ultimate_strength ?? Infinity)) return properties; // refused
    const held = yields.map(([kelvin, was]): Rows[number] => [kelvin, Math.min(was, between(ultimate, kelvin) ?? was)]);
    if (held.every(([, value], i) => value === yields[i]![1])) return properties;
    const said = SCALED.test(source ?? "")
        ? source!.replace(SCALED, (was) => (was.includes(HELD) ? was : was.replace(" at 20 °C", ` at 20 °C${HELD}`)))
        : `Held to the ultimate strength. ${source ?? ""}`.trim();
    return {
        ...properties,
        tables: { ...properties.tables, yield_strength: held },
        sources: { ...properties.sources, yield_strength: said.slice(0, 500) },
    };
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
    const [graph, setGraph] = useState<Graph>("stress_strain");
    const { me } = useSession();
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
            <Editing>
                <MaterialSelect from={ref?.from ?? ""} all={all} onPick={(from) => set({ from })} />
            </Editing>
            {material && ref && (
                <>
                    {material.deleted && (
                        <Notice tone="warning">This card has been deleted: pick another, or keep it.</Notice>
                    )}
                    <MaterialCharts materials={[material]} units={model.units} graph={graph} onGraph={setGraph} />
                    <Editing>
                        <PropertyFields
                            properties={material.properties}
                            changed={material.changed}
                            units={model.units}
                            onGraph={setGraph}
                            onChange={(key, value) => set({ ...ref, overrides: { ...ref.overrides, [key]: value } })}
                            onReset={(key) => {
                                const { [key]: _, ...overrides } = ref.overrides ?? {};
                                set({ ...ref, overrides });
                            }}
                        />
                    </Editing>
                    <p className="yy-source">
                        <strong>Source</strong> {material.source}
                    </p>
                    {material.changed.length > 0 && me?.is_admin && (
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
