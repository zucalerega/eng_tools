import { useEffect, useState } from "react";
import { request } from "../api";
import type { Drawing } from "./drawing";
import type { Palette } from "./colors";
import { boxOf } from "./library/index";

// Parts a FullFlow network was made of (FullFlow takes a P&ID's parts and keeps each linked to its Piper part): a
// small FullFlow mark at the part's top left, so whoever changes it knows a network uses it, and which. Read through
// FullFlow's API, as any client of it.

/** A network with parts taken from the diagram (FullFlow's GET /api/fullflow/piper/{id}/uses). */
interface Use {
    id: number;
    name: string;
    folder: string;
    parts: string[];
}

/** The diagram's parts that FullFlow networks use, each with the networks' names; empty until they're read. */
export function useFullflowUses(diagram: number): ReadonlyMap<string, string[]> {
    const [uses, setUses] = useState<ReadonlyMap<string, string[]>>(new Map());
    useEffect(() => {
        let current = true;
        const read = () =>
            request<Use[]>("GET", `/api/fullflow/piper/${diagram}/uses`).then(
                (found) => {
                    if (!current) {
                        return;
                    }
                    const byPart = new Map<string, string[]>();
                    for (const network of found) {
                        const name = network.folder ? `${network.folder}/${network.name}` : network.name;
                        for (const part of network.parts) {
                            byPart.set(part, [...(byPart.get(part) ?? []), name]);
                        }
                    }
                    setUses(byPart);
                },
                () => undefined, // no FullFlow, or not yours: no marks
            );
        void read();
        window.addEventListener("focus", read);
        return () => {
            current = false;
            window.removeEventListener("focus", read);
        };
    }, [diagram]);
    return uses;
}

/** FullFlow's mark, small: its logo's four nodes, the top left one gold. */
export function UsedMarks({
    drawing,
    palette,
    uses,
}: {
    drawing: Drawing;
    palette: Palette;
    uses: ReadonlyMap<string, string[]>;
}) {
    return (
        <>
            {drawing.parts
                .filter((part) => uses.has(part.id))
                .map((part) => {
                    const box = boxOf(part, drawing);
                    const names = uses.get(part.id)!;
                    return (
                        <g
                            key={part.id}
                            className="piper-fullflow-mark"
                            data-hit={`part:${part.id}`}
                            data-fullflow={part.id}
                            transform={`translate(${box.x0 - 3} ${box.y0 - 3})`}
                        >
                            <title>{`Used in FullFlow: ${names.join(", ")}. A change here marks it there to refresh.`}</title>
                            <circle r={6.5} fill={palette.paper} stroke={palette.muted} strokeWidth={1.2} />
                            <circle cx={-2} cy={-2} r={1.4} fill="#e0a500" />
                            <rect x={0.8} y={-3.4} width={2.6} height={2.6} fill={palette.ink} />
                            <rect x={-3.4} y={0.8} width={2.6} height={2.6} fill={palette.ink} />
                            <circle cx={2.1} cy={2.1} r={1.4} fill={palette.ink} />
                        </g>
                    );
                })}
        </>
    );
}
