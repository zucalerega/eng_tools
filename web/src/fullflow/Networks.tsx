import { useEffect, useState, type DragEvent } from "react";
import { Dialog, Notice, Time } from "../components";
import { MenuHelp } from "../MenuHelp";
import { MoveDialog, NameDialog } from "../FolderDialogs";
import { pathTo, within } from "../folders";
import { formatTime } from "../format";
import { Link, navigate } from "../router";
import { fullflow, type About, type NetworkFolder, type NetworkInfo } from "./api";
import { NewNetworkDialog } from "./NewNetwork";
import { ConnectPiperDialog, networkOfDiagram } from "./PiperLinks";

// The networks, in folders, as Piper's diagrams are: a folder's own folders and networks, and every network when
// searching (by name, folder, or description). Networks and folders are moved by dragging them onto a folder (or a
// folder in the path above), or by choosing them and Move to; chosen networks are deleted together. A network's
// Duplicate makes a copy that keeps its links to Piper but not the Yorg folder its runs go to (server: networks.py).

export const folderUrl = (id: number | null): string => (id === null ? "/fullflow" : `/fullflow/folders/${id}`);
export const networkUrl = (id: number): string => `/fullflow/networks/${id}`;

const DRAGGED = "application/x-fullflow-move"; // {networks: number[], folder: number | null}
const MAX_LISTED = 8; // networks a delete names; past that, how many more

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

type Asking =
    | { kind: "new-folder" }
    | { kind: "new-network" }
    | { kind: "from-piper" }
    | { kind: "rename"; folder: NetworkFolder }
    | { kind: "delete-folder"; folder: NetworkFolder }
    | { kind: "move" }
    | { kind: "delete-chosen" }
    | null;

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function NetworksPage({ folder }: { folder: number | null }) {
    const [networks, setNetworks] = useState<NetworkInfo[] | null>(null);
    const [folders, setFolders] = useState<NetworkFolder[] | null>(null);
    const [filter, setFilter] = useState("");
    const [problem, setProblem] = useState<string | null>(null);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const [dialog, setDialog] = useState<Asking>(null);
    const [dropping, setDropping] = useState<string | null>(null); // the folder's key a drag is over
    const [about, setAbout] = useState<About | null>(null);
    const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const searching = words.length > 0;

    const load = () =>
        Promise.all([fullflow.networks(), fullflow.folders()]).then(
            ([allNetworks, allFolders]) => {
                setNetworks(allNetworks);
                setFolders(allFolders);
            },
            (error: unknown) => setProblem(message(error)),
        );
    useEffect(() => {
        void load();
        fullflow.about().then(setAbout, () => undefined);
    }, []);
    useEffect(() => setSelected(new Set()), [folder]);

    const byId = new Map((folders ?? []).map((one) => [one.id, one] as const));
    const here = folder === null ? null : (byId.get(folder) ?? null);
    const path = pathTo(folder, byId);
    const all = networks ?? [];
    const has = (texts: string[]) => words.every((word) => texts.some((one) => one.toLowerCase().includes(word)));
    const shownNetworks = searching
        ? all.filter((one) => has([one.name, one.folder, one.description]))
        : all.filter((one) => one.folder_id === folder);
    const shownFolders = searching
        ? (folders ?? []).filter((one) => has([one.name]))
        : (folders ?? []).filter((one) => one.parent_id === folder);
    const inside = (id: number) => all.filter((one) => within(one.folder_id, id, byId)).length;
    const where = (id: number | null) => (id === null ? "Networks" : (byId.get(id)?.path ?? "Networks"));
    const chosen = all.filter((one) => selected.has(one.id));
    const theirs = chosen.filter((one) => !one.can_delete);

    async function act(work: () => Promise<unknown>) {
        setProblem(null);
        try {
            await work();
        } catch (error) {
            setProblem(message(error));
        }
        await load();
    }

    async function duplicate(network: NetworkInfo) {
        setProblem(null);
        try {
            navigate(networkUrl((await fullflow.duplicate(network.id)).id));
        } catch (error) {
            setProblem(message(error));
        }
    }

    // Dragging networks and folders onto a folder.
    const moving = (event: DragEvent) => event.dataTransfer.types.includes(DRAGGED);
    const dropOn = (target: number | null, key: string) => ({
        onDragOver: (event: DragEvent) => {
            if (moving(event)) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDropping(key);
            }
        },
        onDragLeave: () => setDropping((current) => (current === key ? null : current)),
        onDrop: (event: DragEvent) => {
            if (!moving(event)) {
                return;
            }
            event.preventDefault();
            setDropping(null);
            const { networks: ids, folder: moved } = JSON.parse(event.dataTransfer.getData(DRAGGED)) as {
                networks: number[];
                folder: number | null;
            };
            if (moved !== null) {
                if (target !== null && within(target, moved, byId)) {
                    setProblem("A folder can't go inside itself");
                    return;
                }
                void act(() => fullflow.changeFolder(moved, { parent_id: target }));
            } else if (ids.length > 0) {
                setSelected(new Set());
                void act(() => fullflow.moveAll(ids, target));
            }
        },
    });
    const drag = (event: DragEvent, payload: { networks: number[]; folder: number | null }) => {
        event.dataTransfer.setData(DRAGGED, JSON.stringify(payload));
        event.dataTransfer.effectAllowed = "move";
    };
    const choose = (id: number, on: boolean) => {
        const next = new Set(selected);
        if (on) {
            next.add(id);
        } else {
            next.delete(id);
        }
        setSelected(next);
    };

    return (
        <section className="ff-networks">
            <div className="page-head">
                <div className="page-title">
                    {here && (
                        <nav className="breadcrumbs" aria-label="Folders">
                            <Link
                                to={folderUrl(null)}
                                className={dropping === "top" ? "ff-drop-folder" : undefined}
                                {...dropOn(null, "top")}
                            >
                                Networks
                            </Link>
                            {path.slice(0, -1).map((one) => (
                                <span key={one.id}>
                                    <span className="separator" aria-hidden="true">
                                        /
                                    </span>
                                    <Link
                                        to={folderUrl(one.id)}
                                        className={dropping === `crumb-${one.id}` ? "ff-drop-folder" : undefined}
                                        {...dropOn(one.id, `crumb-${one.id}`)}
                                    >
                                        {one.name}
                                    </Link>
                                </span>
                            ))}
                        </nav>
                    )}
                    <h1 title={about ? `Simulated with FullFlow ${about.fullflow}` : undefined}>
                        {here?.name ?? "Networks"}
                    </h1>
                </div>
                <div className="page-actions">
                    <button type="button" onClick={() => setDialog({ kind: "new-folder" })}>
                        New folder
                    </button>
                    <button
                        type="button"
                        title="A network of a Piper diagram's P&ID, its parts linked to it"
                        onClick={() => setDialog({ kind: "from-piper" })}
                    >
                        From Piper diagram
                    </button>
                    <button type="button" className="button-primary" onClick={() => setDialog({ kind: "new-network" })}>
                        New network
                    </button>
                </div>
            </div>
            {folder !== null && folders !== null && !here && (
                <Notice tone="warning">
                    This folder isn&apos;t there any more. <Link to="/fullflow">Back to the networks</Link>
                </Notice>
            )}
            {problem && <Notice tone="error">{problem}</Notice>}
            {networks === null && !problem && <p className="muted">Loading…</p>}
            {networks !== null && (
                <>
                    <input
                        type="search"
                        className="search"
                        placeholder="Find networks, in every folder"
                        aria-label="Find networks"
                        value={filter}
                        onChange={(event) => setFilter(event.target.value)}
                    />
                    {selected.size > 0 && (
                        <div className="selection-bar" role="status">
                            <span>{plural(selected.size, "network")} chosen</span>
                            <button type="button" className="button-small" onClick={() => setDialog({ kind: "move" })}>
                                Move to…
                            </button>
                            <button
                                type="button"
                                className="button-small"
                                disabled={theirs.length > 0}
                                title={
                                    theirs.length > 0
                                        ? `Only whoever made a network, or an admin, deletes it: ${theirs[0]!.name} isn't yours`
                                        : undefined
                                }
                                onClick={() => setDialog({ kind: "delete-chosen" })}
                            >
                                Delete…
                            </button>
                            <button type="button" className="button-small" onClick={() => setSelected(new Set())}>
                                Clear
                            </button>
                        </div>
                    )}
                    {shownFolders.length === 0 && shownNetworks.length === 0 ? (
                        <div className="empty">
                            {searching
                                ? "No network has that."
                                : folder === null
                                  ? "No networks yet. Make the first with New network."
                                  : "This folder is empty: make a network here, or drag networks onto it."}
                        </div>
                    ) : (
                        <div className="table-scroll">
                            <table className="table ff-list" aria-label="Networks">
                                <thead>
                                    <tr>
                                        <th className="select">
                                            <input
                                                type="checkbox"
                                                aria-label="Choose every network here"
                                                disabled={shownNetworks.length === 0}
                                                checked={
                                                    shownNetworks.length > 0 &&
                                                    shownNetworks.every((one) => selected.has(one.id))
                                                }
                                                onChange={(event) =>
                                                    setSelected(
                                                        new Set(
                                                            event.target.checked
                                                                ? shownNetworks.map((one) => one.id)
                                                                : [],
                                                        ),
                                                    )
                                                }
                                            />
                                        </th>
                                        <th>Name</th>
                                        <th className="numeric">Nodes</th>
                                        <th className="numeric">Components</th>
                                        <th>Changed</th>
                                        <th />
                                    </tr>
                                </thead>
                                <tbody>
                                    {shownFolders.map((one) => (
                                        <tr
                                            key={`folder-${one.id}`}
                                            className={dropping === `folder-${one.id}` ? "ff-drop-folder" : undefined}
                                            draggable
                                            onDragStart={(event) => drag(event, { networks: [], folder: one.id })}
                                            {...dropOn(one.id, `folder-${one.id}`)}
                                        >
                                            <td className="select" />
                                            <td>
                                                <Link to={folderUrl(one.id)} className="name folder-name">
                                                    <span className="file-icon file-icon-folder" aria-hidden="true" />
                                                    {one.name}
                                                </Link>
                                                {searching && one.parent_id !== null && (
                                                    <p className="muted ff-description">in {where(one.parent_id)}</p>
                                                )}
                                            </td>
                                            <td className="numeric muted" colSpan={2}>
                                                {plural(inside(one.id), "network")}
                                            </td>
                                            <td>
                                                {one.created_by?.name ?? "—"}
                                                <span className="muted">
                                                    {" · "}
                                                    <Time at={one.created_at} />
                                                </span>
                                            </td>
                                            <td className="row-actions">
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    aria-label={`Rename ${one.name}`}
                                                    onClick={() => setDialog({ kind: "rename", folder: one })}
                                                >
                                                    Rename
                                                </button>
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    aria-label={`Delete ${one.name}`}
                                                    onClick={() => setDialog({ kind: "delete-folder", folder: one })}
                                                >
                                                    Delete
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                    {shownNetworks.map((network) => (
                                        <tr
                                            key={network.id}
                                            draggable
                                            onDragStart={(event) =>
                                                drag(event, {
                                                    networks: selected.has(network.id) ? [...selected] : [network.id],
                                                    folder: null,
                                                })
                                            }
                                        >
                                            <td className="select">
                                                <input
                                                    type="checkbox"
                                                    aria-label={`Choose ${network.name}`}
                                                    checked={selected.has(network.id)}
                                                    onChange={(event) => choose(network.id, event.target.checked)}
                                                />
                                            </td>
                                            <td>
                                                <Link to={networkUrl(network.id)} className="name">
                                                    {network.name}
                                                </Link>
                                                {network.editing && (
                                                    <span
                                                        className="badge ff-badge-editing"
                                                        title={`Since ${formatTime(network.editing.since)}`}
                                                    >
                                                        {network.editing.by.name} is editing
                                                    </span>
                                                )}
                                                {searching && (
                                                    <p className="muted ff-description">
                                                        in {where(network.folder_id)}
                                                    </p>
                                                )}
                                                {network.description && (
                                                    <p className="muted ff-description">{network.description}</p>
                                                )}
                                            </td>
                                            <td className="numeric">{network.nodes}</td>
                                            <td className="numeric">{network.edges}</td>
                                            <td>
                                                {network.updated_by?.name ?? "—"}
                                                <span className="muted">
                                                    {" · "}
                                                    <Time at={network.updated_at} />
                                                </span>
                                            </td>
                                            <td className="row-actions">
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    aria-label={`Duplicate ${network.name}`}
                                                    title="A copy, with its Piper links but without its Yorg folder"
                                                    onClick={() => void duplicate(network)}
                                                >
                                                    Duplicate
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}
            <p className="muted ff-foot">
                <Link to="/fullflow/deleted">Deleted networks</Link>
            </p>
            {dialog?.kind === "new-network" && (
                <NewNetworkDialog
                    title={here ? `New network in ${here.name}` : "New network"}
                    folder={folder}
                    onCancel={() => setDialog(null)}
                    onDone={(made) => {
                        setDialog(null);
                        navigate(networkUrl(made.id));
                    }}
                />
            )}
            {dialog?.kind === "from-piper" && (
                <ConnectPiperDialog
                    title={
                        here ? `New network in ${here.name}, from a Piper diagram` : "New network from a Piper diagram"
                    }
                    confirm="Make it"
                    connected={new Set()}
                    addChoice={false}
                    onCancel={() => setDialog(null)}
                    onConnect={async (diagram) => {
                        const { network, name } = await networkOfDiagram(diagram.id);
                        const made = await fullflow.create({ name, folder_id: folder, network });
                        setDialog(null);
                        navigate(networkUrl(made.id));
                    }}
                />
            )}
            {dialog?.kind === "new-folder" && (
                <NameDialog
                    title={here ? `New folder in ${here.name}` : "New folder"}
                    confirm="Make it"
                    onCancel={() => setDialog(null)}
                    onName={async (name) => {
                        await fullflow.addFolder(name, folder);
                        setDialog(null);
                        await load();
                    }}
                />
            )}
            {dialog?.kind === "rename" && (
                <NameDialog
                    title={`Rename ${dialog.folder.name}`}
                    confirm="Rename"
                    initial={dialog.folder.name}
                    onCancel={() => setDialog(null)}
                    onName={async (name) => {
                        await fullflow.changeFolder(dialog.folder.id, { name });
                        setDialog(null);
                        await load();
                    }}
                />
            )}
            {dialog?.kind === "delete-folder" && (
                <Dialog
                    title={`Delete ${dialog.folder.name}?`}
                    confirm="Delete"
                    danger
                    onConfirm={() => {
                        const gone = dialog.folder;
                        setDialog(null);
                        void act(() => fullflow.removeFolder(gone.id));
                    }}
                    onCancel={() => setDialog(null)}
                    help={
                        <MenuHelp
                            label="Delete folder"
                            title="Deleting a folder"
                            bullets={[
                                "Only empty folders can be deleted—move networks and subfolders out first.",
                                "Deleted networks inside it move up to the parent folder.",
                            ]}
                        />
                    }
                >
                    <p>
                        Only an empty folder can be deleted: move its networks and folders out first. Deleted networks
                        that were in it go to the folder it&apos;s in.
                    </p>
                </Dialog>
            )}
            {dialog?.kind === "delete-chosen" && (
                <Dialog
                    title={`Delete ${chosen.length === 1 ? chosen[0]!.name : plural(chosen.length, "network")}?`}
                    confirm="Delete"
                    danger
                    disabled={chosen.length === 0}
                    onConfirm={() => {
                        const ids = chosen.map((one) => one.id);
                        setDialog(null);
                        setSelected(new Set());
                        void act(() => fullflow.removeAll(ids));
                    }}
                    onCancel={() => setDialog(null)}
                    help={
                        <MenuHelp
                            label="Delete networks"
                            title="Deleting networks"
                            bullets={[
                                "Moves the selected networks (with their history) to Deleted networks.",
                                "The creator or an admin can restore them later from Deleted networks.",
                            ]}
                        />
                    }
                >
                    <p>
                        {chosen.length === 1 ? "It goes" : "They go"} to{" "}
                        <Link to="/fullflow/deleted">Deleted networks</Link>, history and all, where whoever made{" "}
                        {chosen.length === 1 ? "it" : "them"}, or an admin, can restore{" "}
                        {chosen.length === 1 ? "it" : "them"}.
                    </p>
                    {chosen.length > 1 && (
                        <ul className="plain" aria-label="Networks to delete">
                            {chosen.slice(0, MAX_LISTED).map((one) => (
                                <li key={one.id}>{one.name}</li>
                            ))}
                            {chosen.length > MAX_LISTED && (
                                <li className="muted">and {chosen.length - MAX_LISTED} more</li>
                            )}
                        </ul>
                    )}
                </Dialog>
            )}
            {dialog?.kind === "move" && folders && (
                <MoveDialog
                    folders={folders}
                    title={`Move ${selected.size === 1 ? "a network" : plural(selected.size, "network")}`}
                    top="Networks"
                    from={folder}
                    onCancel={() => setDialog(null)}
                    onMove={(target) => {
                        const ids = [...selected];
                        setDialog(null);
                        setSelected(new Set());
                        void act(() => fullflow.moveAll(ids, target));
                    }}
                />
            )}
        </section>
    );
}

/** The deleted networks: each kept, history and all, to restore in its folder. */
export function DeletedPage() {
    const [networks, setNetworks] = useState<NetworkInfo[] | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const load = () => fullflow.networks(true).then(setNetworks, (error: unknown) => setProblem(message(error)));
    useEffect(() => {
        void load();
    }, []);
    async function restore(network: NetworkInfo) {
        setProblem(null);
        try {
            await fullflow.restoreAll([network.id]);
        } catch (error) {
            setProblem(message(error));
        }
        await load();
    }
    return (
        <section className="ff-networks">
            <div className="page-head">
                <h1 className="page-title">Deleted networks</h1>
                <div className="page-actions">
                    <Link className="button" to="/fullflow">
                        Back to the networks
                    </Link>
                </div>
            </div>
            {problem && <Notice tone="error">{problem}</Notice>}
            {networks === null && !problem && <p className="muted">Loading…</p>}
            {networks?.length === 0 && <div className="empty">Nothing&apos;s been deleted.</div>}
            {networks !== null && networks.length > 0 && (
                <table className="table" aria-label="Deleted networks">
                    <thead>
                        <tr>
                            <th>Name</th>
                            <th>Deleted</th>
                            <th />
                        </tr>
                    </thead>
                    <tbody>
                        {networks.map((network) => (
                            <tr key={network.id}>
                                <td>
                                    <Link to={networkUrl(network.id)} className="name">
                                        {network.name}
                                    </Link>
                                    {network.folder && <p className="muted ff-description">in {network.folder}</p>}
                                </td>
                                <td>
                                    {network.deleted_by?.name ?? "—"}
                                    <span className="muted">
                                        {" · "}
                                        {network.deleted_at && <Time at={network.deleted_at} />}
                                    </span>
                                </td>
                                <td className="row-actions">
                                    {network.can_delete && (
                                        <button
                                            type="button"
                                            className="button-small"
                                            aria-label={`Restore ${network.name}`}
                                            onClick={() => void restore(network)}
                                        >
                                            Restore
                                        </button>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
}
