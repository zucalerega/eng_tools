import { useEffect, useState } from "react";
import { Dialog, Notice } from "../components";
import { MenuHelp } from "../MenuHelp";
import { fullflow, type ExampleInfo, type NetworkDetail } from "./api";
import { yorg } from "./inputs";

// New network: empty, or an example to learn from or change (server: fullflow/examples.py), with its description, a
// finished run in its history, and, where it has them, a sweep and a made-up test to fit it to. What those runs gave over
// time are tests in Yorg, as any run's are: the first time anyone makes an example, they're added to a folder there, which
// every network made from one uses from then on.

export const EXAMPLES_FOLDER = "FullFlow examples";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The Yorg folder the examples' runs are in, made if it isn't there. */
async function examplesFolder(): Promise<number> {
    const found = (await yorg.folders()).find((one) => one.parent_id === null && one.name === EXAMPLES_FOLDER);
    return (found ?? (await yorg.addFolder(EXAMPLES_FOLDER, null))).id;
}

/** A network made from an example, its tests in Yorg found there, or added. */
export async function networkFrom(example: ExampleInfo, name: string, folder: number | null): Promise<NetworkDetail> {
    const tests: Record<string, number> = {};
    let yorgFolder: number | null = null;
    if (example.files.length > 0) {
        const inYorg = await examplesFolder();
        const there = (await yorg.tests()).filter(
            (one) => one.folder_id === inYorg && !one.deleted_at && one.status !== "failed",
        );
        for (const { file, name: test } of example.files) {
            const found =
                there.find((one) => one.name === test) ??
                (await yorg.upload(await fullflow.exampleFile(example.key, file), test, inYorg));
            tests[file] = found.id;
        }
        yorgFolder = inYorg;
    }
    return fullflow.createExample(example.key, { name, folder_id: folder, yorg_folder_id: yorgFolder, tests });
}

export function NewNetworkDialog({
    title,
    folder,
    onDone,
    onCancel,
}: {
    title: string;
    folder: number | null; // the folder it's made in (null: the top)
    onDone: (made: NetworkDetail) => void;
    onCancel: () => void;
}) {
    const [examples, setExamples] = useState<ExampleInfo[]>([]);
    const [start, setStart] = useState<ExampleInfo | null>(null); // null: empty
    const [typed, setTyped] = useState<string | null>(null); // null: nothing yet, so it's called what the example is
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const name = typed ?? start?.name ?? "";
    useEffect(() => {
        fullflow.examples().then(setExamples, (error: unknown) => setProblem(message(error)));
    }, []);

    function choose(example: ExampleInfo | null) {
        setStart(example);
        setTyped((now) => (now?.trim() ? now : null));
    }

    async function make() {
        setBusy(true);
        setProblem(null);
        try {
            const called = name.trim();
            onDone(
                start
                    ? await networkFrom(start, called, folder)
                    : await fullflow.create({ name: called, folder_id: folder }),
            );
        } catch (error) {
            setProblem(message(error));
            setBusy(false);
        }
    }

    return (
        <Dialog
            title={title}
            confirm="Make it"
            busy={busy}
            disabled={!name.trim()}
            onConfirm={() => void make()}
            onCancel={onCancel}
            help={
                <MenuHelp
                    label="New network"
                    title="Starting a network"
                    bullets={[
                        "New to FullFlow? Pick one of the six built-in example networks under Start with.",
                        "Each example comes with its own units, description, and a finished run in History.",
                        "Simple blowdown also includes a finished sweep and a test dataset for Fit to Data.",
                        "Start empty to draw a fluid or thermal network from scratch (or import from Piper).",
                    ]}
                    moreTo="/fullflow/help"
                />
            }
        >
            <label className="field">
                Name
                <input autoFocus value={name} maxLength={200} onChange={(event) => setTyped(event.target.value)} />
            </label>
            <fieldset className="ff-start">
                <legend>Start with</legend>
                <label className="check">
                    <input type="radio" name="start" checked={start === null} onChange={() => choose(null)} />
                    An empty network
                </label>
                {examples.map((one) => (
                    <label key={one.key} className="check">
                        <input
                            type="radio"
                            name="start"
                            checked={start?.key === one.key}
                            onChange={() => choose(one)}
                        />
                        <span>
                            <strong>{one.name}:</strong> {one.label}
                        </span>
                    </label>
                ))}
            </fieldset>
            {start && start.files.length > 0 && (
                <p className="muted">
                    It comes with a finished run, in Yorg&apos;s {EXAMPLES_FOLDER} folder. Runs you make of it go there
                    too: Export &gt; Set Yorg path puts them elsewhere.
                </p>
            )}
            {problem && <Notice tone="error">{problem}</Notice>}
        </Dialog>
    );
}
