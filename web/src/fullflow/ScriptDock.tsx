import { pythonLanguage } from "@codemirror/lang-python";
import { classHighlighter, highlightCode, tagHighlighter, tags } from "@lezer/highlight";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { PartKind } from "../systemModels";
import type { Network } from "./network";
import { anchorsOf } from "./measured";
import { download, runSeries, runsApi } from "./runs";

// The script dock, at the bottom of the editor (the header's Script button opens and closes it): the FullFlow script a
// run of the network runs on the server, as the server writes it, colored as an editor colors Python, with Copy and
// Download at its top right. It's written again a moment after each change. What's downloaded runs on its own: it has the
// server's own code in it, and the data it follows.

const WRITE_AFTER = 600; // ms after the last change

// Calls, which classHighlighter doesn't tell from other names.
const calls = tagHighlighter([
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], class: "tok-function" },
]);

/** Python, colored: each token in a span of its kind's class (tok-keyword, tok-string, ...), as fullflow.css colors. */
function colored(code: string): ReactNode[] {
    const out: ReactNode[] = [];
    const tree = pythonLanguage.parser.parse(code);
    highlightCode(
        code,
        tree,
        [classHighlighter, calls],
        (text, classes) => {
            out.push(
                classes ? (
                    <span key={out.length} className={classes}>
                        {text}
                    </span>
                ) : (
                    text
                ),
            );
        },
        () => out.push("\n"),
    );
    return out;
}

const fileOf = (name: string): string => `${name.replace(/[^\w.-]+/g, "_") || "network"}.py`;

/** The script of a network as a file that runs on its own, downloaded: Download's, and Export's. */
export async function downloadScript(
    network: Network,
    kinds: ReadonlyMap<string, PartKind>,
    name: string, // the network's
): Promise<void> {
    const series = await runSeries(network, kinds, true);
    const whole = await runsApi.script(network, series, anchorsOf(network, kinds), true);
    download(fileOf(name), whole.script, "text/x-python");
}

export function ScriptDock({
    network,
    kinds,
    name,
    onClose,
}: {
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    name: string; // the network's, for the file's name
    onClose: () => void;
}) {
    const [script, setScript] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [downloading, setDownloading] = useState(false);

    useEffect(() => {
        let current = true;
        const timer = setTimeout(() => {
            runSeries(network, kinds, false)
                .then((series) => runsApi.script(network, series, anchorsOf(network, kinds)))
                .then(
                    (found) => {
                        if (current) {
                            setScript(found.script);
                            setProblem(null);
                        }
                    },
                    (error: unknown) => current && setProblem(error instanceof Error ? error.message : String(error)),
                );
        }, WRITE_AFTER);
        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [network, kinds]);

    const shown = useMemo(() => (script === null ? null : colored(script)), [script]);
    const save = async () => {
        setDownloading(true);
        try {
            await downloadScript(network, kinds, name);
        } catch (error) {
            setProblem(error instanceof Error ? error.message : String(error));
        } finally {
            setDownloading(false);
        }
    };
    return (
        <section className="ff-dock" aria-label="Script">
            <header className="ff-dock-head">
                <h2 title="The FullFlow code a run of this network runs">Script</h2>
                {problem && script && <span className="muted ff-small">As it last could be written</span>}
                <span className="ff-dock-tools">
                    <button
                        type="button"
                        className="button-small"
                        title="What's shown here, which needs the site's own code to run: Download has it all"
                        disabled={script === null}
                        onClick={() =>
                            void navigator.clipboard.writeText(script ?? "").then(() => {
                                setCopied(true);
                                setTimeout(() => setCopied(false), 1500);
                            })
                        }
                    >
                        {copied ? "Copied" : "Copy"}
                    </button>
                    <button
                        type="button"
                        className="button-small"
                        title="A Python file that runs on its own, with its data in it: it needs only FullFlow installed"
                        disabled={script === null || downloading}
                        onClick={() => void save()}
                    >
                        {downloading ? "Downloading…" : "Download"}
                    </button>
                    <button type="button" className="button-small" aria-label="Close the script" onClick={onClose}>
                        ×
                    </button>
                </span>
            </header>
            {problem && <p className="ff-dock-problem">It can&apos;t be written as the network is: {problem}</p>}
            {shown === null ? (
                !problem && <p className="muted ff-small ff-dock-wait">Writing it…</p>
            ) : (
                <pre className="ff-code" aria-label={fileOf(name)} tabIndex={0}>
                    {shown}
                </pre>
            )}
        </section>
    );
}
