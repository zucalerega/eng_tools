import { useId, useMemo, useState, type KeyboardEvent } from "react";
import type { PartKind } from "../systemModels";
import { partsOf, placeOf, type Network, type Part } from "./network";
import { KIND_LABELS, type Sequence } from "./sequences";
import type { Supernode } from "./supers";

// Finding a part on the network (Ctrl+F), as Piper's find box does: type its name (LOX MOV) or what it is (valve), and
// pick it from the list, or press Enter for the first: the view goes to it, and it's selected.

export const FIND_BOX = "ff-find";
const MOST = 50;

type Found = Part | Sequence | Supernode;

/** What's found is called: its type, or a sequence's kind. */
const calledIn = (one: Found, kinds: ReadonlyMap<string, PartKind>): string =>
    "joins" in one ? "Supernode" : "kind" in one ? KIND_LABELS[one.kind] : (kinds.get(one.type)?.label ?? placeOf(one));

/** The parts (and the sequences and supernodes) a search finds: those whose names start with it first, then those with it in their names, then those
 * whose type has it. */
export function findParts(network: Network, kinds: ReadonlyMap<string, PartKind>, text: string): Found[] {
    const wanted = text.trim().toLowerCase();
    if (!wanted) {
        return [];
    }
    const typeOf = (one: Found) =>
        ("joins" in one || "kind" in one ? calledIn(one, kinds) : (kinds.get(one.type)?.label ?? "")).toLowerCase();
    const rank = (part: Found) => {
        const name = part.name.toLowerCase();
        return name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : typeOf(part).includes(wanted) ? 2 : 3;
    };
    return [...partsOf(network), ...network.sequences, ...network.supers]
        .map((part) => ({ part, rank: rank(part) }))
        .filter((one) => one.rank < 3)
        .sort((a, b) => a.rank - b.rank || a.part.name.localeCompare(b.part.name, undefined, { numeric: true }))
        .slice(0, MOST)
        .map((one) => one.part);
}

export function FindBox({
    network,
    kinds,
    onGo,
}: {
    network: Network;
    kinds: ReadonlyMap<string, PartKind>;
    onGo: (id: string) => void;
}) {
    const [text, setText] = useState("");
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const list = useId();
    const found = useMemo(() => findParts(network, kinds, text), [network, kinds, text]);
    const showing = open && text.trim() !== "";

    function go(part: Found | undefined) {
        if (part) {
            onGo(part.id);
            setOpen(false);
        }
    }

    function onKey(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            const step = event.key === "ArrowDown" ? 1 : found.length - 1;
            setActive((now) => (found.length ? (now + step) % found.length : 0));
        } else if (event.key === "Enter") {
            event.preventDefault();
            go(found[active]);
        } else if (event.key === "Escape") {
            setText("");
            setOpen(false);
            event.currentTarget.blur();
        }
    }

    return (
        <div className="ff-find">
            <input
                id={FIND_BOX}
                type="search"
                role="combobox"
                aria-label="Find on the network"
                aria-expanded={showing}
                aria-controls={list}
                aria-activedescendant={showing && found[active] ? `${list}-${active}` : undefined}
                autoComplete="off"
                placeholder="Find a part: LOX MOV"
                title="Find a part on the network by its name, or what it is (Ctrl+F)"
                value={text}
                onChange={(event) => {
                    setText(event.target.value);
                    setActive(0);
                    setOpen(true);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={onKey}
            />
            {showing && (
                <div className="ff-find-pop">
                    {found.length === 0 ? (
                        <p className="muted ff-small">Nothing on this network has that.</p>
                    ) : (
                        <ul id={list} role="listbox" aria-label="Found on the network">
                            {found.map((part, index) => (
                                <li
                                    key={part.id}
                                    id={`${list}-${index}`}
                                    role="option"
                                    aria-selected={index === active}
                                    onMouseDown={(event) => {
                                        event.preventDefault(); // the box keeps its focus as it's picked
                                        go(part);
                                    }}
                                    onMouseEnter={() => setActive(index)}
                                >
                                    <strong>{part.name}</strong>
                                    <span className="muted">{calledIn(part, kinds)}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
}
