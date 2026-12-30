import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog, Notice, usePopover } from "../components";
import { MenuHelp } from "../MenuHelp";
import { fullflow, type Curve, type Library, type LibraryEntry } from "./api";

// User-defined (between Networks and Help): the team's own gases, liquids, and materials, beside FullFlow's, in
// columns, with one for edges, which take none yet. Each lists names; one opens its properties, with Edit, which
// changes it for the whole team. Anyone adds and edits; admins delete (the red ×). "View database" shows FullFlow's
// own, to read. Every value is in SI. A material's specific heat and conductivity are a value, or rows of temperature
// and value (typed, or from a CSV file), as a boundary value's are.

type Kind = LibraryEntry["kind"];
type Properties = LibraryEntry["properties"];

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Each kind's properties: what it's called, its key, its SI unit, whether it's a curve over temperature, and, for one
 * that can be left out, what it's for. */
const FIELDS: Record<Kind, { key: string; label: string; unit: string; curve?: boolean; optional?: string }[]> = {
    gas: [
        { key: "gamma", label: "Gamma", unit: "" },
        { key: "molar_mass", label: "Molecular weight", unit: "kg/kmol" },
    ],
    liquid: [
        { key: "density", label: "Density", unit: "kg/m³" },
        { key: "vapor_pressure", label: "Vapor pressure", unit: "Pa" },
        {
            key: "viscosity",
            label: "Viscosity",
            unit: "Pa·s",
            optional: "Optional: only a line needs it, to work out its friction. Water's is about 0.001",
        },
        {
            key: "bulk_modulus",
            label: "Bulk modulus",
            unit: "Pa",
            optional:
                "How stiff it is. Optional: only a network with Compressible liquids on (Properties > Models) needs it, and then takes the density above as at one atmosphere",
        },
    ],
    material: [
        { key: "density", label: "Density", unit: "kg/m³" },
        { key: "ultimate_strength", label: "Ultimate strength", unit: "Pa" },
        { key: "yield_strength", label: "Yield strength", unit: "Pa" },
        { key: "specific_heat", label: "Cp", unit: "J/(kg·K)", curve: true },
        { key: "conductivity", label: "K", unit: "W/(m·K)", curve: true },
    ],
};

// How each kind is taken to behave, said after its title.
const ASSUMED: Partial<Record<Kind | "edge", string>> = { gas: " - assumed ideal" };

const COLUMNS: { kind: Kind | "edge"; label: string; one: string }[] = [
    { kind: "gas", label: "Gases", one: "gas" },
    { kind: "liquid", label: "Liquids", one: "liquid" },
    { kind: "edge", label: "Edges", one: "edge" },
    { kind: "material", label: "Materials", one: "material" },
];

const number = (value: number | null | undefined) =>
    value === null || value === undefined ? "—" : Number(value.toPrecision(6)).toString();

/** A curve's rows from a CSV file: a temperature (K), then a value, a row each (a header row is let be). */
function readCurveCsv(text: string): { rows: [number, number][] } | { problem: string } {
    const rows: [number, number][] = [];
    const lines = text
        .replace(/^\uFEFF/, "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    for (const [index, line] of lines.entries()) {
        const cells = line.split(/[,;\t]/).map((cell) => Number(cell.trim()));
        if (cells.length < 2 || !cells.slice(0, 2).every(Number.isFinite)) {
            if (index === 0) {
                continue;
            }
            return { problem: `Row ${index + 1} isn't two numbers: a temperature (K), then a value` };
        }
        if (rows.length > 0 && cells[0]! <= rows.at(-1)![0]) {
            return { problem: `Row ${index + 1}'s temperature isn't above the row above's` };
        }
        rows.push([cells[0]!, cells[1]!]);
    }
    return rows.length === 0 ? { problem: "There are no rows in it" } : { rows };
}

/** A material's property as it's typed: one value, or rows of temperature and value (+ adds one; a CSV file's rows,
 * from the arrow). */
function CurveField({
    label,
    unit,
    curve,
    onChange,
}: {
    label: string;
    unit: string;
    curve: { rows: [string, string][]; file: string };
    onChange: (curve: { rows: [string, string][]; file: string }) => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [problem, setProblem] = useState<string | null>(null);
    const file = useRef<HTMLInputElement>(null);
    const many = curve.rows.length > 1;
    const set = (index: number, at: 0 | 1, typed: string) =>
        onChange({
            ...curve,
            rows: curve.rows.map((row, i) => (i === index ? (at === 0 ? [typed, row[1]] : [row[0], typed]) : row)),
        });
    return (
        <div className="ff-bound ff-curve">
            <div className="ff-bound-label">
                <span>
                    {label}
                    {unit && <span className="muted"> ({unit})</span>}
                </span>
                {curve.file && <span className="muted ff-small"> from {curve.file}</span>}
            </div>
            {many && (
                <div className="ff-bound-head" aria-hidden="true">
                    <span>Temperature (K)</span>
                    <span>{label}</span>
                </div>
            )}
            {curve.rows.map((row, index) => (
                <div key={index} className={`ff-bound-row${many ? " ff-bound-table" : ""}`}>
                    {many && (
                        <input
                            aria-label={`${label}: row ${index + 1}'s temperature (K)`}
                            value={row[0]}
                            onChange={(event) => set(index, 0, event.target.value)}
                        />
                    )}
                    <input
                        aria-label={many ? `${label}: row ${index + 1}'s value` : label}
                        value={row[1]}
                        onChange={(event) => set(index, 1, event.target.value)}
                    />
                    {index === 0 ? (
                        <div className="popover ff-bound-menu" ref={within}>
                            <button
                                type="button"
                                className="ff-bound-arrow"
                                aria-haspopup="menu"
                                aria-expanded={open}
                                aria-label={`${label}: from a CSV file`}
                                title="Upload a CSV file: a temperature (K), then a value, a row each"
                                onClick={() => setOpen(!open)}
                            >
                                ▾
                            </button>
                            {open && (
                                <div className="menu" role="menu" aria-label={`${label} from`}>
                                    <div className="menu-top-row">
                                        <button
                                            type="button"
                                            role="menuitem"
                                            className="menu-item"
                                            onClick={() => {
                                                setOpen(false);
                                                file.current?.click();
                                            }}
                                        >
                                            Upload a .csv…
                                        </button>
                                        <MenuHelp
                                            label={`${label} CSV`}
                                            title="Property curve CSV"
                                            bullets={[
                                                "Two columns: temperature in K (strictly increasing), then value in SI.",
                                                "A single header row is skipped automatically.",
                                                "Or use + under the box to add temperature rows by hand.",
                                            ]}
                                        />
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : (
                        <button
                            type="button"
                            className="ff-bound-trash"
                            aria-label={`Take out row ${index + 1} of ${label}`}
                            title="Take this row out"
                            onClick={() => onChange({ ...curve, rows: curve.rows.filter((_, i) => i !== index) })}
                        >
                            ×
                        </button>
                    )}
                </div>
            ))}
            <button
                type="button"
                className="ff-bound-add"
                aria-label={`Add a row to ${label}`}
                title="Add a row: the value then changes with temperature"
                onClick={() => onChange({ ...curve, rows: [...curve.rows, ["", ""]] })}
            >
                +
            </button>
            {problem && <span className="ff-field-problem">{problem}</span>}
            <input
                ref={file}
                type="file"
                accept=".csv,.txt,text/csv"
                hidden
                aria-label={`${label}: a CSV file`}
                onChange={(event) => {
                    const chosen = event.target.files?.[0];
                    event.target.value = "";
                    if (!chosen) {
                        return;
                    }
                    void chosen.text().then((text) => {
                        const read = readCurveCsv(text);
                        if ("problem" in read) {
                            setProblem(`${chosen.name}: ${read.problem}`);
                        } else {
                            setProblem(null);
                            onChange({ file: chosen.name, rows: read.rows.map(([t, v]) => [String(t), String(v)]) });
                        }
                    });
                }}
            />
        </div>
    );
}

type Typed = {
    name: string;
    values: Record<string, string>;
    curves: Record<string, { rows: [string, string][]; file: string }>;
};

function typedOf(kind: Kind, entry: LibraryEntry | null): Typed {
    const values: Typed["values"] = {};
    const curves: Typed["curves"] = {};
    for (const field of FIELDS[kind]) {
        const value = entry?.properties[field.key];
        if (field.curve) {
            const curve = value as Curve | undefined;
            curves[field.key] = curve?.rows.length
                ? { rows: curve.rows.map(([t, v]) => [String(t), String(v)]), file: curve.file }
                : {
                      rows: [["", curve?.value === null || curve?.value === undefined ? "" : String(curve.value)]],
                      file: "",
                  };
        } else {
            values[field.key] = typeof value === "number" ? String(value) : "";
        }
    }
    return { name: entry?.name ?? "", values, curves };
}

/** What's typed, as the server takes it, or null while something's missing or isn't a number. */
function propertiesOf(kind: Kind, typed: Typed): Properties | null {
    const properties: Properties = {};
    const read = (text: string) => (text.trim() === "" ? NaN : Number(text));
    for (const field of FIELDS[kind]) {
        if (field.curve) {
            const rows = typed.curves[field.key]!.rows.map(([t, v]) => [read(t), read(v)] as [number, number]);
            if (rows.length === 1) {
                if (!Number.isFinite(rows[0]![1])) {
                    return null;
                }
                properties[field.key] = { value: rows[0]![1], rows: [], file: "" };
            } else {
                if (!rows.every((row) => row.every(Number.isFinite))) {
                    return null;
                }
                properties[field.key] = { value: null, rows, file: typed.curves[field.key]!.file };
            }
        } else {
            const value = read(typed.values[field.key]!);
            if (field.optional && typed.values[field.key]!.trim() === "") {
                continue; // left out
            }
            if (!Number.isFinite(value)) {
                return null;
            }
            properties[field.key] = value;
        }
    }
    return properties;
}

/** An entry's properties, to read, with Edit; or a new one's (or one being edited), to type, saved only once each is
 * typed. */
export function EntryDialog({
    kind,
    entry,
    draft,
    onSaved,
    onClose,
}: {
    kind: Kind;
    entry: LibraryEntry | null; // null: a new one
    draft?: { name: string; density: number | null }; // what's known of a new one already: a Vault file's material
    onSaved: (saved: LibraryEntry) => void;
    onClose: () => void;
}) {
    const [editing, setEditing] = useState(entry === null);
    const [typed, setTyped] = useState<Typed>(() => {
        const typed = typedOf(kind, entry);
        return draft
            ? {
                  ...typed,
                  name: draft.name,
                  values: { ...typed.values, density: draft.density === null ? "" : number(draft.density) },
              }
            : typed;
    });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const properties = propertiesOf(kind, typed);
    const one = COLUMNS.find((column) => column.kind === kind)!.one;

    async function save() {
        if (!properties || !typed.name.trim()) {
            return;
        }
        setBusy(true);
        try {
            const saved = entry
                ? await fullflow.changeEntry(entry.id, { name: typed.name.trim(), properties })
                : await fullflow.addEntry({ kind, name: typed.name.trim(), properties });
            onSaved(saved);
        } catch (error) {
            setProblem(message(error));
            setBusy(false);
        }
    }

    if (!editing && entry) {
        return (
            <Dialog
                title={entry.name}
                cancel="Close"
                onCancel={onClose}
                help={
                    <MenuHelp
                        label="Library entry"
                        title="Custom library entry"
                        bullets={[
                            "Values are stored in SI and shared across the whole team.",
                            "Click Edit to change properties (or admins can delete from the list).",
                            "Select this entry under Properties > Fluids or Materials to use it.",
                        ]}
                        moreTo="/fullflow/help"
                    />
                }
            >
                <div className="ff-entry-head">
                    <span className="muted">
                        A user-defined {one}
                        {ASSUMED[kind]}
                    </span>
                    <button type="button" className="button-small" onClick={() => setEditing(true)}>
                        Edit
                    </button>
                </div>
                <dl className="ff-entry">
                    {FIELDS[kind].map((field) => {
                        const value = entry.properties[field.key];
                        const curve = field.curve ? (value as Curve) : null;
                        return (
                            <div key={field.key}>
                                <dt>
                                    {field.label}
                                    {field.unit && <span className="muted"> ({field.unit})</span>}
                                </dt>
                                <dd>
                                    {curve
                                        ? curve.rows.length
                                            ? curve.rows.map(([t, v]) => `${number(t)} K: ${number(v)}`).join(", ")
                                            : number(curve.value)
                                        : number(value as number)}
                                </dd>
                            </div>
                        );
                    })}
                </dl>
                <p className="muted ff-small">
                    Changed by {entry.updated_by?.name ?? "someone"}, {new Date(entry.updated_at).toLocaleString()}
                </p>
            </Dialog>
        );
    }
    return (
        <Dialog
            title={entry ? `Edit ${entry.name}` : `A new ${one}${ASSUMED[kind] ?? ""}`}
            confirm="Save"
            busy={busy}
            disabled={!properties || !typed.name.trim()}
            onConfirm={() => void save()}
            onCancel={onClose}
            tall
            help={
                <MenuHelp
                    label={entry ? "Edit library entry" : "New library entry"}
                    title="Define custom properties"
                    bullets={[
                        "All inputs are in SI units; names must be unique and not match FullFlow's built-ins.",
                        "Custom gases are modeled as ideal gases (gamma and molecular weight).",
                        "Liquid viscosity is needed for line friction; bulk modulus for compressible liquids.",
                        "Material Cp and K can be constants or temperature tables (+ or CSV).",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <label className="field">
                <span>Name</span>
                <input value={typed.name} onChange={(event) => setTyped({ ...typed, name: event.target.value })} />
            </label>
            {FIELDS[kind].map((field) =>
                field.curve ? (
                    <CurveField
                        key={field.key}
                        label={field.label}
                        unit={field.unit}
                        curve={typed.curves[field.key]!}
                        onChange={(curve) => setTyped({ ...typed, curves: { ...typed.curves, [field.key]: curve } })}
                    />
                ) : (
                    <label key={field.key} className="field" title={field.optional}>
                        <span>
                            {field.label}
                            {field.unit && <span className="muted"> ({field.unit})</span>}
                            {field.optional && <span className="muted"> · optional, for compressible liquids</span>}
                        </span>
                        <input
                            inputMode="decimal"
                            aria-label={field.unit ? `${field.label} (${field.unit})` : field.label}
                            value={typed.values[field.key]}
                            onChange={(event) =>
                                setTyped({ ...typed, values: { ...typed.values, [field.key]: event.target.value } })
                            }
                        />
                    </label>
                ),
            )}
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}

/** FullFlow's own of a kind, to read, in a table that scrolls. */
function DatabaseDialog({ kind, library, onClose }: { kind: Kind; library: Library; onClose: () => void }) {
    let head: string[];
    let rows: ReactNode[][];
    if (kind === "gas") {
        head = ["Name", "Gamma", "Molecular weight (kg/kmol)"];
        rows = library.database.gases.map((one) => [one.name, number(one.gamma), number(one.molar_mass)]);
    } else if (kind === "liquid") {
        head = ["Name"];
        rows = library.database.liquids.map((one) => [one.label]);
    } else {
        head = ["Name", "Density (kg/m³)", "Ultimate (Pa)", "Yield (Pa)", "Cp (J/(kg·K))", "K (W/(m·K))"];
        rows = library.database.materials.map((one) => [
            one.name,
            number(one.density),
            number(one.ultimate_strength),
            number(one.yield_strength),
            number(one.specific_heat),
            number(one.conductivity),
        ]);
    }
    const label = COLUMNS.find((column) => column.kind === kind)!.label;
    return (
        <Dialog
            title={`FullFlow's ${label.toLowerCase()}`}
            cancel="Close"
            onCancel={onClose}
            tall
            wide
            help={
                <MenuHelp
                    label="FullFlow database"
                    title="Built-in database"
                    bullets={[
                        "Read-only reference properties from FullFlow and ThermoProp.",
                        "Liquids use CoolProp at each node's pressure and temperature.",
                        "Materials show 25 °C values here; corrected Cp notes appear above when used.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            {kind === "liquid" && (
                <p className="muted ff-small">
                    Their properties come from CoolProp, at each node&apos;s pressure and temperature.
                </p>
            )}
            {kind === "material" && (
                <p className="muted ff-small">At room temperature (25 °C); ThermoProp has them over temperature.</p>
            )}
            {kind === "material" &&
                library.database.materials
                    .filter((one) => one.corrected)
                    .map((one) => (
                        <p key={one.name} className="muted ff-small">
                            {one.name}&apos;s Cp isn&apos;t ThermoProp&apos;s, which is far too low: it&apos;s from{" "}
                            {one.corrected}.
                        </p>
                    ))}
            <div className="ff-database">
                <table className="table">
                    <thead>
                        <tr>
                            {head.map((one) => (
                                <th key={one}>{one}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, index) => (
                            <tr key={index}>
                                {row.map((cell, at) => (
                                    <td key={at}>{cell}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Dialog>
    );
}

export function LibraryPage() {
    const [library, setLibrary] = useState<Library | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [open, setOpen] = useState<{ kind: Kind; entry: LibraryEntry | null } | null>(null);
    const [database, setDatabase] = useState<Kind | null>(null);
    const [deleting, setDeleting] = useState<LibraryEntry | null>(null);
    const [busy, setBusy] = useState(false);

    const load = () => fullflow.library().then(setLibrary, (error: unknown) => setProblem(message(error)));
    useEffect(() => {
        void load();
    }, []);

    async function remove(entry: LibraryEntry) {
        setBusy(true);
        try {
            await fullflow.removeEntry(entry.id);
            setDeleting(null);
            await load();
        } catch (error) {
            setProblem(message(error));
            setDeleting(null);
        } finally {
            setBusy(false);
        }
    }

    if (!library) {
        return problem ? <Notice tone="error">{problem}</Notice> : <p className="muted">Loading…</p>;
    }
    return (
        <div className="ff-userdef">
            <h1>User-defined</h1>
            {problem && <Notice tone="error">{problem}</Notice>}
            <div className="ff-userdef-columns">
                {COLUMNS.map((column) => {
                    const entries = library.entries.filter((one) => one.kind === column.kind);
                    const edges = column.kind === "edge";
                    return (
                        <section
                            key={column.kind}
                            className={`ff-userdef-column${edges ? " ff-userdef-off" : ""}`}
                            aria-label={column.label}
                        >
                            <h2>
                                {column.label}
                                {ASSUMED[column.kind]}
                            </h2>
                            <ul>
                                {entries.map((entry) => (
                                    <li key={entry.id}>
                                        <button
                                            type="button"
                                            className="ff-link"
                                            onClick={() => setOpen({ kind: entry.kind, entry })}
                                        >
                                            {entry.name}
                                        </button>
                                        {library.can_delete && (
                                            <button
                                                type="button"
                                                className="ff-userdef-delete"
                                                aria-label={`Delete ${entry.name}`}
                                                title="Delete it, for the whole team"
                                                onClick={() => setDeleting(entry)}
                                            >
                                                ×
                                            </button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                            <button
                                type="button"
                                className="ff-mix-add ff-userdef-add"
                                disabled={edges}
                                title={edges ? "Not yet: edges come later" : `Add a ${column.one}`}
                                onClick={() => !edges && setOpen({ kind: column.kind as Kind, entry: null })}
                            >
                                Add +
                            </button>
                            {!edges && (
                                <button
                                    type="button"
                                    className="ff-link ff-small"
                                    onClick={() => setDatabase(column.kind as Kind)}
                                >
                                    View database
                                </button>
                            )}
                        </section>
                    );
                })}
            </div>
            {open && (
                <EntryDialog
                    key={open.entry ? `${open.entry.id}-${open.entry.updated_at}` : "new"}
                    kind={open.kind}
                    entry={open.entry}
                    onClose={() => setOpen(null)}
                    onSaved={(saved) => {
                        setOpen({ kind: saved.kind, entry: saved });
                        void load();
                    }}
                />
            )}
            {database && <DatabaseDialog kind={database} library={library} onClose={() => setDatabase(null)} />}
            {deleting && (
                <Dialog
                    title={`Delete ${deleting.name}?`}
                    confirm="Delete"
                    danger
                    busy={busy}
                    onConfirm={() => void remove(deleting)}
                    onCancel={() => setDeleting(null)}
                    help={
                        <MenuHelp
                            label="Delete library entry"
                            title="Deleting a shared entry"
                            bullets={[
                                "Removes this custom fluid or material for the entire team.",
                                "Networks still referencing it will flag the missing entry until replaced.",
                            ]}
                        />
                    }
                >
                    <p>It goes for the whole team. Networks that use it show it as missing, to pick another.</p>
                </Dialog>
            )}
        </div>
    );
}
