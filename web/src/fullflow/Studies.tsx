import { useState, type ReactNode } from "react";
import { usePopover } from "../components";
import { MenuHelp } from "../MenuHelp";
import type { SweepInfo } from "./api";
import { ANALYSTS_ONLY } from "./RunMenus";

// The header's Tests/Studies: what's done with the network beyond a run. Fit to Data (the fit's dialog), Tests (the test
// configs, in a submenu beside it), Sweeps (starting one, and those made, in another), and, to come, Monte Carlo. Fits
// and sweeps run on the server, so only FullFlow's analysts start them: for anyone else they're grayed, as Run is. The
// sweeps already made are anyone's to see.

type Sub = "tests" | "sweeps" | null;

export function StudiesMenu({
    analyst,
    fitting,
    tests,
    testsLabel,
    onFit,
    sweeps,
    onSweeps,
    onSweep,
    onSensitivity,
    onShowSweep,
}: {
    analyst: boolean; // one of FullFlow's analysts, who alone fit
    fitting: string | null; // a fit going: how far it's got ("Fitting… 12")
    tests: (close: () => void) => ReactNode; // the Tests submenu, which closes the menu when it's done
    testsLabel: string; // "Tests", or the one picked: "Tests: Cold flow 3"
    onFit: () => void;
    sweeps: SweepInfo[] | null; // the last first; null: not read yet
    onSweeps: () => void; // the list's opened: read it again
    onSweep: () => void;
    onSensitivity: () => void;
    onShowSweep: (number: number) => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [sub, setSub] = useState<Sub>(null);
    const close = () => {
        setOpen(false);
        setSub(null);
    };
    const openSweeps = () => {
        if (sub !== "sweeps") {
            setSub("sweeps");
            onSweeps();
        }
    };
    const later = (label: string) => (
        <button type="button" className="menu-item ff-studies-item" role="menuitem" disabled aria-haspopup="menu">
            <span>{label}</span>
            <span aria-hidden="true">▸</span>
        </button>
    );
    return (
        <div className="popover" ref={within}>
            <button
                type="button"
                className="ff-menu-button"
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => (open ? close() : setOpen(true))}
            >
                {fitting ? `Tests/Studies · ${fitting}` : "Tests/Studies"}
            </button>
            {open && (
                <div className="menu ff-studies" role="menu" aria-label="Tests/Studies">
                    <div className="menu-top-row">
                        <button
                            type="button"
                            className="menu-item ff-studies-item"
                            role="menuitem"
                            disabled={!analyst}
                            title={analyst ? undefined : ANALYSTS_ONLY}
                            onMouseEnter={() => setSub(null)}
                            onClick={() => {
                                close();
                                onFit();
                            }}
                        >
                            <span>{fitting ?? "Fit to Data"}</span>
                        </button>
                        <MenuHelp
                            label="Tests/Studies"
                            title="Tests/Studies"
                            bullets={[
                                "Fit to Data tunes up to 8 knobs to match unanchored test channels.",
                                "Tests manages Yorg test configs so one network compares multiple runs.",
                                "Sweeps steps 1–2 settings or ranks sensitivity across many runs.",
                                "Monte Carlo is coming next.",
                            ]}
                            moreTo="/fullflow/help"
                        />
                    </div>
                    <button
                        type="button"
                        className="menu-item ff-studies-item"
                        role="menuitem"
                        aria-haspopup="dialog"
                        aria-expanded={sub === "tests"}
                        onMouseEnter={() => setSub("tests")}
                        onClick={() => setSub("tests")}
                    >
                        <span>{testsLabel}</span>
                        <span aria-hidden="true">▸</span>
                    </button>
                    <button
                        type="button"
                        className="menu-item ff-studies-item"
                        role="menuitem"
                        aria-haspopup="menu"
                        aria-expanded={sub === "sweeps"}
                        onMouseEnter={openSweeps}
                        onClick={openSweeps}
                    >
                        <span>Sweeps</span>
                        <span aria-hidden="true">▸</span>
                    </button>
                    {later("Monte Carlo")}
                    {sub === "tests" && <div className="ff-studies-sub">{tests(close)}</div>}
                    {sub === "sweeps" && (
                        <div className="ff-studies-sub">
                            <SweepList
                                analyst={analyst}
                                sweeps={sweeps}
                                onSweep={() => {
                                    close();
                                    onSweep();
                                }}
                                onSensitivity={() => {
                                    close();
                                    onSensitivity();
                                }}
                                onShow={(number) => {
                                    close();
                                    onShowSweep(number);
                                }}
                            />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

/** Starting a sweep, and the ones made. */
function SweepList({
    analyst,
    sweeps,
    onSweep,
    onSensitivity,
    onShow,
}: {
    analyst: boolean;
    sweeps: SweepInfo[] | null;
    onSweep: () => void;
    onSensitivity: () => void;
    onShow: (number: number) => void;
}) {
    const start = (label: string, onClick: () => void) => (
        <button
            type="button"
            className="menu-item ff-studies-item"
            role="menuitem"
            disabled={!analyst}
            title={analyst ? undefined : ANALYSTS_ONLY}
            onClick={onClick}
        >
            <span>{label}</span>
        </button>
    );
    return (
        <div className="menu ff-sweep-list" role="menu" aria-label="Sweeps">
            <div className="menu-top-row">
                {start("New sweep…", onSweep)}
                <MenuHelp
                    label="Sweeps"
                    title="Sweeps"
                    bullets={[
                        "New sweep steps one or two settings across a range of real runs.",
                        "Sensitivity nudges each checked setting ±0.5% and ranks its effect.",
                        "Runs use your current Properties mode (Steady or Transient).",
                        "Click any finished sweep below to inspect plots beside the network.",
                    ]}
                    moreTo="/fullflow/help"
                />
            </div>
            {start("Sensitivity…", onSensitivity)}
            {sweeps !== null && sweeps.length > 0 && (
                <div className="ff-sweep-made">
                    {sweeps.map((one) => (
                        <button
                            key={one.number}
                            type="button"
                            className="menu-item"
                            role="menuitem"
                            onClick={() => onShow(one.number)}
                        >
                            <span>{one.name}</span>
                            <span className="muted">
                                {STATES[one.state] ?? ""}
                                {one.points} {one.mode === "steady" ? "steady" : "transient"} runs ·{" "}
                                {new Date(one.created_at).toLocaleString([], {
                                    month: "short",
                                    day: "numeric",
                                    hour: "numeric",
                                    minute: "2-digit",
                                })}
                                {one.created_by && ` · ${one.created_by.name}`}
                            </span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

const STATES: Partial<Record<SweepInfo["state"], string>> = {
    running: "Running · ",
    stopped: "Stopped · ",
    failed: "Failed · ",
};
