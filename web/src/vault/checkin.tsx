import { useState } from "react";
import { type VaultFile, vaultApi } from "./api";
import { keptReferences, WEB_HOST } from "./checkouts";
import { Dialog, Notice } from "../components";
import { formatSize } from "../format";
import { extension, useChange } from "./manage";
import { kindOf } from "./paths";
import { useVault } from "./store";
import { sha256 } from "./upload";

// Checking out, checking in, and undoing check-outs from the web app (see checkouts.ts).

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Check files out here, in the web app, saying how to check them in. */
export function CheckOutDialog({ files, onClose }: { files: VaultFile[]; onClose: () => void }) {
    const { busy, problem, run } = useChange(onClose);
    const one = files.length === 1;
    return (
        <Dialog
            title={one ? `Check out ${files[0]!.name}?` : `Check out ${files.length} files?`}
            confirm="Check out"
            busy={busy}
            onConfirm={() =>
                run(() =>
                    vaultApi.checkout(
                        files.map((file) => file.id),
                        WEB_HOST,
                    ),
                )
            }
            onCancel={onClose}
        >
            <p>
                {one ? "It's" : "They're"} checked out to you here, in the web app, so nobody else can change{" "}
                {one ? "it" : "them"}. Download {one ? "it" : "them"}, make your changes, then check{" "}
                {one ? "it" : "them"} in: on {one ? "its page" : "each one's page"}, or by uploading{" "}
                {one ? "it into its folder" : "them into their folders"}.
            </p>
            <p className="muted">
                To change {one ? "it" : "them"} in SolidWorks instead, open {one ? "it" : "them"} there: the Vault tab
                offers to move the check-out to that computer.
            </p>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}

interface Picked {
    name: string;
    data: Uint8Array<ArrayBuffer>;
    sha256: string;
}

/**
 * Check in files checked out here: each one's new version, uploaded, with one comment, all together. A drawing
 * stays linked to what it shows; an assembly's new version records no parts, which the web app can't read.
 */
export function CheckinDialog({ files, onClose }: { files: VaultFile[]; onClose: () => void }) {
    const vault = useVault();
    const { busy, problem, run } = useChange(onClose);
    const [picked, setPicked] = useState<ReadonlyMap<number, Picked>>(new Map());
    const [reading, setReading] = useState(0);
    const [comment, setComment] = useState("");
    const one = files.length === 1;
    const shows = (file: VaultFile) => (kindOf(file.name) === "drawing" ? keptReferences(vault, file) : []);
    const unlinked = (file: VaultFile) => kindOf(file.name) === "drawing" && shows(file).length === 0;
    const wrongType = (file: VaultFile) => {
        const chosen = picked.get(file.id);
        return chosen !== undefined && extension(chosen.name) !== extension(file.name);
    };
    const ready = files.every((file) => picked.has(file.id) && !wrongType(file) && !unlinked(file));
    const allSame = files.every((file) => picked.get(file.id)?.sha256 === file.sha256);

    async function pick(file: VaultFile, chosen: File | undefined) {
        setPicked((was) => {
            const now = new Map(was);
            now.delete(file.id);
            return now;
        });
        if (!chosen) {
            return;
        }
        setReading((count) => count + 1);
        try {
            const data = new Uint8Array(await chosen.arrayBuffer());
            const read = { name: chosen.name, data, sha256: await sha256(data) };
            setPicked((was) => new Map(was).set(file.id, read));
        } finally {
            setReading((count) => count - 1);
        }
    }

    const checkIn = async () => {
        const items = [];
        for (const file of files) {
            const chosen = picked.get(file.id)!;
            if (!(await vaultApi.hasBlob(chosen.sha256))) {
                await vaultApi.uploadBlob(chosen.sha256, chosen.data);
            }
            const references = shows(file).map((path) => ({ path }));
            items.push({ path: file.path, sha256: chosen.sha256, size: chosen.data.length, references });
        }
        await vaultApi.checkin({ comment: comment.trim(), host: WEB_HOST, items });
    };

    return (
        <Dialog
            title={one ? `Check in ${files[0]!.name}` : `Check in ${files.length} files`}
            confirm={allSame ? (one ? "End the check-out" : "End the check-outs") : "Check in"}
            busy={busy}
            disabled={!ready || reading > 0}
            onConfirm={() => run(checkIn)}
            onCancel={onClose}
        >
            {!one && (
                <p className="muted">
                    Pick each one's new version. They're checked in together, with one comment, or none of them is.
                </p>
            )}
            {files.map((file) => (
                <NewVersion
                    key={file.id}
                    file={file}
                    label={one ? "The new version" : `New ${file.path}`}
                    picked={picked.get(file.id)}
                    wrongType={wrongType(file)}
                    unlinked={unlinked(file)}
                    shows={shows(file)}
                    busy={busy}
                    onPick={(chosen) => void pick(file, chosen)}
                />
            ))}
            <label className="field">
                What changed? (shown in the history)
                <input value={comment} onChange={(event) => setComment(event.target.value)} maxLength={5000} />
            </label>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}

/** One file's new version, picked to check in, and what checking it in will do. */
function NewVersion({
    file,
    label,
    picked,
    wrongType,
    unlinked,
    shows,
    busy,
    onPick,
}: {
    file: VaultFile;
    label: string;
    picked: Picked | undefined;
    wrongType: boolean;
    unlinked: boolean;
    shows: string[];
    busy: boolean;
    onPick: (chosen: File | undefined) => void;
}) {
    const same = picked !== undefined && picked.sha256 === file.sha256;
    return (
        <div className="new-version">
            {unlinked ? (
                <Notice tone="warning">
                    {file.name} isn't linked to the part or assembly it shows, so check it in from SolidWorks, where
                    Vault records what each drawing shows.
                </Notice>
            ) : (
                <label className="field">
                    {label}
                    <input
                        type="file"
                        accept={extension(file.name)}
                        disabled={busy}
                        onChange={(event) => onPick(event.target.files?.[0])}
                    />
                </label>
            )}
            {wrongType && (
                <p className="field-problem" role="alert">
                    That isn't a {extension(file.name)} file: pick the new {file.name}.
                </p>
            )}
            {picked && !wrongType && (
                <p className="muted">
                    {same
                        ? `It's the same as v${file.version}, so checking in only ends your check-out.`
                        : `It becomes v${file.version + 1} of ${file.name} (${formatSize(picked.data.length)}).`}
                </p>
            )}
            {kindOf(file.name) === "assembly" && (
                <Notice tone="warning">
                    The web app can't read which parts an assembly uses, so v{file.version + 1} of {file.name} won't
                    list them until it's checked in from SolidWorks (check it out there, then in).
                </Notice>
            )}
            {shows.length > 0 && (
                <p className="muted">
                    It stays linked to {shows.map(nameOf).join(", ")}, as v{file.version} is.
                </p>
            )}
        </div>
    );
}

/**
 * Undo your check-outs: the files go back to being free, as they were. Changes made on a computer stay on it,
 * which it says first.
 */
export function UndoCheckoutDialog({ files, onClose }: { files: VaultFile[]; onClose: () => void }) {
    const { busy, problem, run } = useChange(onClose);
    const one = files.length === 1;
    const computers = [...new Set(files.map((file) => file.checked_out?.host ?? WEB_HOST))].filter(
        (host) => host !== WEB_HOST,
    );
    return (
        <Dialog
            title={one ? `Undo your check-out of ${files[0]!.name}?` : `Undo your check-outs of ${files.length} files?`}
            confirm="Undo check-out"
            danger={computers.length > 0}
            busy={busy}
            onConfirm={() => run(() => vaultApi.releaseCheckouts(files.map((file) => file.id)))}
            onCancel={onClose}
        >
            <p>
                {one ? "It goes" : "They go"} back to how {one ? "it is" : "they are"} in the vault, free for anyone to
                check out. Nothing is checked in.
            </p>
            {computers.length > 0 && (
                <Notice tone="warning">
                    Changes you made on {computers.join(" and ")} stay there. To check them in after all, check{" "}
                    {one ? "it" : "them"} out there again.
                </Notice>
            )}
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}
