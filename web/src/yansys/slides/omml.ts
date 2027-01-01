// An equation in PowerPoint's own form (OMML), so a slide's can be edited there; and in plain text, for programs that
// don't read it.

import type { Piece } from "../calc/typeset";

const escaped = (text: string) =>
    text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** size: points; ink: the color, as XML. */
export function toOmml(piece: Piece, size: number, ink: string): string {
    const look = (italic: boolean) =>
        `<a:rPr lang="en-US" sz="${Math.round(size * 100)}" i="${italic ? 1 : 0}"><a:solidFill>${ink}</a:solidFill><a:latin typeface="Cambria Math" panose="02040503050406030204" pitchFamily="18" charset="0"/><a:ea typeface="Cambria Math" panose="02040503050406030204" pitchFamily="18" charset="0"/></a:rPr>`;
    const run = (text: string, italic = false) =>
        `<m:r>${italic ? "" : '<m:rPr><m:sty m:val="p"/></m:rPr>'}${look(italic)}<m:t>${escaped(text)}</m:t></m:r>`;
    const control = `<m:ctrlPr>${look(true)}</m:ctrlPr>`;
    const made = (one: Piece): string => {
        switch (one.kind) {
            case "row":
                return one.of.map(made).join("");
            case "number":
                return run(one.text + (one.unit ? (/^[%°]$/.test(one.unit) ? "" : "\u2009") + one.unit : ""));
            case "symbol":
                return run(one.text, !one.upright);
            case "operator":
                return run(one.text);
            case "fraction":
                return `<m:f><m:fPr>${control}</m:fPr><m:num>${made(one.over)}</m:num><m:den>${made(one.under)}</m:den></m:f>`;
            case "power":
                return `<m:sSup><m:sSupPr>${control}</m:sSupPr><m:e>${made(one.base)}</m:e><m:sup>${made(one.power)}</m:sup></m:sSup>`;
            case "subscript":
                return `<m:sSub><m:sSubPr>${control}</m:sSubPr><m:e>${made(one.base)}</m:e><m:sub>${made(one.sub)}</m:sub></m:sSub>`;
            case "root":
                return `<m:rad><m:radPr>${one.index ? "" : '<m:degHide m:val="1"/>'}${control}</m:radPr><m:deg>${one.index ? run(one.index) : ""}</m:deg><m:e>${made(one.of)}</m:e></m:rad>`;
            case "fence":
                return `<m:d><m:dPr><m:begChr m:val="${escaped(one.open)}"/><m:endChr m:val="${escaped(one.close)}"/>${control}</m:dPr><m:e>${made(one.of)}</m:e></m:d>`;
        }
    };
    return made(piece);
}

export function plain(piece: Piece): string {
    const inside = (one: Piece) => (one.kind === "row" || one.kind === "fraction" ? `(${plain(one)})` : plain(one));
    switch (piece.kind) {
        case "row":
            return piece.of
                .map((one) =>
                    one.kind !== "operator" || one.text === ","
                        ? plain(one)
                        : one.text === "\u2009"
                          ? " · "
                          : ` ${one.text} `,
                )
                .join("")
                .trim();
        case "number":
            return piece.unit ? `${piece.text} ${piece.unit}` : piece.text;
        case "symbol":
        case "operator":
            return piece.text;
        case "fraction":
            return `${inside(piece.over)}/${inside(piece.under)}`;
        case "power":
            return `${inside(piece.base)}^${inside(piece.power)}`;
        case "subscript":
            return `${plain(piece.base)}_${plain(piece.sub).replace(/ /g, "_")}`;
        case "root":
            return `${piece.index === "3" ? "∛" : "√"}(${plain(piece.of)})`;
        case "fence":
            return `${piece.open}${plain(piece.of)}${piece.close}`;
    }
}

/** About how wide and tall it is, in ems, which is all that's known before PowerPoint sets it. */
export function sizeOf(piece: Piece): { w: number; h: number } {
    const beside = (all: { w: number; h: number }[]) => ({
        w: all.reduce((sum, one) => sum + one.w, 0),
        h: Math.max(1.2, ...all.map((one) => one.h)),
    });
    switch (piece.kind) {
        case "row":
            return beside(piece.of.map(sizeOf));
        case "number":
            return { w: 0.52 * (piece.text.length + (piece.unit ? piece.unit.length + 0.4 : 0)), h: 1.2 };
        case "symbol":
            return { w: 0.55 * piece.text.length, h: 1.2 };
        case "operator":
            return { w: piece.text === "\u2009" ? 0.17 : 1.1, h: 1.2 };
        case "fraction": {
            const [over, under] = [sizeOf(piece.over), sizeOf(piece.under)];
            return { w: Math.max(over.w, under.w) + 0.2, h: over.h + under.h + 0.15 };
        }
        case "power":
        case "subscript": {
            const [base, small] = [sizeOf(piece.base), sizeOf(piece.kind === "power" ? piece.power : piece.sub)];
            return { w: base.w + 0.72 * small.w, h: base.h + 0.3 * small.h };
        }
        case "root": {
            const of = sizeOf(piece.of);
            return { w: of.w + 0.8, h: of.h + 0.2 };
        }
        case "fence": {
            const of = sizeOf(piece.of);
            return { w: of.w + 0.8, h: of.h };
        }
    }
}
