import { useEffect, useLayoutEffect, useRef } from "react";
import { placeMenuAt } from "../../components";
import { onSite } from "../../root";
import { caliperUrl } from "../paths";
import { formatMass, type MassUnits } from "./mass";
import type { Node } from "./model";
import type { PartWeight } from "./weigh";

// The menu a right-click on a part opens, in the view or in the components tree: the part's name, ways to open it (in
// a new tab, so the assembly stays loaded here), isolate it, hide it, or find it in the tree, and what it weighs.

export interface PartMenuProps {
    node: Node;
    at: { left: number; top: number };
    weight: PartWeight | "weighing" | "failed";
    massUnits: MassUnits;
    inTree: boolean; // opened from the tree, where "find it" says nothing new
    close(): void;
    isolate(): void;
    hide(): void;
    find(): void;
}

export function PartMenu(props: PartMenuProps) {
    const menu = useRef<HTMLDivElement>(null);
    const { node, at, close } = props;
    useLayoutEffect(() => {
        if (menu.current) {
            placeMenuAt(menu.current, at.left, at.top);
        }
    }, [at]);
    useEffect(() => {
        const away = (event: MouseEvent | KeyboardEvent) => {
            const outside = event instanceof MouseEvent && !menu.current?.contains(event.target as globalThis.Node);
            if (outside || (event instanceof KeyboardEvent && event.key === "Escape")) {
                close();
            }
        };
        document.addEventListener("mousedown", away);
        document.addEventListener("keydown", away);
        return () => {
            document.removeEventListener("mousedown", away);
            document.removeEventListener("keydown", away);
        };
    }, [close]);
    const act = (action: () => void) => () => {
        close();
        action();
    };
    const file = node.file;
    return (
        <div
            className="menu caliper-part-menu"
            role="menu"
            aria-label={`${node.name}: what to do`}
            ref={menu}
            onContextMenu={(event) => event.preventDefault()}
        >
            <p className="menu-who caliper-part-menu-name" title={node.name}>
                {node.name}
            </p>
            {file ? (
                <a
                    className="menu-item"
                    role="menuitem"
                    href={onSite(caliperUrl(file.id, file.version, file.configuration))}
                    target="_blank"
                    rel="noopener"
                    title={`Open v${file.version} on its own, in a new tab`}
                    onClick={close}
                >
                    Open part
                </a>
            ) : (
                <button
                    type="button"
                    className="menu-item"
                    role="menuitem"
                    aria-disabled="true"
                    disabled
                    title={node.kind === "body" ? "A body is open here already" : "It isn't a file of its own"}
                >
                    Open part
                </button>
            )}
            <button type="button" className="menu-item" role="menuitem" onClick={act(props.isolate)}>
                Isolate part
            </button>
            <button type="button" className="menu-item" role="menuitem" onClick={act(props.hide)}>
                Hide part
            </button>
            {!props.inTree && (
                <button type="button" className="menu-item" role="menuitem" onClick={act(props.find)}>
                    Find part in components tree
                </button>
            )}
            <hr />
            <p className="caliper-part-menu-mass" aria-live="polite">
                {massLine(props.weight, props.massUnits)}
            </p>
        </div>
    );
}

/** What the menu says it weighs: mass = 1.2345 lb, ≈ where it's estimated, and whatever it left out. */
function massLine(weight: PartMenuProps["weight"], units: MassUnits): string {
    if (weight === "weighing") {
        return "mass = …";
    }
    if (weight === "failed" || weight.kg === null) {
        return "mass unknown: pick a material";
    }
    const left = weight.left === 0 ? "" : ` (${weight.left === 1 ? "1 part" : `${weight.left} parts`} not counted)`;
    return `mass = ${weight.estimated ? "≈ " : ""}${formatMass(weight.kg, units)}${left}`;
}
