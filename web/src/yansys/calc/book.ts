// A book: an analysis's sheets, worked out. A cell's text is a number, a quantity ("5 kN"), words, or a formula ("=..."),
// and it can have a name, its own in the whole book, for formulas and the model's fields to call it by. Each cell is
// worked out once, as it's first asked for, so what depends on what sorts itself out, and a circle is found.

import {
    CalcError,
    CELL,
    evaluate,
    FUNCTION_NAMES,
    parse,
    quantity,
    readsOf,
    type Node,
    type Scope,
    type Value,
} from "./formula";
import { typeset, symbol, valuePiece, type Piece, type Writer } from "./typeset";
import {
    defaultUnit,
    dimsSaid,
    formatQuantity,
    NONE,
    parseUnit,
    sameDims,
    unitNamed,
    type Dims,
    type Quantity,
    type Unit,
    type UnitSystem,
} from "./units";

export interface CellData {
    text: string;
    name?: string;
    unit?: string; // the unit it's shown in, if it was chosen
    note?: string; // where it's from, or what it is: a hand calculation's line shows it
    style?: "bold" | "title";
}

export interface SheetData {
    id: string;
    name: string;
    cells: Record<string, CellData>; // by reference: "B4"
    widths?: Record<string, number>; // by column: "B"
}

export interface CellResult {
    value?: Value; // undefined: empty, or an error
    error?: string;
    shown: string;
    unit?: Unit; // what `shown` is in
    formula?: Node; // its tree, where it's a formula
}

/** What a book reads of the analysis it's in: what its load cases came to, and its material. */
export interface Outside {
    result?: (caseName: string, measure: string) => Quantity;
    names?: Record<string, Quantity | undefined>; // "material.E"
    material?: (property: string, at: Quantity) => Quantity;
}

const NOWHERE: SheetData = { id: "", name: "", cells: {} };
const ACCELERATION: Dims = [1, 0, -2, 0, 0];
const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;

/** Why a cell can't have a name; null if it can. */
export function nameTrouble(name: string, sheets: SheetData[], but?: { sheet: string; cell: string }): string | null {
    if (!NAME.test(name)) return "A name is letters, digits, and underscores, starting with a letter";
    if (CELL.test(name)) return `${name} is a cell's own reference`;
    if (unitNamed(name)) return `${name} is a unit`;
    if (FUNCTION_NAMES.includes(name.toLowerCase()) || name.toLowerCase() === "pi")
        return `${name} is a function's name`;
    for (const sheet of sheets)
        for (const [cell, data] of Object.entries(sheet.cells))
            if (data.name === name && !(but?.sheet === sheet.id && but.cell === cell))
                return `${sheet.name}!${cell} is called ${name} already`;
    return null;
}

export class Book {
    private done = new Map<string, CellResult>();
    private doing = new Set<string>();
    private names = new Map<string, { sheet: SheetData; cell: string }>();

    constructor(
        readonly sheets: SheetData[],
        private outside: Outside = {},
        readonly system: UnitSystem = "SI",
    ) {
        for (const sheet of sheets)
            for (const [cell, data] of Object.entries(sheet.cells))
                if (data.name && !this.names.has(data.name)) this.names.set(data.name, { sheet, cell });
    }

    /** Where a name is, for going to it. */
    where(name: string) {
        return this.names.get(name);
    }

    allNames(): string[] {
        return [...this.names.keys()].sort((a, b) => a.localeCompare(b));
    }

    cell(sheet: SheetData, cell: string): CellResult {
        const key = `${sheet.id}!${cell}`;
        const known = this.done.get(key);
        if (known) return known;
        const data = sheet.cells[cell];
        if (!data || data.text.trim() === "") return { shown: "" };
        if (this.doing.has(key)) throw new CalcError(`It goes in a circle, through ${sheet.name}!${cell}`);
        this.doing.add(key);
        let made: CellResult;
        try {
            made = this.work(sheet, data);
        } finally {
            this.doing.delete(key);
        }
        this.done.set(key, made);
        return made;
    }

    private work(sheet: SheetData, data: CellData): CellResult {
        const text = data.text.trim();
        let formula: Node | undefined;
        try {
            let value: Value;
            let typed: Unit | undefined;
            if (text.startsWith("=")) {
                formula = parse(text.slice(1));
                value = evaluate(formula, this.scope(sheet));
                typed = unitOf(formula, (name) => this.unitOfName(name));
            } else {
                const typedValue = typedQuantity(text);
                value = typedValue?.quantity ?? text;
                typed = typedValue?.unit;
            }
            if (typeof value === "string") return { value, shown: value, formula };
            if (typeof value === "boolean") return { value, shown: value ? "Yes" : "No", formula };
            const unit = this.unitFor(value.dims, data.unit, typed);
            return { value, unit, shown: formatQuantity(value, unit, text.startsWith("=") ? 4 : 8), formula };
        } catch (error) {
            if (!(error instanceof CalcError)) throw error;
            return { error: error.message, shown: "!", formula };
        }
    }

    private unitOfName(name: string): Unit | undefined {
        const at = this.names.get(name);
        return at && this.done.get(`${at.sheet.id}!${at.cell}`)?.unit;
    }

    private unitFor(dims: Dims, chosen: string | undefined, typed: Unit | undefined): Unit {
        const picked = chosen ? parseUnit(chosen) : null;
        if (picked && sameDims(picked.dims, dims)) return picked;
        if (typed && sameDims(typed.dims, dims)) return typed;
        return defaultUnit(dims, this.system);
    }

    private scope(sheet: SheetData): Scope {
        const read = (of: SheetData, cell: string): Value | undefined => {
            const found = this.cell(of, cell);
            if (found.error) throw new CalcError(`${of === sheet ? "" : `${of.name}!`}${cell} has an error`);
            return found.value;
        };
        return {
            ref: (name, cell) => read(this.sheetNamed(name) ?? sheet, cell),
            name: (name) => {
                const at = this.names.get(name);
                return at ? read(at.sheet, at.cell) : this.outsideName(name);
            },
            result: this.outside.result,
            material: this.outside.material,
        };
    }

    private outsideName(name: string): Quantity | undefined {
        const names = this.outside.names;
        if (!names || !Object.hasOwn(names, name)) return undefined;
        const found = names[name];
        if (!found) throw new CalcError(`The material doesn't have ${name.split(".")[1]}: add it to its card`);
        return found;
    }

    private sheetNamed(name: string | undefined): SheetData | undefined {
        if (name === undefined) return undefined;
        const found = this.sheets.find((one) => one.name.toLowerCase() === name.toLowerCase());
        if (!found) throw new CalcError(`There's no sheet called ${name}`);
        return found;
    }

    /** A field's text outside the sheets (a load's magnitude): a quantity, or a formula of the book's names. A plain
     * number is in the field's unit, `unit`. */
    field(text: string, dims: Dims, unit: Unit): { quantity?: Quantity; error?: string } {
        const typed = text.trim();
        if (!typed) return { error: "It's empty" };
        try {
            let value: Quantity;
            if (typed.startsWith("=")) {
                value = quantity(evaluate(parse(typed.slice(1)), this.scope(this.sheets[0] ?? NOWHERE)));
            } else {
                // Where an acceleration's wanted, "3 g" is three times gravity's, not three grams.
                const found = typedQuantity(
                    sameDims(dims, ACCELERATION) ? typed.replace(/(?<![A-Za-z])g$/, "g0") : typed,
                );
                if (!found) throw new CalcError(`${typed} isn't a number: start a formula with =`);
                value = found.unit // no unit of its own: it's in the field's, degrees too
                    ? found.quantity
                    : { value: found.quantity.value * unit.scale + (unit.offset ?? 0), dims };
            }
            if (!sameDims(value.dims, dims))
                throw new CalcError(`It's ${dimsSaid(value.dims)}, and this takes ${dimsSaid(dims)}`);
            return { quantity: value };
        } catch (error) {
            if (!(error instanceof CalcError)) throw error;
            return { error: error.message };
        }
    }

    /** A formula, or a number, of any kind: what a requirement checks. */
    anything(text: string): { quantity?: Quantity; error?: string } {
        const typed = text.trim().replace(/^=/, "");
        if (!typed) return { error: "It's empty" };
        try {
            return { quantity: quantity(evaluate(parse(typed), this.scope(this.sheets[0] ?? NOWHERE))) };
        } catch (error) {
            if (!(error instanceof CalcError)) throw error;
            return { error: error.message };
        }
    }

    /** A formula's line of a hand calculation: as it's written, with the numbers in, and what it comes to. */
    equation(sheet: SheetData, cell: string): { symbolic: Piece; numeric: Piece | null; result: Piece | null } | null {
        const found = this.cell(sheet, cell);
        if (!found.formula) return null;
        const byName: Writer = {
            ref: (node) => this.refSymbol(sheet, node.sheet, node.cell),
            range: (node) => ({ kind: "symbol", text: `${node.from}:${node.to}`, upright: true }),
            name: symbol,
        };
        const shown = (of: CellResult | undefined, otherwise: Piece): Piece =>
            of && typeof of.value === "object" && of.unit ? valuePiece(of.value, of.unit) : otherwise;
        const byValue: Writer = {
            ref: (node) => shown(this.peek(this.sheetNamed(node.sheet) ?? sheet, node.cell), byName.ref(node)),
            range: byName.range,
            name: (name) => {
                const at = this.names.get(name);
                if (at) return shown(this.peek(at.sheet, at.cell), symbol(name));
                const outside = this.outside.names?.[name];
                return outside ? valuePiece(outside, defaultUnit(outside.dims, this.system)) : symbol(name);
            },
            call: (node) => {
                if (node.name !== "result" && node.name !== "material") return undefined;
                try {
                    const value = quantity(evaluate(node, this.scope(sheet)));
                    return valuePiece(value, defaultUnit(value.dims, this.system));
                } catch {
                    return undefined;
                }
            },
        };
        const { value, unit } = found;
        const result: Piece | null =
            typeof value === "object" && unit
                ? valuePiece(value, unit)
                : value === undefined
                  ? null
                  : { kind: "symbol", text: found.shown, upright: true };
        const reads =
            readsOf(found.formula).length > 0 || /"name":"(result|material)"/.test(JSON.stringify(found.formula));
        try {
            return {
                symbolic: typeset(found.formula, byName),
                numeric: reads && result ? typeset(found.formula, byValue) : null,
                result,
            };
        } catch (error) {
            if (error instanceof CalcError)
                return { symbolic: typeset(found.formula, { ...byName, ref: plainRef }), numeric: null, result };
            throw error;
        }
    }

    /** A named cell as a line of a hand calculation, in the pieces it can break between: "σ = F/A", "= 5 kN/20 mm²",
     * "= 250 MPa"; or just what it's given as, "F = 5 kN". */
    line(sheet: SheetData, cell: string): Piece[] {
        const found = this.peek(sheet, cell);
        const name = sheet.cells[cell]?.name;
        const equals: Piece = { kind: "operator", text: "=" };
        const start = name ? [symbol(name), equals] : [];
        if (!found || found.error) return [];
        const made = this.equation(sheet, cell);
        const row = (...of: Piece[]): Piece => ({ kind: "row", of });
        if (!made) {
            const { value, unit } = found;
            const given: Piece =
                typeof value === "object" && unit
                    ? valuePiece(value, unit)
                    : { kind: "symbol", text: found.shown, upright: true };
            return [row(...start, given)];
        }
        const numeric =
            made.numeric && JSON.stringify(made.numeric) !== JSON.stringify(made.result) ? made.numeric : null;
        // A formula of only numbers, "=2*3 mm", says all there is to say once it's worked out.
        return [
            row(...start, made.symbolic),
            ...(numeric ? [row(equals, numeric)] : []),
            ...(made.result && JSON.stringify(made.result) !== JSON.stringify(made.symbolic)
                ? [row(equals, made.result)]
                : []),
        ];
    }

    private peek(sheet: SheetData, cell: string): CellResult | undefined {
        try {
            return this.cell(sheet, cell);
        } catch {
            return undefined;
        }
    }

    private refSymbol(sheet: SheetData, other: string | undefined, cell: string): Piece {
        const of = this.sheetNamed(other) ?? sheet;
        const name = of.cells[cell]?.name;
        return name ? symbol(name) : { kind: "symbol", text: other ? `${other}!${cell}` : cell, upright: true };
    }
}

const plainRef: Writer["ref"] = (node) => ({ kind: "symbol", text: node.cell, upright: true });

/** "5", "5 kN", "1,200 psi", "-3e-4 m": what was typed as a number, with its unit if it has one. */
export function typedQuantity(text: string): { quantity: Quantity; unit?: Unit } | null {
    const found = /^([-+−]?(?:\d[\d,]*\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(.*)$/i.exec(text.trim());
    if (!found) return null;
    const value = Number(found[1]!.replace(/,/g, "").replace("−", "-"));
    if (!Number.isFinite(value)) return null;
    if (!found[2]) return { quantity: { value, dims: NONE } };
    const unit = parseUnit(found[2]);
    return unit && { quantity: { value: value * unit.scale + (unit.offset ?? 0), dims: unit.dims }, unit };
}

/** Functions whose value is of the kind their arguments are. */
const SAME_KIND = new Set(["min", "max", "sum", "average", "abs", "hypot"]);

/** The unit a formula's own quantities are in, where they're all of its kind: "=P*1.5" shows as P does. */
function unitOf(node: Node, named: (name: string) => Unit | undefined): Unit | undefined {
    switch (node.kind) {
        case "number":
            return node.unit;
        case "name":
            return named(node.name);
        case "negate":
            return unitOf(node.of, named);
        case "op": {
            const [left, right] = [unitOf(node.left, named), unitOf(node.right, named)];
            if (node.op === "+" || node.op === "-") return left ?? right;
            if (node.op === "*") return left && right ? undefined : (left ?? right);
            return node.op === "/" && !right ? left : undefined;
        }
        case "call":
            return SAME_KIND.has(node.name) ? node.args.map((one) => unitOf(one, named)).find(Boolean) : undefined;
        default:
            return undefined;
    }
}
