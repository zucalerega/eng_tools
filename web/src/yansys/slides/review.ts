// An analysis as an analysis review's slides, in the order the team gives one: what it's of, what it has to do, how it's
// held and loaded, what each load case came to, the hand calculations, whether each requirement's met, and what's still
// open. Every number is the analysis's own; what isn't solved, or has changed since, is said to be, never left out.

import { bands } from "../colors";
import type { Book, SheetData } from "../calc/book";
import { place } from "../calc/formula";
import { symbol } from "../calc/typeset";
import { formatNumber } from "../calc/units";
import { FIELDS, MEASURES } from "../fea/results";
import type { Shape } from "../fea/shape";
import { faceName } from "../fields";
import { PROPERTIES, PROPERTY_KEYS, propertyUnit } from "../cards";
import { acts, CASE_TYPES, LOAD_TYPES, SUPPORT_TYPES, type LoadCase } from "../model";
import type { Shown } from "../View";
import { fieldSaid } from "../ViewPane";
import {
    check,
    checksOf,
    loadSaid,
    materialSaid,
    measuresOf,
    meshSaid,
    said,
    supportSaid,
    symmetrySaid,
    type Assumed,
    type Study,
} from "../resolve";
import {
    filled,
    type Block,
    type Bullet,
    type Cell,
    type Equation,
    type Picture,
    type Slide,
    type Table,
} from "./deck";

export interface Shots {
    part: Picture | null;
    setup: Picture | null;
    cases: Map<string, { picture: Picture; shown: Shown }>; // by load case
}

const percent = (share: number) => `${share >= 0 ? "+" : "−"}${formatNumber(Math.abs(share) * 100, 3)}%`;
const faces = (shape: Shape | null, all: { face: number }[]) =>
    all.map((ref) => faceName(shape, ref.face)).join("; ") || "The whole part";

/** What's under a case's title: what its slide answers. */
const ASKS: Record<LoadCase["type"], string> = {
    static: "How much stress is there, and how far does it move?",
    modal: "What frequencies does it ring at?",
    buckling: "How much more load until it buckles?",
};

export function reviewSlides(study: Study, shape: Shape | null, shots: Shots, assumed: Assumed[] = []): Slide[] {
    const { model, material } = study;
    const slides: Slide[] = [];
    const add = (title: string, question: string, left: Block, right?: Block, share?: number) =>
        slides.push({ title, question, left: left.kind === "table" ? filled(left) : left, right, share });
    const bullets = (of: Bullet[]): Block => ({ kind: "bullets", of });
    const verdicts = model.requirements.map((one) => ({ one, its: check(one, study) }));
    const calcs = model.sheets.flatMap((sheet) => worked(sheet, study.book));
    const open = openPoints(study, assumed);

    const { part } = model;
    const notes = (model.note ?? "").split("\n").filter((text) => text.trim());
    const failed = verdicts.filter(({ its }) => its.met === false).length;
    const unknown = verdicts.filter(({ its }) => its.met === null).length;
    const about: Bullet[] = [
        ...notes.map((text) => ({ text: text.trim() })),
        { text: part ? `${part.path.split("/").pop()}, v${part.version}` : "No part yet" },
        ...(part?.configuration ? [{ text: `Configuration: ${part.configuration}`, under: true }] : []),
        { text: material ? material.name : "No material yet" },
        {
            text: `${model.cases.length} ${model.cases.length === 1 ? "load case" : "load cases"}: ${model.cases.map((one) => one.name).join(", ") || "none"}`,
        },
        ...(verdicts.length
            ? [
                  {
                      text: `${verdicts.length - failed - unknown} of ${verdicts.length} requirements met${failed ? `, ${failed} not met` : ""}${unknown ? `, ${unknown} open` : ""}`,
                      bold: true,
                      tone: failed ? ("bad" as const) : unknown ? undefined : ("good" as const),
                  },
              ]
            : []),
    ];
    if (shots.part) add("Overview", "What was analyzed, and what came of it?", bullets(about), shots.part, 0.48);
    else add("Overview", "What was analyzed, and what came of it?", bullets(about));

    if (model.requirements.length)
        add("Requirements", "What does it have to do?", {
            kind: "table",
            head: ["Number", "Requirement", "Source", "Verified by"],
            widths: [1.1, 5.4, 2.4, 2.6],
            rows: model.requirements.map((one) => [
                one.name,
                one.text,
                one.source ?? "",
                one.check.type === "manual"
                    ? "Judgment"
                    : one.check.type === "result"
                      ? "Analysis: FEA"
                      : "Analysis: hand calculation",
            ]),
        });

    if (material)
        add(
            "Material",
            "What is it made of?",
            {
                kind: "table",
                head: [material.name, "Value"],
                widths: [3, 2],
                right: [1],
                rows: PROPERTY_KEYS.flatMap((key) => {
                    const value = material.properties[key];
                    if (value == null) return [];
                    const unit = propertyUnit(key, model);
                    const label = `${PROPERTIES[key].label}${material.changed.includes(key) ? " (changed for this analysis)" : ""}`;
                    return [[label, `${formatNumber(value / unit.scale, 4)} ${unit.symbol}`.trim()]];
                }),
            },
            bullets([{ text: "Where these are from", bold: true }, { text: material.source || "Not said" }]),
            0.55,
        );

    const symmetry = symmetrySaid(model);
    const held: Bullet[] = [
        ...(symmetry ? [{ text: `Solved on ${symmetry}`, bold: true }] : []),
        { text: "Supports (blue)", bold: true },
        ...(model.supports.length ? [] : [{ text: "None" }]),
        ...model.supports.flatMap((one) => [
            {
                text: `${one.name}${one.suppressed ? " (suppressed)" : ""}: ${SUPPORT_TYPES[one.type].label.toLowerCase()}, ${faces(shape, one.faces)}`,
            },
            ...(supportSaid(one, study) ? [{ text: supportSaid(one, study), under: true }] : []),
            ...(one.note ? [{ text: one.note, under: true }] : []),
        ]),
        { text: "Loads (red)", bold: true },
        ...(model.loads.length ? [] : [{ text: "None" }]),
        ...model.loads.flatMap((one) => [
            {
                text: `${one.name}${one.suppressed ? " (suppressed)" : ""}: ${LOAD_TYPES[one.type].label.toLowerCase()}, ${loadSaid(one, study)}`,
            },
            { text: faces(shape, one.faces), under: true },
            ...(one.note ? [{ text: one.note, under: true }] : []),
        ]),
    ];
    if (shots.setup)
        add("Boundary Conditions", "How is it held, and what pushes on it?", shots.setup, bullets(held), 0.52);
    else add("Boundary Conditions", "How is it held, and what pushes on it?", bullets(held));

    if (model.cases.length && model.loads.length)
        add("Load Cases", "Which loads act together, and how much of each?", {
            kind: "table",
            head: [
                "Load case",
                "Type",
                ...model.loads.map((load) => (load.suppressed ? `${load.name} (suppressed)` : load.name)),
                "Comment",
            ],
            widths: [2, 1.3, ...model.loads.map(() => 1.4), 3.5],
            right: model.loads.map((_, i) => i + 2),
            rows: model.cases.map((one) => [
                one.name,
                CASE_TYPES[one.type].label,
                ...model.loads.map((load) => {
                    const its =
                        !load.suppressed && acts(load, one.type)
                            ? one.loads.find((each) => each.load === load.id)
                            : undefined;
                    if (!its) return "–";
                    const factor = study.book.field(its.factor, [0, 0, 0, 0, 0], {
                        symbol: "",
                        scale: 1,
                        dims: [0, 0, 0, 0, 0],
                    });
                    return factor.quantity ? `× ${formatNumber(factor.quantity.value, 4)}` : "?";
                }),
                one.note ?? "",
            ]),
        });

    for (const one of model.cases) {
        const result = study.results.get(one.id);
        const shot = shots.cases.get(one.id);
        const ask = ASKS[one.type];
        if (!result) {
            const text = study.stale.has(one.id)
                ? "The model has changed since this was solved: solve it again, and make these slides again"
                : "This isn't solved yet";
            add(one.name, ask, bullets([{ text, bold: true, tone: "bad" }]));
            continue;
        }
        const values: Cell[][] = measuresOf(one).flatMap((key) => {
            const value = result.values[key];
            // The report has every one; a slide, what its takeaways are of. What's the same away from the supports as anywhere is said once.
            const again = key.endsWith("_away") && value === result.values[key.replace(/_away$/, "")];
            return typeof value === "number" && !again && !/^reaction|principal$/.test(key)
                ? [[MEASURES[key]!.label, said({ value, dims: MEASURES[key]!.dims }, model)]]
                : [];
        });
        const table: Table = { kind: "table", head: ["Result", "Value"], widths: [3, 1.5], right: [1], rows: values };
        const change = result.mesh.change_stress;
        const caption = [meshSaid(result.mesh, model), result.solver, materialSaid(study, one)]
            .flatMap((each) => (each ? [`${each}.`] : []))
            .join(" ");
        const takeaways = takeawaysOf(one, study);
        if (one.type === "static")
            takeaways.push(
                change === undefined
                    ? { text: "Its mesh hasn't been checked against a finer one", tone: "bad" }
                    : { text: `On a finer mesh, the stress away from supports changed ${percent(change)}` },
            );
        const came: Block = takeaways.length
            ? {
                  kind: "stack",
                  over: table,
                  under: { kind: "bullets", of: [{ text: "Takeaways:", bold: true }, ...takeaways] },
              }
            : table;
        if (shot) {
            const colors = [...bands(shot.shown.reversed)].reverse();
            const step = (shot.shown.high - shot.shown.low) / colors.length;
            const say = (value: number) => fieldSaid("von_mises", value, one, model);
            const legend = {
                title: one.type === "static" ? FIELDS.von_mises.label : "Mode shape",
                steps: colors.map((color, i) => ({
                    color: color
                        .map((part) => part.toString(16).padStart(2, "0"))
                        .join("")
                        .toUpperCase(),
                    from: say(shot.shown.high - i * step),
                })),
                low: say(shot.shown.low),
            };
            add(one.name, ask, { ...shot.picture, legend, caption }, came, 0.58);
        } else add(one.name, ask, came);
    }

    for (const { title, given, equations } of calcs) {
        const table: Block | null = given.length
            ? { kind: "table", head: ["Given", "Value", "From"], widths: [1.1, 1.3, 1.9], right: [1], rows: given }
            : null;
        const worked: Block | null = equations.length ? { kind: "equations", of: equations } : null;
        const question = "What do the hand calculations say?";
        if (table && worked) add(title, question, table, worked, 0.4);
        else if (table ?? worked) add(title, question, (table ?? worked)!);
    }

    if (verdicts.length)
        add("Margins", "Is every requirement met?", {
            kind: "table",
            head: ["Number", "Requirement", "Checked by", "Value", "Limit", "Margin", "Status"],
            widths: [1.1, 3.4, 2.8, 1.4, 1.4, 1.1, 1.1],
            right: [3, 4, 5],
            rows: verdicts.map(({ one, its }) => [
                one.name,
                one.text,
                checksOf(one, model),
                its.value ? said(its.value, model) : "–",
                its.limit ? `${one.op === ">=" ? "≥" : "≤"} ${said(its.limit, model)}` : "–",
                its.margin === null ? "–" : percent(its.margin),
                its.met === null
                    ? "Open"
                    : its.met
                      ? { text: "Met", tone: "good" as const }
                      : { text: "Not met", tone: "bad" as const },
            ]),
        });
    if (open.length)
        add("Open Points", "What's left before this can be relied on?", bullets(open.map((text) => ({ text }))));

    // Its outline, now that what's in it is known: each kind of slide once.
    const outline = [
        "Overview",
        ...(model.requirements.length ? ["Requirements"] : []),
        ...(material ? ["Material"] : []),
        "Boundary conditions",
        ...(model.cases.length ? [`Results: ${model.cases.map((one) => one.name).join(", ")}`] : []),
        ...(calcs.length ? ["Hand calculations"] : []),
        ...(verdicts.length ? ["Margins"] : []),
        ...(open.length ? ["Open points"] : []),
    ];
    return [{ title: "Outline", question: "", left: bullets(outline.map((text) => ({ text }))) }, ...slides];
}

/** What a solved load case means, in words, from its numbers. */
function takeawaysOf(one: LoadCase, study: Study): Bullet[] {
    const { values } = study.results.get(one.id)!;
    const number = (key: string) => (typeof values[key] === "number" ? values[key] : null);
    const all: Bullet[] = [];
    if (one.type === "static") {
        const [away, anywhere, ultimate] = [
            number("yield_factor_away"),
            number("yield_factor"),
            number("ultimate_factor_away"),
        ];
        if (away !== null) {
            const factor = `safety factor ${formatNumber(away, 3)}, away from its supports`;
            all.push(
                away < 1
                    ? { text: `It yields: ${factor}`, bold: true, tone: "bad" }
                    : { text: `It doesn't yield: ${factor}`, bold: true, tone: "good" },
            );
        }
        if (away !== null && away >= 1 && anywhere !== null && anywhere < 1)
            all.push({
                text: `Right at a support the stress passes yield (safety factor ${formatNumber(anywhere, 3)}). A rigid support makes a stress there that grows with a finer mesh, so look at that edge by hand`,
                tone: "bad",
            });
        if (ultimate !== null && ultimate < 1)
            all.push({
                text: `It passes its ultimate strength: safety factor ${formatNumber(ultimate, 3)}`,
                tone: "bad",
            });
        if ((away !== null && away < 1) || (anywhere !== null && anywhere < 1))
            all.push({ text: "Past yield, these stresses are too high: the analysis takes the material as elastic" });
    }
    if (one.type === "buckling") {
        const factor = number("buckling_factor");
        if (factor !== null)
            all.push(
                factor < 1
                    ? { text: `It buckles, at ${formatNumber(factor, 3)} of these loads`, bold: true, tone: "bad" }
                    : { text: `It takes ${formatNumber(factor, 3)} times these loads to buckle`, bold: true },
                { text: "That's of a perfect part: a real one, a little bent, buckles sooner" },
            );
    }
    for (const requirement of study.model.requirements) {
        if (requirement.check.type !== "result" || requirement.check.case !== one.id) continue;
        const its = check(requirement, study);
        if (its.met === null || !its.value || !its.limit) continue;
        all.push({
            text: `${requirement.name} ${its.met ? "met" : "not met"}: ${said(its.value, study.model)}, ${requirement.op === ">=" ? "at least" : "at most"} ${said(its.limit, study.model)}`,
            tone: its.met ? "good" : "bad",
        });
    }
    if (one.note) all.push({ text: one.note });
    return all;
}

/** What has to be settled first, found from the analysis itself. */
export function openPoints(study: Study, assumed: Assumed[] = []): string[] {
    const { model, results, stale, material } = study;
    const points: string[] = assumed.map(({ said }) => said);
    for (const one of model.requirements) {
        const { met, why } = check(one, study);
        if (met === false) points.push(`${one.name} isn't met`);
        else if (met === null) points.push(`${one.name} is open: ${why ?? "not checked yet"}`);
    }
    for (const one of model.cases) {
        const result = results.get(one.id);
        points.push(...study.cases.get(one.id)!.cautions);
        if (!result)
            points.push(`${one.name} ${stale.has(one.id) ? "has changed since it was solved" : "isn't solved"}`);
        else if (one.type === "static" && result.mesh.change_stress === undefined)
            points.push(`${one.name}'s mesh hasn't been checked against a finer one`);
    }
    if (material && !material.card)
        points.push(
            `${material.name}'s properties are Yansys's own card's: check them against the stock's certificate`,
        );
    if (material?.deleted) points.push(`${material.name}'s card has been deleted`);
    const suppressed = [...model.controls, ...model.supports, ...model.loads]
        .filter((one) => one.suppressed)
        .map((one) => one.name);
    if (suppressed.length) points.push(`Suppressed (not solved): ${suppressed.join(", ")}`);
    const silent = [...model.supports, ...model.loads]
        .filter((one) => !one.suppressed && !one.note?.trim())
        .map((one) => one.name);
    if (silent.length) points.push(`Nothing says where these are from: ${silent.join(", ")}`);
    return [...new Set(points)]; // load cases share some
}

/** A sheet as its hand calculations, one to each of its headings: what each is given, and what's worked out of it. */
function worked(sheet: SheetData, book: Book): { title: string; given: Cell[][]; equations: Equation[] }[] {
    const parts: ReturnType<typeof worked> = [{ title: sheet.name, given: [], equations: [] }];
    const cells = Object.entries(sheet.cells).sort(([a], [b]) => {
        const [p, q] = [place(a), place(b)];
        return p.row - q.row || p.column - q.column;
    });
    for (const [cell, data] of cells) {
        if (data.style === "title" && !data.name) {
            parts.push({ title: data.text, given: [], equations: [] });
            continue;
        }
        if (!data.name) continue;
        const now = parts[parts.length - 1]!;
        let found;
        try {
            found = book.cell(sheet, cell);
        } catch (error) {
            found = { shown: "", error: error instanceof Error ? error.message : String(error) };
        }
        if (found.error) now.equations.push({ pieces: [], error: `${data.name}: ${found.error}`, note: data.note });
        else if (data.text.trim().startsWith("="))
            now.equations.push({ pieces: book.line(sheet, cell), note: data.note });
        else now.given.push([{ text: data.name, symbol: symbol(data.name) }, found.shown, data.note ?? ""]);
    }
    return parts.filter((one) => one.given.length || one.equations.length);
}
