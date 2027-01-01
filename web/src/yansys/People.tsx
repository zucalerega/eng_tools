import { useEffect, useState } from "react";
import { api, type Account } from "../api";
import { Dialog, Notice } from "../components";
import { useSession } from "../session";
import { yansys, type AnalysisInfo } from "./api";
import { message } from "./PartPicker";

// Who changes an analysis: whoever made it, and the people added to it (the server's rule: yansys/access.py).

/** What everyone's told of what Yansys works out, until the team has checked it against an analysis it trusts. */
export const UNPROVEN =
    "Checked against textbook solutions, not yet against another program or a test: check a margin another way before " +
    "flight hardware relies on it.";

export function PeopleDialog({
    of,
    onChange,
    onClose,
}: {
    of: AnalysisInfo;
    onChange: (now: AnalysisInfo) => void;
    onClose: () => void;
}) {
    const { me } = useSession();
    const [members, setMembers] = useState<Account[]>([]);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        if (of.can_share)
            api.users().then(
                (all) => setMembers(all.filter((one) => one.status === "active")),
                (error: unknown) => setProblem(message(error)),
            );
    }, [of.can_share]);
    const act = async (work: () => Promise<AnalysisInfo>) => {
        setBusy(true);
        setProblem(null);
        try {
            onChange(await work());
        } catch (error) {
            setProblem(message(error));
        }
        setBusy(false);
    };
    const others = members.filter(
        (one) => one.id !== of.created_by?.id && !of.editors.some((editor) => editor.id === one.id),
    );
    return (
        <Dialog title="Who can edit this analysis" cancel="Close" onCancel={onClose}>
            <ul className="plain yy-people">
                {of.created_by && (
                    <li>
                        {of.created_by.name} <span className="muted">made it</span>
                    </li>
                )}
                {of.editors.map((one) => (
                    <li key={one.id}>
                        {one.name}
                        {(of.can_share || one.id === me?.id) && (
                            <button
                                type="button"
                                className="button-small"
                                aria-label={`Remove ${one.name}`}
                                disabled={busy}
                                onClick={() => void act(() => yansys.removeEditor(of.id, one.id))}
                            >
                                Remove
                            </button>
                        )}
                    </li>
                ))}
            </ul>
            {of.can_share && (
                <label className="field">
                    <span>Add someone</span>
                    <select
                        value=""
                        disabled={busy}
                        onChange={(event) => void act(() => yansys.addEditor(of.id, Number(event.target.value)))}
                    >
                        <option value="">Choose…</option>
                        {others.map((one) => (
                            <option key={one.id} value={one.id}>
                                {one.name || one.email}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            <p className="muted">
                Admins, and leads of its part&apos;s folder in Vault, can edit it too. Everyone else who can see the
                part can view it and duplicate it.
            </p>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}
