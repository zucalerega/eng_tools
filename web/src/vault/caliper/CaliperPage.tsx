import { createPortal } from "react-dom";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Notice, usePopover } from "../../components";
import { Link, navigate, useSearch } from "../../router";
import { vaultApi, type CaliperConfigurations, type CaliperModel, type FileDetail } from "../api";
import { FileIcon, OpenInSolidWorks } from "../components";
import { caliperUrl, fileFormat, fileUrl, kindOf, sheetFormat } from "../paths";
import { paneKeys } from "../../split";
import { useVault } from "../store";
import { About, Details } from "./About";
import { ComponentTree } from "./ComponentTree";
import { useBelowTopBar } from "./layout";
import { assemblyModel, cadModel, partModel } from "./load";
import { formatMass, MASS_UNITS, massUnitsFor, type MassUnits } from "./mass";
import { MassPanel } from "./MassPanel";
import { PartMenu } from "./PartMenu";
import { weigh, weighNode, type PartWeight, type Weighing } from "./weigh";
import { formatLength, measureOne, measureTwo, UNITS } from "./measure";
import { MeasurePanel } from "./MeasurePanel";
import { initiallyHidden, shownNodes, tally, walk, type Model, type Node, type Units } from "./model";
import { spaceInside } from "./space";
import { TakePanel, type Taking } from "./TakePanel";
import { Viewer, type Pick, type Section, type View } from "./viewer";
import "./caliper.css";

// Caliper: a part or assembly in 3D, in the browser, to look at and measure, not to change. SolidWorks parts and
// assemblies show their versions' 3D models: the ones Vault for SolidWorks makes, or else the server reads one from the
// 3D view SolidWorks saved in the file, or another configuration's from the solid SolidWorks kept of it. STEP, IGES, and
// STL files are read as they are. At /vault/caliper/<file id>, with ?version= and ?configuration= for which. Drawings
// and DXF files are flat: DrawingPage shows them.
//
// What it shows has to be what's in the vault now, and say so (About): with no version asked for it's the latest
// version, never an older one in its place; an assembly's latest version shows each part and sub-assembly at its own
// latest version, as SolidWorks opens it; and a version checked in while the page is open is offered at once.

// The vault's routes send drawings and DXF files to their own page, without this one or three.js; here it's only for a
// file the vault's index doesn't have (one in the trash, say).
const DrawingPage = lazy(() => import("./DrawingPage").then((module) => ({ default: module.DrawingPage })));

export function CaliperPage({ id }: { id: number }) {
    const params = new URLSearchParams(useSearch());
    return (
        <CaliperFile
            id={id}
            askedVersion={Number(params.get("version")) || null}
            askedConfiguration={params.get("configuration") || null}
            show={(version, configuration) =>
                navigate(caliperUrl(id, version ?? undefined, configuration ?? undefined))
            }
        />
    );
}

/** A file in Caliper: at its own page, or beside another app, to take a measurement for (taking: Beside.tsx). */
export function CaliperFile({
    id,
    askedVersion,
    askedConfiguration,
    show,
    taking,
}: {
    id: number;
    askedVersion: number | null;
    askedConfiguration: string | null;
    show(version: number | null, configuration: string | null): void;
    taking?: Taking;
}) {
    const [detail, setDetail] = useState<FileDetail | null>(null);
    const [models, setModels] = useState<CaliperModel[] | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    // Versions the server couldn't read a model from ("<file id>:<version>", and with ":<configuration>" in one asked
    // for), with why; and the ones asked for, once each.
    const [unreadable, setUnreadable] = useState<ReadonlyMap<string, string>>(new Map());
    const asked = useRef(new Set<string>());
    // The configurations of the version shown ("<file id>:<version>"), as its file lists them; null where they couldn't
    // be had, and those with models are offered.
    const [listed, setListed] = useState<{ key: string; found: CaliperConfigurations | null } | null>(null);
    const page = useRef<HTMLDivElement>(null);
    useBelowTopBar(page);
    // The file's latest version as the vault's index has it, which keeps current while the page is open: once it's
    // past the one this page loaded, the page says so, and loads again when asked (fresh).
    const newest = useVault().files.get(id)?.version;
    const [fresh, setFresh] = useState(0);
    // The header's places for what the view shows (the version, how much of it), and for its mass.
    const [aboutSlot, setAboutSlot] = useState<HTMLElement | null>(null);
    const [massSlot, setMassSlot] = useState<HTMLElement | null>(null);

    useEffect(() => {
        let current = true;
        (async () => {
            const loaded = await vaultApi.file(id);
            const kind = kindOf(loaded.file.name);
            const found = kind === "part" || kind === "assembly" ? (await vaultApi.caliperModels(id)).models : [];
            if (current) {
                setDetail(loaded);
                setModels(found);
            }
        })().catch((error: Error) => current && setProblem(error.message));
        return () => {
            current = false;
        };
    }, [id, fresh]);

    // A SolidWorks version without a model: the server reads one from the file, once. So does one without a model in
    // the configuration asked for, where the file kept that configuration.
    const current = detail?.file.id === id ? detail : null;
    const kindHere = current ? kindOf(current.file.name) : null;
    const solidWorks = kindHere === "part" || kindHere === "assembly";
    const wanted = current ? (askedVersion ?? current.file.version) : null;
    const why = (version: number, configuration: string | null = null) =>
        unreadable.get(modelKey(id, version, configuration));
    const reading =
        models !== null &&
        wanted !== null &&
        solidWorks &&
        !models.some(
            (model) =>
                model.version === wanted && (askedConfiguration === null || model.configuration === askedConfiguration),
        ) &&
        why(wanted, askedConfiguration) === undefined;
    useEffect(() => {
        const key = wanted === null ? null : modelKey(id, wanted, askedConfiguration);
        if (!reading || wanted === null || key === null || asked.current.has(key)) {
            return;
        }
        asked.current.add(key);
        vaultApi.makeCaliperModel(id, wanted, askedConfiguration ?? undefined).then(
            (model) =>
                setModels((found) =>
                    [
                        ...(found ?? []).filter(
                            (m) => m.version !== model.version || m.configuration !== model.configuration,
                        ),
                        model,
                    ].sort((a, b) => b.version - a.version),
                ),
            (error: Error) => setUnreadable((found) => new Map([...found, [key, error.message]])),
        );
    }, [reading, id, wanted, askedConfiguration]);

    // The configurations of the version shown, to choose from (once it's known which that is).
    const shown = current && models && solidWorks && !(reading && askedConfiguration === null) ? wanted : null;
    useEffect(() => {
        if (shown === null) {
            return;
        }
        let live = true;
        const key = `${id}:${shown}`;
        vaultApi.caliperConfigurations(id, shown).then(
            (found) => live && setListed({ key, found }),
            () => live && setListed({ key, found: null }), // those with models are offered
        );
        return () => {
            live = false;
        };
    }, [id, shown]);

    if (problem) {
        return (
            <div className="caliper-page-message">
                <Notice tone="error">{problem}</Notice>
            </div>
        );
    }
    if (!detail || !models) {
        return <p className="muted caliper-page-message">Loading…</p>;
    }
    const file = detail.file;
    const kind = kindOf(file.name);
    const cad = fileFormat(file.name) !== null;
    if (sheetFormat(file.name) !== null) {
        return (
            <Suspense fallback={<p className="muted caliper-page-message">Loading…</p>}>
                <DrawingPage id={id} />
            </Suspense>
        );
    }
    if (kind !== "part" && kind !== "assembly" && !cad) {
        return (
            <div className="caliper-page-message">
                <Notice tone="info">
                    Caliper shows SolidWorks parts, assemblies, and drawings, and STEP, IGES, STL, and DXF files, and{" "}
                    {file.name} isn't one. <Link to={fileUrl(file.id)}>Back to {file.name}</Link>
                </Notice>
            </div>
        );
    }

    if (reading && askedConfiguration === null) {
        return (
            <p className="muted caliper-page-message">
                Reading the 3D view SolidWorks saved in v{wanted} of {file.name}…
            </p>
        );
    }

    // The version asked for, or the latest: never another in its place, so what's shown unasked is what's current.
    const version = askedVersion ?? file.version;
    const here = models.filter((model) => model.version === version);
    const fromFile = listed?.key === `${id}:${version}` ? listed.found : null;
    const savedIn = fromFile?.configurations.find((c) => c.active)?.name;
    // The configuration asked for; or else the one SolidWorks saved the file in, or the first made (which it usually
    // is).
    const chosen =
        askedConfiguration === null
            ? (here.find((model) => model.configuration === savedIn) ?? here[0] ?? null)
            : (here.find((model) => model.configuration === askedConfiguration) ?? null);
    const withModels = [...new Set(models.map((model) => model.version))];
    // The configurations to choose from: the file's, then any others with models, and the one asked for. Those without
    // a model the server can read say so: SolidWorks didn't keep them, or the server said why not.
    const configurations = [
        ...new Set([
            ...(fromFile?.configurations.map((c) => c.name) ?? []),
            ...here.map((model) => model.configuration),
            ...(askedConfiguration === null ? [] : [askedConfiguration]),
        ]),
    ];
    const without = (name: string) =>
        !here.some((model) => model.configuration === name) &&
        (why(version, name) !== undefined ||
            fromFile?.configurations.some((c) => c.name === name && !c.saved && !c.model) === true);
    const showing = chosen?.configuration ?? askedConfiguration ?? savedIn ?? "";
    const saved = detail.versions.find((v) => v.number === version);

    return (
        <div className="caliper" ref={page}>
            <header className="caliper-head">
                <h1>
                    <FileIcon name={file.name} />
                    <Link to={fileUrl(file.id)} title="This file's page: its history, what it uses, where it's used">
                        {file.name}
                    </Link>
                </h1>
                {!taking && (
                    <label className="caliper-choice">
                        Version
                        <select
                            value={version}
                            onChange={(event) => show(Number(event.target.value), askedConfiguration)}
                        >
                            {detail.versions.map((v) => (
                                <option key={v.number} value={v.number}>
                                    v{v.number}
                                    {!cad && why(v.number) !== undefined ? " (no 3D model)" : ""}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                {!cad && configurations.length > 1 && (
                    <label className="caliper-choice">
                        Configuration
                        <select value={showing} onChange={(event) => show(taking ? null : version, event.target.value)}>
                            {configurations.map((name) => (
                                <option key={name} value={name}>
                                    {name}
                                    {without(name) ? " (no 3D model)" : ""}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                {!cad && configurations.length === 1 && <span className="muted">{configurations[0]}</span>}
                <span className="caliper-head-about" ref={setAboutSlot} />
                <span className="caliper-head-actions">
                    {taking ? (
                        <button type="button" className="button-small" onClick={taking.close}>
                            Close
                        </button>
                    ) : (
                        <>
                            <span className="caliper-head-mass" ref={setMassSlot} />
                            <OpenInSolidWorks path={file.path} />
                            <a className="button" href={vaultApi.downloadUrl(file.id, version)} download>
                                Download
                            </a>
                        </>
                    )}
                </span>
            </header>
            {newest !== undefined && newest > file.version && (
                <Notice tone="warning">
                    Version {newest} of {file.name} was checked in while this page was open.{" "}
                    <button
                        type="button"
                        className="button-small"
                        onClick={() => {
                            setFresh((n) => n + 1);
                            show(null, askedConfiguration);
                        }}
                    >
                        Show version {newest}
                    </button>
                </Notice>
            )}
            {reading ? (
                <p className="muted caliper-page-message">
                    Reading the {askedConfiguration} configuration of v{version} of {file.name}…
                </p>
            ) : !cad && !chosen ? (
                <NoModel
                    name={file.name}
                    path={file.path}
                    version={version}
                    configuration={askedConfiguration}
                    why={why(version, askedConfiguration) ?? null}
                    withModels={withModels}
                    configurationsWithModels={here.map((model) => model.configuration)}
                    id={file.id}
                />
            ) : (
                <CaliperView
                    key={`${version}|${chosen?.configuration ?? ""}|${fresh}`}
                    fileId={file.id}
                    name={file.name}
                    version={version}
                    latest={file.version}
                    model={chosen}
                    saved={saved ? { at: saved.created_at, by: saved.author.name } : null}
                    aboutSlot={aboutSlot}
                    massSlot={massSlot}
                    taking={taking}
                />
            )}
        </div>
    );
}

/** What a model is asked for by: a file's version, and the configuration asked for, if one was. */
const modelKey = (id: number, version: number, configuration: string | null = null) =>
    configuration === null ? `${id}:${version}` : `${id}:${version}:${configuration}`;

function NoModel({
    id,
    name,
    path,
    version,
    configuration,
    why,
    withModels,
    configurationsWithModels,
}: {
    id: number;
    name: string;
    path: string;
    version: number;
    configuration: string | null; // the one asked for
    why: string | null; // what the server said when it couldn't read one from the file
    withModels: number[];
    configurationsWithModels: string[]; // of this version
}) {
    return (
        <div className="caliper-page-message">
            <Notice tone="info">
                <p>
                    {configuration === null
                        ? `v${version} of ${name} has no 3D model.`
                        : `The ${configuration} configuration of v${version} of ${name} has no 3D model.`}
                </p>
                {why && <p>{why}</p>}
                {configuration === null ? (
                    <p>
                        Vault for SolidWorks makes models too: when it checks a part or assembly in, or when you open it
                        in SolidWorks and click Make 3D view on the Vault tab.
                    </p>
                ) : (
                    <p>
                        Vault for SolidWorks makes models too, of the configuration SolidWorks shows when it checks a
                        part or assembly in.
                    </p>
                )}
                <p>
                    <OpenInSolidWorks path={path} />
                </p>
                {configuration !== null && configurationsWithModels.length > 0 && (
                    <p>
                        These configurations of v{version} have one:{" "}
                        {configurationsWithModels.map((other, i) => (
                            <span key={other}>
                                {i > 0 && ", "}
                                <Link to={caliperUrl(id, version, other)}>{other}</Link>
                            </span>
                        ))}
                    </p>
                )}
                {configuration === null && withModels.length > 0 && (
                    <p>
                        These versions have one:{" "}
                        {withModels.map((number, i) => (
                            <span key={number}>
                                {i > 0 && ", "}
                                <Link to={caliperUrl(id, number)}>v{number}</Link>
                            </span>
                        ))}
                    </p>
                )}
            </Notice>
        </div>
    );
}

interface SectionState extends Section {
    on: boolean;
}

const AXES = ["X", "Y", "Z"] as const;

const VIEW_NAMES: [View, string][] = [
    ["iso", "Isometric"],
    ["front", "Front"],
    ["back", "Back"],
    ["top", "Top"],
    ["bottom", "Bottom"],
    ["left", "Left"],
    ["right", "Right"],
];

/** Ids of the nodes above one, from the top: "2" and "2/0" for "2/0/1". */
const ancestors = (id: string): string[] => {
    const parts = id.split("/");
    return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
};

function CaliperView({
    fileId,
    name,
    version,
    latest,
    model: info,
    saved,
    aboutSlot,
    massSlot,
    taking,
}: {
    fileId: number;
    name: string;
    version: number;
    latest: number; // the file's latest version: an assembly's shows each part as it is now
    model: CaliperModel | null; // null: a STEP or IGES file, read as it is
    saved: { at: string; by: string } | null; // when this version was checked in, and by whom
    aboutSlot: HTMLElement | null; // where in the header what it shows goes, after the version
    massSlot: HTMLElement | null; // where in the header its mass goes, beside Open in SolidWorks
    taking?: Taking;
}) {
    const root = useRef<HTMLDivElement>(null);
    const container = useRef<HTMLDivElement>(null);
    const viewer = useRef<Viewer | null>(null);
    const [noWebgl, setNoWebgl] = useState(false);
    const [loaded, setLoaded] = useState<{ model: Model; leftOut: number } | null>(null);
    const [progress, setProgress] = useState<[number, number] | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
    const [isolated, setIsolated] = useState<ReadonlySet<string> | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
    const wants = taking?.wants ?? null;
    const adding = wants === "area" || wants === "space"; // faces picked are added up, not measured to each other
    const [measuring, setMeasuring] = useState(wants !== null && wants !== "volume");
    const [picks, setPicks] = useState<Pick[]>([]);
    const [hovering, setHovering] = useState<Pick["entity"] | null>(null);
    const [units, setUnits] = useState<Units>("mm");
    const [massUnits, setMassUnits] = useState<MassUnits>("g");
    const [weighingOpen, setWeighingOpen] = useState(false); // the mass properties shown
    const [weighing, setWeighing] = useState<Weighing | null>(null);
    const [reweigh, setReweigh] = useState(0); // a material was picked: weigh again
    const [edges, setEdges] = useState(true);
    const [perspective, setPerspective] = useState(false);
    const [origin, setOrigin] = useState(false);
    const [sections, setSections] = useState<SectionState[]>(
        ([0, 1, 2] as const).map((axis) => ({ axis, on: false, offset: 0, flipped: false })),
    );
    const [bounds, setBounds] = useState<{ min: number[]; max: number[] } | null>(null);
    // A part's menu, from a right-click on it in the view or in the tree, and what it weighs.
    const [menu, setMenu] = useState<{ id: string; left: number; top: number; inTree: boolean } | null>(null);
    const [menuWeight, setMenuWeight] = useState<PartWeight | "weighing" | "failed">("weighing");
    const [found, setFound] = useState<{ id: string } | null>(null); // a part to find in the tree: scrolled to
    const tree = useRef<HTMLElement>(null);
    // Each file's models, asked for once a page: what SolidWorks said its parts weigh.
    const models = useRef(new Map<number, Promise<CaliperModel[]>>());
    // An assembly's parts are loaded again when asked, once any is checked in while the page is open.
    const [again, setAgain] = useState(0);
    const asItIsNow = version === latest;

    // The model, from the vault or from the file.
    useEffect(() => {
        let current = true;
        setLoaded(null);
        setFailure(null);
        const loading =
            info === null
                ? cadModel(fileId, version, name).then((model) => ({ model, leftOut: 0 }))
                : info.kind === "part"
                  ? partModel(fileId, info).then((model) => ({ model, leftOut: 0 }))
                  : assemblyModel(fileId, info, asItIsNow, (done, total) => current && setProgress([done, total]));
        loading.then(
            (result) => {
                if (!current) {
                    return;
                }
                setLoaded(result);
                setHidden(initiallyHidden(result.model));
                setUnits(result.model.units);
                setMassUnits(massUnitsFor(result.model.units));
                // A STEP file's top product open, to show what's in it; an assembly's components, each closed.
                const top = result.model.nodes.length === 1 ? result.model.nodes[0] : undefined;
                setOpen(new Set(top && top.children.length > 0 ? [top.id] : []));
                setProgress(null);
            },
            (error: Error) => current && setFailure(error.message),
        );
        return () => {
            current = false;
        };
    }, [fileId, version, name, info, asItIsNow, again]);

    // The view, once there's somewhere to draw it.
    useEffect(() => {
        if (!container.current) {
            return;
        }
        let created: Viewer;
        try {
            created = new Viewer(container.current, {
                select: (node) => {
                    setSelected(node);
                    if (node) {
                        setOpen((previous) => new Set([...previous, ...ancestors(node)]));
                    }
                },
                hover: setHovering,
                pick: (pick) => picked.current(pick),
                menu: (node, left, top) => {
                    setSelected(node); // so it's plain which part the menu is for
                    setMenu({ id: node, left, top, inTree: false });
                },
            });
        } catch {
            setNoWebgl(true);
            return;
        }
        viewer.current = created;
        return () => {
            created.dispose();
            viewer.current = null;
        };
    }, []);

    useEffect(() => {
        const view = viewer.current;
        if (view && loaded) {
            view.setModel(loaded.model);
            const extent = view.bounds();
            setBounds(extent);
            setSections((previous) =>
                previous.map((section) => ({
                    ...section,
                    offset: ((extent.min[section.axis] ?? 0) + (extent.max[section.axis] ?? 0)) / 2,
                })),
            );
        }
    }, [loaded]);

    const shown = useMemo(
        () => (loaded ? shownNodes(loaded.model, hidden, isolated) : new Set<string>()),
        [loaded, hidden, isolated],
    );
    useEffect(() => viewer.current?.setShown(shown), [shown]);
    useEffect(() => viewer.current?.setSelected(new Set(selected ? [selected] : [])), [selected, loaded]);
    useEffect(() => viewer.current?.setEdges(edges), [edges]);
    useEffect(() => viewer.current?.setPerspective(perspective), [perspective]);
    useEffect(() => viewer.current?.setOrigin(origin), [origin]);
    useEffect(() => viewer.current?.setMeasuring(measuring), [measuring]);
    // What a click picks: one or two things, to measure; or, added up, each face clicked, out again on a second click.
    const picked = useRef<(pick: Pick) => void>(() => undefined);
    useEffect(() => {
        picked.current = (pick) =>
            setPicks((previous) => {
                if (!adding) {
                    return previous.length >= 2 ? [pick] : [...previous, pick];
                }
                const again = pick.face && previous.find((one) => one.face?.key === pick.face!.key);
                return again ? previous.filter((one) => one !== again) : [...previous, pick];
            });
    }, [adding]);
    useEffect(() => {
        viewer.current?.setPicking(wants === "space" ? "own faces" : adding ? "faces" : "any");
    }, [wants, adding]);
    const top = useMemo(
        () => ({ file: fileId, name, version, configuration: info?.configuration ?? "" }),
        [fileId, name, version, info],
    );
    const space = useMemo(
        () =>
            wants === "space" && picks.length > 0
                ? spaceInside(
                      picks.flatMap(({ entity, face }) =>
                          entity.kind === "face" && face
                              ? [
                                    {
                                        key: face.key,
                                        geometry: entity.face,
                                        corners: face.corners(),
                                        outward: face.outward(),
                                    },
                                ]
                              : [],
                      ),
                  )
                : null,
        [wants, picks],
    );
    useEffect(() => viewer.current?.setCaps(space && "caps" in space ? space.caps : []), [space]);
    useEffect(() => viewer.current?.setPicked(picks), [picks]);
    useEffect(() => {
        const [first, second] = picks;
        const measurement =
            first && second && !adding
                ? measureTwo(first.entity, second.entity, units)
                : first
                  ? measureOne(first.entity, units)
                  : null;
        const line = measurement?.line;
        const text = measurement?.readings[0]?.value ?? "";
        viewer.current?.setAnnotation(line && !adding ? { line, text } : null);
    }, [picks, units, adding]);
    useEffect(() => {
        viewer.current?.setSections(sections.filter((section) => section.on));
        if (adding) {
            setPicks((previous) =>
                previous.some((pick) => pick.cut) ? previous.filter((pick) => !pick.cut) : previous,
            );
        }
    }, [sections, loaded, adding]);

    // F to fit, Esc to let go of what's picked, then of measuring, then of what's selected.
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest("input, select, textarea, [contenteditable]") || event.metaKey || event.ctrlKey) {
                return;
            }
            if (taking && !paneKeys.mine(root.current)) {
                return; // the app's beside it
            }
            if (event.key === "f" || event.key === "F") {
                viewer.current?.fit();
            } else if (event.key === "Escape") {
                if (picks.length > 0) {
                    setPicks([]);
                } else if (taking) {
                    setSelected(null);
                } else if (measuring) {
                    setMeasuring(false);
                } else if (weighingOpen) {
                    setWeighingOpen(false);
                } else {
                    setSelected(null);
                }
            }
        };
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    }, [picks, measuring, weighingOpen, taking]);

    const toggle = (set: ReadonlySet<string>, id: string): Set<string> => {
        const changed = new Set(set);
        if (!changed.delete(id)) {
            changed.add(id);
        }
        return changed;
    };
    const isolate = (id: string) => {
        setIsolated(new Set([id]));
        setHidden((previous) => {
            const changed = new Set(previous);
            [id, ...ancestors(id)].forEach((shownId) => changed.delete(shownId));
            return changed;
        });
        setSelected(id);
        viewer.current?.fit(new Set([id]));
    };
    const hide = (id: string) => setHidden((previous) => new Set([...previous, id]));
    const find = (id: string) => {
        setSelected(id);
        setOpen((previous) => new Set([...previous, ...ancestors(id)]));
        setFound({ id });
    };
    // A part found: its row, once the tree's opened to it, scrolled to.
    useEffect(() => {
        if (found) {
            const row = tree.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(found.id)}"]`);
            row?.scrollIntoView({ block: "center" });
            row?.querySelector<HTMLElement>(".caliper-name")?.focus({ preventScroll: true });
        }
    }, [found]);
    const menuNode = useMemo(() => (menu && loaded ? findNode(loaded.model, menu.id) : null), [menu, loaded]);
    // What the part a menu's open for weighs.
    useEffect(() => {
        if (!menuNode) {
            return;
        }
        let current = true;
        setMenuWeight("weighing");
        const modelsOf = (id: number) => {
            let known = models.current.get(id);
            if (!known) {
                known = vaultApi.caliperModels(id).then((answer) => answer.models);
                known.catch(() => models.current.delete(id)); // asked again next time
                models.current.set(id, known);
            }
            return known;
        };
        weighNode(menuNode, fileId, version, info, modelsOf).then(
            (weight) => current && setMenuWeight(weight),
            () => current && setMenuWeight("failed"),
        );
        return () => {
            current = false;
        };
    }, [menuNode, fileId, version, info, reweigh]);
    const closeMenu = useCallback(() => setMenu(null), []);
    // What it weighs: SolidWorks' mass properties, else an estimate, once the model's loaded.
    useEffect(() => {
        let current = true;
        if (!loaded) {
            setWeighing(null); // a new model: what the last one weighed doesn't stand; a material picked, it does till then
        } else {
            weigh(fileId, version, info, loaded.model).then(
                (found) => current && setWeighing(found),
                () => current && setWeighing(null), // no estimate, and nothing on the strip: the view still stands
            );
        }
        return () => {
            current = false;
        };
    }, [fileId, version, info, loaded, reweigh]);
    const mass = weighing?.mass ?? null;
    const pick = async (material: { name: string; density: number } | null) => {
        const configuration = info?.configuration ?? "";
        await vaultApi.pickMaterial(fileId, { file_id: fileId, version, configuration }, material);
        setReweigh((n) => n + 1);
    };
    const counted = useMemo(() => (loaded && info?.kind === "assembly" ? tally(loaded.model) : null), [loaded, info]);
    const isolatedName = isolated && loaded ? nameOf(loaded.model, [...isolated][0]!) : null;
    // Components checked in since the assembly was loaded, as the vault's index has them now: it's shown as it was a
    // moment ago, and says so.
    const files = useVault().files;
    const since = useMemo(() => {
        if (!loaded || !asItIsNow || info?.kind !== "assembly") {
            return 0;
        }
        const changed = new Set<number>();
        for (const node of walk(loaded.model.nodes)) {
            const now = node.file ? files.get(node.file.id)?.version : undefined;
            if (node.file && now !== undefined && now > node.file.version) {
                changed.add(node.file.id);
            }
        }
        return changed.size;
    }, [loaded, asItIsNow, info, files]);

    return (
        <>
            {aboutSlot &&
                createPortal(
                    <About
                        fileId={fileId}
                        version={version}
                        latest={latest}
                        model={info}
                        tally={counted}
                        saved={saved}
                    />,
                    aboutSlot,
                )}
            {massSlot &&
                weighing &&
                (mass || weighing.material) &&
                createPortal(
                    <button
                        type="button"
                        className="caliper-about-mass"
                        aria-expanded={weighingOpen}
                        title={weighing.estimated ? "Mass properties, estimated" : "Mass properties, from SolidWorks"}
                        onClick={() => {
                            setWeighingOpen(!weighingOpen);
                            setMeasuring(false);
                            setPicks([]);
                        }}
                    >
                        {massLabel(weighing, massUnits)}
                    </button>,
                    massSlot,
                )}
            {since > 0 && (
                <Notice tone="warning">
                    {since === 1 ? "A part of this assembly was" : `${since} parts of this assembly were`} checked in
                    while this page was open.{" "}
                    <button type="button" className="button-small" onClick={() => setAgain((n) => n + 1)}>
                        Show {since === 1 ? "it" : "them"} as {since === 1 ? "it is" : "they are"} now
                    </button>
                </Notice>
            )}
            <div className="caliper-body" ref={root}>
                <aside className="caliper-side" aria-label="Components" ref={tree}>
                    <div className="caliper-side-head">
                        <h2>{info?.kind === "part" ? "Bodies" : "Components"}</h2>
                        <button
                            type="button"
                            className="button-small"
                            disabled={isolated === null && hidden.size === 0}
                            onClick={() => {
                                setHidden(new Set());
                                setIsolated(null);
                            }}
                        >
                            Show all
                        </button>
                    </div>
                    {isolatedName !== null && (
                        <p className="caliper-isolated">
                            Showing only {isolatedName}.{" "}
                            <button type="button" className="button-small" onClick={() => setIsolated(null)}>
                                Show the rest
                            </button>
                        </p>
                    )}
                    {loaded && loaded.leftOut > 0 && (
                        <p className="caliper-side-note muted">
                            {loaded.leftOut === 1 ? "1 component is" : `${loaded.leftOut} components are`} in folders
                            you can't see, so they're left out.
                        </p>
                    )}
                    {counted && <Details tally={counted} latest={asItIsNow} />}
                    {loaded && (
                        <ComponentTree
                            nodes={loaded.model.nodes}
                            hidden={hidden}
                            isolated={isolated}
                            selected={selected}
                            open={open}
                            toggleOpen={(id) => setOpen((previous) => toggle(previous, id))}
                            toggleHidden={(id) => setHidden((previous) => toggle(previous, id))}
                            isolate={isolate}
                            select={setSelected}
                            zoomTo={(id) => viewer.current?.fit(new Set([id]))}
                            openHere={info === null ? isolate : undefined}
                            menu={(id, left, top) => setMenu({ id, left, top, inTree: true })}
                        />
                    )}
                </aside>
                <section className="caliper-stage" aria-label="3D view">
                    <div className="caliper-viewport" ref={container} />
                    {!noWebgl && (
                        <div className="caliper-toolbar" role="toolbar" aria-label="View">
                            <button type="button" title="Zoom to show it all (F)" onClick={() => viewer.current?.fit()}>
                                Fit
                            </button>
                            <ViewsMenu choose={(view) => viewer.current?.view(view)} />
                            <SectionsMenu sections={sections} bounds={bounds} units={units} change={setSections} />
                            {!taking && (
                                <button
                                    type="button"
                                    aria-pressed={measuring}
                                    className={measuring ? "caliper-on" : undefined}
                                    title="Measure faces, edges, and corners (Esc to stop)"
                                    onClick={() => {
                                        setMeasuring(!measuring);
                                        setWeighingOpen(false);
                                        setPicks([]);
                                    }}
                                >
                                    Measure
                                </button>
                            )}
                            <DisplayMenu
                                options={[
                                    ["Edges", edges, setEdges],
                                    ["Perspective", perspective, setPerspective],
                                    ["Axes at the origin", origin, setOrigin],
                                ]}
                            />
                            <label className="caliper-units">
                                <span className="visually-hidden">Units</span>
                                <select value={units} onChange={(event) => setUnits(event.target.value as Units)}>
                                    {UNITS.map((unit) => (
                                        <option key={unit}>{unit}</option>
                                    ))}
                                </select>
                            </label>
                            {mass && !taking && (
                                <label>
                                    <span className="visually-hidden">Mass units</span>
                                    <select
                                        value={massUnits}
                                        onChange={(event) => setMassUnits(event.target.value as MassUnits)}
                                    >
                                        {MASS_UNITS.map((unit) => (
                                            <option key={unit}>{unit}</option>
                                        ))}
                                    </select>
                                </label>
                            )}
                        </div>
                    )}
                    {noWebgl && (
                        <div className="caliper-stage-message">
                            <Notice tone="warning">
                                This browser isn't drawing 3D (WebGL is off or unavailable), so Caliper can't show the
                                model. The components are listed beside it.
                            </Notice>
                        </div>
                    )}
                    {failure && (
                        <div className="caliper-stage-message">
                            <Notice tone="error">{failure}</Notice>
                        </div>
                    )}
                    {!loaded && !failure && (
                        <p className="caliper-loading-model" role="status">
                            {progress && progress[1] > 0
                                ? `Loading parts: ${progress[0]} of ${progress[1]}…`
                                : info === null
                                  ? "Reading the file…"
                                  : "Loading the model…"}
                        </p>
                    )}
                    {taking && loaded && (
                        <TakePanel
                            taking={taking}
                            model={loaded.model}
                            info={info}
                            top={top}
                            picks={picks}
                            hovering={hovering}
                            selected={selected}
                            space={space}
                            units={units}
                            drop={(pick) => setPicks((previous) => previous.filter((one) => one !== pick))}
                            clear={() => setPicks([])}
                        />
                    )}
                    {measuring && !taking && (
                        <MeasurePanel
                            hovering={hovering}
                            picked={picks.map((pick) => pick.entity)}
                            units={units}
                            clear={() => setPicks([])}
                            one={measureOne}
                            two={measureTwo}
                            hint="Click a face, an edge, or a corner. Click a second to measure between them; a third starts over."
                        />
                    )}
                    {menu && menuNode && (
                        <PartMenu
                            node={menuNode}
                            at={{ left: menu.left, top: menu.top }}
                            weight={menuWeight}
                            massUnits={massUnits}
                            inTree={menu.inTree}
                            close={closeMenu}
                            isolate={() => isolate(menuNode.id)}
                            hide={() => hide(menuNode.id)}
                            find={() => find(menuNode.id)}
                        />
                    )}
                    {weighingOpen && weighing && (
                        <MassPanel
                            model={info}
                            weighing={weighing}
                            units={units}
                            massUnits={massUnits}
                            close={() => setWeighingOpen(false)}
                            pick={pick}
                        />
                    )}
                </section>
            </div>
        </>
    );
}

/** What the strip says it weighs: SolidWorks' mass, or about so much, or that its material isn't known. */
function massLabel(weighing: Weighing, units: MassUnits): string {
    const { mass, estimated, left } = weighing;
    if (!mass) {
        return "Mass: material not known";
    }
    const counted = left === 0 ? "" : `, ${left} not counted`;
    return `Mass: ${estimated ? "≈ " : ""}${formatMass(mass.mass, units)}${counted}`;
}

function findNode(model: Model, id: string): Node | null {
    for (const node of walk(model.nodes)) {
        if (node.id === id) {
            return node;
        }
    }
    return null;
}

function nameOf(model: Model, id: string): string {
    let found = id;
    const visit = (nodes: Model["nodes"]) =>
        nodes.forEach((node) => {
            if (node.id === id) {
                found = node.name;
            }
            visit(node.children);
        });
    visit(model.nodes);
    return found;
}

function ViewsMenu({ choose }: { choose(view: View): void }) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    return (
        <div className="popover" ref={within}>
            <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
                Views
            </button>
            {open && (
                <div className="menu">
                    {VIEW_NAMES.map(([view, label]) => (
                        <button
                            key={view}
                            type="button"
                            className="menu-item"
                            onClick={() => {
                                setOpen(false);
                                choose(view);
                            }}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

function SectionsMenu({
    sections,
    bounds,
    units,
    change,
}: {
    sections: SectionState[];
    bounds: { min: number[]; max: number[] } | null;
    units: Units;
    change(sections: SectionState[]): void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const on = sections.filter((section) => section.on).length;
    const update = (axis: number, edit: Partial<SectionState>) =>
        change(sections.map((section) => (section.axis === axis ? { ...section, ...edit } : section)));
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                aria-haspopup="true"
                aria-expanded={open}
                className={on > 0 ? "caliper-on" : undefined}
                onClick={() => setOpen(!open)}
            >
                Section{on > 0 ? ` (${on})` : ""}
            </button>
            {open && (
                <div className="menu caliper-sections">
                    <p className="muted">
                        Cut across X, Y, or Z. With two or three, what's past all of them is cut away.
                    </p>
                    {sections.map((section) => {
                        const axis = AXES[section.axis];
                        const low = bounds?.min[section.axis] ?? 0;
                        const high = bounds?.max[section.axis] ?? 0;
                        return (
                            <div key={axis} className="caliper-section-row">
                                <label className="check">
                                    <input
                                        type="checkbox"
                                        aria-label={`Cut across ${axis}`}
                                        checked={section.on}
                                        onChange={(event) => update(section.axis, { on: event.target.checked })}
                                    />
                                    {axis}
                                </label>
                                <input
                                    type="range"
                                    aria-label={`Where the ${axis} section is`}
                                    min={low}
                                    max={high}
                                    step={(high - low) / 1000 || 1}
                                    value={section.offset}
                                    disabled={!section.on}
                                    onChange={(event) => update(section.axis, { offset: Number(event.target.value) })}
                                />
                                <span className="caliper-section-at">{formatLength(section.offset, units)}</span>
                                <button
                                    type="button"
                                    className="button-small"
                                    aria-pressed={section.flipped}
                                    aria-label={`Flip the ${axis} section`}
                                    title="Cut away the other side"
                                    disabled={!section.on}
                                    onClick={() => update(section.axis, { flipped: !section.flipped })}
                                >
                                    Flip
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

function DisplayMenu({ options }: { options: [string, boolean, (on: boolean) => void][] }) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    return (
        <div className="popover" ref={within}>
            <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
                Display
            </button>
            {open && (
                <div className="menu">
                    {options.map(([label, on, set]) => (
                        <label key={label} className="check menu-check">
                            <input type="checkbox" checked={on} onChange={(event) => set(event.target.checked)} />
                            {label}
                        </label>
                    ))}
                </div>
            )}
        </div>
    );
}
