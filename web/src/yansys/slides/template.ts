// A PowerPoint template: any .pptx or .potx, for its slide master, layouts, theme, and fonts. What's in it besides
// (its slides, notes, comments, who wrote it) is taken out before it's kept, so a template can be made of a review that
// was already given, without that review going along.

import { readZip, writeZip } from "../../zip";
import { plainTemplate } from "./plain";

export class TemplateError extends Error {}

export type Parts = Map<string, Uint8Array<ArrayBuffer>>;

export interface Box {
    x: number; // inches
    y: number;
    w: number;
    h: number;
}

export interface Layout {
    path: string;
    name: string;
    title: "title" | "ctrTitle" | null; // its title's kind
    under: number | null; // the subtitle, or the line under the title: its placeholder's number
    body: { index: number; box: Box } | null; // where a slide's content goes
    number: { index: number } | null; // the slide's number
    ink: string; // its words' color, as XML
    background: "light" | "dark";
}

export interface Template {
    parts: Parts;
    width: number;
    height: number;
    layouts: Layout[];
}

const NS = {
    a: "http://schemas.openxmlformats.org/drawingml/2006/main",
    p: "http://schemas.openxmlformats.org/presentationml/2006/main",
    r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    rels: "http://schemas.openxmlformats.org/package/2006/relationships",
    types: "http://schemas.openxmlformats.org/package/2006/content-types",
};
const EMU = 914400;
const PRESENTATION = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
/** What a kept part may lead to; everything else (slides, comments, authors, changes, macros...) stays behind. */
const KEPT = [
    "slideMaster",
    "slideLayout",
    "notesMaster",
    "handoutMaster",
    "theme",
    "themeOverride",
    "image",
    "font",
    "presProps",
    "viewProps",
    "tableStyles",
    "hyperlink",
];

const decode = (data: Uint8Array | undefined) => new TextDecoder().decode(data);
export const encode = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;

function parse(parts: Parts, path: string): Document {
    const found = parts.get(path);
    const made = found && new DOMParser().parseFromString(decode(found), "application/xml");
    if (!made || made.querySelector("parsererror"))
        throw new TemplateError(
            "This isn't a PowerPoint file Yansys can read: save it again in PowerPoint, as a .pptx",
        );
    return made;
}

const write = (made: Document) => {
    const text = new XMLSerializer().serializeToString(made);
    return encode(text.startsWith("<?xml") ? text : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${text}`);
};

export const relsOf = (path: string) => path.replace(/([^/]*)$/, "_rels/$1.rels");

/** Where a relationship's target is, from the part it's in. */
function targetOf(path: string, target: string): string {
    if (target.startsWith("/")) return target.slice(1);
    const at = path.split("/").slice(0, -1);
    for (const step of target.split("/")) {
        if (step === "..") at.pop();
        else if (step !== ".") at.push(step);
    }
    return at.join("/");
}

interface Rel {
    id: string;
    kind: string; // its type's last word: "slideLayout"
    target: string;
    outside: boolean;
}

function relationships(parts: Parts, path: string): Rel[] {
    if (!parts.has(relsOf(path))) return [];
    return [...parse(parts, relsOf(path)).getElementsByTagNameNS(NS.rels, "Relationship")].map((one) => {
        const outside = one.getAttribute("TargetMode") === "External";
        const target = one.getAttribute("Target") ?? "";
        return {
            id: one.getAttribute("Id") ?? "",
            kind: (one.getAttribute("Type") ?? "").split("/").pop()!,
            target: outside ? target : targetOf(path, target),
            outside,
        };
    });
}

async function open(file: Blob, name: string): Promise<Parts> {
    let entries;
    try {
        ({ entries } = await readZip(file, name));
    } catch {
        throw new TemplateError(`${name} isn't a PowerPoint file: pick a .pptx, or a .potx`);
    }
    const parts: Parts = new Map();
    for (const one of entries) parts.set(one.path.replace(/^\//, ""), await one.read());
    return parts;
}

/** The template in a PowerPoint file, and nothing else that's in it. */
export async function templateFrom(file: Blob, name: string): Promise<Blob> {
    const all = await open(file, name);
    const main = relationships(all, "").find((one) => one.kind === "officeDocument")?.target;
    if (!main || !main.startsWith("ppt/"))
        throw new TemplateError(`${name} isn't a PowerPoint file: pick a .pptx, or a .potx`);
    const kept: Parts = new Map();
    const visit = (path: string) => {
        if (kept.has(path) || !all.has(path)) return;
        kept.set(path, all.get(path)!);
        if (!all.has(relsOf(path))) return;
        const rels = parse(all, relsOf(path));
        for (const one of [...rels.getElementsByTagNameNS(NS.rels, "Relationship")]) {
            const kind = (one.getAttribute("Type") ?? "").split("/").pop()!;
            const outside = one.getAttribute("TargetMode") === "External";
            if (!KEPT.includes(kind)) one.remove();
            else if (!outside) visit(targetOf(path, one.getAttribute("Target") ?? ""));
        }
        kept.set(relsOf(path), write(rels));
    };
    visit(main);

    const shown = parse(kept, main);
    // Its slides, the shows and sections made of them, and whatever else an extension keeps of them.
    for (const gone of ["sldIdLst", "custShowLst", "custDataLst", "extLst", "modifyVerifier"])
        for (const one of [...shown.documentElement.children])
            if (one.namespaceURI === NS.p && one.localName === gone) one.remove();
    kept.set(main, write(shown));

    const types = parse(all, "[Content_Types].xml");
    for (const one of [...types.getElementsByTagNameNS(NS.types, "Override")]) {
        const path = (one.getAttribute("PartName") ?? "").slice(1);
        if (!kept.has(path)) one.remove();
        else if (path === main) one.setAttribute("ContentType", PRESENTATION); // a .potx says it's a template
    }
    const start = `<Relationships xmlns="${NS.rels}"><Relationship Id="rId1" Type="${NS.r}/officeDocument" Target="${main}"/></Relationships>`;
    const made: Parts = new Map([
        ["[Content_Types].xml", write(types)],
        ["_rels/.rels", encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${start}`)],
        ...kept,
    ]);
    if (!layoutsOf(made).some(isContent))
        throw new TemplateError(`${name} has no layout with a title and a place for content, which the slides need`);
    return writeZip(made);
}

/** A layout for the slides themselves: a title, and somewhere for what's under it. */
export const isContent = (layout: Layout) => layout.title === "title" && layout.body !== null;
export const isTitle = (layout: Layout) => layout.title === "ctrTitle";

/** A kept template, read; null: the plain one. */
export async function readTemplate(file: Blob | null): Promise<Template> {
    const parts = file ? await open(file, "The template") : plainTemplate();
    const size = parse(parts, presentationOf(parts)).getElementsByTagNameNS(NS.p, "sldSz")[0];
    return {
        parts,
        width: Number(size?.getAttribute("cx") ?? 12192000) / EMU,
        height: Number(size?.getAttribute("cy") ?? 6858000) / EMU,
        layouts: layoutsOf(parts),
    };
}

export const presentationOf = (parts: Parts): string =>
    relationships(parts, "").find((one) => one.kind === "officeDocument")!.target;

function boxOf(shape: Element | undefined): Box | null {
    const place = shape?.getElementsByTagNameNS(NS.a, "xfrm")[0];
    const [off, ext] = ["off", "ext"].map((name) => place?.getElementsByTagNameNS(NS.a, name)[0]);
    if (!off || !ext) return null;
    const [x, y, w, h] = [
        off.getAttribute("x"),
        off.getAttribute("y"),
        ext.getAttribute("cx"),
        ext.getAttribute("cy"),
    ].map((value) => Number(value) / EMU) as [number, number, number, number];
    return { x, y, w, h };
}

const childOf = (of: Element | undefined | null, ...names: string[]): Element | undefined =>
    names.reduce<Element | undefined>(
        (at, name) => at && [...at.children].find((one) => one.localName === name),
        of ?? undefined,
    );

/** The color its first level of words is given, if it's given one. */
const inkOf = (shape: Element | undefined) =>
    childOf(shape, "txBody", "lstStyle", "lvl1pPr", "defRPr", "solidFill")?.firstElementChild ?? undefined;

const placeholders = (of: Document) =>
    [...of.getElementsByTagNameNS(NS.p, "sp")].flatMap((shape) => {
        const its = shape.getElementsByTagNameNS(NS.p, "ph")[0];
        return its
            ? [{ shape, type: its.getAttribute("type") ?? "obj", index: Number(its.getAttribute("idx") ?? 0) }]
            : [];
    });

function layoutsOf(parts: Parts): Layout[] {
    const main = presentationOf(parts);
    const masters = relationships(parts, main).filter((one) => one.kind === "slideMaster");
    return masters.flatMap(({ target: master }) => {
        const whole = parse(parts, master);
        const its = placeholders(whole);
        const rels = new Map(relationships(parts, master).map((one) => [one.id, one.target]));
        const order = [...whole.getElementsByTagNameNS(NS.p, "sldLayoutId")].map((one) =>
            rels.get(one.getAttributeNS(NS.r, "id") ?? ""),
        );
        return order.flatMap((path) => (path && parts.has(path) ? [layoutOf(parts, path, its)] : []));
    });
}

function layoutOf(parts: Parts, path: string, master: ReturnType<typeof placeholders>): Layout {
    const made = parse(parts, path);
    const all = placeholders(made);
    const title = all.find((one) => one.type === "title" || one.type === "ctrTitle");
    const place = (one: (typeof all)[number]) =>
        boxOf(one.shape) ?? boxOf(master.find((each) => each.type === (one.type === "obj" ? "body" : one.type))?.shape);
    const bodies = all
        .filter((one) => one.type === "obj" || one.type === "body")
        .flatMap((one) => {
            const box = place(one);
            return box ? [{ ...one, box }] : [];
        });
    const body = bodies.filter((one) => one.box.h > 1.5).sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0];
    const under =
        all.find((one) => one.type === "subTitle") ??
        bodies.find((one) => one !== body && one.box.h < 1 && one.type === "body");
    const number = all.find((one) => one.type === "sldNum");
    const ink = inkOf(body?.shape) ?? inkOf(title?.shape);
    const text = ink ? new XMLSerializer().serializeToString(ink) : '<a:schemeClr val="tx1"/>';
    return {
        path,
        name: childOf(made.documentElement, "cSld")?.getAttribute("name") || path.split("/").pop()!,
        title: (title?.type as Layout["title"]) ?? null,
        under: under?.index ?? null,
        body: body ? { index: body.index, box: body.box } : null,
        number: number ? { index: number.index } : null,
        ink: text,
        // Light words are on a dark slide.
        background: /val="(bg1|lt1|bg2|lt2|FFFFFF)"/i.test(text) ? "dark" : "light",
    };
}
