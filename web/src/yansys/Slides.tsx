import { useEffect, useState } from "react";
import { Dialog, Notice, Time } from "../components";
import { useSession } from "../session";
import { yansys, type TemplateInfo } from "./api";
import type { Shape } from "./fea/shape";
import { message } from "./PartPicker";
import { pictures } from "./pictures";
import { assumedOf, type Study } from "./resolve";
import { writeDeck, type Picture } from "./slides/deck";
import { reviewSlides, type Shots } from "./slides/review";
import { isContent, isTitle, readTemplate, templateFrom, type Template } from "./slides/template";
import type { Solved } from "./ViewPane";

// Making an analysis review: the analysis as slides on the team's template, to edit in PowerPoint. It's all made here,
// in the browser, which has the analysis worked out, and its pictures.

const KEPT = "yansys.slides"; // the layouts picked last

/** A picture as a slide's: cut to what's drawn, on clear, so it's as big as it can be on any background. */
async function pictureOf(url: string, alt: string): Promise<Picture> {
    const drawn = await createImageBitmap(await (await fetch(url)).blob());
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [drawn.width, drawn.height];
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(drawn, 0, 0);
    const { data } = context.getImageData(0, 0, drawn.width, drawn.height);
    let [left, top, right, bottom] = [drawn.width, drawn.height, 0, 0];
    for (let y = 0; y < drawn.height; y++)
        for (let x = 0; x < drawn.width; x++)
            if (data[4 * (y * drawn.width + x) + 3]) {
                [left, right] = [Math.min(left, x), Math.max(right, x + 1)];
                [top, bottom] = [Math.min(top, y), Math.max(bottom, y + 1)];
            }
    if (right <= left) [left, top, right, bottom] = [0, 0, drawn.width, drawn.height];
    [canvas.width, canvas.height] = [right - left, bottom - top];
    context.drawImage(drawn, -left, -top);
    const blob = await new Promise<Blob>((made, failed) =>
        canvas.toBlob((one) => (one ? made(one) : failed(new Error("The picture couldn't be made"))), "image/png"),
    );
    return {
        kind: "picture",
        data: new Uint8Array(await blob.arrayBuffer()),
        width: canvas.width,
        height: canvas.height,
        alt,
    };
}

async function shotsOf(study: Study, piece: Shape | null, solved: ReadonlyMap<string, Solved>): Promise<Shots> {
    const drawn = piece && pictures(study, piece, solved, [1500, 1000]);
    const cases: Shots["cases"] = new Map();
    if (!drawn) return { part: null, setup: null, cases };
    for (const { one, url, shown } of drawn.cases)
        cases.set(one.id, {
            shown,
            picture: await pictureOf(url, `${one.name}, solved: the part, colored by its result`),
        });
    return {
        part: await pictureOf(drawn.part.url, "The part"),
        setup: await pictureOf(drawn.setup.url, "The part, with its supports in blue and its loads in red"),
        cases,
    };
}

function kept(): { title?: string; content?: string } {
    try {
        return (JSON.parse(localStorage.getItem(KEPT) ?? "{}") ?? {}) as { title?: string; content?: string };
    } catch {
        return {};
    }
}

/** The layouts a review's made on: the ones picked last, where this template has them; else its first of each. */
function pickOf(template: Template): { title: string; content: string } {
    const last = kept();
    const find = (all: Template["layouts"], name?: string) =>
        (all.find((one) => one.name === name) ?? all[0])?.path ?? "";
    const contents = template.layouts.filter(isContent);
    const titles = template.layouts.filter(isTitle);
    return { title: find(titles.length ? titles : contents, last.title), content: find(contents, last.content) };
}

export function SlidesDialog({
    study,
    name,
    shape,
    piece,
    solved,
    missing,
    onClose,
}: {
    study: Study;
    name: string;
    shape: Shape | null;
    piece: Shape | null; // what's solved of it
    solved: ReadonlyMap<string, Solved>;
    missing: string[]; // load cases that aren't solved, or were solved before this page opened, so have no picture
    onClose: () => void;
}) {
    const { me } = useSession();
    const [title, setTitle] = useState(name);
    const [under, setUnder] = useState(
        () =>
            `Analysis review\nRE: ${me?.name ?? ""}\nPresented: ${new Date().toLocaleDateString("en-US", { dateStyle: "medium" })}`,
    );
    const [info, setInfo] = useState<TemplateInfo | null>(null);
    const [template, setTemplate] = useState<Template | null>(null);
    const [picked, setPicked] = useState({ title: "", content: "" });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);

    const use = async (found: TemplateInfo | null) => {
        const read = await readTemplate(found && new Blob([await yansys.templateFile()]));
        setInfo(found);
        setTemplate(read);
        setPicked(pickOf(read));
    };
    useEffect(() => {
        yansys
            .template()
            .then(use)
            .catch((error: unknown) => setProblem(message(error)));
    }, []);
    const doing = async (what: () => Promise<void>) => {
        setBusy(true);
        setProblem(null);
        try {
            await what();
        } catch (error) {
            setProblem(message(error));
        } finally {
            setBusy(false);
        }
    };
    const upload = (file: File) =>
        doing(async () => {
            const made = await templateFrom(file, file.name);
            await use(await yansys.setTemplate(file.name, new Uint8Array(await made.arrayBuffer())));
        });
    const make = () =>
        doing(async () => {
            if (!template) return;
            const on = (path: string) => template.layouts.find((one) => one.path === path)!;
            const [first, rest] = [on(picked.title), on(picked.content)];
            const lines = under.split("\n").filter((line) => line.trim());
            const slides = reviewSlides(
                study,
                shape,
                await shotsOf(study, piece, solved),
                assumedOf(study.model, piece),
            );
            const made = await writeDeck(
                template,
                { title: title.trim() || name, lines, slides },
                { title: first, content: rest },
                { author: me?.name ?? "", at: new Date() },
            );
            localStorage.setItem(KEPT, JSON.stringify({ title: first.name, content: rest.name }));
            download(made, `${(title.trim() || name).replace(/[\\/:*?"<>|]/g, "-")}.pptx`);
            onClose();
        });

    const choice = (label: string, which: "title" | "content", all: Template["layouts"]) => (
        <label className="yy-field">
            <span className="yy-label">{label}</span>
            <select
                aria-label={label}
                value={picked[which]}
                onChange={(event) => setPicked({ ...picked, [which]: event.target.value })}
            >
                {all.map((one) => (
                    <option key={one.path} value={one.path}>
                        {one.name}
                    </option>
                ))}
            </select>
        </label>
    );
    const contents = template?.layouts.filter(isContent) ?? [];
    const titles = template?.layouts.filter(isTitle) ?? [];
    return (
        <Dialog
            title="Make slides"
            confirm="Make slides"
            onConfirm={() => void make()}
            onCancel={onClose}
            busy={busy}
            disabled={!template}
            tall
        >
            <div className="yy-slides">
                <p className="muted">
                    An analysis review, as a PowerPoint file to finish there: the requirements, the setup, each load
                    case, the hand calculations, the margins, and what&apos;s still open.
                </p>
                {problem && <Notice tone="error">{problem}</Notice>}
                {missing.length > 0 && (
                    <Notice tone="warning">
                        {missing.join(", ")} {missing.length === 1 ? "has" : "have"} no picture to show: close this,
                        pick Solve all, and then make the slides.
                    </Notice>
                )}
                <label className="yy-field">
                    <span className="yy-label">Title</span>
                    <input value={title} onChange={(event) => setTitle(event.target.value)} />
                </label>
                <label className="yy-field">
                    <span className="yy-label">Subtitle</span>
                    <textarea rows={3} value={under} onChange={(event) => setUnder(event.target.value)} />
                </label>
                {template && titles.length > 1 && choice("Title slide", "title", titles)}
                {template && contents.length > 1 && choice("Slides", "content", contents)}
                <div className="yy-template">
                    <p className="yy-under">
                        {info ? (
                            <>
                                On the team&apos;s template, {info.name}, set <Time at={info.updated_at} />
                                {info.updated_by && ` by ${info.updated_by.name}`}.
                            </>
                        ) : (
                            "On plain slides: the team hasn't set a template."
                        )}
                    </p>
                    {me?.is_admin && (
                        <div className="yy-actions">
                            <label className="button button-small">
                                {info ? "Change the template" : "Set the team's template"}
                                <input
                                    type="file"
                                    hidden
                                    accept=".pptx,.potx"
                                    disabled={busy}
                                    onChange={(event) => {
                                        const file = event.target.files?.[0];
                                        event.target.value = "";
                                        if (file) void upload(file);
                                    }}
                                />
                            </label>
                            {info && (
                                <button
                                    type="button"
                                    className="button-small"
                                    disabled={busy}
                                    onClick={() => void doing(() => yansys.removeTemplate().then(() => use(null)))}
                                >
                                    Use plain slides
                                </button>
                            )}
                            <p className="yy-under">
                                Any PowerPoint file in the team&apos;s style: only its layouts, colors, and fonts are
                                kept, not its slides.
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </Dialog>
    );
}

function download(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
