import { Link } from "../router";

// What FullFlow is, and what's coming: one page, from the top bar's Help. Keep it in step with the app as it grows.

export function HelpPage() {
    return (
        <section className="ff-help">
            <div className="page-head">
                <h1>Help</h1>
            </div>
            <p className="ff-lead muted">
                FullFlow is the team&apos;s fluid network app. Everyone can open and edit networks; only analysts run
                them (and fit them), as runs take the server&apos;s time. For anyone else, Run is grayed: an admin makes
                analysts, under Admin &gt; Vault Access.
            </p>
            <section aria-labelledby="ff-help-what">
                <h2 id="ff-help-what">What it&apos;s for</h2>
                <p>
                    Drawing the team&apos;s fluid systems as networks of FullFlow&apos;s components (tanks, lines,
                    valves, orifices, and later pumps, turbines, heat transfer, and more) and simulating them with
                    FullFlow, the Python package it&apos;s named for. <Link to="/piper">Piper</Link> draws P&amp;IDs,
                    and its FullFlow button opens a network of one here; FullFlow is also for the systems a P&amp;ID
                    can&apos;t say enough about.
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
                        <strong>Examples:</strong> New network starts empty, or with one of six (Start with), to learn
                        from or change: a simple blowdown, a COPV blowdown with a control valve that sequences run,
                        self-pressurized nitrous, water hammer, a LOX chilldown, and a pump and turbine. Each says what
                        it shows in its description (press the background to see it) and has a finished run in History.
                        The simple blowdown also has a finished sweep (Tests/Studies &gt; Sweeps) and a made-up test
                        that shows its orifice is wrong: Fit to Data finds the right one. Their results over time are in
                        Yorg, in a FullFlow examples folder, which every network made from an example shares, so
                        deleting an example&apos;s run from History leaves its test in Yorg.
                    </li>
                    <li>
                        <strong>The editor:</strong> nodes are boxes (a boundary node, a box in a box) and edges are
                        circles, all in black (near-white in dark mode); a solid part&apos;s outline is thick; node
                        boxes are empty, and an edge&apos;s circle shows its type (Electric and Custom parts are to
                        come). Drag a block from the library on the right onto the canvas (or click it). An edge&apos;s
                        type, picked in the inspector, decides its settings; a custom part has fields of your own
                        instead. Text and Shape put notes on the drawing.
                    </li>
                    <li>
                        <strong>A supernode</strong> (the gem, over Text) keeps parts off the main diagram. Double-click
                        it to open it and add parts in it, or another supernode; ← Main diagram, or Esc, goes back. To
                        put parts that are already there in one, drag them onto the gem; or select them, then
                        right-click and pick Create supernode, or drag the gem from the parts menu onto them. What
                        they&apos;re connected to stays connected. To connect something outside to what&apos;s in it,
                        drag a line from it to the gem (or from a point of the gem to it), open the supernode, and
                        connect it there, where it&apos;s drawn dashed. The line is dotted until it&apos;s connected to
                        something. Deleting the line, or the dashed part in the supernode, deletes those connections and
                        nothing else. Expel contents puts everything in it back on the diagram and deletes the
                        supernode; Delete deletes it with everything in it. It changes only the drawing: a network runs
                        the same with or without one.
                    </li>
                    <li>
                        <strong>A fluid node</strong> has no type: give it a volume (inside the network), a pressure, a
                        temperature, and what it holds (Fluid concentration: pick a fluid, or + for another, from those
                        Properties &gt; Fluids picks, and its fraction; the switch says by mass or by volume). Every
                        fluid node has the same fields, whatever it holds. A liquid with a gas is a tank (the liquid at
                        the bottom); a liquid alone doesn&apos;t compress, so what flows in flows out, mixed with what
                        its volume holds, unless Compressible liquids is on (below). One liquid and one gas at most, for
                        now. No node has a wall: draw a solid and a convection edge for one.
                    </li>
                    <li>
                        <strong>Flow goes either way</strong> through every edge, at the temperature and density of the
                        end it comes from: if an outlet&apos;s pressure rises above what&apos;s upstream, it flows back
                        in at the outlet&apos;s temperature. A gas valve or a regulator whose Check valve is yes stops
                        it. FullFlow&apos;s turbine and nozzle only run forward; a run says when one was pushed
                        backwards.
                    </li>
                    <li>
                        <strong>Solids</strong> hold and move heat. A solid node has a temperature, a material (from
                        Properties &gt; Materials), and its mass or its volume (type one: the other&apos;s worked out
                        from the material&apos;s density), and a heat source; a solid boundary holds a temperature. A
                        wire between two solids is conduction; between a solid and a fluid node, pick convection (a
                        coefficient, vertical or horizontal plate convection, or a correlation of the flow past it, such
                        as Gnielinski: at a node in one piece, the average of what flows in and out, through the inner
                        diameter you type) or radiation. A solid boundary connects only to solids inside the network;
                        for heat to the surroundings, use a fluid boundary node and a convection or radiation edge. Heat
                        into a gas junction or a tank&apos;s ullage warms its gas.
                    </li>
                    <li>
                        <strong>Auto Segmentize</strong>, on a node inside the network, cuts it into segments: a long
                        tube, or its wall. Say how many, and its length (and a fluid&apos;s absolute roughness). A
                        fluid&apos;s share its volume, joined by lines as wide as its volume and length make them; a
                        solid&apos;s share its mass and heat source, joined by conduction. A dotted box holds them and
                        moves as one; click a segment for its name (Tube-segment-1, which runs, Yorg, and the script
                        use), its share, and the test channel it&apos;s measured by. What flows in goes to the first and
                        leaves the last, unless you drag a wire to another. Click the dotted box for a point on each of
                        its 4 sides: a wire from a node to one is an edge to every segment (to a segment, it&apos;s one
                        edge), and from one box to another, segment to segment. Edges drawn together are set up as one:
                        heat edges share the total area you type, and fluid edges each have the settings you type. Two
                        boxes wired together have as many segments: of two that differ, the one the wire&apos;s drawn
                        from decides. A wide gas vessel (a COPV) runs as lossless between its segments, at one pressure,
                        where friction is too little for the solver to work with: a run says so as it starts, and in its
                        Assumptions. A node with a liquid and a gas can&apos;t be segmentized yet.
                    </li>
                    <li>
                        <strong>FullFlow&apos;s edges</strong>, besides Yorg&apos;s: a pump (liquid: its speed, shutoff
                        and rated heads, rated flow, and efficiency), a gas line (length, diameter, absolute roughness),
                        a gas turbine (speed, flow parameter, efficiency; its shaft&apos;s work cools the gas past it),
                        and a nozzle (throat area and expansion ratio; it reports its thrust and specific impulse).
                        Speeds stay as set through a run.
                    </li>
                    <li>
                        <strong>Sizes</strong> start blank, and red until you type them. The switch at the start of a
                        valve&apos;s, orifice&apos;s, or injector&apos;s size picks how: a CdA, a Cv (a Kv, where the
                        units have that), or a Cd and an orifice diameter. It&apos;s kept as a CdA; a Cv is the CdA that
                        passes the same water, so for a gas it&apos;s approximate. A line&apos;s friction is worked out
                        as it runs, from its absolute roughness and its Reynolds number (Colebrook&apos;s equation;
                        laminar below 2300, and a blend up to 4000).
                    </li>
                    <li>
                        <strong>A relief valve</strong>, in gas or liquid lines, is shut until its cracking pressure,
                        opens in proportion to the pressure past that, and is fully open at its set pressure (both gauge
                        pressures, as on its nameplate). Type its cracking pressure or its cracking margin, how far
                        below the set pressure it cracks: the other is worked out and grayed (clear one to type the
                        other). It carries what&apos;s at its ends; straight from a tank with an ullage to an outlet
                        that&apos;s the gas, so for the liquid put a node that holds it between them. It closes the way
                        it opened, or, with a Reseat pressure, holds its opening as the pressure falls and shuts at
                        that. With Stay open after pop ticked, it goes fully open as it cracks and stays open for the
                        rest of the run. Each run says, under its name in History, when it cracked, when it was fully
                        open or how far it got, and when it shut.
                    </li>
                    <li>
                        <strong>Two-phase flow</strong> (Properties &gt; Models, grayed until Compressible liquids is
                        on) lets nitrous oxide, oxygen, nitrogen, methane, carbon dioxide, water, and the alcohols boil
                        and condense, whether their node holds the liquid or the gas. Each node reports its gas mass
                        fraction and gas volume fraction. A tank of a liquid and its own gas (saturated nitrous, or
                        liquid nitrogen pushed by warm nitrogen) stays at the liquid&apos;s boiling pressure, up and
                        down with its temperature. For a warm line chilling down, segmentize it and its wall, wire one
                        dotted box to the other, and give the edge between them the Boiling correlation. Flow while
                        boiling picks how much gets through a valve, an orifice, or an injector: Dyer, for short holes,
                        or Homogeneous equilibrium, the least.
                    </li>
                    <li>
                        <strong>Non-mixed tanks</strong> (Properties &gt; Models) puts a Non-mixed tank toggle in each
                        tank of a liquid and its own gas, such as liquid nitrogen under warm nitrogen. On, the gas has
                        its own temperature, and the two trade heat, boil, and condense only at the surface between
                        them, by the surface area and heat transfer coefficient you type. Off, they&apos;re mixed, at
                        one temperature. A liquid drained fast can get warmer than it boils here, as nothing boils
                        inside it (a run says so), and the run stops when the liquid or the gas runs out.
                    </li>
                    <li>
                        <strong>User-defined</strong>, beside Networks, keeps the team&apos;s own gases (assumed ideal),
                        liquids (with a viscosity, if one&apos;s to run in a line), and materials (all in SI), which
                        Piper&apos;s Material fields list too: Add + under a column, click a name for its properties and
                        Edit, and View database for FullFlow&apos;s own. Admins delete one with its red ×. A network
                        picks the ones it uses in Properties &gt; Fluids and Materials, where the team&apos;s are tagged
                        [custom].
                    </li>
                    <li>
                        Hover over a node for its 8 points: drag from one onto an edge to connect them, or from an
                        edge&apos;s free end onto a node (an edge&apos;s first connection is its inlet, and the arrow
                        shows the flow), or onto another node to put a new edge between them, or let go over nothing for
                        a new edge and a new node there. Click a wire, then Delete (or right-click &gt; Delete), to
                        disconnect it. A red dot marks an edge with no type yet or not connected at both ends, or a node
                        missing what it holds or one of its values.
                    </li>
                    <li>
                        Click a part to name it (no two share a name, as FullFlow needs), set it up in the
                        network&apos;s units, and describe it; click nothing for the network&apos;s name, description,
                        and units (a unit for each quantity, as Piper&apos;s menu has them). Pressures are absolute; a
                        field&apos;s name, hovered, says what it is.
                    </li>
                    <li>
                        Drag to select several. Space or the middle button drags the view; the wheel scrolls, and zooms
                        with Ctrl or ⌘, as − 100% + in the header does. Find a part by its name in the header (Ctrl+F).
                        Right-click for Cut, Copy, Paste, Duplicate, Rotate (R), Flip (F), Bring to front (]), Send to
                        back ([), Zoom to, Fit all, Select all, and Delete; Ctrl+Z undoes.
                    </li>
                    <li>
                        <strong>Boundary values:</strong> a boundary node&apos;s pressure and temperature, and a
                        valve&apos;s timer (Sequences), are typed as constants, or the arrow at their right uploads a
                        CSV file (time in seconds, then the value in the field&apos;s unit) or links a Yorg test&apos;s
                        channel (from where the run starts in the test: its T0 if Yorg has one, or pick it with Select
                        from file, where scroll zooms, a drag pans, and a click puts the start). A valve&apos;s position
                        is 0 closed, 1 open: a simple valve goes to each at its row&apos;s time. + adds a row, with a
                        time column: the value ramps between rows, and a row&apos;s trash can (hover under the arrow)
                        takes it out.
                    </li>
                    <li>
                        <strong>Sequences</strong> control the valves as a transient run goes: Timer, Control link, and
                        Abort run, in the parts menu&apos;s last column. Drag from a sequence&apos;s points to the part
                        it reads and the valve it controls, or select those first, then click Control link. A timer
                        moves its valve at set times. A link&apos;s Function says what it does: bang bang control opens
                        and closes the valve as the reading crosses your values, and bounded control keeps it at a
                        position while the reading is past one, each after a delay if you set one. A valve switched to
                        Throttle (in its inspector) has its CdA by position in a table, and can also have a PID or an
                        LQR control loop, which holds a target (Work out gains finds the LQR&apos;s from two short
                        runs), or a fixed schedule, its position by the reading. Abort run ends the run at a value, and
                        keeps what ran. When a valve has several, Priority ranks them: the highest with something to say
                        at the moment controls it, so a safety that keeps it closed goes over a controller (the arrows
                        move them). In a steady run none act: valves are at their fixed positions. Click a
                        sequence&apos;s line, then Delete, to disconnect it.
                    </li>
                    <li>
                        <strong>Runs:</strong> Properties, beside Run, has Solver (steady or transient, the length and
                        time step, and the solver residual: 1e-6 by default; smaller is closer and slower), Models (real
                        gases, or ideal ones; compressible liquids; two-phase flow), Fluids, Materials, and Units. Run,
                        the blue button first in the header, runs the network&apos;s fluid parts on the server, over the
                        last run or in a new file. A transient run goes to the network&apos;s Yorg folder (Export &gt;
                        Set Yorg path) as a test; a steady run stays in the network, its pressures, temperatures, and
                        mass flows shown beside each part. History lists every run; its Assumptions are every setting it
                        took at its default and what its model leaves out or simplifies, and its red × deletes it, and
                        its Yorg test, once you say so. A red dot means a part keeps it from running; an orange one,
                        Yorg isn&apos;t set; Run shows them too. Export saves the last run as a CSV file, and Script
                        shows the FullFlow code a run runs, to copy or download (what&apos;s downloaded runs on its own,
                        with only FullFlow installed).
                    </li>
                    <li>
                        <strong>Water hammer:</strong> tick Compressible liquids in Properties &gt; Models for a
                        transient run in which each liquid node stores compressed liquid, so a valve that closes fast
                        sends a pressure wave up its line. Make a long line a node with Auto Segmentize on (5 to 10
                        segments), its volume and length the line&apos;s, and shorten the time step (down to 0.00001 s):
                        a run warns when it&apos;s too long to follow the wave. Without it, a fast valve&apos;s spike
                        can come out far too high. Properties &gt; Solver then has Start from: the steady solution, or
                        the pressures typed. History lists each liquid node&apos;s highest and lowest pressure. The run
                        stops where a liquid falls to its boiling pressure, and keeps its results up to there: vapor in
                        a line isn&apos;t modeled, nor the spike as it collapses. A user-defined liquid needs a bulk
                        modulus.
                    </li>
                    <li>
                        <strong>Yorg beside it:</strong> Export &gt; Open Yorg opens the last run in Yorg, beside the
                        network (drag the divider). The row above Yorg&apos;s buttons picks the run plotted (Close is at
                        its end); shift-click another to draw it beside, dashed, and right-click one to delete it.
                        Selecting a part draws its traces bold, clicking a trace selects its part, and a part deleted
                        leaves the plots (the test keeps it). A run over time opens Yorg as it starts and plots it as it
                        goes, over the last run (dashed). Each run writes every part&apos;s outputs and more as
                        channels, &quot;Part · Quantity&quot;: densities, enthalpies, vapor pressure margins, a
                        tank&apos;s liquid and gas masses and mass fractions, flows by volume, pressure drops, effective
                        CdAs. A steady run&apos;s every value is under History &gt; All values.
                    </li>
                    <li>
                        <strong>Against a test:</strong> Tests/Studies &gt; Tests keeps a test config for each test of
                        the system (its Yorg test, and where in it the run starts), to compare several in one network;
                        the one picked is what runs and fits read. A part&apos;s Measured by rows, in the inspector,
                        pick the channel each of its sensors read (an edge&apos;s ΔP can be two pressure
                        transducers&apos;: its inlet&apos;s less its outlet&apos;s), and a small gauge marks it on the
                        canvas. Anchor holds the model to a channel, from and to a time in the run: an edge&apos;s CdA
                        (a line&apos;s fittings&apos; K) moves until its flow or ΔP matches, and a node&apos;s pressure
                        is held to it; its gauge is filled. Anchors that hold the model too tight are a red dot. Each
                        run writes what was measured beside its own channels, dashed in Yorg, and History shows what an
                        anchor found (Apply sets it) and how far the run was from each channel.
                    </li>
                    <li>
                        <strong>Tests/Studies &gt; Fit to Data</strong> turns up to 8 knobs you tick until the model
                        best matches what&apos;s measured and not anchored, run after run (up to 30 minutes; keep
                        editing meanwhile, or Stop for the best so far). Apply sets what it found at once (one undo),
                        and its best run is kept as its own (&quot;Run 4 · fit&quot;). A setting a fit or an anchor
                        found is marked Fitted (hover for the test and when) until you change it; ↺ beside it puts back
                        what it was.
                    </li>
                    <li>
                        <strong>Tests/Studies &gt; Sweeps</strong> runs the network many times, steady or over time as
                        Properties say, and plots the results beside it as they come. New sweep steps a setting, or two,
                        from one value to another; Sensitivity moves each setting you tick 0.5% down and up, and ranks
                        how far 1% more of each moves a result. Pick the result to plot, or click its part on the
                        network. The dashed line on a steady plot is what a linear model of the network as it is now
                        would say. Click a run for everything it came to; Use these settings puts them in the network
                        (one undo), and ✕ is a run that failed. Two settings make a map, or lines. Up to 400 runs and 30
                        minutes, keeping what it&apos;s made; it goes on if you close the page, and anyone can open it
                        later from the menu.
                    </li>
                    <li>
                        <strong>Piper diagrams:</strong> Networks &gt; From Piper diagram makes a network of a whole
                        P&amp;ID, laid out as it&apos;s drawn. In the editor, <strong>Import</strong> (top left) lists
                        the Piper diagrams the network uses, and Connect Piper diagram adds one. Show puts Piper on the
                        left, to edit as in Piper: drag parts in with the right mouse button (or right-click &gt; Add to
                        FullFlow), or Add all parts from Import, and the nodes they go between and the lines modeled
                        come with them. FullFlow sees what each part is (a pump in liquid lines is a pump here), with
                        what&apos;s set in Piper. What isn&apos;t is left blank on a node, red until you fill it in, and
                        at FullFlow&apos;s default on an edge (History&apos;s assumptions list those); what you fill in
                        is the network&apos;s own, and kept when Piper&apos;s changes are taken. A relief valve comes
                        over with its Set field&apos;s pressure (one with a Test data channel, as a valve that follows
                        it). A bottle comes over at a given pressure: click Convert to interior node, at the bottom of
                        its inspector, for one that blows down. An instrument&apos;s channel is what its node is
                        measured by once there&apos;s a test config. Each part taken stays linked to its Piper part,
                        with Piper&apos;s symbol in its middle and a small dot at its top right, blue while it&apos;s as
                        Piper has it, gray once it&apos;s changed here (the inspector&apos;s Revert to link puts it
                        back; each value there has its own dot), ringed when Piper has changed since (Import&apos;s
                        Refresh takes the change), hollow when its Piper part is gone. The keyboard goes to the side you
                        last clicked. A change here never changes Piper, and Piper marks the parts a network uses with
                        FullFlow&apos;s mark.
                    </li>
                    <li>
                        <strong>Vault files:</strong> click into a solid node&apos;s <strong>Material</strong> or{" "}
                        <strong>Mass</strong> field, then Vault&apos;s mark at its right (gone when you leave the field)
                        to take its mass and material from a part, an assembly, or a STEP, IGES, or STL file, in the
                        configuration you pick (at first, the last file you used for this network). Its dot works as a
                        Piper part&apos;s does, ringed when Vault has a newer version (Refresh takes it: in the
                        inspector, or click the file&apos;s name in Import) and hollow when the file is in the trash. A
                        solid has one file: Unlink it to let it go, or click Vault&apos;s mark again to switch files.
                        The mass is SolidWorks&apos;; without one, it&apos;s Vault&apos;s estimate from the 3D shape,
                        and says so when you hover over the file in the inspector, and in History&apos;s assumptions (a
                        mass typed over in SolidWorks isn&apos;t in an estimate). A part with no material gives its
                        volume only, and its mass is worked out once you pick one. An assembly gives no material, and no
                        mass either while any of its parts&apos; materials isn&apos;t known. Materials match by alloy,
                        whatever the temper: one FullFlow doesn&apos;t have (316L, say) is left blank, with a button to
                        add it to User-defined. A file&apos;s page in Vault lists the networks that use it.
                    </li>
                    <li>
                        <strong>Measure it in Caliper:</strong> click into a length, diameter, area, or volume, then
                        Vault&apos;s mark at its right. Pick a file, and it opens on the right: click what to measure,
                        then the reading to use. An area adds up every face you click. A fluid node&apos;s volume is the
                        space inside the faces you click: cut the part open with Section to reach them, and flat open
                        ends are closed for you. A blue dot by the field&apos;s name says it was measured (hover for the
                        file and version), and turns gray once the file has changed since: the value stays as it is
                        until you measure it again. Typing over it takes the dot away.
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
                    <li>Segments for nodes with a liquid and a gas, and correlations for chambers.</li>
                    <li>A rotor that couples a turbine to a pump.</li>
                    <li>Monte Carlo runs, with their plots beside the network.</li>
                    <li>Uploading a FullFlow script to make a network of it.</li>
                </ul>
            </section>
        </section>
    );
}
