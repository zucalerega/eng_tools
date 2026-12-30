import { useEffect, useMemo, useState } from "react";
import { Dialog, Notice, usePopover } from "../components";
import { MenuHelp } from "../MenuHelp";
import { FolderChooser, ItemPicker, type BrowseFolder, type BrowseItem } from "../FolderBrowser";
import type { FullflowButtonProps } from "../fullflowLink";
import { piperLink } from "../piperLink";
import { navigate } from "../router";
import { piperSplit } from "../split";
import { fullflow, type NetworkFolder, type NetworkInfo, type PiperUse } from "./api";
import { fluidsOf } from "./fluids";
import { networkUrl } from "./Networks";
import { partsOf, partsOfModel, readNetwork } from "./network";
import { countLinks } from "./PiperLinks";
import { withSolids } from "./solids";

// FullFlow in Piper's bar (fullflowLink.ts): a new network for the diagram, or one there is, picked from FullFlow's
// folders, opened with the diagram beside it (split.ts), where FullFlow asks to connect it (Editor.tsx); and the
// networks connected to it already, to open the same way, each with how many of its parts are out of date with Piper.

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** How many of each network's parts have changed in the diagram, or gone from it, since they were taken. */
async function outOfDate(diagram: number, uses: readonly PiperUse[]): Promise<Map<number, number>> {
    const [catalog, library] = await Promise.all([fullflow.catalog(), fullflow.library()]);
    const kinds = withSolids(catalog.parts);
    const made = partsOfModel(await piperLink.model(diagram, catalog), fluidsOf(library), kinds);
    const taken = new Map(
        partsOf(made).flatMap((one) => (one.piper ? [[one.piper.id, one.piper.taken] as const] : [])),
    );
    const counted = await Promise.all(
        uses.map(async (use) => {
            const network = readNetwork((await fullflow.network(use.id)).network);
            const { counts } = countLinks(network, (id) => (id === diagram ? taken : undefined), kinds);
            const count = counts.get(diagram);
            return [use.id, (count?.changed ?? 0) + (count?.broken ?? 0)] as const;
        }),
    );
    return new Map(counted);
}

export function PiperButton({ diagram, leave, readOnly }: FullflowButtonProps) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [uses, setUses] = useState<PiperUse[] | null>(null);
    const [stale, setStale] = useState<ReadonlyMap<number, number>>(new Map());
    const [asking, setAsking] = useState<"new" | "existing" | null>(null);
    const [problem, setProblem] = useState<string | null>(null);

    // Read as the menu opens: another tab may have connected one since.
    useEffect(() => {
        if (!open) {
            return;
        }
        let current = true;
        setProblem(null);
        fullflow.piperUses(diagram.id).then(
            (found) => {
                if (!current) {
                    return;
                }
                setUses(found);
                if (found.length > 0) {
                    outOfDate(diagram.id, found).then(
                        (counts) => current && setStale(counts),
                        () => undefined, // not known: the networks are listed without it
                    );
                }
            },
            (error: unknown) => current && setProblem(`The networks couldn't be listed: ${message(error)}`),
        );
        return () => {
            current = false;
        };
    }, [open, diagram.id]);

    /** On to a network, the diagram beside it; connect: FullFlow asks to connect it, if it isn't already. */
    async function go(network: number, connect: boolean) {
        if (!(await leave())) {
            throw new Error("The diagram's last change isn't saved yet: try again once it is");
        }
        piperSplit.open({
            key: `fullflow-${network}`,
            diagram: diagram.id,
            ...(connect ? { connect: { name: diagram.name } } : {}),
        });
        navigate(networkUrl(network));
    }

    const ask = (what: "new" | "existing") => () => {
        setOpen(false);
        setAsking(what);
    };
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="menu-button"
                aria-haspopup="menu"
                aria-expanded={open}
                title="Simulate it in FullFlow: a network beside the diagram"
                onClick={() => setOpen(!open)}
            >
                FullFlow
            </button>
            {open && (
                <div className="menu ff-piper-menu" role="menu" aria-label="FullFlow">
                    <div className="menu-top-row">
                        <button
                            type="button"
                            role="menuitem"
                            className="menu-item"
                            disabled={readOnly}
                            onClick={ask("new")}
                        >
                            New FullFlow network…
                        </button>
                        <MenuHelp
                            label="FullFlow in Piper"
                            title="Open in FullFlow"
                            bullets={[
                                "Opens a fluid network beside this P&ID so you can drag parts over.",
                                "Create a new network or connect this diagram to an existing one.",
                                "Connected networks show how many linked parts changed since import.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    </div>
                    <button
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        disabled={readOnly}
                        onClick={ask("existing")}
                    >
                        Connect to existing network…
                    </button>
                    {uses !== null && uses.length > 0 && (
                        <div role="group" aria-label="Connected networks" className="ff-piper-uses">
                            <p className="menu-label">Connected networks</p>
                            {uses.map((use) => {
                                const count = stale.get(use.id) ?? 0;
                                return (
                                    <button
                                        key={use.id}
                                        type="button"
                                        role="menuitem"
                                        className="menu-item ff-piper-use"
                                        title={use.folder ? `${use.folder}/${use.name}` : use.name}
                                        onClick={() =>
                                            void go(use.id, false).catch((error: unknown) => setProblem(message(error)))
                                        }
                                    >
                                        <span className="ff-piper-use-name">{use.name}</span>
                                        {count > 0 && (
                                            <span
                                                className="ff-piper-stale"
                                                title="Parts that changed in Piper since the network took them"
                                            >
                                                {count} outdated
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                    {problem && <p className="ff-field-problem ff-piper-problem">{problem}</p>}
                </div>
            )}
            {asking === "new" && (
                <NewNetworkDialog name={diagram.name} onCancel={() => setAsking(null)} onMade={(id) => go(id, true)} />
            )}
            {asking === "existing" && (
                <ExistingNetworkDialog onCancel={() => setAsking(null)} onPick={(id) => go(id, true)} />
            )}
        </div>
    );
}

const browseFolders = (folders: readonly NetworkFolder[]): BrowseFolder[] =>
    folders.map((one) => ({
        key: String(one.id),
        parent: one.parent_id === null ? null : String(one.parent_id),
        name: one.name,
    }));

const browseNetworks = (networks: readonly NetworkInfo[]): BrowseItem[] =>
    networks.map((one) => ({
        key: String(one.id),
        name: one.name,
        folder: one.folder_id === null ? null : String(one.folder_id),
    }));

/** FullFlow's networks in their folders, as the pickers show them. */
function useNetworks() {
    const [found, setFound] = useState<{ networks: NetworkInfo[]; folders: NetworkFolder[] } | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        let current = true;
        Promise.all([fullflow.networks(), fullflow.folders()]).then(
            ([networks, folders]) => current && setFound({ networks, folders }),
            (error: unknown) => current && setProblem(`FullFlow's networks couldn't be listed: ${message(error)}`),
        );
        return () => {
            current = false;
        };
    }, []);
    const browse = useMemo(
        () => ({
            folders: found && browseFolders(found.folders),
            items: found && browseNetworks(found.networks),
        }),
        [found],
    );
    return {
        ...browse,
        problem,
        /** A folder made in another (null: the top), listed from then on: its key. */
        addFolder: async (parent: string | null, name: string): Promise<string> => {
            const made = await fullflow.addFolder(name, parent === null ? null : Number(parent));
            setFound((now) => now && { ...now, folders: [...now.folders, made] });
            return String(made.id);
        },
    };
}

/** A new network: its name (the diagram's, to begin with), and the folder it goes in, or a new one. */
function NewNetworkDialog({
    name: initial,
    onMade,
    onCancel,
}: {
    name: string;
    onMade: (id: number) => Promise<void>;
    onCancel: () => void;
}) {
    const { folders, items, problem, addFolder } = useNetworks();
    const [name, setName] = useState(initial);
    const [folder, setFolder] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState<string | null>(null);
    const [made, setMade] = useState<number | null>(null); // made, but not gone to yet: not made again
    async function make() {
        setBusy(true);
        setFailed(null);
        try {
            const id =
                made ??
                (await fullflow.create({ name: name.trim(), folder_id: folder === null ? null : Number(folder) })).id;
            setMade(id);
            await onMade(id);
        } catch (error) {
            setFailed(message(error));
            setBusy(false);
        }
    }
    return (
        <Dialog
            title="New FullFlow network"
            confirm="Make it"
            busy={busy}
            disabled={!name.trim() || folders === null}
            onConfirm={() => void make()}
            onCancel={onCancel}
            help={
                <MenuHelp
                    label="New FullFlow network"
                    title="New network from Piper"
                    bullets={[
                        "Creates an empty network and opens it beside this P&ID.",
                        "Pick a folder (or create one) to keep it organized.",
                        "Your diagram stays saved before navigating.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <label className="field">
                Name
                <input
                    autoFocus
                    value={name}
                    maxLength={200}
                    disabled={made !== null}
                    onChange={(event) => setName(event.target.value)}
                />
            </label>
            <div className="field">
                <span>Folder</span>
                <FolderChooser
                    label="Folder"
                    top="Networks"
                    folders={folders ?? []}
                    items={items ?? []}
                    value={folder}
                    disabled={folders === null || made !== null}
                    onChange={setFolder}
                    onNewFolder={addFolder}
                />
            </div>
            {(failed ?? problem) && <Notice tone="error">{failed ?? problem}</Notice>}
        </Dialog>
    );
}

/** A network there is, picked from FullFlow's folders. */
function ExistingNetworkDialog({ onPick, onCancel }: { onPick: (id: number) => Promise<void>; onCancel: () => void }) {
    const { folders, items, problem } = useNetworks();
    const [picked, setPicked] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState<string | null>(null);
    const chosen = items?.find((one) => one.key === picked);
    return (
        <Dialog
            title="Connect to existing network"
            confirm="Open"
            busy={busy}
            disabled={!chosen}
            onConfirm={() => {
                setBusy(true);
                setFailed(null);
                onPick(Number(picked)).catch((error: unknown) => {
                    setFailed(message(error));
                    setBusy(false);
                });
            }}
            onCancel={onCancel}
            help={
                <MenuHelp
                    label="Connect to existing network"
                    title="Connect existing network"
                    bullets={[
                        "Opens the chosen network with this P&ID beside it.",
                        "Drag parts from Piper with the right mouse button to link them.",
                        "Existing links refresh without overwriting your edits.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <div className="field">
                <span>Network</span>
                <ItemPicker
                    label="FullFlow network"
                    button={chosen ? chosen.name : "Choose a network from FullFlow"}
                    buttonLabel={`Network: ${chosen ? chosen.name : "none yet"}`}
                    folders={folders}
                    items={items}
                    chosen={picked}
                    top="Networks"
                    findLabel="Find a network"
                    empty="No networks in it"
                    problem={problem}
                    openAtFirst
                    onPick={setPicked}
                />
            </div>
            {failed && <Notice tone="error">{failed}</Notice>}
        </Dialog>
    );
}
