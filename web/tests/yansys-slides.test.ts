// Yansys's slides: the template they're made on, with nothing of the file it came from but its style, and what's written.
import { describe, expect, it } from "vitest";
import { Book } from "../src/yansys/calc/book";
import { filled, spread, writeDeck, type Slide } from "../src/yansys/slides/deck";
import { plain, toOmml } from "../src/yansys/slides/omml";
import { isContent, isTitle, readTemplate, templateFrom } from "../src/yansys/slides/template";
import { reviewSlides } from "../src/yansys/slides/review";
import { study } from "../src/yansys/resolve";
import { modelFrom, type Model } from "../src/yansys/model";
import type { CaseResult, Materials } from "../src/yansys/api";
import { readZip, writeZip } from "../src/zip";

const encode = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
const filesOf = async (zip: Blob) => {
    const { entries } = await readZip(new File([zip], "x.zip"), "x.zip");
    return new Map(
        await Promise.all(entries.map(async (one) => [one.path, new TextDecoder().decode(await one.read())] as const)),
    );
};
const parsed = (xml: string) => {
    const made = new DOMParser().parseFromString(xml, "application/xml");
    expect(made.querySelector("parsererror")).toBeNull();
    return made;
};
const slide = (title: string, more: Partial<Slide> = {}): Slide => ({
    title,
    question: "Why?",
    left: { kind: "bullets", of: [{ text: "Because" }] },
    ...more,
});
async function deckOf(...slides: Slide[]): Promise<Blob> {
    const template = await readTemplate(null);
    const [title, content] = [template.layouts.find(isTitle)!, template.layouts.find(isContent)!];
    return writeDeck(
        template,
        { title: "Valve <body> & seat", lines: ["Analysis review"], slides },
        { title, content },
        { author: "Ann Author", at: new Date("2026-12-31T00:00:00Z") },
    );
}

describe("a .zip that's written", () => {
    it("is read back as it was, names and all", async () => {
        const files = new Map([
            ["a/é.txt", encode("again and again ".repeat(500))],
            ["small.bin", encode("x")],
            ["empty", encode("")],
        ]);
        const made = await writeZip(files);
        expect(made.size).toBeLessThan(1000);
        expect([...(await filesOf(made))]).toEqual([
            ["a/é.txt", "again and again ".repeat(500)],
            ["small.bin", "x"],
            ["empty", ""],
        ]);
    });
});

describe("a template", () => {
    it("made of a review that was given keeps its style, and nothing it said", async () => {
        const files = await filesOf(await deckOf(slide("Secret margin")));
        const add = (path: string, text: string) => files.set(path, text);
        add("ppt/slides/_rels/slide2.xml.rels", files.get("ppt/slides/_rels/slide2.xml.rels") ?? "");
        add("ppt/comments/comment1.xml", "<secret/>");
        add("ppt/vbaProject.bin", "secret");
        add("customXml/item1.xml", "<secret/>");
        expect([...files.values()].join()).toContain("Secret margin");
        const given = await writeZip([...files].map(([path, text]) => [path, encode(text)]));

        const kept = await filesOf(await templateFrom(given, "Review.pptx"));
        expect([...kept.keys()].filter((path) => /slides\/|comment|vba|customXml|notesSlide/i.test(path))).toEqual([]);
        expect([...kept.values()].join()).not.toMatch(/secret|Ann Author|Valve/i);
        expect([...kept.keys()].some((path) => path.startsWith("ppt/slideLayouts/"))).toBe(true);

        const read = await readTemplate(await templateFrom(given, "Review.pptx"));
        const from = await readTemplate(null);
        expect(read.layouts.map((one) => one.name)).toEqual(from.layouts.map((one) => one.name));
        expect(read.layouts.some(isTitle) && read.layouts.some(isContent)).toBe(true);
    });

    it("that isn't a PowerPoint file is refused in words", async () => {
        await expect(templateFrom(new Blob(["words"]), "Notes.txt")).rejects.toThrow(
            "Notes.txt isn't a PowerPoint file",
        );
        await expect(templateFrom(await writeZip([["a.txt", encode("a")]]), "a.zip")).rejects.toThrow(/PowerPoint/);
    });
});

describe("a deck", () => {
    it("has a slide for each, every part of it named, linked, and well-formed", async () => {
        const files = await filesOf(await deckOf(slide("One"), slide("Two")));
        const slides = [...files.keys()].filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path));
        expect(slides).toHaveLength(3);
        for (const [path, text] of files) if (/\.(xml|rels)$/.test(path)) parsed(text);
        const types = files.get("[Content_Types].xml")!;
        for (const path of slides) expect(types).toContain(`/${path}`);
        expect(parsed(files.get("ppt/presentation.xml")!).getElementsByTagName("p:sldId")).toHaveLength(3);
        expect(parsed(files.get(slides[0]!)!).documentElement.textContent).toContain("Valve <body> & seat");
    });

    it("goes on to another slide when a table's too long, its head on each", () => {
        const rows = Array.from({ length: 40 }, (_, i) => [`REQ-${i}`, "Shall hold"]);
        const table = { kind: "table" as const, head: ["Number", "Requirement"], rows, widths: [1, 3] };
        const made = spread(slide("Requirements", { left: table }), { x: 0, y: 0, w: 10, h: 4 });
        expect(made.length).toBeGreaterThan(1);
        const parts = made.map((one) => (one.left.kind === "table" ? one.left : null)!);
        expect(parts.flatMap((one) => one.rows)).toEqual(rows);
        expect(parts.every((one) => one.head[0] === "Number")).toBe(true);
    });

    it("leaves out a column nothing's in, and keeps the numbers' columns to the right", () => {
        const made = filled({
            kind: "table",
            head: ["Name", "Source", "Value"],
            rows: [["F", "", "4 kN"]],
            widths: [1, 2, 3],
            right: [2],
        });
        expect(made).toMatchObject({ head: ["Name", "Value"], rows: [["F", "4 kN"]], widths: [1, 3], right: [1] });
    });
});

describe("an equation", () => {
    const book = new Book([
        {
            id: "s",
            name: "Calcs",
            cells: {
                A1: { text: "4 kN", name: "F" },
                A2: { text: "50 mm^2", name: "A_net" },
                A3: { text: "=F/A_net", name: "sigma_net" },
            },
        },
    ]);
    const piece = book.equation(book.sheets[0]!, "A3")!.symbolic;

    it("is PowerPoint's own, and words where that can't be read", () => {
        const made = toOmml(piece, 18, '<a:schemeClr val="tx1"/>');
        const xml = parsed(`<x xmlns:m="m" xmlns:a="a">${made}</x>`);
        expect(xml.getElementsByTagName("m:f")).toHaveLength(1);
        expect(xml.getElementsByTagName("m:sSub")).toHaveLength(1);
        expect(plain(piece)).toBe("F/A_net");
    });
});

describe("a review", () => {
    const all: Materials = {
        library: [
            {
                key: "al",
                name: "Aluminum",
                properties: {
                    youngs_modulus: 69e9,
                    poissons_ratio: 0.33,
                    density: 2700,
                    yield_strength: 276e6,
                    ultimate_strength: 310e6,
                    elongation: null,
                    thermal_expansion: null,
                    conductivity: null,
                },
                source: "Typical values",
            },
        ],
        cards: [],
    };
    const model: Model = modelFrom({
        part: { file: 1, version: 2, path: "Valve/Body.SLDPRT", configuration: "", body: 0 },
        material: { from: "library:al" },
        supports: [{ id: "s1", name: "Bolts", type: "fixed", faces: [{ face: 0, area: 1, at: [0, 0, 0] }] }],
        loads: [
            {
                id: "l1",
                name: "MEOP",
                type: "pressure",
                faces: [{ face: 1, area: 1, at: [0, 0, 0] }],
                magnitude: "2 MPa",
            },
        ],
        cases: [{ id: "c1", name: "Proof", type: "static", loads: [{ load: "l1", factor: "1.5" }] }],
        requirements: [
            {
                id: "r1",
                name: "STR-1",
                text: "Shall not yield",
                check: { type: "result", case: "c1", measure: "yield_factor_away" },
                op: ">=",
                limit: "1",
            },
        ],
    });
    const solved = (inputs: string, factor: number): CaseResult =>
        ({
            case: "c1",
            inputs,
            values: { max_von_mises: 3e8, yield_factor: factor, yield_factor_away: factor, ultimate_factor_away: 2 },
            mesh: { nodes: 100, elements: 50, size: 0.001 },
            solver: "CalculiX 2.21",
            elapsed: 1,
            solved_at: "2026-12-31T00:00:00Z",
            solved_by: null,
        }) as CaseResult;
    const saysOf = (results: CaseResult[]) => {
        const slides = reviewSlides(study(model, all, results), null, { part: null, setup: null, cases: new Map() });
        return (title: string) => JSON.stringify(slides.find((one) => one.title === title));
    };
    const key = study(model, all, []).cases.get("c1")!.key;

    it("says a load case that yields does, and that its requirement isn't met", () => {
        const said = saysOf([solved(key, 0.9)]);
        expect(said("Proof")).toMatch(/It yields: safety factor 0.9/);
        expect(said("Margins")).toContain("Not met");
        expect(said("Open Points")).toContain("STR-1 isn't met");
        expect(said("Open Points")).toMatch(/mesh hasn't been checked/);
    });

    it("never counts a result from before a change, or one that isn't there", () => {
        for (const results of [[], [solved("before", 3)]]) {
            const said = saysOf(results);
            expect(said("Margins")).not.toContain('"Met"');
            expect(said("Open Points")).toContain("Proof");
        }
        expect(saysOf([solved(key, 3)])("Margins")).toContain('"Met"');
    });
});
