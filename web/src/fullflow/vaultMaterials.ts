import type { MaterialInfo } from "./fluids";

// Which of FullFlow's materials a Vault file's is. Vault's are named as SolidWorks names them ("6061-T6 (SS)", "AISI 316
// Stainless Steel Sheet (SS)"), and FullFlow's its own way ("Aluminum 6061"), so they're matched by alloy, whatever the
// temper or the stock. Only what's surely the same alloy matches: every word of the name has to be the alloy's, or one
// that says nothing against it, so 304L, a casting, or plain "Copper" matches none, and is left for a person to pick.
// The team's (User-defined) match by their exact name, before FullFlow's.

/** FullFlow's materials by the alloy's designation, as a word of a name may say it. */
const ALLOYS: [designation: RegExp, name: string, words: string][] = [
    [/^(al)?6061$|^a96061$/, "Aluminum 6061", "aluminum aluminium al alloy"],
    [/^(al)?7075$|^a97075$/, "Aluminum 7075", "aluminum aluminium al alloy"],
    [/^(ss)?303$|^s30300$/, "Stainless Steel 303", "stainless steel ss aisi type"],
    [/^(ss)?304$|^s30400$/, "Stainless Steel 304", "stainless steel ss aisi type"],
    [/^(ss)?316$|^s31600$/, "Stainless Steel 316", "stainless steel ss aisi type"],
    [/^1018$|^g10180$/, "1018 Carbon Steel", "carbon steel aisi sae mild low"],
    [/^1045$|^g10450$/, "1045 Carbon Steel", "carbon steel aisi sae medium"],
    [/^3140$|^g31400$/, "3140 Low-Alloy Steel", "low alloy steel aisi sae"],
    [/^4140$|^g41400$/, "4140 Steel", "low alloy steel aisi sae chromoly"],
    [/^a286$|^s66286$/, "A286 Steel", "iron base superalloy steel stainless alloy"],
    [/^(in|inconel)?625$|^n06625$/, "Inconel 625", "inconel in alloy nickel superalloy"],
    [/^(in|inconel)?718$|^n07718$/, "Inconel 718", "inconel in alloy nickel superalloy"],
    [/^c101(00)?$/, "Copper C101", "copper ofe oxygen free"],
    [/^c110(00)?$/, "Copper C11000", "copper etp"],
    [/^c172(00)?$/, "Copper C17200", "beryllium copper alloy becu"],
    [/^grcop42$/, "GRCop-42", "copper alloy"],
    [/^grcop84$/, "GRCop-84", "copper alloy"],
];

// Words about how it was made, treated, or sold, which its heat and density hardly depend on.
const ASIDE = new Set(
    (
        "uns astm ams annealed normalized quenched tempered aged solution treated cold hot rolled drawn finished " +
        "extruded wrought bar rod sheet plate tube pipe strip forging sn ss o f"
    ).split(" "),
);
const TEMPER = /^[th]\d{1,5}$/; // T6, T651, H32

const key = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** The reference of the FullFlow or user-defined material a Vault material is; null: none that's surely it. */
export function matchMaterial(name: string, materials: ReadonlyMap<string, MaterialInfo>): string | null {
    const listed = [...materials.values()];
    const exact =
        listed.find((one) => one.custom && key(one.name) === key(name)) ??
        listed.find((one) => key(one.name) === key(name));
    if (exact) {
        return exact.ref;
    }
    const words = key(name)
        .replace(/grcop[\s-]*(\d+)/, "grcop$1")
        .split(/[^a-z0-9.]+/)
        .filter(Boolean)
        .flatMap((word) => word.match(/^(al)?(6061|7075)([th]\d+)$/)?.slice(2) ?? [word]); // 6061T6
    const found = ALLOYS.filter(([designation]) => words.some((word) => designation.test(word)));
    if (found.length !== 1) {
        return null;
    }
    const [designation, alloy, said] = found[0]!;
    const own = new Set(said.split(" "));
    const same = words.every((word) => designation.test(word) || own.has(word) || ASIDE.has(word) || TEMPER.test(word));
    const ref = `material:${alloy}`;
    return same && materials.has(ref) ? ref : null;
}
