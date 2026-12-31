// Slides, laid out and written into a template as a .pptx. What goes on each (review.ts) is titles, bullets, tables,
// pictures, and equations, in one column or two; here is where they go, how much fits, and PowerPoint's XML for them.
// Everything's PowerPoint's own (its placeholders, tables, and equations), so what comes out can be edited like any deck.

import { writeZip } from "../../zip";
import type { Piece } from "../calc/typeset";
import { plain, sizeOf, toOmml } from "./omml";
import { encode, presentationOf, relsOf, type Box, type Layout, type Parts, type Template } from "./template";

export type Tone = "good" | "bad";
export interface Bullet {
    text: string;
    bold?: boolean; // a heading among them, without a bullet
    under?: boolean; // it's under the one before
    tone?: Tone;
}
export type Cell = string | { text: string; tone?: Tone; symbol?: Piece };
export interface Table {
    kind: "table";
    head: string[];
    rows: Cell[][];
    widths: number[]; // each column's share
    right?: number[]; // the columns of numbers
}
export interface Picture {
    kind: "picture";
    data: Uint8Array<ArrayBuffer>; // a PNG
    width: number; // pixels
    height: number;
    alt: string;
    caption?: string;
    legend?: { title: string; steps: { color: string; from: string }[]; low: string }; // highest first; color "RRGGBB"
}
export interface Equation {
    pieces: Piece[]; // "σ = F/A", "= 6 kN/118 mm²", "= 50.7 MPa"
    note?: string;
    error?: string;
}
export type Bullets = { kind: "bullets"; of: Bullet[] };
/** over: what's in the column above the bullets under it. */
export type Block =
    Bullets | Table | Picture | { kind: "equations"; of: Equation[] } | { kind: "stack"; over: Table; under: Bullets };
export interface Slide {
    title: string;
    question: string; // the line under the title: what the slide answers
    left: Block;
    right?: Block;
    share?: number; // the left's, of the width
}
export interface Deck {
    title: string;
    lines: string[]; // under it, on the title slide
    slides: Slide[];
}

const GAP = 0.3; // inches, between columns
const TABLE = 13; // points
const EQUATION = 18;
const NOTE = 12;
const BULLETS = [20, 18, 16, 14, 12]; // the largest that fits
const PADDING = 0.1;
const DEFAULT_STYLE = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"; // Medium Style 2 - Accent 1, in the theme's colors

const lines = (text: string, width: number, size: number): number => {
    const most = Math.max(1, Math.floor((width * 72) / (0.54 * size)));
    let [count, at] = [1, 0];
    for (const word of text.split(/\s+/)) {
        if (at && at + 1 + word.length > most) [count, at] = [count + 1, 0];
        count += Math.floor(Math.max(0, word.length - 1) / most);
        at += (at ? 1 : 0) + word.length;
    }
    return count;
};
const textOf = (cell: Cell) => (typeof cell === "string" ? cell : cell.symbol ? plain(cell.symbol) : cell.text);
const lineHeight = (size: number) => (1.2 * size) / 72;

const columnsOf = (table: Table, width: number) => {
    const whole = table.widths.reduce((sum, one) => sum + one, 0);
    return table.widths.map((one) => (width * one) / whole);
};
const rowHeight = (row: Cell[], columns: number[]) =>
    Math.max(...row.map((cell, i) => lines(textOf(cell), columns[i]! - 2 * PADDING, TABLE))) * lineHeight(TABLE) + 0.1;

const tableHeight = (table: Table, width: number) =>
    [table.head, ...table.rows].reduce((sum, one) => sum + rowHeight(one, columnsOf(table, width)), 0);

/** An equation's parts put on lines: beside each other while they fit. */
function rowsOf(one: Equation, width: number): { pieces: Piece[]; h: number }[] {
    const rows: { pieces: Piece[]; w: number; h: number }[] = [];
    for (const piece of one.pieces) {
        const size = sizeOf(piece);
        const [w, h] = [(size.w * EQUATION) / 72, (size.h * EQUATION) / 72 + 0.06];
        const last = rows[rows.length - 1];
        if (last && last.w + w <= width - 2 * PADDING) {
            last.pieces.push(piece);
            [last.w, last.h] = [last.w + w, Math.max(last.h, h)];
        } else rows.push({ pieces: [piece], w, h });
    }
    return rows;
}
const equationHeight = (one: Equation, width: number) =>
    rowsOf(one, width).reduce((sum, row) => sum + row.h, 0) +
    (one.error ? lineHeight(NOTE) : 0) +
    (one.note ? lines(one.note, width - 2 * PADDING, NOTE) * lineHeight(NOTE) : 0) +
    0.12;

/** A block cut into what fits a column: a table and equations go on to another slide, the rest is made to fit one. */
function cut(block: Block | undefined, width: number, height: number): (Block | undefined)[] {
    const fill = <T>(items: T[], room: number, heightOf: (one: T) => number): T[][] => {
        const pages: T[][] = [[]];
        let at = 0;
        for (const one of items) {
            const its = heightOf(one);
            if (at + its > room && pages[pages.length - 1]!.length) {
                pages.push([]);
                at = 0;
            }
            pages[pages.length - 1]!.push(one);
            at += its;
        }
        return pages;
    };
    if (block?.kind === "table") {
        const columns = columnsOf(block, width);
        const room = height - rowHeight(block.head, columns);
        return fill(block.rows, room, (row) => rowHeight(row, columns)).map((rows) => ({ ...block, rows }));
    }
    if (block?.kind === "stack") {
        const smallest = BULLETS[BULLETS.length - 1]!;
        const room = height - tableHeight(block.over, width) - GAP;
        if (block.under.of.reduce((sum, one) => sum + bulletHeight(one, width, smallest), 0) <= room) return [block];
        return [...cut(block.over, width, height), ...cut(block.under, width, height)];
    }
    if (block?.kind === "equations")
        return fill(block.of, height, (one) => equationHeight(one, width)).map((of) => ({ kind: "equations", of }));
    if (block?.kind === "bullets") {
        const smallest = 14;
        return fill(block.of, height, (one) => bulletHeight(one, width, smallest)).map((of) => ({
            kind: "bullets",
            of,
        }));
    }
    return [block];
}

const bulletHeight = (one: Bullet, width: number, size: number) =>
    lines(one.text, width - (one.under ? 0.8 : 0.45), one.under ? size - 2 : size) * lineHeight(size) * 0.95 + 0.08;

/** A table without the columns nothing's in. */
export function filled(table: Table): Table {
    const kept = table.head.flatMap((_, i) => (table.rows.some((row) => textOf(row[i]!)) ? [i] : []));
    return {
        ...table,
        head: kept.map((i) => table.head[i]!),
        widths: kept.map((i) => table.widths[i]!),
        rows: table.rows.map((row) => kept.map((i) => row[i]!)),
        right: kept.flatMap((from, to) => (table.right?.includes(from) ? [to] : [])),
    };
}

/** A slide as the slides it takes, "(cont.)" after the first. */
export function spread(slide: Slide, area: Box): Slide[] {
    const share = slide.right ? (slide.share ?? 0.5) : 1;
    const [left, right] = [(area.w - (slide.right ? GAP : 0)) * share, (area.w - GAP) * (1 - share)];
    const [a, b] = [cut(slide.left, left, area.h), slide.right ? cut(slide.right, right, area.h) : []];
    return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => {
        const title = i ? `${slide.title} (cont.)` : slide.title;
        // Where one column's run out, the other keeps its place and its width, as on the slide before.
        return { ...slide, title, left: a[i] ?? { kind: "bullets", of: [] }, right: b[i] };
    });
}

// --- PowerPoint's XML -----------------------------------------------------------------------------------------------

const escaped = (text: string) =>
    text
        // eslint-disable-next-line no-control-regex -- XML can't have these at all
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
        .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const emu = (inches: number) => Math.round(inches * 914400);
const place = ({ x, y, w, h }: Box, tag = "a:xfrm") =>
    `<${tag}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></${tag}>`;
const solid = (ink: string) => `<a:solidFill>${ink}</a:solidFill>`;
const rgb = (color: string) => `<a:srgbClr val="${color}"/>`;
/** Green and red that can be read on the slide, or on a table's pale rows. */
const toneOn = (tone: Tone, background: Layout["background"]) =>
    rgb(tone === "good" ? (background === "dark" ? "5FD38A" : "14753B") : background === "dark" ? "FF7B72" : "B3261E");

class Writer {
    shapes: string[] = [];
    pictures: Uint8Array<ArrayBuffer>[] = [];
    private count = 1;

    constructor(private readonly layout: Layout) {}

    private named(name: string, alt = "") {
        return `<p:cNvPr id="${++this.count}" name="${escaped(name)} ${this.count - 1}"${alt ? ` descr="${escaped(alt)}"` : ""}/>`;
    }

    placeholder(type: string, index: number, body: string, box?: Box): void {
        const ph = `<p:ph${type === "obj" ? "" : ` type="${type}"`}${index ? ` idx="${index}"` : ""}/>`;
        this.shapes.push(
            `<p:sp><p:nvSpPr>${this.named(type === "obj" ? "Content" : type === "sldNum" ? "Slide Number" : "Text")}<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${box ? place(box) : ""}</p:spPr><p:txBody>${body}</p:txBody></p:sp>`,
        );
    }

    words(text: string, box: Box, size: number, options: { bold?: boolean; ink?: string; align?: string } = {}): void {
        this.shapes.push(
            `<p:sp><p:nvSpPr>${this.named("Text")}<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${place(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="${options.align ?? "l"}"/>${run(text, size, options.ink ?? this.layout.ink, options.bold)}</a:p></p:txBody></p:sp>`,
        );
    }

    block(color: string, box: Box): void {
        this.shapes.push(
            `<p:sp><p:nvSpPr>${this.named("Color")}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${place(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${solid(rgb(color))}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`,
        );
    }

    add(block: Block, box: Box, body: Layout["body"]): void {
        if (block.kind === "bullets") this.bullets(block.of, box, body!);
        else if (block.kind === "table") this.table(block, box);
        else if (block.kind === "picture") this.picture(block, box);
        else if (block.kind === "stack") {
            const top = tableHeight(block.over, box.w) + GAP;
            this.table(block.over, box);
            this.bullets(block.under.of, { ...box, y: box.y + top, h: box.h - top }, body!);
        } else this.equations(block.of, box);
    }

    private bullets(of: Bullet[], box: Box, body: NonNullable<Layout["body"]>): void {
        if (!of.length) return;
        const size =
            BULLETS.find((each) => of.reduce((sum, one) => sum + bulletHeight(one, box.w, each), 0) <= box.h) ??
            BULLETS[BULLETS.length - 1]!;
        const paragraphs = of.map((one) => {
            const at = one.under ? size - 2 : size;
            const [indent, level] = one.under
                ? [`marL="571500" indent="-228600" lvl="1"`, 1]
                : [`marL="285750" indent="-285750"`, 0];
            const look = one.bold && !level ? 'marL="0" indent="0"' : indent;
            const ink = one.tone ? toneOn(one.tone, this.layout.background) : undefined;
            return `<a:p><a:pPr ${look}><a:spcBef><a:spcPts val="${one.bold ? 900 : 400}"/></a:spcBef>${one.bold && !level ? "<a:buNone/>" : ""}</a:pPr>${run(one.text, at, ink, one.bold)}</a:p>`;
        });
        this.placeholder(
            "obj",
            body.index,
            `<a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs.join("")}`,
            box,
        );
    }

    private table(table: Table, box: Box): void {
        const columns = columnsOf(table, box.w);
        const cell = (one: Cell, i: number, head = false) => {
            const its = typeof one === "string" ? { text: one } : one;
            const ink = its.tone && toneOn(its.tone, "light");
            const runs = its.symbol ? symbolRuns(its.symbol) : run(its.text, TABLE, ink, head || Boolean(its.tone));
            return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="${table.right?.includes(i) ? "r" : "l"}"/>${runs}</a:p></a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720" anchor="ctr"/></a:tc>`;
        };
        const row = (cells: Cell[], head = false) =>
            `<a:tr h="${emu(rowHeight(cells, columns))}">${cells.map((one, i) => cell(one, i, head)).join("")}</a:tr>`;
        const h = tableHeight(table, box.w);
        this.shapes.push(
            `<p:graphicFrame><p:nvGraphicFramePr>${this.named("Table")}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${place({ ...box, h }, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>${DEFAULT_STYLE}</a:tableStyleId></a:tblPr><a:tblGrid>${columns.map((w) => `<a:gridCol w="${emu(w)}"/>`).join("")}</a:tblGrid>${row(table.head, true)}${table.rows.map((one) => row(one)).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
        );
    }

    private picture(one: Picture, box: Box): void {
        const legend = one.legend ? 1.45 : 0;
        const caption = one.caption ? lines(one.caption, box.w, NOTE) * lineHeight(NOTE) + 0.1 : 0;
        const [w, h] = [box.w - legend, box.h - caption];
        const scale = Math.min(w / one.width, h / one.height);
        const size = { w: one.width * scale, h: one.height * scale };
        const at = { x: box.x + legend + (w - size.w) / 2, y: box.y + (h - size.h) / 2, ...size };
        this.pictures.push(one.data);
        this.shapes.push(
            `<p:pic><p:nvPicPr>${this.named("Picture", one.alt)}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId${1 + this.pictures.length}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${place(at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
        );
        if (one.legend) {
            const { title, steps, low } = one.legend;
            const step = Math.min(0.3, (h - 0.6) / steps.length);
            const top = box.y + 0.5;
            this.words(title, { x: box.x, y: box.y, w: legend + 0.6, h: 0.3 }, NOTE, { bold: true });
            steps.forEach(({ color, from }, i) => {
                this.block(color, { x: box.x, y: top + i * step, w: 0.22, h: step });
                this.words(from, { x: box.x + 0.3, y: top + (i - 0.5) * step, w: legend - 0.3, h: step }, 11);
            });
            this.words(low, { x: box.x + 0.3, y: top + (steps.length - 0.5) * step, w: legend - 0.3, h: step }, 11);
        }
        if (one.caption)
            this.words(one.caption, { x: box.x, y: box.y + box.h - caption + 0.1, w: box.w, h: caption - 0.1 }, NOTE);
    }

    private equations(of: Equation[], box: Box): void {
        const { ink, background } = this.layout;
        let { y } = box;
        for (const one of of) {
            const h = equationHeight(one, box.w);
            const note =
                (one.error ? `<a:p>${run(one.error, NOTE, toneOn("bad", background))}</a:p>` : "") +
                (one.note ? `<a:p>${run(one.note, NOTE, ink, false, true)}</a:p>` : "");
            const shape = (body: string) =>
                `<p:sp><p:nvSpPr>${this.named("Equation")}<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${place({ ...box, y, h })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="0" rIns="91440" bIns="0"/><a:lstStyle/>${body}${note}</p:txBody></p:sp>`;
            const rows = rowsOf(one, box.w);
            if (rows.length) {
                const math = rows.map(
                    (row) =>
                        `<a:p><a14:m><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMathParaPr><m:jc m:val="left"/></m:oMathParaPr><m:oMath>${row.pieces.map((piece) => toOmml(piece, EQUATION, ink)).join("")}</m:oMath></m:oMathPara></a14:m></a:p>`,
                );
                const text = rows.map((row) => `<a:p>${run(row.pieces.map(plain).join(" "), EQUATION - 2, ink)}</a:p>`);
                this.shapes.push(
                    `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">${shape(math.join(""))}</mc:Choice><mc:Fallback>${shape(text.join(""))}</mc:Fallback></mc:AlternateContent>`,
                );
            } else this.shapes.push(shape(note ? "" : "<a:p/>"));
            y += h;
        }
    }
}

const run = (text: string, size: number, ink?: string, bold = false, italic = false, base = 0) =>
    `<a:r><a:rPr lang="en-US" sz="${Math.round(size * 100)}"${bold ? ' b="1"' : ""}${italic ? ' i="1"' : ""}${base ? ` baseline="${base}"` : ""} dirty="0">${ink ? solid(ink) : ""}</a:rPr><a:t>${escaped(text)}</a:t></a:r>`;

/** A variable in a table, its subscript lowered. */
const symbolRuns = (piece: Piece) =>
    piece.kind === "subscript"
        ? run(plain(piece.base), TABLE) + run(plain(piece.sub), TABLE, undefined, false, false, -25000)
        : run(plain(piece), TABLE);

const paragraphs = (all: string[]) =>
    all.map((text) => `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${escaped(text)}</a:t></a:r></a:p>`).join("") ||
    "<a:p/>";

const slideXml = (shapes: string[]) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** The deck, as a .pptx: its title on one of the template's layouts, and its slides on another. */
export async function writeDeck(
    template: Template,
    deck: Deck,
    on: { title: Layout; content: Layout },
    by: { author: string; at: Date },
): Promise<Blob> {
    const made: { layout: Layout; writer: Writer }[] = [];
    const first = new Writer(on.title);
    first.placeholder(
        on.title.title!,
        0,
        `<a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs([deck.title])}`,
    );
    if (on.title.under !== null)
        first.placeholder(
            on.title.title === "ctrTitle" ? "subTitle" : "body",
            on.title.under,
            `<a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs(deck.lines)}`,
        );
    made.push({ layout: on.title, writer: first });

    const { content } = on;
    const area = content.body!.box;
    for (const slide of deck.slides.flatMap((one) => spread(one, area))) {
        const writer = new Writer(content);
        // A long title is set smaller, so it stays on its line, clear of the one under it.
        const small =
            slide.title.length > 38 ? ` sz="${Math.max(2000, Math.round((44 * 38) / slide.title.length) * 100)}"` : "";
        writer.placeholder(
            "title",
            0,
            `<a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"${small} dirty="0"/><a:t>${escaped(slide.title)}</a:t></a:r></a:p>`,
        );
        if (content.under !== null)
            writer.placeholder("body", content.under, `<a:bodyPr/><a:lstStyle/>${paragraphs([slide.question])}`);
        const left = slide.share !== undefined || slide.right ? (area.w - GAP) * (slide.share ?? 0.5) : area.w;
        writer.add(slide.left, { ...area, w: left }, content.body);
        if (slide.right)
            writer.add(slide.right, { ...area, x: area.x + left + GAP, w: area.w - left - GAP }, content.body);
        if (content.number)
            writer.placeholder(
                "sldNum",
                content.number.index,
                `<a:bodyPr/><a:lstStyle/><a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>${made.length + 1}</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p>`,
            );
        made.push({ layout: content, writer });
    }
    return pack(template.parts, made, deck.title, by);
}

/** The slides put in the template's package: each slide and its pictures, and every place that lists them. */
function pack(
    template: Parts,
    slides: { layout: Layout; writer: Writer }[],
    title: string,
    by: { author: string; at: Date },
): Promise<Blob> {
    const parts: Parts = new Map(template);
    const main = presentationOf(parts);
    const text = (path: string) => new TextDecoder().decode(parts.get(path));
    const listed: string[] = [];
    const linked: string[] = [];
    const typed: string[] = [];
    let picture = 0;
    slides.forEach(({ layout, writer }, i) => {
        const path = `ppt/slides/slide${i + 1}.xml`;
        const rels = [`<Relationship Id="rId1" Type="${REL}/slideLayout" Target="/${layout.path}"/>`];
        for (const data of writer.pictures) {
            // Named apart from the template's own.
            const media = `ppt/media/yansys${++picture}.png`;
            parts.set(media, data);
            rels.push(`<Relationship Id="rId${rels.length + 1}" Type="${REL}/image" Target="/${media}"/>`);
        }
        parts.set(path, encode(slideXml(writer.shapes)));
        parts.set(relsOf(path), encode(relsXml(rels)));
        listed.push(`<p:sldId id="${256 + i}" r:id="yansys${i + 1}"/>`);
        linked.push(`<Relationship Id="yansys${i + 1}" Type="${REL}/slide" Target="/${path}"/>`);
        typed.push(
            `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
        );
    });
    const list = `<p:sldIdLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${REL}">${listed.join("")}</p:sldIdLst>`;
    parts.set(main, encode(text(main).replace(/<p:sldSz\b/, `${list}$&`)));
    parts.set(
        relsOf(main),
        encode(text(relsOf(main)).replace(/<\/Relationships>\s*$/, `${linked.join("")}</Relationships>`)),
    );
    typed.push(
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    );
    const types = text("[Content_Types].xml");
    const png = /Extension="png"/i.test(types) ? "" : '<Default Extension="png" ContentType="image/png"/>';
    parts.set(
        "[Content_Types].xml",
        encode(types.replace(/(<Types\b[^>]*>)/, `$1${png}`).replace(/<\/Types>\s*$/, `${typed.join("")}</Types>`)),
    );
    const at = by.at.toISOString().replace(/\.\d+Z$/, "Z");
    parts.set(
        "docProps/core.xml",
        encode(
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escaped(title)}</dc:title><dc:creator>${escaped(by.author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${at}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${at}</dcterms:modified></cp:coreProperties>`,
        ),
    );
    const core =
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>';
    parts.set("_rels/.rels", encode(text("_rels/.rels").replace(/<\/Relationships>\s*$/, `${core}</Relationships>`)));
    return writeZip(parts).then(
        (zip) => new Blob([zip], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }),
    );
}

const relsXml = (rels: string[]) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`;
