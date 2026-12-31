import type { ReactNode } from "react";
import { formatNumber } from "./calc/units";
import { elementCount, elementNodes, kindOf, metricOf, METRICS, nodeCount, volumeOf, type Mesh } from "./fea/mesh";
import { FIELDS, fieldValues, type FieldKey } from "./fea/results";
import type { LoadCase, Model } from "./model";
import { LENGTH, said } from "./resolve";
import type { Solved } from "./ViewPane";

// The nodes or elements picked out of a mesh or a result, and what's known of each.

export interface Chosen {
    kind: "node" | "element";
    ids: number[]; // from 0; they're shown from 1, as the solver numbers them
}
const MOST_ROWS = 100;
/** What one node's told in full, of a static load case. */
const TOLD: FieldKey[] = [
    "displacement",
    "ux",
    "uy",
    "uz",
    "von_mises",
    "principal_max",
    "principal_min",
    "yield_factor",
];
const name = (kind: Chosen["kind"], id: number) => `${kind === "node" ? "Node" : "Element"} ${whole(id + 1)}`;
const whole = (count: number) => count.toLocaleString("en-US");

export function Probe({
    chosen,
    mesh,
    solved,
    one,
    values,
    title,
    say,
    model,
    strength,
    mode,
    onClear,
}: {
    chosen: Chosen;
    mesh: Mesh;
    solved: Solved | null; // null: the mesh alone
    one: LoadCase | null;
    values: Float32Array | null; // what's shown, at each node
    title: string; // what that is
    say: (value: number, field?: FieldKey) => string;
    model: Model;
    strength: number | null;
    mode: number;
    onClear: () => void;
}) {
    const ids = chosen.ids.filter((id) => id < (chosen.kind === "node" ? nodeCount(mesh) : elementCount(mesh)));
    if (!ids.length) return null;
    const length = (mm: number) => said({ value: mm / 1e3, dims: LENGTH }, model, 5);
    const place = (id: number) => [0, 1, 2].map((k) => mesh.nodes[3 * id + k]!);
    /** What's shown, at a node, or over an element's nodes. */
    const its = (id: number): number[] =>
        !values
            ? []
            : chosen.kind === "node"
              ? [values[id]!]
              : Array.from(elementNodes(mesh, id), (node) => values[node]!);
    const mean = (all: number[]) => all.reduce((sum, value) => sum + value, 0) / all.length;
    const facts: [string, ReactNode][] = [];
    if (ids.length === 1) {
        const [id] = ids as [number];
        if (chosen.kind === "node") {
            place(id).forEach((x, k) => facts.push([`${"XYZ"[k]} coordinate`, length(x)]));
            if (solved && one?.type === "static")
                for (const key of TOLD) {
                    const all = fieldValues(solved.solution.fields, key, mode, strength);
                    if (all) facts.push([FIELDS[key].label, say(all[id]!, key)]);
                }
            else if (values && solved) facts.push([title, say(values[id]!)]);
        } else {
            const nodes = elementNodes(mesh, id);
            facts.push(["Type", kindOf(mesh, id).name]);
            facts.push(["Nodes", Array.from(nodes, (node) => node + 1).join(", ")]);
            facts.push(["Volume", said({ value: volumeOf(mesh, id) * 1e-9, dims: [3, 0, 0, 0, 0] }, model, 3)]);
            for (const metric of ["quality", "aspect"] as const)
                facts.push([METRICS[metric].label, formatNumber(metricOf(mesh, id, metric), 3)]);
            const found = its(id);
            if (solved && found.length) {
                facts.push([`${title}, average`, say(mean(found))]);
                facts.push(["Minimum", say(Math.min(...found))]);
                facts.push(["Maximum", say(Math.max(...found))]);
            }
        }
    } else if (solved && values) {
        const all = ids.flatMap(its);
        const [low, high] = all.reduce(
            ([a, b], value) => [Math.min(a, value), Math.max(b, value)],
            [Infinity, -Infinity],
        );
        facts.push(
            ["Minimum", say(low)],
            ["Maximum", say(high)],
            ["Average", say(mean(ids.map((id) => mean(its(id)))))],
        );
    }
    return (
        <section className="yy-probe" aria-label="Selection">
            <header>
                <strong>
                    {ids.length === 1 ? name(chosen.kind, ids[0]!) : `${whole(ids.length)} ${chosen.kind}s selected`}
                </strong>
                <button type="button" className="button-small" onClick={onClear}>
                    Clear
                </button>
            </header>
            {ids.length > 1 && solved && <p className="yy-label">{title}</p>}
            <dl className="yy-facts">
                {facts.map(([label, value]) => (
                    <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
            {ids.length > 1 && (
                <table className="table">
                    <tbody>
                        {ids.slice(0, MOST_ROWS).map((id) => (
                            <tr key={id}>
                                <td>{name(chosen.kind, id)}</td>
                                <td className="numeric">
                                    {solved && values
                                        ? say(mean(its(id)))
                                        : chosen.kind === "node"
                                          ? place(id).map(length).join(", ")
                                          : `${kindOf(mesh, id).name}, ${formatNumber(metricOf(mesh, id, "quality"), 3)}`}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
}
