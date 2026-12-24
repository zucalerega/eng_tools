import { useRef, useState, type PointerEvent, type ReactNode, type SyntheticEvent } from "react";
import { paneKeys } from "./split";

// Two pages side by side (split.ts says what's in them), with a divider between them to drag, and Close at the other
// side's top right, unless it has a Close of its own (as Yorg's, in its runs' row). The other side is on the right
// (Yorg's), or on the left (Piper's): the page stays where it is in the document either way, so it isn't drawn
// afresh as the other comes and goes. How wide the left is, this browser keeps.

const KEY = "yjsp.split.left";
const LEAST = 0.2; // of the width, either side

function storedLeft(): number {
    try {
        const stored = Number(window.localStorage.getItem(KEY));
        return stored >= LEAST && stored <= 1 - LEAST ? stored : 0.5;
    } catch {
        return 0.5;
    }
}

export function SplitFrame({
    left,
    right,
    rightLabel,
    onClose,
    side = "right",
}: {
    left: ReactNode; // the page
    right: ReactNode | null; // the other side; null: the page alone, where it was
    rightLabel: string; // the other side's name: "Yorg"
    onClose?: () => void; // none: the other side closes itself
    side?: "right" | "left"; // where the other side is
}) {
    const [share, setShare] = useState(storedLeft);
    const frame = useRef<HTMLDivElement>(null);
    const dragging = useRef(false);
    const move = (event: PointerEvent<HTMLDivElement>) => {
        const box = frame.current?.getBoundingClientRect();
        if (!dragging.current || !box || box.width === 0) {
            return;
        }
        setShare(Math.min(1 - LEAST, Math.max(LEAST, (event.clientX - box.left) / box.width)));
    };
    const done = () => {
        if (dragging.current) {
            dragging.current = false;
            try {
                window.localStorage.setItem(KEY, String(share));
            } catch {
                // storage blocked: it lasts as long as the page
            }
        }
    };
    const use = (event: SyntheticEvent) => paneKeys.take(event.currentTarget); // the keys go to the side last used
    return (
        <div
            className={`split-frame${right !== null && side === "left" ? " split-other-left" : ""}`}
            ref={frame}
            style={{ gridTemplateColumns: right === null ? "1fr" : `${share}fr 6px ${1 - share}fr` }}
        >
            <div className="split-pane split-page" onPointerDownCapture={use} onFocusCapture={use}>
                {left}
            </div>
            {right !== null && (
                <>
                    <div
                        className="split-divider"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Drag to resize"
                        aria-valuenow={Math.round(share * 100)}
                        tabIndex={0}
                        onPointerDown={(event) => {
                            dragging.current = true;
                            event.currentTarget.setPointerCapture?.(event.pointerId);
                        }}
                        onPointerMove={move}
                        onPointerUp={done}
                        onKeyDown={(event) => {
                            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                                event.preventDefault();
                                const step = event.key === "ArrowLeft" ? -0.05 : 0.05;
                                setShare((now) => Math.min(1 - LEAST, Math.max(LEAST, now + step)));
                            }
                        }}
                    />
                    <section
                        className="split-pane split-right"
                        aria-label={rightLabel}
                        onPointerDownCapture={use}
                        onFocusCapture={use}
                    >
                        {onClose && (
                            <button
                                type="button"
                                className="button-small split-close"
                                aria-label={`Close ${rightLabel}`}
                                title={`Close ${rightLabel}`}
                                onClick={onClose}
                            >
                                Close
                            </button>
                        )}
                        {right}
                    </section>
                </>
            )}
        </div>
    );
}
