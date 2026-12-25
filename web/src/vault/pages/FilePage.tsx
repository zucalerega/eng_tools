import { useEffect, useId, useState } from "react";
import { useAdminMode } from "../admin";
import { type FileDetail, type Version, type VaultFile, vaultApi } from "../api";
import { CheckinDialog, UndoCheckoutDialog } from "../checkin";
import { checkedOutHere, WEB_HOST } from "../checkouts";
import { Dialog, Notice, Time } from "../../components";
import { FullflowUses } from "../fullflowUses";
import { FileIcon, FileName, LockLabel, OpenInCaliper, OpenInSolidWorks, StatusLabel } from "../components";
import { formatSize } from "../../format";
import { DeleteDialog } from "../manage";
import { NewFileDialog, StartedNotice } from "../newFile";
import { kindOf, parentOf, titleBeside, trashUrl } from "../paths";
import { Link } from "../../router";
import { atLeast, nearestFolder, roleIn, useStore, useVault } from "../store";
import { parentsOf, StructureTree, UsedVersion } from "../structure";
import { Breadcrumbs } from "./Browse";

type Asking =
    | { action: "release" }
    | { action: "revert"; version: number }
    | { action: "delete" }
    | { action: "checkin" }
    | { action: "undo" }
    | { action: "title" }
    | { action: "comment"; version: Version }
    | null;

export function FilePage({ id }: { id: number }) {
    const vault = useVault();
    const store = useStore();
    const adminMode = useAdminMode(vault);
    const live = vault.files.get(id); // kept current by the sync feed
    const [detail, setDetail] = useState<FileDetail | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [asking, setAsking] = useState<Asking>(null);
    const [comment, setComment] = useState("");
    const [busy, setBusy] = useState(false);
    const [edits, setEdits] = useState(0); // comments changed here, which the sync feed doesn't carry

    // The history, loaded again whenever the file changes: a check-in, check-out, or revert anywhere.
    const stamp = live
        ? `${live.version}|${live.checked_out?.user.id ?? ""}|${live.checked_out?.since ?? ""}|${edits}`
        : `${edits}`;
    useEffect(() => {
        let current = true;
        vaultApi.file(id).then(
            (loaded) => current && (setDetail(loaded), setProblem(null)),
            (error: Error) => current && setProblem(error.message),
        );
        return () => {
            current = false;
        };
    }, [id, stamp]);

    if (!detail) {
        return problem ? <Notice tone="error">{problem}</Notice> : <p className="muted">Loading…</p>;
    }
    const file = live ?? detail.file;
    const folder = parentOf(file.path);
    const shelf = nearestFolder(vault, folder); // its folder may be in the trash too
    const role = roleIn(vault, shelf);
    const lock = file.checked_out;
    const holder = lock && lock.user.id !== vault.me?.id ? lock : null; // checked out by someone else
    const mine = lock !== null && holder === null;
    const here = checkedOutHere(vault, file); // checked out to you in the web app
    const canLead = atLeast(role, "lead");
    const canEdit = atLeast(role, "editor");
    const canRevert = canEdit && !file.deleted_at && (!holder || (adminMode && canLead));
    const kind = kindOf(file.name);

    async function act(action: () => Promise<unknown>) {
        setBusy(true);
        try {
            await action();
            setAsking(null);
            setComment("");
            await store.refresh();
        } catch (error) {
            setProblem(error instanceof Error ? error.message : String(error));
            setAsking(null);
        } finally {
            setBusy(false);
        }
    }

    return (
        <article>
            <Breadcrumbs path={folder} />
            <header className="file-head">
                <h1>
                    <FileIcon name={file.name} />
                    {file.name}
                </h1>
                {titleBeside(file) && <p className="file-head-title">{file.title}</p>}
                {file.vendor && (
                    <p>
                        <span className="tag" title="It keeps its vendor's name, rather than taking a part number">
                            Vendor's part
                        </span>
                    </p>
                )}
                <p className="muted">
                    v{file.version} · {formatSize(file.size)} · changed <Time at={file.modified_at} /> by{" "}
                    {file.modified_by.name} · created <Time at={file.created_at} />
                    {file.created_by && ` by ${file.created_by.name}`}
                </p>
                {file.former_names.length > 0 && (
                    <p className="muted" title="SolidWorks files saved before its renames still find it by these">
                        Formerly {file.former_names.join(", ")}
                    </p>
                )}
                {file.deleted_at && (
                    <Notice tone="warning">
                        <span className="notice-row">
                            <span>
                                This file was deleted from the vault <Time at={file.deleted_at} />
                                {file.deleted_by && ` by ${file.deleted_by.name}`}. It's in the{" "}
                                <Link to={trashUrl(shelf)}>trash of {shelf || "the top folder"}</Link>
                                {shelf !== folder && ", with its folder"}.
                            </span>
                            {canEdit && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => act(() => vaultApi.restore(file.id))}
                                >
                                    Restore
                                </button>
                            )}
                        </span>
                    </Notice>
                )}
                {lock && (
                    <p>
                        <LockLabel lock={lock} me={vault.me} />
                    </p>
                )}
                <div className="actions">
                    {!file.deleted_at && <OpenInSolidWorks path={file.path} />}
                    <OpenInCaliper file={file} />
                    <a className="button" href={vaultApi.downloadUrl(file.id)} download>
                        Download
                    </a>
                    {canEdit && !file.deleted_at && !lock && (
                        <button
                            type="button"
                            disabled={busy}
                            title="Check it out here, to change it without SolidWorks"
                            onClick={() => act(() => vaultApi.checkout([file.id], WEB_HOST))}
                        >
                            Check out
                        </button>
                    )}
                    {here && (
                        <button type="button" onClick={() => setAsking({ action: "checkin" })}>
                            Check in…
                        </button>
                    )}
                    {mine && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                                here ? act(() => vaultApi.releaseCheckouts([file.id])) : setAsking({ action: "undo" })
                            }
                        >
                            Undo check-out
                        </button>
                    )}
                    {holder && adminMode && canLead && (
                        <button
                            type="button"
                            className="button-danger"
                            onClick={() => setAsking({ action: "release" })}
                        >
                            Release check-out
                        </button>
                    )}
                    {canEdit && !file.deleted_at && (
                        <button
                            type="button"
                            title="What it's called, shown with its name: no new version, and no check-out"
                            onClick={() => setAsking({ action: "title" })}
                        >
                            Edit title…
                        </button>
                    )}
                    {canEdit && !file.deleted_at && !holder && (
                        <button type="button" onClick={() => setAsking({ action: "delete" })}>
                            Delete…
                        </button>
                    )}
                </div>
            </header>

            {problem && <Notice tone="error">{problem}</Notice>}
            {here && (
                <Notice tone="info">
                    It's checked out to you here, in the web app. Download it and change it, then check in the new
                    version. To change it in SolidWorks instead, open it there: the Vault tab offers to move the
                    check-out to that computer.
                </Notice>
            )}
            {kind === "drawing" && file.uses.length === 0 && (
                <Notice tone="warning">
                    This drawing isn't linked to the part or assembly it shows. Check it in again from SolidWorks, where
                    Vault records what each drawing shows.
                </Notice>
            )}

            {(kind === "part" || kind === "assembly") && <Drawings model={file} canAdd={canEdit && !file.deleted_at} />}
            <div className="columns">
                <section>
                    <h2>{kind === "assembly" ? "Contains" : kind === "drawing" ? "Shows" : "Uses"}</h2>
                    <StructureTree
                        file={file}
                        direction="down"
                        empty={`v${file.version} doesn't use other files in the vault.`}
                    />
                </section>
                {kind !== "drawing" && (
                    <section>
                        <h2>Used in</h2>
                        <StructureTree
                            file={file}
                            direction="up"
                            empty={
                                kind === "assembly"
                                    ? "No other assembly uses it: it's a top-level assembly."
                                    : "No assembly uses it."
                            }
                        />
                    </section>
                )}
            </div>

            <FullflowUses file={file.id} />

            <h2>History</h2>
            <table className="table history">
                <thead>
                    <tr>
                        <th>Version</th>
                        <th>When</th>
                        <th>Who</th>
                        <th>Comment</th>
                        <th className="numeric">Size</th>
                        <th>
                            <span className="visually-hidden">Actions</span>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {detail.versions.map((version) => (
                        <tr key={version.number}>
                            <td>v{version.number}</td>
                            <td>
                                <Time at={version.created_at} />
                            </td>
                            <td>
                                {version.author.name}
                                <span className="muted"> on {version.host}</span>
                            </td>
                            <td className="comment">
                                {version.comment || <span className="muted">No comment</span>}
                                {version.comment_edited_at && (
                                    <span className="muted">
                                        {" "}
                                        (edited
                                        {version.comment_edited_by && ` by ${version.comment_edited_by.name}`}{" "}
                                        <Time at={version.comment_edited_at} />)
                                    </span>
                                )}
                            </td>
                            <td className="numeric">{formatSize(version.size)}</td>
                            <td className="row-actions">
                                <a
                                    className="button button-small"
                                    href={vaultApi.downloadUrl(file.id, version.number)}
                                    download
                                >
                                    Download
                                </a>
                                {version.comment_editable && (
                                    <button
                                        type="button"
                                        className="button-small"
                                        title="Fix its comment: no new version, and no check-out"
                                        onClick={() => setAsking({ action: "comment", version })}
                                    >
                                        Edit comment…
                                    </button>
                                )}
                                {canRevert && version.number !== file.version && (
                                    <button
                                        type="button"
                                        className="button-small"
                                        onClick={() => setAsking({ action: "revert", version: version.number })}
                                    >
                                        Revert to v{version.number}
                                    </button>
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>

            {asking?.action === "delete" && (
                <DeleteDialog files={[file]} folders={[]} onClose={() => setAsking(null)} />
            )}
            {asking?.action === "checkin" && <CheckinDialog files={[file]} onClose={() => setAsking(null)} />}
            {asking?.action === "title" && <TitleDialog file={file} onClose={() => setAsking(null)} />}
            {asking?.action === "comment" && (
                <CommentDialog
                    file={file}
                    version={asking.version}
                    onClose={() => setAsking(null)}
                    onSaved={() => (setAsking(null), setEdits((count) => count + 1))}
                />
            )}
            {asking?.action === "undo" && <UndoCheckoutDialog files={[file]} onClose={() => setAsking(null)} />}
            {asking?.action === "release" && holder && (
                <Dialog
                    title={`Release ${holder.user.name}'s check-out?`}
                    confirm="Release check-out"
                    danger
                    busy={busy}
                    onCancel={() => setAsking(null)}
                    onConfirm={() => act(() => vaultApi.releaseCheckouts([file.id]))}
                >
                    <p>
                        {file.name} becomes free for anyone to check out. {holder.user.name}'s changes stay on{" "}
                        {holder.host}: to check them in, they'll have to check it out again.
                    </p>
                </Dialog>
            )}
            {asking?.action === "revert" && (
                <Dialog
                    title={`Revert ${file.name} to v${asking.version}?`}
                    confirm={`Revert to v${asking.version}`}
                    danger={holder !== null}
                    busy={busy}
                    onCancel={() => setAsking(null)}
                    onConfirm={() => act(() => vaultApi.revert(file.id, asking.version, comment, holder !== null))}
                >
                    <p>
                        It becomes v{file.version + 1}, with v{asking.version}'s contents and the versions of the files
                        it used then. Nothing is lost: v{file.version} stays in the history.
                    </p>
                    {holder && (
                        <Notice tone="warning">
                            {holder.user.name} has it checked out on {holder.host}. Reverting releases the check-out;
                            their changes stay on their computer.
                        </Notice>
                    )}
                    <label className="field">
                        Why? (shown in the history)
                        <input value={comment} onChange={(event) => setComment(event.target.value)} maxLength={5000} />
                    </label>
                </Dialog>
            )}
        </article>
    );
}

/** What a file is called, shown with its name: changing it changes nothing in the file. */
function TitleDialog({ file, onClose }: { file: VaultFile; onClose: () => void }) {
    const store = useStore();
    const [title, setTitle] = useState(file.title);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    async function save() {
        setBusy(true);
        try {
            await vaultApi.describe([{ file: file.id, title: title.trim() }]);
            await store.refresh();
            onClose();
        } catch (error) {
            setProblem(error instanceof Error ? error.message : String(error));
            setBusy(false);
        }
    }
    return (
        <Dialog
            title={`Title of ${file.name}`}
            confirm="Save"
            busy={busy}
            disabled={!title.trim() || title.trim() === file.title}
            onConfirm={() => void save()}
            onCancel={onClose}
        >
            <p className="muted">
                What people call it, shown with its name. Its name stays as it is, and so does the file: changing the
                title isn't a new version, and doesn't need it checked out.
            </p>
            <label className="field">
                Title
                <input autoFocus value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
            </label>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}

/** A check-in's comment, changed after it's made: for every file it checked in, and nothing in the files changes. */
function CommentDialog({
    file,
    version,
    onClose,
    onSaved,
}: {
    file: VaultFile;
    version: Version;
    onClose: () => void;
    onSaved: () => void;
}) {
    const [comment, setComment] = useState(version.comment);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    async function save() {
        setBusy(true);
        try {
            await vaultApi.editComment(version.checkin_id, comment.trim());
            onSaved();
        } catch (error) {
            setProblem(error instanceof Error ? error.message : String(error));
            setBusy(false);
        }
    }
    return (
        <Dialog
            title={`Comment on ${file.name} v${version.number}`}
            confirm="Save"
            busy={busy}
            disabled={!comment.trim() || comment.trim() === version.comment}
            onConfirm={() => void save()}
            onCancel={onClose}
        >
            <p className="muted">
                It changes for every file checked in with it. The files stay as they are: it isn't a new version, and
                doesn't need a check-out. The activity log keeps what it said before.
            </p>
            <label className="field">
                Comment
                <textarea
                    className="comment-box"
                    autoFocus
                    rows={3}
                    value={comment}
                    maxLength={5000}
                    onChange={(event) => setComment(event.target.value)}
                />
            </label>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}

/** A part's or assembly's drawings, each with the version of it that it shows, and a way to start one. */
function Drawings({ model, canAdd }: { model: VaultFile; canAdd: boolean }) {
    const vault = useVault();
    const heading = useId();
    const [adding, setAdding] = useState(false);
    const [started, setStarted] = useState<string | null>(null);
    const folder = parentOf(model.path);
    const drawings = parentsOf(vault, model).filter((parent) => kindOf(parent.file.name) === "drawing");
    return (
        <section aria-labelledby={heading}>
            <h2 id={heading}>Drawings</h2>
            {drawings.length === 0 ? (
                <p className="muted">There's no drawing of {model.name} yet.</p>
            ) : (
                <ul className="tree">
                    {drawings.map(({ use, file: drawing }) => (
                        <li key={drawing.id}>
                            <span className="tree-row">
                                <span className="tree-lead">
                                    <span className="disclosure-space" />
                                    <FileName file={drawing} />
                                </span>
                                {parentOf(drawing.path) !== folder && (
                                    <span className="muted">in {parentOf(drawing.path) || "the top folder"}</span>
                                )}
                                <span className="muted">
                                    shows <UsedVersion used={use} user={drawing.name} part={model} />
                                </span>
                                <StatusLabel file={drawing} me={vault.me} />
                                <OpenInSolidWorks path={drawing.path} compact />
                            </span>
                        </li>
                    ))}
                </ul>
            )}
            {canAdd && (
                <p>
                    <button type="button" onClick={() => setAdding(true)}>
                        New drawing
                    </button>
                </p>
            )}
            {started && <StartedNotice path={started} onDismiss={() => setStarted(null)} />}
            {adding && (
                <NewFileDialog
                    kind="drawing"
                    folder={folder}
                    model={model}
                    onCancel={() => setAdding(false)}
                    onStart={(path) => (setAdding(false), setStarted(path))}
                />
            )}
        </section>
    );
}
