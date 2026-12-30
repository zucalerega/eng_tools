import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dialog, Notice, placeMenuAt, usePopover } from "../components";
import { MenuHelp } from "../MenuHelp";
import { ItemPicker, type BrowseFolder, type BrowseItem } from "../FolderBrowser";
import { piperLink, type PiperModel } from "../piperLink";
import type { PartKind } from "../systemModels";
import { fullflow, piperDiagrams, type PiperDiagramInfo, type PiperFolderInfo } from "./api";
import { fluidsOf } from "./fluids";
import {
    addFromPiper,
    emptyNetwork,
    linkStateOf,
    partsOf,
    partsOfModel,
    type LinkState,
    type Network,
    type PiperDiagram,
    type Taken,
} from "./network";
import { withSolids } from "./solids";

// What a network has of Piper's diagrams (network.ts, piperLink.ts): Import, at the header's top left, lists the
// diagrams it's connected to, each marked when parts taken from it have changed in Piper since, to refresh; Connect
// Piper diagram picks another from Piper's folders. A part taken from one has a dot at its top right (blue: as in
// Piper; gray: changed here; ringed: changed in Piper, to refresh; hollow: its Piper part is gone), and the inspector
// says which Piper part it's linked to, with Revert to link, and marks each value that came from Piper the same way.

/** A diagram as it is in Piper now: its model, its parts as the network's (partsOfModel), and each one's values, by
 * its id in the model; or why it couldn't be read. */
export type Fresh = { model: PiperModel; made: Network; taken: Map<string, Taken> } | { problem: string };

/** How many of a network's parts are linked to a diagram, and how they stand. */
export interface LinkCounts {
    linked: number;
    edited: number;
    changed: number; // changed in Piper, not here: what Refresh takes
    broken: number;
}

export const NO_COUNTS: LinkCounts = { linked: 0, edited: 0, changed: 0, broken: 0 };

/** How each linked part of a network stands with its Piper part, by the part's id, and how many of each diagram's do.
 * freshOf: a diagram's parts as they are now, by their ids in its model (undefined while it hasn't been read). */
export function countLinks(
    network: Network,
    freshOf: (diagram: number) => ReadonlyMap<string, Taken> | undefined,
    kinds: ReadonlyMap<string, PartKind>,
): { states: Map<string, LinkState>; counts: Map<number, LinkCounts> } {
    const states = new Map<string, LinkState>();
    const counts = new Map<number, LinkCounts>();
    for (const part of partsOf(network)) {
        const state = part.piper ? linkStateOf(part, freshOf(part.piper.diagram), kinds.get(part.type)) : null;
        if (!state || !part.piper) {
            continue;
        }
        states.set(part.id, state);
        const count = counts.get(part.piper.diagram) ?? NO_COUNTS;
        counts.set(part.piper.diagram, {
            linked: count.linked + 1,
            edited: count.edited + (state.edited ? 1 : 0),
            changed: count.changed + (state.changed && !state.edited ? 1 : 0),
            broken: count.broken + (state.broken ? 1 : 0),
        });
    }
    return { states, counts };
}

/** A linked part's dot: its class, and what it says. */
export function linkLook(state: LinkState): { look: "linked" | "edited" | "changed" | "broken"; said: string } {
    if (state.broken) {
        return { look: "broken", said: "Its Piper part is gone from the diagram: the link's broken" };
    }
    if (state.edited) {
        return {
            look: "edited",
            said: state.changed
                ? "Changed here, and its Piper part has changed since too: Revert to link takes Piper's"
                : "Changed here since it was taken from Piper: Revert to link puts it back",
        };
    }
    if (state.changed) {
        return { look: "changed", said: "Its Piper part has changed since: refresh it from Import or the inspector" };
    }
    return { look: "linked", said: "Linked to its Piper part" };
}

/** The dot on a line of a linked part's: blue where it's as it was taken from Piper (or Vault), gray where it's been changed. */
export function ValueDot({ look, from = "Piper" }: { look: "linked" | "edited" | null; from?: "Piper" | "Vault" }) {
    return look === null ? null : (
        <span
            className={`ff-link-dot ff-value-dot ff-link-${look}`}
            aria-hidden="true"
            title={look === "linked" ? `As in ${from}` : `Changed here since it was taken from ${from}`}
        />
    );
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Something a network's linked to, for Import to list: a Piper diagram, or a Vault file. Its name is all that shows,
 * with its parts' dot before it; what can be done with it opens beside it. */
export interface ImportRow {
    key: string;
    name: string;
    counts: LinkCounts;
    said: string; // how its parts stand, said on hover
    actions: ImportAction[];
    more?: ReactNode; // under the actions
}

export interface ImportAction {
    label: string;
    title: string;
    disabled?: boolean;
    act: () => void;
}

/** A diagram's or a file's dot, of all its parts': something to refresh first, then what's gone, then what's changed
 * here. */
export const lookOfAll = (counts: LinkCounts): "linked" | "edited" | "changed" | "broken" =>
    counts.changed > 0 ? "changed" : counts.broken > 0 ? "broken" : counts.edited > 0 ? "edited" : "linked";

/** What can be done with one of Import's rows, in a small menu beside its name. */
function RowMenu({ row, done }: { row: ImportRow; done: () => void }) {
    const menu = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const name = menu.current?.parentElement?.querySelector<HTMLElement>('.ff-import [aria-expanded="true"]');
        const beside = name?.closest<HTMLElement>(".menu");
        if (menu.current && name && beside) {
            placeMenuAt(menu.current, beside.getBoundingClientRect().right + 4, name.getBoundingClientRect().top);
        }
    }, [row.key]);
    return (
        <div ref={menu} className="menu ff-import-beside" role="menu" aria-label={row.name}>
            {row.actions.map((one, index) => {
                const button = (
                    <button
                        key={one.label}
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        disabled={one.disabled}
                        title={one.title}
                        onClick={() => {
                            done();
                            one.act();
                        }}
                    >
                        {one.label}
                    </button>
                );
                return index === 0 ? (
                    <div key={one.label} className="menu-top-row">
                        {button}
                        <MenuHelp
                            label={row.name}
                            title="Linked source"
                            bullets={[
                                "Show opens the Piper diagram beside this network to drag parts across.",
                                "Add all parts imports any unadded parts laid out as on the P&ID.",
                                "Refresh pulls upstream updates into parts you haven't edited here.",
                                "Disconnect/Unlink keeps your parts here without future sync marks.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    </div>
                ) : (
                    button
                );
            })}
            {row.more}
        </div>
    );
}

/** Import, at the header's top left: the diagrams and the Vault files the network's linked to, by name, and connecting
 * another diagram. */
export function ImportMenu({
    diagrams,
    fresh,
    counts,
    vault,
    readOnly,
    onConnect,
    onOpen,
    onAddAll,
    onRefresh,
    onDisconnect,
}: {
    diagrams: readonly PiperDiagram[];
    fresh: ReadonlyMap<number, Fresh>;
    counts: ReadonlyMap<number, LinkCounts>;
    vault: readonly ImportRow[]; // the Vault files its solids are linked to (VaultLinks.tsx)
    readOnly: boolean;
    onConnect: () => void;
    onOpen: (diagram: PiperDiagram) => void; // Piper beside the network, on its left
    onAddAll: (diagram: PiperDiagram) => void;
    onRefresh: (diagram: PiperDiagram) => void;
    onDisconnect: (diagram: PiperDiagram) => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [shown, setShown] = useState<string | null>(null); // the row whose menu's open
    const piper = diagrams.map((one): ImportRow => {
        const now = fresh.get(one.diagram);
        const count = counts.get(one.diagram) ?? NO_COUNTS;
        const model = now && "model" in now ? now.model : null;
        const left = model ? [...model.left, ...model.findings] : [];
        return {
            key: `piper:${one.diagram}`,
            name: model ? model.name : one.name,
            counts: count,
            said:
                now && "problem" in now
                    ? `Couldn't be read: ${now.problem}`
                    : !now
                      ? "Reading it…"
                      : [
                            count.linked === 0 ? "No parts taken yet" : plural(count.linked, "part"),
                            count.changed > 0 && `${count.changed} changed in Piper`,
                            count.edited > 0 && `${count.edited} changed here`,
                            count.broken > 0 && `${count.broken} gone from it`,
                        ]
                            .filter(Boolean)
                            .join(" · "),
            actions: [
                {
                    label: "Show",
                    title: "Show it in Piper beside the network, on its left: drag its parts in with the right mouse button",
                    act: () => onOpen(one),
                },
                {
                    label: "Add all parts",
                    title: "Add every part of it not in the network yet, laid out as on the P&ID",
                    disabled: readOnly || !model,
                    act: () => onAddAll(one),
                },
                {
                    label: "Refresh",
                    title: "Take Piper's changes into the parts not changed here",
                    disabled: readOnly || count.changed === 0,
                    act: () => onRefresh(one),
                },
                {
                    label: "Disconnect",
                    title: "Let it go: its parts stay, no longer linked to it",
                    disabled: readOnly,
                    act: () => onDisconnect(one),
                },
            ],
            more: left.length > 0 && (
                <details className="ff-import-said ff-small">
                    <summary>
                        {plural(
                            left.length,
                            "thing FullFlow can't take as drawn",
                            "things FullFlow can't take as drawn",
                        )}
                    </summary>
                    <ul>
                        {left.map((said, index) => (
                            <li key={index}>{said}</li>
                        ))}
                    </ul>
                </details>
            ),
        };
    });
    const isMarked = ({ counts: of }: ImportRow) => of.changed > 0 || of.broken > 0;
    const marked = [piper.some(isMarked) && "Piper", vault.some(isMarked) && "Vault"].filter(Boolean).join(" and ");
    const beside = [...piper, ...vault].find((one) => one.key === shown);
    const close = () => setOpen(false);
    const importHelp = (
        <MenuHelp
            label="Import"
            title="Import & links"
            bullets={[
                "Lists Piper P&IDs and Vault files linked to this network.",
                "Dots show sync status: blue linked, gray edited here, ringed updated upstream, hollow missing.",
                "Click a name for Show, Add all parts, Refresh, or Disconnect/Unlink.",
                "Editing values in FullFlow never modifies Piper or Vault.",
            ]}
            moreTo="/fullflow/help"
        />
    );
    const hasLinked = piper.length + vault.length > 0;
    const firstSection = piper.length > 0 ? "piper" : vault.length > 0 ? "vault" : "connect";
    const names = (label: string, rows: readonly ImportRow[], withHelp = false) =>
        rows.length > 0 && (
            <>
                {withHelp ? (
                    <div className="menu-top-row">
                        <p className="menu-label">{label}</p>
                        {importHelp}
                    </div>
                ) : (
                    <p className="menu-label">{label}</p>
                )}
                {rows.map((row) => (
                    <button
                        key={row.key}
                        type="button"
                        role="menuitem"
                        className="menu-item ff-import-name"
                        aria-haspopup="menu"
                        aria-expanded={shown === row.key}
                        title={row.said}
                        onClick={() => setShown(shown === row.key ? null : row.key)}
                    >
                        <span className={`ff-link-dot ff-link-${lookOfAll(row.counts)}`} aria-hidden="true" />
                        <span>{row.name}</span>
                    </button>
                ))}
            </>
        );
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="ff-menu-button"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={marked ? `Import, changed in ${marked}` : "Import"}
                title={
                    marked
                        ? `What this network uses has changed in ${marked} since`
                        : "Piper diagrams and Vault files this network uses"
                }
                onClick={() => {
                    setShown(null);
                    setOpen(!open);
                }}
            >
                Import
                {marked && <span className="ff-import-changed" aria-hidden="true" />}
            </button>
            {open && (
                <div className="menu menu-left ff-import" role="menu" aria-label="Import">
                    {names("Piper diagrams", piper, firstSection === "piper")}
                    {names("Vault files", vault, firstSection === "vault")}
                    {hasLinked && <hr className="ff-import-line" />}
                    {firstSection === "connect" ? (
                        <div className="menu-top-row">
                            <button
                                type="button"
                                role="menuitem"
                                className="menu-item"
                                disabled={readOnly}
                                title={readOnly ? "Only while you're editing it" : undefined}
                                onClick={() => {
                                    close();
                                    onConnect();
                                }}
                            >
                                Connect Piper diagram…
                            </button>
                            {importHelp}
                        </div>
                    ) : (
                        <button
                            type="button"
                            role="menuitem"
                            className="menu-item"
                            disabled={readOnly}
                            title={readOnly ? "Only while you're editing it" : undefined}
                            onClick={() => {
                                close();
                                onConnect();
                            }}
                        >
                            Connect Piper diagram…
                        </button>
                    )}
                    <button
                        type="button"
                        role="menuitem"
                        className="menu-item"
                        disabled
                        title="Coming in a later version of FullFlow"
                    >
                        Upload FullFlow script (.py)
                    </button>
                </div>
            )}
            {open && beside && <RowMenu row={beside} done={close} />}
        </div>
    );
}

/** Piper's diagrams in their folders, as the pickers show them (a deleted one isn't offered). */
function usePiperDiagrams(wanted: boolean): {
    folders: BrowseFolder[] | null;
    items: BrowseItem[] | null;
    diagrams: Map<number, PiperDiagramInfo>;
    problem: string | null;
} {
    const [found, setFound] = useState<{ diagrams: PiperDiagramInfo[]; folders: PiperFolderInfo[] } | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    useEffect(() => {
        if (!wanted) {
            return;
        }
        let current = true;
        Promise.all([piperDiagrams.list(), piperDiagrams.folders()]).then(
            ([diagrams, folders]) => current && setFound({ diagrams, folders }),
            (error: unknown) => current && setProblem(error instanceof Error ? error.message : String(error)),
        );
        return () => {
            current = false;
        };
    }, [wanted]);
    return useMemo(() => {
        const live = (found?.diagrams ?? []).filter((one) => !one.deleted_at);
        return {
            folders: found
                ? found.folders.map((one) => ({
                      key: String(one.id),
                      parent: one.parent_id === null ? null : String(one.parent_id),
                      name: one.name,
                  }))
                : null,
            items: found
                ? live.map((one) => ({
                      key: String(one.id),
                      name: one.name,
                      folder: one.folder_id == null ? null : String(one.folder_id),
                  }))
                : null,
            diagrams: new Map(live.map((one) => [one.id, one])),
            problem,
        };
    }, [found, problem]);
}

/** Connect Piper diagram: one picked from Piper's folders (or the one it was opened from: locked, not picked), and
 * whether its parts are added now. */
export function ConnectPiperDialog({
    title = "Connect Piper diagram",
    confirm = "Connect",
    connected,
    addChoice = true,
    locked = null,
    onConnect,
    onCancel,
}: {
    title?: string;
    confirm?: string;
    connected: ReadonlySet<number>;
    addChoice?: boolean; // offer adding its parts now (else they always are)
    locked?: Pick<PiperDiagramInfo, "id" | "name"> | null;
    onConnect: (diagram: Pick<PiperDiagramInfo, "id" | "name">, addAll: boolean) => Promise<void>;
    onCancel: () => void;
}) {
    const { folders, items, diagrams, problem } = usePiperDiagrams(locked === null);
    const [picked, setPicked] = useState<number | null>(null);
    const [addAll, setAddAll] = useState(false);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState<string | null>(null);
    const chosen = locked ?? (picked === null ? undefined : diagrams.get(picked));
    return (
        <Dialog
            title={title}
            confirm={confirm}
            busy={busy}
            disabled={!chosen}
            onCancel={onCancel}
            onConfirm={() => {
                if (!chosen) {
                    return;
                }
                setBusy(true);
                setFailed(null);
                onConnect(chosen, !addChoice || addAll).catch((error: unknown) => {
                    setFailed(error instanceof Error ? error.message : String(error));
                    setBusy(false);
                });
            }}
            help={
                <MenuHelp
                    label="Connect Piper diagram"
                    title="Linking a Piper P&ID"
                    bullets={[
                        "Converts connected Piper lines into fluid nodes and valves/orifices into edges.",
                        "Unspecified node values arrive blank and red—never guessed.",
                        "Parts stay linked so upstream P&ID edits ring their dots for Refresh.",
                        "Changes made in FullFlow never write back to Piper.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <p className="muted">
                FullFlow sees what each part of the P&amp;ID is, and keeps each part it takes linked to its Piper part.
                A change in Piper marks it to refresh. A change here never changes Piper. What Piper doesn&apos;t say is
                left blank, to fill in here.
            </p>
            <div className="field">
                <span>Diagram</span>
                {locked ? (
                    <input
                        className="ff-locked"
                        aria-label="Diagram"
                        value={locked.name}
                        disabled
                        title="The diagram you came from"
                    />
                ) : (
                    <ItemPicker
                        label="Piper diagram"
                        button={chosen ? chosen.name : "Choose a diagram from Piper"}
                        buttonLabel={`Diagram: ${chosen ? chosen.name : "none yet"}`}
                        folders={folders}
                        items={items}
                        chosen={picked === null ? null : String(picked)}
                        top="Piper"
                        findLabel="Find a diagram"
                        empty="No diagrams in it"
                        problem={problem && `Piper's diagrams couldn't be listed: ${problem}`}
                        openAtFirst
                        onPick={(key) => setPicked(Number(key))}
                    />
                )}
            </div>
            {chosen && connected.has(chosen.id) && <p className="muted">It&apos;s connected already.</p>}
            {addChoice && (
                <label className="ff-check">
                    <input type="checkbox" checked={addAll} onChange={(event) => setAddAll(event.target.checked)} />
                    Add all parts now, laid out as on the P&amp;ID
                </label>
            )}
            {failed && <Notice tone="error">{failed}</Notice>}
        </Dialog>
    );
}

/** The parts of a diagram's model made of any of these Piper parts and lines (a selection sent from Piper): a valve,
 * a tank, a point its lines meet at, a line modeled as one. */
export const modelIdsOf = (model: PiperModel, ids: readonly string[]): Set<string> => {
    const sent = new Set(ids);
    return new Set(model.parts.filter((one) => one.from.some((from) => sent.has(from))).map((one) => one.id));
};

/** A new network's drawing, made of a Piper diagram: every part of it, laid out as on the P&ID, linked to it. */
export async function networkOfDiagram(diagram: number): Promise<{ network: Network; name: string }> {
    const [catalog, library] = await Promise.all([fullflow.catalog(), fullflow.library()]);
    const model = await piperLink.model(diagram, catalog);
    const made = partsOfModel(model, fluidsOf(library), withSolids(catalog.parts));
    return { network: addFromPiper(emptyNetwork(), made, model, null, null).network, name: model.name };
}

/** The inspector's word on a linked part: the Piper part it's linked to, how it stands, and putting it back. */
export function PiperLinkField({
    diagram,
    state,
    readOnly,
    onRevert,
}: {
    diagram: string; // the diagram's name
    state: LinkState;
    readOnly: boolean;
    onRevert: (() => void) | null; // null: nothing to take (its Piper part is gone)
}) {
    const { look, said } = linkLook(state);
    const back = state.edited || state.changed;
    return (
        <div className={`ff-piper-link ff-piper-link-${look}`}>
            <span className={`ff-link-dot ff-link-${look}`} aria-hidden="true" />
            <span className="ff-small">
                From Piper&apos;s <strong>{diagram}</strong>. {said}.
            </span>
            {back && onRevert && (
                <button type="button" className="button-small" disabled={readOnly} onClick={onRevert}>
                    {state.edited ? "Revert to link" : "Refresh"}
                </button>
            )}
        </div>
    );
}
