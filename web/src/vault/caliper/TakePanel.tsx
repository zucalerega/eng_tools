import { useMemo, useState } from "react";
import type { CaliperTaken, CaliperWants } from "../../split";
import type { CaliperModel } from "../api";
import { figures, estimateMass } from "./mass";
import {
    formatArea,
    measureOne,
    measureTwo,
    type Amount,
    type Entity,
    type Measurement,
    type Reading,
} from "./measure";
import { summary } from "./MeasurePanel";
import { walk, type Model, type Node, type Units } from "./model";
import type { Space } from "./space";
import type { Pick } from "./viewer";

// A measurement taken for another app's field (Beside.tsx): what's measured, as MeasurePanel shows it, but each reading
// is a button that fills the field, grayed where it isn't what the field wants. For an area, every face picked is added
// up; for the space inside a part, its inside faces are closed up (space.ts); for a solid's volume, the whole file, or
// the part picked.

/** The field a measurement's for. */
export interface Taking {
    wants: CaliperWants;
    field: string;
    unit: { label: string; scale: number };
    take(taken: CaliperTaken): string | null; // why it can't be, or null
    close(): void;
}

type Top = Omit<CaliperTaken, "what" | "value" | "about" | "sources">;
type Source = CaliperTaken["sources"][number];

const M: Record<Units, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };
const HINTS: Record<CaliperWants, string> = {
    length: "Click an edge, a face, or a corner. Click a second to measure between them; a third starts over.",
    diameter: "Click a round edge or face. Click a second thing to measure between them; a third starts over.",
    area: "Click a face, or several to add them up. Click one again to take it out.",
    volume: "Click a part to take its volume alone.",
    space: "Click every inside face the fluid touches. Section cuts the part open to reach them. Flat open ends are closed for you.",
};

const formatVolume = (m3: number, units: Units) => `${figures(m3 / M[units] ** 3)} ${units}³`;

/** Whether a reading is what a field wants. */
const suits = (wants: CaliperWants, amount: Amount | undefined): amount is Amount =>
    amount !== undefined &&
    amount.mm > 0 &&
    (wants === "length" ? amount.of !== "area" : wants === "diameter" ? amount.of === "length" : false);

/** A node, and those above it. */
function pathTo(model: Model, id: string): Node[] {
    return [...walk(model.nodes)].filter((node) => node.id === id || id.startsWith(`${node.id}/`));
}

/** The files some nodes' shapes and places are from, each at the oldest version any is shown at, with the file itself. */
function sourcesOf(model: Model, ids: Iterable<string>, top: Top, checkedIn = false): Source[] {
    const found = new Map([[top.file, top.version]]);
    for (const node of [...ids].flatMap((id) => pathTo(model, id))) {
        if (node.file) {
            const version = checkedIn
                ? (node.pinned ?? node.file.version)
                : (node.instead?.version ?? node.layout ?? node.file.version);
            found.set(node.file.id, Math.min(version, found.get(node.file.id) ?? version));
        }
    }
    return [...found].map(([file, version]) => ({ file, version }));
}

interface Volume {
    of: string; // "The whole part"
    what: string;
    m3: number;
    estimated: boolean;
    sources: Source[];
}

/** What some nodes' solid bodies fill, from their triangles; or why it isn't known. */
function volumeOf(nodes: Node[]): { m3: number } | { problem: string } {
    const inside = [...walk(nodes)];
    const missing = inside.filter((node) => node.problem !== undefined).length;
    if (missing > 0) {
        return {
            problem: `${missing === 1 ? "A part has" : `${missing} parts have`} no 3D view, so it can't be added up`,
        };
    }
    const bodies = inside.flatMap((node) =>
        (node.shape?.bodies ?? [])
            .filter((body) => body.solid)
            .map((body) => ({
                positions: body.positions,
                indices: body.indices,
                matrix: node.matrix,
                material: null,
                density: 1,
            })),
    );
    const m3 = estimateMass(bodies)?.volume;
    return m3 ? { m3 } : { problem: "It has no solid bodies" };
}

export function TakePanel({
    taking,
    model,
    info,
    top,
    picks,
    hovering,
    selected,
    space,
    units,
    drop,
    clear,
}: {
    taking: Taking;
    model: Model;
    info: CaliperModel | null;
    top: Top;
    picks: Pick[];
    hovering: Entity | null;
    selected: string | null; // the part picked, for its volume
    space: Space | null; // what the faces picked go round
    units: Units;
    drop(pick: Pick): void;
    clear(): void;
}) {
    const { wants, unit } = taking;
    const [problem, setProblem] = useState<string | null>(null);
    const nameOf = (id: string) => pathTo(model, id).at(-1)?.name ?? "";
    // In an assembly, which parts it's of; a part's own bodies go without saying.
    const parts = [...new Set(picks.map((pick) => pick.node))];
    const of =
        info?.kind === "assembly"
            ? ` (${parts.slice(0, 3).map(nameOf).join(", ")}${parts.length > 3 ? ", …" : ""})`
            : "";
    const take = (what: string, value: number, about: boolean, sources: Source[]) =>
        setProblem(taking.take({ ...top, what, value, about, sources }));
    const button = (label: string, value: string, si: number | null, act: () => void) => (
        <button
            type="button"
            key={label}
            className="caliper-take"
            disabled={si === null}
            title={
                si === null
                    ? `Not what ${taking.field} is`
                    : `Fill in ${taking.field}: ${figures(si * unit.scale)} ${unit.label}`.trim()
            }
            onClick={act}
        >
            <span>{label}</span>
            <strong>{value}</strong>
        </button>
    );
    const readings = (measured: Measurement) =>
        measured.readings.map((reading: Reading) => {
            const { amount } = reading;
            const fits = suits(wants, amount);
            const what =
                reading.label === measured.title
                    ? measured.title
                    : `${measured.title}, ${reading.label.replace(/^[A-Z]/, (one) => one.toLowerCase())}`;
            return button(reading.label, reading.value, fits ? amount.mm / 1000 : null, () => {
                if (fits) {
                    take(`${what}${of}`, amount.mm / 1000, amount.about === true, sourcesOf(model, parts, top));
                }
            });
        });

    const [first, second] = picks;
    const measured =
        first && (second ? measureTwo(first.entity, second.entity, units) : measureOne(first.entity, units));
    const faces = picks.flatMap((pick) =>
        pick.entity.kind === "face" ? [{ pick, reading: measureOne(pick.entity, units) }] : [],
    );
    const total = picks.reduce((sum, { entity }) => sum + (entity.kind === "face" ? entity.face.area : 0), 0);
    const aboutArea = faces.some(({ reading }) => reading.readings.some((one) => one.amount?.about));
    return (
        <aside className="caliper-measure caliper-taking" aria-label="Measurements">
            <div className="caliper-measure-head">
                <strong>For {taking.field}</strong>
                {picks.length > 0 && (
                    <button type="button" className="button-small" onClick={clear}>
                        Clear
                    </button>
                )}
            </div>
            {picks.length === 0 && <p className="muted">{HINTS[wants]}</p>}
            {(wants === "length" || wants === "diameter") && measured && (
                <>
                    {second &&
                        picks.map((pick, i) => (
                            <p key={i} className="caliper-picked-line">
                                <span className="caliper-pick-number">{i + 1}</span>
                                {summary(measureOne(pick.entity, units))}
                            </p>
                        ))}
                    <h3>
                        {measured.readings.some((reading) => suits(wants, reading.amount))
                            ? "Click one to use it"
                            : second
                              ? "Nothing here fits"
                              : "Click a second to measure between them"}
                    </h3>
                    {readings(measured)}
                </>
            )}
            {(wants === "area" || wants === "space") && faces.length > 0 && (
                <ul className="caliper-faces">
                    {faces.map(({ pick, reading }, i) => (
                        <li key={i}>
                            <span>{reading.title}</span>
                            <span>{reading.readings.find((one) => one.label === "Area")?.value}</span>
                            <button
                                type="button"
                                aria-label={`Take out face ${i + 1}`}
                                title="Take it out"
                                onClick={() => drop(pick)}
                            >
                                ×
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {wants === "area" &&
                faces.length > 0 &&
                button(
                    faces.length === 1 ? "Use its area" : "Use the total",
                    formatArea(total, units),
                    total / 1e6,
                    () =>
                        take(
                            `${faces.length === 1 ? `${faces[0]!.reading.title}, area` : `${faces.length} faces, total area`}${of}`,
                            total / 1e6,
                            aboutArea,
                            sourcesOf(model, parts, top),
                        ),
                )}
            {space && "problem" in space && <p className="muted">{space.problem}.</p>}
            {space && "mm3" in space && (
                <>
                    {space.caps.length > 0 && (
                        <p>
                            {space.caps.length === 1 ? "1 opening" : `${space.caps.length} openings`} closed flat, in
                            blue. Pick more faces if the space goes on past {space.caps.length === 1 ? "it" : "one"}.
                        </p>
                    )}
                    {button("Use this space", formatVolume(space.mm3 / 1e9, units), space.mm3 / 1e9, () =>
                        take(
                            `space inside ${faces.length === 1 ? "1 face" : `${faces.length} faces`}${
                                space.caps.length > 0
                                    ? `, ${space.caps.length === 1 ? "1 opening" : `${space.caps.length} openings`} closed flat`
                                    : ""
                            }${of}`,
                            space.mm3 / 1e9,
                            space.about,
                            sourcesOf(model, parts, top),
                        ),
                    )}
                    {space.about && <p className="muted">Some of its curved faces are counted as flat facets.</p>}
                </>
            )}
            {wants === "volume" && (
                <Volumes
                    model={model}
                    info={info}
                    top={top}
                    selected={selected}
                    row={(one) =>
                        button(one.of, `${one.estimated ? "≈ " : ""}${formatVolume(one.m3, units)}`, one.m3, () =>
                            take(one.what, one.m3, one.estimated, one.sources),
                        )
                    }
                />
            )}
            {problem && (
                <p className="caliper-take-problem" role="alert">
                    {problem}
                </p>
            )}
            {hovering && (wants === "area" || wants === "space" || picks.length < 2) && (
                <p className="caliper-hovering muted" aria-live="polite">
                    {summary(measureOne(hovering, units))}
                </p>
            )}
        </aside>
    );
}

/** The volumes there are to take: the whole file's (SolidWorks' own, where it gave one), and the part picked's. */
function Volumes({
    model,
    info,
    top,
    selected,
    row,
}: {
    model: Model;
    info: CaliperModel | null;
    top: Top;
    selected: string | null;
    row(volume: Volume): React.ReactNode;
}) {
    const assembly = info?.kind === "assembly";
    const whole = useMemo((): Volume | { problem: string } => {
        const every = [...walk(model.nodes)].map((node) => node.id);
        const named = { of: assembly ? "The whole assembly" : "The whole part", what: "Volume" };
        if (info?.mass && info.mass.volume > 0) {
            // SolidWorks weighed an assembly's parts as they were when it was checked in.
            return { ...named, m3: info.mass.volume, estimated: false, sources: sourcesOf(model, every, top, true) };
        }
        const found = volumeOf(model.nodes);
        return "problem" in found
            ? found
            : { ...named, m3: found.m3, estimated: true, sources: sourcesOf(model, every, top) };
    }, [model, info, top, assembly]);
    const part = useMemo((): Volume | { problem: string } | null => {
        const node = selected === null ? undefined : pathTo(model, selected).at(-1);
        if (!node || [...walk(model.nodes)].filter((one) => one.shape).length < 2) {
            return null; // it's the whole of it
        }
        const found = volumeOf([node]);
        const inside = [...walk([node])].map((one) => one.id);
        return "problem" in found
            ? { problem: `${node.name}: ${found.problem}` }
            : {
                  of: node.name,
                  what: `Volume (${node.name})`,
                  m3: found.m3,
                  estimated: true,
                  sources: sourcesOf(model, inside, top),
              };
    }, [model, selected, top]);
    return (
        <>
            {[whole, part].map((one, i) =>
                one === null ? null : "problem" in one ? (
                    <p key={i} className="muted">
                        {one.problem}.
                    </p>
                ) : (
                    <div key={i}>{row(one)}</div>
                ),
            )}
        </>
    );
}
