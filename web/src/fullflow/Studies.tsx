import { useState, type ReactNode } from "react";
import { usePopover } from "../components";
import { ANALYSTS_ONLY } from "./RunMenus";

// The header's Tests/Studies: what's done with the network beyond a run. Fit to Data (the fit's dialog), Tests (the test
// configs, in a submenu beside it), and, to come, sweeps and Monte Carlo. A fit runs on the server, so only FullFlow's
// analysts fit: for anyone else Fit to Data is grayed, as Run is.

type Sub = "tests" | null;

export function StudiesMenu({
    analyst,
    fitting,
    tests,
    testsLabel,
    onFit,
}: {
    analyst: boolean; // one of FullFlow's analysts, who alone fit
    fitting: string | null; // a fit going: how far it's got ("Fitting… 12")
    tests: (close: () => void) => ReactNode; // the Tests submenu, which closes the menu when it's done
    testsLabel: string; // "Tests", or the one picked: "Tests: Cold flow 3"
    onFit: () => void;
}) {
    const [open, setOpen, within] = usePopover<HTMLDivElement>();
    const [sub, setSub] = useState<Sub>(null);
    const close = () => {
        setOpen(false);
        setSub(null);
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
                    {later("Sweeps")}
                    {later("Monte Carlo")}
                    {sub === "tests" && <div className="ff-studies-sub">{tests(close)}</div>}
                </div>
            )}
        </div>
    );
}
