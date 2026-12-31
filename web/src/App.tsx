import { useEffect, useState } from "react";
import { api, type StorageSummary } from "./api";
import {
    BUILDFLOW,
    BUILDFLOW_ICON,
    BuildflowMark,
    BuildflowPage,
    buildflowSection,
    buildflowWide,
    inBuildflow,
} from "./buildflow";
import { ChatStore, forgetChat } from "./chat";
import { Dialog, Notice, usePopover } from "./components";
import { HomeDeals } from "./deals";
import {
    FULLFLOW,
    FULLFLOW_ICON,
    fullflowInPiper,
    FullflowMark,
    FullflowPage,
    fullflowSection,
    fullflowWholeWindow,
    inFullflow,
} from "./fullflow";
import { fullflowLink } from "./fullflowLink";
import { HelpButton, HelpPanel } from "./help";
import {
    inPiper,
    PIPER,
    PIPER_ICON,
    PiperBeside,
    piperLinker,
    PiperMark,
    PiperPage,
    piperSection,
    piperWholeWindow,
    piperWide,
} from "./piper";
import { piperLink } from "./piperLink";
import { onSite } from "./root";
import { Link, navigate, usePathname } from "./router";
import { useSession, useSessionStore } from "./session";
import { caliperSplit, piperSplit, split, useCaliperSplit, usePiperSplit, useSplit } from "./split";
import { SplitFrame } from "./SplitFrame";
import { StorageBar } from "./storage";
import { setTheme, useTheme, type Theme } from "./theme";
import {
    CaliperBeside,
    inVault,
    movedToVault,
    VAULT,
    VaultMark,
    VaultPage,
    vaultSection,
    wholeWindow,
    withFolderTree,
} from "./vault";
import { canUseAdminMode, setAdminMode, useAdminMode } from "./vault/admin";
import { vaultLinker } from "./vault/linking";
import { useStore, useVault, type VaultState } from "./vault/store";
import { vaultLink } from "./vaultLink";
import { fromPreview, inYorg, isWorkspace, YORG, YORG_ICON, YorgBeside, YorgMark, YorgPage, yorgSection } from "./yorg";
import {
    inYansys,
    mayUseYansys,
    YANSYS,
    YANSYS_ICON,
    YansysMark,
    YansysPage,
    yansysSection,
    yansysWholeWindow,
} from "./yansys";
import { hasLogo, siteName } from "./site";

// FullFlow takes Piper's P&IDs as models (piperLink.ts), and has a button in Piper's bar (fullflowLink.ts): each offers
// its own, and the apps never import each other.
piperLink.provide(piperLinker);
fullflowLink.provide(fullflowInPiper);
// And a solid's mass and material from Vault's files (vaultLink.ts), the same way; Yansys, the shape of a part it analyzes.
vaultLink.provide(vaultLinker);

// The site's own icon, as on the sign-in pages (the server's signin.py): the gold orbit both marks take from the
// team's logo, on the top bar's navy.
const SITE_ICON =
    "data:image/svg+xml," +
    encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#0b1b33'/>" +
            "<path d='M4 57Q42 52 60 5Q36 45 4 57Z' fill='#e0a500'/></svg>",
    );
/** The dot between two apps' names in the switcher, so the names read apart. Only to see: a screen reader has the links. */
function Dot() {
    return (
        <span className="apps-dot" aria-hidden="true">
            ·
        </span>
    );
}

let vaultIcon: string | null = null; // the tab's icon from index.html, put back on coming back to Vault

const THEMES: [Theme, string][] = [
    ["light", "Light"],
    ["dark", "Dark"],
    ["system", "System"],
];

export function App() {
    const { me } = useSession();
    const store = useStore();
    const vault = useVault();
    const pathname = usePathname();
    const adminMode = useAdminMode(vault);
    // Help, beside whatever page is open: the guide, and Claude to ask, with this tab's conversation (chat.ts).
    const [chat] = useState(() => new ChatStore());
    const [helping, setHelping] = useState(false);
    useEffect(() => {
        if (me) {
            chat.belongsTo(me.id); // the tab's conversation is only ever its own person's
        }
    }, [me, chat]);
    // Four apps share the site and its sign-in: Vault (the CAD files, under /vault), Yorg (test data, under /yorg), Piper
    // (P&IDs, under /piper), and Buildflow (each program's bill of design, under /buildflow). The site's own page, at /
    // (Home), goes to any of them. FullFlow (fluid networks, under /fullflow) is a fifth: everyone's, though only its
    // analysts run networks. Yansys (finite element analysis of Vault's parts, under /yansys) is a sixth, shown only to
    // admins while it's built.
    const yorg = inYorg(pathname);
    const vaultApp = inVault(pathname);
    const piperApp = inPiper(pathname);
    const buildflowApp = inBuildflow(pathname);
    const fullflowApp = inFullflow(pathname);
    const yansysApp = inYansys(pathname);
    const withYansys = mayUseYansys(me);
    const splitState = useSplit();
    const piperSide = usePiperSplit();
    const caliperSide = useCaliperSplit();
    // A link from before Vault moved under /vault goes on to the same page there, with its query; one to Yorg's preview,
    // to the page it previewed.
    const moved = movedToVault(pathname) ?? fromPreview(pathname);
    useEffect(() => {
        if (moved !== null) {
            navigate(moved + window.location.search + window.location.hash, { replace: true });
        }
    }, [moved]);
    // Vault's index loads when a page of the vault first shows, and keeps current only while one does: elsewhere,
    // nothing asks for it.
    useEffect(() => {
        if (vaultApp) {
            store.start();
        } else {
            store.stop();
        }
    }, [vaultApp, store]);
    useEffect(() => {
        document.title = yorg
            ? YORG
            : vaultApp
              ? "Vault"
              : piperApp
                ? PIPER
                : buildflowApp
                  ? BUILDFLOW
                  : fullflowApp
                    ? FULLFLOW
                    : yansysApp
                      ? YANSYS
                      : siteName();
        const icon = document.querySelector<HTMLLinkElement>("link[rel='icon']");
        if (icon) {
            vaultIcon ??= icon.getAttribute("href");
            icon.setAttribute(
                "href",
                yorg
                    ? YORG_ICON
                    : vaultApp
                      ? (vaultIcon ?? "")
                      : piperApp
                        ? PIPER_ICON
                        : buildflowApp
                          ? BUILDFLOW_ICON
                          : fullflowApp
                            ? FULLFLOW_ICON
                            : yansysApp
                              ? YANSYS_ICON
                              : SITE_ICON,
            );
        }
    }, [yorg, vaultApp, piperApp, buildflowApp, fullflowApp, yansysApp]);
    if (moved !== null) {
        return null; // for the moment it takes to go on to the page's new address
    }
    const section = yorg
        ? yorgSection(pathname)
        : vaultApp
          ? vaultSection(pathname)
          : piperApp
            ? piperSection(pathname)
            : buildflowApp
              ? buildflowSection(pathname)
              : fullflowApp
                ? fullflowSection(pathname)
                : yansysApp
                  ? yansysSection(pathname)
                  : "";
    const nav = (to: string, name: string, label: string) => (
        <Link to={to} aria-current={section === name ? "page" : undefined}>
            {label}
        </Link>
    );
    return (
        <>
            <header className={`topbar ${adminMode && vaultApp ? "topbar-admin" : ""}`}>
                {/* The team's logo and the site's name, home to the site's front page, where all the apps are. */}
                <Link to="/" className="brand" aria-label={`${siteName()} home`}>
                    {hasLogo() ? (
                        <span className="site-logo" aria-hidden="true" />
                    ) : (
                        <span className="site-mark" aria-hidden="true">
                            {siteName()}
                        </span>
                    )}
                    <span className="brand-name" aria-hidden="true">
                        Tools
                    </span>
                </Link>
                <nav className="apps" aria-label="Apps">
                    <Link to={VAULT} className="wordmark" aria-current={vaultApp ? "page" : undefined}>
                        Vault
                    </Link>
                    <Dot />
                    <Link to="/yorg" className="wordmark" aria-current={yorg ? "page" : undefined}>
                        {YORG}
                    </Link>
                    <Dot />
                    <Link to="/piper" className="wordmark" aria-current={piperApp ? "page" : undefined}>
                        {PIPER}
                    </Link>
                    <Dot />
                    <Link to="/buildflow" className="wordmark" aria-current={buildflowApp ? "page" : undefined}>
                        {BUILDFLOW}
                    </Link>
                    <Dot />
                    <Link to="/fullflow" className="wordmark" aria-current={fullflowApp ? "page" : undefined}>
                        {FULLFLOW}
                    </Link>
                    {withYansys && (
                        <>
                            <Dot />
                            <Link to="/yansys" className="wordmark" aria-current={yansysApp ? "page" : undefined}>
                                {YANSYS}
                            </Link>
                        </>
                    )}
                </nav>
                <nav className="nav" aria-label="Main">
                    {yorg ? (
                        <>
                            {nav("/yorg", "data", "Datasets")}
                            {nav("/yorg/views", "views", "Views")}
                            {nav("/yorg/scripts", "scripts", "Scripts")}
                            {nav("/yorg/help", "help", "Help")}
                        </>
                    ) : vaultApp ? (
                        <>
                            {nav(VAULT, "files", "Files")}
                            {nav(`${VAULT}/assemblies`, "assemblies", "Assemblies")}
                            {nav(`${VAULT}/locks`, "locks", "Checked out")}
                            {nav(`${VAULT}/activity`, "activity", "Activity")}
                            {nav(`${VAULT}/solidworks`, "solidworks", "SolidWorks")}
                        </>
                    ) : piperApp ? (
                        <>
                            {nav("/piper", "diagrams", "Diagrams")}
                            {nav("/piper/schemes", "schemes", "Schemes")}
                            {nav("/piper/help", "help", "Help")}
                        </>
                    ) : buildflowApp ? (
                        <>
                            {nav("/buildflow", "programs", "Programs")}
                            {nav("/buildflow/shop", "shop", "Shop")}
                            {nav("/buildflow/help", "help", "Help")}
                        </>
                    ) : fullflowApp ? (
                        <>
                            {nav("/fullflow", "networks", "Networks")}
                            {nav("/fullflow/library", "library", "User-defined")}
                            {nav("/fullflow/help", "help", "Help")}
                        </>
                    ) : (
                        yansysApp &&
                        withYansys && (
                            <>
                                {nav("/yansys", "analyses", "Analyses")}
                                {nav("/yansys/materials", "materials", "Materials")}
                                {nav("/yansys/help", "help", "Help")}
                            </>
                        )
                    )}
                </nav>
                <div className="topbar-end">
                    <HelpButton open={helping} onToggle={() => setHelping(!helping)} />
                    <AccountMenu vault={vault} />
                </div>
            </header>
            {me?.demo && (
                <div className="demo-banner" role="note">
                    <strong>Demo</strong>
                    <span>Made-up data, for a look around: nothing here can be changed.</span>
                    <a href={onSite("/help")} target="_blank" rel="noreferrer">
                        What it does
                    </a>
                </div>
            )}
            {adminMode && vaultApp && (
                <div className="admin-banner" role="status">
                    Admin mode is on: you can release other people's check-outs and revert files they have checked out.
                    <button type="button" className="button-small" onClick={() => setAdminMode(false)}>
                        Turn off
                    </button>
                </div>
            )}
            {yorg ? (
                <main className={isWorkspace(pathname) ? "main-full" : undefined}>
                    <YorgPage pathname={pathname} />
                </main>
            ) : vaultApp ? (
                <main
                    className={wholeWindow(pathname) ? "main-full" : withFolderTree(pathname) ? "main-wide" : undefined}
                >
                    <VaultPage pathname={pathname} />
                </main>
            ) : piperApp ? (
                <main
                    className={piperWholeWindow(pathname) ? "main-full" : piperWide(pathname) ? "main-wide" : undefined}
                >
                    <PiperPage pathname={pathname} />
                </main>
            ) : buildflowApp ? (
                <main className={buildflowWide(pathname) ? "main-wide" : undefined}>
                    <BuildflowPage pathname={pathname} />
                </main>
            ) : fullflowApp ? (
                // FullFlow, and Yorg beside it when a network opens its runs there, or Piper on its left when it
                // takes a diagram's parts, or Caliper over either while it measures for a field (split.ts): they
                // talk through the split screen in plain data, never importing each other.
                <main className={fullflowWholeWindow(pathname) ? "main-full" : undefined}>
                    <SplitFrame
                        left={<FullflowPage pathname={pathname} />}
                        right={
                            caliperSide ? (
                                <CaliperBeside
                                    key={`${caliperSide.file}:${caliperSide.configuration}:${caliperSide.field}`}
                                    state={caliperSide}
                                    onTake={caliperSplit.take}
                                    onClose={caliperSplit.close}
                                />
                            ) : piperSide ? (
                                <PiperBeside
                                    diagram={piperSide.diagram}
                                    onSend={(ids) => piperSplit.send({ diagram: piperSide.diagram, ids })}
                                    onDrop={(ids, at) => piperSplit.drop({ diagram: piperSide.diagram, ids }, at)}
                                    onSaved={() => piperSplit.saved(piperSide.diagram)}
                                    onClose={piperSplit.close}
                                />
                            ) : splitState ? (
                                <YorgBeside state={splitState} onClose={split.close} />
                            ) : null
                        }
                        rightLabel={caliperSide ? "Caliper" : piperSide ? PIPER : YORG}
                        side={piperSide && !caliperSide ? "left" : "right"}
                    />
                </main>
            ) : yansysApp ? (
                <main className={yansysWholeWindow(pathname) && withYansys ? "main-full" : undefined}>
                    <YansysPage pathname={pathname} />
                </main>
            ) : (
                <main>
                    <Home pathname={pathname} />
                </main>
            )}
            {helping && (
                <HelpPanel
                    chat={chat}
                    more={
                        yorg
                            ? { to: "/yorg/help", label: "Yorg's help" }
                            : vaultApp
                              ? { to: `${VAULT}/solidworks`, label: "SolidWorks" }
                              : buildflowApp
                                ? { to: "/buildflow/help", label: "Buildflow's help" }
                                : fullflowApp
                                  ? { to: "/fullflow/help", label: "FullFlow's help" }
                                  : yansysApp && withYansys
                                    ? { to: "/yansys/help", label: "Yansys's help" }
                                    : undefined
                    }
                    onClose={() => setHelping(false)}
                />
            )}
        </>
    );
}

/** The site's own page, at its address alone: the team's logo and the site's name, its apps, to go to any, how full the
 * server's disk is, and the deals found for what the team wants. */
function Home({ pathname }: { pathname: string }) {
    const { me } = useSession();
    return (
        <section className="home">
            {pathname !== "/" && <Notice tone="error">There's no page here.</Notice>}
            <h1 className="home-lockup">
                {/* The space keeps the heading's name "YJSP Engineering Tools": a flex box doesn't draw it. */}
                {hasLogo() ? (
                    <span className="site-logo" role="img" aria-label={siteName()} />
                ) : (
                    <span className="site-mark">{siteName()}</span>
                )}{" "}
                <span className="home-lockup-rule" aria-hidden="true" />
                <span className="home-lockup-words">
                    <span>Engineering</span> <span>Tools</span>
                </span>
            </h1>
            <div className="home-apps">
                <Link to={VAULT} className="home-app">
                    <VaultMark size={44} />
                    <span className="home-app-name">Vault</span>
                </Link>
                <Link to="/yorg" className="home-app">
                    <YorgMark size={44} />
                    <span className="home-app-name">{YORG}</span>
                </Link>
                <Link to="/piper" className="home-app">
                    <PiperMark size={44} />
                    <span className="home-app-name">{PIPER}</span>
                </Link>
                <Link to="/buildflow" className="home-app">
                    <BuildflowMark size={44} />
                    <span className="home-app-name">{BUILDFLOW}</span>
                </Link>
                <Link to="/fullflow" className="home-app">
                    <FullflowMark size={44} />
                    <span className="home-app-name">{FULLFLOW}</span>
                </Link>
                {mayUseYansys(me) && (
                    <Link to="/yansys" className="home-app">
                        <YansysMark size={44} />
                        <span className="home-app-name">{YANSYS}</span>
                    </Link>
                )}
            </div>
            <HomeStorage />
            <HomeDeals />
        </section>
    );
}

/** How full the server's disk is, under the apps, and how much of it each takes: quiet if it can't be measured. */
function HomeStorage() {
    const [storage, setStorage] = useState<StorageSummary | null>(null);
    const { me } = useSession();
    useEffect(() => {
        api.storageSummary().then(setStorage, () => setStorage(null));
    }, []);
    if (!storage || me?.demo) {
        return null; // in the demo, the machine's disk says nothing about the site
    }
    return (
        <section className="storage home-storage" aria-label="Storage">
            <StorageBar storage={storage} />
        </section>
    );
}

/**
 * You, in the top bar: a menu with the theme, the Admin pages and admin mode (for admins, and folder leads,
 * who manage who can do what in their folders there), and signing out.
 */
function AccountMenu({ vault }: { vault: VaultState }) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [naming, setNaming] = useState(false);
    const theme = useTheme();
    const adminMode = useAdminMode(vault);
    const { me } = useSession();
    const initials = (me?.name ?? "")
        .split(/\s+/)
        .filter((word) => word.length > 0)
        .map((word) => word[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="account-button"
                aria-haspopup="true"
                aria-expanded={open}
                aria-label={`Account: ${me?.name ?? ""}`}
                onClick={() => setOpen(!open)}
            >
                <span className="avatar" aria-hidden="true">
                    {initials || "?"}
                </span>
                <span className="me">{me?.name}</span>
            </button>
            {open && (
                <div className="menu">
                    <p className="menu-who">
                        {me?.name}
                        <span className="muted">{me?.email}</span>
                    </p>
                    {!me?.demo && (
                        <>
                            <button
                                type="button"
                                className="menu-item"
                                onClick={() => {
                                    setOpen(false);
                                    setNaming(true);
                                }}
                            >
                                Change your name…
                            </button>
                            <hr />
                        </>
                    )}
                    <p className="menu-label" id="theme-label">
                        Theme
                    </p>
                    <div className="segmented" role="group" aria-labelledby="theme-label">
                        {THEMES.map(([value, label]) => (
                            <button
                                key={value}
                                type="button"
                                aria-pressed={theme === value}
                                onClick={() => setTheme(value)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    {canUseAdminMode(vault) && (
                        <>
                            <hr />
                            <Link to={`${VAULT}/admin`} className="menu-item" onClick={() => setOpen(false)}>
                                Admin
                            </Link>
                            <label className="check" title="Show overrides: release check-outs and force reverts">
                                <input
                                    type="checkbox"
                                    checked={adminMode}
                                    onChange={(event) => setAdminMode(event.target.checked)}
                                />
                                Admin mode
                            </label>
                        </>
                    )}
                    {!me?.demo && (
                        <>
                            <hr />
                            <form method="post" action={onSite("/auth/logout")} onSubmit={forgetChat}>
                                <button type="submit" className="menu-item">
                                    Sign out
                                </button>
                            </form>
                        </>
                    )}
                </div>
            )}
            {naming && me && <NameDialog name={me.name} onClose={() => setNaming(false)} />}
        </div>
    );
}

/** Your name, as everyone sees it: on your check-outs, in the activity, in Admin. */
function NameDialog({ name: now, onClose }: { name: string; onClose: () => void }) {
    const session = useSessionStore();
    const store = useStore();
    const [name, setName] = useState(now);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    async function save() {
        setBusy(true);
        try {
            session.updateMe(await api.renameMe(name.trim()));
            void store.refresh(); // your name on files and check-outs, too (if the vault's open)
            onClose();
        } catch (error) {
            setProblem(error instanceof Error ? error.message : String(error));
            setBusy(false);
        }
    }
    return (
        <Dialog
            title="Change your name"
            confirm="Save"
            busy={busy}
            disabled={!name.trim() || name.trim() === now}
            onConfirm={() => void save()}
            onCancel={onClose}
        >
            <p className="muted">How everyone sees you: on your check-outs, in the activity, and in Admin.</p>
            <label className="field">
                Name
                <input autoFocus value={name} maxLength={200} onChange={(event) => setName(event.target.value)} />
            </label>
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}
