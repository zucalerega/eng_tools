import { useState } from "react";
import { usePopover } from "../components";
import type { TestConfig } from "./network";

// The header's Test menu: the network's test configs, one for each test of the system it models, to compare them in one
// file. The one picked is what runs and fits read, and what the inspector's Measured by rows say. Each has a name, its
// Yorg test, and where in it the run starts; a new one copies the picked one's channels.

export function TestMenu({
    tests,
    picked,
    readOnly,
    onPick,
    onAdd,
    onRename,
    onChooseTest,
    onRemove,
}: {
    tests: readonly TestConfig[];
    picked: TestConfig | undefined;
    readOnly: boolean;
    onPick: (id: string) => void;
    onAdd: () => void;
    onRename: (id: string, name: string) => void;
    onChooseTest: (id: string) => void; // its Yorg test, and where the run starts
    onRemove: (id: string) => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [renaming, setRenaming] = useState<string | null>(null);
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="ff-menu-button"
                aria-haspopup="dialog"
                aria-expanded={open}
                title="The test the network is compared with"
                onClick={() => setOpen(!open)}
            >
                {picked ? `Test: ${picked.name}` : "Test"}
            </button>
            {open && (
                <div className="menu ff-tests" role="dialog" aria-label="Test configs">
                    {tests.length === 0 ? (
                        <p className="muted ff-small">
                            No test configs yet. Add one to compare the network with a Yorg test: which test, where the
                            run starts in it, and which channel each part is measured by.
                        </p>
                    ) : (
                        <ul className="ff-tests-list">
                            <li className="ff-tests-row">
                                <label className="ff-check">
                                    <input
                                        type="radio"
                                        name="ff-test"
                                        checked={picked === undefined}
                                        onChange={() => onPick("")}
                                    />{" "}
                                    None: run without a test
                                </label>
                            </li>
                            {tests.map((test) => (
                                <li key={test.id} className="ff-tests-row">
                                    {renaming === test.id ? (
                                        <input
                                            aria-label={`${test.name}'s name`}
                                            defaultValue={test.name}
                                            autoFocus
                                            onBlur={(event) => {
                                                const typed = event.target.value.trim();
                                                setRenaming(null);
                                                if (typed && typed !== test.name) {
                                                    onRename(test.id, typed.slice(0, 100));
                                                }
                                            }}
                                            onKeyDown={(event) => {
                                                if (event.key === "Enter") {
                                                    event.currentTarget.blur();
                                                } else if (event.key === "Escape") {
                                                    event.stopPropagation();
                                                    setRenaming(null);
                                                }
                                            }}
                                        />
                                    ) : (
                                        <label className="ff-check">
                                            <input
                                                type="radio"
                                                name="ff-test"
                                                checked={picked?.id === test.id}
                                                onChange={() => onPick(test.id)}
                                            />{" "}
                                            <span>
                                                <strong>{test.name}</strong>
                                                <span className="muted ff-small">
                                                    {" "}
                                                    {test.dataset === null
                                                        ? "No test picked"
                                                        : `${test.test}, from ${test.start} s`}{" "}
                                                    · {Object.keys(test.measured).length} measured
                                                </span>
                                            </span>
                                        </label>
                                    )}
                                    <span className="ff-tests-actions">
                                        <button
                                            type="button"
                                            className="button-small"
                                            disabled={readOnly}
                                            onClick={() => {
                                                setOpen(false);
                                                onChooseTest(test.id);
                                            }}
                                        >
                                            {test.dataset === null ? "Pick test…" : "Change test…"}
                                        </button>
                                        <button
                                            type="button"
                                            className="button-small"
                                            disabled={readOnly}
                                            onClick={() => setRenaming(test.id)}
                                        >
                                            Rename
                                        </button>
                                        <button
                                            type="button"
                                            className="button-small button-danger"
                                            disabled={readOnly}
                                            aria-label={`Delete ${test.name}`}
                                            onClick={() => onRemove(test.id)}
                                        >
                                            Delete
                                        </button>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                    <button
                        type="button"
                        className="button-small"
                        disabled={readOnly}
                        onClick={() => {
                            onAdd();
                            setOpen(false);
                        }}
                    >
                        {picked ? `Add a test config (a copy of ${picked.name}'s channels)` : "Add a test config"}
                    </button>
                </div>
            )}
        </div>
    );
}
