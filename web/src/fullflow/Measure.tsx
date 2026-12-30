import { useEffect, useMemo, useState } from "react";
import { Dialog } from "../components";
import { MenuHelp } from "../MenuHelp";
import { ItemPicker, pathFolders } from "../FolderBrowser";
import { vaultLink, type VaultConfiguration, type VaultFileInfo } from "../vaultLink";
import { changedSince, useMeasurable, type MeasuredField, type Versions } from "./caliper";
import type { FromCaliper } from "./network";

// Taking a measurement from Caliper for a field: the small Vault mark at the end of one that can be measured, while it's
// typed in (fullflow.css hides it otherwise); the dialog that picks which file to measure, the last one measured to
// start with; and the dot of a value that was: blue, or gray once its file has changed.

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The Vault mark at the end of a field. Pressing it leaves the field in use, so the mark is still there to click. */
export function MeasureButton({ field, onOpen }: { field: MeasuredField; onOpen?: () => void }) {
    const measurable = useMeasurable();
    if (!measurable?.can(field.key, field.quantity)) {
        return null;
    }
    return (
        <button
            type="button"
            className="ff-measure"
            title="Take a measurement from Caliper"
            aria-label={`${field.label}: take a measurement from Caliper`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
                onOpen?.();
                measurable.measure(field);
            }}
        >
            {vaultLink.mark(17)}
        </button>
    );
}

/** The dot of a value measured in Caliper. */
export function CaliperDot({ from, versions }: { from: FromCaliper; versions: Versions | null }) {
    const changed = changedSince(from, versions);
    const said = [
        `Measured in Caliper: ${from.what}`,
        `${from.name} v${from.version}${from.configuration && `, ${from.configuration}`}`,
        from.about && "Not exact: worked out from the 3D view's flat facets",
        changed && "Its file has changed in Vault since: measure it again to update it",
    ];
    return (
        <span
            className={`ff-link-dot ff-value-dot ff-link-${changed ? "edited" : "linked"}`}
            role="img"
            aria-label={changed ? "Measured in Caliper, on a file changed since" : "Measured in Caliper"}
            title={said.filter(Boolean).join("\n")}
        />
    );
}

/** A file, in a configuration, to measure on. */
export interface MeasuredOn {
    file: number;
    configuration: string | null; // null: the one it was saved in
}

/** Which Vault file to measure on, before Caliper opens beside the network. */
export function MeasureDialog({
    field,
    last,
    onMeasure,
    onCancel,
}: {
    field: string; // "Edge 1's area"
    last: MeasuredOn | null; // what was measured last, picked to start with
    onMeasure: (on: MeasuredOn) => void;
    onCancel: () => void;
}) {
    const [listed, setListed] = useState<{ folders: string[]; files: VaultFileInfo[] } | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [picked, setPicked] = useState<number | null>(last?.file ?? null);
    const [found, setFound] = useState<{ file: number; configurations: VaultConfiguration[] } | null>(null);
    const [configuration, setConfiguration] = useState<string | null>(last?.configuration || null);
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
    useEffect(() => {
        if (file === null) {
            return;
        }
        let current = true;
        vaultLink
            .configurations(file)
            .catch((): VaultConfiguration[] => []) // the one it was saved in opens all the same
            .then((configurations) => current && setFound({ file, configurations }));
        return () => {
            current = false;
        };
    }, [file]);
    const configurations = found && found.file === file ? found.configurations : [];
    // The last one's configuration may be gone since: then, the one it was saved in.
    const wanted = configurations.find((one) => one.name === configuration)?.name ?? null;
    const saved = configurations.find((one) => one.active)?.name;
    return (
        <Dialog
            title="Take a measurement from Caliper"
            confirm="Measure"
            disabled={file === null || found?.file !== file}
            onConfirm={() => file !== null && onMeasure({ file, configuration: wanted })}
            onCancel={onCancel}
            help={
                <MenuHelp
                    label="Measure in Caliper"
                    title="Measure from Caliper"
                    bullets={[
                        "Opens the chosen Vault file beside this network in Caliper.",
                        "Click faces/features to measure length, diameter, area, or enclosed volume.",
                        "Click a reading to fill the field (one-time copy; dot grays if the file updates).",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <p className="muted">For {field}: pick a file, then measure it beside the network.</p>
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
                            setPicked(Number(key));
                            setConfiguration(null);
                        }
                    }}
                />
            </div>
            {configurations.length > 1 && (
                <label className="field">
                    <span>Configuration</span>
                    <select
                        value={wanted ?? saved ?? ""}
                        onChange={(event) => setConfiguration(event.target.value || null)}
                    >
                        {saved === undefined && <option value="">As it was saved</option>}
                        {configurations.map((one) => (
                            <option key={one.name} value={one.name}>
                                {one.name}
                                {one.active ? " (as saved)" : ""}
                            </option>
                        ))}
                    </select>
                </label>
            )}
        </Dialog>
    );
}
