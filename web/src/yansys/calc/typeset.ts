// A formula as an equation: its tree to the pieces an equation's made of (rows, fractions, powers, roots), and those to
// MathML, for the page, and LaTeX, for a report someone's writing. Two trees come of each formula: as it's written,
// "σ_h = P r / t", and with the numbers in, "= 2 MPa · 40 mm / 3 mm".

import { formatNumber, formatQuantity, type Quantity, type Unit } from "./units";
import type { Node, Op } from "./formula";

export type Piece =
    | { kind: "row"; of: Piece[] }
    | { kind: "number"; text: string; unit?: string }
    | { kind: "symbol"; text: string; upright?: boolean } // a variable, or upright: a function's name, or words
    | { kind: "operator"; text: string }
    | { kind: "fraction"; over: Piece; under: Piece }
    | { kind: "power"; base: Piece; power: Piece }
    | { kind: "subscript"; base: Piece; sub: Piece }
    | { kind: "root"; of: Piece; index?: string }
    | { kind: "fence"; of: Piece; open: string; close: string };

const GREEK: Record<string, string> = {
    alpha: "α",
    beta: "β",
    gamma: "γ",
    delta: "δ",
    epsilon: "ε",
    eta: "η",
    theta: "θ",
    kappa: "κ",
    lambda: "λ",
    mu: "μ",
    nu: "ν",
    xi: "ξ",
    pi: "π",
    rho: "ρ",
    sigma: "σ",
    tau: "τ",
    phi: "φ",
    psi: "ψ",
    omega: "ω",
    Gamma: "Γ",
    Delta: "Δ",
    Theta: "Θ",
    Lambda: "Λ",
    Sigma: "Σ",
    Phi: "Φ",
    Psi: "Ψ",
    Omega: "Ω",
};
const letter = (text: string): string => (Object.hasOwn(GREEK, text) ? GREEK[text]! : text);

/** A cell's name as a symbol: sigma_h is σ with an h below; P_max_op, P with "max op". */
export function symbol(name: string): Piece {
    const [base = name, ...sub] = name.split(/[_.]/).filter(Boolean);
    const main: Piece = { kind: "symbol", text: letter(base), upright: letter(base).length > 1 };
    if (!sub.length) return main;
    return { kind: "subscript", base: main, sub: { kind: "symbol", text: sub.map(letter).join(" "), upright: true } };
}

/** How each thing a formula reads is written: by name, or by its value. */
export interface Writer {
    ref(node: Extract<Node, { kind: "ref" }>): Piece;
    range(node: Extract<Node, { kind: "range" }>): Piece;
    name(name: string): Piece;
    call?(node: Extract<Node, { kind: "call" }>): Piece | undefined; // a call that's written as a value: result()
}

const row = (...of: Piece[]): Piece => ({ kind: "row", of });
const operator = (text: string): Piece => ({ kind: "operator", text });
const fence = (of: Piece, open = "(", close = ")"): Piece => ({ kind: "fence", of, open, close });

const below = (piece: Piece) => piece.kind === "number" && /^[-−]/.test(piece.text);

const BINDS: Record<Op, number> = {
    "=": 1,
    "<>": 1,
    "<": 1,
    "<=": 1,
    ">": 1,
    ">=": 1,
    "+": 2,
    "-": 2,
    "*": 3,
    "/": 4,
    "^": 5,
};
const SIGNS: Record<string, string> = { "-": "−", "<=": "≤", ">=": "≥", "<>": "≠" };
const FENCED: Record<string, [string, string]> = { abs: ["|", "|"], ceil: ["⌈", "⌉"], floor: ["⌊", "⌋"] };

export function typeset(node: Node, writer: Writer): Piece {
    const inside = (child: Node, least: number): Piece => {
        const made = typeset(child, writer);
        const binds = child.kind === "op" ? BINDS[child.op] : child.kind === "negate" ? 2 : 9;
        return binds < least ? fence(made) : made;
    };
    /** What comes after a sign: a value below zero's in brackets, 4 − (−6), not 4 − −6. */
    const after = (child: Node, least: number): Piece => {
        const made = inside(child, least);
        return below(made) ? fence(made) : made;
    };
    switch (node.kind) {
        case "number":
            return { kind: "number", text: formatNumber(node.value, 8), unit: node.unit?.symbol };
        case "text":
            return { kind: "symbol", text: node.value, upright: true };
        case "ref":
            return writer.ref(node);
        case "range":
            return writer.range(node);
        case "name":
            return node.name.toLowerCase() === "pi" || node.name === "π"
                ? { kind: "symbol", text: "π" }
                : writer.name(node.name);
        case "negate":
            return row(operator("−"), after(node.of, 3));
        case "op": {
            const { op, left, right } = node;
            if (op === "/") return { kind: "fraction", over: typeset(left, writer), under: typeset(right, writer) };
            if (op === "^") {
                const base = inside(left, 9);
                // A value with a unit, or a fraction, is raised in brackets: (5 mm)², not 5 mm².
                const whole =
                    base.kind === "number" && (base.unit || below(base) || base.text.includes("×"))
                        ? fence(base)
                        : base;
                return { kind: "power", base: whole, power: typeset(right, writer) };
            }
            if (op === "*") {
                const [a, b] = [inside(left, 3), after(right, 3)];
                return row(a, operator(needsDot(a, b) ? "·" : "\u2009"), b);
            }
            const least = op === "-" ? 3 : BINDS[op];
            return row(inside(left, BINDS[op]), operator(SIGNS[op] ?? op), after(right, least));
        }
        case "call": {
            const written = writer.call?.(node);
            if (written) return written;
            const args = node.args.map((one) => typeset(one, writer));
            if (node.name === "sqrt" && args.length === 1) return { kind: "root", of: args[0]! };
            if (node.name === "cbrt" && args.length === 1) return { kind: "root", of: args[0]!, index: "3" };
            if (Object.hasOwn(FENCED, node.name) && args.length === 1) return fence(args[0]!, ...FENCED[node.name]!);
            const listed = args.flatMap((one, i) => (i ? [operator(","), one] : [one]));
            return row({ kind: "symbol", text: node.name, upright: true }, fence(row(...listed)));
        }
    }
}

/** Two variables side by side multiply without a sign, as they're written by hand; numbers need one. */
function needsDot(left: Piece, right: Piece): boolean {
    const first = (piece: Piece): Piece =>
        piece.kind === "row"
            ? first(piece.of[0]!)
            : piece.kind === "power" || piece.kind === "subscript"
              ? first(piece.base)
              : piece;
    const last = (piece: Piece): Piece => (piece.kind === "row" ? last(piece.of[piece.of.length - 1]!) : piece);
    const [a, b] = [last(left), first(right)];
    if (b.kind === "number") return true;
    return (a.kind === "number" && Boolean(a.unit)) || (a.kind === "symbol" && Boolean(a.upright));
}

export function valuePiece(value: Quantity, unit: Unit, digits = 4): Piece {
    const text = formatQuantity(value, { ...unit, symbol: "" }, digits);
    return { kind: "number", text, unit: unit.symbol || undefined };
}

// --- MathML -------------------------------------------------------------------------------------------------------

const escaped = (text: string) =>
    text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Units upright, their powers raised: "N/mm²" has them in the text already. */
const unitML = (unit: string) =>
    `<mspace width="${unit === "%" || unit === "°" ? "0" : "0.2em"}"/><mtext>${escaped(unit)}</mtext>`;

export function toMathML(piece: Piece): string {
    switch (piece.kind) {
        case "row":
            return `<mrow>${piece.of.map(toMathML).join("")}</mrow>`;
        case "number":
            return `<mrow><mn>${escaped(piece.text)}</mn>${piece.unit ? unitML(piece.unit) : ""}</mrow>`;
        case "symbol":
            return piece.upright ? `<mtext>${escaped(piece.text)}</mtext>` : `<mi>${escaped(piece.text)}</mi>`;
        case "operator":
            return `<mo>${escaped(piece.text)}</mo>`;
        case "fraction":
            return `<mfrac>${toMathML(piece.over)}${toMathML(piece.under)}</mfrac>`;
        case "power":
            return `<msup>${toMathML(piece.base)}${toMathML(piece.power)}</msup>`;
        case "subscript":
            return `<msub>${toMathML(piece.base)}${toMathML(piece.sub)}</msub>`;
        case "root":
            return piece.index
                ? `<mroot>${toMathML(piece.of)}<mn>${escaped(piece.index)}</mn></mroot>`
                : `<msqrt>${toMathML(piece.of)}</msqrt>`;
        case "fence":
            return `<mrow><mo fence="true">${escaped(piece.open)}</mo>${toMathML(piece.of)}<mo fence="true">${escaped(piece.close)}</mo></mrow>`;
    }
}

// --- LaTeX --------------------------------------------------------------------------------------------------------

const TEX_LETTERS: Record<string, string> = Object.fromEntries(
    Object.entries(GREEK).map(([name, char]) => [char, `\\${name}`]),
);
const TEX_OPERATORS: Record<string, string> = {
    "−": "-",
    "·": "\\cdot",
    "\u2009": "\\,",
    "≤": "\\le",
    "≥": "\\ge",
    "≠": "\\ne",
};
const TEX_FENCES: Record<string, string> = { "⌈": "\\lceil", "⌉": "\\rceil", "⌊": "\\lfloor", "⌋": "\\rfloor" };
const POWERS = "⁰¹²³⁴⁵⁶⁷⁸⁹⁻";

/** Text in \text{} or \mathrm{}, with raised digits and the like as LaTeX has them. */
function texText(text: string): string {
    return [...text]
        .map((c) => {
            const raised = POWERS.indexOf(c);
            if (raised >= 0) return `^{${raised === 10 ? "-" : raised}}`;
            if (c === "·") return "{\\cdot}";
            if (c === "°") return "^{\\circ}";
            if (c === "µ") return "\\mu ";
            if (TEX_LETTERS[c]) return `${TEX_LETTERS[c]} `;
            return /[%&#$_{}]/.test(c) ? `\\${c}` : c === "−" ? "-" : c === "×" ? "\\times " : c === " " ? "\\ " : c;
        })
        .join("")
        .replace(/\}\^\{/g, "");
}

export function toLatex(piece: Piece): string {
    switch (piece.kind) {
        case "row":
            return piece.of.map(toLatex).join(" ");
        case "number":
            return texText(piece.text).replace(/,/g, "{,}") + (piece.unit ? `\\,\\mathrm{${texText(piece.unit)}}` : "");
        case "symbol":
            if (piece.upright) return `\\mathrm{${texText(piece.text)}}`;
            return TEX_LETTERS[piece.text] ?? piece.text;
        case "operator":
            return TEX_OPERATORS[piece.text] ?? piece.text;
        case "fraction":
            return `\\frac{${toLatex(piece.over)}}{${toLatex(piece.under)}}`;
        case "power":
            return `{${toLatex(piece.base)}}^{${toLatex(piece.power)}}`;
        case "subscript":
            return `${toLatex(piece.base)}_{${toLatex(piece.sub)}}`;
        case "root":
            return piece.index ? `\\sqrt[${piece.index}]{${toLatex(piece.of)}}` : `\\sqrt{${toLatex(piece.of)}}`;
        case "fence":
            return `\\left${TEX_FENCES[piece.open] ?? piece.open} ${toLatex(piece.of)} \\right${TEX_FENCES[piece.close] ?? piece.close}`;
    }
}
