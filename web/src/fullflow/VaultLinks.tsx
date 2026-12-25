import { useEffect, useMemo, useState } from "react";
import { Dialog, Notice } from "../components";
import { ItemPicker, pathFolders } from "../FolderBrowser";
import { onSite } from "../root";
import { vaultLink, type VaultConfiguration, type VaultFileInfo, type VaultSolid } from "../vaultLink";
import { labelOf, type MaterialInfo } from "./fluids";
import type { LinkState, NetworkUnits, VaultLinkOf } from "./network";
import { linkOfSolid, type FreshVault } from "./solidLinks";
import { shownText, unitLabel } from "./units";
import type { LinkCounts } from "./PiperLinks";

// A solid node's link to a Vault file (solidLinks.ts, vaultLink.ts): Link Vault file, in the inspector, picks one and
// says what it gives before it's linked; the node then has a dot at its top right, as a part from Piper does (blue: as
// in Vault; gray: changed here; ringed: changed in Vault, to refresh; hollow: the file's gone), and the inspector says
// which file it's linked to, what of it couldn't be taken, and why. Import lists the files a network's linked to.

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export const filePage = (file: number): string => onSite(`/vault/file/${file}`);

/** A linked solid's dot: its class, and what it says. */
export function vaultLook(state: LinkState): { look: "linked" | "edited" | "changed" | "broken"; said: string } {
    if (state.broken) {
        return { look: "broken", said: "Its Vault file is gone: the link's broken" };
    }
    if (state.edited) {
        return {
            look: "edited",
            said: state.changed
                ? "Changed here, and its Vault file has changed since too: Revert to link takes Vault's"
                : "Changed here since it was taken from Vault: Revert to link puts it back",
        };
    }
    if (state.changed) {
        return { look: "changed", said: "Its Vault file has changed since: refresh it from Import or the inspector" };
    }
    return { look: "linked", said: "Linked to its Vault file" };
}

/** Why a link gives no material, as a sentence; null where it gives one. */
function noMaterial(link: VaultLinkOf): string | null {
    if (link.taken.material !== undefined) {
        return null;
    }
    if (link.assembly) {
        return "An assembly's material isn't filled in: pick one";
    }
    if (link.material) {
        return `Vault says it's ${link.material}, which FullFlow's materials don't include`;
    }
    return link.materials > 1 ? "It's of several materials: pick one" : null; // none: said says so
}

/** What a file gives a solid, before it's linked. */
function Preview({
    solid,
    materials,
    units,
}: {
    solid: VaultSolid;
    materials: ReadonlyMap<string, MaterialInfo>;
    units: NetworkUnits;
}) {
    const link = linkOfSolid(solid, materials);
    const { mass, volume, material } = link.taken;
    const info = typeof material === "string" ? materials.get(material) : undefined;
    const size = (quantity: "mass" | "volume", value: number) =>
        `${shownText(quantity, value, units)} ${unitLabel(quantity, units)}${link.estimated ? " (estimated)" : ""}`;
    return (
        <>
            <dl className="ff-entry" aria-label="What it gives">
                <div>
                    <dt>Version</dt>
                    <dd>v{solid.version}, the latest</dd>
                </div>
                <div>
                    <dt>{typeof volume === "number" ? "Volume" : "Mass"}</dt>
                    <dd>
                        {typeof mass === "number"
                            ? size("mass", mass)
                            : typeof volume === "number"
                              ? size("volume", volume)
                              : "Not known"}
                    </dd>
                </div>
                <div>
                    <dt>Material</dt>
                    <dd>
                        {info
                            ? `${labelOf(info)}${solid.material!.name === info.name ? "" : ` (${solid.material!.name} in Vault)`}`
                            : "Not filled in"}
                    </dd>
                </div>
            </dl>
            {[link.said, noMaterial(link)].filter(Boolean).map((one) => (
                <p key={one} className="muted ff-small">
                    {one}.
                </p>
            ))}
        </>
    );
}

/** Link Vault file: one picked from Vault's folders, in a configuration, and what it gives. */
export function VaultLinkDialog({
    node,
    materials,
    units,
    onLink,
    onCancel,
}: {
    node: string; // the solid's name
    materials: ReadonlyMap<string, MaterialInfo>;
    units: NetworkUnits;
    onLink: (solid: VaultSolid) => void;
    onCancel: () => void;
}) {
    const [listed, setListed] = useState<{ folders: string[]; files: VaultFileInfo[] } | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [picked, setPicked] = useState<number | null>(null);
    const [configurations, setConfigurations] = useState<VaultConfiguration[] | null>(null); // null: not read yet
    const [configuration, setConfiguration] = useState<string | null>(null); // null: as it was saved
    const [solid, setSolid] = useState<VaultSolid | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    useEffect(() => {
        let current = true;
        vaultLink.files().then(
            (found) => current && setListed(found),
            (error: unknown) => current && setProblem(message(error)),
        );
        return () => {
            current = false;
        };
    }, []);
    // A file's configurations, then what it weighs in the one picked (at first, the one it was saved in).
    useEffect(() => {
        if (picked === null) {
            return;
        }
        let current = true;
        vaultLink
            .configurations(picked)
            .catch((): VaultConfiguration[] => []) // the one it was saved in is read all the same
            .then((found) => {
                if (current) {
                    setConfigurations(found);
                    setConfiguration(found.find((one) => one.active)?.name ?? null);
                }
            });
        return () => {
            current = false;
        };
    }, [picked]);
    useEffect(() => {
        if (picked === null || configurations === null) {
            return;
        }
        let current = true;
        vaultLink.read(picked, configuration).then(
            (found) => current && ("gone" in found ? setFailed(found.gone) : setSolid(found)),
            (error: unknown) => current && setFailed(message(error)),
        );
        return () => {
            current = false;
        };
    }, [picked, configurations, configuration]);
    const folders = useMemo(() => (listed ? pathFolders(listed.folders) : null), [listed]);
    const items = useMemo(() => {
        const keys = new Map((folders ?? []).map((one) => [one.key.toLowerCase(), one.key]));
        return (
            listed?.files.map((one) => ({
                key: String(one.id),
                name: one.name,
                folder: keys.get(one.folder.toLowerCase()) ?? null,
                ...(one.title ? { note: one.title } : {}),
            })) ?? null
        );
    }, [listed, folders]);
    const chosen = listed?.files.find((one) => one.id === picked);
    const again = () => {
        setSolid(null);
        setFailed(null);
    };
    return (
        <Dialog
            title={`Link ${node} to a Vault file`}
            confirm="Link"
            disabled={!solid}
            onConfirm={() => solid && onLink(solid)}
            onCancel={onCancel}
        >
            <p className="muted">
                Its mass and material come from the file, and stay linked to it: a new version in Vault marks it to
                refresh. A change here never changes Vault.
            </p>
            <div className="field">
                <span>File</span>
                <ItemPicker
                    label="Vault file"
                    button={chosen ? chosen.name : "Choose a part, assembly, or 3D file"}
                    buttonLabel={`File: ${chosen ? chosen.name : "none yet"}`}
                    folders={folders}
                    items={items}
                    chosen={picked === null ? null : String(picked)}
                    top="Vault"
                    findLabel="Find a file"
                    empty="No parts, assemblies, or 3D files in it"
                    problem={problem && `Vault's files couldn't be listed: ${problem}`}
                    openAtFirst
                    onPick={(key) => {
                        if (Number(key) !== picked) {
                            again();
                            setConfigurations(null);
                            setConfiguration(null);
                            setPicked(Number(key));
                        }
                    }}
                />
            </div>
            {configurations && configurations.length > 1 && (
                <label className="field">
                    <span>Configuration</span>
                    <select
                        value={configuration ?? ""}
                        onChange={(event) => {
                            again();
                            setConfiguration(event.target.value);
                        }}
                    >
                        {configuration === null && <option value="">As it was saved</option>}
                        {configurations.map((one) => (
                            <option key={one.name} value={one.name}>
                                {one.name}
                                {one.active ? " (as saved)" : ""}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {picked !== null && !solid && !failed && (
                <p className="muted" role="status">
                    Reading it…
                </p>
            )}
            {failed && <Notice tone="error">It couldn&apos;t be read: {failed}.</Notice>}
            {solid && <Preview solid={solid} materials={materials} units={units} />}
        </Dialog>
    );
}

/** The inspector's word on a solid's Vault file: which it's linked to, how it stands, what of it wasn't taken, and
 * putting it back; or linking one. */
export function VaultLinkField({
    link,
    fresh,
    state,
    readOnly,
    onLink,
    onRevert,
    onUnlink,
    onAddMaterial,
}: {
    link: VaultLinkOf | null;
    fresh: FreshVault | undefined;
    state: LinkState | null;
    readOnly: boolean;
    onLink: () => void;
    onRevert: () => void;
    onUnlink: () => void;
    onAddMaterial: (() => void) | null; // null: there's none to add
}) {
    if (!link || !state) {
        return (
            <div className="ff-piper-link">
                <button
                    type="button"
                    className="button-small ff-vault-link"
                    disabled={readOnly}
                    title="Take its mass and material from a part, an assembly, or a 3D file in Vault"
                    onClick={onLink}
                >
                    Link Vault file…
                </button>
            </div>
        );
    }
    const { look, said } = vaultLook(state);
    const now = fresh && "file" in fresh ? fresh : null;
    const newer = now && now.version > link.version ? ` Vault has v${now.version}.` : "";
    const missing = noMaterial(link);
    return (
        <div className="ff-vault">
            <div className={`ff-piper-link ff-piper-link-${look}`}>
                <span className={`ff-link-dot ff-link-${look}`} aria-hidden="true" />
                <span className="ff-small">
                    From Vault&apos;s{" "}
                    <a href={filePage(link.file)} target="_blank" rel="noreferrer">
                        <strong>{now?.name ?? link.name}</strong>
                    </a>{" "}
                    v{link.version}
                    {link.configuration && `, ${link.configuration}`}.{look !== "linked" && ` ${said}.`}
                    {newer}
                    {fresh && "gone" in fresh && ` ${fresh.gone}.`}
                    {fresh && "problem" in fresh && ` It couldn't be read now: ${fresh.problem}.`}
                </span>
            </div>
            {[
                link.estimated && sizeGiven(link)
                    ? `Its ${sizeGiven(link)} is Vault's estimate from its 3D shape, as SolidWorks gave none${sizeGiven(link) === "mass" ? ": a mass typed over in SolidWorks isn't in it" : ""}`
                    : null,
                link.said,
                missing,
            ]
                .filter(Boolean)
                .map((one) => (
                    <p key={String(one)} className="muted ff-small">
                        {one}.
                    </p>
                ))}
            <div className="ff-import-actions">
                {(state.edited || state.changed) && (
                    <button type="button" className="button-small" disabled={readOnly} onClick={onRevert}>
                        {state.edited ? "Revert to link" : "Refresh"}
                    </button>
                )}
                {missing && onAddMaterial && (
                    <button
                        type="button"
                        className="button-small"
                        disabled={readOnly}
                        title="Add it to the team's materials (User-defined), its name and density filled in"
                        onClick={onAddMaterial}
                    >
                        Add {link.material} to User-defined…
                    </button>
                )}
                <button type="button" className="button-small" disabled={readOnly} onClick={onLink}>
                    Link another…
                </button>
                <button
                    type="button"
                    className="button-small"
                    disabled={readOnly}
                    title="Its values stay, no longer linked"
                    onClick={onUnlink}
                >
                    Unlink
                </button>
            </div>
        </div>
    );
}

const sizeGiven = (link: VaultLinkOf): "mass" | "volume" | null =>
    link.taken.mass !== undefined ? "mass" : link.taken.volume !== undefined ? "volume" : null;

/** A Vault file a network's solids are linked to, in a configuration, for Import to list. */
export interface LinkedFile {
    key: string; // solidLinks.fileKey
    link: VaultLinkOf;
    counts: LinkCounts;
}

/** Import's Vault files: each with how its solids stand, to refresh or unlink. */
export function LinkedFiles({
    files,
    fresh,
    readOnly,
    onRefresh,
    onUnlink,
}: {
    files: readonly LinkedFile[];
    fresh: ReadonlyMap<string, FreshVault>;
    readOnly: boolean;
    onRefresh: (key: string) => void;
    onUnlink: (key: string) => void;
}) {
    return (
        <>
            <p className="menu-label">Linked Vault files</p>
            {files.map(({ key, link, counts }) => {
                const now = fresh.get(key);
                const name = now && "file" in now ? now.name : link.name;
                const state =
                    now && "problem" in now
                        ? `Couldn't be read: ${now.problem}`
                        : !now
                          ? "Reading it…"
                          : [
                                link.configuration,
                                plural(counts.linked, "solid"),
                                counts.changed > 0 && `${counts.changed} changed in Vault`,
                                counts.edited > 0 && `${counts.edited} changed here`,
                                "gone" in now && now.gone,
                            ]
                                .filter(Boolean)
                                .join(" · ");
                return (
                    <div key={key} className="ff-import-row" role="group" aria-label={name}>
                        <div className="ff-import-name">
                            <strong>{name}</strong>
                            <span className="muted ff-small">{state}</span>
                        </div>
                        <div className="ff-import-actions">
                            <a
                                role="menuitem"
                                className="button button-small"
                                href={filePage(link.file)}
                                target="_blank"
                                rel="noreferrer"
                            >
                                Open in Vault
                            </a>
                            <button
                                type="button"
                                role="menuitem"
                                className="button-small"
                                disabled={readOnly || counts.changed === 0}
                                title="Take Vault's changes into the solids not changed here"
                                onClick={() => onRefresh(key)}
                            >
                                Refresh{counts.changed > 0 ? ` (${counts.changed})` : ""}
                            </button>
                            <button
                                type="button"
                                role="menuitem"
                                className="button-small"
                                disabled={readOnly}
                                title="Let it go: its solids stay as they are, no longer linked to it"
                                onClick={() => onUnlink(key)}
                            >
                                Unlink
                            </button>
                        </div>
                    </div>
                );
            })}
        </>
    );
}
