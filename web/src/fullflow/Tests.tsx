import { useState } from "react";
import { MenuHelp } from "../MenuHelp";
import type { TestConfig } from "./network";

// Tests/Studies > Tests: the network's test configs, one for each test of the system it models, to compare them in one file.
// The one picked is what runs and fits read, and what the inspector's Measured by rows say. Each has a name, its Yorg
// test, and where in it the run starts; a new one copies the picked one's channels.

export function TestList({
    tests,
    picked,
    readOnly,
    onPick,
    onAdd,
    onRename,
    onChooseTest,
    onRemove,
    onDone,
}: {
    tests: readonly TestConfig[];
    picked: TestConfig | undefined;
    readOnly: boolean;
    onPick: (id: string) => void;
    onAdd: () => void;
    onRename: (id: string, name: string) => void;
    onChooseTest: (id: string) => void; // its Yorg test, and where the run starts
    onRemove: (id: string) => void;
    onDone: () => void; // the menu it's in, closed
}) {
    const [renaming, setRenaming] = useState<string | null>(null);
    return (
        <div
            className="menu ff-tests"
            role="dialog"
            aria-label="Test configs"
            title="Compare the network with a Yorg test: which test, where the run starts in it, and which channel each part is measured by"
        >
            {tests.length === 0 ? (
                <div className="menu-top-row">
                    <p className="muted ff-small ff-tests-empty">No test configs yet</p>
                    <MenuHelp
                        label="Tests"
                        title="Test configs"
                        bullets={[
                            "A test config links this network to one Yorg test and its start time.",
                            "The selected config sets which channels Measured by and Fit to Data read.",
                            "Add creates a new config copying the active config's channel mappings.",
                            "Pick None to run without comparing to any test.",
                        ]}
                        moreTo="/fullflow/help"
                    />
                </div>
            ) : (
                <ul className="ff-tests-list">
                    <li className="ff-tests-row ff-tests-top">
                        <label className="ff-check">
                            <input
                                type="radio"
                                name="ff-test"
                                checked={picked === undefined}
                                onChange={() => onPick("")}
                            />{" "}
                            None: run without a test
                        </label>
                        <MenuHelp
                            label="Tests"
                            title="Test configs"
                            bullets={[
                                "A test config links this network to one Yorg test and its start time.",
                                "The selected config sets which channels Measured by and Fit to Data read.",
                                "Add creates a new config copying the active config's channel mappings.",
                                "Pick None to run without comparing to any test.",
                            ]}
                            moreTo="/fullflow/help"
                        />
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
                                        onDone();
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
                    onDone();
                }}
            >
                {picked ? `Add a test config (a copy of ${picked.name}'s channels)` : "Add a test config"}
            </button>
        </div>
    );
}
