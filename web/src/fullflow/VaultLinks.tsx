import { useEffect, useMemo, useState } from "react";
import { Dialog, Notice } from "../components";
import { MenuHelp } from "../MenuHelp";
import { ItemPicker, pathFolders } from "../FolderBrowser";
import { onSite } from "../root";
import { vaultLink, type VaultConfiguration, type VaultFileInfo, type VaultSolid } from "../vaultLink";
import { labelOf, type MaterialInfo } from "./fluids";
import type { LinkState, NetworkUnits, VaultLinkOf } from "./network";
import { linkOfSolid, type FreshVault } from "./solidLinks";
import { shownText, unitLabel } from "./units";
import type { MeasuredOn } from "./Measure";
import type { ImportRow, LinkCounts } from "./PiperLinks";

// A solid node's link to a Vault file (solidLinks.ts, vaultLink.ts): the Vault mark at the end of a solid's Material
// or Mass field, while it's focused (as Caliper's MeasureButton is), picks one and says what it gives before it's
// linked; the node then has a dot at its top right, as a part from Piper does (blue: as in Vault; gray: changed here;
// ringed: changed in Vault, to refresh; hollow: the file's gone), and the inspector says which file it's linked to.
// Import lists the files a network's linked to.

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

/** The Vault mark at the end of a solid's Material or Mass field. Pressing it leaves the field in use, so the mark is
 * still there to click. */
export function VaultLinkButton({ label, onOpen, onLink }: { label: string; onOpen?: () => void; onLink: () => void }) {
    return (
        <button
            type="button"
            className="ff-measure"
            title="Link a Vault file"
            aria-label={`${label}: link a Vault file`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
                onOpen?.();
                onLink();
            }}
        >
            {vaultLink.mark(17)}
        </button>
    );
}

/** Link Vault file: one picked from Vault's folders, in a configuration, and what it gives. */
export function VaultLinkDialog({
    node,
    last,
    materials,
    units,
    onLink,
    onCancel,
}: {
    node: string; // the solid's name
    last: MeasuredOn | null; // the file this solid is linked to, or the last one used
    materials: ReadonlyMap<string, MaterialInfo>;
    units: NetworkUnits;
    onLink: (solid: VaultSolid) => void;
    onCancel: () => void;
}) {
    const [listed, setListed] = useState<{ folders: string[]; files: VaultFileInfo[] } | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [picked, setPicked] = useState<number | null>(last?.file ?? null);
    const [found, setFound] = useState<{ file: number; configurations: VaultConfiguration[] } | null>(null);
    const [configuration, setConfiguration] = useState<string | null>(last?.configuration || null);
    const [solid, setSolid] = useState<VaultSolid | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    useEffect(() => {
        let current = true;
        vaultLink.files().then(
            (files) => current && setListed(files),
            (error: unknown) => current && setProblem(message(error)),
        );
        return () => {
            current = false;
        };
    }, []);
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
    const chosen = listed?.files.find((one) => one.id === picked); // none once the last one's gone
    const file = chosen?.id ?? null;
    // A file's configurations, then what it weighs in the one picked (at first, the last one's or the one it was saved in).
    useEffect(() => {
        if (file === null) {
            return;
        }
        let current = true;
        vaultLink
            .configurations(file)
            .catch((): VaultConfiguration[] => []) // the one it was saved in is read all the same
            .then((configurations) => {
                if (current) {
                    setFound({ file, configurations });
                }
            });
        return () => {
            current = false;
        };
    }, [file]);
    const configurations = found && found.file === file ? found.configurations : null;
    const saved = configurations?.find((one) => one.active)?.name ?? null;
    // The last one's configuration may be gone since: then, the one it was saved in.
    const wanted =
        configurations === null ? null : (configurations.find((one) => one.name === configuration)?.name ?? saved);
    useEffect(() => {
        if (file === null || configurations === null) {
            return;
        }
        let current = true;
        vaultLink.read(file, wanted).then(
            (read) => current && ("gone" in read ? setFailed(read.gone) : setSolid(read)),
            (error: unknown) => current && setFailed(message(error)),
        );
        return () => {
            current = false;
        };
    }, [file, configurations, wanted]);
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
            help={
                <MenuHelp
                    label="Link Vault file"
                    title="Linking a Vault file"
                    bullets={[
                        "Pulls mass (or volume) and matching material from a Vault CAD file.",
                        "Pick a configuration when the file has more than one.",
                        "New Vault versions ring the node's dot for Refresh; edits here never modify Vault.",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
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
                    chosen={file === null ? null : String(file)}
                    top="Vault"
                    findLabel="Find a file"
                    empty="No parts, assemblies, or 3D files in it"
                    problem={problem && `Vault's files couldn't be listed: ${problem}`}
                    openAtFirst={last === null}
                    onPick={(key) => {
                        if (Number(key) !== picked) {
                            again();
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
                        value={wanted ?? ""}
                        onChange={(event) => {
                            again();
                            setConfiguration(event.target.value || null);
                        }}
                    >
                        {saved === null && <option value="">As it was saved</option>}
                        {configurations.map((one) => (
                            <option key={one.name} value={one.name}>
                                {one.name}
                                {one.active ? " (as saved)" : ""}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {file !== null && !solid && !failed && (
                <p className="muted" role="status">
                    Reading it…
                </p>
            )}
            {failed && <Notice tone="error">It couldn&apos;t be read: {failed}.</Notice>}
            {solid && <Preview solid={solid} materials={materials} units={units} />}
        </Dialog>
    );
}

/** All a dot says of its link, on hover: how it stands, and what of the file wasn't taken, or was estimated. */
function saidOf(link: VaultLinkOf, fresh: FreshVault | undefined, state: LinkState): string {
    const size = link.taken.mass !== undefined ? "mass" : link.taken.volume !== undefined ? "volume" : null;
    return [
        vaultLook(state).said,
        fresh && "gone" in fresh && fresh.gone,
        fresh && "problem" in fresh && `It couldn't be read now: ${fresh.problem}`,
        link.estimated &&
            size &&
            `Its ${size} is Vault's estimate from its 3D shape, as SolidWorks gave none${size === "mass" ? ": a mass typed over in SolidWorks isn't in it" : ""}`,
        link.said,
        noMaterial(link),
    ]
        .filter(Boolean)
        .map((one) => `${one}.`)
        .join("\n");
}

/** The inspector's line on a solid's Vault file: which it's linked to, and putting it back, or letting it go.
 * Linking one is done from the Vault mark inside Material or Mass. How the link stands is its dot's to say, and what
 * the file didn't give, the fields' left red: the rest is said on hover. */
export function VaultLinkField({
    link,
    fresh,
    state,
    readOnly,
    onRevert,
    onUnlink,
    onAddMaterial,
}: {
    link: VaultLinkOf | null;
    fresh: FreshVault | undefined;
    state: LinkState | null;
    readOnly: boolean;
    onRevert: () => void;
    onUnlink: () => void;
    onAddMaterial: (() => void) | null; // null: there's none to add
}) {
    if (!link || !state) {
        return null;
    }
    const { look } = vaultLook(state);
    const name = fresh && "file" in fresh ? fresh.name : link.name;
    return (
        <div className="ff-vault">
            <div className={`ff-piper-link ff-piper-link-${look}`} title={saidOf(link, fresh, state)}>
                <span className={`ff-link-dot ff-link-${look}`} aria-hidden="true" />
                <a
                    className="ff-vault-mark-link"
                    href={filePage(link.file)}
                    target="_blank"
                    rel="noreferrer"
                    title={`Open ${name} in Vault`}
                    aria-label={`Open ${name} in Vault`}
                >
                    {vaultLink.mark(15)}
                </a>
                <span className="ff-small">
                    From Vault&apos;s{" "}
                    <a href={filePage(link.file)} target="_blank" rel="noreferrer">
                        <strong>{name}</strong>
                    </a>{" "}
                    v{link.version}
                    {link.configuration && `, ${link.configuration}`}
                </span>
            </div>
            <div className="ff-vault-actions">
                {(state.edited || state.changed) && (
                    <button type="button" className="button-small" disabled={readOnly} onClick={onRevert}>
                        {state.edited ? "Revert to link" : "Refresh"}
                    </button>
                )}
                {noMaterial(link) && onAddMaterial && (
                    <button
                        type="button"
                        className="button-small"
                        disabled={readOnly}
                        title="FullFlow doesn't have it: add it to the team's materials (User-defined), its name and density filled in"
                        onClick={onAddMaterial}
                    >
                        Add {link.material} to User-defined…
                    </button>
                )}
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

/** A Vault file a network's solids are linked to, in a configuration, for Import to list. */
export interface LinkedFile {
    key: string; // solidLinks.fileKey
    link: VaultLinkOf;
    counts: LinkCounts;
}

/** Import's Vault files, each to open, refresh, or unlink. Two configurations of one file are told apart by name. */
export function vaultRows({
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
}): ImportRow[] {
    return files.map(({ key, link, counts }) => {
        const now = fresh.get(key);
        const name = now && "file" in now ? now.name : link.name;
        const twice = files.some((one) => one.key !== key && one.link.file === link.file);
        return {
            key: `vault:${key}`,
            name: twice ? `${name} (${link.configuration})` : name,
            counts,
            said:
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
                            .join(" · "),
            actions: [
                {
                    label: "Open in Vault",
                    title: "Its page in Vault, in a new tab",
                    act: () => window.open(filePage(link.file), "_blank", "noopener"),
                },
                {
                    label: "Refresh",
                    title: "Take Vault's changes into the solids not changed here",
                    disabled: readOnly || counts.changed === 0,
                    act: () => onRefresh(key),
                },
                {
                    label: "Unlink",
                    title: "Let it go: its solids stay as they are, no longer linked to it",
                    disabled: readOnly,
                    act: () => onUnlink(key),
                },
            ],
        };
    });
}
