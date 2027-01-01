import type { Shape } from "./fea/shape";
import { lookOf } from "./looks";
import type { LoadCase } from "./model";
import type { Study } from "./resolve";
import { View, type Shown } from "./View";
import { FIRST_SHOWING, shownOf, type Solved } from "./ViewPane";

// Pictures of an analysis, for its report and its slides, drawn out of sight.

export interface Picture {
    url: string; // a PNG, clear around the part
}
export interface Pictures {
    part: Picture;
    setup: Picture; // with its supports and loads
    cases: (Picture & { one: LoadCase; shown: Shown })[]; // each load case solved since the page opened
}

/** Its yield strength, in MPa. */
export const strengthOf = (study: Study, one: LoadCase | null): number | null => {
    const strength = one && study.cases.get(one.id)?.material?.yield_strength;
    return strength ? strength / 1e6 : null;
};

export function pictures(
    study: Study,
    shape: Shape,
    solved: ReadonlyMap<string, Solved>,
    [width, height] = [900, 560],
): Pictures | null {
    const box = document.createElement("div");
    box.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px`;
    document.body.append(box);
    let view: View | null = null;
    try {
        view = new View(box, { pick: () => undefined, probe: () => undefined, hover: () => undefined });
        view.setShape(shape);
        const part = { url: view.picture() };
        view.setLook(lookOf(study, shape, { kind: "part" }));
        const setup = { url: view.picture() };
        const cases: Pictures["cases"] = [];
        for (const one of study.model.cases) {
            const its = study.results.has(one.id) ? solved.get(one.id) : undefined;
            const shown = its && shownOf(one, its, FIRST_SHOWING, shape, strengthOf(study, one));
            if (!shown) continue;
            view.setResult(shown);
            cases.push({ url: view.picture(), one, shown });
        }
        return { part, setup, cases };
    } catch {
        return null; // no WebGL: it goes without
    } finally {
        view?.dispose();
        box.remove();
    }
}
