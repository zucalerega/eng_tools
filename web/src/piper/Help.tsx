import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "../router";

// What Piper does, and how: one page, from the top bar's Help. Its topics go down the page, and the contents beside
// them keep to the one you're reading.

interface Topic {
    title: string;
    body: ReactNode;
}

/** A topic's id, for its link in the contents (and in the address): "Test data from Yorg" is help-test-data-from-yorg. */
const idOf = (title: string) =>
    `help-${title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")}`;

function Keys({ rows }: { rows: [ReactNode, string][] }) {
    return (
        <dl className="piper-help-keys">
            {rows.map(([key, what]) => (
                <div key={what}>
                    <dt>{key}</dt>
                    <dd>{what}</dd>
                </div>
            ))}
        </dl>
    );
}

const TOPICS: Topic[] = [
    {
        title: "Getting started",
        body: (
            <ul>
                <li>
                    <Link to="/piper">New diagram</Link> makes one, empty or from an example (a pressure-fed engine's
                    feed system) to change or learn from, in the folder you're in.
                </li>
                <li>
                    The diagrams are in folders, as Yorg&apos;s datasets are. <em>New folder</em> makes one where you
                    are; open a folder to see what&apos;s in it, and the way back up is above its name. Each folder says
                    how many diagrams it holds, and can be renamed, or deleted once it&apos;s empty.
                </li>
                <li>
                    Drag a diagram (or a folder) onto a folder, or onto a folder in the way back up, to move it there.
                    Or check diagrams, then <em>Move to…</em>; dragging one of those checked takes them all. Checked
                    ones of yours are deleted together with <em>Delete…</em>, to{" "}
                    <Link to="/piper/deleted">Deleted diagrams</Link>, where they can be checked and restored together.
                </li>
                <li>
                    <em>Find diagrams</em> looks in every folder, and says which folder each is in: names, folders,
                    descriptions, and parts&apos; tags (<code>PT-101</code> finds the diagrams it&apos;s on).
                </li>
                <li>
                    In a diagram, its name at the top renames it, moves it, or describes it. Its folder is chosen from
                    the diagrams&apos; folders, starting in the one it&apos;s in; <em>New folder</em> there makes one.
                </li>
                <li>
                    A diagram opens to be looked at: the drawing in the middle, and on the right whatever's selected, as
                    it is. <em>Edit</em>, at the top, makes it yours to change, with the library of parts on the left; a
                    diagram you've just made opens ready to edit. With nothing selected, the right side is the diagram's
                    fluids and colors.
                </li>
                <li>
                    Everyone can open and change every diagram. It saves itself a second after each change, and every
                    change is kept in its history.
                </li>
            </ul>
        ),
    },
    {
        title: "Parts",
        body: (
            <ul>
                <li>
                    Drag a part from the library onto the drawing, or click it and then click where it goes (Shift-click
                    to place several). Double-click it to put it in the middle of the view.
                </li>
                <li>
                    Find a part by any of its names: <em>MOV</em>, <em>PRV</em>, <em>COPV</em>, <em>cav</em>,{" "}
                    <em>3x2</em>, <em>thermocouple</em>. Valves (ball, solenoid, pneumatic, motorized, needle, check,
                    relief, regulators, burst discs, quick disconnects, and 3/2 and 5/2 solenoid valves), tanks, bottles
                    and COPVs, orifices and venturis, flow meters, filters, diffusers, instruments (PT, TC, RTD, load
                    cells...), engines, pumps, vents, tees, manifolds, a box for anything else (a DAQ, a test stand),
                    notes, regions, a legend, a title block, and pictures.
                </li>
                <li>
                    <em>Shapes</em> (search <em>cosmetic</em>) are drawn for how the drawing looks: rectangles, rounded
                    rectangles, ellipses, triangles, diamonds, lines, arrows, and double arrows. Drag a selected one's
                    square corner to size it. On the right, give a shape a <em>Fill</em>, an <em>Outline</em> color and{" "}
                    <em>Outline style</em> (solid, dashed, dotted, or none), a <em>Weight</em>, and a{" "}
                    <em>Transparency</em>. A line or an arrow has its <em>Arrowheads</em> and a <em>Direction</em>:
                    level, or corner to corner across its box, so sizing it sets its angle (<kbd>R</kbd> turns it).
                    Lines route straight through shapes, and the parts list, the legend, Find, and the simulation leave
                    them out.
                </li>
                <li>
                    A <em>Picture</em> shows a PNG or a JPEG of your own (an injector, a TCA, a photo of the stand), up
                    to 5 MB: drop the file on the drawing, or place one from the library and choose it on the right (
                    <em>Replace…</em> changes it). Drag its square corner to size it: it keeps its shape. It's kept in
                    Piper with the diagram, and the exports (PDF, SVG, PNG) have it in them.
                </li>
                <li>
                    Each new part is tagged with the next number free (<code>PT-3</code> after <code>PT-2</code>),
                    beside it, where you drag it. Double-click a part to type its tag.
                </li>
                <li>
                    A part can link to pages about it: an FMV to its Notion page, a COTS valve to its spec sheet. While
                    you're editing, select it and click <em>+ Add a link</em> under its tag, on the right: a name (
                    <em>Notion</em>), and its address. Anyone looking at the diagram selects the part and clicks a link
                    to open it, in a tab of its own; a part with links has a small chain mark at its top right. Only web
                    pages (<code>https://</code>, <code>http://</code>) and email (<code>mailto:</code>) can be linked.
                    The <em>×</em> beside a link removes it.
                </li>
                <li>
                    A part a FullFlow network was made of has FullFlow&apos;s mark at its top left: hover it for which
                    networks. Changing the part changes nothing there, but marks the network&apos;s part to refresh.
                    Beside FullFlow, drag a part with the right mouse button into the network, or right-click it &gt;{" "}
                    <em>Add to FullFlow</em>.
                </li>
                <li>
                    An instrument is a bubble with the letter of what it measures in it, whatever its tag says (
                    <code>P</code> for pressure, <code>T</code> for temperature, <code>F</code> for flow, <code>W</code>{" "}
                    for a load cell), and its whole tag (<code>PT-101</code>) at its side. A duplicated or triplicated
                    sensor (two or three on one tap) is two or three bubbles side by side, A, B, and C: set{" "}
                    <em>Sensors</em> to how many, or place one from the library. Each reads its own test channel: those
                    its <em>Test channel</em> names (separated by commas), or its tag's with A, B, and C after it (
                    <code>PT-101A</code>, <code>PT-101B</code>).
                </li>
                <li>
                    Valves are small on their lines, as P&IDs draw them: a bowtie body, with what works it on a short
                    stem: a handle, or a box with <code>S</code> for a solenoid, <code>P</code> for pneumatic, or{" "}
                    <code>M</code> for a motor. A pneumatic valve's <code>P</code> box has a port on its top for the air
                    that works it, from a 3/2 or 5/2 solenoid valve's port: a line drawn to it is a pneumatic signal,
                    follows the valve when it moves, and carries none of what flows through the valve, which Simulation
                    mode leaves it out of. A regulator's line from its diaphragm goes to the pressure it holds; an
                    orifice is its plate on a short run of pipe, half a valve's length; a vent is the spray of what it
                    lets go, in its line's color; a pump stands on its base, its discharge leaving its top.
                </li>
                <li>
                    The <em>3/2</em> and <em>5/2 solenoid valves</em> are drawn as pneumatic schematics draw them (ISO
                    1219): a box for each of the valve's two positions, with its flow paths (arrows) and its shut ports
                    (a T), the solenoid at its left end and the spring that returns it at its right. Its ports are on
                    the box it rests in, numbered as ISO 5599 numbers them: a 3/2's supply (1) and exhaust (3) below,
                    what it feeds (2) above; a 5/2's supply (1) below its middle, what it feeds (4 and 2) above, and its
                    exhausts (5 and 3) below. The position its state puts it in is tinted in that state's color: at
                    rest, its normal state's (a 3/2 is normally closed, its supply shut, or normally open; a 5/2 has no
                    normal state); with a test, open or closed.
                </li>
                <li>
                    A <em>Manifold</em> takes its supply at one end and gives it out to its ports on all four sides, set
                    on the right: <em>Top ports</em> (2 to 8, 4 as it starts), and <em>Bottom ports</em>,{" "}
                    <em>Left ports</em>, and <em>Right ports</em> (0 to 5 each; one on each end and none on its bottom
                    as it starts). It grows to fit them, on the grid. Take a port away and a line on it stays, ending
                    where the port was. A <em>Tank</em> has two ports on each side, and 1 to 5 on its top and on its
                    bottom: <em>Top ports</em> and <em>Bottom ports</em>, on the right. Every port on its top is its
                    ullage, its pressurant or vent, and every one on its bottom its liquid; take one away and a line on
                    it stays, ending where it was. An <em>Engine</em> is its injector and its chamber in one part: fuel
                    comes into its injector's top on the left, ox on the right, and its chamber has a tap each side. For
                    sensors on its injector's manifolds, give it <em>Fuel manifold ports</em> and{" "}
                    <em>Ox manifold ports</em> (up to 2 each, on the right), on its injector's top outward from each
                    inlet; its injector is then drawn reaching out under them. Its injector's element type, elements,
                    stiffness, CdAs, and material are fields of its own. A <em>Diffuser</em> goes into a line, as a
                    tank's pressurant inlet has one, its arrows the way the flow leaves it. Or put it inside a tank: its{" "}
                    <em>Inside</em>, on the right, picks a tank (or dewar, sphere, or bottle) and the port it&apos;s fed
                    through. It&apos;s drawn just inside that port, facing in, and moves with the tank; the line to the
                    port feeds it, and its own lines move to the port. Copying or deleting the tank takes it too.{" "}
                    <em>Not inside a tank</em> takes it out.
                </li>
                <li>
                    Drag to move, <kbd>R</kbd> to turn a quarter, <kbd>F</kbd> to flip (a flip never mirrors the words
                    on a part: they still read forwards). Drag on an empty spot to select everything in a box;
                    Shift-click adds to what's selected. Select several to line them up or space them evenly. Where
                    parts overlap (a valve on a picture of the stand), <em>Bring to front</em> (<kbd>]</kbd>) draws
                    what's selected over everything, and <em>Send to back</em> (<kbd>[</kbd>) under everything, the
                    lines too.
                </li>
                <li>
                    Right-click a part or a line for a menu: <em>Cut</em>, <em>Copy</em>, <em>Paste</em>,{" "}
                    <em>Duplicate</em>, <em>Rotate</em>, <em>Flip</em>, <em>Bring to front</em>, <em>Send to back</em>,{" "}
                    <em>Zoom to</em>, <em>Fit all</em>, <em>Select all</em>, and <em>Delete</em>, each with its key.
                    It&apos;s for everything selected if you right-click one of them, else just what you clicked; on an
                    empty spot, what needs something to act on is grayed out. <em>Paste</em> puts what you last copied
                    from a drawing in this browser (any tab or diagram) where you right-clicked, and is grayed out until
                    you&apos;ve copied something; <kbd>Ctrl</kbd>+<kbd>V</kbd> still pastes the clipboard.{" "}
                    <em>Zoom to</em> puts what&apos;s selected, all of it together, in the middle of the view, a quarter
                    of its height. On a diagram you&apos;re only looking at, the menu copies and zooms.
                </li>
                <li>
                    Drag the round handle at a selected part's corner to make it any size from a quarter of its own to
                    four times, in steps of 5% (hold Alt for 1%), or type its <em>Size</em> on the right, in percent;
                    its ports stay on the grid, so its lines stay straight (drawn very small, ports close together go
                    just off it rather than meet). <em>Label size</em>, in percent too, makes its tag and properties any
                    size of their own; left empty, they're the diagram's.
                </li>
                <li>
                    Tanks, dewars, spherical tanks, gas bottles, COPVs, and manifolds have square handles on their sides
                    and corners instead: drag one to make the part wider or taller, its other sides staying where they
                    are. Its ports move with its sides, and a stretched manifold spreads its ports out along it. It goes
                    in steps that keep its ports on the grid, and no smaller than room for its ports. Its <em>Size</em>,
                    on the right, still makes it bigger or smaller as a whole.
                </li>
                <li>
                    A <em>Text</em> note is sized to its words until you drag its square corner handle: then it's a
                    block of that width and height, its words wrapped to it. Its weight (bold), slant (italic), font
                    (sans serif, serif, or monospace, which print as Helvetica, Times, and Courier), alignment, and a
                    box around it are on the right.
                </li>
                <li>
                    Dragged together, parts take the lines between them along as they were, and a tee comes too when
                    everything on its lines moves; lines to parts left behind follow their ends.
                </li>
            </ul>
        ),
    },
    {
        title: "Finding a part",
        body: (
            <ul>
                <li>
                    <em>Find a tag</em>, in the toolbar (or <kbd>Ctrl</kbd>+<kbd>F</kbd>), finds a part or a line by its
                    tag (<code>PUREG</code>, <code>PT-101</code>), whatever its case and with or without its dashes, or
                    by what it is or holds (<em>regulator</em>, <em>LOX</em>). It looks through all the diagram's pages,
                    and says which page each is on. Pick one, or press <kbd>Enter</kbd> for the first: the drawing goes
                    to it, on its page, selected.
                </li>
                <li>
                    A search on the <Link to="/piper">diagrams</Link> finds the diagrams a tag is on, and each opens at
                    it.
                </li>
                <li>
                    <em>Parts</em>, in the toolbar, lists every part in a table to sort and narrow (all its valves, say,
                    or what's on GN2), on a page of its own; a tag there opens the drawing at its part.
                </li>
            </ul>
        ),
    },
    {
        title: "Pages and sheets",
        body: (
            <ul>
                <li>
                    A diagram can have pages, as a P&ID's sheets: the vehicle on one, the ground systems on another.
                    They're the tabs at the foot of the drawing. <em>+</em> adds one; a page's <em>⋯</em> menu (or a
                    double-click on its tab) renames it, moves it left or right, or deletes it. Undo brings a deleted
                    page back. The fluids, colors, and label size are the diagram's, the same on every page.
                </li>
                <li>
                    <em>Printed sheet</em>, in a page's panel (with nothing selected), picks the paper it prints on: its
                    outline shows on the drawing, with the sheet's border and the corner the title block takes, and the
                    page prints just there, at that scale, however the drawing changes. <em>Landscape</em> turns it, and{" "}
                    <em>Fit the sheet to the page</em> moves it to what's on the page now. A page without one is fitted
                    to the PDF's paper.
                </li>
                <li>
                    An <em>Off-page connector</em> says where a line goes on: pick the page in <em>To page</em>, and the
                    part it arrives at in <em>At</em> (its connector there, say). It's written <code>TO</code> and the
                    page's name until you write its words yourself. <em>Go to</em>, or a double-click on it, goes there;
                    the part it arrives at lists it under <em>Comes from</em>, to go back.
                </li>
                <li>
                    A part can be drawn on more than one page: the pressurant system and the propellant system on sheets
                    of their own, to print, and a combined schematic of both, to look at online. Copy parts from one
                    page and paste them on another and they keep their tags, as the same parts drawn again, and they're
                    taken out of the parts list, so it has each one once. <em>In the parts list</em>, in a part's panel
                    (or for everything selected), takes a part out of the list or puts it back. Two parts in the list
                    with the same tag are warned of; a copy taken out of it isn't.
                </li>
                <li>
                    Once a diagram is saved with pages, a tab opened before Piper had them can't save it (it would keep
                    only one page): it says to reload, which gets the new Piper.
                </li>
            </ul>
        ),
    },
    {
        title: "Lines",
        body: (
            <ul>
                <li>
                    A part shows its ports (the dots) when the pointer's on it. Drag from one to another part's port to
                    draw a line, to a line to tee into it, or anywhere to end it there. Dropped on a part, it goes to
                    that part's nearest port.
                </li>
                <li>
                    The line tool (<kbd>L</kbd>) draws from anywhere, a line included.
                </li>
                <li>
                    A line routes itself: out of each port the way it faces, then the shortest way, with the fewest
                    bends, around parts. Moving a part routes its lines again.
                </li>
                <li>
                    Drag a line's segment to move it: the line keeps its bends from then on, and follows its ends when
                    they move. Where following would tangle it (back over itself, into a port from behind, through a
                    part, or round a loop it didn't have), it routes itself again instead, and from then on.{" "}
                    <em>Route automatically</em> (on the right) puts it back; on a line that routes itself,{" "}
                    <em>Route again</em> tidies one that's gone wrong. Drag a selected line's end to another port.
                </li>
                <li>Lines that cross without joining hop over each other. A tee shows its dot.</li>
                <li>
                    A line's type: pipe, tubing, flex hose, pneumatic, electrical, or data. A new line is tubing (a tee
                    is the type of the line it tees into); change it in its properties. Flow arrows show which way it
                    flows.
                </li>
            </ul>
        ),
    },
    {
        title: "Fittings and tubing",
        body: (
            <ul>
                <li>
                    <em>Ports</em>, folded away in a part&apos;s panel, says what each of its ports is: its type (NPT,
                    AN, Swage, ORB, ORFS, Weld, or Flange), its size (1/16 to 1 1/2), and whether it&apos;s male or
                    female (a weld or a flange is neither). With more than one port, the <em>All</em> row sets them
                    together.
                </li>
                <li>
                    Every pipe, tube, flex hose, and pneumatic line gets a fitting by itself where it meets a part: a
                    male AN on the tube&apos;s side, and the other side to suit the port (its type, the other sex). Its
                    sizes are the port&apos;s and the line&apos;s (<em>Size</em>), and it follows them as they&apos;re
                    set. Male AN tube sides have a B-nut and sleeve, except on flex hose. A port that&apos;s already
                    male AN in the tube&apos;s size needs only the B-nut and sleeve. Different sizes make a reducing
                    fitting, and the line&apos;s panel says so.
                </li>
                <li>
                    A tube on a <em>Weld</em> port is welded straight in, with no fitting, and marked by a short wavy
                    line across it. A tube side set to <em>Weld</em> on any other port makes an adapter that&apos;s
                    welded to the tube. Wherever there&apos;s a weld, the fitting has a <em>Filler</em> for its filler
                    metal (ER316L, say). A tube on a <em>Flange</em> port gets a flange-to-AN adapter, and a side can be
                    set to <em>Flange</em> on any fitting, so a weld or flange on one side and threads on the other is
                    one adapter.
                </li>
                <li>
                    On the drawing, a small block across the line beside a part is an adapter, and a thin bar only a
                    B-nut and sleeve; point at one to see what it is. Lines meeting in a tee make a tee or cross
                    fitting, its dot.
                </li>
                <li>
                    To choose a fitting yourself, select the line and open it under <em>Fittings</em>: its port side,
                    its tube side, and its <em>B-nut &amp; sleeve</em>. The top choice of each is the one worked out.
                    What you set stays; the rest still follows. <em>Back to automatic</em> undoes it.
                </li>
                <li>
                    <em>Parts</em>, in the toolbar, has a <em>Fittings</em> tab and a <em>Tubing</em> tab. <em>Each</em>{" "}
                    lists them one by one, and <em>Totals</em> counts those that are the same: fittings by type, sizes,
                    and sexes; tubes by type, size, wall, and material, with their lengths together. Caps and reducers
                    are listed with the fittings, and flex hose parts with the tubing.
                </li>
                <li>
                    Every part, tube, and fitting has a <em>Mass</em>, in the diagram&apos;s unit of mass (see{" "}
                    <em>Units</em>). A fitting&apos;s is set under <em>Fittings</em>, for the adapter, B-nut, and sleeve
                    at that end together. Select several things and the inspector adds up what they weigh;{" "}
                    <em>Parts</em> adds up what&apos;s shown (pick Valves or Instruments for theirs) and the whole
                    diagram. What has no mass set is counted as unset, not as zero.
                </li>
                <li>
                    A connection is tubing until it&apos;s set otherwise. When two parts are joined with no tube between
                    them, select the line and set its <em>Type</em>: <em>Fitting</em>, one fitting with a side in each
                    part&apos;s port, marked by a block at the line&apos;s middle; <em>Screw-in</em>, one part threaded
                    straight into the other (a PT into a manifold), with no fitting and no mark; or <em>Flange</em>, two
                    bars at the middle, listed as two flanges, a gasket, and a bolt set; or <em>Weld</em>, the parts
                    welded together, marked by a short wavy line across the middle, with nothing listed and only a{" "}
                    <em>Filler</em> to set. The line is still drawn, but it isn&apos;t listed as tubing. Its panel and
                    label leave out the line&apos;s size, wall, material, length, and mass, and the joint takes none of
                    them: a flange&apos;s size is its ports&apos;, or the one you pick under <em>Fittings</em> when they
                    have none, and a flange&apos;s material, or a fitting&apos;s material and mass, are set there.{" "}
                    <em>Tubing</em> (or any other line type) puts it all back.
                </li>
                <li>
                    Each fitting has a <em>Material</em>: the line&apos;s, until you set it at the fitting (a tee&apos;s
                    in its own panel); a joint&apos;s is only what you set at it. B-nuts and sleeves are their
                    fitting&apos;s, and flanges the joint&apos;s; gaskets and bolt sets have none. <em>Totals</em>{" "}
                    counts different materials apart. Every <em>Material</em> is picked from FullFlow&apos;s and the
                    team&apos;s (FullFlow &gt; User-defined); one typed before stays as it was.
                </li>
            </ul>
        ),
    },
    {
        title: "Snapping",
        body: (
            <ul>
                <li>
                    Everything sits on a grid, and so does every part's ports: lines between parts lined up are
                    straight.
                </li>
                <li>
                    A part being dragged lines its ports up with the ports its lines go to, and its center with other
                    parts', and shows a gold guide where it did.
                </li>
                <li>
                    Hold <kbd>Alt</kbd> to drag freely, off the grid.
                </li>
            </ul>
        ),
    },
    {
        title: "Into a line",
        body: (
            <ul>
                <li>
                    Drop a valve (or an orifice, a filter, a flow meter: anything with two ports facing apart) on a
                    line, and it goes into it, turned the line's way. The line is highlighted gold before you let go.
                </li>
                <li>Delete it, and the line joins up again.</li>
                <li>
                    Delete a part with lines to other places, and the lines stay, ending where it was, to draw on to
                    something else.
                </li>
            </ul>
        ),
    },
    {
        title: "Properties and tags",
        body: (
            <ul>
                <li>
                    Select a part to say what it is: a valve's body, actuation, normal state, size, Cv, and MAWP; a
                    tank's fluid, volume, MEOP, and MAWP; an orifice's diameter and discharge coefficient. A sensor has
                    what fits what it measures, with its model and DAQ channel: a pressure transducer its range, output
                    signal (a voltage, a 4-20 mA current, or mV/V) and output range, and MAWP; a thermocouple its type
                    (K, T...), junction, probe, sheath, range, and MAWP; an RTD its element and wires; a load cell its
                    range and output (mV/V). Change what it measures, and what it said before stays, as a field of its
                    own, to keep or remove. Every part that holds pressure, and every line, has its MAWP. Type just the
                    number: its unit is beside the box, in the diagram's units (see <em>Units</em>, below).
                </li>
                <li>
                    The eye beside a property shows it under the part's tag on the drawing. <em>Add a field</em> gives a
                    part (or a line) anything else the team wants to keep: a part number, a torque.
                </li>
                <li>A tag two parts share is marked, in the drawing and on the right.</li>
            </ul>
        ),
    },
    {
        title: "Units",
        body: (
            <ul>
                <li>
                    <strong>Units</strong>, in the toolbar (it says the setup: <em>(in, lbm, lbf, psi, K, V, mA)</em>),
                    picks the unit of each thing Piper measures, each on its own: length, area, volume, mass, force,
                    pressure, temperature, flow, mass flow, power, voltage, current, flow coefficient (Cv or Kv),
                    density, specific heat, and thermal conductance. Every value, in the panel, the parts list, the
                    drawing, the exports, and Simulation mode, changes to it at once, and nothing is lost by changing
                    back. A filter&apos;s microns, a percentage, and a load cell&apos;s mV/V are always in those. A
                    valve&apos;s <strong>Flow coefficient (Cv)</strong> reads in gpm, and in m³/h as Kv.
                </li>
                <li>
                    A field takes just the number: its unit is beside it. A number typed with a unit (
                    <code>500 psi</code>) is converted. A range, a probe, or a hole pattern is a few boxes on one line.
                    So is a sensor&apos;s output, in its signal&apos;s unit: change the signal (or what it measures),
                    and what it said is kept as text, as it read, never read as something else.
                </li>
                <li>
                    What you pick is yours, and kept in this browser. <em>Make the diagram&apos;s</em> saves it with the
                    diagram, for everyone who opens it; <em>Back to the diagram&apos;s</em> drops yours. Values written
                    before units are read as numbers when the diagram opens; any that can&apos;t be are marked, to type
                    again. Tube, fitting, and valve sizes stay as nominal fractions (1/4 in) whatever the units.
                </li>
            </ul>
        ),
    },
    {
        title: "Fluids and states",
        body: (
            <ul>
                <li>
                    Each line carries a fluid, drawn in its color: LOX in blue, RP-1 in red, nitrogen in green, helium
                    in purple, combustion gas (HOT GAS) in rose... A line drawn from a run takes its fluid.{" "}
                    <em>Carry it along its run</em> sets the fluid on every line it reaches through valves, fittings,
                    and instruments.
                </li>
                <li>
                    Lines don't write their fluid on themselves unless you say so: the eye beside a line's fluid shows
                    its label, and with nothing selected, <em>Show on every line</em> or <em>Hide on every line</em>{" "}
                    does it for all of them. A label that's the same along a run (its fluid, or a pipe's tag) is written
                    once, on the run's longest stretch that no part covers, not on every piece its valves cut it into:
                    moving a part along it moves the label, rather than adding another.
                </li>
                <li>
                    A tank holds a fluid too: a liquid fills its lower part, a gas all of it, with the label inside.
                </li>
                <li>
                    Valves are drawn by their normal state: normally open (NO) green, normally closed (NC) red, and a
                    double-acting valve that fails in place (FIP) slate blue. The color says it, so it isn't written
                    beside them too; <em>Show on every valve</em> (with nothing selected) writes it, or the eye beside
                    one valve's state.
                </li>
                <li>
                    With nothing selected, the right side changes the diagram's fluids (their colors, labels, and names,
                    and whether each is a gas), adds its own, sets its valves' colors, and sets its <em>Label size</em>,
                    in percent of the standard (100), from half to three times. The legend (in the library's Notes)
                    lists what its lines carry and its valves' states.
                </li>
                <li>
                    The team's color schemes are on <Link to="/piper/schemes">Schemes</Link>: each one's fluids and
                    valve state colors, defined by the team. Anyone can make one; only whoever made it, or an admin, can
                    change or delete it. New diagrams start in the team's default (an admin's to pick and change);{" "}
                    <em>Colors from</em>, with nothing selected, gives a diagram another's. When the scheme changes, the
                    diagram says so: <em>Take its colors again</em>.
                </li>
            </ul>
        ),
    },
    {
        title: "Test data from Yorg",
        body: (
            <ul>
                <li>
                    <em>Test data</em> reads the diagram against a test in <Link to="/yorg">Yorg</Link>: each instrument
                    shows its channel's value, and each valve its state (open green, closed red, anything else amber),
                    in a badge on a line to it.
                </li>
                <li>
                    Pick the test from Yorg&apos;s folders, as Yorg&apos;s datasets page shows them: it opens in the
                    folder of the test chosen, each test says when it was added, and a few letters of a name find it in
                    any folder.
                </li>
                <li>
                    A part reads the channel named as its tag (<code>PT-101</code> reads PT-101), or the one in its{" "}
                    <em>Test channel</em>: type it, or pick it from the test's channels, which narrow to what you type.
                    Names match whatever their case, then ignoring spaces, dashes, and underscores. Parts with no
                    channel in the test are listed.
                </li>
                <li>
                    Drag the timeline, or play the test (at a tenth of its speed up to ten times it). The ticks on it
                    are the test's events: click one to go there.
                </li>
                <li>
                    Select an instrument to see its channel over the whole test. <em>Plot in Yorg</em> opens the test in
                    Yorg with those channels plotted.
                </li>
                <li>
                    The page's address has the test and the time: copy it to send someone that moment. The diagram opens
                    to them again in this browser, until you close <em>Test data</em>.
                </li>
            </ul>
        ),
    },
    {
        title: "Editing, one at a time",
        body: (
            <ul>
                <li>
                    One person edits a diagram at a time, so no one's changes go over anyone else's. <em>Edit</em> makes
                    it yours: until you're done, no one else can change it, and the diagrams list and everyone who has
                    it open see that you're editing it. <em>Done editing</em> saves what&apos;s left and lets anyone
                    edit it.
                </li>
                <li>
                    While someone else is editing it, it says who, and <em>Edit</em> waits until they're done. You can
                    still look at it, move around it, select parts to read them, see a test on it, and export it; what
                    they save shows within half a minute, and as soon as you come back to the tab.
                </li>
                <li>
                    Closing the tab, or going to another page, lets it go at once. Left open with nothing done in it,
                    it's let go about 25 minutes after the last click or key (back at it, you go on editing, if no one
                    else has started); a laptop shut or a browser that crashed lets it go ten minutes later.
                </li>
                <li>
                    An admin can <em>Take over</em> from whoever's editing it. Their changes are saved as they make
                    them; a change of theirs after that isn't saved over yours. They're told, and can save theirs as a
                    new diagram, or load yours.
                </li>
            </ul>
        ),
    },
    {
        title: "Simulation",
        body: (
            <ul>
                <li>
                    <em>Simulation</em>, in the editor's bar (for admins, while it's tried out), makes the P&amp;ID a
                    model of the system, simulated with <a href="https://github.com/saakethramoju/FullFlow">FullFlow</a>{" "}
                    against a test from Yorg, to tune it until it matches what was measured. What it adds shows only
                    while it's on: turn it off, and the editor is as it was.
                </li>
                <li>
                    The P&amp;ID is the model, drawn as any diagram is. Tanks, bottles, the engine, and vents hold the
                    pressures; valves, regulators, orifices, and venturis carry the flow between them; lines and tees
                    join into one point. Whether a part carries liquid or gas comes from its lines' fluids, so give each
                    run of lines its fluid (<em>Carry along its run</em> does the rest).
                </li>
                <li>
                    Select a part to set it up in the model, in the inspector's <em>Simulation</em> box, while you're
                    editing the diagram: what it is (a bottle as a supply, or a vessel that blows down), its CdA,
                    opening time, a tank's volume and fill. Settings marked <em>tune</em> are knobs. A liquid line can
                    be modeled as a line, with its friction and its liquid's inertia; a gas line's box sets the tubing
                    it's part of.
                </li>
                <li>
                    Its channels come from the P&amp;ID: a valve's command is its Test channel (or its tag); a pressure
                    transducer reads the pressure where it taps (a tank's, the point between two valves); a thermocouple
                    tapping a tank above its liquid reads its ullage; and a flow meter, the flow through what it's in
                    line with. A tank's, a supply's, or the engine's chamber's transducer drives it; the others are
                    compared. A transducer on a port of the engine's injector reads that manifold's pressure: where its
                    propellant reaches the engine, its <em>Injector stiffness</em> (20 %, or 0.2: the injector's drop
                    over the chamber's pressure, absolute) above the chamber's. Without one, it's the chamber's; leave
                    it empty when the injector's drawn as orifices of its own, or its drop counts twice. Uncheck a
                    channel in its part's <em>Simulation</em> box to leave it out and set the conditions yourself: the
                    part then does what its settings say (a valve stays where they have it, a tank holds the pressure
                    set on it).
                </li>
                <li>
                    In its panel, pick the test, the run's window (<em>◷</em> takes the time on the timeline), the time
                    step, and the solver, then <em>Run</em>. Each compared channel is plotted with the model, with how
                    far apart they are. At the time on the timeline, each instrument's badge on the drawing shows what
                    the test measured, then the model's value in gold, in the diagram's units; a tank shows its
                    pressure, and a valve or an orifice what flows through it, while anything does, in gold alone. The
                    panel lists what keeps the model from running, each with <em>Go to</em>.
                </li>
                <li>
                    <em>Tune…</em> fits the knobs you pick (running the model again and again), or anchors each to a
                    sensor (one run, the knob moved at every time step to match it); <em>Apply to the P&amp;ID</em> puts
                    what it found on the parts, once you're editing it. Runs, fits, and anchoring don't change the
                    drawing, so you can run them while it's only looked at. <em>Script</em> shows the FullFlow code that
                    runs, and <em>How it's modeled</em> how each part is built of FullFlow's components.
                </li>
                <li>
                    <em>New diagram</em> has three P&amp;IDs to simulate: a cold flow, a pressurized flow, and Vespula's
                    prop system, with its run's data as a test in Yorg.
                </li>
            </ul>
        ),
    },
    {
        title: "Saving and history",
        body: (
            <ul>
                <li>
                    A diagram saves itself a second after each change while you're editing it. If it was saved from
                    another window of yours after you opened it here, it stops and asks: keep yours (saved over the
                    other, which stays in the history), save yours as a new diagram, or load the other.
                </li>
                <li>
                    Beside its name, <em>Not saved</em> says why: out of reach or signed out, it tries again on its own
                    (sign in again in another tab); too big, and your next change (deleting something) is saved. Keep
                    the page open until it says <em>Saved</em>.
                </li>
                <li>
                    <em>History</em> lists its revisions, each one person's changes (up to half an hour of them).
                    <em> Look</em> shows one; <em>Restore</em> makes it the drawing again, as a new revision.{" "}
                    <em>Name</em> one (<code>Rev B, for HF-3</code>) to keep it as it is.
                </li>
                <li>
                    Release one for a design review or before a test: <em>Release…</em> on a revision, say what it's
                    for, and pick its approvers (at least one besides you). Each approves it or rejects it, saying why;
                    once they all approve, it's the diagram's next release, Rev A, then B..., and it never changes.
                    Editing goes on in the revisions after it, and the diagram's name says <em>Draft after Rev A</em>.
                </li>
                <li>
                    One release waits at a time, each of a revision after the last released, and whoever asked can
                    withdraw it. A PDF on a drawing sheet lists the releases, with who approved each, and its title
                    block says which revision it is (<code>A</code>, or <code>7 (after A)</code>).
                </li>
                <li>
                    Whoever made a diagram, or an admin, can delete it: it waits in{" "}
                    <Link to="/piper/deleted">Deleted diagrams</Link>, with its history, to be restored. Deleted while
                    you have it open, it says so; restore it there, and what you changed is saved.
                </li>
            </ul>
        ),
    },
    {
        title: "Importing from Visio",
        body: (
            <ul>
                <li>
                    <em>Import Visio…</em> on the <Link to="/piper">diagrams</Link> asks for the drawing (or drop a
                    .vsdx on them), then shows it, with <em>Choose another…</em> if it's the wrong one. <em>Import</em>{" "}
                    makes a diagram of it, in the folder you're in, its pages as Visio has them.
                </li>
                <li>
                    Its valves, regulators, relief valves, orifices, diffusers, quick disconnects, and sensors become
                    Piper's parts: by the stencil they're from (a <em>Powered valve</em>, a <em>Grille diffuser</em>),
                    or, drawn by hand, by what their tags say (<code>PRV</code> a relief valve, <code>FTPT</code> a
                    pressure transducer, <code>FO-1</code> an orifice, <code>ODIFF</code> a diffuser). Each is tagged
                    with its label, beside it or grouped with it, given its set pressure (<code>S.P. 145 PSI</code>),
                    and worked as its actuator's letter says (S a solenoid, P air). A line glued to a pneumatic valve's
                    actuator ends on the port on top of its box.
                </li>
                <li>
                    A <em>3/2 valve</em> or <em>5/2 valve</em> becomes Piper's 3/2 or 5/2 solenoid valve, its lines on
                    the ports they were glued at. Its ports are on the box it rests in: where the drawing's lines meet
                    its left box, it's moved over by a box so they're there.
                </li>
                <li>
                    Everything else is drawn as Visio drew it, as a <em>figure</em>: the vehicle and its tanks, a
                    manifold (any size, its lines anywhere along it, which Piper's own manifold would move), the
                    drawing's key and title block, its words in their colors and sizes. A figure is drawn under the
                    lines; click its edge to select it. The import lists the symbols Piper has no part for, to replace
                    with parts from the library or keep. A figure isn't simulated: put Piper's tanks in place of drawn
                    ones to simulate them.
                </li>
                <li>
                    Connectors become lines along the routes they had, on the parts' ports where they were glued, and
                    they follow the parts when you move them. A line carries the fluid its words name, else what a tank
                    it's drawn from holds, else what the drawing's key says lines in its color carry (
                    <code>Kerosene (Jet-A)</code>), else its color becomes a fluid of the diagram's own, to rename. The
                    key's line sizes (<code>3/8" Line</code>) size the lines dashed like them, and its{" "}
                    <em>Normally open</em> and <em>Normally closed</em> valves color the valves filled like them.
                </li>
                <li>
                    Words stay as notes, in their sizes. A slanted line that joins nothing (a vehicle's outline) is
                    drawn, not a pipe: Piper's lines go level and upright.
                </li>
                <li>
                    Piper reads Visio 2013 and later's .vsdx files. Save an older .vsd (or a .vdx) as a .vsdx in Visio
                    first.
                </li>
            </ul>
        ),
    },
    {
        title: "Exports",
        body: (
            <ul>
                <li>
                    <em>Export, PDF</em> saves the drawing as a PDF, a page for each of its pages: on its printed sheet,
                    if it has one, else on the paper you choose (Tabloid, Letter, ANSI D, A3, A4, or its own size),
                    turned its way. On a drawing sheet, as a Visio P&ID is: a border with its zones (numbered across,
                    lettered up), the diagram's named revisions, and a title block (its name, folder, revision, who drew
                    it, when, and which sheet of how many it is), unless the page has a title block of its own. It's
                    vector: sharp at any size, its tags text you can search.
                </li>
                <li>
                    <em>SVG</em> and <em>PNG</em> save the page shown as an image; <em>Print</em> prints it. Exports are
                    drawn in the light colors, as on paper. A PDF can be in black and white, for a printer without
                    color: lines in ink, normally closed valves filled, normally open ones white.
                </li>
                <li>
                    Any of them can have a legend (<em>With a legend</em>, in its dialog; it's asked the next time as
                    you left it): every kind of part on the page, with its symbol and its name, under its category
                    (valves, tanks and vessels, instruments...), then each type of line in its weight and dashes, each
                    fluid in its color, and the colors of its valves' normal states. It's beside the drawing, to its
                    right, in columns as tall as the drawing; in a PDF, beside each page, fitted on the paper with it. A
                    page whose printed sheet is set keeps its layout: its legend is on a sheet of its own after it, at
                    its scale. In black and white, it leaves out the fluids, whose lines are all ink.
                </li>
                <li>
                    <em>Parts list (CSV)</em>: every part's tag, what it is, the fluids on it, and its properties, on
                    all its pages (with each one's page, if there's more than one). Filter it in a spreadsheet for a
                    valve list or an instrument list.
                </li>
                <li>
                    <em>Fittings list (CSV)</em> and <em>Tubing list (CSV)</em>: every fitting, and every tube, on all
                    its pages.
                </li>
                <li>
                    <em>Parts</em>, in the toolbar, opens every part in a table on a page of its own, in a new tab (the
                    drawing stays open as it was): what each is, its page, the fluids on it, and its specs (MAWP, model,
                    size, Cv, range...). Click a column to sort by it, and again to turn it around; show only valves,
                    instruments, tanks..., one fluid, or one page; or find a tag, a model, a size. <em>Save as CSV</em>{" "}
                    there saves what's shown. Click a tag to open the drawing at its part. Lines, caps, reducers, and
                    flex hoses are on its <em>Fittings</em> and <em>Tubing</em> tabs; nowhere there is a part taken out
                    of the list, a copy of one drawn on another page too.
                </li>
            </ul>
        ),
    },
    {
        title: "Keys",
        body: (
            <Keys
                rows={[
                    [<kbd key="v">V</kbd>, "Select and move"],
                    [<kbd key="l">L</kbd>, "Draw lines"],
                    [
                        <>
                            <kbd>Delete</kbd> or <kbd>Backspace</kbd>
                        </>,
                        "Delete what's selected",
                    ],
                    [
                        <>
                            <kbd>R</kbd>, <kbd>Shift</kbd>+<kbd>R</kbd>
                        </>,
                        "Turn a quarter, clockwise or back",
                    ],
                    [<kbd key="f">F</kbd>, "Flip"],
                    [
                        <>
                            <kbd>]</kbd>, <kbd>[</kbd>
                        </>,
                        "Bring to front, send to back",
                    ],
                    [
                        <>
                            <kbd>Ctrl</kbd>+<kbd>Z</kbd>, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>
                        </>,
                        "Undo, redo",
                    ],
                    [
                        <>
                            <kbd>Ctrl</kbd>+<kbd>C</kbd>, <kbd>X</kbd>, <kbd>V</kbd>, <kbd>D</kbd>
                        </>,
                        "Copy, cut, paste (between diagrams too), duplicate",
                    ],
                    [
                        <>
                            <kbd>Ctrl</kbd>+<kbd>A</kbd>
                        </>,
                        "Select everything",
                    ],
                    [
                        <>
                            <kbd>Ctrl</kbd>+<kbd>F</kbd>
                        </>,
                        "Find a part on the drawing by its tag",
                    ],
                    ["Arrows (Shift: five steps)", "Nudge what's selected"],
                    ["Wheel; Ctrl or ⌘ + wheel", "Scroll; zoom"],
                    [
                        <>
                            <kbd>Space</kbd>+drag, or the middle button
                        </>,
                        "Move the view",
                    ],
                    [
                        <>
                            <kbd>+</kbd>, <kbd>−</kbd>, <kbd>0</kbd>
                        </>,
                        "Zoom in, out, to the whole drawing",
                    ],
                    [<kbd key="alt">Alt</kbd>, "While dragging: no snapping"],
                    ["Right-click", "A menu for what's under the pointer"],
                    [<kbd key="esc">Esc</kbd>, "Stop placing or drawing; select nothing"],
                ]}
            />
        ),
    },
];

export function HelpPage() {
    const ids = TOPICS.map((topic) => idOf(topic.title));
    const [current, setCurrent] = useState(ids[0]);
    const key = ids.join(" ");

    useEffect(() => {
        // Come with a topic in the address (/piper/help#help-lines): to it.
        const asked = window.location.hash.slice(1);
        if (asked && key.split(" ").includes(asked)) {
            document.getElementById(asked)?.scrollIntoView?.({ block: "start" });
            setCurrent(asked);
        }
        // The contents keep to the topic being read: the first one in the top part of the window.
        if (typeof IntersectionObserver === "undefined") {
            return;
        }
        const showing = new Map<string, boolean>();
        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    showing.set(entry.target.id, entry.isIntersecting);
                }
                const first = key.split(" ").find((id) => showing.get(id));
                if (first) {
                    setCurrent(first);
                }
            },
            { rootMargin: "-80px 0px -55% 0px" },
        );
        for (const id of key.split(" ")) {
            const section = document.getElementById(id);
            if (section) {
                observer.observe(section);
            }
        }
        return () => observer.disconnect();
    }, [key]);

    /** To a topic, smoothly, and into the address so the link can be shared. */
    function goTo(event: MouseEvent, id: string) {
        event.preventDefault();
        document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
        window.history.replaceState(window.history.state, "", `#${id}`);
        setCurrent(id);
    }

    return (
        <section className="piper-help">
            <div className="page-head">
                <h1>Help</h1>
            </div>
            <p className="lead muted">
                Draw the team's fluid systems as P&IDs, with the parts it uses, lines in their fluids' colors, valves in
                their states' colors, and every part's tag and properties; then read a test from Yorg on them.
            </p>
            <div className="piper-help-layout">
                <nav className="piper-help-contents" aria-label="Contents">
                    <ul>
                        {TOPICS.map((topic, index) => (
                            <li key={ids[index]}>
                                <a
                                    href={`#${ids[index]}`}
                                    aria-current={current === ids[index] ? "true" : undefined}
                                    onClick={(event) => goTo(event, ids[index]!)}
                                >
                                    {topic.title}
                                </a>
                            </li>
                        ))}
                    </ul>
                </nav>
                <div className="piper-help-topics">
                    {TOPICS.map((topic, index) => (
                        <section key={ids[index]} id={ids[index]} aria-labelledby={`${ids[index]}-title`}>
                            <h2 id={`${ids[index]}-title`}>{topic.title}</h2>
                            {topic.body}
                        </section>
                    ))}
                </div>
            </div>
        </section>
    );
}
