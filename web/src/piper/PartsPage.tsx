import { useEffect, useMemo, useState } from "react";
import { ApiError } from "../api";
import { Notice } from "../components";
import { Link } from "../router";
import { piper, type DiagramDetail } from "./api";
import { pageOf, readDocument } from "./drawing";
import { STANDARD_SETUP } from "../diagram/units";
import { UnitMenu } from "../diagram/UnitMenu";
import { upgradeUnits } from "./upgrade";
import { useUnitView, withUnits } from "./unitView";
import { download, fileName } from "./exports";
import { fluidOf } from "./fluids";
import { fittingColumns, fittingsOf, massOfRows, totalsOf, tubingColumns, tubingOf, type ItemRow } from "./lists";
import { massShortOf, showMass, type MassTotal } from "./mass";
import {
    columnsOf,
    csvOf,
    leftOutOf,
    massOfParts,
    PART_CATEGORIES,
    partsOf,
    sortRows,
    type PartsColumn,
    type PartsRow,
    type PartsSort,
} from "./parts";

// A diagram's parts, fittings, and tubing, on a page of their own (the editor's Parts opens it): every part on its pages in one table, sorted
// by any column, and narrowed to one kind of part (valves, instruments...), one fluid, one page, or what has some words
// in it. A tag opens the drawing at its part; what's shown saves as a CSV. It's the drawing as it was last saved, read
// again on coming back to the tab. Fittings and tubing (lists.ts) are listed each, or totalled.

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether a row has every word looked for, in any of its cells. */
const hasWords = (row: PartsRow, words: string[]) => {
    const text = Object.values(row.cells).join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
};

type List = "parts" | "fittings" | "tubing";

const LISTS: { value: List; label: string }[] = [
    { value: "parts", label: "Parts" },
    { value: "fittings", label: "Fittings" },
    { value: "tubing", label: "Tubing" },
];

export function PartsPage({ id }: { id: number }) {
    const [diagram, setDiagram] = useState<DiagramDetail | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [list, setList] = useState<List>("parts");
    const [totals, setTotals] = useState(false); // fittings or tubing: how many of each, rather than each
    const [category, setCategory] = useState("all");
    const [fluid, setFluid] = useState(""); // a fluid's id; "": any
    const [page, setPage] = useState(-1); // which page's; -1: every page's
    const [find, setFind] = useState("");
    const [sort, setSort] = useState<PartsSort>(null);

    useEffect(() => {
        let current = true;
        const load = () =>
            piper.diagram(id).then(
                (found) => current && setDiagram(found),
                (error: unknown) => {
                    if (current) {
                        setProblem(
                            error instanceof ApiError && error.status === 404
                                ? "There's no such diagram: someone may have deleted it for good, or the link is wrong."
                                : message(error),
                        );
                    }
                },
            );
        void load();
        // Back to the tab (from the drawing, say): what's been saved since.
        const back = () => {
            if (document.visibilityState === "visible") {
                void load();
            }
        };
        document.addEventListener("visibilitychange", back);
        window.addEventListener("focus", back);
        return () => {
            current = false;
            document.removeEventListener("visibilitychange", back);
            window.removeEventListener("focus", back);
        };
    }, [id]);

    const saved = useMemo(() => (diagram ? upgradeUnits(readDocument(diagram.drawing)) : null), [diagram]);
    // In the units this viewer set for the diagram (the same ones its drawing's tab shows), else the diagram's own.
    const unitView = useUnitView(id, saved?.units);
    const drawn = useMemo(() => (saved ? withUnits(saved, unitView.setup) : null), [saved, unitView.setup]);
    const all = useMemo(() => {
        if (!drawn) {
            return [];
        }
        return { parts: partsOf, fittings: fittingsOf, tubing: tubingOf }[list](drawn);
    }, [drawn, list]);
    const leftOut = useMemo(() => (drawn ? leftOutOf(drawn) : 0), [drawn]);
    const system = drawn?.units ?? STANDARD_SETUP; // the mass totals' unit
    // What the whole diagram weighs, whatever's narrowed: its parts, its fittings, and its tubing.
    const whole = useMemo(() => {
        if (!drawn) {
            return null;
        }
        return {
            parts: massOfParts(partsOf(drawn)),
            fittings: massOfRows(fittingsOf(drawn)),
            tubing: massOfRows(tubingOf(drawn)),
        };
    }, [drawn]);
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    // Each narrowing but the kind of part's: how many of each kind there are, as the others narrow them.
    const others = all.filter(
        (row) => (!fluid || row.fluids.includes(fluid)) && (page < 0 || row.page === page) && hasWords(row, words),
    );
    const narrowed = others.filter((row) => list !== "parts" || category === "all" || row.category === category);

    if (problem) {
        return <Notice tone="error">{problem}</Notice>;
    }
    if (!diagram || !drawn) {
        return <p className="muted piper-loading">Loading…</p>;
    }
    let columns: PartsColumn[];
    let listed: (PartsRow | ItemRow)[] = narrowed;
    if (list === "parts") {
        columns = columnsOf(drawn, all, narrowed);
    } else if (totals) {
        const counted = totalsOf(narrowed as ItemRow[], list, system);
        columns = counted.columns;
        listed = counted.rows;
    } else {
        columns = (list === "fittings" ? fittingColumns : tubingColumns)(drawn, narrowed as ItemRow[]);
    }
    // As the list has them, until a column's sorted by.
    const shown = sort || list === "parts" ? sortRows(listed, sort) : listed;
    const choose = (next: List) => {
        setList(next);
        setSort(null);
    };
    const noun = list === "parts" ? "part" : list === "fittings" ? "fitting" : "tube";
    const categories = PART_CATEGORIES.map((each) => ({
        ...each,
        count: others.filter((row) => row.category === each.id).length,
    })).filter((each) => all.some((row) => row.category === each.id));
    // What's shown weighs: the kind of part, if one's picked, and everything else that narrows it.
    const shownMass = list === "parts" ? massOfParts(narrowed) : massOfRows(narrowed);
    const massOf = (total: MassTotal) => (total.counted > 0 ? showMass(total.kg, system) : "none set");
    const wholeMass: MassTotal | null = whole && {
        kg: whole.parts.kg + whole.fittings.kg + whole.tubing.kg,
        counted: whole.parts.counted + whole.fittings.counted + whole.tubing.counted,
        unset: whole.parts.unset + whole.fittings.unset + whole.tubing.unset,
        unreadable: whole.parts.unreadable + whole.fittings.unreadable + whole.tubing.unreadable,
    };
    const shownName =
        list === "parts"
            ? category === "all"
                ? "all parts"
                : (PART_CATEGORIES.find((each) => each.id === category)?.name.toLowerCase() ?? "parts")
            : list;
    const fluids = [...new Set(all.flatMap((row) => row.fluids))].map((each) => ({
        id: each,
        label: fluidOf(pageOf(drawn, 0), each)?.label ?? each,
    }));
    const heading = (key: string, label: string) => {
        const on = sort?.key === key;
        return (
            <th key={key} aria-sort={on ? (sort.descending ? "descending" : "ascending") : undefined}>
                <button
                    type="button"
                    className="sort-button"
                    onClick={() =>
                        setSort(on ? (sort.descending ? null : { key, descending: true }) : { key, descending: false })
                    }
                >
                    {label}
                </button>
            </th>
        );
    };

    // The column that opens the drawing, and at which part: a fitting's or a tube's, at one it's on.
    const linked = list === "fittings" ? "what" : "tag";
    const opens = (row: PartsRow | ItemRow) => ("at" in row ? (totals ? "" : row.at) : row.id);

    return (
        <section className="piper-parts-page">
            <div className="page-head">
                <div className="page-title">
                    <nav className="breadcrumbs" aria-label="Where">
                        <Link to="/piper">Diagrams</Link>
                        {diagram.folder && (
                            <span>
                                <span className="separator" aria-hidden="true">
                                    /
                                </span>
                                <Link to={diagram.folder_id ? `/piper/folders/${diagram.folder_id}` : "/piper"}>
                                    {diagram.folder}
                                </Link>
                            </span>
                        )}
                        <span>
                            <span className="separator" aria-hidden="true">
                                /
                            </span>
                            <Link to={`/piper/diagrams/${id}`}>{diagram.name}</Link>
                        </span>
                    </nav>
                    <h1>{LISTS.find((each) => each.value === list)!.label}</h1>
                </div>
                <div className="page-actions">
                    <UnitMenu
                        setup={unitView.setup}
                        saved={saved?.units ?? STANDARD_SETUP}
                        canSave={false}
                        onChoose={unitView.choose}
                        onSave={() => undefined}
                        onReset={unitView.reset}
                    />
                    <Link to={`/piper/diagrams/${id}`} className="button">
                        Open the drawing
                    </Link>
                    <button
                        type="button"
                        disabled={shown.length === 0}
                        onClick={() =>
                            download(
                                fileName(
                                    `${diagram.name} ${list}${list !== "parts" && totals ? " totals" : ""}`,
                                    "csv",
                                ),
                                // A byte-order mark first, so Excel reads it as UTF-8 (µm, Ø).
                                new Blob(["﻿", csvOf(columns, shown)], { type: "text/csv" }),
                            )
                        }
                    >
                        Save as CSV
                    </button>
                </div>
            </div>
            <div className="piper-parts-lists" role="tablist" aria-label="Lists">
                {LISTS.map((each) => (
                    <button
                        key={each.value}
                        type="button"
                        role="tab"
                        aria-selected={list === each.value}
                        onClick={() => choose(each.value)}
                    >
                        {each.label}
                    </button>
                ))}
            </div>
            <p className="muted piper-lead">
                {LEADS[list]} Click a column to sort by it (again to turn it around). <em>Save as CSV</em> saves
                what&apos;s shown, as it&apos;s sorted.
                {list === "parts" && leftOut > 0 && ` ${leftOutSaid(leftOut)}`}
            </p>
            <div className="piper-parts-filters">
                {list !== "parts" && (
                    <div className="piper-parts-kinds" role="group" aria-label="View">
                        <button
                            type="button"
                            aria-pressed={!totals}
                            onClick={() => {
                                setTotals(false);
                                setSort(null);
                            }}
                        >
                            Each <span className="muted">{narrowed.length}</span>
                        </button>
                        <button
                            type="button"
                            aria-pressed={totals}
                            onClick={() => {
                                setTotals(true);
                                setSort(null);
                            }}
                        >
                            Totals
                        </button>
                    </div>
                )}
                {list === "parts" && (
                    <div className="piper-parts-kinds" role="group" aria-label="Show">
                        <button type="button" aria-pressed={category === "all"} onClick={() => setCategory("all")}>
                            All <span className="muted">{others.length}</span>
                        </button>
                        {categories.map((each) => (
                            <button
                                key={each.id}
                                type="button"
                                aria-pressed={category === each.id}
                                onClick={() => setCategory(each.id)}
                            >
                                {each.name} <span className="muted">{each.count}</span>
                            </button>
                        ))}
                    </div>
                )}
                {fluids.length > 0 && (
                    <label className="piper-parts-filter">
                        Fluid
                        <select value={fluid} onChange={(event) => setFluid(event.target.value)}>
                            <option value="">Any</option>
                            {fluids.map((each) => (
                                <option key={each.id} value={each.id}>
                                    {each.label}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                {drawn.pages.length > 1 && (
                    <label className="piper-parts-filter">
                        Page
                        <select value={page} onChange={(event) => setPage(Number(event.target.value))}>
                            <option value={-1}>Every page</option>
                            {drawn.pages.map((each, index) => (
                                <option key={each.id} value={index}>
                                    {each.name}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                <input
                    type="search"
                    className="piper-parts-find"
                    aria-label={`Find ${noun}s`}
                    placeholder={list === "parts" ? "Find a tag, a model, a size…" : "Find a size, a type, a tag…"}
                    value={find}
                    onChange={(event) => setFind(event.target.value)}
                />
            </div>
            {all.length > 0 && wholeMass && (
                <div className="piper-parts-mass" aria-label="Mass">
                    <p>
                        <strong>Mass of {shownName}</strong>: {massOf(shownMass)}
                        {shownMass.counted > 0 && massShortOf(shownMass) && (
                            <span className="muted"> {massShortOf(shownMass)}</span>
                        )}
                    </p>
                    <p>
                        <strong>Whole diagram</strong>: {massOf(wholeMass)}
                        <span className="muted">
                            {" "}
                            (parts {massOf(whole!.parts)}, fittings {massOf(whole!.fittings)}, tubing{" "}
                            {massOf(whole!.tubing)})
                        </span>
                        {wholeMass.unset + wholeMass.unreadable > 0 && (
                            <span className="muted">
                                {" "}
                                · {wholeMass.unset + wholeMass.unreadable} of{" "}
                                {wholeMass.counted + wholeMass.unset + wholeMass.unreadable} have no mass set
                            </span>
                        )}
                    </p>
                </div>
            )}
            {all.length === 0 && list !== "parts" ? (
                <p className="muted">
                    No {noun}s on the drawing yet: {EMPTY[list]}
                </p>
            ) : all.length === 0 ? (
                <p className="muted">
                    Nothing on the drawing yet. <Link to={`/piper/diagrams/${id}`}>Open the drawing</Link> to place
                    parts from its library; they&apos;re listed here once it&apos;s saved.
                </p>
            ) : shown.length === 0 ? (
                <p className="muted">No {noun} is all of that. Show all of them, or another fluid or page.</p>
            ) : (
                <div className="table-scroll">
                    <table
                        className="table piper-parts-table"
                        aria-label={LISTS.find((each) => each.value === list)!.label}
                    >
                        <thead>
                            <tr>{columns.map((column) => heading(column.key, column.label))}</tr>
                        </thead>
                        <tbody>
                            {shown.map((row) => (
                                <tr key={row.id}>
                                    {columns.map((column) =>
                                        column.key === linked && opens(row) ? (
                                            <td key={column.key}>
                                                <Link
                                                    to={`/piper/diagrams/${id}?part=${encodeURIComponent(opens(row))}`}
                                                    className="piper-parts-tag"
                                                    title="Open the drawing at it"
                                                >
                                                    {row.cells[column.key] || "Untagged"}
                                                </Link>
                                            </td>
                                        ) : (
                                            <td key={column.key}>{row.cells[column.key]}</td>
                                        ),
                                    )}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

const LEADS: Record<List, string> = {
    parts: "Every part on the diagram's pages, with what it is, the fluids on it, and its specs. A tag opens the drawing at it.",
    fittings:
        "Every fitting on the diagram's pages: adapters, B-nuts and sleeves, tees, flanges, caps, and reducers. A fitting's name opens the drawing where it is; Totals counts those that are the same, material and all.",
    tubing: "Every pipe, tube, flex hose, and pneumatic line on the diagram's pages. A tag opens the drawing at an end of it; Totals counts those that are the same, with their length together.",
};

const EMPTY = {
    fittings: "they appear where tubes are drawn to parts.",
    tubing: "draw lines between parts.",
};

/** What the parts page says of the parts left out of it: copies of parts drawn on another page too. */
const leftOutSaid = (count: number): string =>
    count === 1
        ? "1 part is left out: a copy of one drawn on another page too, taken out of the list in the drawing."
        : `${count} parts are left out: copies of ones drawn on another page too, taken out of the list in the drawing.`;
