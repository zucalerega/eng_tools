import { useState } from "react";
import type { PartKind } from "../systemModels";
import { LIBRARY_DRAG } from "./Canvas";
import { PartIcon } from "./icons";

// The parts library, above the inspector: FullFlow's parts by domain. Fluid has Yorg's catalog's parts, its nodes
// (circles) then its components (boxes); a part is dragged onto the canvas, or clicked to put it in the middle of the
// view. Thermal and electrical networks are FullFlow's too (an electrical network is a fluid network with the right
// assumptions), and come later.

type Domain = "fluid" | "thermal" | "electrical";
const DOMAINS: { key: Domain; label: string }[] = [
    { key: "fluid", label: "Fluid" },
    { key: "thermal", label: "Thermal" },
    { key: "electrical", label: "Electrical" },
];

export function Library({
    kinds,
    readOnly,
    onAdd,
}: {
    kinds: PartKind[];
    readOnly: boolean;
    onAdd: (kind: PartKind) => void;
}) {
    const [domain, setDomain] = useState<Domain>("fluid");
    const group = (label: string, list: PartKind[]) => (
        <div className="ff-library-group">
            <h3>{label}</h3>
            <div className="ff-library-parts">
                {list.map((kind) => (
                    <button
                        key={kind.type}
                        type="button"
                        className="ff-library-part"
                        draggable={!readOnly}
                        disabled={readOnly}
                        title={kind.help}
                        onDragStart={(event) => {
                            event.dataTransfer.setData(LIBRARY_DRAG, kind.type);
                            event.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => onAdd(kind)}
                    >
                        <PartIcon type={kind.type} kind={kind.kind} />
                        <span>{kind.label}</span>
                    </button>
                ))}
            </div>
        </div>
    );
    return (
        <section className="ff-library" aria-label="Parts">
            <div className="ff-tabs" role="tablist">
                {DOMAINS.map((one) => (
                    <button
                        key={one.key}
                        type="button"
                        role="tab"
                        aria-selected={domain === one.key}
                        className={domain === one.key ? "ff-tab ff-tab-on" : "ff-tab"}
                        onClick={() => setDomain(one.key)}
                    >
                        {one.label}
                    </button>
                ))}
            </div>
            {domain === "fluid" ? (
                <>
                    {group(
                        "Nodes",
                        kinds.filter((kind) => kind.kind === "node"),
                    )}
                    {group(
                        "Components",
                        kinds.filter((kind) => kind.kind === "edge"),
                    )}
                </>
            ) : (
                <p className="muted ff-small">
                    {domain === "thermal" ? "Thermal" : "Electrical"} parts come in a later version of FullFlow&apos;s
                    editor.
                </p>
            )}
        </section>
    );
}
