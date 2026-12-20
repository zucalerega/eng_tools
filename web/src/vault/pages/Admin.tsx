import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
    api,
    type Account,
    type Backup,
    type SiteSettings,
    type Storage,
    type WhitelistAdded,
    type WhitelistEntry,
} from "../../api";
import { type Grants, type Numbering, type PartKind, type Role, vaultApi } from "../api";
import { WEB_HOST } from "../checkouts";
import { formatAgo, formatDate, formatDuration, formatSize, formatTime } from "../../format";
import { Dialog, Notice, Time } from "../../components";
import { Link } from "../../router";
import { StorageBar } from "../../storage";
import { VAULT } from "../paths";
import { atLeast, useVault, type VaultState } from "../store";
import { AddInTracker } from "./AddIn";
import { DealsAdmin } from "../../deals";
import { FeedbackAdmin } from "../../feedback";
import { ClaudeSpending } from "./Claude";
import { ServerLoad } from "./Load";
import { SiteUsage } from "./Usage";

// Admins manage accounts and who can make one; admins and folder leads manage who can do what where.

export function Admin({ section }: { section: "people" | "whitelist" | "access" | "numbers" | "requests" | "deals" }) {
    const vault = useVault();
    const isAdmin = vault.me?.is_admin ?? false;
    const shown = section !== "access" && !isAdmin ? "access" : section;
    return (
        <section>
            <div className="page-head">
                <h1>Admin</h1>
                <nav className="tabs" aria-label="Admin">
                    {isAdmin && (
                        <Link to={`${VAULT}/admin`} aria-current={shown === "people" ? "page" : undefined}>
                            People
                        </Link>
                    )}
                    {isAdmin && (
                        <Link to={`${VAULT}/admin/whitelist`} aria-current={shown === "whitelist" ? "page" : undefined}>
                            Whitelist
                        </Link>
                    )}
                    <Link to={`${VAULT}/admin/access`} aria-current={shown === "access" ? "page" : undefined}>
                        Vault Access
                    </Link>
                    {isAdmin && (
                        <Link to={`${VAULT}/admin/numbers`} aria-current={shown === "numbers" ? "page" : undefined}>
                            Part numbers
                        </Link>
                    )}
                    {isAdmin && (
                        <Link to={`${VAULT}/admin/requests`} aria-current={shown === "requests" ? "page" : undefined}>
                            Requests
                        </Link>
                    )}
                    {isAdmin && (
                        <Link to={`${VAULT}/admin/deals`} aria-current={shown === "deals" ? "page" : undefined}>
                            Deals
                        </Link>
                    )}
                </nav>
            </div>
            {shown === "people" ? (
                <People />
            ) : shown === "whitelist" ? (
                <Whitelist />
            ) : shown === "numbers" ? (
                <PartNumbers />
            ) : shown === "requests" ? (
                <FeedbackAdmin />
            ) : shown === "deals" ? (
                <DealsAdmin />
            ) : (
                <>
                    <Access vault={vault} />
                    {isAdmin && <Analysts />}
                </>
            )}
        </section>
    );
}

function useAction(reload: () => Promise<void>) {
    const [problem, setProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const run = async (action: () => Promise<unknown>) => {
        setBusy(true);
        setProblem(null);
        try {
            await action();
            await reload();
        } catch (error) {
            setProblem(error instanceof Error ? error.message : String(error));
        } finally {
            setBusy(false);
        }
    };
    return { problem, busy, run, setProblem };
}

const STATUS_ORDER = { pending: 0, invited: 1, active: 2, disabled: 3 };
// What the list of people can be sorted by: the status column (who needs an admin first), or a column's header.
type PeopleSort = { key: "status" | "joined" | "active" | "time"; descending: boolean };
const PEOPLE_SORTS: Record<PeopleSort["key"], (a: Account, b: Account) => number> = {
    status: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status],
    joined: (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
    // Who's on now is the most recent; who's never been on, the least.
    active: (a, b) => lastOn(a) - lastOn(b),
    time: (a, b) => timeOnSite(a) - timeOnSite(b),
};
// On the web app and in SolidWorks, together.
const timeOnSite = (person: Account) => (person.site_seconds ?? 0) + (person.solidworks_seconds ?? 0);
const orNone = (seconds: number | null | undefined) => (seconds ? formatDuration(seconds) : "none");
const lastOn = (person: Account) =>
    person.active_now ? Infinity : person.last_active_at ? Date.parse(person.last_active_at) : -Infinity;
const PEOPLE_REFRESH_MS = 30_000; // how often the list of people is fetched again, for who's on now

function People() {
    const vault = useVault();
    const [people, setPeople] = useState<Account[] | null>(null);
    const reload = useCallback(async () => setPeople(await api.users()), []);
    const { problem, busy, run, setProblem } = useAction(reload);
    const [email, setEmail] = useState("");
    const [name, setName] = useState("");
    const [sort, setSort] = useState<PeopleSort>({ key: "status", descending: false });
    const [open, setOpen] = useState(false); // the whitelist is off: anyone at the school can join
    const [school, setSchool] = useState("Georgia Tech"); // the school whose accounts join (YJSP_SCHOOL_NAME)

    useEffect(() => {
        reload().catch((error: Error) => setProblem(error.message));
    }, [reload, setProblem]);
    useEffect(() => {
        api.settings().then(
            (site) => {
                setOpen(!site.whitelist);
                setSchool(site.school_name);
            },
            () => {}, // the Whitelist tab says what's wrong
        );
    }, []);

    // Who's on changes as people come and go: look again every so often while the page is in view.
    useEffect(() => {
        const timer = window.setInterval(() => {
            if (!document.hidden) {
                reload().catch(() => {}); // the next try, or the next action, says what's wrong
            }
        }, PEOPLE_REFRESH_MS);
        return () => window.clearInterval(timer);
    }, [reload]);

    function invite(event: FormEvent) {
        event.preventDefault();
        void run(async () => {
            await api.invite(email.trim(), name.trim());
            setEmail("");
            setName("");
        });
    }

    const sorted = [...(people ?? [])].sort(
        (a, b) => (sort.descending ? -1 : 1) * PEOPLE_SORTS[sort.key](a, b) || a.name.localeCompare(b.name),
    );
    // A column that sorts the list: click once to sort by it (newest or most first, for dates and time), again to
    // turn the order around.
    const heading = (label: string, key: PeopleSort["key"]) => {
        const on = sort.key === key;
        return (
            <th aria-sort={on ? (sort.descending ? "descending" : "ascending") : undefined}>
                <button
                    type="button"
                    className="sort-button"
                    onClick={() =>
                        setSort(on ? { key, descending: !sort.descending } : { key, descending: key !== "status" })
                    }
                >
                    {label}
                </button>
            </th>
        );
    };
    const onNow = sorted.filter((person) => person.active_now).length;
    return (
        <>
            <div className="dashboard">
                <SiteUsage />
                <ServerLoad />
                <AddInTracker />
                <ClaudeSpending />
                <DiskSpace />
            </div>
            {open && (
                <Notice tone="warning">
                    The whitelist is off: anyone with a {school} account can make an account by signing in. Put the
                    team's emails on it and turn it on, on the <Link to={`${VAULT}/admin/whitelist`}>Whitelist</Link>{" "}
                    tab.
                </Notice>
            )}
            {problem && <Notice tone="error">{problem}</Notice>}
            <form className="inline-form" onSubmit={invite}>
                <label className="field">
                    Invite by email
                    <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
                </label>
                <label className="field">
                    Name (optional)
                    <input value={name} onChange={(event) => setName(event.target.value)} />
                </label>
                <button type="submit" className="button-primary" disabled={busy}>
                    Invite
                </button>
            </form>
            <p className="muted">
                Invited people are active from their first sign-in, and can be given access before then. Someone without
                a {school} account signs in with Google, once invited by their Google address.
            </p>
            {people === null ? (
                <p className="muted">Loading…</p>
            ) : (
                <>
                    <p className="people-counts">
                        <span>
                            <strong>{people.length}</strong> {people.length === 1 ? "person" : "people"}
                        </span>
                        <span className={onNow > 0 ? "active-now" : "muted"}>
                            <strong>{onNow}</strong> active now
                        </span>
                    </p>
                    <table className="table">
                        <thead>
                            <tr>
                                <th>Name</th>
                                <th>Email</th>
                                {heading("Status", "status")}
                                {heading("Joined", "joined")}
                                {heading("Last active", "active")}
                                {heading("Time on site", "time")}
                                <th>Last sign-in</th>
                                <th>
                                    <span className="visually-hidden">Actions</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {sorted.map((person) => {
                                const me = person.id === vault.me?.id;
                                return (
                                    <tr key={person.id}>
                                        <td>
                                            {person.name}
                                            {person.is_admin && <span className="badge">admin</span>}
                                            {person.is_analyst && <span className="badge">analyst</span>}
                                        </td>
                                        <td>{person.email}</td>
                                        <td>
                                            <span className={`status status-${person.status}`}>
                                                {person.status === "pending" ? "waiting for approval" : person.status}
                                            </span>
                                        </td>
                                        <td>
                                            <time dateTime={person.created_at} title={formatTime(person.created_at)}>
                                                {formatDate(person.created_at)}
                                            </time>
                                        </td>
                                        <td>
                                            {person.active_now ? (
                                                <span className="active-now">active now</span>
                                            ) : person.last_active_at ? (
                                                <Time at={person.last_active_at} />
                                            ) : (
                                                <span className="muted">never</span>
                                            )}
                                        </td>
                                        <td
                                            title={`${orNone(person.site_seconds)} on the web app, ${orNone(person.solidworks_seconds)} in SolidWorks`}
                                        >
                                            {timeOnSite(person) ? (
                                                formatDuration(timeOnSite(person))
                                            ) : (
                                                <span className="muted">none</span>
                                            )}
                                        </td>
                                        <td>
                                            {person.last_login_at ? (
                                                <Time at={person.last_login_at} />
                                            ) : (
                                                <span className="muted">never</span>
                                            )}
                                        </td>
                                        <td className="row-actions">
                                            {person.status === "pending" && (
                                                <button
                                                    type="button"
                                                    className="button-small button-primary"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        run(() => api.updateUser(person.id, { status: "active" }))
                                                    }
                                                >
                                                    Approve
                                                </button>
                                            )}
                                            {person.status === "disabled" && (
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        run(() => api.updateUser(person.id, { status: "active" }))
                                                    }
                                                >
                                                    Enable
                                                </button>
                                            )}
                                            {!me && person.status === "active" && (
                                                <button
                                                    type="button"
                                                    className="button-small"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        run(() =>
                                                            api.updateUser(person.id, { is_admin: !person.is_admin }),
                                                        )
                                                    }
                                                >
                                                    {person.is_admin ? "Remove admin" : "Make admin"}
                                                </button>
                                            )}
                                            {!me && person.status !== "disabled" && (
                                                <button
                                                    type="button"
                                                    className="button-small button-danger"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        run(() => api.updateUser(person.id, { status: "disabled" }))
                                                    }
                                                >
                                                    Disable
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </>
            )}
        </>
    );
}

// How full the server's disk is, and how much of it each app takes: measured when the page opens, with what the
// database takes besides Piper's, and the off-site backup, which are admins' to see.
function DiskSpace() {
    const [storage, setStorage] = useState<Storage | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        api.storage().then(setStorage, (error: Error) => setProblem(error.message));
    }, []);
    if (problem) {
        return <p className="muted">Couldn't measure the server's disk: {problem}</p>;
    }
    if (!storage) {
        return null;
    }
    const database = Math.max(0, storage.database - storage.piper);
    return (
        <div className="storage">
            <StorageBar
                storage={storage}
                other={`The system, the rest of the database (${formatSize(database)}), and its backups`}
            />
            <OffsiteBackup backup={storage.backup ?? null} />
        </div>
    );
}

const STALE_HOURS = 36; // since the last off-site copy that worked: say so (one runs each night)
const UNCHECKED_DAYS = 9; // since the last restore that checked out: say so (one runs each week)

/** Whether the data is copied off the server, from the off-site backup's last report: quiet while it works. */
function OffsiteBackup({ backup }: { backup: Backup | null }) {
    if (backup === null) {
        return (
            <p className="muted storage-backup">
                Not copied off the server: there's no off-site backup here (docs/self-hosting.md, "Backups", sets one
                up).
            </p>
        );
    }
    const time = (iso: string | null) => (iso === null ? null : Date.parse(iso));
    const since = (iso: string | null, hours: number) => iso === null || Date.now() - time(iso)! > hours * 3_600_000;
    const failing =
        backup.backup_failed_at !== null && (time(backup.backed_up_at) ?? 0) < time(backup.backup_failed_at)!;
    const checkFailing =
        backup.verify_failed_at !== null && (time(backup.verified_at) ?? 0) < time(backup.verify_failed_at)!;
    const last =
        backup.backed_up_at === null
            ? "No copy has worked yet."
            : `The last that worked is from ${formatAgo(backup.backed_up_at)}.`;
    return (
        <>
            {failing ? (
                <Notice tone="warning">
                    The off-site backup failed {formatAgo(backup.backup_failed_at!)}: {backup.backup_error}. {last} Its
                    log, on the server, says more.
                </Notice>
            ) : since(backup.backed_up_at, STALE_HOURS) ? (
                <Notice tone="warning">
                    {backup.backed_up_at === null
                        ? "No off-site copy has been made yet."
                        : `The last off-site copy is from ${formatAgo(backup.backed_up_at)}, and one should run each night.`}{" "}
                    Check, on the server, that it's still set to.
                </Notice>
            ) : (
                <p className="storage-backup">
                    <span className="storage-backup-ok" aria-hidden="true">
                        ✓
                    </span>
                    Copied off the server {formatAgo(backup.backed_up_at!)}
                    {checkFailing
                        ? ""
                        : backup.verified_at === null
                          ? ", not yet checked by a restore"
                          : since(backup.verified_at, UNCHECKED_DAYS * 24)
                            ? `, but not checked by a restore since ${formatAgo(backup.verified_at)}`
                            : `, and checked by a restore ${formatAgo(backup.verified_at)}`}
                </p>
            )}
            {checkFailing && (
                <Notice tone="warning">
                    The weekly check, a restore, failed {formatAgo(backup.verify_failed_at!)}: {backup.verify_error}.
                    The copies may not come back as they went: its log, on the server, says more.
                </Notice>
            )}
        </>
    );
}

/** The email addresses in a file's text, once each: a roster's CSV has them in a column, quoted or not. */
function emailsIn(text: string): string[] {
    const found = text.match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) ?? [];
    return [...new Set(found.map((email) => email.toLowerCase()))];
}

const FOUND_SHOWN = 8; // of a file's emails, listed before adding them

// Who can make an account: the whitelist's switch, and the school's emails on it, typed in or from a file.
function Whitelist() {
    const [site, setSite] = useState<SiteSettings | null>(null);
    const [entries, setEntries] = useState<WhitelistEntry[] | null>(null);
    const [waiting, setWaiting] = useState(0); // accounts left waiting for approval from before
    const reload = useCallback(async () => {
        const [settings, listed, people] = await Promise.all([api.settings(), api.whitelist(), api.users()]);
        setSite(settings);
        setEntries(listed);
        setWaiting(people.filter((person) => person.status === "pending").length);
    }, []);
    const { problem, busy, run, setProblem } = useAction(reload);
    const [opening, setOpening] = useState(false); // asking before the whitelist goes off
    const [email, setEmail] = useState("");
    const [file, setFile] = useState<{ name: string; emails: string[] } | null>(null); // asking before adding them
    const [added, setAdded] = useState<WhitelistAdded | null>(null);
    const school = site?.school_name ?? "Georgia Tech"; // whose addresses go on (YJSP_SCHOOL_NAME, _DOMAINS)
    const domain = site?.school_domains[0] ?? "gatech.edu";
    const [filter, setFilter] = useState("");
    const picker = useRef<HTMLInputElement>(null);

    useEffect(() => {
        reload().catch((error: Error) => setProblem(error.message));
    }, [reload, setProblem]);

    const add = (emails: string[], then?: () => void) =>
        run(async () => {
            setAdded(null);
            setAdded(await api.addToWhitelist(emails));
            then?.();
        });

    function addTyped(event: FormEvent) {
        event.preventDefault();
        void add([email.trim()], () => setEmail(""));
    }

    async function read(picked: File) {
        setAdded(null);
        setProblem(null);
        const emails = emailsIn(await picked.text());
        if (emails.length === 0) {
            setProblem(`There are no email addresses in ${picked.name}.`);
        } else {
            setFile({ name: picked.name, emails });
        }
    }

    const wanted = filter.trim().toLowerCase();
    const shown = (entries ?? []).filter(
        (entry) => !wanted || entry.email.includes(wanted) || !!entry.account?.name.toLowerCase().includes(wanted),
    );
    const joined = (entries ?? []).filter((entry) => entry.account?.status === "active").length;
    return (
        <>
            {problem && <Notice tone="error">{problem}</Notice>}
            {site && (
                <div className="setting">
                    <label className="check">
                        <input
                            type="checkbox"
                            checked={site.whitelist}
                            disabled={busy}
                            onChange={(event) => {
                                if (event.target.checked) {
                                    void run(() => api.updateSettings({ whitelist: true }));
                                } else {
                                    setOpening(true);
                                }
                            }}
                        />
                        Whitelist
                    </label>
                    {site.whitelist ? (
                        <p className="muted">
                            On: only the emails below, and people invited on the People tab, can make an account, by
                            signing in with {school}. Anyone else who signs in is turned away, and told to ask an admin.
                        </p>
                    ) : (
                        <p className="muted">
                            Off: anyone with a {school} account can make one by signing in. They get what Everyone has
                            on the Vault Access tab, and Yorg's test data.
                        </p>
                    )}
                    <p className="muted">Google signs in only to accounts made before: it makes no new ones.</p>
                </div>
            )}
            {opening && (
                <Dialog
                    title="Turn the whitelist off?"
                    confirm="Turn it off"
                    danger
                    busy={busy}
                    onCancel={() => setOpening(false)}
                    onConfirm={() =>
                        void run(() => api.updateSettings({ whitelist: false })).then(() => setOpening(false))
                    }
                >
                    <p>
                        Anyone with a {school} account will be able to join by signing in. They'll get what Everyone has
                        on the Vault Access tab, and Yorg's test data.
                    </p>
                    {waiting > 0 && (
                        <p>
                            {waiting === 1 ? "The person" : `The ${waiting} people`} waiting for approval will be
                            approved now.
                        </p>
                    )}
                </Dialog>
            )}
            <form className="inline-form" onSubmit={addTyped}>
                <label className="field">
                    Add a {school} email
                    <input
                        type="email"
                        required
                        placeholder={`name@${domain}`}
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                    />
                </label>
                <button type="submit" className="button-primary" disabled={busy}>
                    Add
                </button>
                <button type="button" disabled={busy} onClick={() => picker.current?.click()}>
                    Upload a CSV…
                </button>
                <input
                    ref={picker}
                    type="file"
                    accept=".csv,.tsv,.txt,text/csv,text/plain"
                    hidden
                    aria-label="File of emails"
                    onChange={(event) => {
                        const picked = event.target.files?.[0];
                        event.target.value = "";
                        if (picked) {
                            read(picked).catch((error: Error) => setProblem(error.message));
                        }
                    }}
                />
            </form>
            <p className="muted">
                A team roster's CSV, or any file with the emails in it: its {school} addresses go on. Taking an email
                off doesn't change an account it already made; disable that on the People tab.
            </p>
            {added && <Added result={added} school={school} />}
            {file && (
                <Dialog
                    title={`Add the emails in ${file.name}?`}
                    confirm={file.emails.length === 1 ? "Add it" : `Add all ${file.emails.length}`}
                    busy={busy}
                    onCancel={() => setFile(null)}
                    onConfirm={() => {
                        setFile(null);
                        void add(file.emails);
                    }}
                >
                    <p>
                        {file.emails.length === 1
                            ? "It has 1 email address:"
                            : `It has ${file.emails.length} email addresses${file.emails.length > FOUND_SHOWN ? ", like these" : ""}:`}
                    </p>
                    <ul className="found-emails">
                        {file.emails.slice(0, FOUND_SHOWN).map((found) => (
                            <li key={found}>{found}</li>
                        ))}
                    </ul>
                    {file.emails.length > FOUND_SHOWN && (
                        <p className="muted">and {file.emails.length - FOUND_SHOWN} more.</p>
                    )}
                    <p className="muted">Any that aren&apos;t {school} addresses are left off.</p>
                </Dialog>
            )}
            {entries === null ? (
                <p className="muted">Loading…</p>
            ) : entries.length === 0 ? (
                <p className="muted">No emails on the whitelist yet.</p>
            ) : (
                <>
                    <div className="whitelist-head">
                        <p className="people-counts">
                            <span>
                                <strong>{entries.length}</strong> {entries.length === 1 ? "email" : "emails"}
                            </span>
                            <span>
                                <strong>{joined}</strong> joined
                            </span>
                        </p>
                        <input
                            type="search"
                            placeholder="Find an email or name"
                            aria-label="Find on the whitelist"
                            value={filter}
                            onChange={(event) => setFilter(event.target.value)}
                        />
                    </div>
                    <table className="table">
                        <thead>
                            <tr>
                                <th>Email</th>
                                <th>Account</th>
                                <th>Added</th>
                                <th>
                                    <span className="visually-hidden">Actions</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((entry) => (
                                <tr key={entry.id}>
                                    <td>{entry.email}</td>
                                    <td>
                                        {entry.account ? (
                                            <>
                                                {entry.account.name}
                                                {entry.account.status !== "active" && (
                                                    <span className={`badge status-${entry.account.status}`}>
                                                        {entry.account.status === "pending"
                                                            ? "waiting for approval"
                                                            : entry.account.status}
                                                    </span>
                                                )}
                                            </>
                                        ) : (
                                            <span className="muted">not yet</span>
                                        )}
                                    </td>
                                    <td>
                                        <time dateTime={entry.added_at} title={formatTime(entry.added_at)}>
                                            {formatDate(entry.added_at)}
                                        </time>
                                    </td>
                                    <td className="row-actions">
                                        <button
                                            type="button"
                                            className="button-small"
                                            aria-label={`Remove ${entry.email}`}
                                            disabled={busy}
                                            onClick={() => {
                                                setAdded(null);
                                                void run(() => api.removeFromWhitelist(entry.id));
                                            }}
                                        >
                                            Remove
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {shown.length === 0 && <p className="muted">Nothing on the whitelist matches “{filter.trim()}”.</p>}
                </>
            )}
        </>
    );
}

/** What putting emails on the whitelist did: which went on, which were on it already, and which it left off. */
function Added({ result, school }: { result: WhitelistAdded; school: string }) {
    const { added, already, not_georgia_tech: others } = result;
    return (
        <Notice tone={others.length > 0 ? "warning" : "info"}>
            {added.length > 0 && <p>{added.length === 1 ? `Added ${added[0]}.` : `Added ${added.length} emails.`}</p>}
            {already.length > 0 && (
                <p>
                    {already.length === 1
                        ? `${already[0]} was on the whitelist already.`
                        : `${already.length} were on the whitelist already.`}
                </p>
            )}
            {others.length > 0 && (
                <p>
                    {others.length === 1
                        ? `Left off ${others[0]}, which isn't a ${school} address`
                        : `Left off ${others.length} addresses that aren't ${school}'s: ${others.join(", ")}`}
                    . Only {school} accounts can make an account; to let someone in by another address, invite them on
                    the People tab, and they sign in with Google.
                </p>
            )}
        </Notice>
    );
}

const ROLES: Role[] = ["viewer", "editor", "lead"];
const ROLE_HELP: Record<Role, string> = {
    viewer: "browse, download, see history",
    editor: "also check out, check in, add, delete, revert",
    lead: "also release or take over others' check-outs, and change access here",
    admin: "everything",
};

function Access({ vault }: { vault: VaultState }) {
    // The folders you can change access to: where you're a lead (admins everywhere).
    const manageable = [
        ...(atLeast(vault.rootRole, "lead") ? [""] : []),
        ...[...vault.folders.values()]
            .filter((folder) => atLeast(folder.role, "lead"))
            .map((folder) => folder.path)
            .sort((a, b) => a.localeCompare(b)),
    ];
    const [path, setPath] = useState(manageable[0] ?? "");
    const [grants, setGrants] = useState<Grants | null>(null);
    const [people, setPeople] = useState<Account[]>([]);
    const [who, setWho] = useState("everyone");
    const [role, setRole] = useState<Role>("viewer");
    const reload = useCallback(async () => setGrants(await vaultApi.grants(path)), [path]);
    const { problem, busy, run, setProblem } = useAction(reload);

    // What these load is dropped if the page has gone by the time it answers: a page left (or a test that's ended)
    // mustn't be updated, and once a test's window is torn down, React can't even try.
    useEffect(() => {
        let shown = true;
        vaultApi.grants(path).then(
            (loaded) => shown && setGrants(loaded),
            (error: Error) => shown && setProblem(error.message),
        );
        return () => {
            shown = false;
        };
    }, [path, setProblem]);
    useEffect(() => {
        let shown = true;
        api.users().then(
            (all) =>
                shown && setPeople(all.filter((person) => person.status === "active" || person.status === "invited")),
            () => shown && setPeople([]),
        );
        return () => {
            shown = false;
        };
    }, []);

    if (manageable.length === 0) {
        return <p className="empty">You can't change access anywhere: that takes an admin or a folder lead.</p>;
    }
    const label = (folder: string) => folder || "The whole vault";

    function grant(event: FormEvent) {
        event.preventDefault();
        void run(() => vaultApi.setGrant(path, who === "everyone" ? null : Number(who), role));
    }

    return (
        <>
            {problem && <Notice tone="error">{problem}</Notice>}
            <label className="field">
                Folder
                <select value={path} onChange={(event) => setPath(event.target.value)}>
                    {manageable.map((folder) => (
                        <option key={folder} value={folder}>
                            {label(folder)}
                        </option>
                    ))}
                </select>
            </label>
            {grants && (
                <table className="table">
                    <thead>
                        <tr>
                            <th>Who</th>
                            <th>Role</th>
                            <th>Set on</th>
                            <th>
                                <span className="visually-hidden">Actions</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {grants.grants.length === 0 && (
                            <tr>
                                <td colSpan={4} className="muted">
                                    Nobody has access here yet, except admins.
                                </td>
                            </tr>
                        )}
                        {grants.grants.map((entry) => {
                            const here = entry.folder === grants.folder.path;
                            return (
                                <tr key={`${entry.folder}|${entry.user?.id ?? "everyone"}`}>
                                    <td>{entry.user ? `${entry.user.name} (${entry.user.email})` : "Everyone"}</td>
                                    <td title={ROLE_HELP[entry.role]}>{entry.role}</td>
                                    <td>{here ? "this folder" : `${label(entry.folder)} (above)`}</td>
                                    <td className="row-actions">
                                        {here && (
                                            <button
                                                type="button"
                                                className="button-small"
                                                disabled={busy}
                                                onClick={() =>
                                                    run(() => vaultApi.setGrant(path, entry.user?.id ?? null, null))
                                                }
                                            >
                                                Remove
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
            <form className="inline-form" onSubmit={grant}>
                <label className="field">
                    Give
                    <select value={who} onChange={(event) => setWho(event.target.value)}>
                        <option value="everyone">Everyone</option>
                        {people.map((person) => (
                            <option key={person.id} value={person.id}>
                                {person.name} ({person.email})
                            </option>
                        ))}
                    </select>
                </label>
                <label className="field">
                    the role
                    <select value={role} onChange={(event) => setRole(event.target.value as Role)}>
                        {ROLES.map((option) => (
                            <option key={option} value={option}>
                                {option}: {ROLE_HELP[option]}
                            </option>
                        ))}
                    </select>
                </label>
                <button type="submit" className="button-primary" disabled={busy}>
                    Set access on {label(path)}
                </button>
            </form>
        </>
    );
}

/**
 * FullFlow's analysts (Admin > Vault Access, for admins): the only people who run networks and fit them, as these take
 * the server's time. Everyone else uses FullFlow, and edits networks, with Run grayed. Being an admin doesn't make one.
 */
function Analysts() {
    const [people, setPeople] = useState<Account[] | null>(null);
    const [who, setWho] = useState("");
    const reload = useCallback(async () => setPeople(await api.users()), []);
    const { problem, busy, run, setProblem } = useAction(reload);
    // Dropped if the page has gone by the time it answers, as Access's are.
    useEffect(() => {
        let shown = true;
        api.users().then(
            (all) => shown && setPeople(all),
            (error: Error) => shown && setProblem(error.message),
        );
        return () => {
            shown = false;
        };
    }, [setProblem]);
    const analysts = (people ?? []).filter((person) => person.is_analyst);
    const others = (people ?? []).filter(
        (person) => !person.is_analyst && (person.status === "active" || person.status === "invited"),
    );
    function add(event: FormEvent) {
        event.preventDefault();
        if (who) {
            void run(() => api.updateUser(Number(who), { is_analyst: true })).then(() => setWho(""));
        }
    }
    return (
        <>
            <h2>FullFlow analysts</h2>
            <p className="muted">
                Only analysts run FullFlow networks (and fit them), as runs take the server&apos;s time. Everyone else
                can open and edit networks, with Run grayed. Being an admin doesn&apos;t make you one.
            </p>
            {problem && <Notice tone="error">{problem}</Notice>}
            {people === null ? (
                <p className="muted">Loading…</p>
            ) : (
                <table className="table" aria-label="FullFlow analysts">
                    <thead>
                        <tr>
                            <th>Who</th>
                            <th>
                                <span className="visually-hidden">Actions</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {analysts.length === 0 && (
                            <tr>
                                <td colSpan={2} className="muted">
                                    Nobody is an analyst yet, so nobody can run networks.
                                </td>
                            </tr>
                        )}
                        {analysts.map((person) => (
                            <tr key={person.id}>
                                <td>
                                    {person.name} ({person.email})
                                </td>
                                <td className="row-actions">
                                    <button
                                        type="button"
                                        className="button-small"
                                        disabled={busy}
                                        onClick={() => run(() => api.updateUser(person.id, { is_analyst: false }))}
                                    >
                                        Remove
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            <form className="inline-form" onSubmit={add}>
                <label className="field">
                    Make an analyst
                    <select value={who} onChange={(event) => setWho(event.target.value)}>
                        <option value="">Pick someone…</option>
                        {others.map((person) => (
                            <option key={person.id} value={person.id}>
                                {person.name} ({person.email})
                            </option>
                        ))}
                    </select>
                </label>
                <button type="submit" className="button-primary" disabled={busy || who === ""}>
                    Add analyst
                </button>
            </form>
        </>
    );
}

const MODES: [Numbering["mode"], string, string][] = [
    ["off", "Off", "New files are named as people like; only admins get numbers, to number the vault's files."],
    [
        "offer",
        "Offered",
        "New parts and assemblies get numbers in the web app and in SolidWorks; files without one still go in.",
    ],
    [
        "require",
        "Required",
        "New parts, assemblies, and STEP and STL files need numbers, unless they're vendors' parts.",
    ],
];

/** Part numbers: whether new files take them, the next one, the kinds they're of, and pausing the vault. */
function PartNumbers() {
    const vault = useVault();
    const [numbering, setNumbering] = useState<Numbering | null>(null);
    const [kinds, setKinds] = useState<PartKind[]>([]);
    const reload = useCallback(async () => {
        const [state, listed] = await Promise.all([vaultApi.numbering(), vaultApi.partKinds()]);
        setNumbering(state);
        setKinds(listed);
    }, []);
    const { problem, busy, run, setProblem } = useAction(reload);
    const [kind, setKind] = useState<Omit<PartKind, "retired">>({ code: "", label: "", applies: "part" });
    const [next, setNext] = useState("");
    const [reason, setReason] = useState("");
    useEffect(() => {
        reload().catch((error: Error) => setProblem(error.message));
    }, [reload, setProblem]);

    function addKind(event: FormEvent) {
        event.preventDefault();
        void run(async () => {
            await vaultApi.addPartKind({ ...kind, code: kind.code.trim(), label: kind.label.trim() });
            setKind({ code: "", label: "", applies: kind.applies });
        });
    }

    function skip(event: FormEvent) {
        event.preventDefault();
        void run(async () => {
            await vaultApi.setNumbering({ next_number: Number(next) });
            setNext("");
        });
    }

    function pause(event: FormEvent) {
        event.preventDefault();
        void run(async () => {
            await vaultApi.pause(WEB_HOST, reason.trim());
            setReason("");
        });
    }

    return (
        <>
            {problem && <Notice tone="error">{problem}</Notice>}
            {numbering && (
                <div className="setting">
                    <label className="field">
                        New files
                        <select
                            value={numbering.mode}
                            disabled={busy}
                            onChange={(event) =>
                                void run(() => vaultApi.setNumbering({ mode: event.target.value as Numbering["mode"] }))
                            }
                        >
                            {MODES.map(([mode, label]) => (
                                <option key={mode} value={mode}>
                                    {label}
                                </option>
                            ))}
                        </select>
                    </label>
                    <p className="muted">{MODES.find(([mode]) => mode === numbering.mode)?.[2]}</p>
                    <p>
                        The next number is <strong>{String(numbering.next_number).padStart(8, "0")}</strong>. Numbers
                        only go up, so none is handed out twice.
                    </p>
                    <form className="inline-form" onSubmit={skip}>
                        <label className="field">
                            Skip ahead to
                            <input
                                value={next}
                                inputMode="numeric"
                                onChange={(event) => setNext(event.target.value.replace(/[^0-9]/g, ""))}
                                placeholder={String(numbering.next_number + 100)}
                            />
                        </label>
                        <button type="submit" disabled={busy || next === ""}>
                            Skip ahead
                        </button>
                    </form>
                </div>
            )}
            <h2>Kinds</h2>
            <p className="muted">
                A part number's last three digits say what kind of thing it is. A kind is retired rather than deleted:
                the numbers handed out with it keep it.
            </p>
            <table className="table" aria-label="Kinds">
                <thead>
                    <tr>
                        <th>Code</th>
                        <th>What it's for</th>
                        <th>Files</th>
                        <th>
                            <span className="visually-hidden">Actions</span>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {kinds.map((k) => (
                        <tr key={k.code}>
                            <td>{k.code}</td>
                            <td>
                                {k.label} {k.retired && <span className="tag">Retired</span>}
                            </td>
                            <td>{APPLIES[k.applies]}</td>
                            <td className="row-actions">
                                <button
                                    type="button"
                                    className="button-small"
                                    disabled={busy}
                                    onClick={() =>
                                        void run(() => vaultApi.changePartKind(k.code, { retired: !k.retired }))
                                    }
                                >
                                    {k.retired ? `Bring back ${k.code}` : `Retire ${k.code}`}
                                </button>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <form className="inline-form" onSubmit={addKind} aria-label="New kind">
                <label className="field">
                    Code
                    <input
                        value={kind.code}
                        maxLength={3}
                        inputMode="numeric"
                        placeholder="002"
                        onChange={(event) => setKind({ ...kind, code: event.target.value })}
                    />
                </label>
                <label className="field">
                    What it's for
                    <input
                        value={kind.label}
                        maxLength={100}
                        placeholder="Sheet metal part"
                        onChange={(event) => setKind({ ...kind, label: event.target.value })}
                    />
                </label>
                <label className="field">
                    Files
                    <select
                        value={kind.applies}
                        onChange={(event) => setKind({ ...kind, applies: event.target.value as PartKind["applies"] })}
                    >
                        {(Object.keys(APPLIES) as PartKind["applies"][]).map((applies) => (
                            <option key={applies} value={applies}>
                                {APPLIES[applies]}
                            </option>
                        ))}
                    </select>
                </label>
                <button type="submit" disabled={busy || kind.code.trim() === "" || kind.label.trim() === ""}>
                    Add kind
                </button>
            </form>
            <h2>Pausing the vault</h2>
            <p className="muted">
                For work on all of the vault at once, such as numbering every file: while it's paused, every change but
                yours from here (the web app) waits, and everyone sees why. Looking, downloading, and undoing check-outs
                go on.
            </p>
            {vault.paused ? (
                <p>
                    Paused by {vault.paused.by.id === vault.me?.id ? "you" : vault.paused.by.name}
                    {vault.paused.reason && `, for ${vault.paused.reason}`}.{" "}
                    <button type="button" disabled={busy} onClick={() => void run(() => vaultApi.unpause())}>
                        Unpause
                    </button>
                </p>
            ) : (
                <form className="inline-form" onSubmit={pause}>
                    <label className="field">
                        What for? (everyone sees it)
                        <input
                            value={reason}
                            maxLength={500}
                            placeholder="numbering every file"
                            onChange={(event) => setReason(event.target.value)}
                        />
                    </label>
                    <button type="submit" className="button-danger" disabled={busy}>
                        Pause the vault
                    </button>
                </form>
            )}
        </>
    );
}

const APPLIES: Record<PartKind["applies"], string> = {
    part: "Parts",
    assembly: "Assemblies",
    any: "Parts and assemblies",
};
