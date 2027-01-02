import { useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../api";
import { Dialog, Notice, Time } from "../components";
import { Link, navigate } from "../router";
import { vaultLink } from "../vaultLink";
import { analysisUrl, yansys, type AnalysisInfo, type CaseResult, type Materials, type RevisionInfo } from "./api";
import { canSolve, SOLVER } from "./fea/kernels";
import { elementCount, kindsOf, nodeCount, qualityOf, type Mesh, type Metric } from "./fea/mesh";
import { startMesh, startSolve, Stopped, type Running } from "./fea/run";
import { rematch, shapeFrom, type Shape } from "./fea/shape";
import { Editing, ReadOnly, refs, TextField } from "./fields";
import { lookOf, type Selected } from "./looks";
import {
    changeItem,
    CONTROL_TYPES,
    copyItem,
    duplicateItem,
    freshName,
    isSuppressibleKind,
    LOAD_TYPES,
    modelFrom,
    newId,
    pasteItem,
    removeItem,
    renamed,
    SUPPORT_TYPES,
    toggleSuppressed,
    type FaceRef,
    type Kind,
    type LoadCase,
    type Model,
} from "./model";
import { copiedClip, OutlineContextMenu, rememberClip, type OutlineMenuState } from "./ContextMenu";
import { CasePanel, LoadPanel, PartPanel, RequirementPanel, SupportPanel, type PartState } from "./panels";
import { ControlPanel, MeshPanel } from "./MeshPanels";
import { MaterialPanel } from "./MaterialPanels";
import { message } from "./PartPicker";
import { PeopleDialog, UNPROVEN } from "./People";
import type { Chosen } from "./Probe";
import { strengthOf } from "./pictures";
import { Report } from "./Report";
import { SlidesDialog } from "./Slides";
import { RequirementsTable } from "./Requirements";
import { assumedOf, check, meshJob, meshKey, solvedOf, study, type Study } from "./resolve";
import { WholeShown, type PieceState } from "./SymmetryPanel";
import { SheetView } from "./Sheet";
import { FIRST_SHOWING, ViewPane, type Solved } from "./ViewPane";

// An analysis's editor: the outline on the left (its part, material, mesh, supports, loads, load cases, requirements,
// and sheets), the part in the middle, or a sheet, the requirements, or the report, and what's selected on the right.
// Each change saves itself a moment later. Meshing and solving run in this browser (fea/run.ts); what a load case came
// to is saved, and its picture is kept while the page is open.

const SAVE_AFTER = 800; // ms
const MOST_UNDOS = 200;
const FINER = 0.6; // how much smaller a check of mesh convergence makes the elements
const NONE_CHOSEN: Chosen = { kind: "node", ids: [] };

type Status = "saved" | "saving" | "unsaved" | { failed: string; conflict: boolean };

export function EditorPage({ id }: { id: number }) {
    const [loaded, setLoaded] = useState<{ info: AnalysisInfo; model: Model; results: CaseResult[] } | null>(null);
    const [materials, setMaterials] = useState<Materials | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [opened, setOpened] = useState(0); // counts up when it's opened again: another's changes, or a revision
    const loadMaterials = useCallback(async () => setMaterials(await yansys.materials()), []);
    useEffect(() => {
        let current = true;
        Promise.all([yansys.analysis(id), yansys.materials()]).then(
            ([{ model, results, ...info }, all]) => {
                if (!current) return;
                setLoaded({ info, model: modelFrom(model), results });
                setMaterials(all);
                setProblem(null);
            },
            (error: unknown) => current && setProblem(message(error)),
        );
        return () => {
            current = false;
        };
    }, [id, opened]);
    if (problem)
        return (
            <div className="yy-loading">
                <Notice tone="error">
                    {problem} <Link to="/yansys">Back to the analyses</Link>
                </Notice>
            </div>
        );
    if (!loaded || !materials) return <p className="muted yy-loading">Loading…</p>;
    return (
        <Editor
            key={`${loaded.info.id}:${opened}:${loaded.info.version}`}
            info={loaded.info}
            first={loaded.model}
            results={loaded.results}
            materials={materials}
            onMaterials={loadMaterials}
            onReopen={() => setOpened((now) => now + 1)}
        />
    );
}

function Editor({
    info,
    first,
    results,
    materials,
    onMaterials,
    onReopen,
}: {
    info: AnalysisInfo;
    first: Model;
    results: CaseResult[];
    materials: Materials;
    onMaterials: () => Promise<void>;
    onReopen: () => void;
}) {
    const { id } = info;
    const [name, setName] = useState(info.name);
    const [model, setModel] = useState(first);
    const [kept, setKept] = useState(results);
    const [status, setStatus] = useState<Status>("saved");
    const [selected, setSelected] = useState<Selected>({ kind: first.supports.length ? "report" : "part" });
    const [notice, setNotice] = useState<string | null>(null);
    const [makingSlides, setMakingSlides] = useState(false);
    const [history, setHistory] = useState<RevisionInfo[] | null>(null);
    const [people, setPeople] = useState<AnalysisInfo | null>(null); // who changes it, while that's open
    const [menu, setMenu] = useState<OutlineMenuState | null>(null);
    const closeMenu = useCallback(() => setMenu(null), []);
    const access = useRef(info); // who changes it, as it was last said
    const viewing = !info.can_edit; // theirs to read, and to solve for themselves: nothing's saved
    const latest = useRef({ model, kept, materials }); // as they are now, for what goes on between renders
    latest.current.materials = materials;

    // --- changing, undoing, and saving ----------------------------------------------------------------------------

    const past = useRef<Model[]>([]);
    const future = useRef<Model[]>([]);
    const saving = useRef<{ version: number; saved: Model; timer: number; out: Promise<boolean> | null }>({
        version: info.version,
        saved: first,
        timer: 0,
        out: null,
    });
    const show = (next: Model) => {
        latest.current.model = next;
        setModel(next);
        setStatus((now) => (typeof now === "object" && now.conflict ? now : "unsaved"));
        window.clearTimeout(saving.current.timer);
        saving.current.timer = window.setTimeout(() => void save(), SAVE_AFTER);
    };
    const change = (next: Model) => {
        if (viewing || next === latest.current.model) return;
        past.current = [...past.current.slice(-MOST_UNDOS), latest.current.model];
        future.current = [];
        show(next);
    };
    const step = (from: typeof past, to: typeof past) => {
        const next = from.current.at(-1);
        if (!next) return;
        from.current = from.current.slice(0, -1);
        to.current = [...to.current, latest.current.model];
        show(next);
    };
    /** Save what isn't, after any save that's out; whether it's all saved. */
    const save = async (): Promise<boolean> => {
        const now = saving.current;
        window.clearTimeout(now.timer);
        if (now.out) await now.out;
        const sending = latest.current.model;
        if (sending === now.saved) {
            setStatus((said) => (typeof said === "object" && said.conflict ? said : "saved")); // changed, and undone before it was sent
            return true;
        }
        setStatus("saving");
        now.out = yansys.save(id, sending, now.version).then(
            (made) => {
                now.version = made.version;
                now.saved = sending;
                setStatus(latest.current.model === sending ? "saved" : "unsaved");
                return true;
            },
            (error: unknown) => {
                const conflict = error instanceof ApiError && error.code === "changed";
                setStatus({ failed: message(error), conflict });
                return false;
            },
        );
        const well = await now.out;
        now.out = null;
        return well;
    };
    const saveNow = useEffectEvent(() => void save());
    const unsaved = useEffectEvent(() => latest.current.model !== saving.current.saved);
    useEffect(() => {
        const leaving = (event: BeforeUnloadEvent) => {
            if (unsaved()) {
                saveNow();
                event.preventDefault();
            }
        };
        const hiding = () => document.visibilityState === "hidden" && saveNow();
        window.addEventListener("beforeunload", leaving);
        document.addEventListener("visibilitychange", hiding);
        return () => {
            window.removeEventListener("beforeunload", leaving);
            document.removeEventListener("visibilitychange", hiding);
            saveNow();
        };
    }, []);
    const selectedOf = (kind: Kind, itemId: string): Selected => {
        const map = {
            controls: "control",
            supports: "support",
            loads: "load",
            cases: "case",
            requirements: "requirement",
            sheets: "sheet",
        } as const;
        return { kind: map[kind], id: itemId };
    };
    const copyOutline = (kind: Kind, itemId: string) => {
        const clip = copyItem(latest.current.model, kind, itemId);
        if (!clip) return;
        const text = rememberClip(clip);
        // Onto the system clipboard too, when permitted.
        navigator.clipboard?.writeText(text).catch(() => undefined);
    };
    const pasteOutline = () => {
        if (viewing) return;
        const clip = copiedClip();
        if (!clip) return;
        const made = pasteItem(latest.current.model, clip);
        change(made.model);
        select(selectedOf(made.kind, made.id));
    };
    const duplicateOutline = (kind: Kind, itemId: string) => {
        if (viewing) return;
        const made = duplicateItem(latest.current.model, kind, itemId);
        if (!made) return;
        change(made.model);
        select(selectedOf(kind, made.id));
    };
    const suppressOutline = (kind: Kind, itemId: string) => {
        if (viewing || !isSuppressibleKind(kind)) return;
        change(toggleSuppressed(latest.current.model, kind, itemId));
    };
    const removeOutline = (kind: Kind, itemId: string) => {
        if (viewing) return;
        change(removeItem(latest.current.model, kind, itemId));
    };

    const handleKey = useEffectEvent((event: KeyboardEvent) => {
        if (event.defaultPrevented) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        const typing = Boolean(
            target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable),
        );
        const inGrid = Boolean(target?.closest('[role="grid"]'));
        const inDialog = Boolean(document.querySelector('[role="dialog"]'));
        if (typing || inDialog) return;

        const mod = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        if (mod && key === "z") {
            if (viewing) return;
            event.preventDefault();
            if (event.shiftKey) step(future, past);
            else step(past, future);
            return;
        }
        if (inGrid) return;
        if (mod && key === "c" && "id" in selected) {
            // Leave normal text copying alone when the user has highlighted text.
            if (window.getSelection()?.toString()) return;
            event.preventDefault();
            copyOutline(kindOf[selected.kind], selected.id);
            return;
        }
        if (viewing) return;
        if (mod && key === "v") {
            if (!copiedClip()) return;
            event.preventDefault();
            pasteOutline();
            return;
        }
        if (mod && key === "d" && "id" in selected) {
            event.preventDefault();
            duplicateOutline(kindOf[selected.kind], selected.id);
            return;
        }
        if ((event.key === "Delete" || event.key === "Backspace") && "id" in selected) {
            event.preventDefault();
            removeOutline(kindOf[selected.kind], selected.id);
        }
    });
    useEffect(() => {
        const listen = (event: KeyboardEvent) => handleKey(event);
        window.addEventListener("keydown", listen);
        return () => window.removeEventListener("keydown", listen);
    }, []);

    // --- the part's shape -----------------------------------------------------------------------------------------

    const [shape, setShape] = useState<Shape | null>(null);
    const [part, setPart] = useState<PartState>({ latest: null, bodies: [], problem: null });
    const [reading, setReading] = useState(false);
    const shapeOf = useRef<{ key: string; shape: Shape } | null>(null);
    const partKey = JSON.stringify(model.part);
    const readPart = async (
        wanted: NonNullable<Model["part"]>,
    ): Promise<{ at: NonNullable<Model["part"]>; shape: Shape }> => {
        const read = await vaultLink.shape(wanted.file, wanted.version || null, wanted.configuration || null);
        const biggest = read.bodies.map((body) => body.indices.length);
        const body = read.bodies[wanted.body] && wanted.version ? wanted.body : biggest.indexOf(Math.max(...biggest));
        const at = { file: read.file, version: read.version, path: read.path, configuration: read.configuration, body };
        const made = shapeFrom(read.bodies[body]!);
        shapeOf.current = { key: JSON.stringify(at), shape: made };
        setPart({
            latest: read.latest,
            bodies: read.bodies.map((one, i) => one.name || `Body ${i + 1}`),
            problem: null,
        });
        return { at, shape: made };
    };
    useEffect(() => {
        const wanted = latest.current.model.part;
        let current = true;
        if (!wanted) {
            setShape(null);
        } else if (shapeOf.current?.key === partKey) {
            setShape(shapeOf.current.shape); // read already, to move to it
        } else {
            setReading(true);
            readPart(wanted)
                .then(
                    (found) => current && setShape(found.shape),
                    (error: unknown) => {
                        if (!current) return;
                        setShape(null);
                        setPart((now) => ({ ...now, problem: message(error) }));
                    },
                )
                .finally(() => current && setReading(false));
        }
        return () => {
            current = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the part alone
    }, [partKey]);

    /** Go to another part, body, or version: every face picked is found again on it. Where one isn't there, the whole of
     * what it was picked for is to be picked again, so nothing's solved on half its faces. */
    const moveTo = async (wanted: NonNullable<Model["part"]>) => {
        setReading(true);
        setNotice(null);
        try {
            const { at, shape: next } = await readPart(wanted);
            const lost: string[] = [];
            const found = <T extends { faces: FaceRef[] }>(one: T, called: string): T => {
                const matched = rematch(one.faces, next);
                if (matched.lost.length) lost.push(called);
                return { ...one, faces: matched.lost.length ? [] : matched.found };
            };
            const now = latest.current.model;
            const { symmetry } = now;
            const middle =
                symmetry?.middle && found({ faces: [symmetry.middle] }, "the symmetry's middle face").faces[0];
            change({
                ...now,
                part: at,
                ...(symmetry?.middle && {
                    symmetry: { ...symmetry, middle: middle ?? { ...symmetry.middle, face: -1 } },
                }),
                supports: now.supports.map((one) => found(one, one.name)),
                loads: now.loads.map((one) => found(one, one.name)),
                controls: now.controls.map((one) => found(one, one.name)),
                mesh: {
                    ...now.mesh,
                    source: now.mesh.source && found({ faces: [now.mesh.source] }, "the sweep's source").faces[0],
                },
            });
            if (lost.length) setNotice(`Some faces aren't there any more, so pick these again: ${lost.join(", ")}.`);
        } catch (error) {
            setPart((now) => ({ ...now, problem: message(error) }));
        }
        setReading(false);
    };

    // --- meshing and solving --------------------------------------------------------------------------------------

    const [solved, setSolved] = useState<ReadonlyMap<string, Solved>>(new Map());
    const [mesh, setMesh] = useState<{ key: string; mesh: Mesh } | null>(null);
    const [meshShown, setMeshShown] = useState(false);
    const [working, setWorking] = useState<string | null>(null);
    const [failures, setFailures] = useState<Record<string, string>>({});
    const [showing, setShowing] = useState(FIRST_SHOWING);
    const running = useRef<Running<unknown> | null>(null);
    const busy = useRef(false);
    const lastMesh = useRef<typeof mesh>(null);
    useEffect(() => () => running.current?.stop(), []);
    const all = useMemo(() => study(model, materials, kept), [model, materials, kept]);
    const nowStudy = (): Study => study(latest.current.model, latest.current.materials, latest.current.kept);

    /** What's solved: the part, or the piece its symmetry leaves. Null while the part's another than the one that was read. */
    const pieceNow = (now: Study): Shape | null =>
        shapeOf.current?.key === JSON.stringify(now.model.part)
            ? solvedOf(now.model, now.book, shapeOf.current.shape)
            : null;
    const follow = <T,>(work: Running<T>): Promise<T> => {
        running.current = work;
        return work.done.finally(() => (running.current = null));
    };
    const meshFor = async (now: Study, on: Shape, finer = 1): Promise<Mesh> => {
        const key = meshKey(now.model, meshJob(now.model, now.book, on));
        if (finer === 1 && lastMesh.current?.key === key) return lastMesh.current.mesh;
        const made = await follow(startMesh(meshJob(now.model, now.book, on, finer), () => setWorking("Meshing")));
        if (finer === 1) setMesh((lastMesh.current = { key, mesh: made }));
        return made;
    };
    /** Do one thing at a time, saying what goes wrong where it went wrong. */
    const alone = async (work: () => Promise<void>) => {
        if (busy.current) return;
        busy.current = true;
        setWorking("Getting ready");
        try {
            await work();
        } catch (error) {
            if (!(error instanceof Stopped)) setNotice(message(error));
        }
        busy.current = false;
        setWorking(null);
    };
    const solveOne = async (now: Study, one: LoadCase, on: Shape, finer = 1): Promise<Solved> => {
        const its = await meshFor(now, on, finer);
        const problem = now.cases.get(one.id)!.problem!(on);
        const properties = now.cases.get(one.id)!.material!;
        return {
            mesh: its,
            solution: await follow(
                startSolve({ mesh: its, problem, material: properties }, (said) =>
                    setWorking(`${one.name}: ${said.toLowerCase()}`),
                ),
            ),
        };
    };
    const keep = async (one: LoadCase, inputs: string, made: Solved, extra: Record<string, number> = {}) => {
        const { solution } = made;
        const result = {
            inputs,
            values: solution.values,
            mesh: {
                nodes: nodeCount(made.mesh),
                elements: elementCount(made.mesh),
                size: made.mesh.size / 1e3,
                ...Object.fromEntries(kindsOf(made.mesh)),
                ...extra,
            },
            solver: SOLVER,
            elapsed: solution.elapsed,
        };
        if (viewing) {
            // Theirs alone, until the page closes: what's kept is its editors' to keep.
            const own = { ...result, case: one.id, solved_at: new Date().toISOString(), solved_by: null };
            latest.current.kept = [...latest.current.kept.filter((each) => each.case !== one.id), own];
            setKept(latest.current.kept);
            return;
        }
        if (!(await save())) throw new Error("The analysis couldn't be saved, so the result wasn't kept");
        const saved = await yansys.saveResult(id, one.id, result);
        latest.current.kept = [...latest.current.kept.filter((each) => each.case !== one.id), saved];
        setKept(latest.current.kept);
    };
    /** Solve load cases, one after another: `wanted`, or every one that isn't solved here yet. One whose loads read
     * another's result waits for it. */
    const solve = (wanted: string | null) =>
        alone(async () => {
            const tried = new Set<string>();
            for (;;) {
                const now = nowStudy();
                const one = now.model.cases.find(
                    (each) =>
                        !tried.has(each.id) &&
                        now.cases.get(each.id)!.problem &&
                        (wanted === null
                            ? !now.results.has(each.id) || !shownNow.current.has(each.id)
                            : each.id === wanted),
                );
                if (!one) return;
                tried.add(one.id);
                setFailures(({ [one.id]: _, ...others }) => others);
                try {
                    const piece = pieceNow(now);
                    if (!piece) return;
                    const made = await solveOne(now, one, piece);
                    shownNow.current = new Map(shownNow.current).set(one.id, made);
                    setSolved(shownNow.current);
                    await keep(one, now.cases.get(one.id)!.key, made);
                } catch (error) {
                    if (error instanceof Stopped) throw error;
                    setFailures((all) => ({ ...all, [one.id]: message(error) }));
                }
            }
        });
    const shownNow = useRef<ReadonlyMap<string, Solved>>(solved);
    /** Solve a load case again on a finer mesh, and keep how much its result changed. */
    const converge = (one: LoadCase) =>
        alone(async () => {
            const now = nowStudy();
            const piece = pieceNow(now);
            if (!piece || !now.cases.get(one.id)?.problem) return;
            const base = shownNow.current.get(one.id) ?? (await solveOne(now, one, piece));
            const finer = await solveOne(now, one, piece, FINER);
            const changed = (key: string) => {
                const [was, is] = [base, finer].map((each) => each.solution.values[key]) as [number, number];
                return was ? (is - was) / was : 0;
            };
            shownNow.current = new Map(shownNow.current).set(one.id, base);
            setSolved(shownNow.current);
            await keep(one, now.cases.get(one.id)!.key, base, {
                change_stress: changed("max_von_mises_away"),
                change_displacement: changed("max_displacement"),
            });
        });

    const kindOf = {
        control: "controls",
        support: "supports",
        load: "loads",
        case: "cases",
        requirement: "requirements",
        sheet: "sheets",
    } as const;

    // --- what's shown ---------------------------------------------------------------------------------------------

    const [metric, setMetric] = useState<Metric>("quality");
    const [chosen, setChosen] = useState(NONE_CHOSEN);
    const select = (next: Selected) => {
        setSelected(next);
        setMeshShown(next.kind === "mesh" && meshShown);
        setShowing((now) => ({ ...now, playing: false, mode: 0 }));
    };
    const [wholeShown, setWholeShown] = useState(false);
    const [piece, pieceProblem] = useMemo((): [Shape | null, string | null] => {
        try {
            return [shape && solvedOf(all.model, all.book, shape), null];
        } catch (error) {
            return [null, message(error)];
        }
    }, [all, shape]);
    const assumed = useMemo(() => assumedOf(model, piece), [model, piece]);
    const cut: PieceState = { piece, problem: pieceProblem, assumed, wholeShown, onWholeShown: setWholeShown };
    const viewedShape = wholeShown ? shape : (piece ?? shape);
    const look = useMemo(() => lookOf(all, viewedShape, selected), [all, viewedShape, selected]);
    const one = selected.kind === "case" ? (model.cases.find((each) => each.id === selected.id) ?? null) : null;
    const itsSolved = one && all.results.has(one.id) ? (solved.get(one.id) ?? null) : null;
    const currentMesh = useMemo(() => {
        if (!mesh || !piece) return null;
        try {
            return meshKey(model, meshJob(model, all.book, piece)) === mesh.key ? mesh.mesh : null;
        } catch {
            return null; // its size can't be read
        }
    }, [mesh, model, all, piece]);
    const quality = useMemo(() => currentMesh && qualityOf(currentMesh, metric), [currentMesh, metric]);
    const inView = selected.kind === "mesh" && meshShown ? currentMesh : (itsSolved?.mesh ?? null);
    useEffect(() => setChosen((now) => ({ ...now, ids: [] })), [inView]); // another mesh's numbers are other nodes'
    const elements = useMemo(() => new Set(chosen.kind === "element" ? chosen.ids : []), [chosen]);

    const toggle = (picked: number[], face: number) =>
        picked.includes(face) ? picked.filter((each) => each !== face) : [...picked, face];
    const pick = (face: number) => {
        if (!("id" in selected)) return;
        const kind = kindOf[selected.kind];
        if (kind !== "supports" && kind !== "loads" && kind !== "controls") return;
        const item = model[kind].find((each) => each.id === selected.id);
        if (!item || !shape || !shape.faces[face]) return; // a cut's face is nothing's to be on
        if (item.type === "body") {
            const [px, py, pz] = shape.faces[face]!.at.map((x) => `${Number(x.toFixed(4))} mm`);
            return change(changeItem(model, "controls", item.id, { px, py, pz }));
        }
        const now = item.faces.map((ref) => ref.face);
        change(changeItem(model, kind, item.id, { faces: refs(shape, toggle(now, face)) }));
    };

    // --- adding ---------------------------------------------------------------------------------------------------

    const add = (kind: Kind) => {
        const id = newId();
        switch (kind) {
            case "controls":
                change({
                    ...model,
                    controls: [
                        ...model.controls,
                        { id, name: freshName(CONTROL_TYPES.face.label, model.controls), type: "face", faces: [] },
                    ],
                });
                return select({ kind: "control", id });
            case "supports":
                change({
                    ...model,
                    supports: [
                        ...model.supports,
                        { id, name: freshName(SUPPORT_TYPES.fixed.label, model.supports), type: "fixed", faces: [] },
                    ],
                });
                return select({ kind: "support", id });
            case "loads": {
                // In every load case but the modal ones to start with, as most loads are.
                const cases = model.cases.map((each) =>
                    each.type === "modal" ? each : { ...each, loads: [...each.loads, { load: id, factor: "1" }] },
                );
                change({
                    ...model,
                    cases,
                    loads: [
                        ...model.loads,
                        { id, name: freshName(LOAD_TYPES.force.label, model.loads), type: "force", faces: [] },
                    ],
                });
                return select({ kind: "load", id });
            }
            case "cases": {
                const loads = model.loads.map((load) => ({ load: load.id, factor: "1" }));
                change({
                    ...model,
                    cases: [...model.cases, { id, name: freshName("Load case", model.cases), type: "static", loads }],
                });
                return select({ kind: "case", id });
            }
            case "requirements":
                change({
                    ...model,
                    requirements: [
                        ...model.requirements,
                        {
                            id,
                            name: `REQ-${model.requirements.length + 1}`,
                            text: "",
                            check: { type: "result", case: model.cases[0]?.id ?? "", measure: "" },
                            op: ">=",
                            limit: "",
                        },
                    ],
                });
                return select({ kind: "requirement", id });
            case "sheets":
                change({
                    ...model,
                    sheets: [...model.sheets, { id, name: freshName("Sheet", model.sheets), cells: {} }],
                });
                return select({ kind: "sheet", id });
        }
    };
    const item = "id" in selected ? model[kindOf[selected.kind]].find((each) => each.id === selected.id) : undefined;
    const itemSuppressed = Boolean(item && "suppressed" in item && item.suppressed);
    useEffect(() => {
        if ("id" in selected && !item) setSelected({ kind: "part" }); // undone, or taken out
    }, [selected, item]);

    const solvable = canSolve();
    const waiting = reading ? "Reading the part from Vault" : working;
    const unsolved = model.cases.filter(
        (each) => all.cases.get(each.id)!.problem && !(all.results.has(each.id) && solved.has(each.id)),
    );
    const center: ReactNode =
        selected.kind === "requirements" || selected.kind === "requirement" ? (
            <RequirementsTable
                study={all}
                selected={"id" in selected ? selected.id : undefined}
                onSelect={(which) => select({ kind: "requirement", id: which })}
                onAdd={() => add("requirements")}
            />
        ) : selected.kind === "sheet" && item ? (
            <SheetView
                key={item.id}
                sheet={model.sheets.find((each) => each.id === item.id)!}
                book={all.book}
                onChange={(sheet) => change(changeItem(model, "sheets", sheet.id, sheet))}
            />
        ) : selected.kind === "report" ? (
            <Report
                study={all}
                name={name}
                shape={shape}
                piece={piece}
                solved={solved}
                onUnsolved={solvable && unsolved.length > 0 && !working && piece ? () => void solve(null) : null}
                onSlides={() => setMakingSlides(true)}
            />
        ) : null;
    const viewed = !center;
    const panel: ReactNode = (() => {
        const shared = { study: all, shape, change };
        switch (selected.kind) {
            case "part":
                return (
                    <PartPanel {...shared} part={part} cut={cut} onPart={(wanted) => wanted && void moveTo(wanted)} />
                );
            case "material":
                return <MaterialPanel {...shared} all={materials} onMaterials={onMaterials} />;
            case "mesh":
                return (
                    <MeshPanel
                        {...shared}
                        mesh={currentMesh}
                        metric={metric}
                        quality={quality}
                        picked={elements}
                        busy={working !== null}
                        shown={meshShown}
                        onMetric={setMetric}
                        onPick={(ids) => {
                            setMeshShown(true);
                            setChosen({ kind: "element", ids });
                        }}
                        onMesh={(show) => {
                            setMeshShown(show);
                            if (show)
                                void alone(async () => {
                                    const now = nowStudy();
                                    const on = pieceNow(now);
                                    if (on) await meshFor(now, on);
                                });
                        }}
                    />
                );
            case "control": {
                const control = model.controls.find((each) => each.id === selected.id);
                return (
                    control && (
                        <ControlPanel
                            {...shared}
                            control={control}
                            onChange={(next) => change(changeItem(model, "controls", control.id, next))}
                            onType={(type) => {
                                const [was, is] = [control.type, type].map((each) => CONTROL_TYPES[each].label);
                                const name = renamed(control, was!, is!, model.controls);
                                change(changeItem(model, "controls", control.id, { type, name }));
                            }}
                        />
                    )
                );
            }
            case "support": {
                const support = model.supports.find((each) => each.id === selected.id);
                return (
                    support && (
                        <SupportPanel
                            {...shared}
                            support={support}
                            onChange={(next) => change(changeItem(model, "supports", support.id, next))}
                            onType={(type) => {
                                const [was, is] = [support.type, type].map((each) => SUPPORT_TYPES[each].label);
                                const name = renamed(support, was!, is!, model.supports);
                                change(changeItem(model, "supports", support.id, { type, name }));
                            }}
                        />
                    )
                );
            }
            case "load": {
                const load = model.loads.find((each) => each.id === selected.id);
                return (
                    load && (
                        <LoadPanel
                            {...shared}
                            load={load}
                            onChange={(next) => change(changeItem(model, "loads", load.id, next))}
                            onType={(type) => {
                                const [was, is] = [load.type, type].map((each) => LOAD_TYPES[each].label);
                                const name = renamed(load, was!, is!, model.loads);
                                const next = changeItem(model, "loads", load.id, { type, name });
                                // A mass is there however the part's looked at, in a modal load case too.
                                const cases = next.cases.map((each) =>
                                    type === "mass" && !each.loads.some((one) => one.load === load.id)
                                        ? { ...each, loads: [...each.loads, { load: load.id, factor: "1" }] }
                                        : each,
                                );
                                change({ ...next, cases });
                            }}
                        />
                    )
                );
            }
            case "case":
                return (
                    one && (
                        <CasePanel
                            study={all}
                            one={one}
                            assumed={assumed}
                            onChange={(next) => change(changeItem(model, "cases", one.id, next))}
                            actions={{
                                solve: () => void solve(one.id),
                                converge: () => void converge(one),
                                busy: working !== null || !piece || !solvable,
                                problem: failures[one.id] ?? null,
                            }}
                        />
                    )
                );
            case "requirement": {
                const requirement = model.requirements.find((each) => each.id === selected.id);
                return (
                    requirement && (
                        <RequirementPanel
                            study={all}
                            requirement={requirement}
                            onChange={(next) => change(changeItem(model, "requirements", requirement.id, next))}
                        />
                    )
                );
            }
            case "report":
                return (
                    <TextField
                        label="Summary"
                        multiline
                        value={model.note ?? ""}
                        onCommit={(note) => change({ ...model, note })}
                    />
                );
            default:
                return null;
        }
    })();
    const titles = {
        part: "Geometry",
        material: "Material",
        mesh: "Mesh",
        report: "Report",
        requirements: null,
        sheet: null,
    };
    const rename = (next: string) => {
        if (!("id" in selected) || !next.trim()) return;
        const kind = kindOf[selected.kind];
        const typed = next.trim().slice(0, 200);
        // Formulas call sheets and load cases by name, so each has its own.
        if (model[kind].some((each) => each.id !== selected.id && each.name.toLowerCase() === typed.toLowerCase())) {
            setNotice(`Another is called ${typed} already`);
            return;
        }
        change(changeItem(model, kind, selected.id, { name: typed }));
    };

    return (
        <ReadOnly.Provider value={viewing}>
            <div className="yy-editor">
                <datalist id="yy-names">
                    {all.book.allNames().map((each) => (
                        <option key={each} value={`=${each}`} />
                    ))}
                </datalist>
                <header className="yy-toolbar">
                    <div className="yy-toolbar-name">
                        <Link to="/yansys" className="muted">
                            Analyses
                        </Link>
                        <span aria-hidden="true">/</span>
                        <Editing>
                            <TextField
                                hidden
                                label="The analysis's name"
                                value={name}
                                onCommit={(typed) => {
                                    if (!typed.trim()) return;
                                    setName(typed.trim());
                                    yansys.change(id, { name: typed.trim() }).catch((error: unknown) => {
                                        setName(name);
                                        setNotice(message(error));
                                    });
                                }}
                            />
                        </Editing>
                        {viewing ? (
                            <span className="yy-status muted" title="Solving here works, and isn't kept">
                                View only
                            </span>
                        ) : (
                            <SaveStatus status={status} onRetry={() => void save()} onReopen={onReopen} />
                        )}
                        <span className="yy-tag" title={UNPROVEN}>
                            Experimental
                        </span>
                    </div>
                    <div className="yy-toolbar-actions">
                        {viewing ? (
                            <button
                                type="button"
                                className="button-small"
                                onClick={() =>
                                    void yansys.duplicate(id).then(
                                        (made) => navigate(analysisUrl(made.id)),
                                        (error: unknown) => setNotice(message(error)),
                                    )
                                }
                            >
                                Duplicate to edit
                            </button>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="button-small"
                                    disabled={!past.current.length}
                                    onClick={() => step(past, future)}
                                >
                                    Undo
                                </button>
                                <button
                                    type="button"
                                    className="button-small"
                                    disabled={!future.current.length}
                                    onClick={() => step(future, past)}
                                >
                                    Redo
                                </button>
                            </>
                        )}
                        <Editing>
                            <select
                                aria-label="Units"
                                value={model.units}
                                onChange={(event) => change({ ...model, units: event.target.value as Model["units"] })}
                            >
                                <option value="SI">SI</option>
                                <option value="US">US</option>
                            </select>
                        </Editing>
                        <button type="button" className="button-small" onClick={() => setPeople(access.current)}>
                            People
                        </button>
                        <button
                            type="button"
                            className="button-small"
                            onClick={() =>
                                void save().then(() =>
                                    yansys
                                        .revisions(id)
                                        .then(setHistory, (error: unknown) => setNotice(message(error))),
                                )
                            }
                        >
                            History
                        </button>
                        {working ? (
                            <button
                                type="button"
                                className="button-small button-danger"
                                onClick={() => running.current?.stop()}
                            >
                                Stop
                            </button>
                        ) : (
                            <button
                                type="button"
                                className="button-small button-primary"
                                disabled={!solvable || !piece || unsolved.length === 0}
                                onClick={() => void solve(null)}
                            >
                                Solve all
                            </button>
                        )}
                    </div>
                </header>
                {!solvable && (
                    <Notice tone="warning">
                        This browser can&apos;t run the solver, which needs 64-bit WebAssembly: use Chrome or Edge 133,
                        or Firefox 134, or newer. Everything else works here.
                    </Notice>
                )}
                {notice && (
                    <Notice tone="warning">
                        {notice}{" "}
                        <button type="button" className="button-small" onClick={() => setNotice(null)}>
                            OK
                        </button>
                    </Notice>
                )}
                <div className={`yy-body ${panel ? "" : "yy-no-panel"}`}>
                    <Outline
                        all={all}
                        selected={selected}
                        solvedHere={solved}
                        failures={failures}
                        onSelect={select}
                        onAdd={add}
                        onMenu={setMenu}
                        partName={model.part?.path.split("/").at(-1) ?? null}
                    />
                    <div className="yy-center">
                        {/* Kept while something else is in front, so the part comes back as it was turned. */}
                        <div className="yy-center-view" hidden={!viewed}>
                            <ViewPane
                                shape={viewedShape}
                                look={look}
                                mesh={selected.kind === "mesh" && meshShown ? currentMesh : null}
                                quality={quality}
                                solved={itsSolved}
                                one={one}
                                model={model}
                                strength={strengthOf(all, one)}
                                showing={showing}
                                onShowing={setShowing}
                                onPick={pick}
                                chosen={chosen}
                                onChosen={setChosen}
                                waiting={waiting}
                                empty={!model.part ? "Pick a part from Vault to start" : (part.problem ?? null)}
                            />
                        </div>
                        {center}
                        {!viewed && waiting && (
                            <div className="yy-waiting" role="status">
                                <span className="yy-spinner" aria-hidden="true" /> {waiting}
                            </div>
                        )}
                    </div>
                    {panel && (
                        <aside
                            className="yy-panel"
                            aria-label="Details"
                            key={"id" in selected ? selected.id : selected.kind}
                        >
                            {item && "id" in selected ? (
                                <div className="yy-panel-head">
                                    <Editing>
                                        <TextField hidden label="Name" value={item.name} onCommit={rename} />
                                        {isSuppressibleKind(kindOf[selected.kind]) && (
                                            <SuppressToggle
                                                what={item.name}
                                                suppressed={itemSuppressed}
                                                onToggle={() => suppressOutline(kindOf[selected.kind], item.id)}
                                            />
                                        )}
                                        <Remove
                                            what={item.name}
                                            onRemove={() => removeOutline(kindOf[selected.kind], item.id)}
                                        />
                                    </Editing>
                                </div>
                            ) : (
                                <h2>{titles[selected.kind as keyof typeof titles]}</h2>
                            )}
                            {/* Those that do more than change it lock their own fields. */}
                            {["case", "mesh", "material"].includes(selected.kind) ? panel : <Editing>{panel}</Editing>}
                            {selected.kind === "part" && <WholeShown cut={cut} />}
                        </aside>
                    )}
                    {selected.kind === "sheet" && item && (
                        <div className="yy-sheet-head">
                            <Editing>
                                <TextField hidden label="Name" value={item.name} onCommit={rename} />
                                <Remove
                                    what={item.name}
                                    onRemove={() => change(removeItem(model, "sheets", item.id))}
                                />
                            </Editing>
                        </div>
                    )}
                </div>
                {menu && (
                    <OutlineContextMenu
                        menu={menu}
                        readOnly={viewing}
                        onCopy={() => menu.on.target === "item" && copyOutline(menu.on.kind, menu.on.id)}
                        onPaste={pasteOutline}
                        onDuplicate={() => menu.on.target === "item" && duplicateOutline(menu.on.kind, menu.on.id)}
                        onSuppress={() => menu.on.target === "item" && suppressOutline(menu.on.kind, menu.on.id)}
                        onDelete={() => menu.on.target === "item" && removeOutline(menu.on.kind, menu.on.id)}
                        close={closeMenu}
                    />
                )}
                {makingSlides && (
                    <SlidesDialog
                        study={all}
                        name={name}
                        shape={shape}
                        piece={piece}
                        solved={solved}
                        missing={model.cases
                            .filter((each) => !(all.results.has(each.id) && solved.has(each.id)))
                            .map((each) => each.name)}
                        onClose={() => setMakingSlides(false)}
                    />
                )}
                {people && (
                    <PeopleDialog
                        of={people}
                        onChange={(now) => {
                            access.current = now;
                            setPeople(now);
                            if (!now.can_edit) onReopen(); // they took themselves off it
                        }}
                        onClose={() => setPeople(null)}
                    />
                )}
                {history && (
                    <HistoryDialog
                        revisions={history}
                        onClose={() => setHistory(null)}
                        onNote={(number, note) =>
                            void yansys.noteRevision(id, number, note).then(
                                (made) =>
                                    setHistory(
                                        (now) => now && now.map((each) => (each.number === number ? made : each)),
                                    ),
                                (error: unknown) => setNotice(message(error)),
                            )
                        }
                        onRestore={(number) =>
                            void yansys
                                .restoreRevision(id, number, saving.current.version)
                                .then(onReopen, (error: unknown) => {
                                    setHistory(null);
                                    setNotice(message(error));
                                })
                        }
                    />
                )}
            </div>
        </ReadOnly.Provider>
    );
}

const SuppressToggle = ({
    what,
    suppressed,
    onToggle,
}: {
    what: string;
    suppressed: boolean;
    onToggle: () => void;
}) => (
    <button
        type="button"
        className="button-small"
        aria-pressed={suppressed}
        aria-label={suppressed ? `Unsuppress ${what}` : `Suppress ${what}`}
        title={suppressed ? "Include this in meshing and solving again" : "Disable this without deleting it"}
        onClick={onToggle}
    >
        {suppressed ? "Unsuppress" : "Suppress"}
    </button>
);

const Remove = ({ what, onRemove }: { what: string; onRemove: () => void }) => (
    <button
        type="button"
        className="button-small"
        aria-label={`Delete ${what}`}
        title="Undo puts it back"
        onClick={onRemove}
    >
        Delete
    </button>
);

function SaveStatus({ status, onRetry, onReopen }: { status: Status; onRetry: () => void; onReopen: () => void }) {
    if (typeof status === "object")
        return (
            <span className="yy-status yy-bad" role="alert">
                Not saved: {status.failed}{" "}
                <button type="button" className="button-small" onClick={status.conflict ? onReopen : onRetry}>
                    {status.conflict ? "Open the latest" : "Try again"}
                </button>
            </span>
        );
    return (
        <span className="yy-status muted" role="status">
            {status === "saved" ? "Saved" : "Saving…"}
        </span>
    );
}

// --- the outline --------------------------------------------------------------------------------------------------

function Outline({
    all,
    selected,
    solvedHere,
    failures,
    partName,
    onSelect,
    onAdd,
    onMenu,
}: {
    all: Study;
    selected: Selected;
    solvedHere: ReadonlyMap<string, Solved>;
    failures: Record<string, string>;
    partName: string | null;
    onSelect: (selected: Selected) => void;
    onAdd: (kind: Kind) => void;
    onMenu: (menu: OutlineMenuState) => void;
}) {
    const { model, material } = all;
    const viewing = useContext(ReadOnly);
    const kindMap = {
        control: "controls",
        support: "supports",
        load: "loads",
        case: "cases",
        requirement: "requirements",
        sheet: "sheets",
    } as const;
    const isAt = (kind: Selected["kind"], id?: string) =>
        selected.kind === kind && ("id" in selected ? selected.id : undefined) === id;
    const row = (
        to: Selected,
        label: ReactNode,
        tag?: ReactNode,
        itemInfo?: { name: string; suppressed?: boolean },
    ) => {
        const id = "id" in to ? to.id : undefined;
        const suppressed = Boolean(itemInfo?.suppressed);
        return (
            <li key={id ?? to.kind}>
                <button
                    type="button"
                    className={`yy-outline-row${suppressed ? " yy-outline-suppressed" : ""}`}
                    aria-current={isAt(to.kind, id) ? "true" : undefined}
                    title={suppressed ? "Suppressed" : undefined}
                    onClick={() => onSelect(to)}
                    onContextMenu={
                        "id" in to && itemInfo
                            ? (event) => {
                                  event.preventDefault();
                                  onSelect(to);
                                  onMenu({
                                      at: { left: event.clientX, top: event.clientY },
                                      on: {
                                          target: "item",
                                          kind: kindMap[to.kind],
                                          id: to.id,
                                          name: itemInfo.name,
                                          suppressed,
                                      },
                                  });
                              }
                            : undefined
                    }
                >
                    <span className="yy-outline-name">{label}</span>
                    {suppressed ? <span className="yy-suppressed-badge">Suppressed</span> : tag}
                </button>
            </li>
        );
    };
    const mark = (look: "good" | "old" | "bad" | "todo", said: string) => (
        <span className={`yy-mark yy-mark-${look}`} title={said}>
            <span className="visually-hidden">{said}</span>
        </span>
    );
    const caseMark = (one: LoadCase) =>
        failures[one.id]
            ? mark("bad", failures[one.id]!)
            : all.cases.get(one.id)!.problems.length
              ? mark("todo", "Not ready to solve")
              : all.results.has(one.id)
                ? mark("good", solvedHere.has(one.id) ? "Solved" : "Solved: solve it again to see it on the part")
                : all.stale.has(one.id)
                  ? mark("old", "Changed since it was solved")
                  : mark("todo", "Not solved yet");
    const group = (label: string, kind: Kind, rows: ReactNode[], word: string) => (
        <section
            onContextMenu={
                viewing
                    ? undefined
                    : (event) => {
                          if (event.defaultPrevented) return;
                          event.preventDefault();
                          onMenu({
                              at: { left: event.clientX, top: event.clientY },
                              on: { target: "section", kind, label },
                          });
                      }
            }
        >
            <h3>
                {label}
                {!viewing && (
                    <button type="button" aria-label={`Add ${word}`} title={`Add ${word}`} onClick={() => onAdd(kind)}>
                        +
                    </button>
                )}
            </h3>
            {rows.length > 0 && <ul>{rows}</ul>}
        </section>
    );
    const verdicts = model.requirements.map((one) => check(one, all).met);
    return (
        <nav className="yy-outline" aria-label="Outline">
            <section>
                <ul>
                    {row({ kind: "report" }, "Report")}
                    {row(
                        { kind: "part" },
                        <>Geometry{partName && <small>{partName}</small>}</>,
                        !partName && mark("todo", "None yet"),
                    )}
                    {row(
                        { kind: "material" },
                        <>Material{material && <small>{material.name}</small>}</>,
                        !material && mark("todo", "None yet"),
                    )}
                </ul>
            </section>
            {group(
                "Mesh",
                "controls",
                [
                    row({ kind: "mesh" }, "Mesh settings"),
                    ...model.controls.map((one) =>
                        row(
                            { kind: "control", id: one.id },
                            one.name,
                            one.type !== "body" && !one.faces.length && mark("todo", "No faces yet"),
                            one,
                        ),
                    ),
                ],
                "a mesh control",
            )}
            {group(
                "Supports",
                "supports",
                model.supports.map((one) =>
                    row(
                        { kind: "support", id: one.id },
                        one.name,
                        !one.faces.length && mark("todo", "No faces yet"),
                        one,
                    ),
                ),
                "a support",
            )}
            {group(
                "Loads",
                "loads",
                model.loads.map((one) => row({ kind: "load", id: one.id }, one.name, undefined, one)),
                "a load",
            )}
            {group(
                "Load cases",
                "cases",
                model.cases.map((one) => row({ kind: "case", id: one.id }, one.name, caseMark(one), one)),
                "a load case",
            )}
            {group(
                "Requirements",
                "requirements",
                model.requirements.length
                    ? [
                          row({ kind: "requirements" }, <span className="muted">All requirements</span>),
                          ...model.requirements.map((one, i) =>
                              row(
                                  { kind: "requirement", id: one.id },
                                  one.name,
                                  verdicts[i] === null
                                      ? mark("todo", "Open")
                                      : verdicts[i]
                                        ? mark("good", "Met")
                                        : mark("bad", "Not met"),
                                  one,
                              ),
                          ),
                      ]
                    : [],
                "a requirement",
            )}
            {group(
                "Sheets",
                "sheets",
                model.sheets.map((one) => row({ kind: "sheet", id: one.id }, one.name, undefined, one)),
                "a sheet",
            )}
        </nav>
    );
}

function HistoryDialog({
    revisions,
    onClose,
    onNote,
    onRestore,
}: {
    revisions: RevisionInfo[];
    onClose: () => void;
    onNote: (number: number, note: string) => void;
    onRestore: (number: number) => void;
}) {
    const viewing = useContext(ReadOnly);
    return (
        <Dialog title="History" wide tall cancel="Close" onCancel={onClose}>
            <ul className="yy-history">
                {revisions.map((one, i) => (
                    <li key={one.number}>
                        <div>
                            <strong>Revision {one.number}</strong> <Time at={one.saved_at} />
                            {one.author && ` by ${one.author.name}`}
                            {one.restored_from !== null && (
                                <span className="muted">, from revision {one.restored_from}</span>
                            )}
                            {i > 0 && !viewing && (
                                <button type="button" className="button-small" onClick={() => onRestore(one.number)}>
                                    Go back to it
                                </button>
                            )}
                        </div>
                        {viewing ? (
                            one.note && <p>{one.note}</p>
                        ) : (
                            <TextField
                                hidden
                                label={`Revision ${one.number}'s note`}
                                value={one.note}
                                placeholder="Name"
                                onCommit={(note) => onNote(one.number, note)}
                            />
                        )}
                    </li>
                ))}
            </ul>
        </Dialog>
    );
}
