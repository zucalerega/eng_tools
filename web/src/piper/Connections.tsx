import {
    CONNECTION_SIZES,
    CONNECTION_TYPES,
    isPortEnd,
    SEXES,
    type Connection,
    type Drawing,
    type FittingChoice,
    type Line,
    type Part,
} from "./drawing";
import { setFitting, setPorts } from "./edit";
import {
    describe,
    endFitting,
    fittingSummary,
    hasConnections,
    isTube,
    junctionFitting,
    LINE_ENDS,
    portConnection,
    portName,
    type LineEnd,
} from "./fittings";
import { kindOf } from "./library/index";
import { partsById } from "./ports";
import type { EditorStore } from "./store";

// The inspector's connections, folded away until they're wanted: what each of a part's ports is, and the fitting at each
// of a line's ends, as worked out, with what can be chosen of it instead.

const KEYS = [
    { key: "type", label: "type", options: CONNECTION_TYPES },
    { key: "size", label: "size", options: CONNECTION_SIZES },
    { key: "sex", label: "sex", options: SEXES },
] as const;

/** What the inspector shows of a line's end: a component's fitting, or its leg of a tee (nothing in a port). */
interface ShownEnd {
    end: LineEnd;
    where: string;
    summary: string;
    inPort: Connection | null;
    tube: Connection;
    nut: boolean;
    reducing: boolean;
}

const SHORT: Record<string, string> = { male: "M", female: "F" };

/** A connection's type, size, and sex, side by side: each blank for `blank`, which says what that means. */
function ConnectionRow({
    name,
    label,
    value,
    blank,
    onChange,
}: {
    name: string; // what it is, for its choices' names
    label: string;
    value: Connection;
    blank: (key: keyof Connection) => string;
    onChange: (key: keyof Connection, value: string) => void;
}) {
    return (
        <div className="piper-connection">
            <span className="piper-connection-name">{label}</span>
            {KEYS.map(({ key, label: what, options }) => (
                <select
                    key={key}
                    aria-label={`${name} ${what}`}
                    value={value[key] ?? ""}
                    onChange={(event) => onChange(key, event.target.value)}
                >
                    <option value="">{blank(key)}</option>
                    {options.map((option) => (
                        <option key={option} value={option}>
                            {key === "sex" ? SHORT[option] : option}
                        </option>
                    ))}
                </select>
            ))}
        </div>
    );
}

const BLANK: Record<keyof Connection, string> = { type: "Type", size: "Size", sex: "M/F" };

/** What each of a part's ports is; with more than one, a row that says them all at once. */
export function PortsSection({ store, part }: { store: EditorStore; part: Part }) {
    if (!hasConnections(part)) {
        return null;
    }
    const ports = kindOf(part.kind).ports(part);
    const set = (ids: string[], key: keyof Connection, value: string) =>
        store.commit(
            setPorts(store.getState().drawing, part.id, ids, key, value),
            undefined,
            `${part.id}:ports-${key}`,
        );
    const found = ports.map((port) => portConnection(part, port.id));
    const all: Connection = {};
    for (const { key } of KEYS) {
        if (found.every((entry) => entry[key] === found[0]![key]) && found[0]![key]) {
            Object.assign(all, { [key]: found[0]![key] });
        }
    }
    const unsaid = found.filter((entry) => !entry.type || !entry.size || !entry.sex).length;
    return (
        <details className="piper-connections">
            <summary>
                Ports <span className="muted">{unsaid > 0 ? `${unsaid} of ${ports.length} not set` : "all set"}</span>
            </summary>
            {ports.length > 1 && (
                <ConnectionRow
                    name="All ports"
                    label="All"
                    value={all}
                    blank={(key) => (found.some((entry) => entry[key]) ? "Mixed" : BLANK[key])}
                    onChange={(key, value) =>
                        set(
                            ports.map((port) => port.id),
                            key,
                            value,
                        )
                    }
                />
            )}
            {ports.map((port) => {
                const name = portName(part, port.id);
                return (
                    <ConnectionRow
                        key={port.id}
                        name={`Port ${name}`}
                        label={name}
                        value={portConnection(part, port.id)}
                        blank={(key) => BLANK[key]}
                        onChange={(key, value) => set([port.id], key, value)}
                    />
                );
            })}
        </details>
    );
}

/** A tee's fitting, as its lines make it: each leg is chosen on its line. */
export function JunctionSection({ drawing, part }: { drawing: Drawing; part: Part }) {
    const tee = junctionFitting(drawing, part);
    if (!tee) {
        return null;
    }
    return (
        <div className="piper-connections-tee">
            <h3 className="piper-subhead">{tee.name}</h3>
            <ul>
                {tee.legs.map((leg) => (
                    <li key={`${leg.line.id}-${leg.end}`}>
                        {describe(leg.tube)}
                        {leg.nut && " + B-nut & sleeve"}
                    </li>
                ))}
            </ul>
            <p className="muted piper-small">
                {tee.reducing && "Reducing: its legs aren't all one size. "}
                Select a line to change its leg.
            </p>
        </div>
    );
}

/** The fittings at a line's ends, each folded to a line that says what it is. */
export function FittingsSection({ store, drawing, line }: { store: EditorStore; drawing: Drawing; line: Line }) {
    if (!isTube(line)) {
        return null;
    }
    const parts = partsById(drawing);
    const ends = LINE_ENDS.flatMap((end): ShownEnd[] => {
        const at = line[end];
        const part = isPortEnd(at) ? parts.get(at.part) : undefined;
        if (!isPortEnd(at) || !part) {
            return [];
        }
        const fitting = endFitting(parts, line, end);
        if (fitting) {
            const where = `${part.tag || kindOf(part.kind).name} · ${portName(part, at.port)}`;
            return [{ ...fitting, end, where, summary: fittingSummary(fitting) }];
        }
        const tee = junctionFitting(drawing, part);
        const leg = tee?.legs.find((entry) => entry.line.id === line.id && entry.end === end);
        if (!tee || !leg) {
            return [];
        }
        const summary = `${describe(leg.tube)}${leg.nut ? " + B-nut & sleeve" : ""}`;
        return [{ end, where: tee.name, summary, inPort: null, tube: leg.tube, nut: leg.nut, reducing: false }];
    });
    if (ends.length === 0) {
        return null;
    }
    const choose = (end: LineEnd, change: (choice: FittingChoice) => FittingChoice | null) =>
        store.commit(
            setFitting(store.getState().drawing, line.id, end, change),
            undefined,
            `${line.id}:fitting-${end}`,
        );
    const side = (end: LineEnd, which: "port" | "tube", key: keyof Connection, value: string) =>
        choose(end, (now) => {
            const connection: Record<string, string> = { ...now[which] };
            if (value) {
                connection[key] = value;
            } else {
                delete connection[key];
            }
            const next: FittingChoice = { ...now, [which]: connection as Connection };
            if (Object.keys(connection).length === 0) {
                delete next[which];
            }
            return next;
        });
    return (
        <div className="piper-fittings">
            <h3 className="piper-subhead">Fittings</h3>
            {ends.map(({ end, where, summary, inPort, tube, nut, reducing }) => {
                const choice = line.fittings?.[end];
                const auto = (connection: Connection) => (key: keyof Connection) => {
                    const value = connection[key];
                    return value ? (key === "sex" ? SHORT[value]! : value) : BLANK[key];
                };
                return (
                    <details key={end} className="piper-connections">
                        <summary>
                            {where}
                            <span className="muted">
                                {summary}
                                {choice && " (set by hand)"}
                            </span>
                        </summary>
                        {reducing && (
                            <p className="piper-warning">Reducing: the port and the tube are different sizes.</p>
                        )}
                        {inPort && (
                            <ConnectionRow
                                name={`${where} port side`}
                                label="Port side"
                                value={choice?.port ?? {}}
                                blank={auto(inPort)}
                                onChange={(key, value) => side(end, "port", key, value)}
                            />
                        )}
                        <ConnectionRow
                            name={`${where} tube side`}
                            label="Tube side"
                            value={choice?.tube ?? {}}
                            blank={auto(tube)}
                            onChange={(key, value) => side(end, "tube", key, value)}
                        />
                        <label className="check">
                            <input
                                type="checkbox"
                                checked={nut}
                                onChange={(event) => choose(end, (now) => ({ ...now, nut: event.target.checked }))}
                            />
                            B-nut &amp; sleeve
                        </label>
                        {choice && (
                            <button type="button" className="button-small" onClick={() => choose(end, () => null)}>
                                Back to automatic
                            </button>
                        )}
                    </details>
                );
            })}
        </div>
    );
}
