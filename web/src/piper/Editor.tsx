import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../api";
import { Dialog, Notice } from "../components";
import { FolderChooser, type BrowseFolder, type BrowseItem } from "../FolderBrowser";
import { formatTime } from "../format";
import { navigate, usePathname, useSearch } from "../router";
import { useSession } from "../session";
import { PIPER_DRAG, type PiperSent } from "../split";
import { piper, type Diagram, type DiagramFolder, type RevisionDetail, type Scheme } from "./api";
import { monochrome } from "./fluids";
import { Canvas } from "./Canvas";
import { usePalette, withStates } from "./colors";
import { commandsOf, useEditorKeys } from "./commands";
import { DiagramView } from "./DiagramView";
import { useEditLock } from "./editing";
import { useFullflowUses } from "./fullflowUses";
import { pageOf, readDocument, STANDARD_SIM_UNITS, type Document, type Drawing, type Point } from "./drawing";
import { addPart, drawingBox, updatePart, withPicture } from "./edit";
import { download, fileName, legendBeside, pngOf, printDrawing, svgOf } from "./exports";
import { fittingsList, tubingList } from "./lists";
import { partsList } from "./parts";
import { HistoryPanel } from "./History";
import { Inspector } from "./Inspector";
import { LibraryPanel } from "./LibraryPanel";
import { kindOf, presetOf } from "./library/index";
import type { DiagramMeta } from "./library/kinds";
import { useSaving } from "./saving";
import { EditorStore, useEditor } from "./store";
import { channelNames, findChannel, plotLink, type Samples } from "./testdata";
import { legendSheet, PAPERS, pdfOfPages, type Sheet } from "./pdf";
import { TestPanel } from "./TestPanel";
import { Toolbar, type ExportKind, type Panel, type PictureKind } from "./Toolbar";
import { UnitMenu } from "../diagram/UnitMenu";
import { upgradeUnits, unreadValues } from "./upgrade";
import { isCustomary, STANDARD_SETUP } from "../diagram/units";
import { useUnitView, withUnits } from "./unitView";
import { findInDocument } from "./find";
import { PageTabs } from "./PageTabs";
import { readers, useTest } from "./useTest";
import { simApi, type Catalog } from "./sim/api";
import { simLive } from "./sim/live";
import { buildModel } from "./sim/model";
import { NO_SIM, SimPanel, type SimState } from "./sim/SimPanel";
import type { LiveValue } from "./DiagramView";

// A diagram's page: the editor, the whole window under the top bar. The drawing's in the middle, the inspector on the
// right, and under them, when they're open, the test the drawing's read against and its history. A test and the time on
// its timeline are in the address (?test=5&t=12.5), so a link opens the same moment, and this browser keeps them for the
// diagram, so it opens to them again until the test's panel is closed. Its pages are tabs under the
// drawing; the drawing is the page being worked on. It opens to be looked at: Edit makes it yours to change, with the
// library on the left, until you're done (editing.ts). A diagram just made opens to edit (?edit=1). Simulation mode
// (?sim=1, for admins while it's tried out) shows what the P&ID is as a model, run against the test: its settings on
// each part in the inspector, and its panel in place of Test data's.

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The editor beside FullFlow's network (split.ts): its parts sent across, by a drag or Add to FullFlow; its saves
 * said, so FullFlow reads it again; and closed. Beside it, the address is FullFlow's: a test or Simulation mode isn't
 * read from it, nor kept in it. */
export interface Beside {
    onSend: (ids: string[]) => void;
    onSaved: () => void;
    onClose: () => void;
}

export function EditorPage({ id, beside }: { id: number; beside?: Beside }) {
    const [diagram, setDiagram] = useState<Diagram | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [panel, setPanel] = useState<Panel | null>(null);
    const [looking, setLooking] = useState<RevisionDetail | null>(null);
    const [renaming, setRenaming] = useState(false);
    const [pdfing, setPdfing] = useState(false);
    const [picturing, setPicturing] = useState<PictureKind | null>(null); // an image or a print: with a legend?
    const [notice, setNotice] = useState<string | null>(null);
    const [schemes, setSchemes] = useState<Scheme[] | null>(null);
    const [takingOver, setTakingOver] = useState(false);
    const { me } = useSession();
    const used = useFullflowUses(id); // parts FullFlow networks were made of
    const store = useMemo(() => {
        const made = new EditorStore();
        made.setReadOnly(true); // until it's yours to edit
        return made;
    }, []);
    const commands = useMemo(() => commandsOf(store), [store]);
    const drawing = useEditor(store, (state) => state.drawing);
    const page = useEditor(store, (state) => state.page);
    const pageCount = useEditor(store, (state) => state.document.pages.length);
    // A revision looked at: all its pages, and which of them is shown.
    const lookedAt = useMemo(() => (looking ? upgradeUnits(readDocument(looking.drawing)) : null), [looking]);
    const [lookPage, setLookPage] = useState(0);
    const palette = withStates(usePalette(), drawing);
    const saving = useSaving(store, diagram, setDiagram);
    const lock = useEditLock(diagram, saving, setDiagram);
    // Beside FullFlow: each save said, so FullFlow marks what changed (not the version it opened at).
    const savedVersion = useRef<number | null>(null);
    useEffect(() => {
        if (!diagram) {
            return;
        }
        if (savedVersion.current !== null && savedVersion.current !== diagram.version) {
            beside?.onSaved();
        }
        savedVersion.current = diagram.version;
    }, [diagram?.version]);
    const fitted = useRef(false);
    const opened = useRef(false); // asked to edit it as it opened (?edit), and did
    const pathname = usePathname();
    const searched = useSearch();
    const search = new URLSearchParams(beside ? "" : searched);
    const testParam = Number(search.get("test"));
    const testId = Number.isInteger(testParam) && testParam > 0 ? testParam : null;
    const finding = search.get("find");
    const showing = search.get("part"); // a part's id: opened from its tag on the parts page
    const toEdit = search.has("edit");
    const [time, setTime] = useState(() => Number(search.get("t")) || 0);
    const { reading, problem: testProblem } = useTest(drawing, testId, time);
    const canSimulate = me?.is_admin === true;
    const simulating = canSimulate && search.get("sim") === "1";
    const pages = useEditor(store, (state) => state.document); // all its pages: the model is all of them
    // The units this viewer sees it in: the diagram's, or ones they've set for themselves; exports follow them.
    const savedUnits = useEditor(store, (state) => state.document.units);
    const unitView = useUnitView(id, savedUnits);
    useEffect(() => store.setViewUnits(unitView.own), [store, unitView.own]);
    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [catalogProblem, setCatalogProblem] = useState<string | null>(null);
    // What Simulation mode's panel has (its settings, a run going, what it found), kept while the diagram's open.
    const [sim, setSim] = useState<SimState>(NO_SIM);
    const built = useMemo(
        () =>
            simulating && catalog
                ? buildModel(withUnits(pages, unitView.setup), catalog, reading?.detail ?? null)
                : null,
        [simulating, catalog, pages, reading?.detail, unitView.setup],
    );

    useEffect(() => {
        let current = true;
        piper.diagram(id).then(
            (found) => {
                if (current) {
                    const opened = upgradeUnits(readDocument(found.drawing));
                    store.load(opened);
                    setDiagram(found);
                    // Values written before units that aren't numbers stay as written, marked, to be fixed.
                    const unread = unreadValues(opened);
                    if (unread.length > 0) {
                        const first = unread[0]!;
                        setNotice(
                            `${unread.length} value${unread.length === 1 ? "" : "s"} written before values had units ` +
                                `couldn't be read as numbers (${first.tag || "a part"}'s ${first.label.toLowerCase()}, "${first.text}"` +
                                `${unread.length > 1 ? ", and more" : ""}). They're shown as written, marked in the inspector: type a number to replace each.`,
                        );
                    }
                }
            },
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
        return () => {
            current = false;
        };
    }, [id, store]);

    // The team's color schemes, for the diagram's panel to take one's colors from.
    useEffect(() => {
        piper.schemes().then(setSchemes, () => setSchemes([]));
    }, []);

    // The parts a model can have (Yorg's), once Simulation mode first wants them.
    useEffect(() => {
        if (simulating && !catalog) {
            simApi.catalog().then(setCatalog, (error: unknown) => setCatalogProblem(message(error)));
        }
    }, [simulating, catalog]);

    // Opened at the whole drawing, once the canvas has its size.
    useEffect(() => {
        if (diagram && !fitted.current) {
            fitted.current = true;
            commands.fit();
            // Opened from a search (the diagrams' list): at what it found, on whichever page. From the parts page: at
            // the part whose tag was clicked.
            const { document: opened } = store.getState();
            const first = finding ? findInDocument(opened, finding)[0] : undefined;
            const onPage = showing
                ? opened.pages.findIndex((each) => each.parts.some((part) => part.id === showing))
                : -1;
            if (onPage >= 0) {
                commands.goTo(onPage, [showing!]);
            } else if (first) {
                commands.goTo(first.page, [first.id]);
            }
        }
    }, [diagram, commands, store, finding, showing]);

    // Made just now (or a copy of yours): opened to edit, and the address left as a link to look at it.
    useEffect(() => {
        if (diagram && toEdit && !opened.current && !beside) {
            opened.current = true;
            void lock.start();
            const query = new URLSearchParams(window.location.search);
            query.delete("edit");
            const text = query.toString();
            navigate(`${pathname}${text ? `?${text}` : ""}`, { replace: true });
        }
    }, [diagram, toEdit]);

    // Saving refused: someone else is editing it now. It's only looked at here, and its banner asks what becomes of
    // the changes that weren't saved. As the refusal's shown, not after: the page never says it's someone else's
    // without saying whose at the top too.
    useLayoutEffect(() => {
        if (saving.status === "locked") {
            lock.lose(saving.locked, false);
        }
    }, [saving.status]);

    // A link to a test opens its panel; the test's start, if the time's not in it.
    useEffect(() => {
        if (testId !== null) {
            setPanel((now) => now ?? "test");
        }
    }, [testId]);

    // Opened again without a test in its address (from the diagrams' list, say): the test it was last read against
    // here, at the time it was at. One in its address, a link's, is kept for next time instead.
    useEffect(() => {
        if (beside) {
            return;
        }
        if (testId !== null) {
            keepTest(id, testId, time);
        } else if (!new URLSearchParams(window.location.search).has("test")) {
            const kept = keptTest(id);
            if (kept) {
                setTime(kept.at);
                address(kept.test, kept.at);
            }
        }
    }, [id, testId]);
    useEffect(() => {
        const detail = reading?.detail;
        if (detail && detail.t_min !== null && detail.t_max !== null && (time < detail.t_min || time > detail.t_max)) {
            setTime(detail.t_min);
        }
        // Only when a test arrives: the timeline keeps the time in it after that.
    }, [reading?.detail]);

    // The drawing as it is (not a revision, nor deleted): to look at, and, while it's yours, to change.
    const live = diagram !== null && !diagram.deleted_at && looking === null;
    const editing = live && lock.mine && saving.status !== "locked";
    // The drawing takes changes exactly while the page says it's being edited: set as the page shows it, not after,
    // so there's no moment of Done editing on a drawing that won't take a part, a line, or a picture.
    useLayoutEffect(() => store.setReadOnly(!editing), [store, editing]);
    useEditorKeys(store, commands, live && !renaming && !takingOver);

    if (problem) {
        return <Notice tone="error">{problem}</Notice>;
    }
    if (!diagram) {
        return <p className="muted piper-loading">Loading…</p>;
    }

    const meta: DiagramMeta = {
        name: diagram.name,
        revision: revisionLabel(diagram, diagram.revision, latestRelease(diagram)),
        savedAt: diagram.updated_at,
        by: diagram.created_by?.name ?? "",
        sheet: sheetLabel(lookedAt ? lookPage : page, lookedAt?.pages.length ?? pageCount),
    };
    // What's shown: the page worked on, or the revision's looked at.
    const shownPage = lookedAt ? Math.min(lookPage, lookedAt.pages.length - 1) : page;
    const whole = (): Document => withUnits(lookedAt ?? store.getState().document, unitView.setup);

    /** Simulation mode on, or off: kept in the address, as the test is. */
    function simulate(on: boolean) {
        const query = new URLSearchParams(window.location.search);
        if (on) {
            query.set("sim", "1");
            setPanel((now) => (now === "test" ? null : now)); // its panel has the test
        } else {
            query.delete("sim");
        }
        const text = query.toString();
        navigate(`${pathname}${text ? `?${text}` : ""}`, { replace: true });
    }

    /** The test and the time in the address, and kept by this browser for the next time it's opened (null: neither). */
    function address(test: number | null, at: number | null) {
        if (beside) {
            return; // the address is FullFlow's
        }
        keepTest(id, test, at === null ? null : Math.round(at * 1000) / 1000);
        const query = new URLSearchParams(window.location.search);
        if (test === null) {
            query.delete("test");
            query.delete("t");
        } else {
            query.set("test", String(test));
            if (at === null) {
                query.delete("t");
            } else {
                query.set("t", String(Math.round(at * 1000) / 1000));
            }
        }
        const text = query.toString();
        navigate(`${pathname}${text ? `?${text}` : ""}`, { replace: true });
    }

    async function plot(channels: string[]) {
        if (testId === null || channels.length === 0) {
            return;
        }
        window.open(await plotLink(testId, channels), "_blank", "noopener");
    }

    async function exportAs(as: ExportKind) {
        try {
            if (as === "pdf") {
                setPdfing(true); // which paper, first
            } else if (as !== "csv" && as !== "fittings" && as !== "tubing") {
                setPicturing(as); // with a legend or not, first
            } else {
                // The list's, of all its pages. A byte-order mark first, so Excel reads it as UTF-8 (µm, Ø).
                const list = as === "csv" ? "parts" : as;
                const text = { csv: partsList, fittings: fittingsList, tubing: tubingList }[as](whole());
                download(fileName(`${diagram!.name} ${list}`, "csv"), new Blob(["﻿", text], { type: "text/csv" }));
            }
        } catch (error) {
            setNotice(`The export didn't work: ${message(error)}`);
        }
    }

    /** A picture of the page shown (named for it, if there's more than one), with its legend beside it, or not. */
    async function picture(as: PictureKind, legend: boolean) {
        const document = whole();
        const shown = pageOf(document, shownPage);
        const named = document.pages.length > 1 ? `${diagram!.name} ${document.pages[shownPage]!.name}` : diagram!.name;
        if (as === "svg") {
            const { svg } = await svgOf(shown, meta, piper.imageBytes, legend ? legendBeside(shown) : null);
            download(fileName(named, "svg"), new Blob([svg], { type: "image/svg+xml" }));
        } else if (as === "png") {
            download(fileName(named, "png"), await pngOf(shown, meta, legend));
        } else {
            await printDrawing(shown, meta, legend);
        }
    }

    /** A library entry double-clicked: placed in the middle of what's in view. */
    function placeInView(presetId: string) {
        const preset = presetOf(presetId);
        const { view, size, drawing: now } = store.getState();
        if (preset) {
            const at = { x: view.x + size.width / view.zoom / 2, y: view.y + size.height / view.zoom / 2 };
            const added = addPart(now, preset, at);
            store.commit(added.drawing, [added.id]);
        }
    }

    /** A part double-clicked: its tag (or its words) to type; or, an off-page connector that goes somewhere, there. */
    function edit(partId: string) {
        const { drawing: now, document: saved } = store.getState();
        const part = now.parts.find((entry) => entry.id === partId);
        const target = part?.kind === "offpage" ? saved.pages.findIndex((page) => page.id === part.props.page) : -1;
        if (part && target >= 0) {
            commands.goTo(target, part.props.part ? [part.props.part] : []);
            return;
        }
        store.select([partId]);
        const field = part && kindOf(part.kind).text ? "text" : "tag";
        setTimeout(() => {
            const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
                `.piper-inspector [data-piper-field="${field}"]`,
            );
            input?.focus();
            input?.select();
        });
    }

    /** A file dropped on the drawing: added to Piper, and a picture of it put where it was let go. */
    async function dropPicture(file: File, at: Point) {
        try {
            const image = await piper.addImage(file);
            const added = addPart(store.getState().drawing, presetOf("picture")!, at);
            store.commit(
                updatePart(added.drawing, added.id, (part) => withPicture(part, image)),
                [added.id],
            );
        } catch (error) {
            setNotice(`${file.name} isn't on the drawing: ${message(error)}`);
        }
    }

    /** What's here, kept as a diagram of its own (beside the one it was opened from), to go on editing. */
    async function saveMineAsNew() {
        try {
            const copy = await piper.create({
                name: `${diagram!.name} (my changes)`,
                folder_id: diagram!.folder_id ?? null,
                description: diagram!.description,
                drawing: store.getState().document,
            });
            navigate(`/piper/diagrams/${copy.id}?edit=1`);
        } catch (error) {
            setNotice(`Yours isn't saved as a new diagram: ${message(error)}`);
        }
    }

    async function restoreRevision(number: number) {
        const restored = await piper.restoreRevision(diagram!.id, number, diagram!.version);
        setLooking(null);
        saving.adopt(restored);
        setNotice(`Revision ${number} is the drawing again, as revision ${restored.revision}.`);
    }

    // What the drawing shows of the test at the time shown, and in Simulation mode, of the model's run beside it: an
    // instrument's measured value then in the model's units too, to compare.
    const modeled = simulating && sim.shown ? simLive(sim.shown, time, reading) : null;
    const values: Map<string, LiveValue> | null = modeled
        ? new Map(
              [...new Set([...(reading?.live.keys() ?? []), ...modeled.keys()])].map((id) => {
                  const tested = reading?.live.get(id) ?? { text: "", state: null, missing: false };
                  const run = modeled.get(id);
                  return [id, run ? { ...tested, text: run.measured ?? tested.text, model: run.model } : tested];
              }),
          )
        : (reading?.live ?? null);

    const linked = reading
        ? [
              ...new Set(
                  readers(drawing)
                      .flatMap((part) => channelNames(part).map((name) => findChannel(reading.detail, name)?.name))
                      .filter((name) => name !== undefined),
              ),
          ]
        : [];

    return (
        <div className={`piper-editor${beside ? " piper-beside" : ""}`}>
            {beside && <BesideBar diagram={id} store={store} beside={beside} />}
            <Toolbar
                diagram={diagram}
                store={store}
                commands={commands}
                status={saving.status}
                problem={saving.problem}
                edit={lock}
                me={me}
                panel={panel}
                onPanel={(next) => {
                    setPanel(next);
                    if (next !== "history") {
                        setLooking(null);
                    }
                }}
                onRename={() => setRenaming(true)}
                onTakeOver={() => setTakingOver(true)}
                onExport={(as) => void exportAs(as)}
                simulating={simulating}
                onSimulate={canSimulate && !beside ? simulate : null}
                units={
                    <UnitMenu
                        setup={unitView.setup}
                        saved={savedUnits ?? STANDARD_SETUP}
                        canSave={lock.mine && !lookedAt}
                        onChoose={unitView.choose}
                        onSave={(setup) => {
                            const now = store.getState().document;
                            store.commitDocument({
                                ...now,
                                units: setup,
                                // What a simulation's server is told it's shown in follows: US customary, or SI.
                                sim: { ...(now.sim ?? STANDARD_SIM_UNITS), units: isCustomary(setup) ? "us" : "si" },
                            });
                        }}
                        onReset={unitView.reset}
                    />
                }
            />
            {saving.status === "changed" && saving.changed && (
                <div className="piper-banner" role="alert">
                    <span>
                        {saving.changed.updated_by && saving.changed.updated_by.id === me?.id
                            ? "You saved this diagram in another window at "
                            : `${saving.changed.updated_by?.name ?? "Someone"} saved this diagram at `}
                        {formatTime(saving.changed.updated_at)}, after it was opened here. Your changes since aren't
                        saved yet.
                    </span>
                    <button
                        type="button"
                        className="button-small button-primary"
                        onClick={() => void saving.keepMine()}
                    >
                        Keep mine
                    </button>
                    <button type="button" className="button-small" onClick={() => void saveMineAsNew()}>
                        Save mine as a new diagram
                    </button>
                    <button
                        type="button"
                        className="button-small"
                        onClick={() =>
                            saving.loadTheirs().catch((error: unknown) => {
                                setNotice(`Theirs didn't load: ${message(error)}`);
                            })
                        }
                    >
                        Load theirs
                    </button>
                </div>
            )}
            {saving.status === "locked" && (
                <div className="piper-banner" role="alert">
                    <span>
                        {saving.locked?.by.name ?? "Someone else"} is editing this diagram now
                        {saving.locked ? ` (since ${formatTime(saving.locked.since)})` : ""}, so your changes since your
                        last save aren't saved.
                    </span>
                    <button type="button" className="button-small button-primary" onClick={() => void saveMineAsNew()}>
                        Save mine as a new diagram
                    </button>
                    <button
                        type="button"
                        className="button-small"
                        onClick={() =>
                            saving.loadTheirs().catch((error: unknown) => {
                                setNotice(`Theirs didn't load: ${message(error)}`);
                            })
                        }
                    >
                        Load theirs
                    </button>
                </div>
            )}
            {lock.taken && saving.status !== "locked" && (
                <div className="piper-banner piper-banner-info" role="status">
                    <span>
                        {lock.taken.by.name} is editing this diagram now, so it's only looked at here. Everything you
                        changed was saved.
                    </span>
                    <button type="button" className="piper-close" aria-label="Dismiss" onClick={lock.dismiss}>
                        ×
                    </button>
                </div>
            )}
            {lock.problem && (
                <div className="piper-banner piper-banner-info" role="alert">
                    <span>{lock.problem}</span>
                    <button type="button" className="piper-close" aria-label="Dismiss" onClick={lock.dismiss}>
                        ×
                    </button>
                </div>
            )}
            {diagram.deleted_at && (
                <div className="piper-banner" role="alert">
                    <span>This diagram is deleted: it can be looked at, but not changed.</span>
                    {diagram.can_delete && (
                        <button
                            type="button"
                            className="button-small button-primary"
                            onClick={async () => {
                                try {
                                    setDiagram(await piper.restore(diagram.id));
                                    saving.resume();
                                } catch (error) {
                                    setNotice(`It isn't restored: ${message(error)}`);
                                }
                            }}
                        >
                            Restore it
                        </button>
                    )}
                </div>
            )}
            {notice && (
                <div className="piper-banner piper-banner-info" role="status">
                    <span>{notice}</span>
                    <button type="button" className="piper-close" aria-label="Dismiss" onClick={() => setNotice(null)}>
                        ×
                    </button>
                </div>
            )}
            <div className="piper-body">
                {editing && <LibraryPanel store={store} palette={palette} onPlace={placeInView} />}
                <div className="piper-stage">
                    {live ? (
                        <Canvas
                            store={store}
                            commands={commands}
                            palette={palette}
                            meta={meta}
                            live={values}
                            used={used}
                            onEdit={edit}
                            onPicture={(file, at) => void dropPicture(file, at)}
                        />
                    ) : (
                        <StillDrawing
                            drawing={lookedAt ? pageOf(lookedAt, shownPage, unitView.setup) : drawing}
                            meta={meta}
                        />
                    )}
                    {looking && (
                        <div className="piper-banner piper-looking" role="status">
                            <span>
                                Revision {looking.number}
                                {looking.released ? `, Rev ${looking.released}, released` : ""}
                                {looking.note ? ` (${looking.note})` : ""}, by {looking.author?.name ?? "someone"},{" "}
                                {formatTime(looking.saved_at)}
                            </span>
                            <button type="button" className="button-small" onClick={() => setLooking(null)}>
                                Back to the drawing
                            </button>
                        </div>
                    )}
                    {live && drawing.parts.length === 0 && <EmptyHint editing={editing} />}
                    {(pageCount > 1 || editing || (lookedAt?.pages.length ?? 0) > 1) && (
                        <PageTabs
                            store={store}
                            commands={commands}
                            editing={editing}
                            looking={lookedAt && { pages: lookedAt.pages, at: shownPage, onGo: setLookPage }}
                        />
                    )}
                </div>
                {live && (
                    <Inspector
                        store={store}
                        commands={commands}
                        palette={palette}
                        test={reading}
                        onPlot={(channels) => void plot(channels)}
                        schemes={schemes}
                        sim={simulating && catalog && built ? { catalog, built, test: reading?.detail ?? null } : null}
                    />
                )}
                {panel === "history" && (
                    <HistoryPanel
                        diagram={diagram}
                        looking={looking?.number ?? null}
                        onLook={(revision) => {
                            setLooking(revision);
                            setLookPage(store.getState().page); // at the page worked on, if it has it
                        }}
                        onRestore={restoreRevision}
                        onReleased={(release) =>
                            setDiagram(
                                (now) =>
                                    now && { ...now, released: release.letter, released_revision: release.revision },
                            )
                        }
                        onClose={() => {
                            setPanel(null);
                            setLooking(null);
                        }}
                    />
                )}
            </div>
            {simulating && (
                <SimPanel
                    store={store}
                    commands={commands}
                    catalog={catalog}
                    catalogProblem={catalogProblem}
                    built={built}
                    testId={testId}
                    test={reading?.detail ?? null}
                    testSamples={reading?.samples ?? NO_SAMPLES}
                    testProblem={testProblem}
                    time={time}
                    state={sim}
                    onState={setSim}
                    onTest={(test) => {
                        setTime(0);
                        address(test, null);
                    }}
                    onTime={(at, settled) => {
                        setTime(at);
                        if (settled && testId !== null) {
                            address(testId, at);
                        }
                    }}
                    onClose={() => simulate(false)}
                />
            )}
            {panel === "test" && !simulating && (
                <TestPanel
                    testId={testId}
                    time={time}
                    reading={reading}
                    problem={testProblem}
                    onTest={(test) => {
                        setTime(0);
                        address(test, null);
                    }}
                    onTime={(at, settled) => {
                        setTime(at);
                        if (settled && testId !== null) {
                            address(testId, at);
                        }
                    }}
                    onPlot={() => void plot(linked)}
                    onClose={() => {
                        setPanel(null);
                        address(null, null);
                    }}
                />
            )}
            {picturing && (
                <PictureDialog
                    as={picturing}
                    onCancel={() => setPicturing(null)}
                    onSave={async (legend) => {
                        await picture(picturing, legend);
                        setPicturing(null);
                    }}
                />
            )}
            {pdfing && (
                <PdfDialog
                    onCancel={() => setPdfing(false)}
                    onSave={async (paper, framed, mono, legend) => {
                        // Every page, a sheet each: which of how many it is in its title block. With a legend, each
                        // page's beside it; or, where its printed sheet is set (its layout kept), on a sheet after it.
                        const document = whole();
                        const printed = looking
                            ? { ...meta, revision: revisionLabel(diagram, looking.number, looking.released) }
                            : meta;
                        const revisions = framed ? await sheetRevisions(diagram.id) : [];
                        const pages = document.pages.flatMap((_, index) => {
                            const each = pageOf(document, index);
                            const drawing = mono ? monochrome(each) : each;
                            if (!legend) {
                                return [{ drawing, legend: null }];
                            }
                            return drawing.sheet
                                ? [{ drawing, legend: null }, legendSheet({ ...drawing, sheet: drawing.sheet }, !mono)]
                                : [{ drawing, legend: { of: drawing, fluids: !mono } }];
                        });
                        const drawn = pages.map(({ drawing, legend: listed }, index) => ({
                            drawing,
                            legend: listed,
                            meta: { ...printed, sheet: sheetLabel(index, pages.length) },
                            // On a sheet: its title block the sheet's, unless the page has its own.
                            sheet: framed
                                ? {
                                      project: diagram.folder,
                                      diagram: diagram.id,
                                      revisions,
                                      titleBlock: !drawing.parts.some((part) => part.kind === "titleblock"),
                                  }
                                : null,
                        }));
                        download(fileName(diagram.name, "pdf"), await pdfOfPages(drawn, paper));
                        setPdfing(false);
                    }}
                />
            )}
            {takingOver && (
                <Dialog
                    title="Take over editing"
                    confirm="Take over"
                    onConfirm={() => {
                        setTakingOver(false);
                        void lock.start(true);
                    }}
                    onCancel={() => setTakingOver(false)}
                >
                    <p>
                        {diagram.editing?.by.name ?? "Someone"} is editing this diagram. Taking it over makes it yours
                        to edit instead: what they've saved stays, and they're told, with anything they hadn't saved yet
                        left in their window for them to save as a diagram of its own.
                    </p>
                </Dialog>
            )}
            {renaming && (
                <RenameDialog
                    diagram={diagram}
                    onDone={(changed) => {
                        setRenaming(false);
                        if (changed) {
                            setDiagram(changed);
                        }
                    }}
                />
            )}
        </div>
    );
}

const NO_SAMPLES: ReadonlyMap<string, Samples> = new Map<string, Samples>();

const PAPER = "piper.paper"; // the paper last chosen for a PDF, in this browser
const SHEET = "piper.sheet"; // and whether it was on a sheet ("no": it wasn't)
const MONO = "piper.mono"; // and whether it was in black and white ("yes": it was)
const LEGEND = "piper.legend"; // and whether an export last had a legend ("yes": it did)

/** Beside FullFlow, over the editor's header: the parts selected, to drag into FullFlow (or add with a click), and
 * Close. */
function BesideBar({ diagram, store, beside }: { diagram: number; store: EditorStore; beside: Beside }) {
    const selection = useEditor(store, (state) => state.selection);
    const count = selection.length;
    return (
        <div className="piper-beside-bar">
            <span
                className={`piper-beside-drag${count === 0 ? " piper-beside-none" : ""}`}
                draggable={count > 0}
                role="button"
                aria-disabled={count === 0}
                tabIndex={-1}
                title={count > 0 ? "Drag into FullFlow, where it's let go" : undefined}
                onDragStart={(event) => {
                    const sent: PiperSent = { diagram, ids: selection };
                    event.dataTransfer.setData(PIPER_DRAG, JSON.stringify(sent));
                    event.dataTransfer.effectAllowed = "copy";
                }}
            >
                <span aria-hidden="true">⠿</span>{" "}
                {count === 0
                    ? "Select parts, then drag them into FullFlow"
                    : `Drag ${count === 1 ? "1 item" : `${count} items`} into FullFlow`}
            </span>
            <button
                type="button"
                className="button-small"
                disabled={count === 0}
                title="Add what's selected to FullFlow's network, in the middle of its view, with the lines between"
                onClick={() => beside.onSend(selection)}
            >
                Add to FullFlow
            </button>
            <button type="button" className="button-small piper-beside-close" onClick={beside.onClose}>
                Close
            </button>
        </div>
    );
}

function remembered(key: string, fallback: string): string {
    try {
        return window.localStorage.getItem(key) ?? fallback;
    } catch {
        return fallback;
    }
}

/** Where this browser keeps the test a diagram was last read against, and the time on its timeline: "5@12.5". */
const keptTestKey = (id: number) => `piper.test.${id}`;

function keptTest(id: number): { test: number; at: number } | null {
    const [test, at] = remembered(keptTestKey(id), "").split("@").map(Number);
    return test !== undefined && Number.isInteger(test) && test > 0
        ? { test, at: at !== undefined && Number.isFinite(at) ? at : 0 }
        : null;
}

/** Keeps a diagram's test and its time for the next time it's opened here, or forgets it (test null). */
function keepTest(id: number, test: number | null, at: number | null) {
    try {
        if (test === null) {
            window.localStorage.removeItem(keptTestKey(id));
        } else {
            window.localStorage.setItem(keptTestKey(id), `${test}@${at ?? 0}`);
        }
    } catch {
        // storage blocked: the test is only in the address, as it was
    }
}

/**
 * A PDF of the drawing: on which paper (turned to the drawing's way), or at the drawing's own size; and on a drawing
 * sheet (a border with its zones, a title block, and the named revisions), as a P&ID from Visio is, or bare.
 */
function PdfDialog({
    onSave,
    onCancel,
}: {
    onSave: (paper: string, sheet: boolean, mono: boolean, legend: boolean) => Promise<void>;
    onCancel: () => void;
}) {
    const [paper, setPaper] = useState(() => remembered(PAPER, "tabloid"));
    const [sheet, setSheet] = useState(() => remembered(SHEET, "yes") !== "no");
    const [mono, setMono] = useState(() => remembered(MONO, "no") === "yes");
    const [legend, setLegend] = useState(() => remembered(LEGEND, "no") === "yes");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    async function save() {
        setBusy(true);
        try {
            window.localStorage.setItem(PAPER, paper);
            window.localStorage.setItem(SHEET, sheet ? "yes" : "no");
            window.localStorage.setItem(MONO, mono ? "yes" : "no");
            window.localStorage.setItem(LEGEND, legend ? "yes" : "no");
        } catch {
            // storage blocked: the choices last this once
        }
        try {
            await onSave(paper, sheet, mono, legend);
        } catch (error) {
            setProblem(message(error));
            setBusy(false);
        }
    }
    return (
        <Dialog title="Save as PDF" confirm="Save PDF" busy={busy} onConfirm={() => void save()} onCancel={onCancel}>
            <label className="field">
                Paper
                <select value={paper} onChange={(event) => setPaper(event.target.value)}>
                    {PAPERS.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                            {entry.name}
                        </option>
                    ))}
                </select>
            </label>
            <label className="check">
                <input type="checkbox" checked={sheet} onChange={(event) => setSheet(event.target.checked)} />
                On a drawing sheet: a border with its zones, a title block, and the named revisions
            </label>
            <label className="check">
                <input type="checkbox" checked={mono} onChange={(event) => setMono(event.target.checked)} />
                In black and white, for a printer without color: lines in ink, normally closed valves filled, normally
                open ones left white
            </label>
            <LegendCheck checked={legend} onChange={setLegend}>
                With a legend beside each page: every kind of part on it with its symbol, its types of line, its fluids,
                and its valves' colors (a page whose printed sheet is set has its legend on a sheet after it)
            </LegendCheck>
            <p className="muted piper-small">
                Each page of the diagram on a sheet of its own. A page whose printed sheet is set (in its panel, with
                nothing selected) prints where its outline shows, on its own paper; the others are fitted on this paper,
                turned their way. In the light colors, as on paper: its lines and words stay sharp at any size, and its
                tags can be searched.
            </p>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}

function LegendCheck({
    checked,
    onChange,
    children,
}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    children: ReactNode;
}) {
    return (
        <label className="check">
            <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
            {children}
        </label>
    );
}

const PICTURES: Record<PictureKind, { title: string; confirm: string; what: string }> = {
    svg: {
        title: "Save as SVG",
        confirm: "Save SVG",
        what: "The page shown, as an SVG image: in the light colors, as on paper, sharp at any size.",
    },
    png: {
        title: "Save as PNG",
        confirm: "Save PNG",
        what: "The page shown, as a PNG image at twice its size, in the light colors, as on paper.",
    },
    print: {
        title: "Print",
        confirm: "Print…",
        what: "The page shown, fitted to the paper, in the light colors. Your browser's print dialog comes next.",
    },
};

/** An image of the page shown, or a print of it: with its legend beside it, or not. */
function PictureDialog({
    as,
    onSave,
    onCancel,
}: {
    as: PictureKind;
    onSave: (legend: boolean) => Promise<void>;
    onCancel: () => void;
}) {
    const [legend, setLegend] = useState(() => remembered(LEGEND, "no") === "yes");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    async function save() {
        setBusy(true);
        try {
            window.localStorage.setItem(LEGEND, legend ? "yes" : "no");
        } catch {
            // storage blocked: the choice lasts this once
        }
        try {
            await onSave(legend);
        } catch (error) {
            setProblem(message(error));
            setBusy(false);
        }
    }
    return (
        <Dialog
            title={PICTURES[as].title}
            confirm={PICTURES[as].confirm}
            busy={busy}
            onConfirm={() => void save()}
            onCancel={onCancel}
        >
            <LegendCheck checked={legend} onChange={setLegend}>
                With a legend beside the drawing: every kind of part on it with its symbol, its types of line, its
                fluids, and its valves' colors
            </LegendCheck>
            <p className="muted piper-small">{PICTURES[as].what}</p>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}

/** Which sheet of how many a page is, as its title block says: "2 OF 3". */
const sheetLabel = (index: number, count: number) => `${Math.min(index, count - 1) + 1} OF ${count}`;

/** The diagram's latest revision's letter, if that's the one released. */
const latestRelease = (diagram: Diagram): string | null =>
    diagram.released && diagram.released_revision === diagram.revision ? diagram.released : null;

/**
 * A revision as its title block writes it (DiagramMeta.revision): a released one's letter ("B"), else its number, and
 * if it's after the diagram's latest release, which ("7 (after B)").
 */
function revisionLabel(diagram: Diagram, number: number, letter: string | null | undefined): string {
    if (letter) {
        return letter;
    }
    const after = diagram.released && number > (diagram.released_revision ?? 0) ? ` (after ${diagram.released})` : "";
    return `${number}${after}`;
}

/**
 * What a sheet lists in its revisions block, the latest first: the diagram's releases, each with its letter, what it
 * was for, when, and who approved it; or, before it has any, its named revisions.
 */
async function sheetRevisions(id: number): Promise<Sheet["revisions"]> {
    const day = (at: string) => new Date(at).toLocaleDateString("en-CA");
    const released = (await piper.releases(id)).filter((release) => release.state === "released");
    if (released.length > 0) {
        return released.map((release) => ({
            rev: release.letter ?? "",
            note: release.note,
            date: release.decided_at ? day(release.decided_at) : "",
            by: release.approvals.map((approval) => approval.approver.name).join(", "),
        }));
    }
    return (await piper.revisions(id))
        .filter((revision) => revision.note)
        .map((revision) => ({
            rev: String(revision.number),
            note: revision.note,
            date: day(revision.saved_at),
            by: revision.author?.name ?? "",
        }));
}

/** A drawing to look at, not change: a revision from the history, or a deleted diagram. */
function StillDrawing({ drawing, meta }: { drawing: Drawing; meta: DiagramMeta }) {
    const palette = withStates(usePalette(), drawing);
    const box = drawingBox(drawing) ?? { x0: -200, y0: -150, x1: 200, y1: 150 };
    return (
        <svg
            className="piper-canvas piper-still"
            role="img"
            aria-label="Drawing"
            viewBox={`${box.x0} ${box.y0} ${box.x1 - box.x0} ${box.y1 - box.y0}`}
        >
            <rect x={box.x0} y={box.y0} width={box.x1 - box.x0} height={box.y1 - box.y0} fill={palette.paper} />
            <DiagramView drawing={drawing} palette={palette} meta={meta} />
        </svg>
    );
}

function EmptyHint({ editing }: { editing: boolean }) {
    if (!editing) {
        return (
            <div className="piper-empty">
                <h2>An empty diagram</h2>
                <p>Nothing's drawn on it yet. Edit, at the top, to start drawing it.</p>
            </div>
        );
    }
    return (
        <div className="piper-empty">
            <h2>An empty diagram</h2>
            <ol>
                <li>Drag parts here from the library on the left (or click one, then click here).</li>
                <li>Drag from a part's port (the dots that show on it) to another to draw a line.</li>
                <li>Drop a valve on a line to put it in the line.</li>
                <li>Select anything to name it and say what it is, on the right.</li>
            </ol>
        </div>
    );
}

const folderKey = (id: number | null | undefined): string | null =>
    id === null || id === undefined ? null : String(id);

/**
 * A diagram's name, description, and folder: chosen from the diagrams' folders, as the Diagrams page shows them (the
 * site's FolderChooser), opened where it is; New folder there makes one where it's open. It moves only if its folder
 * changed.
 */
function RenameDialog({ diagram, onDone }: { diagram: Diagram; onDone: (changed: Diagram | null) => void }) {
    const [name, setName] = useState(diagram.name);
    const [folder, setFolder] = useState<string | null>(folderKey(diagram.folder_id));
    const [folders, setFolders] = useState<DiagramFolder[] | null>(null);
    const [diagrams, setDiagrams] = useState<Diagram[]>([]); // to see what's in each folder
    const [unlisted, setUnlisted] = useState<string | null>(null); // why the folders couldn't be listed
    const [description, setDescription] = useState(diagram.description);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        piper.folders().then(setFolders, (error: unknown) => setUnlisted(message(error)));
        piper.diagrams().then(setDiagrams, () => {});
    }, []);
    const browseFolders = useMemo<BrowseFolder[]>(
        () => (folders ?? []).map((one) => ({ key: String(one.id), parent: folderKey(one.parent_id), name: one.name })),
        [folders],
    );
    const browseItems = useMemo<BrowseItem[]>(
        () => diagrams.map((one) => ({ key: String(one.id), name: one.name, folder: folderKey(one.folder_id) })),
        [diagrams],
    );
    async function save() {
        setBusy(true);
        const moved = folder !== folderKey(diagram.folder_id);
        try {
            onDone(
                await piper.change(diagram.id, {
                    name: name.trim(),
                    description,
                    ...(moved ? { folder_id: folder === null ? null : Number(folder) } : {}),
                }),
            );
        } catch (error) {
            setProblem(message(error));
            setBusy(false);
        }
    }
    return (
        <Dialog
            title="Rename, move, or describe"
            confirm="Save"
            busy={busy}
            disabled={!name.trim()}
            onConfirm={() => void save()}
            onCancel={() => onDone(null)}
        >
            <label className="field">
                Name
                <input autoFocus value={name} maxLength={200} onChange={(event) => setName(event.target.value)} />
            </label>
            <div className="field">
                Folder
                {unlisted ? (
                    <p className="field-problem">The folders couldn&apos;t be listed: {unlisted}</p>
                ) : folders === null ? (
                    <p className="muted">Loading the folders…</p>
                ) : (
                    <FolderChooser
                        label="Folder"
                        top="Diagrams"
                        folders={browseFolders}
                        items={browseItems}
                        value={folder}
                        onChange={setFolder}
                        onNewFolder={async (parent, named) => {
                            const made = await piper.addFolder(named, parent === null ? null : Number(parent));
                            setFolders((now) => [...(now ?? []), made]);
                            return String(made.id);
                        }}
                    />
                )}
            </div>
            <label className="field">
                Description
                <textarea
                    value={description}
                    rows={3}
                    maxLength={5000}
                    onChange={(event) => setDescription(event.target.value)}
                />
            </label>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}
