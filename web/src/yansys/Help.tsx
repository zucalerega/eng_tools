import type { ReactNode } from "react";
import { Link } from "../router";
import { FUNCTION_NAMES } from "./calc/formula";
import { UNPROVEN } from "./People";

// How to use Yansys, and what its numbers can't say: one page, from the top bar's Help. Keep it in step with the app.

const Part = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
    <section aria-labelledby={`yy-help-${id}`}>
        <h2 id={`yy-help-${id}`}>{title}</h2>
        {children}
    </section>
);

export function HelpPage() {
    return (
        <section className="yy-help">
            <div className="page-head">
                <h1>Help</h1>
            </div>
            <p className="muted">
                Yansys says how a part in Vault holds up: its stress, how far it moves, its frequencies, and when it
                buckles. It keeps the requirements, the hand calculations, and the results together, and makes the
                analysis review from them.
            </p>
            <p>
                <strong>It&apos;s experimental.</strong> {UNPROVEN}
            </p>
            <Part id="start" title="An analysis, start to finish">
                <ol>
                    <li>
                        <strong>New analysis</strong>, on the <Link to="/yansys">Analyses</Link> page: find its part in
                        Vault, by name. It has to be a part Vault has as solids (a SolidWorks part, or a STEP file).
                    </li>
                    <li>
                        <strong>Material:</strong> pick one. Change a property here and it&apos;s changed for this
                        analysis alone, unless an admin saves it to the team&apos;s card or as a new one.
                    </li>
                    <li>
                        <strong>Supports</strong> and <strong>Loads:</strong> the + beside each adds one. Click the
                        part&apos;s faces to put it on them, and click one again to take it off.
                    </li>
                    <li>
                        <strong>Load cases:</strong> tick the loads that act together, and say what each is multiplied
                        by (1.5 for proof, say). The supports are in every load case. Solve one, or Solve all.
                    </li>
                    <li>
                        <strong>Right-click menu &amp; suppress:</strong> right-click any item in the outline to{" "}
                        <strong>Copy</strong> (Ctrl+C), <strong>Paste</strong> (Ctrl+V), <strong>Duplicate</strong>{" "}
                        (Ctrl+D), <strong>Suppress</strong> / <strong>Unsuppress</strong> (for mesh controls, supports,
                        and loads), or <strong>Delete</strong> (Del). Right-click a section heading to paste an item of
                        that kind. A suppressed item stays in the outline dimmed and is skipped during meshing and
                        solving without deleting it, so you can compare cases with and without it; you can also toggle
                        it with the <strong>Suppress</strong> button next to <strong>Delete</strong> in its details
                        panel. Suppressed items are listed in the Report and review slides. View-only analyses show only{" "}
                        <strong>Copy</strong>.
                    </li>
                    <li>
                        <strong>Check mesh convergence:</strong> solves a static load case again on a finer mesh, and
                        says how much the answer changed. More than 5% is too much: use a smaller element size.
                    </li>
                    <li>
                        <strong>Requirements:</strong> what has to be so, checked by a load case&apos;s result, by a
                        sheet&apos;s value, or by someone. Each says whether it&apos;s met, and by how much.
                    </li>
                    <li>
                        <strong>Report</strong> puts all of it on one page, to print or save as a PDF. Make slides makes
                        the review.
                    </li>
                </ol>
                <p>
                    Everything saves by itself. When something a result depends on changes (a load, the material, a
                    sheet&apos;s number, the mesh), the result is marked as old, and what it says isn&apos;t counted
                    until it&apos;s solved again.
                </p>
            </Part>
            <Part id="people" title="Who can see and edit an analysis">
                <ul>
                    <li>
                        <strong>See it:</strong> anyone who can see its part&apos;s folder in Vault. They can solve it
                        too, which isn&apos;t kept, and <strong>Duplicate to edit</strong> makes a copy of their own.
                    </li>
                    <li>
                        <strong>Edit it:</strong> whoever made it, the people added to it, leads of its part&apos;s
                        folder in Vault, and admins.
                    </li>
                    <li>
                        <strong>Add someone:</strong> <strong>People</strong>, at the top of the analysis. Whoever made
                        it, those leads, and admins can add people, and take them off. Someone added can&apos;t add
                        others, and has to be able to see the part in Vault first.
                    </li>
                    <li>
                        <strong>Delete it:</strong> whoever made it, or an admin.
                    </li>
                </ul>
            </Part>
            <Part id="mesh" title="Mesh">
                <p>
                    <strong>Mesh settings</strong> are the whole part&apos;s, called what Ansys Meshing calls them.
                    <strong> Generate mesh</strong> makes it, and solving does too.
                </p>
                <ul>
                    <li>
                        <strong>Method:</strong> Automatic sweeps a part whose section is the same from one flat face to
                        another (a plate, a rod, a tube), which takes far fewer elements, and fills any other with
                        tetrahedrons. Sweep and Tetrahedrons ask for one or the other. A sweep&apos;s ends are
                        quadrilaterals (Hex20), triangles (Wedge15), or both, and Sweep num divs is its layers.
                    </li>
                    <li>
                        <strong>Element order:</strong> Quadratic elements have nodes at the middles of their edges, and
                        follow curved faces. Linear tetrahedrons are quicker, and too stiff: use them to look, not to
                        size.
                    </li>
                    <li>
                        <strong>Sizing:</strong> Capture curvature puts an element every so many degrees around a curve,
                        and Capture proximity puts so many across a thin wall. Growth rate is how much bigger each
                        element may be than the one beside it.
                    </li>
                    <li>
                        <strong>Defeaturing</strong> leaves out fillets, chamfers, and small holes narrower than its
                        size, and closes the part over them. A face that has a load, a support, or a mesh control stays.
                        A fillet in a loaded corner is where the stress is: keep it.
                    </li>
                    <li>
                        <strong>Mesh controls</strong>, from the + beside Mesh: Face sizing, Edge sizing (a size, or a
                        number of divisions), Sphere of influence, Refinement (1 to 3 halvings), and Suppress faces.
                    </li>
                    <li>
                        <strong>Quality</strong> has four metrics. Click a bar of the graph to see its elements in the
                        part. Element quality near 0 where the stress matters is a reason to mesh again.
                    </li>
                </ul>
            </Part>
            <Part id="symmetry" title="Solving a piece of a symmetric part">
                <p>
                    Where a part, its supports, and its loads are all the same on both sides of a plane, one side says
                    what the whole does, with a fraction of the elements. <strong>Symmetry</strong>, under Geometry,
                    picks the piece:
                </p>
                <ul>
                    <li>
                        <strong>Half</strong> keeps one side of a plane: a manifold that&apos;s the same left and right.
                        The plane is through the part&apos;s middle unless you give its position.
                    </li>
                    <li>
                        <strong>Sector</strong> keeps one slice of so many about an axis: one bolt&apos;s eighth of a
                        ring with eight. Its <strong>Middle face</strong> is the face it&apos;s centered on, such as a
                        bolt&apos;s hole, and <strong>Angle</strong> turns it from there. The axis goes through the
                        part&apos;s largest round face about it, unless you give its coordinates.
                    </li>
                </ul>
                <p>
                    Put supports and loads on the whole part (<strong>Show the whole part</strong> brings back the rest
                    to click), and type loads as the whole part&apos;s: the piece takes its share. The cuts are held
                    from moving across themselves, which also keeps the piece from drifting that way. Force reactions
                    are of the piece alone, so one bolt&apos;s eighth shows one bolt&apos;s.
                </p>
                <p>
                    <strong>Mirror symmetry only.</strong> Each cut has to be a mirror: blades or a spiral, which repeat
                    without mirroring, need the whole part, and so do a twisting moment, a sideways load, and modal and
                    buckling load cases, whose shapes needn&apos;t be symmetric. Yansys refuses a load or a support that
                    crosses a cut and differs across it. It can&apos;t tell about one that&apos;s wholly to one side: it
                    solves as if every piece had its like, and says so in the load case, the report, and the slides.
                    Read those.
                </p>
            </Part>
            <Part id="conditions" title="Supports and loads">
                <ul>
                    <li>
                        <strong>Fixed support</strong> holds a face every way. <strong>Displacement</strong> moves it by
                        so much each way, or leaves it free. <strong>Remote displacement</strong> does the same to a
                        point the face follows rigidly, and can turn it.
                    </li>
                    <li>
                        <strong>Frictionless support</strong> stops a face moving in or out, both ways.{" "}
                        <strong>Compression only support</strong> lets it lift off, and takes several solves to find
                        where it does. <strong>Cylindrical support</strong> holds a round face radially, axially, or
                        tangentially. <strong>Elastic support</strong> is a foundation with a stiffness.
                    </li>
                    <li>
                        <strong>Force</strong>, <strong>Pressure</strong>, <strong>Moment</strong>, and{" "}
                        <strong>Bearing load</strong> (on a hole or a pin) go on faces. <strong>Remote force</strong>{" "}
                        acts at a point off the part, so it brings its moment. <strong>Hydrostatic pressure</strong>{" "}
                        grows with the depth below a fluid&apos;s free surface.
                    </li>
                    <li>
                        <strong>Standard Earth gravity</strong> is the way it pulls. <strong>Acceleration</strong> is
                        the way the part speeds up, so its mass drags the other way.{" "}
                        <strong>Rotational velocity</strong> and <strong>Rotational acceleration</strong> turn it about
                        an axis. A scale factor multiplies the velocity, so twice the factor is four times the stress.
                    </li>
                    <li>
                        <strong>Distributed mass</strong> is something the part carries, spread over a face, with no
                        height off it. It needs an acceleration to weigh anything. <strong>Thermal condition</strong> is
                        one temperature for the whole part, and the material&apos;s properties go with it. A modal load
                        case takes these two alone.
                    </li>
                </ul>
            </Part>
            <Part id="results" title="Reading a result">
                <p>
                    A result is drawn on its mesh; Show mesh takes the lines off. Click a node, or an element with
                    Select elements, to read its values, and Ctrl+click (Cmd on a Mac) for more than one. Or type its
                    ID. Deformation is drawn larger than it is, by the scale shown, unless it&apos;s True scale.
                </p>
                <p>
                    <strong>Section</strong>, beside the views, cuts the picture open to see inside the part, its mesh,
                    or a result: pick the axis it&apos;s across, slide it along, and Flip to see the other side. It
                    changes only the view, not what&apos;s solved.
                </p>
            </Part>
            <Part id="numbers" title="Typing numbers">
                <p>
                    Every number can have a unit (<code>5 kN</code>, <code>600 psi</code>, <code>0.25 in</code>), or
                    none, and then it&apos;s in the unit beside the field. SI or US, at the top, is what&apos;s shown;
                    it changes no value. It can also be a formula of the sheets&apos; names: <code>=1.5*MEOP</code>.
                </p>
            </Part>
            <Part id="sheets" title="Sheets">
                <p>
                    A sheet is a spreadsheet whose numbers have units: <code>=F/A</code> of <code>4 kN</code> and{" "}
                    <code>50 mm^2</code> is <code>80 MPa</code>, and adding a length to a force is an error, not a
                    number. Give a cell a <strong>Name</strong>, and every sheet, load, factor, and requirement can use
                    it. A name with an underscore is written with a subscript (<code>sigma_net</code>).
                </p>
                <ul>
                    <li>
                        <strong>Written out</strong>, beside the sheet, shows each named formula as you&apos;d write it
                        by hand: the formula, the numbers in it, and what it comes to. The report and the slides have it
                        too. A cell&apos;s note goes under its line, and a cell styled Heading starts a new calculation.
                    </li>
                    <li>
                        <code>=result(&quot;Proof&quot;, &quot;max_von_mises&quot;)</code> is what a load case came to,
                        so a hand calculation can be checked against it.
                    </li>
                    <li>
                        <code>material.yield_strength</code> and the material&apos;s other properties are names too, so
                        a margin follows the material picked. They&apos;re at 20 °C;{" "}
                        <code>=material(&quot;yield_strength&quot;, 90 K)</code> is one at a temperature.
                    </li>
                    <li>
                        Paste cells from Excel or Google Sheets, as text: their formulas come as the numbers they came
                        to.
                    </li>
                    <li>Functions: {FUNCTION_NAMES.join(", ")}.</li>
                </ul>
            </Part>
            <Part id="materials" title="Materials">
                <p>
                    <Link to="/yansys/materials">Materials</Link> has the team&apos;s cards, and the ones Yansys comes
                    with. Most of those are the design minimums of MIL-HDBK-5G (1994, since replaced by MMPDS), and
                    NIST&apos;s measurements for the cold; <strong>View</strong> says which table or figure each
                    property is from, and which ones nobody has checked. They&apos;re for the product and thickness the
                    card names, so have an admin make a card from your stock&apos;s certificate before trusting a
                    margin. Only admins add, change, and delete cards. Changing a card changes every analysis of it, and
                    marks their results as old. A card&apos;s History has what it was, and who changed it.
                </p>
                <p>
                    A property is its value at 20 °C, and a card can have it <strong>by temperature</strong> too:{" "}
                    <strong>Table</strong>, beside a property on the card, takes a temperature and a value to a line,
                    typed or pasted from a spreadsheet, and where they&apos;re from. Between two temperatures it&apos;s
                    on a straight line; past the ends it isn&apos;t known, and Yansys says so rather than guess. A table
                    of thermal expansion is the mean from 20 °C to each temperature, as handbooks give it. Type another
                    value at 20 °C and its table is scaled to it, keeping its shape, and its source says so.{" "}
                    <strong>View</strong> has all of a card, with each property&apos;s graph, range, and source.
                </p>
                <p>
                    A load case with a <strong>Thermal condition</strong> is solved with the material as it is at that
                    temperature, and its safety factors take the strengths there. A property with no table is taken as
                    at 20 °C, and the load case warns you. To have the cold&apos;s properties without its shrinking,
                    make the condition&apos;s reference temperature the same as its temperature. A modal load case takes
                    a thermal condition for the properties alone: not for the stress it makes.
                </p>
                <p>
                    The stress&ndash;strain graph is drawn from the card, not from a test: Young&apos;s modulus to
                    yield, and a Ramberg&ndash;Osgood curve on to the ultimate strength at the elongation at break,
                    where the card has both. It&apos;s to compare materials by. A solve uses the straight part alone.
                </p>
            </Part>
            <Part id="versions" title="The part's next version">
                <p>
                    An analysis stays on the version of the part it was made of. When Vault has a newer one, Geometry
                    says so: <strong>Move to</strong> takes it, and finds each load&apos;s, support&apos;s, and mesh
                    control&apos;s faces again by where and how big they are. Ones it can&apos;t find are taken off, and
                    it says which: look over every load and support before you solve.
                </p>
            </Part>
            <Part id="slides" title="Slides">
                <p>
                    <strong>Make slides</strong>, on the report, makes a PowerPoint file: the requirements, the
                    material, the boundary conditions, each load case with its picture and takeaways, the hand
                    calculations as equations PowerPoint can edit, the margins, and the open points. It says what&apos;s
                    not met, not solved, or not checked, so read it before you present it, and add what only you know:
                    why the loads are what they are, and what you&apos;ll do next.
                </p>
                <p>
                    An admin sets the team&apos;s template there, from any PowerPoint file in the team&apos;s style. Its
                    layouts, colors, and fonts are kept, and its slides, notes, and comments never leave your computer.
                    Only load cases solved since you opened the page have pictures: Solve all first.
                </p>
            </Part>
            <Part id="limits" title="What it can't tell you">
                <ul>
                    <li>
                        <strong>It&apos;s linear.</strong> The material never yields, and the part&apos;s stiffness
                        never changes as it bends. A stress over yield is wrong, not just high: it says the part yields,
                        not how far.
                    </li>
                    <li>
                        <strong>One solid at a time.</strong> There&apos;s no contact, no bolts, and no assembly. What
                        the part is bolted to is a support, which is stiffer than any real joint.
                    </li>
                    <li>
                        <strong>Stress at a sharp inside corner, or at a fixed face&apos;s edge, never settles:</strong>{" "}
                        it grows for as long as the mesh gets finer. &ldquo;Away from supports&rdquo; leaves out the
                        elements touching a support, which are smaller on a finer mesh, so it can keep growing too: read
                        the stress at a node a known distance off instead. A sharp corner in the part needs its fillet,
                        or your judgment.
                    </li>
                    <li>
                        <strong>Buckling is an upper bound.</strong> Real parts, thin shells most of all, buckle well
                        under it. Use a knockdown factor.
                    </li>
                    <li>There&apos;s no fatigue, fracture, creep, plasticity, impact, or random vibration.</li>
                    <li>
                        <strong>Check it by hand.</strong> A result nobody has checked against a hand calculation
                        isn&apos;t an analysis yet. That&apos;s what the sheets are for.
                    </li>
                </ul>
            </Part>
            <Part id="how" title="How it works">
                <p>
                    It solves with CalculiX, an open finite element solver, in your browser: nothing&apos;s queued on
                    the server, and a big model is limited by your computer&apos;s memory. It needs Chrome or Edge 133,
                    or Firefox 134, or newer. Safari can&apos;t run it yet, but it opens analyses and shows their
                    numbers. Pictures of the stress aren&apos;t kept, only the numbers, so solve again to see them.
                </p>
            </Part>
        </section>
    );
}
