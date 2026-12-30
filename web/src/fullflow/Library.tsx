import { useEffect, useRef, useState } from "react";
import { MenuHelp } from "../MenuHelp";
import { BLOCK_DRAG, blockData, NOTE_DRAG, SEQUENCE_DRAG, SUPER_DRAG } from "./Canvas";
import { BlockIcon, ShapeIcon } from "./icons";
import { DOMAIN_LABELS, SHAPE_LABELS, SHAPES, type Block, type Domain, type NoteKind, type Role } from "./network";
import { SequenceIcon } from "./SequenceLayer";
import { GemIcon } from "./SuperLayer";
import { KIND_HELP, KIND_LABELS, type SequenceKind } from "./sequences";

// The library, above the inspector: a block for each domain FullFlow runs (fluid and solid; electric and custom parts are
// drawn where a network has them, but aren't offered) and place (a node inside
// the network, a node at its boundary, an edge between nodes), dragged onto the canvas or clicked to put it in the
// middle of the view; its type is picked in the inspector once it's there. Beside them, past a dotted line, the supernode (supers.ts), and text and
// shapes, to note things on the drawing, and past another, the sequences, what moves the valves as a run goes and what ends
// it: dropped on a part, or clicked with one selected, it's connected there.

const OFFERED: Domain[] = ["fluid", "thermal"];
const SEQUENCES: SequenceKind[] = ["timer", "link", "stop"];
const PLACES: { key: Role | "edge"; label: string; what: string }[] = [
    { key: "interior", label: "Interior", what: "interior node" },
    { key: "boundary", label: "Boundary", what: "boundary node" },
    { key: "edge", label: "Edge", what: "edge" },
];

export function Library({
    readOnly,
    onAdd,
    onNote,
    onSequence,
    steady,
    onSuper,
}: {
    readOnly: boolean;
    onAdd: (block: Block) => void;
    onNote: (kind: NoteKind) => void;
    onSequence: (kind: SequenceKind) => void;
    steady: boolean; // it runs steady, so none of them act
    onSuper: () => void;
}) {
    const [shapes, setShapes] = useState(false);
    const pop = useRef<HTMLDivElement>(null);

    // The shapes' pop-up closes on a click anywhere else, or Escape.
    useEffect(() => {
        if (!shapes) {
            return;
        }
        const away = (event: Event) => {
            if (event.target instanceof Element && event.target.closest("[data-menu-help]")) {
                return;
            }
            if (!(event.target instanceof Node && pop.current?.contains(event.target))) {
                setShapes(false);
            }
        };
        const key = (event: KeyboardEvent) => event.key === "Escape" && setShapes(false);
        document.addEventListener("mousedown", away, true);
        document.addEventListener("keydown", key, true);
        return () => {
            document.removeEventListener("mousedown", away, true);
            document.removeEventListener("keydown", key, true);
        };
    }, [shapes]);

    const note = (kind: NoteKind, className: string) => (
        <button
            type="button"
            className={className}
            draggable={!readOnly}
            disabled={readOnly}
            aria-label={SHAPE_LABELS[kind]}
            title={`${SHAPE_LABELS[kind]}: drag it onto the network, or click`}
            onDragStart={(event) => {
                event.dataTransfer.setData(NOTE_DRAG, kind);
                event.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => {
                setShapes(false);
                onNote(kind);
            }}
        >
            <ShapeIcon kind={kind} />
        </button>
    );

    return (
        <section className="ff-library" aria-label="Library">
            <div className="ff-blocks" role="group" aria-label="Parts">
                <span />
                {OFFERED.map((domain) => (
                    <span key={domain} className="ff-library-head">
                        {DOMAIN_LABELS[domain]}
                    </span>
                ))}
                {PLACES.map((place) => (
                    <div key={place.key} className="ff-blocks-row">
                        <span className="ff-library-row">{place.label}</span>
                        {OFFERED.map((domain) => {
                            const label = `${DOMAIN_LABELS[domain]} ${place.what}`;
                            return (
                                <button
                                    key={domain}
                                    type="button"
                                    className="ff-block"
                                    draggable={!readOnly}
                                    disabled={readOnly}
                                    aria-label={label}
                                    title={`${label}: drag it onto the network, or click`}
                                    onDragStart={(event) => {
                                        event.dataTransfer.setData(BLOCK_DRAG, blockData({ domain, place: place.key }));
                                        event.dataTransfer.effectAllowed = "copy";
                                    }}
                                    onClick={() => onAdd({ domain, place: place.key })}
                                >
                                    <BlockIcon domain={domain} place={place.key} />
                                </button>
                            );
                        })}
                    </div>
                ))}
            </div>
            <div className="ff-notes" role="group" aria-label="Supernode and notes">
                <div className="ff-notes-one">
                    <span className="ff-library-head">Supernode</span>
                    <button
                        type="button"
                        className="ff-block"
                        draggable={!readOnly}
                        disabled={readOnly}
                        aria-label="Supernode"
                        title="Supernode, to keep parts in, out of the way: drag it onto the network, or onto parts selected there to put them in it, or click"
                        onDragStart={(event) => {
                            event.dataTransfer.setData(SUPER_DRAG, "supernode");
                            event.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => onSuper()}
                    >
                        <GemIcon />
                    </button>
                </div>
                <div className="ff-notes-one">
                    <span className="ff-library-head">Text</span>
                    {note("text", "ff-block")}
                </div>
                <div className="ff-notes-one ff-shapes" ref={pop}>
                    <span className="ff-library-head">Shape</span>
                    <button
                        type="button"
                        className="ff-block ff-shape-button"
                        aria-label="Shapes"
                        aria-haspopup="true"
                        aria-expanded={shapes}
                        disabled={readOnly}
                        title="Shapes to draw on the network"
                        onClick={() => setShapes((open) => !open)}
                    >
                        <ShapeIcon kind="rect" />
                        <span aria-hidden="true">▾</span>
                    </button>
                    {shapes && (
                        <div className="ff-shape-pop" role="group" aria-label="Shapes">
                            {SHAPES.map((kind) => (
                                <span key={kind}>{note(kind, "ff-block")}</span>
                            ))}
                        </div>
                    )}
                </div>
            </div>
            <div className="ff-library-sequences" role="group" aria-label="Sequences">
                <div className="ff-library-sequences-head">
                    <span className="ff-library-head">Sequences</span>
                    <MenuHelp
                        label="Parts library"
                        title="Parts & drawing items"
                        bullets={[
                            "Fluid nodes (Interior/Boundary): boxes holding gas, liquid, or a tank mix (no fixed type).",
                            "Solid nodes (Interior/Boundary): thick-outlined thermal masses or fixed temperatures.",
                            "Fluid & heat edges: circles between nodes—pick the edge type in the Inspector.",
                            "Supernode, Text, Shape: group parts inside a gem (double-click to open) or add notes.",
                            "Sequences: Timer, Control link, and Abort run control valves or end transient runs.",
                            "Drag items onto the canvas or click to add; hover a node for its 8 connection points.",
                        ]}
                        moreTo="/fullflow/help"
                    />
                </div>
                {SEQUENCES.map((kind) => (
                    <button
                        key={kind}
                        type="button"
                        className="ff-sequence-add"
                        draggable={!readOnly}
                        disabled={readOnly}
                        title={`${KIND_HELP[kind]}: drag it onto a part, or click${
                            steady ? ". This network runs steady, so sequences don't act in it" : ""
                        }`}
                        onDragStart={(event) => {
                            event.dataTransfer.setData(SEQUENCE_DRAG, kind);
                            event.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => onSequence(kind)}
                    >
                        <svg viewBox="-9 -9 18 18" width={18} height={18} aria-hidden="true">
                            <SequenceIcon kind={kind} />
                        </svg>
                        {KIND_LABELS[kind]}
                    </button>
                ))}
            </div>
        </section>
    );
}
