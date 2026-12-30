import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// FullFlow's drawing has to show on its page in light and in dark, whether dark is the computer's or chosen: the colors
// the stylesheets set for each, read from them, as the tests' browser doesn't lay out or color a page.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const site = read("../src/styles.css");
const fullflow = read("../src/fullflow/fullflow.css");

/** The custom properties a stylesheet's rules with just this selector set. */
function set(css: string, selector: string): Record<string, string> {
    const found: Record<string, string> = {};
    for (const [, chosen, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (chosen!.trim() === selector) {
            for (const [, name, value] of body!.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
                found[name!] = value!.trim();
            }
        }
    }
    return found;
}

function brightness(color: string): number {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
    if (!hex) {
        throw new Error(`${color} isn't a hex color`);
    }
    const full = hex.length === 3 ? [...hex].map((one) => one + one).join("") : hex;
    const [r, g, b] = [0, 2, 4].map((at) => {
        const part = parseInt(full.slice(at, at + 2), 16) / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** How much two colors stand apart, from 1 (the same) to 21 (black on white), as WCAG has it. */
function contrast(one: string, other: string): number {
    const [dark, light] = [brightness(one), brightness(other)].sort((a, b) => a - b);
    return (light! + 0.05) / (dark! + 0.05);
}

const light = { ...set(site, ":root"), ...set(fullflow, ".ff-editor") };

test.each([
    ["light", light],
    [
        "dark, as the computer is",
        {
            ...light,
            ...set(site, ':root:not([data-theme="light"])'),
            ...set(fullflow, ':root:not([data-theme="light"]) .ff-editor'),
        },
    ],
    [
        "dark, as chosen",
        { ...light, ...set(site, ':root[data-theme="dark"]'), ...set(fullflow, ':root[data-theme="dark"] .ff-editor') },
    ],
])("the drawing shows on its page: %s", (_, colors: Record<string, string>) => {
    const color = (name: string): string => {
        const value = colors[name]!;
        const other = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
        return other ? color(other) : value;
    };
    // On the canvas, and in a part's box: its lines and glyphs; and those of what's selected.
    for (const behind of ["--bg", "--surface"]) {
        expect(contrast(color("--ff-ink"), color(behind))).toBeGreaterThan(7);
        expect(contrast(color("--accent"), color(behind))).toBeGreaterThan(4.5);
    }
});
