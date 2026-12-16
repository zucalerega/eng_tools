import { Link } from "../router";

// What FullFlow is, and what's coming: one page, from the top bar's Help. Keep it in step with the app as it grows.

export function HelpPage() {
    return (
        <section className="ff-help">
            <div className="page-head">
                <h1>Help</h1>
            </div>
            <p className="ff-lead muted">
                FullFlow is the team&apos;s fluid network app. It&apos;s being built, and only admins see it for now.
            </p>
            <section aria-labelledby="ff-help-what">
                <h2 id="ff-help-what">What it&apos;s for</h2>
                <p>
                    Drawing the team&apos;s fluid systems as networks of FullFlow&apos;s components (tanks, lines,
                    valves, orifices, and later pumps, turbines, heat transfer, and more) and simulating them with
                    FullFlow, the Python package it&apos;s named for. <Link to="/piper">Piper</Link> draws P&amp;IDs,
                    and its Simulation mode runs one as a model; FullFlow is for the systems a P&amp;ID can&apos;t say
                    enough about.
                </p>
            </section>
            <section aria-labelledby="ff-help-now">
                <h2 id="ff-help-now">What it does now</h2>
                <ul>
                    <li>
                        <strong>Networks</strong> in folders: New folder, New network, drag them onto a folder (or Move
                        to), Delete (restorable from Deleted networks), and Duplicate, a copy that keeps its links to
                        Piper but not its Yorg folder.
                    </li>
                    <li>
                        <strong>The editor:</strong> nodes are circles, components are boxes; blue carries liquid, teal
                        gas. Drag a part from the right onto the canvas (or click it), then drag each component&apos;s
                        inlet (its left dot) and outlet (its right dot) to the nodes it joins. A red dot marks one that
                        isn&apos;t connected yet.
                    </li>
                    <li>
                        Click a part to name it (no two share a name, as FullFlow needs) and set it up, in the
                        network&apos;s units; click nothing for the network&apos;s name, description, and units.
                    </li>
                    <li>
                        Drag to select several. Space or the middle button drags the view; the wheel scrolls, and zooms
                        with Ctrl or ⌘, as − 100% + in the header does. Right-click for Cut, Copy, Paste, Duplicate,
                        Zoom to, Fit all, Select all, and Delete; Ctrl+Z undoes.
                    </li>
                    <li>
                        Every change is saved a moment later. One person edits a network at a time: anyone else sees it,
                        and an admin can take it over.
                    </li>
                </ul>
            </section>
            <section aria-labelledby="ff-help-next">
                <h2 id="ff-help-next">What&apos;s coming</h2>
                <ul>
                    <li>Runs, steady and over time, with the results plotted and the FullFlow script to download.</li>
                    <li>Runs against a test in Yorg, and a run&apos;s results saved to a Yorg folder as a test.</li>
                    <li>Linking a Piper diagram, and uploading a FullFlow script to make a network of it.</li>
                </ul>
            </section>
        </section>
    );
}
