// Yansys's sheets: formulas with units, names, and how they're typeset.
import { describe, expect, it } from "vitest";
import { Book, nameTrouble, type CellData, type SheetData } from "../src/yansys/calc/book";
import { toLatex, toMathML } from "../src/yansys/calc/typeset";
import { defaultUnit, parseUnit } from "../src/yansys/calc/units";

function sheet(cells: Record<string, string | CellData>, name = "Loads"): SheetData {
    return {
        id: name,
        name,
        cells: Object.fromEntries(
            Object.entries(cells).map(([cell, data]) => [cell, typeof data === "string" ? { text: data } : data]),
        ),
    };
}

/** What a formula comes to, alone or beside other cells. */
function shown(formula: string, cells: Record<string, string | CellData> = {}): string {
    const one = sheet({ ...cells, Z99: formula });
    const found = new Book([one]).cell(one, "Z99");
    return found.error ?? found.shown;
}

describe("formulas", () => {
    it.each([
        ["=1+2*3", "7"],
        ["=-2^2", "-4"],
        ["=2^3^2", "512"],
        ["=(1+2)*3", "9"],
        ["=10-4-3", "3"],
        ["=12/2/3", "2"],
        ["=0.1+0.2=0.3", "Yes"],
        ["=if(2>1, 5, 1/0)", "5"],
        ["=sin(30 deg)", "0.5"],
        ["=round(2.567, 1)", "2.6"],
        ["=1200000", "1,200,000"],
        ["=2.5e-7", "2.5×10⁻⁷"],
    ])("%s is %s", (formula, value) => expect(shown(formula).replace("−", "-")).toBe(value));

    it.each([
        ["=5 kN / (10 mm * 20 mm)", "25 MPa"], // a force over an area is a stress
        ["=2 kN + 500 N", "2.5 kN"], // in the first one's unit
        ["=300 psi * pi * (0.5 in)^2 / 4", "262 N"],
        ["=sqrt(3 MPa^2 + 4 MPa*4 MPa - 3 MPa^2)", "4 MPa"],
        ["=20 °C + 0 K", "20 °C"],
        ["=2 lbf * 3 in", "0.6779 N·m"],
        ["=30 deg * 2", "60 deg"],
        ["=3 m/s^2 * 2 kg", "6 N"],
    ])("%s is %s", (formula, value) => expect(shown(formula)).toBe(value));

    it.each([
        ["=5 kN + 3 MPa", "Can't add a force and a pressure or stress"],
        ["=sqrt(-1)", "It isn't a real number"],
        ["=1/0", "It divides by zero"],
        ["=foo(1)", "There's no function called foo"],
        ["=P_max*2", "Nothing's called P_max"],
        ["=2*(3+4", "It ends without a )"],
        ["=A1:A3", "A1:A3 is several cells: use sum, max, or the like"],
        ["=sin(3 mm)", "sin needs a plain number, not a length"],
        ["=2 $", "$ isn't something a formula can have"],
        ["=toString", "Nothing's called toString"],
    ])("%s says why it can't be", (formula, why) => expect(shown(formula)).toBe(why));

    it("reads cells, ranges, names, and other sheets", () => {
        const cells = { B1: "10 MPa", B2: "30 MPa", B3: { text: "20 MPa", name: "sigma_a" } };
        expect(shown("=max(B1:B5)", cells)).toBe("30 MPa");
        expect(shown("=average(B1:B3)", cells)).toBe("20 MPa");
        expect(shown("=sigma_a*1.5", cells)).toBe("30 MPa");
        expect(shown("=interp(1.5, C1:C2, B1:B2)", { ...cells, C1: "1", C2: "2" })).toBe("20 MPa");
        const [a, b] = [sheet({ A1: "=Geometry!A1*2" }), sheet({ A1: "4 mm" }, "Geometry")];
        expect(new Book([a, b]).cell(a, "A1").shown).toBe("8 mm");
    });

    it("finds a circle, and a cell that reads an error says which", () => {
        const one = sheet({ A1: "=B1+1", B1: "=A1", C1: "=A1*2", D1: "5" });
        const book = new Book([one]);
        expect(book.cell(one, "A1").error ?? book.cell(one, "B1").error).toMatch(/circle|has an error/);
        expect(book.cell(one, "C1").error).toBe("A1 has an error");
        expect(book.cell(one, "D1").shown).toBe("5");
    });

    it("shows a cell in the unit picked for it, or the book's system", () => {
        const one = sheet({ A1: { text: "=10 kN / 1 mm^2", unit: "ksi" } });
        expect(new Book([one]).cell(one, "A1").shown).toBe("1,450 ksi");
        const two = sheet({ A1: "=100 lbf / (1 in * 1 in)" });
        expect(new Book([two], {}, "US").cell(two, "A1").shown).toBe("100 psi");
    });

    it("reads a load case's result, but a load can't", () => {
        const one = sheet({ A1: '=276 MPa / result("Proof", "max_von_mises")' });
        const result = () => ({ value: 138e6, dims: [-1, 1, -2, 0, 0] as const });
        expect(new Book([one], { result }).cell(one, "A1").shown).toBe("2");
        expect(new Book([one]).cell(one, "A1").error).toMatch(/can't come from a result/);
    });
});

describe("names", () => {
    it.each([
        ["P_max", null],
        ["A1", "own reference"],
        ["kN", "is a unit"],
        ["max", "function's name"],
        ["2x", "starting with a letter"],
        ["taken", "is called taken already"],
    ])("%s", (name, why) => {
        const trouble = nameTrouble(name, [sheet({ A1: { text: "1", name: "taken" } })]);
        if (why) expect(trouble).toContain(why);
        else expect(trouble).toBeNull();
    });
});

describe("a model's field", () => {
    const book = new Book([sheet({ A1: { text: "3 MPa", name: "MEOP" } })]);
    const pressure = parseUnit("MPa")!;
    it("takes a number in its unit, a quantity, or a formula", () => {
        expect(book.field("2", pressure.dims, pressure).quantity?.value).toBe(2e6);
        expect(book.field("100 psi", pressure.dims, pressure).quantity?.value).toBeCloseTo(689475.7, 0);
        expect(book.field("=1.5*MEOP", pressure.dims, pressure).quantity?.value).toBe(4.5e6);
    });
    it("says what's wrong with one it can't take", () => {
        expect(book.field("=MEOP*1 mm^2", pressure.dims, pressure).error).toBe(
            "It's a force, and this takes a pressure or stress",
        );
        expect(book.field("lots", pressure.dims, pressure).error).toContain("isn't a number");
        expect(book.field("", pressure.dims, pressure).error).toBe("It's empty");
    });
});

describe("an equation", () => {
    const one = sheet({
        A1: { text: "2 MPa", name: "P_max" },
        A2: { text: "40 mm", name: "r" },
        A3: { text: "4 mm", name: "t" },
        A4: { text: "=P_max*r/t", name: "sigma_h" },
        A5: "=sqrt(sigma_h^2)*(A3/2)^2",
    });
    const book = new Book([one]);
    it("is as it's written, then with the numbers in, then what it comes to", () => {
        const made = book.equation(one, "A4")!;
        expect(toLatex(made.symbolic)).toBe("\\frac{P_{\\mathrm{max}} \\, r}{t}");
        expect(toLatex(made.numeric!)).toBe("\\frac{2\\,\\mathrm{MPa} \\cdot 40\\,\\mathrm{mm}}{4\\,\\mathrm{mm}}");
        expect(toLatex(made.result!)).toBe("20\\,\\mathrm{MPa}");
    });
    it("brackets what's raised, and has roots and Greek letters", () => {
        const made = book.equation(one, "A5")!;
        expect(toLatex(made.symbolic)).toContain("\\sqrt{{\\sigma_{\\mathrm{h}}}^{2}}");
        expect(toLatex(made.numeric!)).toContain("\\left( 20\\,\\mathrm{MPa} \\right)");
        expect(toMathML(made.symbolic)).toContain("<msub><mi>σ</mi><mtext>h</mtext></msub>");
    });
    it("brackets what's below zero after a sign, or raised", () => {
        const below = sheet({
            A1: { text: "-6", name: "a" },
            A2: { text: "4", name: "b" },
            A3: "=b-a",
            A4: "=a^2+b*a",
        });
        const book = new Book([below]);
        const written = (cell: string) => toLatex(book.equation(below, cell)!.numeric!);
        expect(written("A3")).toBe("4 - \\left( -6 \\right)");
        expect(written("A4")).toMatch(/^\{?\\left\( -6 \\right\)\}?\^\{2\} \+ 4.*\\left\( -6 \\right\)$/);
    });
    it("escapes what's typed", () => {
        const two = sheet({ A1: '=if(1>0, "<img>", "b")' });
        expect(toMathML(new Book([two]).equation(two, "A1")!.symbolic)).not.toContain("<img>");
    });
});

it("shows a quantity in the usual unit for it", () => {
    expect(defaultUnit([-3, 1, 0, 0, 0], "SI").symbol).toBe("g/cm³");
    expect(defaultUnit([1, 1, -2, 0, 0], "US").symbol).toBe("lbf");
    expect(defaultUnit([5, 0, 0, 0, 0], "SI").symbol).toBe("m⁵");
});
