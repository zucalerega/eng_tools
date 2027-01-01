// A sheet's formulas: text to a tree (parse), a tree to a value (evaluate). The same tree is typeset as an equation
// (typeset.ts), so what's shown is what was worked out.
//
// "=P_max * pi * (D_seat/2)^2", "=sqrt(sigma_h^2 + 3*tau^2)", "=2 MPa * 1.5", "=max(B2:B8)", "=Loads!B4",
// "=RESULT("Proof", "max_von_mises")". Units go after a number; names are cells' own (units, functions, and cell
// references can't be names, so a word is only ever one of them).

import {
    dimsSaid,
    fromUnit,
    NONE,
    parseUnit,
    powDims,
    sameDims,
    timesDims,
    unitNamed,
    type Quantity,
    type Unit,
} from "./units";

export type Value = Quantity | string | boolean;

/** Why a formula has no value, as it's shown in its cell. */
export class CalcError extends Error {}

export type Node =
    | { kind: "number"; value: number; unit?: Unit }
    | { kind: "text"; value: string }
    | { kind: "ref"; sheet?: string; cell: string }
    | { kind: "range"; sheet?: string; from: string; to: string }
    | { kind: "name"; name: string }
    | { kind: "call"; name: string; args: Node[] }
    | { kind: "negate"; of: Node }
    | { kind: "op"; op: Op; left: Node; right: Node };
export type Op = "+" | "-" | "*" | "/" | "^" | "<" | "<=" | ">" | ">=" | "=" | "<>";

// --- parsing ------------------------------------------------------------------------------------------------------

type Token = { type: "number" | "word" | "text" | "quoted" | "symbol"; text: string; at: number };

const WORD = /[\p{L}_°µΩ%][\p{L}\p{N}_.]*/uy;
const NUMBER = /(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/iy;
const SYMBOL = /<=|>=|<>|[-+*/^()=<>,:!·×−]/y;
const LOOKALIKE: Record<string, string> = { "·": "*", "×": "*", "−": "-" };

function tokenize(text: string): Token[] {
    const tokens: Token[] = [];
    let at = 0;
    const take = (pattern: RegExp) => {
        pattern.lastIndex = at;
        return pattern.exec(text)?.[0];
    };
    while (at < text.length) {
        if (/\s/.test(text[at]!)) {
            at++;
            continue;
        }
        let found: string | undefined;
        if ((found = take(NUMBER))) {
            // "5e3" is a number, and "5e" is 5 times... nothing: the word after it says what's wrong.
            tokens.push({ type: "number", text: found, at });
        } else if ((found = take(/"[^"]*"/y))) tokens.push({ type: "text", text: found.slice(1, -1), at });
        else if ((found = take(/'[^']+'/y))) tokens.push({ type: "quoted", text: found.slice(1, -1), at });
        else if ((found = take(WORD))) tokens.push({ type: "word", text: found, at });
        else if ((found = take(SYMBOL))) tokens.push({ type: "symbol", text: LOOKALIKE[found] ?? found, at });
        else throw new CalcError(`${text[at]} isn't something a formula can have`);
        at += found.length;
    }
    return tokens;
}

export const CELL = /^[A-Za-z]{1,2}[1-9]\d{0,3}$/;
const BINDS: Record<string, number> = {
    "=": 1,
    "<>": 1,
    "<": 1,
    "<=": 1,
    ">": 1,
    ">=": 1,
    "+": 2,
    "-": 2,
    "*": 3,
    "/": 3,
};

/** A formula's tree, from its text without the leading "=". */
export function parse(text: string): Node {
    const tokens = tokenize(text);
    let at = 0;
    const is = (symbol: string, ahead = 0) =>
        tokens[at + ahead]?.type === "symbol" && tokens[at + ahead]!.text === symbol;
    const expect = (symbol: string) => {
        if (!is(symbol))
            throw new CalcError(
                at < tokens.length ? `${tokens[at]!.text}: expected ${symbol} here` : `It ends without a ${symbol}`,
            );
        at++;
    };
    const expression = (binding: number): Node => {
        let left = unary();
        for (;;) {
            const token = tokens[at];
            const power = token?.type === "symbol" ? BINDS[token.text] : undefined;
            if (!token || power === undefined || power < binding) return left;
            at++;
            left = { kind: "op", op: token.text as Op, left, right: expression(power + 1) };
        }
    };
    const unary = (): Node => {
        if (is("-")) {
            at++;
            const of = unary(); // -x^2 is -(x^2)
            // -183 °C is a temperature of its own, not 183 °C's taken from nothing.
            return of.kind === "number" && of.unit?.offset ? { ...of, value: -of.value } : { kind: "negate", of };
        }
        if (is("+")) {
            at++;
            return unary();
        }
        const base = primary();
        if (!is("^")) return base;
        at++;
        return { kind: "op", op: "^", left: base, right: unary() }; // from the right, as 2^3^2 is
    };
    const cell = (sheet?: string): Node => {
        const from = tokens[at++]!.text.toUpperCase();
        if (!is(":")) return { kind: "ref", sheet, cell: from };
        at++;
        const to = tokens[at++]?.text ?? "";
        if (!CELL.test(to)) throw new CalcError(`${from}: needs a cell after the colon, as in ${from}:B9`);
        return { kind: "range", sheet, from, to: to.toUpperCase() };
    };
    const primary = (): Node => {
        const token = tokens[at];
        if (!token) throw new CalcError("It ends too soon");
        if (token.type === "number") {
            at++;
            const unit = unitAhead();
            return { kind: "number", value: Number(token.text), unit };
        }
        if (token.type === "text") {
            at++;
            return { kind: "text", value: token.text };
        }
        if ((token.type === "word" || token.type === "quoted") && is("!", 1)) {
            at += 2;
            if (!CELL.test(tokens[at]?.text ?? ""))
                throw new CalcError(`${token.text}!: needs a cell, as in ${token.text}!B4`);
            return cell(token.text);
        }
        if (token.type === "word") {
            if (is("(", 1)) {
                at += 2;
                const args: Node[] = [];
                while (!is(")")) {
                    args.push(expression(0));
                    if (is(",")) at++;
                    else if (!is(")")) expect(")");
                }
                at++;
                return { kind: "call", name: token.text.toLowerCase(), args };
            }
            if (CELL.test(token.text)) return cell();
            at++;
            return { kind: "name", name: token.text };
        }
        if (is("(")) {
            at++;
            const inside = expression(0);
            expect(")");
            return inside;
        }
        throw new CalcError(`${token.text} isn't expected here`);
    };
    /** The unit after a number: "5 kN", "3 N*m/s^2", as far as what follows is units. */
    const unitAhead = (): Unit | undefined => {
        const known = (ahead: number) =>
            tokens[at + ahead]?.type === "word" && !is("(", ahead + 1) && unitNamed(tokens[at + ahead]!.text);
        if (!known(0)) return undefined;
        let text = "";
        for (;;) {
            text += tokens[at++]!.text;
            if (is("^")) {
                const minus = is("-", 1) ? 1 : 0;
                const power = tokens[at + 1 + minus];
                if (power?.type !== "number" || !/^\d+$/.test(power.text))
                    throw new CalcError("A unit's power has to be a whole number");
                text += `^${minus ? "-" : ""}${power.text}`;
                at += 2 + minus;
            }
            if ((is("*") || is("/")) && known(1)) text += tokens[at++]!.text;
            else break;
        }
        return parseUnit(text) ?? undefined;
    };
    const made = expression(0);
    if (at < tokens.length) throw new CalcError(`${tokens[at]!.text} isn't expected here`);
    return made;
}

// --- evaluating ---------------------------------------------------------------------------------------------------

/** What a formula reads beyond itself: the book's cells and names, and an analysis's results and material. */
export interface Scope {
    ref(sheet: string | undefined, cell: string): Value | undefined; // undefined: it's empty
    name(name: string): Value | undefined; // undefined: there's no such name
    result?(caseName: string, measure: string): Quantity; // throws a CalcError where there's none
    material?(property: string, at: Quantity): Quantity; // and so does this
}

const plain = (value: number): Quantity => ({ value, dims: NONE });

export function quantity(value: Value | undefined): Quantity {
    if (value === undefined) return plain(0); // an empty cell, as in every spreadsheet
    if (typeof value === "object") return value;
    if (typeof value === "string") throw new CalcError(`"${value}" is text, not a number`);
    throw new CalcError("It's true or false, not a number");
}

function number(value: Value | undefined, what: string): number {
    const found = quantity(value);
    if (!sameDims(found.dims, NONE)) throw new CalcError(`${what} needs a plain number, not ${dimsSaid(found.dims)}`);
    return found.value;
}

function truth(value: Value | undefined): boolean {
    if (typeof value === "boolean") return value;
    throw new CalcError("It needs something true or false, as A1 > B1 is");
}

function matched(left: Quantity, right: Quantity, doing: string): void {
    if (!sameDims(left.dims, right.dims))
        throw new CalcError(`Can't ${doing} ${dimsSaid(left.dims)} and ${dimsSaid(right.dims)}`);
}

const finite = (value: number): number => {
    if (Number.isNaN(value)) throw new CalcError("It isn't a real number");
    if (!Number.isFinite(value)) throw new CalcError("It divides by zero, or is too large");
    return value;
};

type Fn = { args: [number, number]; run: (args: (Value | undefined)[]) => Value };
const many = Infinity;
const ofNumber = (what: string, run: (x: number) => number): Fn => ({
    args: [1, 1],
    run: ([x]) => plain(finite(run(number(x, what)))),
});
const ofAll = (run: (values: number[]) => number): Fn => ({
    args: [1, many],
    run: (args) => {
        const all = args.filter((one) => one !== undefined).map(quantity);
        if (!all.length) throw new CalcError("There's nothing in those cells");
        all.forEach((one) => matched(all[0]!, one, "compare"));
        return { value: run(all.map((one) => one.value)), dims: all[0]!.dims };
    },
});

/** By name, lowercase. `if`, `interp`, `material`, `result`, and `pi` are evaluate's own. */
const FUNCTIONS: Record<string, Fn> = {
    sqrt: { args: [1, 1], run: ([x]) => power(quantity(x), 0.5) },
    cbrt: {
        args: [1, 1],
        run: ([x]) => ({ value: Math.cbrt(quantity(x).value), dims: powDims(quantity(x).dims, 1 / 3) }),
    },
    abs: { args: [1, 1], run: ([x]) => ({ ...quantity(x), value: Math.abs(quantity(x).value) }) },
    sin: ofNumber("sin", Math.sin),
    cos: ofNumber("cos", Math.cos),
    tan: ofNumber("tan", Math.tan),
    asin: ofNumber("asin", Math.asin),
    acos: ofNumber("acos", Math.acos),
    atan: ofNumber("atan", Math.atan),
    sinh: ofNumber("sinh", Math.sinh),
    cosh: ofNumber("cosh", Math.cosh),
    tanh: ofNumber("tanh", Math.tanh),
    exp: ofNumber("exp", Math.exp),
    ln: ofNumber("ln", Math.log),
    log10: ofNumber("log10", Math.log10),
    min: ofAll((all) => Math.min(...all)),
    max: ofAll((all) => Math.max(...all)),
    sum: ofAll((all) => all.reduce((a, b) => a + b, 0)),
    average: ofAll((all) => all.reduce((a, b) => a + b, 0) / all.length),
    count: { args: [1, many], run: (args) => plain(args.filter((one) => typeof one === "object").length) },
    atan2: {
        args: [2, 2],
        run: ([y, x]) => {
            matched(quantity(y), quantity(x), "take atan2 of");
            return plain(Math.atan2(quantity(y).value, quantity(x).value));
        },
    },
    hypot: ofAll((all) => Math.hypot(...all)),
    round: { args: [1, 2], run: ([x, places]) => stepped(Math.round, x, places) },
    ceil: { args: [1, 1], run: ([x]) => stepped(Math.ceil, x, undefined) },
    floor: { args: [1, 1], run: ([x]) => stepped(Math.floor, x, undefined) },
    and: { args: [1, many], run: (args) => args.every(truth) },
    or: { args: [1, many], run: (args) => args.some(truth) },
    not: { args: [1, 1], run: ([x]) => !truth(x) },
};
/** Every function, for the sheet's help and for what a name can't be. */
export const FUNCTION_NAMES = [...Object.keys(FUNCTIONS), "if", "interp", "material", "result"].sort();

function stepped(step: (x: number) => number, x: Value | undefined, places: Value | undefined): Quantity {
    const scale = 10 ** (places === undefined ? 0 : number(places, "round's places"));
    return plain(step(number(x, "round, ceil, and floor") * scale) / scale);
}

function power(base: Quantity, exponent: number): Quantity {
    return { value: finite(base.value ** exponent), dims: powDims(base.dims, exponent) };
}

export function evaluate(node: Node, scope: Scope): Value {
    switch (node.kind) {
        case "number":
            return node.unit ? fromUnit(node.value, node.unit) : plain(node.value);
        case "text":
            return node.value;
        case "ref": {
            const found = scope.ref(node.sheet, node.cell);
            return found === undefined ? plain(0) : found;
        }
        case "range":
            throw new CalcError(`${node.from}:${node.to} is several cells: use sum, max, or the like`);
        case "name": {
            if (node.name.toLowerCase() === "pi" || node.name === "π") return plain(Math.PI);
            const found = scope.name(node.name);
            if (found === undefined) throw new CalcError(`Nothing's called ${node.name}`);
            return found;
        }
        case "negate": {
            const of = quantity(evaluate(node.of, scope));
            return { ...of, value: -of.value };
        }
        case "op":
            return operate(node.op, evaluate(node.left, scope), evaluate(node.right, scope));
        case "call":
            return call(node.name, node.args, scope);
    }
}

function operate(op: Op, a: Value, b: Value): Value {
    if (op === "=" || op === "<>") {
        if (typeof a !== "object" || typeof b !== "object") return (a === b) === (op === "=");
    }
    const [left, right] = [quantity(a), quantity(b)];
    switch (op) {
        case "+":
        case "-":
            matched(left, right, op === "+" ? "add" : "subtract");
            return { value: op === "+" ? left.value + right.value : left.value - right.value, dims: left.dims };
        case "*":
            return { value: finite(left.value * right.value), dims: timesDims(left.dims, right.dims) };
        case "/":
            if (right.value === 0) throw new CalcError("It divides by zero");
            return { value: finite(left.value / right.value), dims: timesDims(left.dims, right.dims, -1) };
        case "^":
            return power(left, number(right, "A power"));
        default: {
            matched(left, right, "compare");
            const [x, y] = [left.value, right.value];
            // To floating point's grain, so 0.1 + 0.2 = 0.3.
            const same = Math.abs(x - y) <= 1e-12 * Math.max(Math.abs(x), Math.abs(y));
            if (op === "=") return same;
            if (op === "<>") return !same;
            if (op === "<=") return x < y || same;
            if (op === ">=") return x > y || same;
            return !same && (op === "<" ? x < y : x > y);
        }
    }
}

/** A range's cells, row by row. */
export function cellsOf(from: string, to: string): string[] {
    const [a, b] = [place(from), place(to)];
    const cells: string[] = [];
    for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row++)
        for (let column = Math.min(a.column, b.column); column <= Math.max(a.column, b.column); column++)
            cells.push(cellAt(column, row));
    return cells;
}

/** "B4" as its column and row, each from 0. */
export function place(cell: string): { column: number; row: number } {
    const [, letters = "", digits] = /^([A-Z]+)(\d+)$/.exec(cell)!;
    let column = 0;
    for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
    return { column: column - 1, row: Number(digits) - 1 };
}

export function columnName(column: number): string {
    const last = String.fromCharCode(65 + (column % 26));
    return column < 26 ? last : columnName(Math.floor(column / 26) - 1) + last;
}

export const cellAt = (column: number, row: number): string => `${columnName(column)}${row + 1}`;

const valuesOf = (node: Node, scope: Scope): (Value | undefined)[] =>
    node.kind === "range"
        ? cellsOf(node.from, node.to).map((cell) => scope.ref(node.sheet, cell))
        : [node.kind === "ref" ? scope.ref(node.sheet, node.cell) : evaluate(node, scope)];

function call(name: string, args: Node[], scope: Scope): Value {
    const many = (least: number, most: number) => {
        if (args.length < least || args.length > most)
            throw new CalcError(
                `${name} takes ${least === most ? least : `${least} to ${most}`} values, not ${args.length}`,
            );
    };
    if (name === "if") {
        many(3, 3);
        return evaluate(truth(evaluate(args[0]!, scope)) ? args[1]! : args[2]!, scope);
    }
    if (name === "result") {
        many(2, 2);
        const [caseName, measure] = args.map((one) => evaluate(one, scope));
        if (typeof caseName !== "string" || typeof measure !== "string")
            throw new CalcError('result takes a load case and a measure, in quotes: result("Proof", "max_von_mises")');
        if (!scope.result) throw new CalcError("A load can't come from a result: it's what the result comes from");
        return scope.result(caseName, measure);
    }
    if (name === "material") {
        many(2, 2);
        const [property, at] = args.map((one) => evaluate(one, scope));
        if (typeof property !== "string" || typeof at !== "object")
            throw new CalcError(
                'material takes a property, in quotes, and a temperature: material("yield_strength", 90 K)',
            );
        if (!scope.material) throw new CalcError("There's no material here");
        return scope.material(property, at);
    }
    if (name === "interp") {
        many(3, 3);
        return interpolate(quantity(evaluate(args[0]!, scope)), valuesOf(args[1]!, scope), valuesOf(args[2]!, scope));
    }
    const known = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (!known) throw new CalcError(`There's no function called ${name}`);
    const values = args.flatMap((one) => valuesOf(one, scope));
    if (values.length < known.args[0] || values.length > known.args[1])
        throw new CalcError(
            `${name} takes ${known.args[0]} value${known.args[0] > 1 ? "s" : ""}${known.args[1] > known.args[0] ? " or more" : ""}, not ${values.length}`,
        );
    return known.run(values);
}

/** Between a table's rows, whose first column goes up. Outside it there's no value: a table doesn't say what's there. */
function interpolate(at: Quantity, xs: (Value | undefined)[], ys: (Value | undefined)[]): Quantity {
    if (xs.length !== ys.length || xs.length < 2)
        throw new CalcError("interp needs two columns of the same length, at least 2 rows");
    const [x, y] = [xs.map(quantity), ys.map(quantity)];
    x.forEach((one) => matched(at, one, "look up"));
    y.forEach((one) => matched(y[0]!, one, "interpolate between"));
    for (let i = 1; i < x.length; i++) {
        if (x[i]!.value <= x[i - 1]!.value) throw new CalcError("interp needs its first column to go up, row by row");
        if (at.value >= x[i - 1]!.value && at.value <= x[i]!.value) {
            const share = (at.value - x[i - 1]!.value) / (x[i]!.value - x[i - 1]!.value);
            return { value: y[i - 1]!.value + share * (y[i]!.value - y[i - 1]!.value), dims: y[0]!.dims };
        }
    }
    throw new CalcError("It's outside interp's table");
}

/** Everything a tree reads: its cells, and its names. */
export function readsOf(node: Node): Node[] {
    switch (node.kind) {
        case "ref":
        case "range":
        case "name":
            return [node];
        case "negate":
            return readsOf(node.of);
        case "op":
            return [...readsOf(node.left), ...readsOf(node.right)];
        case "call":
            return node.args.flatMap(readsOf);
        default:
            return [];
    }
}
