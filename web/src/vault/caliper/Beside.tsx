import { useState } from "react";
import type { CaliperSplit, CaliperTaken } from "../../split";
import { CaliperFile } from "./CaliperPage";

// Caliper beside another app, in the split frame (split.ts), to take a measurement for one of its fields: a file at its
// latest version, its measuring on, and each reading a button that fills the field (TakePanel.tsx).

export function CaliperBeside({
    state,
    onTake,
    onClose,
}: {
    state: CaliperSplit;
    onTake: (taken: CaliperTaken) => string | null;
    onClose: () => void;
}) {
    const [configuration, setConfiguration] = useState(state.configuration);
    return (
        <div
            className="caliper-beside"
            onClickCapture={(event) => {
                // Its links open in a new tab: the page here is the other app's, with what's being filled in.
                const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
                if (link) {
                    event.preventDefault();
                    event.stopPropagation();
                    window.open(link.href, "_blank", "noopener");
                }
            }}
        >
            <CaliperFile
                id={state.file}
                askedVersion={null}
                askedConfiguration={configuration || null}
                show={(_, wanted) => setConfiguration(wanted)}
                taking={{
                    wants: state.wants,
                    field: state.field,
                    unit: state.unit,
                    take: onTake,
                    close: onClose,
                }}
            />
        </div>
    );
}
