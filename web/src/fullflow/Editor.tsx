import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../api";
import { Dialog, Notice, usePopover } from "../components";
import { MenuHelp } from "../MenuHelp";
import { inBox, union, type Box, type Point } from "../diagram/geometry";
import { framing, resized, zoomedAround, zoomToBox, type Size, type View } from "../diagram/view";
import { Link } from "../router";
import { useSession } from "../session";
import {
    caliperSplit,
    paneKeys,
    piperSplit,
    split,
    useCaliperSplit,
    usePiperSplit,
    useSplit,
    type CaliperTaken,
    type PiperSent,
    type SplitRun,
} from "../split";
import { piperLink } from "../piperLink";
import { SplitFrame } from "../SplitFrame";
import { vaultLink, type VaultSolid } from "../vaultLink";
import type { Catalog, PartKind } from "../systemModels";
import {
    fullflow,
    type Assumptions,
    type Library as FluidLibrary,
    type NetworkInfo,
    type RunRecord,
    type SweepInfo,
} from "./api";
import {
    anyMeasured,
    fieldNamed,
    latestMeasured,
    measuredAt,
    wantsOf,
    type MeasuredField,
    type Versions,
} from "./caliper";
import { toShown, unitLabel } from "./units";
import { CaliperDot, MeasureDialog, type MeasuredOn } from "./Measure";
import { fluidsOf, materialsOf } from "./fluids";
import { channelsLost, setSegments, spread, wholeOf, wholesOf } from "./segments";
import { withSolids } from "./solids";
import { Canvas, CanvasContextMenu, type CanvasMenu, type MenuCommand } from "./Canvas";
import { FIND_BOX, FindBox } from "./Find";
import { LinkChannel } from "./Boundary";
import { FitDialog, knobAt, knobSent, type Fitting, type Knob } from "./Fit";
import { yorg, type Series, type YorgTestDetail } from "./inputs";
import { anchorsOf, measuredFromPiper, overConstrainedOf, testUnsetOf } from "./measured";
import { StudiesMenu } from "./Studies";
import { SensitivityDialog, SweepDialog, type Asked } from "./SweepDialog";
import { changesOf, partsNamed, settingsOf, type SweepSetup } from "./sweeps";
import { SweepViewer } from "./SweepViewer";
import { TestList } from "./Tests";
import { Inspector } from "./Inspector";
import { Library } from "./Library";
import {
    ConnectPiperDialog,
    countLinks,
    ImportMenu,
    linkLook,
    modelIdsOf,
    NO_COUNTS,
    PiperLinkField,
    type Fresh,
} from "./PiperLinks";
import {
    fileKey,
    linkedNodes,
    linkOfSolid,
    linkSolid,
    refreshSolids,
    unlinkSolids,
    vaultStateOf,
    type FreshVault,
} from "./solidLinks";
import { EntryDialog } from "./UserDefined";
import { VaultLinkDialog, VaultLinkField, vaultLook, vaultRows, type LinkedFile } from "./VaultLinks";
import { matchMaterial } from "./vaultMaterials";
import {
    activeTest,
    addFromPiper,
    connectDiagram,
    disconnectDiagram,
    isEdge,
    partsOfModel,
    refreshDiagram,
    revertToLink,
    type PiperDiagram,
    addNote,
    addPart,
    addTest,
    applyFound,
    changeNote,
    changeTest,
    pickTest,
    removeTest,
    setApart,
    setCd,
    setFollows,
    setMeasured,
    setMeasuredIn,
    wireNew,
    connect,
    copyItems,
    describe,
    duplicateItems,
    flipItems,
    itemsOf,
    moveItems,
    partById,
    partsOf,
    pasteItems,
    problemsOf,
    readNetwork,
    removeItems,
    rename,
    reorder,
    revertFit,
    reverse,
    rotateItems,
    setFields,
    setInput,
    setMix,
    setRole,
    setPicked,
    setSetting,
    settle,
    setType,
    wire,
    yorgUnsetOf,
    type Copied,
    type Hook,
    type Network,
    type NetworkUnits,
    type RunSettings,
} from "./network";
import { folderUrl } from "./Networks";
import { PropertiesMenu } from "./Properties";
import {
    channelsOf,
    liveColumns,
    download,
    keepRun,
    lastOf,
    measuredPart,
    resultCsv,
    starterPlots,
    resultOfValues,
    runSeries,
    runsApi,
    steadyLabels,
    type GainsFound,
    type RunAs,
    type RunResult,
    type RunStatus,
} from "./runs";
import { DeleteRunDialog, HistoryMenu, RunMenu, YorgPathDialog, type RunBlocks } from "./RunMenus";
import { downloadScript, ScriptDock } from "./ScriptDock";
import { sequenceBox } from "./SequenceLayer";
import type { GainsWork } from "./SequencePanel";
import {
    addSequence,
    changeSequence,
    isValve,
    joined,
    keptOutBy,
    linkParts,
    sequenceById,
    setSource,
    setTarget,
    type Sequence,
    type SequenceKind,
} from "./sequences";
import { boxOf, noteBox } from "./shapes";
import { gemBox, GemIcon, nearestGemPort } from "./SuperLayer";
import {
    addSuper,
    domainsAcross,
    endWanted,
    enter,
    expel,
    gather,
    guestsOf,
    joinOf,
    joinTo,
    leave,
    levelOf,
    levelsOf,
    putIn,
    saidOfSupers,
    seen,
    superById,
    unjoined,
} from "./supers";

// A network's editor: the canvas, the library and the inspector beside it, and the header with the network's name,
// whether it's saved, undo and redo, the zoom, and finding a part, as Piper's are. While it's open it holds the network for you (only you change
// it, as the server sees to; it says you're still at it every minute), and saves each change a moment after it's made,
// as the next version: if someone else saved it since you opened it, or took it over, nothing of yours is saved over
// theirs, and the editor says so. A supernode opened (supers.ts) is drawn in the canvas's place, with a way back over it:
// what's changed is changed as it's drawn there (here, and back). Someone else editing it: it's shown, and an admin can take it over.

const SAVE_AFTER = 800; // ms after the last change
const ASK_EVERY = 400; // ms between asking how a run's going
const ASK_FIT = 1000; // and a fit's
const ASK_LIVE = 1000 / 6; // and a transient run's, whose results so far Yorg beside it plots as they come
const LIVE = -1; // the run going, as Yorg beside the network plots it: a dataset of its own, no test's
const STILL_EDITING = 60_000; // how often the editor says you're still at it (the server lets it go after 10 minutes)
const MOST_UNDO = 200;
const DUPLICATE_BY: Point = { x: 40, y: 40 };

let clipboard: Copied | null = null; // parts and notes copied, to paste in any network open in this tab

// The header's icons, as Piper's are.
const ICONS: Record<string, ReactNode> = {
    undo: <path d="M6 4 2.5 7.5 6 11M3 7.5h7a3.5 3.5 0 0 1 0 7H8" />,
    redo: <path d="m10 4 3.5 3.5L10 11m3-3.5H6a3.5 3.5 0 0 0 0 7h2" />,
    minus: <path d="M4 8h8" />,
    plus: <path d="M4 8h8M8 4v8" />,
    code: <path d="m6 4.5-3.5 3.5L6 11.5m4-7 3.5 3.5-3.5 3.5" />,
};

/** The last run: what it ran (the network as it was, how it ran, and when), and its result. */
interface LastRun {
    network: Network;
    run: RunSettings;
    at: Date;
    result: RunResult;
}

/** The header's Export menu, at its right: a run's results as a CSV file, the network's script, its Yorg folder, and Yorg; the
 * rest, for later, grayed out. */
function ExportMenu({
    onCsv,
    onScript,
    scriptBlocked,
    onYorgPath,
    onOpenYorg,
}: {
    onCsv: (() => void) | null;
    onScript: () => void;
    scriptBlocked: string | null; // what keeps the script from being written
    onYorgPath: (() => void) | null;
    onOpenYorg: (() => void) | null; // null: no run in Yorg yet
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const later = ["Copy diagram image"];
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="ff-menu-button"
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                Export
            </button>
            {open && (
                <div className="menu ff-export" role="menu" aria-label="Export">
                    <div className="menu-top-row">
                        <button
                            type="button"
                            role="menuitem"
                            className="menu-item"
                            disabled={onCsv === null}
                            title={onCsv === null ? "Run the network first" : undefined}
                            onClick={() => {
                                setOpen(false);
                                onCsv?.();
                            }}
                        >
                            Export last run as .csv
                        </button>
                        <MenuHelp
                            label="Export"
                            title="Export & Yorg"
                            bullets={[
                                "Export last run as .csv downloads the most recent run's outputs.",
                                "Export FullFlow script as .py saves a standalone script (needs only FullFlow).",
                                "Set Yorg path chooses the folder where Transient runs are saved.",
                                "Open Yorg opens plots beside this network (shift-click runs to overlay).",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    </div>
                    <button
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        disabled={scriptBlocked !== null}
                        title={scriptBlocked ?? "A Python file that runs on its own, with only FullFlow installed"}
                        onClick={() => {
                            setOpen(false);
                            onScript();
                        }}
                    >
                        Export FullFlow script as .py
                    </button>
                    {later.map((label) => (
                        <button
                            key={label}
                            type="button"
                            role="menuitem"
                            className="menu-item"
                            disabled
                            title="Coming in a later version of FullFlow"
                        >
                            {label}
                        </button>
                    ))}
                    <button
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        disabled={onYorgPath === null}
                        title={onYorgPath === null ? "Only while you're editing it" : undefined}
                        onClick={() => {
                            setOpen(false);
                            onYorgPath?.();
                        }}
                    >
                        Set Yorg path…
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        disabled={onOpenYorg === null}
                        title={onOpenYorg === null ? "Run it over time first: its runs open in Yorg" : undefined}
                        onClick={() => {
                            setOpen(false);
                            onOpenYorg?.();
                        }}
                    >
                        Open Yorg
                    </button>
                </div>
            )}
        </div>
    );
}

function Icon({ name }: { name: keyof typeof ICONS }) {
    return (
        <svg
            viewBox="0 0 16 16"
            width={16}
            height={16}
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            {ICONS[name]}
        </svg>
    );
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const typing = (target: EventTarget | null) =>
    target instanceof Element &&
    !!target.closest("input, textarea, select, [contenteditable='true'], .dialog-backdrop");

type Status =
    | { kind: "saved" }
    | { kind: "waiting" } // a change not saved yet
    | { kind: "saving" }
    | { kind: "failed"; message: string } // tried again at the next change
    | { kind: "stopped"; message: string }; // someone else saved it, or is editing it: nothing more is saved

type Hold = { kind: "yours" } | { kind: "theirs"; by: string } | { kind: "deleted" } | { kind: "loading" };

export function EditorPage({ id }: { id: number }) {
    const { me } = useSession();
    const [info, setInfo] = useState<NetworkInfo | null>(null);
    const [network, setNetwork] = useState<Network | null>(null);
    const [kinds, setKinds] = useState<PartKind[] | null>(null);
    const [catalog, setCatalog] = useState<Catalog | null>(null);
    // The Piper diagrams it's connected to, as they are in Piper now (PiperLinks.tsx), by id; and connecting another.
    const [fresh, setFresh] = useState<ReadonlyMap<number, Fresh>>(new Map());
    const [connecting, setConnecting] = useState(false);
    // The Vault files its solids are linked to, as they are in Vault now (VaultLinks.tsx), by solidLinks.fileKey; the
    // solid being linked to one; and a file's material being added to User-defined, then the one to take once it's read.
    const [freshVault, setFreshVault] = useState<ReadonlyMap<string, FreshVault>>(new Map());
    const [linkingSolid, setLinkingSolid] = useState<string | null>(null);
    const [lastVault, setLastVault] = useState<MeasuredOn | null>(null);
    const [measuring, setMeasuring] = useState<{ part: string; field: MeasuredField } | null>(null);
    const [pickingFile, setPickingFile] = useState(false); // to measure on
    const [versions, setVersions] = useState<Versions | null>(null);
    const caliperBeside = useCaliperSplit() !== null;
    const [addingMaterial, setAddingMaterial] = useState<VaultSolid | null>(null);
    const [takingMaterial, setTakingMaterial] = useState<{ solid: VaultSolid; material: string } | null>(null);
    const [library, setLibrary] = useState<FluidLibrary | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [hold, setHold] = useState<Hold>({ kind: "loading" });
    const [status, setStatus] = useState<Status>({ kind: "saved" });
    const [selection, setSelection] = useState<Set<string>>(new Set());
    const [view, setView] = useState<View>({ x: -400, y: -250, zoom: 1 });
    const [menu, setMenu] = useState<CanvasMenu | null>(null);
    const [inside, setInside] = useState(""); // the supernode that's open, by its id ("": the main diagram)
    const views = useRef(new Map<string, View>()); // the main diagram's, and each supernode's gone further into, to come back to
    const [undo, setUndo] = useState<Network[]>([]);
    const [redo, setRedo] = useState<Network[]>([]);
    const [scriptOpen, setScriptOpen] = useState(false);
    const [gains, setGains] = useState<GainsWork | null>(null); // an LQR's gains, being worked out
    const [running, setRunning] = useState<{
        id: string;
        network: Network;
        run: RunSettings;
        as: RunAs;
        status: Extract<RunStatus, { state: "running" }> | null;
        measured: Record<string, Series>; // what the picked test config measured, kept with its results
        assumptions: Assumptions; // and what it takes for granted
    } | null>(null);
    const [fitting, setFitting] = useState<
        (Fitting & { measured: Record<string, Series>; assumptions?: Assumptions }) | null
    >(null);
    const [fitOpen, setFitOpen] = useState(false);
    // Its sweeps (SweepViewer.tsx): those made, the one being set up, and the one plotted beside the network.
    const [sweeps, setSweeps] = useState<SweepInfo[] | null>(null);
    const [sweepAsk, setSweepAsk] = useState<{ kind: SweepInfo["kind"]; busy: boolean; problem: string | null } | null>(
        null,
    );
    const [sweepShown, setSweepShown] = useState<number | null>(null);
    const [choosingTest, setChoosingTest] = useState<string | null>(null); // the test config whose test is picked
    const [testDetail, setTestDetail] = useState<YorgTestDetail | null>(null); // the picked config's test
    const [starting, setStarting] = useState(false);
    const [last, setLast] = useState<LastRun | null>(null);
    const [runWarnings, setRunWarnings] = useState<string[]>([]); // what the last run or fit started takes for granted
    const [runProblem, setRunProblem] = useState<string | null>(null);
    const [piperProblem, setPiperProblem] = useState<string | null>(null);
    const [history, setHistory] = useState<RunRecord[] | null>(null);
    const [shownRun, setShownRun] = useState<number | null>(null); // the steady run beside the parts, from the history
    const [yorgTests, setYorgTests] = useState<ReadonlySet<number> | null>(null);
    const [settingPath, setSettingPath] = useState(false);
    const [losing, setLosing] = useState<{ changed: Network; names: string[] } | null>(null); // a change asked about
    const [deleting, setDeleting] = useState<RunRecord | null>(null); // the run asked to be deleted, until it's answered
    const [ranAs, setRanAs] = useState<{ revision: number; network: Network } | null>(null); // the plotted run's
    // Yorg beside the network (split.ts), plotting its runs: this network's, while it's open for it.
    const splitKey = `fullflow-${id}`;
    const splitState = useSplit();
    const beside = splitState?.key === splitKey ? splitState : null;
    const size = useRef<Size>({ width: 800, height: 500 });
    const framed = useRef(false);
    const root = useRef<HTMLElement>(null);
    // The parts just added from Piper, and the views that framed them: until the view's moved, they stay framed.
    const added = useRef<{ box: Box; views: WeakSet<View> } | null>(null);
    // What saving needs between renders: the version the server has, the network to save, and whether a save is out.
    const version = useRef(0);
    const unsaved = useRef<Network | null>(null);
    const inFlight = useRef(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stopped = useRef(false);

    const readOnly = hold.kind !== "yours" || status.kind === "stopped";
    const byType = useMemo(() => withSolids(kinds ?? []), [kinds]); // the catalog's parts, and FullFlow's solids
    const fluids = useMemo(() => fluidsOf(library), [library]);
    const materials = useMemo(() => materialsOf(library), [library]);
    const test = network ? activeTest(network) : undefined;
    const level = network && superById(network, inside) ? inside : "";
    const here = useMemo(() => network && enter(network, level), [network, level]); // to change, as it's drawn
    const drawn = useMemo(() => network && seen(network, level), [network, level]); // and what of it is
    // The one that's open gone (undone): the main diagram, as it was.
    useEffect(() => {
        if (network && inside !== level) {
            setInside("");
            const was = views.current.get("");
            if (was) {
                setView(was);
            }
        }
    }, [network, inside, level]);
    const problems = useMemo(
        () =>
            network
                ? new Map([...overConstrainedOf(network, byType), ...problemsOf(network, byType, fluids, materials)])
                : new Map<string, string>(),
        [network, byType, fluids, materials],
    );
    const testChannels = testDetail && testDetail.id === test?.dataset ? testDetail.channels : null;
    const unset = useMemo(
        () =>
            network
                ? new Map([
                      ...testUnsetOf(
                          network,
                          byType,
                          testChannels ? new Set(testChannels.map((one) => one.name)) : null,
                      ),
                      ...yorgUnsetOf(network, yorgTests),
                  ])
                : new Map<string, string>(),
        [network, yorgTests, byType, testChannels],
    );
    // The picked test config's test, read for its channels (to pick from, and to see one that isn't there).
    const testDataset = test?.dataset ?? null;
    useEffect(() => {
        if (testDataset === null) {
            return;
        }
        let current = true;
        yorg.test(testDataset).then(
            (found) => current && setTestDetail(found),
            () => undefined, // gone: the orange dot says so
        );
        return () => {
            current = false;
        };
    }, [testDataset]);

    // Its run history, and the tests Yorg has (to see a linked test that's gone), as it opens.
    useEffect(() => {
        let current = true;
        fullflow.history(id).then(
            (found) => {
                if (current) {
                    setHistory(found);
                    setShownRun(lastOf(found, "steady")?.number ?? null);
                }
            },
            () => current && setHistory([]),
        );
        yorg.tests().then(
            (tests) => current && setYorgTests(new Set(tests.filter((one) => !one.deleted_at).map((one) => one.id))),
            () => undefined, // not known: no orange dot for a gone test
        );
        return () => {
            current = false;
        };
    }, [id]);

    // The runs Yorg can plot: those written to it, the last first.
    const yorgRuns = useMemo(
        (): SplitRun[] =>
            (history ?? []).flatMap((run) =>
                run.yorg_dataset_id === null ? [] : [{ label: `Run ${run.number}`, dataset: run.yorg_dataset_id }],
            ),
        [history],
    );
    // A transient run going: its pill in Yorg's row, and its results so far.
    const [liveRun, setLiveRun] = useState<SplitRun | null>(null);
    const liveSoFar = useRef<{ names: string[]; rows: (number | null)[][] }>({ names: [], rows: [] });
    const besideRuns = useMemo(() => (liveRun ? [liveRun, ...yorgRuns] : yorgRuns), [liveRun, yorgRuns]);
    // The plotted run's network, as its revision has it: which part each of its channels is of, by the names they had.
    const plottedRevision = history?.find((run) => run.yorg_dataset_id === beside?.dataset)?.revision ?? null;
    useEffect(() => {
        if (plottedRevision === null || ranAs?.revision === plottedRevision) {
            return;
        }
        let current = true;
        fullflow.revision(id, plottedRevision).then(
            (found) => current && setRanAs({ revision: plottedRevision, network: readNetwork(found.network) }),
            () => undefined, // gone: the network as it is says which part a channel's of
        );
        return () => {
            current = false;
        };
    }, [id, plottedRevision, ranAs?.revision]);
    const channels = useMemo(() => {
        const now = network ? channelsOf(network, byType) : new Map<string, string>();
        const then = ranAs ? channelsOf(ranAs.network, byType) : new Map<string, string>();
        return { now, then, all: new Map([...then, ...now]) };
    }, [network, ranAs, byType]);
    // What Yorg shows of the network: its runs, the selected parts' channels picked out, and deleted parts' left off.
    useEffect(() => {
        if (!beside || !network) {
            return;
        }
        const present = new Set(partsOf(spread(network)).map((part) => part.id));
        split.update({
            runs: besideRuns,
            highlight: [...channels.all]
                .filter(([, part]) => selection.has(part) || selection.has(wholeOf(part).whole))
                .map(([name]) => name),
            hidden: [...channels.then].filter(([, part]) => !present.has(part)).map(([name]) => name),
        });
    }, [beside, network, selection, besideRuns, channels]);
    // A click on a channel in Yorg selects the part it's of (on nothing: none).
    const showPart = useRef<(id: string) => void>(() => undefined);
    showPart.current = show;
    const channelsNow = useRef(channels);
    channelsNow.current = channels;
    useEffect(
        () =>
            split.onPick((channel) => {
                const part = channel === null ? undefined : channelsNow.current.all.get(channel);
                if (part) {
                    showPart.current(part);
                } else {
                    setSelection(new Set());
                }
            }),
        [],
    );
    // A right-click on a run in Yorg asks to delete it.
    const historyNow = useRef(history);
    historyNow.current = history;
    useEffect(
        () =>
            split.onDelete((dataset) => {
                const run = historyNow.current?.find((one) => one.yorg_dataset_id === dataset);
                if (run) {
                    setDeleting(run);
                }
            }),
        [],
    );

    /** A run deleted: its Yorg test deleted in Yorg (where it can be restored from; but not an example's, which others'
     * networks have too), then the run out of the history; Yorg beside it plots another run, or closes with none left. */
    async function deleteRun(run: RunRecord) {
        if (run.yorg_dataset_id !== null && !run.details.example) {
            try {
                await yorg.remove([run.yorg_dataset_id]);
            } catch (error) {
                if (!(error instanceof ApiError && error.status === 404)) {
                    throw error; // gone from Yorg already is fine; anything else keeps the run
                }
            }
        }
        await fullflow.forget(id, run.number);
        const left = (history ?? []).filter((one) => one.number !== run.number);
        setHistory(left);
        if (shownRun === run.number) {
            setShownRun(null);
        }
        const now = split.get();
        if (now?.key === splitKey && run.yorg_dataset_id !== null) {
            const runs = now.runs.filter((one) => one.dataset !== run.yorg_dataset_id);
            const overlay = now.overlay === run.yorg_dataset_id ? null : now.overlay;
            if (now.dataset !== run.yorg_dataset_id) {
                split.update({ runs, overlay });
            } else if (runs.length > 0) {
                split.update({
                    runs,
                    overlay: overlay === runs[0]!.dataset ? null : overlay,
                    dataset: runs[0]!.dataset,
                });
            } else {
                split.close();
            }
        }
    }

    // Leaving the network closes Yorg (or Piper) beside it. Once it's really left: React's strict mode, in development,
    // unmounts an effect and mounts it again as the page opens, which mustn't close the diagram it was opened with.
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            queueMicrotask(() => {
                if (mounted.current) {
                    return;
                }
                if (split.get()?.key === splitKey) {
                    split.close();
                }
                if (caliperSplit.get()?.key === splitKey) {
                    caliperSplit.close();
                }
                if (piperSplit.get()?.key === splitKey) {
                    piperSplit.close();
                }
            });
        };
    }, [splitKey]);
    // Opened from a Piper diagram, by its FullFlow button: the diagram to connect, asked once the network's here (and,
    // while someone else is editing it, once it's yours). One it's connected to already isn't asked about.
    const piperSide = usePiperSplit();
    const asked =
        piperSide?.key === splitKey && piperSide.connect ? { id: piperSide.diagram, ...piperSide.connect } : null;
    const connectedAlready = asked !== null && (network?.piper.some((one) => one.diagram === asked.id) ?? false);
    useEffect(() => {
        if (connectedAlready) {
            piperSplit.answered();
        }
    }, [connectedAlready]);
    // Piper beside it: what it sends (Add to FullFlow) is placed in the middle of the view; what it saves is read
    // again, to mark what changed. Through a ref, so the latest network takes them.
    const fromPiper = useRef<{ send: (sent: PiperSent) => void; saved: (diagram: number) => void } | null>(null);
    useEffect(() => {
        const sending = piperSplit.onSend((sent) => fromPiper.current?.send(sent));
        const saving = piperSplit.onSaved((diagram) => fromPiper.current?.saved(diagram));
        return () => {
            sending();
            saving();
        };
    }, []);

    // Open it: the network, the catalog, and (unless someone else has it) the hold on it.
    useEffect(() => {
        let current = true;
        Promise.all([fullflow.network(id), fullflow.catalog()]).then(
            async ([detail, catalog]) => {
                if (!current) {
                    return;
                }
                setKinds(catalog.parts);
                setCatalog(catalog);
                setInfo(detail);
                // A fluid node's type follows what it holds: settled as it's read (a network from before nodes held
                // fluids, too), and saved with the next change.
                setNetwork(
                    settle(
                        readNetwork(detail.network),
                        new Map(),
                        new Map(catalog.parts.map((one) => [one.type, one])),
                    ),
                );
                version.current = detail.version;
                if (detail.deleted_at) {
                    setHold({ kind: "deleted" });
                } else if (detail.editing && detail.editing.by.id !== me?.id) {
                    setHold({ kind: "theirs", by: detail.editing.by.name });
                } else {
                    await take(false);
                }
            },
            (error: unknown) => current && setProblem(message(error)),
        );
        return () => {
            current = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- opened once for its id
    }, [id]);

    // FullFlow's and the team's fluids and materials, for what nodes hold and Properties offers.
    useEffect(() => {
        fullflow.library().then(setLibrary, () => setLibrary(null));
    }, []);

    /** A Piper diagram as it is now (its latest saved drawing), as the network's parts: kept, and given back. */
    const readDiagram = useCallback(
        async (diagram: number): Promise<Fresh> => {
            let found: Fresh;
            try {
                if (!catalog) {
                    throw new Error("the catalog isn't read yet");
                }
                const model = await piperLink.model(diagram, catalog);
                const made = partsOfModel(model, fluids, byType);
                found = {
                    model,
                    made,
                    taken: new Map(
                        partsOf(made).flatMap((one) => (one.piper ? [[one.piper.id, one.piper.taken]] : [])),
                    ),
                };
            } catch (error) {
                found = { problem: error instanceof ApiError && error.status === 404 ? "it's gone" : message(error) };
            }
            setFresh((now) => new Map(now).set(diagram, found));
            return found;
        },
        [catalog, fluids, byType],
    );
    // The diagrams it's connected to, read once the catalog and the fluids are, and again as the page comes back into
    // view (Piper may have changed in another tab): what marks the parts taken from them to refresh.
    const connectedKey = network?.piper.map((one) => one.diagram).join(",") ?? "";
    useEffect(() => {
        if (!catalog || !library) {
            return;
        }
        const read = () => {
            for (const one of connectedKey.split(",").filter(Boolean)) {
                void readDiagram(Number(one));
            }
        };
        read();
        window.addEventListener("focus", read);
        return () => window.removeEventListener("focus", read);
    }, [connectedKey, catalog, library, readDiagram]);

    // The Vault files its solids are linked to, the same: what marks them to refresh. One at a time, as weighing one
    // can take its whole 3D shape.
    const vaultKey = network ? [...new Set(linkedNodes(network).map((one) => fileKey(one.vault)))].join("\n") : "";
    useEffect(() => {
        let current = true;
        let reading = false;
        const read = async () => {
            if (reading) {
                return;
            }
            reading = true;
            for (const key of vaultKey.split("\n").filter(Boolean)) {
                const at = key.indexOf(":");
                const found = await vaultLink
                    .read(Number(key.slice(0, at)), key.slice(at + 1))
                    .catch((error: unknown): FreshVault => ({ problem: message(error) }));
                if (!current) {
                    return;
                }
                setFreshVault((now) => new Map(now).set(key, found));
            }
            reading = false;
        };
        const again = () => void read();
        again();
        window.addEventListener("focus", again);
        return () => {
            current = false;
            window.removeEventListener("focus", again);
        };
    }, [vaultKey]);

    // The Vault files its fields were measured on in Caliper: what turns a value's dot gray, once one has changed.
    const measuredKey = network !== null && anyMeasured(network);
    useEffect(() => {
        if (!measuredKey) {
            return;
        }
        let current = true;
        const read = () =>
            vaultLink.versions().then(
                (found) => current && setVersions(found),
                () => undefined, // Vault can't be reached: they stand as they were
            );
        void read();
        window.addEventListener("focus", read);
        return () => {
            current = false;
            window.removeEventListener("focus", read);
        };
    }, [measuredKey]);

    // A measurement taken in Caliper, for the field it's beside the network for.
    const measured = useRef<(taken: CaliperTaken) => string | null>(() => null);
    measured.current = (taken) => {
        const part = network && measuring && partById(network, measuring.part);
        if (!network || !measuring || !part || caliperSplit.get()?.key !== splitKey) {
            return "The part it was for is gone";
        }
        if (readOnly) {
            return "You can't change this network now";
        }
        const wrong = measuring.field.problemOf(taken.value);
        if (wrong) {
            return `${measuring.field.label}: ${wrong}`;
        }
        commit(setMeasuredIn(network, part.id, measuring.field.key, { ...taken, at: new Date().toISOString() }), [
            part.id,
        ]);
        caliperSplit.close();
        // As Vault has them now, for its dot.
        vaultLink.versions().then(setVersions, () => undefined);
        return null;
    };
    useEffect(() => caliperSplit.onTake((taken) => measured.current(taken)), []);
    // Closed, or its part deleted: nothing's being measured.
    const measuringPart = measuring && network ? partById(network, measuring.part) : undefined;
    useEffect(() => {
        if (caliperBeside && !measuringPart) {
            caliperSplit.close();
        }
    }, [caliperBeside, measuringPart]);

    // Once the team's fluids are known, a node holding one runs as what it holds too (saved, if it changed).
    useEffect(() => {
        if (!network || fluids.size === 0) {
            return;
        }
        const next = settle(network, fluids, byType);
        if (next !== network) {
            setNetwork(next);
            if (!readOnly) {
                unsaved.current = next;
                setStatus({ kind: "waiting" });
                schedule();
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- when the library's read, not with every change
    }, [fluids]);

    async function take(force: boolean) {
        try {
            const held = await fullflow.edit(id, force);
            setInfo(held);
            version.current = held.version;
            setHold({ kind: "yours" });
        } catch (error) {
            if (error instanceof ApiError && error.code === "locked") {
                const by = (error.details.editing as { by?: { name?: string } } | undefined)?.by?.name ?? "Someone";
                setHold({ kind: "theirs", by });
            } else {
                setProblem(message(error));
            }
        }
    }

    // While it's yours: say so every minute, and let it go when the editor closes (or the tab does).
    useEffect(() => {
        if (hold.kind !== "yours") {
            return;
        }
        const still = setInterval(() => {
            fullflow.edit(id).catch((error: unknown) => {
                if (error instanceof ApiError && error.code === "locked") {
                    stop("Someone else took over editing this network: your changes since are not saved");
                }
            });
        }, STILL_EDITING);
        const leaving = () => {
            flush();
            fullflow.doneEditingAsLeaving(id);
        };
        window.addEventListener("pagehide", leaving);
        return () => {
            clearInterval(still);
            window.removeEventListener("pagehide", leaving);
            flush();
            void fullflow.doneEditing(id).catch(() => undefined);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once it's yours
    }, [hold.kind, id]);

    // A tab closing with a change not saved yet is asked about first.
    useEffect(() => {
        const ask = (event: BeforeUnloadEvent) => {
            if (unsaved.current || inFlight.current) {
                event.preventDefault();
            }
        };
        window.addEventListener("beforeunload", ask);
        return () => window.removeEventListener("beforeunload", ask);
    }, []);

    function stop(said: string) {
        stopped.current = true;
        unsaved.current = null;
        setStatus({ kind: "stopped", message: said });
    }

    async function save() {
        timer.current = null;
        if (inFlight.current || stopped.current || !unsaved.current) {
            return;
        }
        const sending = unsaved.current;
        unsaved.current = null;
        inFlight.current = true;
        setStatus({ kind: "saving" });
        try {
            const saved = await fullflow.save(id, sending, version.current);
            version.current = saved.version;
            setInfo(saved);
            setStatus(unsaved.current ? { kind: "waiting" } : { kind: "saved" });
        } catch (error) {
            if (error instanceof ApiError && (error.code === "changed" || error.code === "locked")) {
                stop(`${error.message}. Reload to see the network as it's saved.`);
            } else if (error instanceof ApiError && error.code === "invalid_network") {
                stop(`${error.message}: this change isn't saved. Undo it, or reload.`);
            } else {
                unsaved.current = unsaved.current ?? sending; // tried again with the next change
                setStatus({ kind: "failed", message: message(error) });
            }
        } finally {
            inFlight.current = false;
        }
        if (unsaved.current && !stopped.current) {
            schedule();
        }
    }

    function schedule() {
        if (timer.current) {
            clearTimeout(timer.current);
        }
        timer.current = setTimeout(() => void save(), SAVE_AFTER);
    }

    /** A change not yet saved, saved now (as the editor closes): not waited for. */
    function flush() {
        if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
        }
        if (unsaved.current && !inFlight.current && !stopped.current) {
            void save();
        }
    }

    /** A change to the network: kept to undo, shown, and saved a moment later. */
    const commit = useCallback(
        (changed: Network, chosen?: Iterable<string>) => {
            if (!network || readOnly || changed === network) {
                return;
            }
            const next = settle(changed, fluids, byType); // a fluid node runs as what it holds
            setUndo((list) => [...list.slice(-(MOST_UNDO - 1)), network]);
            setRedo([]);
            setNetwork(next);
            if (chosen) {
                setSelection(new Set(chosen));
            }
            unsaved.current = next;
            setStatus({ kind: "waiting" });
            schedule();
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps -- schedule reads refs
        [network, readOnly, fluids, byType],
    );

    /** A change to how many segments a node has (segments.ts): asked about first, where it would leave a test's channels with no
     * segment to measure. */
    function commitCut(changed: Network) {
        const lost = network ? channelsLost(network, settle(changed, fluids, byType)) : [];
        if (lost.length > 0) {
            setLosing({ changed, names: lost });
        } else {
            commit(changed);
        }
    }

    function step(back: boolean) {
        if (!network || readOnly) {
            return;
        }
        const from = back ? undo : redo;
        const to = from.at(-1);
        if (!to) {
            return;
        }
        (back ? setUndo : setRedo)(from.slice(0, -1));
        (back ? setRedo : setUndo)((list) => [...list, network]);
        setNetwork(to);
        const ids = new Set([...itemsOf(to), ...itemsOf(spread(to))].map((one) => one.id));
        setSelection((chosen) => new Set([...chosen].filter((one) => ids.has(one))));
        unsaved.current = to;
        setStatus({ kind: "waiting" });
        schedule();
    }

    /** A sequence from the library, at a point: connected to the part it's dropped on, if there's one (a timer or a link to a
     * valve it moves; a link from anything else, or a stop, to what it reads), and drawn over it. */
    function putSequence(kind: SequenceKind, at: Point, on: string | null) {
        if (!here || !drawn) {
            return;
        }
        const gem = on !== null && superById(network!, on) ? on : null;
        const part = on === null ? undefined : partById(spread(drawn), on);
        const whole = on === null ? undefined : partById(here, wholeOf(on).whole);
        const made = addSequence(here, kind, part ? { x: part.x, y: part.y - 60 } : at);
        const next = !whole
            ? made.network
            : kind !== "stop" && isValve(whole)
              ? setTarget(made.network, made.id, whole.id)
              : setSource(made.network, made.id, on);
        commitInto(back(next), made.id, gem);
    }

    /** An LQR controller's gains, worked out on the server and put in it, if it's still what it was. */
    async function findGains(id: string) {
        const one = network && sequenceById(network, id);
        if (!network || !one) {
            return;
        }
        setGains({ id, state: "working", message: "" });
        try {
            const started = await runsApi.gains(network, await runSeries(network, byType), id);
            let status = await runsApi.status(started.id);
            while (status.state === "running") {
                await new Promise((resolve) => setTimeout(resolve, ASK_EVERY));
                if (!mounted.current) {
                    void runsApi.stop(started.id).catch(() => undefined); // the network's closed
                    return;
                }
                status = await runsApi.status(started.id);
            }
            if (status.state === "failed") {
                throw new Error(status.message);
            }
            foundGains.current(one, status.result.gains!);
            setGains(null);
        } catch (error) {
            setGains({ id, state: "failed", message: message(error) });
        }
    }
    const foundGains = useRef<(was: Sequence, found: GainsFound) => void>(() => undefined);
    foundGains.current = (was, found) => {
        const now = network && sequenceById(network, was.id);
        const same = (["source", "reads", "target", "does", "tight", "effort", "rate"] as const).every(
            (key) => now?.[key] === was[key],
        );
        if (!network || !now || !same || readOnly) {
            throw new Error("It changed while they were worked out: work them out again");
        }
        const { proportional, integral, raises, position, reading } = found;
        commit(changeSequence(network, was.id, { proportional, integral, raises, measured: { position, reading } }));
    };

    const closeMenu = useCallback(() => setMenu(null), []);
    // A canvas that changes size (Piper or Yorg opening beside it, or closing) keeps what was in its middle there.
    const onSize = useCallback((measured: Size) => {
        const was = size.current;
        size.current = measured;
        if (was.width !== measured.width || was.height !== measured.height) {
            // What was just added stays whole in view as Piper opens beside it.
            setView((now) => {
                if (!added.current?.views.has(now)) {
                    return resized(now, was, measured);
                }
                const whole = framedAround(added.current.box);
                added.current.views.add(whole);
                return whole;
            });
        }
    }, []);

    // Framed once it's first shown: all of it, at no more than its own size.
    useEffect(() => {
        if (!network || framed.current) {
            return;
        }
        framed.current = true;
        fit(network);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once
    }, [network]);

    /** A change made to the network as it's drawn (here), as the network's. */
    function back(changed: Network): Network {
        return !network || changed === here ? network! : leave(network, level, changed);
    }

    /** A supernode opened, all of what's in it in view; or, going back out of it, what it's in as it was. */
    function open(id: string) {
        if (!network || id === level) {
            return;
        }
        const out = [level, ...levelsOf(network, level)]; // what's open, and what it's in
        const at = id === "" ? out.length : out.indexOf(id); // going back out: how far
        views.current.set(level, view);
        setMenu(null);
        setInside(id);
        setSelection(new Set(at > 0 ? [out[at - 1]!] : []));
        const was = at > 0 ? views.current.get(id) : undefined;
        if (was) {
            setView(was);
        } else {
            fit(network, id);
        }
    }

    /** A part selected, wherever it's drawn: the supernode it's in opened, unless it's drawn here. */
    function show(id: string) {
        if (!network || !drawn) {
            return;
        }
        const { whole } = wholeOf(id);
        if (!itemsOf(network).some((one) => one.id === whole)) {
            return; // deleted since
        }
        if (!itemsOf(drawn).some((one) => one.id === whole)) {
            open(levelOf(network, id));
        }
        setSelection(new Set([id]));
    }

    /** Where everything chosen is, names and all: of what's drawn on the main diagram, or in a supernode. */
    const boxesOf = (all: Network, only?: ReadonlySet<string>, on = level) => boxesIn(seen(all, on), only);
    const boxesIn = (of: Network, only?: ReadonlySet<string>) => [
        ...of.supers.filter((one) => !only || only.has(one.id)).map(gemBox),
        ...partsOf(spread(of))
            .filter((one) => !only || only.has(one.id) || (one.segment && only.has(one.segment.of)))
            .map(boxOf),
        ...of.notes.filter((one) => !only || only.has(one.id)).map(noteBox),
        ...of.sequences.filter((one) => !only || only.has(one.id)).map((one) => sequenceBox(one, of.units)),
    ];

    const framedAround = (box: Box): View =>
        framing({ x0: box.x0 - 40, y0: box.y0 - 40, x1: box.x1 + 40, y1: box.y1 + 40 }, size.current, 1);

    function fit(of: Network | null = network, on = level) {
        const box = of ? union(boxesOf(of, undefined, on)) : null;
        if (box) {
            setView(framedAround(box));
        } else {
            setView({ x: -size.current.width / 2, y: -size.current.height / 2, zoom: 1 });
        }
    }

    /** A supernode from the library, at a point: dropped on what's selected (a part of it, or among them), one with that in it; on
     * another supernode, one in that; and otherwise an empty one there. */
    function putSuper(at: Point, on: string | null = null, dropped = false) {
        if (!network) {
            return;
        }
        const chosen = wholesOf(selection);
        const part = on === null ? null : wholeOf(on).whole;
        const gem = part !== null && (chosen.size === 1 || !chosen.has(part)) ? superById(network, part) : undefined;
        const among = chosen.size > 1 ? union(boxesOf(network, selection)) : null;
        const over = (part !== null && chosen.has(part)) || (among !== null && inBox(at, among));
        const made = (dropped && over && !gem && gather(network, level, chosen, at)) || addSuper(network, at, level);
        commitInto(made.network, made.id, gem?.id ?? null);
    }

    /** Something new, put in the supernode it was dropped on, if it was on one. */
    function commitInto(made: Network, id: string, gem: string | null) {
        const within = gem === null ? null : putIn(made, gem, new Set([id]));
        commit(within ?? made, [within ? gem! : id]);
    }

    /** What's selected gathered in a new supernode, where it was. */
    function gatherChosen() {
        const made = network && gather(network, level, wholesOf(selection));
        if (made) {
            commit(made.network, [made.id]);
        }
    }

    /** A line drawn to or from a supernode. */
    function joinSuper(from: Hook, to: Hook) {
        const made = network && joinTo(network, from, to);
        if (made) {
            commit(made.network, [made.id]);
        }
    }

    const middle = (): Point => ({
        x: Math.round((view.x + size.current.width / 2 / view.zoom) / 10) * 10,
        y: Math.round((view.y + size.current.height / 2 / view.zoom) / 10) * 10,
    });

    function run(command: MenuCommand, at?: Point) {
        if (!network || !here || !drawn) {
            return;
        }
        const chosen = wholesOf(selection); // a segment's whole
        // What's drawn in a supernode from outside it is only taken out of it, by Delete.
        const guests = guestsOf(network, level);
        const own = new Set([...chosen].filter((one) => !guests.has(one)));
        const some = own.size > 0;
        const turns = [...own].some((one) => joinOf(one) === null && !superById(network, one)); // a supernode doesn't
        switch (command) {
            case "gather":
                gatherChosen();
                return;
            case "open": {
                const gem = drawn.supers.find((one) => chosen.has(one.id));
                if (gem && chosen.size === 1) {
                    open(gem.id);
                }
                return;
            }
            case "copy":
            case "cut":
                if ([...own].some((one) => joinOf(one) === null)) {
                    clipboard = copyItems(network, own);
                    if (command === "cut") {
                        commit(removeItems(network, own), []);
                    }
                }
                return;
            case "paste":
                if (clipboard) {
                    const pasted = pasteItems(here, clipboard, at ?? middle());
                    commit(back(pasted.network), pasted.ids);
                }
                return;
            case "duplicate":
                if (some) {
                    const copied = duplicateItems(here, own, DUPLICATE_BY);
                    commit(back(copied.network), copied.ids);
                }
                return;
            case "rotate":
                if (turns) {
                    commit(rotateItems(network, own));
                }
                return;
            case "flip":
                if (turns) {
                    commit(flipItems(network, own));
                }
                return;
            case "front":
            case "back":
                if (turns) {
                    commit(reorder(network, own, command === "front"));
                }
                return;
            case "delete":
                if (chosen.size > 0) {
                    const { network: cut, rest } = unjoined(network, level, chosen);
                    commit(rest.size > 0 ? removeItems(cut, rest) : cut, []);
                }
                return;
            case "selectAll":
                setSelection(new Set(itemsOf(drawn).map((one) => one.id)));
                return;
            case "fit":
                fit();
                return;
            case "zoomTo": {
                const box = union(boxesOf(network, selection));
                if (box) {
                    setView(zoomToBox(box, size.current));
                }
                return;
            }
        }
    }

    /** A part found: selected, and the view on it, in the supernode it's in. */
    function goTo(id: string) {
        const at = network ? levelOf(network, id) : "";
        const box = network && union(boxesOf(network, new Set([id]), at));
        if (box) {
            open(at);
            setSelection(new Set([id]));
            setView(zoomToBox(box, size.current));
        }
    }

    // The keys: Delete, undo and redo, select all, copy, cut, paste, duplicate, rotate, flip, the order, find, Escape,
    // and the zoom's.
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            if (
                (piperSplit.get() !== null || caliperSplit.get() !== null || sweepShown !== null) &&
                !paneKeys.mine(root.current)
            ) {
                return; // Piper's, Caliper's, or a sweep's plots', beside it
            }
            const mod = event.ctrlKey || event.metaKey;
            const letter = event.key.toLowerCase();
            const handled = () => event.preventDefault();
            if (mod && letter === "f" && !event.shiftKey && !event.altKey) {
                handled();
                document.getElementById(FIND_BOX)?.focus();
                return;
            }
            if (typing(event.target) || event.defaultPrevented) {
                return;
            }
            if (event.key === "Delete" || event.key === "Backspace") {
                handled();
                run("delete");
            } else if (mod && letter === "z") {
                handled();
                step(!event.shiftKey);
            } else if (mod && letter === "y") {
                handled();
                step(false);
            } else if (mod && letter === "a") {
                handled();
                run("selectAll");
            } else if (mod && letter === "c") {
                run("copy");
            } else if (mod && letter === "x") {
                handled();
                run("cut");
            } else if (mod && letter === "v") {
                handled();
                run("paste");
            } else if (mod && letter === "d") {
                handled();
                run("duplicate");
            } else if (!mod && !event.altKey && letter === "r") {
                handled();
                run("rotate");
            } else if (!mod && !event.altKey && letter === "f") {
                handled();
                run("flip");
            } else if (!mod && event.key === "]") {
                handled();
                run("front");
            } else if (!mod && event.key === "[") {
                handled();
                run("back");
            } else if (event.key === "Escape") {
                if (selection.size === 0 && level !== "") {
                    open(levelOf(network!, level));
                } else {
                    setSelection(new Set());
                }
            } else if (
                event.key === "Enter" &&
                !(event.target instanceof Element && event.target.closest("button, a"))
            ) {
                run("open");
            } else if (!mod && (event.key === "+" || event.key === "=")) {
                setView((now) => zoomedAround(now, size.current, now.zoom * 1.25));
            } else if (!mod && event.key === "-") {
                setView((now) => zoomedAround(now, size.current, now.zoom * 0.8));
            } else if (!mod && event.key === "0") {
                fit();
            }
        };
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    });

    // One thing beside the network at a time: Yorg, Piper, or Caliper opened, the sweep's plots close.
    const besideOpen = beside !== null || piperSide !== null || caliperBeside;
    useEffect(() => {
        if (besideOpen) {
            setSweepShown(null);
        }
    }, [besideOpen]);

    /** A sweep's plots, beside the network, in place of what's there. */
    function showSweep(number: number) {
        split.close();
        piperSplit.close();
        caliperSplit.close();
        setSweepShown(number);
    }

    const readSweeps = () => fullflow.sweeps(id).then(setSweeps, () => undefined); // the next time it's opened, then

    /** A sweep starting, of the network as it is now, and its plots opened to fill in as it goes. */
    async function startSweep(asked: Asked, kind: SweepInfo["kind"]) {
        if (!network || !info) {
            return;
        }
        setSweepAsk({ kind, busy: true, problem: null });
        try {
            const setup: SweepSetup = {
                format: 1,
                axes: asked.axes,
                points: asked.points,
                parts: partsNamed(network),
            };
            const made = await fullflow.startSweep(id, {
                name: asked.name,
                kind: asked.kind,
                revision: info.revision,
                network: spread(network),
                series: await runSeries(network, byType),
                anchors: anchorsOf(network, byType),
                setup,
                points: changesOf(network, asked.swept, asked.axes, asked.points, byType, fluids),
            });
            setSweepAsk(null);
            showSweep(made.number);
        } catch (error) {
            setSweepAsk({ kind, busy: false, problem: `The sweep didn't go: ${message(error)}` });
        }
    }

    // A run going: asked how it's going every moment, until it's done (its result kept) or failed (why, said).
    useEffect(() => {
        if (!running) {
            return;
        }
        let current = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const following = running.run.mode === "transient";
        const ask = () => {
            runsApi.status(running.id, following ? liveSoFar.current.rows.length : undefined).then(
                (status) => {
                    if (!current) {
                        return;
                    }
                    if (status.state === "running") {
                        setRunning((now) => (now?.id === running.id ? { ...now, status } : now));
                        if (status.live && status.live.rows.length > 0) {
                            const soFar = liveSoFar.current;
                            soFar.names = status.live.names;
                            soFar.rows = [...soFar.rows, ...status.live.rows];
                            showSoFar(running.network, running.measured);
                        }
                        timer = setTimeout(ask, following ? ASK_LIVE : ASK_EVERY);
                    } else {
                        setRunning(null);
                        if (status.state !== "done") {
                            endLive(null);
                        }
                        if (status.state === "done") {
                            setLast({
                                network: running.network,
                                run: running.run,
                                at: new Date(),
                                result: status.result,
                            });
                            void keep(
                                running.network,
                                status.result,
                                running.as,
                                running.measured,
                                running.assumptions,
                            );
                        } else {
                            setRunProblem(`The run didn't go: ${status.message}`);
                        }
                    }
                },
                (error: unknown) => {
                    if (current) {
                        setRunning(null);
                        setRunProblem(`The run didn't go: ${message(error)}`);
                    }
                },
            );
        };
        timer = setTimeout(ask, following ? ASK_LIVE : ASK_EVERY);
        return () => {
            current = false;
            clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- one loop for each run
    }, [running?.id]);

    // A fit going: asked how it's going every second, until it's done (its best run kept, as a run of its own) or
    // failed.
    useEffect(() => {
        if (!fitting || fitting.result !== null || fitting.failed !== null) {
            return;
        }
        let current = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const ask = () => {
            runsApi.status(fitting.id).then(
                (status) => {
                    if (!current) {
                        return;
                    }
                    const progress = status.progress ?? null;
                    if (status.state === "running") {
                        setFitting((now) => (now?.id === fitting.id ? { ...now, progress } : now));
                        timer = setTimeout(ask, ASK_FIT);
                    } else if (status.state === "done") {
                        setFitting((now) =>
                            now?.id === fitting.id ? { ...now, progress, result: status.result } : now,
                        );
                        setFitOpen(true);
                        void keep(fitting.network, status.result, "new", fitting.measured, fitting.assumptions).then(
                            (kept) => {
                                if (kept) {
                                    setFitting((now) =>
                                        now?.id === fitting.id ? { ...now, kept: `Run ${kept.number} · fit` } : now,
                                    );
                                }
                            },
                        );
                    } else {
                        setFitting((now) =>
                            now?.id === fitting.id ? { ...now, progress, failed: status.message } : now,
                        );
                    }
                },
                (error: unknown) => {
                    if (current) {
                        setFitting((now) => (now?.id === fitting.id ? { ...now, failed: message(error) } : now));
                    }
                },
            );
        };
        timer = setTimeout(ask, ASK_FIT);
        return () => {
            current = false;
            clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- one loop for each fit
    }, [fitting?.id]);

    /** A run, done, kept: in Yorg as a test (transient), and in the history. */
    async function keep(
        ran: Network,
        result: RunResult,
        as: RunAs,
        measured: Record<string, Series>,
        assumptions?: Assumptions,
    ) {
        if (!info) {
            return null;
        }
        try {
            const kept = await keepRun(
                {
                    id,
                    name: info.name,
                    revision: info.revision,
                    folder: info.yorg_folder_id,
                    history: history ?? [],
                },
                ran,
                byType,
                result,
                as,
                measured,
                assumptions,
            );
            setHistory((now) => [kept, ...(now ?? []).filter((one) => one.number !== kept.number)]);
            if (kept.yorg_dataset_id !== null) {
                endLive(kept.yorg_dataset_id, as === "overwrite"); // Yorg beside it plots the run just made, its test now
            }
            if (kept.mode === "steady") {
                setShownRun(kept.number);
            }
            return kept;
        } catch (error) {
            endLive(null);
            setRunProblem(
                `It ran, but wasn't kept: ${message(error)}. Export > Export last run as .csv still saves it.`,
            );
            return null;
        }
    }

    /** A transient run starting: Yorg opens beside the network (or stays), plotting it as it goes, over the last run's
     * test, dashed. */
    function startLive(as: RunAs, ran: Network) {
        const numbers = (history ?? []).map((one) => one.number);
        const number =
            as === "overwrite"
                ? (lastOf(history ?? [], "transient")?.number ?? Math.max(0, ...numbers) + 1)
                : Math.max(0, ...numbers) + 1;
        const run = { label: `Run ${number} · running`, dataset: LIVE };
        liveSoFar.current = { names: [], rows: [] };
        setLiveRun(run);
        const live = {
            id: LIVE,
            name: `${info?.name ?? "Network"} run ${number}, running`,
            version: 0,
            times: [],
            columns: [],
        };
        const change = { runs: [run, ...yorgRuns], dataset: LIVE, overlay: yorgRuns[0]?.dataset ?? null, live };
        if (split.get()?.key === splitKey) {
            split.update(change);
        } else {
            split.open({ key: splitKey, highlight: [], hidden: [], starter: starterPlots(ran, byType), ...change });
        }
    }

    /** The run going's results so far, to Yorg beside the network. */
    function showSoFar(ran: Network, measured: Record<string, Series>) {
        const now = split.get();
        if (now?.key !== splitKey || !now.live) {
            return;
        }
        const { names, rows } = liveSoFar.current;
        split.update({
            live: { ...now.live, version: now.live.version + 1, ...liveColumns(ran, byType, names, rows, measured) },
        });
    }

    /** The run going, ended: Yorg beside the network plots its test (kept), or the last run (none: it closes). Run
     * over the last run's test, that test (dashed beside it) is gone. */
    function endLive(kept: number | null, overwrote = false) {
        setLiveRun(null);
        const now = split.get();
        if (now?.key !== splitKey || now.live === undefined || now.live === null) {
            if (kept !== null && now?.key === splitKey) {
                split.update({ dataset: kept });
            }
            return;
        }
        const plotted = kept ?? yorgRuns[0]?.dataset ?? null;
        if (plotted === null) {
            split.close();
        } else {
            split.update({
                runs: yorgRuns.some((one) => one.dataset === plotted)
                    ? yorgRuns
                    : [{ label: liveRun?.label.replace(" · running", "") ?? "Run", dataset: plotted }, ...yorgRuns],
                dataset: plotted,
                overlay: overwrote || now.overlay === plotted ? null : now.overlay,
                live: null,
            });
        }
    }

    async function startRun(as: RunAs) {
        if (!network) {
            return;
        }
        setRunProblem(null);
        setRunWarnings([]);
        setStarting(true);
        try {
            const series = await runSeries(network, byType);
            const started = await runsApi.start(network, series, anchorsOf(network, byType));
            const measured = measuredPart(network, byType, series);
            setRunWarnings(started.warnings);
            setRunning({
                id: started.id,
                network,
                run: network.run,
                as,
                status: null,
                measured,
                assumptions: started.assumptions,
            });
            if (network.run.mode === "transient") {
                startLive(as, network);
            }
        } catch (error) {
            setRunProblem(`The run didn't go: ${message(error)}`);
        } finally {
            setStarting(false);
        }
    }

    function stopRun() {
        if (running) {
            void runsApi.stop(running.id).catch(() => undefined);
            setRunning(null);
            endLive(null);
        }
    }

    /** A fit starting, of the network as it is now: its knobs turned on the server until it best matches the test. */
    async function startFit(knobs: Knob[]) {
        if (!network) {
            return;
        }
        setFitting(null);
        setRunWarnings([]);
        try {
            const series = await runSeries(network, byType);
            const started = await runsApi.fit(
                network,
                series,
                anchorsOf(network, byType),
                knobs.map((knob) => knobSent(network, knob)),
            );
            setRunWarnings(started.warnings);
            setFitting({
                id: started.id,
                network,
                knobs,
                progress: null,
                result: null,
                failed: null,
                kept: null,
                measured: measuredPart(network, byType, series),
                assumptions: started.assumptions,
            });
        } catch (error) {
            setFitting({
                id: "",
                network,
                knobs,
                progress: null,
                result: null,
                failed: message(error),
                kept: null,
                measured: {},
            });
        }
    }

    function stopFit() {
        if (fitting && fitting.result === null && fitting.failed === null) {
            // Stopped, it gives back the best it found so far, as its result.
            void runsApi.stop(fitting.id).catch(() => undefined);
        }
    }

    // A Vault file's material just added to User-defined, taken by the solids linked to the file once it's listed.
    useEffect(() => {
        if (takingMaterial && network && materials.has(takingMaterial.material)) {
            setTakingMaterial(null);
            commit(refreshSolids(network, takingMaterial.solid, materials));
        }
    }, [takingMaterial, network, materials, commit]);

    if (problem) {
        return (
            <Notice tone="error">
                {problem} <Link to="/fullflow">Back to the networks</Link>
            </Notice>
        );
    }
    if (!network || !here || !drawn || !info || !kinds) {
        return <p className="muted ff-loading">Loading…</p>;
    }

    // Beside the parts: the steady run picked in the history (the last one kept, unless another's picked), or, if it
    // wasn't kept, the last steady run's.
    const shownRecord = history?.find((one) => one.number === shownRun && one.mode === "steady") ?? null;
    const labels = shownRecord
        ? steadyLabels(network, byType, resultOfValues(shownRecord.values))
        : last && last.run.mode === "steady"
          ? steadyLabels(network, byType, last.result)
          : undefined;
    const nameOf = (one: string) =>
        (partById(spread(network), one) ?? partById(network, one) ?? sequenceById(network, one))?.name ?? one;
    const firstOf = (said: ReadonlyMap<string, string>) => {
        const [partId, why] = [...said.entries()][0] ?? [];
        return partId === undefined ? null : partId === "" ? (why ?? null) : `${nameOf(partId)}: ${why}`;
    };
    const steadyMode = network.run.mode === "steady";
    // How each part taken from Piper stands with its Piper part (its dot), and how many of each diagram's do.
    const { states: linkStates, counts: linkCounts } = countLinks(
        network,
        (diagram) => {
            const now = fresh.get(diagram);
            return now && "taken" in now ? now.taken : undefined;
        },
        byType,
    );
    const linkMarks = new Map(
        [...linkStates].map(([partId, state]) => [
            partId,
            { ...linkLook(state), symbol: partById(network, partId)?.piper?.symbol ?? null },
        ]),
    );
    // And each solid linked to a Vault file, with its file; and the files, for Import.
    const linkedFiles = new Map<string, LinkedFile>();
    for (const node of linkedNodes(network)) {
        const key = fileKey(node.vault);
        const state = vaultStateOf(node, freshVault.get(key), materials)!;
        linkStates.set(node.id, state);
        linkMarks.set(node.id, { ...vaultLook(state), symbol: null });
        const { counts } = linkedFiles.get(key) ?? { counts: NO_COUNTS };
        linkedFiles.set(key, {
            key,
            link: node.vault,
            counts: {
                linked: counts.linked + 1,
                edited: counts.edited + (state.edited ? 1 : 0),
                changed: counts.changed + (state.changed && !state.edited ? 1 : 0),
                broken: counts.broken + (state.broken ? 1 : 0),
            },
        });
    }
    /** The view on what was just added, whole, at no more than its own size. */
    const showAdded = (of: Network, ids: ReadonlySet<string>) => {
        const box = union(boxesOf(of, ids));
        if (box) {
            const whole = framedAround(box);
            added.current = { box, views: new WeakSet([whole]) };
            setView(whole);
        }
    };
    /** A diagram's parts added to the network: all of them, laid out as on the P&ID, to the right of what's there. */
    const addAllOf = async (diagram: number) => {
        const now = fresh.get(diagram);
        const found = now && "model" in now ? now : await readDiagram(diagram);
        if ("problem" in found) {
            setPiperProblem(`The Piper diagram couldn't be read: ${found.problem}.`);
            return;
        }
        const added = addFromPiper(here, found.made, found.model, null, null, level);
        const next = back(measuredFromPiper(added.network, byType, added.ids));
        commit(next, added.ids);
        showAdded(next, added.ids);
    };
    /** Parts sent from Piper beside it (dragged, or Add to FullFlow), with the lines between them, at a point. */
    const addSent = async (sent: PiperSent, at: Point) => {
        const now = fresh.get(sent.diagram);
        const found = now && "model" in now ? now : await readDiagram(sent.diagram);
        if ("problem" in found) {
            setPiperProblem(`The Piper diagram couldn't be read: ${found.problem}.`);
            return;
        }
        const picked = modelIdsOf(found.model, sent.ids);
        if (picked.size === 0) {
            setPiperProblem(
                "Nothing selected is in FullFlow's model of the P&ID: a note, a figure, or an instrument alone isn't. Select its valves, tanks, and lines.",
            );
            return;
        }
        const added = addFromPiper(here, found.made, found.model, picked, at, level);
        commit(back(measuredFromPiper(added.network, byType, added.ids)), added.ids);
    };
    fromPiper.current = readOnly
        ? null
        : {
              send: (sent) => {
                  paneKeys.take(root.current); // what's added is selected here: the keys are for it
                  void addSent(sent, middle());
              },
              saved: (diagram) => void readDiagram(diagram),
          };
    const openBeside = (diagram: number) => piperSplit.open({ key: splitKey, diagram });
    const refreshOf = (diagram: PiperDiagram) => {
        const now = fresh.get(diagram.diagram);
        if (now && "model" in now) {
            commit(
                refreshDiagram(
                    network,
                    { diagram: diagram.diagram, name: now.model.name, version: now.model.version },
                    now.taken,
                    byType,
                ),
            );
        }
    };
    const names = new Map(partsOf(network).map((one) => [one.id, one.name]));
    const idle = new Map(
        network.sequences.flatMap((one) => {
            const over = keptOutBy(network, one);
            return over ? [[one.id, `It never moves its valve: ${over.name} is ranked over it`] as const] : [];
        }),
    );
    // A gauge on each part the picked test config measures: filled where it's anchored.
    const gauges = new Map<string, "measured" | "anchored">();
    for (const [key, measured] of Object.entries(test?.measured ?? {})) {
        const partId = key.split(".", 1)[0]!;
        if (measured.channel && gauges.get(partId) !== "anchored") {
            gauges.set(partId, measured.anchor ? "anchored" : "measured");
        }
    }
    const channelUnset = unset.has("")
        ? unset.get("")!
        : unset.size > 0
          ? `Yorg channel not set: ${[...unset.keys()]
                .slice(0, 1)
                .map(nameOf)
                .join("")}${unset.size > 1 ? ` (and ${unset.size - 1} more)` : ""}`
          : null;
    const blocks: RunBlocks = {
        red:
            problems.size > 0
                ? `Underdefined. ${firstOf(problems)}${problems.size > 1 ? ` (and ${problems.size - 1} more)` : ""}`
                : null,
        orange: channelUnset ?? (!steadyMode && info.yorg_folder_id === null ? "Yorg path not set" : null),
    };
    const changedSince = last !== null && last.network !== network;
    const runSaid = running
        ? running.run.mode === "steady"
            ? "Running…"
            : `Running… ${(running.status?.done ?? 0).toFixed(2)} of ${running.run.length} s`
        : starting
          ? "Starting…"
          : last
            ? `${last.run.mode === "steady" ? "Steady run" : `Ran ${last.run.length} s`} at ${last.at.toLocaleTimeString(
                  [],
                  {
                      hour: "numeric",
                      minute: "2-digit",
                  },
              )}${changedSince ? ", changed since" : ""}`
            : null;

    const said =
        status.kind === "saved"
            ? "Saved"
            : status.kind === "waiting"
              ? "Not saved yet"
              : status.kind === "saving"
                ? "Saving…"
                : status.kind === "failed"
                  ? `Not saved: ${status.message}. Trying again with your next change.`
                  : "Not saved";

    const SweepAsked = sweepAsk?.kind === "sensitivity" ? SensitivityDialog : SweepDialog;

    const editor = (
        <section className="ff-editor" ref={root}>
            <header className="ff-toolbar">
                <div className="ff-where">
                    <ImportMenu
                        diagrams={network.piper}
                        fresh={fresh}
                        counts={linkCounts}
                        readOnly={readOnly || !catalog || !library}
                        onConnect={() => setConnecting(true)}
                        onOpen={(diagram) => openBeside(diagram.diagram)}
                        onAddAll={(diagram) => void addAllOf(diagram.diagram)}
                        onRefresh={refreshOf}
                        onDisconnect={(diagram) => commit(disconnectDiagram(network, diagram.diagram))}
                        vault={vaultRows({
                            files: [...linkedFiles.values()],
                            fresh: freshVault,
                            readOnly: readOnly || !library,
                            onRefresh: (key) => {
                                const now = freshVault.get(key);
                                if (now && "file" in now) {
                                    commit(refreshSolids(network, now, materials));
                                }
                            },
                            onUnlink: (key) => {
                                const ids = linkedNodes(network)
                                    .filter((one) => fileKey(one.vault) === key)
                                    .map((one) => one.id);
                                commit(unlinkSolids(network, new Set(ids)));
                            },
                        })}
                    />
                    <Link to={folderUrl(info.folder_id)} className="ff-back" title="Back to the networks">
                        {info.folder ? info.folder.split("/").at(-1) : "Networks"}
                    </Link>
                    <span className="separator" aria-hidden="true">
                        /
                    </span>
                    <span className="ff-name">{info.name}</span>
                    {hold.kind === "yours" && (
                        <span className={`ff-status ff-status-${status.kind}`} role="status">
                            {said}
                        </span>
                    )}
                </div>
                <div className="ff-menus">
                    <RunMenu
                        analyst={me?.is_analyst ?? false}
                        mode={network.run.mode}
                        running={running !== null}
                        starting={starting}
                        blocks={blocks}
                        hasLast={history !== null && lastOf(history, network.run.mode) !== null}
                        onRun={(as) => void startRun(as)}
                        onStop={stopRun}
                    />
                    <PropertiesMenu
                        run={network.run}
                        units={network.units}
                        readOnly={readOnly}
                        onChange={(run) => commit({ ...network, run })}
                        onUnits={(units) => commit({ ...network, units })}
                        fluids={fluids}
                        materials={materials}
                        pickedFluids={network.fluids}
                        pickedMaterials={network.materials}
                        onPick={(which, refs) => commit(setPicked(network, which, refs))}
                    />
                    <StudiesMenu
                        analyst={me?.is_analyst ?? false}
                        fitting={
                            fitting && fitting.result === null && fitting.failed === null
                                ? `Fitting… ${fitting.progress?.tries ?? 0}`
                                : null
                        }
                        onFit={() => setFitOpen(true)}
                        sweeps={sweeps}
                        onSweeps={() => void readSweeps()}
                        onSweep={() => setSweepAsk({ kind: "sweep", busy: false, problem: null })}
                        onSensitivity={() => setSweepAsk({ kind: "sensitivity", busy: false, problem: null })}
                        onShowSweep={showSweep}
                        testsLabel={test ? `Tests: ${test.name}` : "Tests"}
                        tests={(close) => (
                            <TestList
                                tests={network.tests}
                                picked={test}
                                readOnly={readOnly}
                                onDone={close}
                                onPick={(picked) => commit(pickTest(network, picked))}
                                onAdd={() => {
                                    const made = addTest(network);
                                    commit(measuredFromPiper(made.network, byType)); // with what its Piper instruments read
                                    if (!test) {
                                        setChoosingTest(made.id);
                                    }
                                }}
                                onRename={(picked, name) => commit(changeTest(network, picked, { name }))}
                                onChooseTest={setChoosingTest}
                                onRemove={(picked) => commit(removeTest(network, picked))}
                            />
                        )}
                    />
                    <button
                        type="button"
                        className="ff-menu-button"
                        aria-pressed={scriptOpen}
                        title="Show the FullFlow script a run runs"
                        onClick={() => setScriptOpen(!scriptOpen)}
                    >
                        <Icon name="code" /> Script
                    </button>
                    <HistoryMenu
                        history={history}
                        shown={shownRecord?.number ?? null}
                        onShow={(run) => setShownRun(run.number)}
                        network={network}
                        kinds={byType}
                        readOnly={readOnly}
                        onDelete={setDeleting}
                        onApply={(record) => {
                            const found = (record.details.found ?? []).flatMap((one) =>
                                one.value === null || !knobAt(network, byType, one).setting
                                    ? []
                                    : [{ part: one.part, key: one.key, value: one.value }],
                            );
                            const how = record.method === "fit" ? "fit" : "anchor";
                            commit(applyFound(network, found, { how, test: record.test_name, at: record.ran_at }));
                        }}
                    />
                    {runSaid && (
                        <span className="ff-run-said muted" role="status">
                            {runSaid}
                        </span>
                    )}
                </div>
                <div className="ff-tools">
                    <button
                        type="button"
                        aria-label="Undo"
                        title="Undo (Ctrl+Z)"
                        disabled={readOnly || undo.length === 0}
                        onClick={() => step(true)}
                    >
                        <Icon name="undo" />
                    </button>
                    <button
                        type="button"
                        aria-label="Redo"
                        title="Redo (Ctrl+Shift+Z)"
                        disabled={readOnly || redo.length === 0}
                        onClick={() => step(false)}
                    >
                        <Icon name="redo" />
                    </button>
                    <span className="ff-separator" />
                    <button
                        type="button"
                        aria-label="Zoom out"
                        title="Zoom out (-)"
                        onClick={() => setView((now) => zoomedAround(now, size.current, now.zoom * 0.8))}
                    >
                        <Icon name="minus" />
                    </button>
                    <button type="button" className="ff-zoom" title="Fit the network in view (0)" onClick={() => fit()}>
                        {Math.round(view.zoom * 100)}%
                    </button>
                    <button
                        type="button"
                        aria-label="Zoom in"
                        title="Zoom in (+)"
                        onClick={() => setView((now) => zoomedAround(now, size.current, now.zoom * 1.25))}
                    >
                        <Icon name="plus" />
                    </button>
                    <span className="ff-separator" />
                    <FindBox network={network} kinds={byType} onGo={goTo} />
                    <span className="ff-separator" />
                    <ExportMenu
                        onCsv={
                            last
                                ? () =>
                                      download(
                                          `${info.name.replace(/[^\w.-]+/g, "_") || "network"} run.csv`,
                                          resultCsv(last.network, byType, last.result),
                                          "text/csv",
                                      )
                                : null
                        }
                        scriptBlocked={blocks.red}
                        onScript={() => {
                            setProblem(null);
                            downloadScript(network, byType, info.name).catch((error: unknown) =>
                                setProblem(message(error)),
                            );
                        }}
                        onYorgPath={readOnly ? null : () => setSettingPath(true)}
                        onOpenYorg={
                            yorgRuns.length === 0
                                ? null
                                : () =>
                                      split.open({
                                          key: splitKey,
                                          runs: yorgRuns,
                                          dataset: yorgRuns[0]!.dataset,
                                          overlay: null,
                                          highlight: [],
                                          hidden: [],
                                          starter: starterPlots(network, byType),
                                      })
                        }
                    />
                </div>
            </header>
            {linkingSolid !== null && (
                <VaultLinkDialog
                    node={partById(network, linkingSolid)?.name ?? "the solid"}
                    last={(() => {
                        const solid = network.nodes.find((one) => one.id === linkingSolid);
                        if (solid?.vault) {
                            return { file: solid.vault.file, configuration: solid.vault.configuration || null };
                        }
                        if (lastVault) {
                            return lastVault;
                        }
                        const measured = latestMeasured(network);
                        if (measured) {
                            return { file: measured.file, configuration: measured.configuration || null };
                        }
                        const linked = linkedNodes(network).at(-1);
                        return linked
                            ? { file: linked.vault.file, configuration: linked.vault.configuration || null }
                            : null;
                    })()}
                    materials={materials}
                    units={network.units}
                    onCancel={() => setLinkingSolid(null)}
                    onLink={(solid) => {
                        setLastVault({ file: solid.file, configuration: solid.configuration || null });
                        setFreshVault((now) => new Map(now).set(fileKey(solid), solid));
                        commit(linkSolid(network, linkingSolid, linkOfSolid(solid, materials)));
                        setLinkingSolid(null);
                    }}
                />
            )}
            {pickingFile && measuring && measuringPart && (
                <MeasureDialog
                    field={fieldNamed(measuringPart, measuring.field)}
                    last={measuredAt(measuringPart, measuring.field.key) ?? latestMeasured(network)}
                    onCancel={() => setPickingFile(false)}
                    onMeasure={(on) => {
                        setLastVault(on);
                        setPickingFile(false);
                        const { key, quantity } = measuring.field;
                        caliperSplit.open({
                            key: splitKey,
                            ...on,
                            wants: wantsOf(measuringPart, key, quantity)!,
                            field: fieldNamed(measuringPart, measuring.field),
                            unit: {
                                label: unitLabel(quantity, network.units),
                                scale: toShown(quantity, 1, network.units),
                            },
                        });
                    }}
                />
            )}
            {addingMaterial?.material && (
                <EntryDialog
                    kind="material"
                    entry={null}
                    draft={addingMaterial.material}
                    onClose={() => setAddingMaterial(null)}
                    onSaved={(saved) => {
                        setTakingMaterial({ solid: addingMaterial, material: `user:${saved.id}` });
                        setAddingMaterial(null);
                        fullflow.library().then(setLibrary, () => setTakingMaterial(null));
                    }}
                />
            )}
            {(connecting || (asked && !connectedAlready && !readOnly && catalog && library)) && (
                <ConnectPiperDialog
                    locked={connecting ? null : asked}
                    connected={new Set(network.piper.map((one) => one.diagram))}
                    onCancel={() => {
                        setConnecting(false);
                        piperSplit.answered();
                    }}
                    onConnect={async (diagram, addAll) => {
                        const found = await readDiagram(diagram.id);
                        if ("problem" in found) {
                            throw new Error(`It couldn't be read: ${found.problem}`);
                        }
                        const connected = connectDiagram(here, {
                            diagram: diagram.id,
                            name: found.model.name,
                            version: found.model.version,
                        });
                        if (addAll) {
                            const added = addFromPiper(connected, found.made, found.model, null, null, level);
                            const next = back(measuredFromPiper(added.network, byType, added.ids));
                            commit(next, added.ids);
                            showAdded(next, added.ids);
                        } else {
                            commit(back(connected));
                        }
                        setConnecting(false);
                        openBeside(diagram.id); // its parts to drag in
                    }}
                />
            )}
            {settingPath && (
                <YorgPathDialog
                    folder={info.yorg_folder_id}
                    onCancel={() => setSettingPath(false)}
                    onSet={async (folder) => {
                        setInfo(await fullflow.change(id, { yorg_folder_id: folder }));
                        setSettingPath(false);
                    }}
                />
            )}
            {fitOpen && (
                <FitDialog
                    network={network}
                    kinds={byType}
                    fitting={fitting}
                    blocked={running ? "A run is going: wait for it, or stop it" : (blocks.red ?? blocks.orange)}
                    onStart={(knobs) => void startFit(knobs)}
                    onStop={stopFit}
                    onApply={(found) => {
                        commit(
                            applyFound(network, found, {
                                how: "fit",
                                test: activeTest(fitting?.network ?? network)?.name ?? "",
                                at: new Date().toISOString(),
                            }),
                        );
                        setFitting(null);
                        setFitOpen(false);
                    }}
                    onClose={() => {
                        setFitOpen(false);
                        if (fitting && (fitting.result !== null || fitting.failed !== null)) {
                            setFitting(null);
                        }
                    }}
                />
            )}
            {sweepAsk && (
                <SweepAsked
                    key={sweepAsk.kind}
                    settings={settingsOf(network, byType, fluids)}
                    selected={selection}
                    units={network.units}
                    steady={steadyMode}
                    length={network.run.length}
                    each={last?.result.elapsed ?? null}
                    blocked={running ? "A run is going: wait for it, or stop it" : (blocks.red ?? channelUnset)}
                    problem={sweepAsk.problem}
                    busy={sweepAsk.busy}
                    onStart={(asked) => void startSweep(asked, sweepAsk.kind)}
                    onCancel={() => setSweepAsk(null)}
                />
            )}
            {choosingTest !== null && (
                <LinkChannel
                    label="Test"
                    length={network.run.mode === "steady" ? network.run.dt : network.run.length}
                    forTest={network.tests.find((one) => one.id === choosingTest)?.name ?? "the test config"}
                    linked={(() => {
                        const chosen = network.tests.find((one) => one.id === choosingTest);
                        return chosen && chosen.dataset !== null
                            ? {
                                  source: "yorg",
                                  dataset: chosen.dataset,
                                  test: chosen.test,
                                  channel: "",
                                  start: chosen.start,
                              }
                            : null;
                    })()}
                    onCancel={() => setChoosingTest(null)}
                    onLink={(picked) => {
                        commit(
                            changeTest(network, choosingTest, {
                                dataset: picked.dataset,
                                test: picked.test,
                                start: picked.start,
                            }),
                        );
                        setChoosingTest(null);
                    }}
                />
            )}
            {hold.kind === "theirs" && (
                <div className="ff-banner">
                    <Notice tone="warning">
                        {hold.by} is editing this network: you can look at it, and edit it
                        {asked && !connectedAlready ? ` (and connect ${asked.name} to it)` : ""} once they&apos;re done.{" "}
                        {me?.is_admin && (
                            <button type="button" className="button-small" onClick={() => void take(true)}>
                                Take over
                            </button>
                        )}
                    </Notice>
                </div>
            )}
            {hold.kind === "deleted" && (
                <div className="ff-banner">
                    <Notice tone="warning">
                        This network is deleted: restore it from <Link to="/fullflow/deleted">Deleted networks</Link> to
                        edit it.
                    </Notice>
                </div>
            )}
            {piperProblem && (
                <div className="ff-banner">
                    <Notice tone="error">
                        {piperProblem}{" "}
                        <button type="button" className="button-small" onClick={() => setPiperProblem(null)}>
                            OK
                        </button>
                    </Notice>
                </div>
            )}
            {runProblem && (
                <div className="ff-banner">
                    <Notice tone="error">
                        {runProblem}{" "}
                        <button type="button" className="button-small" onClick={() => setRunProblem(null)}>
                            OK
                        </button>
                    </Notice>
                </div>
            )}
            {runWarnings.length > 0 && (
                <div className="ff-banner">
                    <Notice tone="warning">
                        {runWarnings.join(" ")}{" "}
                        <button type="button" className="button-small" onClick={() => setRunWarnings([])}>
                            OK
                        </button>
                    </Notice>
                </div>
            )}
            {last && last.result.notes.length > 0 && !running && (
                <div className="ff-banner">
                    <Notice tone="warning">{last.result.notes.join(" ")}</Notice>
                </div>
            )}
            {status.kind === "stopped" && (
                <div className="ff-banner">
                    <Notice tone="error">
                        {status.message}{" "}
                        <button type="button" className="button-small" onClick={() => window.location.reload()}>
                            Reload
                        </button>
                    </Notice>
                </div>
            )}
            <div className="ff-body">
                <div className="ff-main">
                    <div className={`ff-stage${level === "" ? "" : " ff-stage-inside"}`}>
                        <Canvas
                            network={spread(drawn)}
                            whole={network}
                            level={level}
                            guests={guestsOf(network, level)}
                            onOpen={open}
                            onDropSuper={(at, on) => putSuper(at, on, true)}
                            onInto={(ids, gem) => {
                                const within = putIn(network, gem, ids);
                                if (within) {
                                    commit(within, [gem]);
                                }
                            }}
                            names={names}
                            kinds={byType}
                            problems={new Map([...problems, ...saidOfSupers(network, problems)])}
                            unset={new Map([...unset, ...saidOfSupers(network, unset)])}
                            selection={selection}
                            view={view}
                            readOnly={readOnly}
                            onSelect={(ids) => setSelection(new Set(ids))}
                            onMove={(ids, dx, dy) => commit(back(moveItems(here, ids, dx, dy)))}
                            onWire={(from, to) => {
                                if ([from, to].some((one) => superById(network, one.part))) {
                                    joinSuper(from, to);
                                    return;
                                }
                                const [a, b] = [endWanted(network, level, from), endWanted(network, level, to)];
                                commitCut(back(domainsAcross(wire(here, a, b))));
                            }}
                            onWireNew={(from, at) => {
                                const made = wireNew(here, from, at);
                                if (made) {
                                    commit(back(domainsAcross(made.network)), [made.id]);
                                }
                            }}
                            onView={setView}
                            onSize={onSize}
                            onDropBlock={(block, at, gem) => {
                                const made = addPart(here, block, at);
                                commitInto(back(made.network), made.id, gem);
                            }}
                            onDropNote={(kind, at, gem) => {
                                const made = addNote(here, kind, at);
                                commitInto(back(made.network), made.id, gem);
                            }}
                            onMenu={setMenu}
                            results={labels}
                            gauges={gauges}
                            links={linkMarks}
                            onDropPiper={(sent, at) => void addSent(sent, at)}
                            sequencing={{
                                sequences: drawn.sequences,
                                idle,
                                canJoin: (from, to) =>
                                    superById(network, to) !== undefined || joined(network, from, to) !== null,
                                onJoin: (from, to) => {
                                    const gem = superById(network, to);
                                    if (gem) {
                                        const one = sequenceById(network, from.sequence)!;
                                        joinSuper(
                                            { part: one.id, end: null },
                                            { part: gem.id, port: nearestGemPort(gem, one) },
                                        );
                                        return;
                                    }
                                    const made = joined(network, from, to);
                                    if (made) {
                                        commit(made.network, [made.id]);
                                    }
                                },
                            }}
                            onDropSequence={putSequence}
                        />
                        {level !== "" && (
                            <nav className="ff-level" aria-label="Supernode">
                                {[...levelsOf(network, level).reverse(), null].map((one, index, all) => {
                                    // The main diagram, then each supernode it's in: the last is where Esc goes.
                                    const to = index === 0 ? "" : all[index - 1]!;
                                    return (
                                        <button
                                            key={to}
                                            type="button"
                                            title={`Back to ${to === "" ? "the main diagram" : superById(network, to)?.name}${one === null ? " (Esc)" : ""}`}
                                            onClick={() => open(to)}
                                        >
                                            ← {to === "" ? "Main diagram" : superById(network, to)?.name}
                                        </button>
                                    );
                                })}
                                <span className="ff-level-name">
                                    <GemIcon />
                                    {superById(network, level)?.name}
                                </span>
                            </nav>
                        )}
                    </div>
                    {scriptOpen && (
                        <ScriptDock
                            network={network}
                            kinds={byType}
                            name={info.name}
                            onClose={() => setScriptOpen(false)}
                        />
                    )}
                </div>
                <aside className="ff-side">
                    <Library
                        readOnly={readOnly}
                        onAdd={(block) => {
                            const made = addPart(here, block, middle());
                            commit(back(made.network), [made.id]);
                        }}
                        onNote={(kind) => {
                            const made = addNote(here, kind, middle());
                            commit(back(made.network), [made.id]);
                        }}
                        onSuper={() => putSuper(middle())}
                        steady={steadyMode}
                        onSequence={(kind) => {
                            // With a part selected, it's connected there; a link, with one and a valve, between the two.
                            const chosen = [...selection].filter((one) => partById(spread(drawn), one));
                            const [first, second] = chosen;
                            const linked =
                                kind === "link" && chosen.length === 2
                                    ? (linkParts(here, first!, second!) ?? linkParts(here, second!, first!))
                                    : null;
                            if (linked) {
                                commit(back(linked.network), [linked.id]);
                            } else {
                                putSequence(kind, middle(), chosen.length === 1 ? first! : null);
                            }
                        }}
                    />
                    <Inspector
                        network={network}
                        kinds={byType}
                        fluids={fluids}
                        materials={materials}
                        onMix={(part, mix) => commit(setMix(network, part, mix))}
                        onRole={(part, role) => commit(setRole(network, part, role))}
                        onSegments={(part, count) => commitCut(back(setSegments(here, part, count)))}
                        onSelect={show}
                        onExpel={(gem) => {
                            const out = expel(network, gem);
                            commit(out.network, out.ids);
                            showAdded(out.network, out.ids);
                        }}
                        onNetworkChange={commit}
                        analyst={me?.is_analyst ?? false}
                        gains={gains}
                        onGains={(sequence) => void findGains(sequence)}
                        problems={problems}
                        unset={unset}
                        selection={selection}
                        readOnly={readOnly}
                        name={info.name}
                        description={info.description}
                        onRename={(part, name) => commit(rename(network, part, name))}
                        onType={(part, choice) =>
                            commit(setType(network, part, choice, choice ? byType.get(choice.type) : undefined))
                        }
                        onSetting={(part, key, value) => commit(setSetting(network, part, key, value))}
                        onSize={(part, change) => commit(setCd(network, part, change))}
                        onApart={(part, apart) => commit(setApart(network, part, apart))}
                        onRevert={(part, key) => commit(revertFit(network, part, key))}
                        onConnect={(edge, end, attach) => commitCut(back(connect(here, edge, end, attach)))}
                        onReverse={(edge) => commit(reverse(network, edge))}
                        onDescribe={(part, text) => commit(describe(network, part, text))}
                        onFields={(part, fields) => commit(setFields(network, part, fields))}
                        onInput={(part, key, input, constant) =>
                            commit(
                                setInput(
                                    constant ? setSetting(network, part, constant[0], constant[1]) : network,
                                    part,
                                    key,
                                    input,
                                ),
                            )
                        }
                        onNote={(note, change) => commit(changeNote(network, note, change))}
                        onUnits={(units: NetworkUnits) => commit({ ...network, units })}
                        onNetwork={async (change) => setInfo(await fullflow.change(id, change))}
                        test={test}
                        testChannels={testChannels}
                        onMeasured={(part, link, measured) => commit(setMeasured(network, part, link, measured))}
                        onFollow={(key, channel) => commit(setFollows(network, key, channel))}
                        onAddTest={() => {
                            const made = addTest(network);
                            commit(measuredFromPiper(made.network, byType)); // with what its Piper instruments read
                            setChoosingTest(made.id);
                        }}
                        onVaultLink={readOnly || !library ? undefined : (partId) => setLinkingSolid(partId)}
                        linkOf={(part) => {
                            const state = linkStates.get(part.id);
                            if (!isEdge(part) && part.domain === "thermal" && part.role === "interior") {
                                const now = part.vault ? freshVault.get(fileKey(part.vault)) : undefined;
                                const solid = now && "file" in now ? now : null;
                                return (
                                    <VaultLinkField
                                        link={part.vault}
                                        fresh={now}
                                        state={state ?? null}
                                        readOnly={readOnly || !library}
                                        onRevert={() =>
                                            commit(
                                                linkSolid(
                                                    network,
                                                    part.id,
                                                    solid ? linkOfSolid(solid, materials) : part.vault!,
                                                ),
                                            )
                                        }
                                        onUnlink={() => commit(unlinkSolids(network, new Set([part.id])))}
                                        onAddMaterial={
                                            solid?.material && matchMaterial(solid.material.name, materials) === null
                                                ? () => setAddingMaterial(solid)
                                                : null
                                        }
                                    />
                                );
                            }
                            if (!state || !part.piper) {
                                return null;
                            }
                            const now = fresh.get(part.piper.diagram);
                            const taken = now && "taken" in now ? now.taken.get(part.piper.id) : undefined;
                            const diagram =
                                (now && "model" in now ? now.model.name : undefined) ??
                                network.piper.find((one) => one.diagram === part.piper!.diagram)?.name ??
                                "a diagram";
                            return (
                                <PiperLinkField
                                    diagram={diagram}
                                    state={state}
                                    readOnly={readOnly}
                                    onRevert={
                                        state.broken && !state.edited
                                            ? null
                                            : () => commit(revertToLink(network, part.id, taken, byType.get(part.type)))
                                    }
                                />
                            );
                        }}
                        onPickTest={() => test && setChoosingTest(test.id)}
                        measurableOf={(part) => ({
                            can: (key, quantity) => wantsOf(part, key, quantity) !== null,
                            dot: (key) => {
                                const from = measuredAt(part, key);
                                return from && <CaliperDot from={from} versions={versions} />;
                            },
                            measure: (field) => {
                                setMeasuring({ part: part.id, field });
                                setPickingFile(true);
                            },
                        })}
                    />
                </aside>
            </div>
            {losing && (
                <Dialog
                    title="Segments with test channels"
                    confirm="Change it anyway"
                    danger
                    onConfirm={() => {
                        commit(losing.changed);
                        setLosing(null);
                    }}
                    onCancel={() => setLosing(null)}
                    help={
                        <MenuHelp
                            label="Segments with test channels"
                            title="Changing segment counts"
                            bullets={[
                                "Removing or shrinking segments removes the test channels attached to them.",
                                "Area-to-area wired nodes keep matching segment counts together.",
                                "You can press Ctrl+Z right after to restore the old segments and links.",
                            ]}
                        />
                    }
                >
                    <p>
                        {losing.names.join(", ")} {losing.names.length === 1 ? "is" : "are"} measured by a test, and{" "}
                        {losing.names.length === 1 ? "goes" : "go"} with this change: what{" "}
                        {losing.names.length === 1 ? "it's" : "they're"} measured by would be cleared.
                    </p>
                </Dialog>
            )}
            {deleting && <DeleteRunDialog run={deleting} onDelete={deleteRun} onDone={() => setDeleting(null)} />}
            {menu && (
                <CanvasContextMenu
                    menu={menu}
                    readOnly={readOnly}
                    canPaste={clipboard !== null}
                    canGather={gather(network, level, wholesOf(selection)) !== null}
                    close={closeMenu}
                    run={(command) => run(command, menu.point)}
                />
            )}
        </section>
    );
    // A sweep's plots beside it, in a split screen of FullFlow's own.
    return (
        <SplitFrame
            left={editor}
            right={
                sweepShown === null ? null : (
                    <SweepViewer
                        key={sweepShown}
                        networkId={id}
                        number={sweepShown}
                        network={network}
                        kinds={byType}
                        settings={settingsOf(network, byType, fluids)}
                        selection={selection}
                        readOnly={readOnly}
                        mayStop={(sweep) => me?.is_admin || (me != null && sweep.created_by?.id === me.id)}
                        onSelect={show}
                        onUse={(used) => commit(used)}
                        onGone={() => setSweepShown(null)}
                        onClose={() => setSweepShown(null)}
                    />
                )
            }
            rightLabel="Sweep"
        />
    );
}
