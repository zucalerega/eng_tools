import { useEffect, useMemo, useState } from "react";
import { ItemPicker, pathFolders } from "../FolderBrowser";
import { vaultLink, type VaultConfiguration, type VaultFileInfo } from "../vaultLink";

// Picking the part an analysis is of, from Vault (vaultLink.ts), and which of its configurations.

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface PartPick {
    file: number;
    name: string;
    path: string;
    configuration: string | null; // null: the one it was saved in
}

// An assembly isn't one part, and an STL file has no faces to put a load on.
const isPart = (name: string) => !/\.(sldasm|stl)$/i.test(name);

export function PartPicker({ picked, onPick }: { picked: PartPick | null; onPick: (part: PartPick) => void }) {
    const [vault, setVault] = useState<{ folders: string[]; files: VaultFileInfo[] } | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [configurations, setConfigurations] = useState<VaultConfiguration[]>([]);
    useEffect(() => {
        vaultLink.files().then(setVault, (error: unknown) => setProblem(message(error)));
    }, []);
    const file = picked?.file;
    useEffect(() => {
        let current = true;
        setConfigurations([]);
        if (file !== undefined) {
            // A part whose list can't be read is analyzed as it was saved.
            vaultLink.configurations(file).then(
                (found) => current && setConfigurations(found),
                () => undefined,
            );
        }
        return () => {
            current = false;
        };
    }, [file]);
    const folders = useMemo(() => (vault ? pathFolders(vault.folders) : null), [vault]);
    const keys = new Map((folders ?? []).map((one) => [one.key.toLowerCase(), one.key]));
    const files = vault?.files.filter((one) => isPart(one.name)) ?? null;
    return (
        <>
            <div className="field">
                <span>Part</span>
                <ItemPicker
                    label="Vault part"
                    button={picked ? picked.name : "Choose a part or a STEP file"}
                    buttonLabel={`Part: ${picked ? picked.name : "none yet"}`}
                    folders={folders}
                    items={
                        files &&
                        files.map((one) => ({
                            key: String(one.id),
                            name: one.name,
                            folder: keys.get(one.folder.toLowerCase()) ?? null,
                            ...(one.title ? { note: one.title } : {}),
                        }))
                    }
                    chosen={picked ? String(picked.file) : null}
                    top="Vault"
                    findLabel="Find a part"
                    empty="No parts or STEP files in it"
                    problem={problem && `Vault's files couldn't be listed: ${problem}`}
                    onPick={(key) => {
                        const one = files!.find((each) => String(each.id) === key)!;
                        const path = one.folder ? `${one.folder}/${one.name}` : one.name;
                        onPick({ file: one.id, name: one.name, path, configuration: null });
                    }}
                />
            </div>
            {picked && configurations.length > 1 && (
                <label className="field">
                    <span>Configuration</span>
                    <select
                        value={picked.configuration ?? configurations.find((one) => one.active)?.name ?? ""}
                        onChange={(event) => onPick({ ...picked, configuration: event.target.value })}
                    >
                        {configurations.map((one) => (
                            <option key={one.name}>{one.name}</option>
                        ))}
                    </select>
                </label>
            )}
        </>
    );
}
