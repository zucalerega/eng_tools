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
                <p>
                    Only its first page, which says which version of FullFlow the server simulates with, and this one.
                </p>
            </section>
            <section aria-labelledby="ff-help-next">
                <h2 id="ff-help-next">What&apos;s coming</h2>
                <ul>
                    <li>An editor: parts and their connections on a canvas, each part&apos;s settings beside it.</li>
                    <li>Runs, steady and over time, with the results plotted and the FullFlow script to download.</li>
                    <li>Runs against a test in Yorg, and a run&apos;s results saved to a Yorg folder as a test.</li>
                    <li>Linking a Piper diagram, and uploading a FullFlow script to make a network of it.</li>
                </ul>
            </section>
        </section>
    );
}
