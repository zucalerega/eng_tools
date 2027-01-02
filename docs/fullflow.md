# FullFlow

FullFlow is the site's fluid network app: a team's fluid, thermal, and (later) electrical systems
drawn as networks of [FullFlow](https://github.com/saakethramoju/FullFlow)'s components and
simulated with FullFlow and ThermoProp, the Python packages it's named for. Piper draws P&IDs,
and opens networks made of them here ([piper.md](piper.md#fullflow)); FullFlow also has the systems a
P&ID can't say enough about, with every component FullFlow has, set up as
FullFlow sets it up. It's everyone's: anyone signed in opens, makes, and edits networks. Only
FullFlow's **analysts** run, fit, and sweep them, as runs take the server's time (`POST /runs`,
`/fits`, `/networks/{id}/sweeps`, and `/networks/{id}/history` refuse anyone else, 403 `fullflow_analysts_only`; for them
Run, Fit to Data, and starting a sweep are grayed, saying "Only analysts can run networks. Ask an admin."). An
admin makes analysts in an admins-only box on Admin > Vault Access (`PATCH /api/users/{id}`,
`is_analyst`); being an admin doesn't make one, and nobody is one at first. An analyst runs one
thing at a time: a new run replaces their run still going, and a new fit their fit, but a run
while their fit is going (or a fit while their run is) is refused, 409 `one_at_a_time`; so is anything
while their sweep is, another sweep included, which would lose what the first had made.

## Now

The editor's first version (roadmap 2). **Networks** (`/fullflow`) are in folders, as Piper's
diagrams are: New folder, New network, drag networks and folders onto a folder (or Move to),
Delete (to Deleted networks, restorable by whoever made it or an admin), and **Duplicate**, a copy
that keeps its parts' Piper links but not its Yorg folder. A network opens in the **editor**
(`/fullflow/networks/{id}`), all drawn in black (near-white in dark mode): nodes are boxes (an interior node, one box; a
boundary node, a box in a box) and edges are circles two thirds as wide, each with its type's
glyph once it has one. A part's domain is in its outline: fluid plain, thermal three times as
thick, electrical with shaded corners, and a custom boundary node one thick box. The **library**
on the right is a grid of blocks, a column for each domain (Fluid and Solid; Electric and Custom, which don't run yet,
are left out of it, `Library.tsx` `OFFERED`, and drawn in networks that have them) and
a row for each place (Interior, Boundary, Edge), then, past a dotted line, **Text** and **Shape**
(a pop-up of rectangle, ellipse, triangle, line, arrow, double arrow): notes on the drawing, not
part of the network. Below it, with a space between, the **inspector**: a part's name, then, for an
edge, its **type** (a fluid edge: Yorg's 7 edge parts, a relief valve, or FullFlow's pump, gas line, gas turbine, or nozzle; a heat edge: conduction, convection, or
radiation; electrical has none yet), which
decides its settings from the catalog, in the network's units; an edge's From (inlet), To (outlet),
and Reverse the flow; a custom part's own fields (name, value, unit) instead; and its description at
the bottom.

**A fluid node has no type** (Luke's M3 notes): it has a volume (interior only), a pressure, and a
temperature, which a new node starts without (red until they're typed: no catalog defaults), and
what it holds, its **Fluid concentration** (`mix`: `{basis: "mass" | "volume", rows: [{fluid, x}]}`,
`FluidNode.tsx`), rows of a fluid (from the network's `fluids`, Properties > Fluids, liquids and gases
in groups) and its fraction (0 to 1, adding up to 1), with a gold Mass | Volume switch (`Switch.tsx`,
Steady | Transient's too). It runs as the catalog's part that holds what it holds (`network.ts`
`runsAs`; `settle` sets its `type` after every change, and as a network's read, keeping its
settings, values over time, and fits where the new part has them): interior, a liquid and a gas make
a tank with an ullage, a gas alone a gas junction, a liquid alone a junction (a liquid doesn't compress,
so its volume only holds heat, unless the network says it does: Compressible liquids, below); boundary, a node that flow is drawn only into is an outlet, else a liquid makes a
tank at a fixed pressure and a gas a gas supply. The type is the server's business, never a limit on the
node (Luke's M5 notes): every fluid node shows the same fields, a boundary's pressure and temperature
take values over time whatever its type, and flow goes both ways through all of them. The server fills
what it holds into the part's settings at run time (`fullflow/runs.py` `made_of`): the liquid and
gas, a user-defined liquid as the catalog's Custom (its density and vapor pressure), a tank's
ullage temperature as its one temperature, and its liquid at the start from its fractions (by volume
as they are; by mass through each one's density at its pressure and temperature, from ThermoProp);
the node's settings the part doesn't read are let go. For now a node runs with one liquid and one gas
at most (FullFlow's script writes one gas per node; ThermoProp's IdealGas takes mixtures, which is
the way to ideal gas mixes), and a user-defined gas is kept but not run (it would need its own gas
model in the script); the red dot and the server (`unrunnable`) both say so. A network from before
nodes held fluids is read (`readNetwork`'s `converted`) with each node's concentration from its
settings (a tank's liquid and gas, by the volume each filled; a supply's gas) or from upstream (a
junction's liquid, a gas junction's gas), a Custom liquid left to pick, and the fluids found added to
the network's; volumes, pressures, and temperatures it didn't have are left for the user to type.

**What a run models** (Luke's M5 notes: nothing hidden). A network's job (`origin` `fullflow`) runs differently from
a P&ID's, which is as it was; the catalog's network parts are `catalog.IN_NETWORK`:

- **No walls.** A tank's or vessel's wall (5 kg, 900 J/kg·K, hA 20 W/K by default in a P&ID's model) isn't in a
  network. A wall is a solid and a convection edge, drawn. Old networks' wall settings are dropped as they're read.
- **Flow both ways.** Each gas restriction takes R, gamma, enthalpy, and temperature from the end the flow comes
  from, as each liquid edge does its density (`script._carried`). A gas valve's and a regulator's `check` is "no" by default in
  a network (yes in a P&ID's model, where a regulator is always one-way). An outlet has a temperature, for what
  comes back from it; it was a fixed 293.15 K before. FullFlow's GasTurbine and IsentropicNozzle only flow forward, and
  a run notes when their outlet was above their inlet (`library.Run.look_back`).
- **Each liquid node has its own temperature.** A junction's starts at its setting and mixes what flows in with
  what its volume holds (`liquid_heat`; steady, `mixed`), a pump's losses and heat edges included. Where its liquid
  wouldn't be liquid at its starting temperature it starts at its tank's, with a note (`liquid_start`): a node holds one phase.
- **Real or ideal gases** is the network's choice (`run.gas_model`, Properties > Models), real by default.
- **Sizes** (`catalog.py` `_SIZED`): every restriction's `cda` starts blank and red, and a run is refused until it's typed
  (`runs._filled_in`). The switch before its field picks how it's typed (`size_by`): a CdA, a Cv, or a `cd` and a `bore`
  (orifice diameter); `cda` is what's kept and run (`network.ts` `setCd`, `cdOf`).
- **A line's friction** is from its `roughness` (absolute; blank until typed): Colebrook's equation at the Reynolds number of the
  flow it has, laminar's 64/Re below 2300, and a straight line between the two from 2300 to 4000
  (`components.tube_friction`). A gas line's is too. The viscosity is ThermoProp's, CoolProp's where it boils, or a user-defined
  liquid's own. The `friction_factor` a network kept before is dropped as it's read, as is a Piper line's.
- **Assumptions.** `fullflow/assumptions.py` lists what a run takes for granted, from the run asked for: each setting
  left at its default (`defaults`), and what the model leaves out (`model`, `{about, text}`). `POST /runs` and `/fits` return it with
  the run's id, the web app keeps it with the run (`details.assumptions`), and History > Assumptions shows it. A
  change to what `simulation/` assumes belongs there in the same PR. It's kept short, and Luke had it leave out what's always
  so (2026-12-27), which is said here instead: no wall holds heat unless one's drawn, elevation isn't counted, pressures are
  total pressures (a line's velocity head isn't recovered), and tubes don't stretch (so a water hammer's spike is at its highest).
- **Warnings as a run starts** (`warnings`): lossless segments, below, and what would boil or condense where the run won't have
  it (`phase_warnings`): a gas that starts below where it condenses, a liquid beside a solid hot enough to boil it, with
  Two-phase flow off or the edge's correlation one for a single phase. Such a run went on, but came out far off, or hardly moved.

Still so, and listed there: without Two-phase flow, one phase at each node (no flashing, no chilldown), one liquid and one gas in each connected set
of lines, a tank's liquid at its starting temperature, and no elevation.

**A relief valve** (`relief_valve`, a phase of `any`: `spec.py` `_phase` says which it carries, by its nodes) has
an opening between 0 and 1 that multiplies its `cda`. Its pressures are its inlet's over its outlet's, as a
spring feels them, so they're gauge pressures on a valve that vents to the atmosphere. Its settings start blank
(a catalog default of null), and one of `cracking_pressure` and `cracking_margin` has to be set, not both
(`network.ts` `reliefProblem`, `spec.py` `_check_relief`; `crackingOf` works out the other, shown grayed).

- **As it's set by default**, the opening is a clipped `State`: 0 at cracking, 1 at the set pressure, a straight
  line between, up and down.
- **Reseat pressure**: the opening holds as the pressure falls, until it meets the line from fully open at the set
  pressure to shut at the reseat pressure, which it then follows (`library.Run.reseating`). A `Sequence` keeps the
  opening of the last step.
- **Stay open after pop**: fully open from the end of the step it cracks in, for good (`Run.popping`, a `Sequence`
  that reads its own last command). A steady run has no history, so there both are left out: the opening is the
  plain line, which the assumptions say.
- **Its size** is kept as a CdA, as every restriction's. A Cv is the CdA that passes the same water
  (`units.ts` `CDA_OF_CV`), so for a gas it's an approximation, which the assumptions say.
- **What it did** (`Run.reliefs`) is in the run's notes: when it cracked, was fully open (or how far it got), and
  shut. History shows a run's notes.

**Compressible liquids** (water hammer; `run.compressible`, Properties > Models, off by default; transient runs only,
as steady it comes out the same). With it off, the script is what it was. With it on (`runs.compressible_of`, the
job's `compressible`):

- **Each liquid junction stores mass and energy**: a FullFlow Volume (`script._compressed_volume`), solved for pressure
  and temperature. Energy matters: held at one temperature, a wave goes at the isothermal speed, 30% slow in warm
  LOX. A line edge has its liquid's inertia already, so the wave goes from node to node, and a long line is a
  node in segments (Auto Segmentize, below). Against the method of characteristics (a 3 m, 1/2 in
  line, 10 nodes, 0.1 to 0.2 ms), the first spike is within 1% for water, LOX, and a user-defined liquid.
- **Start from** (`run.start_from`, Properties > Solver): `steady` solves the settled pressures and flows, then the
  temperatures, with every store (ullages, gas junctions, solids) held at its own values (`library.Run.settle`), and a
  node with no way through is left at its own pressure; `typed` starts each at its own. A steady solution that isn't
  found stops the run, and says to type them: it never switches by itself.
- **It stops at boiling** (`components.Boiling`), keeping the results before that step, with `stopped` (`{part, at}`).
  Below boiling a liquid's properties go on at its own stiffness (`library.compressible_at`), so that the step that
  crosses can be solved. Vapor pockets, and the spike as they collapse, take Two-phase flow, below.
- **True peaks**: results are thinned to 2,000 points, so each node's highest and lowest pressure at any step is
  kept beside them (`peaks`, then the run's `details.peaks`, shown in History).
- **The time step** goes down to 0.00001 s; a run notes one that's too long for its lines.
- A user-defined liquid needs its bulk modulus K: its density is ρ₀·exp((P − 1 atm)/K).
- RP-1 (ThermoProp's Propellant) is slow, about 11 ms a state for its energy, so that's read from a curve fitted to it in
  cells of 2 MPa by 5 K (`library.quickly`), within 0.02 J/kg.

**Two-phase flow** (`run.two_phase`, Properties > Models, off by default, and grayed until Compressible liquids is on: `boils`
in `network.ts` and `runs.py`). With it off, the script is what it was. With it on, whatever holds one of the fluids of the
catalog's `BOILS` (nitrous oxide, oxygen, nitrogen, methane, carbon dioxide, water, methanol, ethanol) runs on the site's own
components, `simulation/twophase.py`; the rest (RP-1, a user-defined liquid, other gases) runs as before. `spec.py`
`_boiling` finds the circuits of one such fluid (`boils_of`, by node and edge); a tank of a liquid under another gas is
split between its liquid's circuit and its gas's.

- **A node** (`Stored`, and `Kept`, its mass and energy) is solved for density and temperature, which fix the state inside the
  dome and out, from CoolProp's equations of state (the ones ThermoProp has), liquid and vapor in equilibrium. It reports
  `gas_fraction` and `gas_volume_fraction`, which a run's Yorg test has as channels.
- **A tank of a liquid and its own gas** starts at its boiling pressure at its temperature, not the one typed (a run says so),
  and follows the saturation curve: down as it empties, up as warm pressurant of the same fluid condenses in it. Its liquid
  edges draw liquid and its gas edges vapor, until one runs out (`Drawn`). Equilibrium understates how well a real, stratified
  tank holds its pressure on warm gas.
- **A non-mixed tank** (`Layered`, `LayersKept`; `run.unmixed_tanks`, Properties > Models > Tanks, which shows its toggle in each
  tank of a liquid and its own gas) keeps the two apart, each its own mass and energy at one pressure, so warm
  nitrogen can push cold. They trade heat at the surface (its `surface_area` and `surface_coefficient`), which is at the boiling temperature of the
  tank's pressure (above 98% of the critical pressure, of that): what heat doesn't go on into the liquid boils it, or, short of it,
  condenses gas. Nothing boils but at the surface, so a liquid drained fast gets warmer than it boils, and a run notes it
  (`check_layers`). A heat edge reaches its gas. A run stops when either is gone (`Emptied`; `stopped.why` `"emptied"`). It
  doesn't need Two-phase flow, but does real gases.
- **Restrictions** (`Restriction`): the homogeneous-equilibrium flux, the most along an isentrope down to the outlet's
  pressure, so it chokes by itself, or Dyer's mix of it and the incompressible one (`run.two_phase_flow`; Dyer is the default).
  **Lines** (`Passage`): friction at the mean density, and the pressure that speeding up takes.
- **Chilldown**: the convection correlation **Boiling** (`WallBoiling`), film, transition, or nucleate boiling by how hot the wall
  is, reads the flow past it. Materials' specific heats follow temperature where ThermoProp has them cold; where it
  doesn't, the Assumptions say so. Against NBS's 200 ft copper line in liquid nitrogen at 75 psig (NTRS 19680009845, whose
  own calculation is 84 s), 8 segments chill in 73 s with subcooled liquid and 103 s with saturated.
- **Checked against tests** (2026-12-27). NASA TP-1484's choked nitrogen (table IX, 44 readings, 96 to 136 K, 16 to 90 bar): homogeneous
  equilibrium is within 7% of 38 of the 39 more than 25% above their boiling pressure (2% high on average), and low by up to
  44% nearer it, where a liquid hasn't time to boil; Dyer's comes within 17% low to 28% high there. Nitrous
  oxide through 1.5 mm orifices at 52 bar chokes at 40 to 45 g/s (±5; Aerospace 2021, 8, 317): equilibrium gives 47, with
  the water Cd of 0.9, and Dyer's 64 at the same pressure drop, so for a warm self-pressurized injector it's the high one. Zilliac and
  Karabeyoglu's nitrous tank (20 kg, 35.4 L) ran out of liquid at about 5 s: Dyer's gives 4.5 s, and equilibrium 9.5 s.
- **The start**: as compressible liquids' (`Run._settle_boiling`); where the solver can't go straight to a steady solution, the
  network is run over time to near it first (`_run_on`).
- **The solver**: where a fluid starts to boil its slopes jump, so `Stepping` keeps the last step that worked and at most doubles
  it; FullFlow 6 stops its backup solver early on non-converging steps.
- **A node anchored to its pressure** (`Pinned`) isn't held to its mass, and boils as what flows in has it.
- **It stops at freezing** (`Freezing`): dry ice isn't modeled. `stopped` then has `why: "freezing"`.

**Solids** (the thermal domain, shown as Solid; `solids.ts`, `SolidPanel.tsx`; Luke's M3 notes) have no
type to pick but a heat edge's: `settle` (`settleSolids`) types a solid node `solid` inside the network
and `solid_boundary` at it, and a heat edge between two solids `conduction`, and clears a heat edge's
type its nodes rule out (conduction is between two solids; convection and radiation between a solid
and a fluid: the inspector grays them, with why). Their kinds (`SOLID_KINDS`) sit beside Yorg's
catalog in the editor's (`withSolids`), so a solid's heat source and a solid boundary's temperature are
boundary values (`followedOf`), and a run's channels and CSV file read them as the catalog's: a solid's
temperature and the heat into it, an edge's heat (from its first node to its second; Q beside it in a
steady run). A solid node's settings: `temperature` (at the start), `material` (from the network's
`materials`), `mass` or `volume` (the one typed; the other's worked out from the material's density,
`sizeOf`, and shown grayed), and `heat` (W). A heat edge's: `area`, then conduction's `length`;
convection's `correlation` ("user" until another is picked) and `coefficient` (W/m²·K, a quantity of
FullFlow's own, `heat_transfer`), or
`characteristic_length` (VerticalPlateConvection, and HorizontalPlateConvection with `faces_up`); radiation's `view_factor` (1 until typed),
`emissivity_solid`, and `emissivity_fluid`. They aren't the catalog's parts: the server checks them
(`runs.py` `thermal_of`) and puts them in the run's job beside the system model (`thermal`), which the
script writes as FullFlow's Solid (its mass, and its material's specific heat at its starting
temperature, from ThermoProp's Material, the site's rows where ThermoProp's are wrong, or the team's rows,
`library.material_at`), Conduction (the two
materials' conductivities in series, each over half the distance), Convection (a coefficient given, or
FullFlow's VerticalPlateConvection or HorizontalPlateConvection (old `NaturalConvection` and `ChurchillChu` read as vertical plate), or a flow correlation, below, from ThermoProp's properties of the gas or liquid at the
node), and Radiation; a solid boundary is a held temperature. Heat into a fluid node goes into its gas
where the run keeps the gas's energy (a gas junction's Volume, a tank's ullage) or a liquid junction's; a tank's liquid, a boundary, and a held node stay at their temperature. Solids alone make a run of their own. Not yet: properties that change with temperature as the run goes. In a steady run, a solid that touches a fluid starts
from the fluid's temperature, not its own: it's only the solver's first guess, and a far one often didn't settle.

**Auto Segmentize** (`segments.ts`, `SegmentsPanel.tsx`): an interior node, fluid or solid, cut into 2 to 100 segments in a row
(5 until changed). The network keeps it whole (`segments`, with its totals, `length`, and a fluid's `roughness`), and
`spread` works out what's drawn and run: ids `p3-s1` and `p3-e1`, names "Tube-segment-1" and "Tube-edge-1", each saying what
it's of (`segment: {of, kind, index, count}`). Everything that runs, plots, measures, or writes a script spreads the network
first; everything that changes one changes the whole.

- **A fluid's** segments share its volume, joined by n − 1 lines whose lengths add up to its length, as wide as a round tube
  of its volume and length, with its roughness and no fittings' losses. **A solid's** share its mass and heat source,
  joined by conduction, each its length / n, through its volume / its length (the server's, `through: "solid"`).
- **Shared values:** starting pressure and temperature, and the coefficient, are the whole's: none is a segment's own (Luke).
- **Wires** (`Attach.segment`; Luke, 2026-12-27), the same for fluid and solid: a node to a segment is one edge. A node to the
  dotted area (its points at the middle of each side, shown when it's picked) is an edge to each segment (`"all"`). An area to
  an area is one to one. No `segment` is what networks had before: a fluid edge's the first segment in and the last out, a heat edge's all of
  them. Heat edges in a row share one (total) area and are edited as one; fluid edges in a row each have the settings as typed,
  not a share of them, and the inspector says so ("Settings, each of its 4").
- **Counts agree** only across an area to an area: of two with
  different counts, the one the wire's drawn from decides; a new count goes to all that's linked (`linkedTo`), after asking where a
  test's channels would be lost. Nothing's segmentized for being connected, and turning it off is for that node alone.
- **Tests:** a channel is one segment's (`measured` by `p3-s2.pressure`); a solid's Thermocouple is compared, and fitted to,
  not anchored; the lines between segments can't be anchored either. A fit has one knob for a whole's roughness, and one for its heat edges'
  coefficient (`also`: the parts that turn together).
- **Lossless between segments** (`runs.lossless_of`, sent as the job's `lossless`; Luke, 2026-12-26). A 55 L, 0.25 m wide COPV at 310
  bar, in 4 segments, loses under a thousandth of a pascal to friction between them: below what the solver can resolve, so Newton's
  method fails and FullFlow falls back on least squares, at up to minutes a step. Such a node's segments share one pressure State,
  and each past the first is a `components.Joined`, whose mass is kept by the flow into it from the one before: that flow is solved
  for as what fills it, with no pressure drop to find it from. (Taking the friction out and keeping the line wouldn't do: its
  inertia is as hard to solve for.) It's done for gas, over time, where friction can't matter: with every opening of the node choked
  at once (`_most_lost`: f L/D · (0.73 ΣA/A)²/2, more for a higher pressure outside), under 0.1% of the pressure; and where the time
  step is no shorter than sound takes to cross the node, as inertia goes too. Shorter steps make the lines solvable as they are.
  Nodes held to, or started from, a segment's own pressure channel, and a fit of the roughness, keep their lines. `POST /runs`
  and `/fits` say it in `warnings`, which the editor shows as the run starts, and `assumptions` lists it; after, `check_lossless` works
  out what friction would have taken at the flows there were, and a note says if that's over 0.1%. Liquids' segments aren't done, and a
  gas that can boil (Two-phase flow, above) needs none of it: its own parts solve such lines as they are.
- **A node with a liquid and a gas** is a tank, so it can't be segmentized; a line that boils holds either one. Over 15 segments, the inspector says runs over time get slow
  (a second of 20 gas segments with a wall took about 3 minutes; 10, 3 seconds).

**Flow correlations** (Gnielinski, Petukhov, Sieder-Tate, Dittus-Boelter: `runs.FLOWING`, `script._forced`) read the flow past a
segment of a fluid node: that of the line after it (the last's, before it), through the lines' diameter. Laminar flow's
coefficient (Nu 3.66) is used where it's more, as they're for turbulent flow and fall to nothing as it stops. At a node in one
piece it's the average of what flows in and what flows out, through the tube `diameter` typed on the heat edge (and its
`roughness`, for Gnielinski and Petukhov, which read a friction factor; `solids.ts` `PAST`). Boiling is for two-phase flow, above. Miropolskii (film boiling) and Bartz (a chamber's gas) are listed, grayed, with why.

**FullFlow's other edges** (M4; the catalog's `pump`, `gas_line`, `turbine`, `nozzle`, which Piper draws
none of yet): a **pump** (liquid) is FullFlow's ConstantDensityPump, its head a parabola through its
shutoff head at no flow and its rated head at its rated flow, scaled by the square of its speed over
its rated speed (`library.pump_head`); its power is ρ·g·Q·H over its efficiency. A **gas line** is a
FlowTube (length, diameter, roughness), reporting its velocity. A **gas turbine** is a
GasTurbine running choked: its flow is its flow parameter (m²) times Po/√(R·To), and its shaft takes
η·cp·To·(1 − (P/Po)^((γ−1)/γ)) per kilogram (`library.turbine_torque`), which cools the gas in the
volume it flows into. A **nozzle** is an IsentropicNozzle (throat area, expansion ratio) out to its
downstream node's pressure, reporting exit Mach, pressure, and velocity, thrust (ṁ·Ve + (Pe − Pa)·Ae),
and specific impulse. Speeds are held through a run (no boundary value yet); the nozzle is
ideal-gas. Anchoring one moves its own knob (`runs.EDGE_KNOB`, `measured.ts`'s `EDGE_KNOBS`): a gas
line's fittings' K, a pump's shutoff head, a turbine's flow parameter, a nozzle's throat area.

**Fluids and materials** (`fluids.ts`): FullFlow's own (ThermoProp's liquids and gases, as the
catalog lists them, and its 18 materials) and the team's, kept on the server (`fullflow/library.py`,
table `fullflow_library`), each by reference: `liquid:Water`, `gas:Helium`, `material:Inconel 718`,
`user:<id>`. Properties > **Fluids** and **Materials** pick the ones a network uses (`fluids`,
`materials`), the team's tagged [custom]; a node's lists offer only those, and a fluid that isn't
picked makes a node underdefined. **User-defined** (`/fullflow/library`, `UserDefined.tsx`, between
Networks and Help): a column each for gases (gamma, molecular weight in kg/kmol), liquids (density,
vapor pressure, and, if it's to compress, bulk modulus), edges (none yet), and materials (density, ultimate and yield strengths, and Cp and
K, each a value or rows of temperature and value, typed or from a CSV file), all SI. Add + saves one
once each value is typed; a name opens its properties, with Edit; admins delete one (red ×); View
database shows FullFlow's own (a material's at 25 °C). Two of ThermoProp 2.1.2's specific heats are
wrong (Aluminum 7075's is 1 to 15 J/kg·K, not about 960; Stainless Steel 304's is 297 at 25 °C, not about 500), so
runs use published ones (`library.CORRECTED`, which has the sources): View database and Assumptions say so. Names are unique per kind, and none may be
FullFlow's own (`library_name_taken`); a property past its limits is `invalid_library_entry`. The
server imports ThermoProp (not FullFlow) for the database and for densities, only when it's first
asked for. With nothing selected: the network's name, description, and units (`diagram/UnitMenu.tsx`,
Piper's unit menu, a unit for each dimension; Properties > Units shows the same choices laid out).
Pressures are absolute only (psia, bara); `units` keeps only `setup`. Each node has 8 points (n, ne, e, se, s, sw, w, nw), and an edge its free ends (1 or
2), shown on hover: a wire dragged from a node's point to an edge (or from an edge's free end to a
node) connects them, the edge's first connection its inlet and its second its outlet. A wire is
drawn straight, at any angle, from the node's point to the edge's middle, under its circle, with a
small arrowhead where the flow leaves the edge. A wire from a node to another node puts a new edge (no type yet, the
nodes' domain, or solid between a fluid node and a solid one) halfway between them, from the first
to the second; one from an edge to an edge isn't drawn. A click on a wire selects it (its key,
`p3:source`, in the selection), and Delete, the right-click menu's only item for it, or the
inspector's Delete the connection, lets that end go; the edge stays. Node boxes are drawn empty;
an edge's circle has its type's glyph. A fluid edge with no type, a fluid node missing what it holds or one of its
values, or an edge not connected at both ends, has a red dot (it's kept, but can't run). The header has Piper's zoom (− 100% +) and a find box (Ctrl+F: a
part by its name or type, which the view goes to). Right-click is Piper's menu: Cut, Copy, Paste,
Duplicate; Rotate (R), Flip (F), Bring to front (]), Send to back ([); Zoom to, Fit all, Select
all; and Delete, in red. Every change is saved a moment later, as the next version; the editor
holds the network while it's open (`locked`, as Piper's editing lock). Each menu, submenu, dialog,
the parts library, and the inspector also has a circular `?` help button (`MenuHelp`, shared from
`web/src/MenuHelp.tsx`) in its top-right corner with short bullets and, where FullFlow's Help covers
more, a link to `/fullflow/help`.

**Runs** (roadmap 3, first version): the header's **Properties**, beside Run, has tabs: Solver
(a gold Steady | Transient switch, the run's length and time step, both grayed for a steady run,
and the solver residual), Models (real gases or ideal, and whether liquids compress), Fluids
and Materials (what the network uses), and Units. Solver sets: a switch between steady (one operating point) and transient, the run's length
and time step, and the solver residual (FullFlow has one solver, backward Euler with Newton's method at
each step; this is the most scaled residual it accepts at each step, typed in from 1e-10 to 0.1,
1e-6 by default). **Run**, the header's first button (blue, as Piper's Edit), opens a dropdown:
**Overwrite last run file** (over the network's last run of the same mode) or **Run in new Yorg
file** (**New file**, steady). It runs the network's fluid parts and solids on the site's runner
(electrical and custom parts are drawn, not run), and **Stop** stops it. A transient run's results
are written, by the web app through Yorg's API, to the network's Yorg folder (**Export > Set Yorg
path**) as a test, "<network> run <n>" (time, then each part's outputs in the network's units);
overwriting uploads a new test of the same name and deletes the old one in Yorg (restorable there),
as Yorg keeps a test's file as uploaded. A steady run never goes to Yorg: its values (each output's
last, in SI) are kept in the network's run history, and shown beside each part: P (and T, where the
run reports one) at nodes, ṁ at edges. **History** in the header lists the runs, the last first
(how each ran, the revision, who; a steady run's **Show its values**, a transient run's Yorg test),
each with a red × that deletes it once confirmed: its Yorg test is deleted in Yorg (restorable there;
one gone already is fine), then the run (`DELETE /networks/{id}/history/{n}`); Yorg beside it plots
the next run, or closes. A run right-clicked in Yorg's row offers only Delete (red), which asks
FullFlow to confirm and delete it (`split.ts`'s `askDelete`/`onDelete`).
Run's options are grayed, and Run has a red dot, while a part is underdefined (its own red dot: no
type, an edge end not connected, a setting with no value or past its limits, starting values
included), and an orange dot while Yorg isn't set (no Yorg path, for a transient run; a part's Yorg
channel not picked, or its test gone from Yorg: that part's own orange dot); the dropdown says why.
**Export > Export last run as .csv** saves any run's. **Export > Open Yorg** (grayed until a transient
run is kept) opens Yorg beside the network, at its last run: the site's split frame (`SplitFrame.tsx`,
a divider to drag; Yorg's Close is at the end of its runs' row, which sits over the plots and
doesn't scroll with them) holds the editor on the left and Yorg's own workspace
on the right (`YorgBeside`), the halves talking only through plain data (`split.ts`: the runs, the
run plotted, the one beside it, the channels picked out and those taken away). A row of the
network's runs sits above Yorg's buttons: a click plots that run (the plots stay as they are), a
shift-click draws another beside it, dashed. Selecting a part draws its traces bold; clicking a
trace selects its part; a part deleted takes its traces off the plots (the test keeps them). The
layout beside a network is its own (`yorg.beside.<network>` in the browser), and beside another app
Yorg's channel list sits under the plots (a divider to drag; standalone Yorg is as it was). A
transient run opens Yorg beside the network as it starts, plotting it as it goes ("Run 4 ·
running", over the last run's test, dashed): the runner writes each step's outputs to `live.jsonl`
in its folder (at most 6 times a second, thinned to the points a result keeps), the editor asks
`GET /runs/{id}?since=N` for the steps it hasn't, six times a second, and hands them to Yorg as a
dataset of its own (`split.ts`'s `live`, `yorg/data.ts`'s `showLive`); once the run's kept, Yorg
plots its test. What's worked out after the solve (below) comes with the test, not live.

**Channels:** every run writes each part's outputs and the rest of what it does (the catalog's
`details`), named "Part · Quantity" (Yorg groups a test's channels by part): nodes' pressure,
temperature, density, enthalpy, vapor pressure and margin above it (a liquid's); a tank's liquid
and ullage gas masses and their mass fractions, fill (%), ullage volume and density, and heat into
the ullage; edges' mass and volume flow, inlet and outlet pressure, pressure drop, effective CdA (a
liquid's), and a line's velocity and Reynolds number. With Two-phase flow, each
node's gas mass and volume fractions too, and whether a restriction is choked. Fluid properties and what's worked out from them are worked out
after the solve (`run.work_out`, `properties` in `simulation/library.py`, from ThermoProp at the
reported pressures and temperatures): reported as FullFlow's States, they'd be evaluated in each of
its iterations, three times slower. A steady run shows P, T and ṁ beside the parts; History's **All
values** lists every one. Export's Copy
diagram image is grayed out until its milestone. **Script** opens a dock under the canvas with the FullFlow script a run runs,
as the server writes it, colored as an editor colors Python, with Copy and Download, written again
a moment after each change. **Download**, and **Export > Export FullFlow script as .py** (grayed while anything keeps the
network from running), give one that runs on its own (`simulation/standalone.py`): with the site's own code
(`library.py`, `components.py`, `twophase.py`) and the data it follows in it, it needs only Python and FullFlow, and writes its results as a
CSV file beside itself. Copy copies what's shown, which imports the site's code.

**Boundary or interior:** a button at the bottom of a fluid node's inspector converts it to the other (grayed while it's
segmentized): its pressure given, or worked
out as the network runs (a bottle from Piper comes over as given; one that blows down is made interior).

**Boundary values:** a boundary node's pressure and temperature (whatever its type) are in the inspector's Boundary
values, and a valve's position over time in its timer (Sequences, below), each a box for a constant with a dropdown arrow at its right:
**Upload a .csv** (two columns, time in s and the value in the field's unit, a header row or not;
at most 5000 rows, kept in the network), **Link a Yorg channel** (Yorg's tests in their folders,
then a channel, and where in the test the run starts: the test's T0 where this browser's Yorg
has one set (Yorg keeps T0 in the browser, not on the server), else its first sample; the box is
grayed until a test and channel are picked, and **Select from file** beside it opens the channel
in a small plot (scroll zooms, drag pans, a click puts the start, the run's length from it is
shaded, its time and value shown above; **Use this start** takes it, Escape goes back); the run
reads as much of it as its length), or **Back to a constant**. A valve's position reads 0 closed,
1 open (a hint beside it says so). **+** under the box adds a row,
and with it a time column: the value ramps (linearly) between rows; hovering a row's cell under
the arrow shows a trash can, which takes the row out (one row left is a constant again). The web
app sends each value over time with the run as a series, in SI units from the run's start: a
table's and a file's as kept (a valve's position as its command, from its closed and open
values, and a simple valve's stepping at each row's time), a channel's read through Yorg's API and put in SI from its unit, as Yorg's runs read
channels (psig, psia, barg, bara, K, C, F, R; plain psi, bar, and none, as the network shows
pressures; a valve's as its command).

Pressures: plain psi and bar (and psig, barg) are read as gauge, the atmosphere (101325 Pa) added, as
transducers read; psia and bara, and a channel with no unit, as absolute.

**Against a test** (roadmap 4, first version): a network keeps a **test config** for each test of
its system (`tests`, the picked one's id `test`), to compare one system's tests in one file: its
Yorg test (`dataset`, `test`), where in it the run starts (`start`, s in the test's clock), what each
part's measured by (`measured`, by `part.link`: a `channel`, a ΔP's `less` channel when it's two
pressures' difference, `anchor`, and `from`/`to` in the run, null for its start and end), and the
channel each boundary value linked to Yorg follows in that test (`follows`, by `part.link`; one not
named follows the channel it was linked to, by name, as a test's channels usually are). The header's
**Tests/Studies** menu (`Studies.tsx`: Fit to Data, Tests, Sweeps, and Monte Carlo, grayed until it's built) has
**Tests**, a submenu that adds one (a copy of the picked one's channels), picks its test (the Link a Yorg
channel dialog, its channel only to view), renames, deletes, or picks None. A boundary linked to Yorg
reads its test config's test, from its start. The inspector's **Measured by** rows (`measured.ts`,
`MeasuredBy.tsx`) are the catalog's links a test is compared with, as the part's set up (a junction's pressure and temperature, an ullage tank's pressure and ullage temperature, and its liquid's, which its liquid follows; a gas junction's; an outlet's manifold; each edge's flow and ΔP, the last
two FullFlow's alone, `network_only`, so Piper leaves them out). A measured part has a small gauge at
its top left, filled when anchored. The web app reads each channel through Yorg's API over the run, in
SI (flows in kg/s, g/s, lbm/s, lbm/min; a ΔP's channel without a gauge offset; two pressures' as the
first less the second, at the first's times), and sends it with the run as a series of its link, with
`anchors` (`[{part, link, start, end}]`). The server (`fullflow/runs.py`, `anchored`) moves an
anchored edge's knob (its CdA; a line's fittings' K, as a line has no CdA) with FullFlow's Sensors
(`library.Run.anchor`, as Piper's anchors), each a `State(1.0)` scale of the knob's start so FullFlow's
residual scaling matches the sensor to 1e-8, not the 0.4% a tiny CdA settled at (Piper's anchored
scripts write it so too); and pins an anchored node (`pins`): its pressure (and a gas's temperature,
with its pressure) followed as a boundary's is, with no storage of its own, so what flows in needn't
flow out. It refuses what holds the model too tight (`_check_constraints`), as the red dot says first:
an edge's flow and ΔP both anchored, a ΔP between two held pressures, a junction (any node that
balances, steady) whose every flow is anchored, a gas's temperature without its pressure, a span
outside the run. Each run's Yorg test has what was measured, ramped onto its times, as "Part ·
Quantity (measured)", and each anchored knob as "Part · Setting (anchored)"; Yorg draws a channel
named "(measured)" dashed, in its model channel's color. The history keeps a run's test config
(`test_name`), what it found (`details.found`: an anchor's knob, the median where it held it, and
where it started) and how far it was from each channel (`details.errors`, RMS, SI, worked out by the
web app; a steady run's at its end), shown under History with **Apply**. Yorg beside a network starts
(`split.ts`'s `starter`, when no layout's kept for it) with Pressures (every node's, and what's
measured) and Flows (every edge's), and ΔP and Temperatures where those are measured.

**Fit to Data** (Tests/Studies; `Fit.tsx`): up to 8 knobs ticked (the catalog's `tunable` settings, as each
part's set up, less those an anchor moves), `POST /fits` with the run's series and anchors, which hold
in each try. The server's fit (`simulation/fit.py`, Piper's) turns them until the model best matches
each measured, unanchored channel (least squares, each try a run, up to 30 minutes, `FIT_LIMIT`); a
window of one time step (a steady run) is compared at its end. Its progress (tries, best so far) shows
while it goes; Close keeps it going, with the network as it was. Done (or stopped, with the best it
found), it shows each knob's start and what it found and each channel's RMS before and after; its best
run is kept as a run of its own (`method` `fit`, "Run 4 · fit", its Yorg test "... run 4 · fit");
**Apply** sets them all in one change (`applyFound`, one undo), and says which were changed since it
started. A setting a fit or an anchor found carries `fitted` (`{how, test, at, before}`), shown as **Fitted**
(hover: which test config, when) until it's changed by hand; ↺ beside it, in line with its box, puts
back `before` (what it was before the first fit; null, its default). It's the only revert: there's
no "back to its default". Each try is a whole run, one after
another on one core (finite differences need a run per knob for each step), so a fit's time is FullFlow's
per-run time times the tries: a faster core speeds it, more cores wouldn't until tries run side by side.

A transient run's first time step that FullFlow can't solve (its rate probe fails at t=0, as a node
starting far from its neighbors, a manifold at the atmosphere beside a pressed tank, makes it) is taken
in 10, then 100, shorter steps (`library.Run._solved`, `STARTS`), then the run goes on in its own, with
a note saying so.

The server reads FullFlow's version without importing it (`GET /api/fullflow/about`): only a
run's own process imports FullFlow ([yorg.md](yorg.md), System models).

### Piper's diagrams (roadmap 6)

A network takes a P&ID's parts as Piper models them (`piper/sim/model.ts` `buildModel`). The apps
don't import each other: Piper offers a diagram's model, as plain data, through
the site's `piperLink.ts` (App.tsx hands Piper's `piperLinker` to it), with each node's and edge's
place on the P&ID (its pages side by side; a point lines meet at halfway along its longest line), what a network can't take as it's drawn (`left`, said in Import), the
Piper parts and lines it's made of (`from`), its Piper symbol, and the channels its instruments read.
FullFlow (`network.ts` `partsOfModel`) makes network parts of it, settled as the editor settles them
(a node's concentration worked out as an old network's is), names made unique, each linked:
`part.piper` = `{diagram, id, from, symbol, taken}`, `taken` being its name, type, settings, and
concentration when it was taken. Changed here, a part no longer matches `taken` (its dot gray, as is each changed value's in the inspector, `linkedValue`; Revert to link takes Piper's); its diagram's model now no longer matching `taken` marks it to refresh (Refresh
takes it into the parts not changed here); not in the model at all, its link's broken. A node's type
and its tank's mode, which the editor settles, and settings its type doesn't have, don't count as
changes. What the P&ID doesn't say isn't in `taken`, and a node has it blank (its fluid "", its fraction null, its settings not there), so it's
red until it's filled in, never at a default that looks like Piper's; an edge's is at the catalog's
default, as any edge's is, which the run's assumptions list. Filled in here, it's the network's own:
not a change, and kept by Refresh and Revert (`revertToLink`, `filledIn`). Parts taken before (when
nodes came over at the catalog's defaults) keep them, and aren't marked for their being gone
(`wasDefault`, `sameMix`). The network's `piper` lists the diagrams it's connected to (`{diagram, name, version}`),
which the editor reads again as it opens, as the page comes back into view, and as Piper beside it
saves. Instruments' channels are kept on their parts (`links`) and become what they're measured by in
the picked test config (`measured.ts` `measuredFromPiper`), where nothing's said.

Piper beside FullFlow is the split frame's (`split.ts` `piperSplit`, `SplitFrame`'s `side`): Piper's
editor (`EditorPage`'s `beside`) on the left, the address left alone. A right-button drag from it, let go over the network, or its Add to FullFlow,
sends its parts through `piperSplit` (`drop`, `onDrop`: `{diagram, ids}`), mapped to the model's parts whose `from`
has any of them; Import's Add all parts then shows them all. Each side reads the window's keys only while it was the last clicked
(`paneKeys`), so Delete goes to one of them. Yorg beside it and
Piper beside it take turns.

Piper has FullFlow's button in its bar (`PiperButton.tsx`), handed over by App.tsx through the site's
`fullflowLink.ts`, as Piper's models are through `piperLink.ts`: New FullFlow network (a name, and a folder, or a new one),
Connect to existing network, and the networks connected to the diagram, each with how many of its
parts are out of date (`countLinks`, as Import counts them). Each has Piper save and let go of the diagram
(`leave`), sets `piperSplit`, and goes to the network. For the first two, `piperSplit` has `connect`, so the editor
asks to connect the diagram (`ConnectPiperDialog`, `locked` to it), unless it's connected already; while
someone else is editing the network, their banner says it can't be yet.

The server keeps, in each network's summary, the Piper diagrams it's connected to, each with the
Piper parts and lines its parts came from (`piper_uses`); Piper reads them (`GET /piper/{id}/uses`) to
put FullFlow's mark on them, and its button to list the networks.

### Vault's files

A solid node takes its mass and material from a part, an assembly, or a STEP, IGES, or STL file in Vault.
The apps still don't import each other: Vault offers a file as FullFlow takes it, as plain data, through the
site's `vaultLink.ts` (App.tsx hands Vault's `vaultLinker`, `vault/linking.ts`, to it): the files there are,
a file's configurations, and its latest version's mass, volume, and material (`vault/caliper/solid.ts`).
The mass is SolidWorks' own where the add-in sent one, else Caliper's estimate (`estimated`, said on hover
over the link, and in Assumptions while the node still has it). SolidWorks weighs what has no material as water, so:

- A part with no material gives its volume alone; the node's mass is worked out once a material's picked.
- An assembly gives its mass, never a material. One with a part of no material, or one whose material or shape
  Vault doesn't know, gives nothing, and says why (`unknown`): the rest would weigh too much or too little. Its parts are
  at the versions it was checked in with, so a part changed since counts once the assembly's checked in again.
- A part of several materials gives its mass, and no material.

`vaultMaterials.ts` `matchMaterial` finds which of FullFlow's materials Vault's is: a team's by its exact
name, else FullFlow's own by alloy, whatever the temper or form (`6061-T6 (SS)` is Aluminum 6061). A name with
anything in it that it doesn't know matches nothing (316L, plain Copper), and the inspector offers to
**Add** it **to User-defined**, its name and density filled in.

The link is the node's `vault` (`solidLinks.ts`): `{file, name, version, configuration, assembly, estimated,
material, materials, said, taken}`, `taken` being the settings it gave. It stands as Piper's do: a setting that no
longer matches `taken` is changed here (gray; Revert to link); a newer version, or anything it now gives
differently, marks it to refresh (ringed; Refresh leaves the solids changed here); in the trash, or with its
configuration gone, it's broken (hollow). A file that can't be read just now (Vault can't be reached, or it's
in a folder this person can't see) isn't broken: what it gave stays, and hovering over the link says why. The inspector shows only
the file, its version, and its configuration: the dot says how the link stands, and the fields left red what wasn't
given. The editor reads the files again as it opens
and as the page comes back into view, one at a time. Only what's in the network is shared: anyone who
opens it sees the file's name and what it gave, whatever folders of Vault they can see. The server keeps each
network's linked files in its summary (`vault_uses`), and Vault's file page lists the networks
(`GET /vault/{id}/uses`, `vault/fullflowUses.tsx`).

### Measured in Caliper

A field that's a length, a diameter, an area, or a volume can be filled in from a measurement: while the cursor's
in it, Vault's mark at its right asks for a file (starting on the last one measured for this network), then opens it
in Caliper on the right, in the site's split frame (`split.ts` `CaliperSplit`; `vault/caliper/Beside.tsx`,
`TakePanel.tsx`). Clicking a reading fills in the field and closes Caliper. Not a CdA, a pump's heads, or a turbine's
flow parameter: they aren't drawn (`caliper.ts` `wantsOf`, which says what each field takes). A reading the field
doesn't want is grayed out.

- **An area** adds up every face clicked. A face counts whole, whatever Section has cut from it;
  the cut itself can be picked too.
- **A solid's volume** is the file's, or the part's that's clicked: SolidWorks' own, else worked out from the 3D view.
- **A fluid node's volume** is the space its inside faces go round (`vault/caliper/space.ts`): each one's clicked,
  Section reaching them, and flat open ends are closed (drawn in blue). Outside faces, an open end that isn't flat,
  and faces that don't close up are refused, with why. Cylinders, cones, and spheres count as the true surfaces;
  any other curved face as its facets.

It isn't a link: nothing is ever taken again from the file. The part's `caliper` keeps, by setting, where its value was
measured: `{file, name, version, configuration, what, value, about, at, sources}`, `sources` being every file it
depends on (in an assembly, its parts' and sub-assemblies' too) and `about` a value worked out from flat facets, close
but not exact, which Assumptions says. A blue dot by the field's name shows it, gray once any of those files has a
newer version or is in the trash; hovering says which file, version, and measurement. Typing over the value takes the
dot away. The editor asks Vault for the files' versions as it opens and as the page comes back into view; files this
person can't see leave the dot as it was.

### Sequences

What moves a network's valves as a transient run goes, and what ends the run early (Luke, 2026-12-28). They're always on the
drawing, among its parts (an overlay with a button of its own was tried first, and dropped), and the library's third column adds
them: **Timer**, **Control link**, and **Abort run**. A block's two points connect it, to a part it reads or a valve it
controls, and to nothing else, and its lines are selected and deleted as an edge's wires are; one added with a part selected is connected to it, and a control link with two selected, to both.
Their fields have short names (**Reads**, **Controls**, **Function**); what each function takes for granted is in its
tooltip and in the run's Assumptions.

- **A timer** moves its valve over time: rows, a CSV file, or a Yorg channel, and a delay that makes all of it later. A simple
  valve is told each position at its row's time; a throttle valve travels from row to row. A valve's command, which was in
  its inspector before, is read as a timer named after it (`sequences.ts` `commandsAsTimers`), and `position` is its **Fixed
  position**, where it is when nothing moves it: a number, 0 closed and 1 open, on a line with its **Closed command** and **Open
  command** (`closed_value`, `open_value`), which are grayed unless its timer follows a Yorg channel, the only thing they're read for.
- **A control link** goes from what it reads (a node's pressure, temperature, or a tank's liquid volume; an edge's flow, ΔP, or
  position) to the valve it controls. To any valve it can be **bang bang control**, which opens and closes it as the reading crosses values, or
  **bounded control**, which keeps it at a position while the reading's past one, until it's back past another. Each has its own delay, counted from
  when the reading crossed; an open or close whose reading crosses back in the meantime still happens, unless it's told not to.
- To a **throttle valve** (`throttle` on the edge: Simple or Throttle in its inspector) a link can also be a **PID** or an **LQR
  control loop**, the target a constant or over time, or a **fixed schedule**, its position by the reading, from a table. Its CdA
  by position is a table (`throttle.curve`), which starts in proportion, and goes when the valve's Simple again.
- **An abort** (`stop`) ends the run once a reading crosses a value and its delay is up. What ran is kept (`stopped.why` `sequence`).
- **Ranking:** a valve can have several, in the order they're in the network's `sequences`; the first with something to say
  moves it. A timer or a controller always has something to say, so nothing under one ever acts, which the ranking says, and
  a link new to a valve goes in over them. A hold only does while it holds, an open-and-close once it has first crossed.
- **Steady runs** have no time for them to act in: valves are at their fixed positions, and Assumptions says so.

**How they run** (`fullflow/sequences.py` checks them, `simulation/controls.py` runs them, `script.py` `_sequences` writes them):
each valve's are one component that reads the network when a step's accepted and sets the valve's command for the
next, so a valve acts up to one time step after a crossing. The crossing itself is placed on a straight line between
the two steps, for delays to count from. Times that are known (a timer's rows, a delay that's up, a controller's next update) are
landed on by shortening the step before. FullFlow's own `Sequence(event=True)` was tried: it looks for each crossing inside the
step, and took 28 s where this takes 2 s. A controller's integral stops adding up while the valve is at an end of its
travel, or something ranked above has it.

**An LQR's gains** (**Work out gains**, `simulation/gains.py`, `POST /gains`) come from two short runs, the valve held 5% of its
travel to each side of its fixed position. What's between the two is fitted as a reading that keeps part of itself from one
update to the next and gains some from the valve, and the discrete Riccati equation, with an integral, gives a
proportional and an integral gain from how closely to hold the target and how far the valve may move for it. FullFlow's
`linearize` would give the same model without the runs, but refuses most of a transient's States. The gains leave out the valve's
opening time, are for around that position, and go when the link reads or moves something else; a change to the network doesn't
work them out again.

### Sweeps

**Tests/Studies > Sweeps** runs the network again and again and plots what comes of it. **New sweep** steps one setting, or
two together, through values; **Sensitivity** moves each of many settings a little and ranks what they do. Steady or over
time, as Properties say. Every point is a real run.

**What's swept** (`web/src/fullflow/sweeps.ts`, `settingsOf`) is every number the run reads: parts' settings, a tank's fill,
solids' and heat edges', and sequences' (their thresholds, targets, delays, gains). Left out are those that would do
nothing or have no one value: steady, a node's starting pressure, temperature, and volume and every sequence's; a value
that follows rows, a file, or a channel; and a CdA an anchor moves. A sweep starts out from 20% under to 20% over the
setting's value (5% for a temperature) in 11 points, or 9 by 9 for two.

**A point is a list of changes** to the network as it's run (`{where, id, path, value}`, or `gone`), which the web app works out by
making the change and comparing (`changesBetween`), so a sweep means just what typing the value in would: a segmentized
node's pieces, a CdA from its Cd and diameter. The server (`fullflow/sweeps.py`) applies them, checks each point as it
checks a run, and hands the runner one job and what's different in it at each point. A point that can't run, or whose run
fails, is a point that says why; the network as it is must run. The runner (`simulation/sweeps.py`) makes all the runs in
one process, so FullFlow is imported once, and writes each as it's done: every output's last, highest, lowest, and average
value, and over time up to 200 samples of each. A sweep's ends are run first, then halfway between them, and so on, so
its whole range shows early.

**Slopes** (a sensitivity's bars; the dashed line on a steady one-setting plot) are from two runs, the setting 0.5% down and
0.5% up, solved to a residual of 1e-9 (1e-7 over time) so the difference is the setting's. FullFlow's own `linearize()` was
to give them, and does for one line, to 4 digits; but 5.0.1 refuses any network with two or more lines as singular. This
says the same, on any network, for two runs a setting. A setting whose two sides differ by over a quarter is marked
"bends"; one that moves the result by under 0.001% for 1% is listed under No effect; one that's 0 is left out, as
it has no 1%.

**Limits**: 400 runs, and 20,000 runs times parts; 10 minutes a run and 30 in all, keeping the runs it made, as when it's
stopped. One at a time each. The results stay the runner's until someone next asks, then go in `fullflow_sweeps`: a sweep
goes on with the page closed, but is lost if the server restarts before it's done. It's kept with the revision it ran, for
everyone who can see the network, until it's deleted.

**The plots** (`SweepViewer.tsx`, `SweepPlots.tsx`) are beside the network in a split screen of FullFlow's own, not Yorg's,
and one thing's beside it at a time. One setting: a result against it, each dot a run, "now" where the network was. Over
time: that (its final, highest, lowest, or average value), and the result over time in every run, colored by the setting. Two: a
filled map, or lines colored by the second, and Swap axes; between runs both go straight. A sensitivity: bars of how far
1% more of each setting moves the result. A click on a run picks it out, lists what it came to, and **Use these settings**
puts its settings in the network (one undo). A click on a sensitivity's bar selects its part; a part selected on the network has its own
result plotted. Table, Export .csv, and Assumptions (the sweep's and its runs') are beside them.

### Supernodes

What keeps parts off the main diagram, to clear it up (Luke, 2026-12-28). A **supernode** is a gem on the main diagram, added by
the library's button over Text and Shape; a double-click (Enter, or Open in its right-click menu) opens it, a diagram of its own
where nodes, edges, sequences, notes, and more supernodes are added as anywhere, and **← Main diagram** goes back (in one in
another, there's a button for each it's in, and Esc goes back one). It changes only
how a network's drawn, never how it runs: every part stays in the network's own lists with the supernode it's in
(`within`), an edge's ends are at the nodes it's really connected to, and a run, a script, a fit, and Yorg see no supernode.
Names are still each part's own across the whole network. The rules are in `supers.ts`.

- **Putting parts in one**, three ways (Luke, 2026-12-28): with parts selected, **Create supernode** in the right-click menu
  (`gather`); a part, or several selected, dragged onto a gem (`putIn`; what's dragged from the library too); or the library's gem
  dropped on what's selected, or among it. They needn't be connected to each other. They keep their layout, and their connections: one to what stays
  outside is drawn as any across a supernode is. An edge or a control link with both its ends in goes in with them. In a new
  supernode what they're connected to is drawn where it was from them; in one that has something already, they go where they were
  drawn in there if they were joined to it, or else beside what's there.
- **Connecting across.** A line on the main diagram, from anything to a gem or from one of a gem's points to anything (a node,
  an edge, a sequence, either way), brings that item into the supernode (a `join`), where it's drawn dashed in gold, can be moved without
  moving outside, and is connected to what's in there. The line is dotted until something is, then plain with an arrowhead the
  way flow goes, or dashed for a sequence's. An edge drawn from one of its ends has only that end to connect in there. A line between two gems makes an edge between them, to
  connect in each; it turns into a heat edge if a solid's connected to it. A connection made across any other way (an
  end picked in the inspector) gets a line of its own (`settleSupers`).
- **Deleting.** A line deleted on the main diagram, or the dashed item in the supernode, takes out every connection between the two;
  the item itself stays. A supernode deleted takes what's in it with it (Undo brings it back), and one duplicated or pasted
  is copied with it.
- **Expel contents**, in the inspector, puts what's in it on the main diagram as it was laid out, as near the gem as there's
  room, connected as it was, and deletes the supernode.
- A gem has a red (or orange) dot when a part in it has one, and says which. Finding a part, or clicking its trace in Yorg or its
  bar in a sensitivity, opens the supernode it's in.
- **One in another**, however deep: a connection from in there to something outside both has a line at each level
  (a `join` in each), and one deleted takes the connections further in with it.

### Examples

New network's **Start with** (`NewNetwork.tsx`) makes an empty network or one of six examples (`GET /examples`), each
with a description, a finished run in its history, and, for the simple blowdown, a finished sweep and a made-up test. The server
has each whole, in `fullflow/examples/<key>.json.gz`, and `POST /examples/{key}` makes a network of one (`examples.py`).
It's for anyone: nothing runs.

- **What's only known then** has a stand-in in the example's network: `example:material` (a user-defined
  material, added to the team's as "Carbon fiber (example)" if it isn't there) and `example:<file>` (a Yorg test's id).
- **Results over time are Yorg's**, and FullFlow's server doesn't touch Yorg's tables, so the web app adds an example's CSV files
  through Yorg's API, once, to a **FullFlow examples** folder at its top (found by their names), and sends which test each is. A run whose
  test isn't sent is left out of the history.
- **A run that came with an example** has `details.example`. Its test is every copy's, so deleting the run, or running
  over it, leaves the test in Yorg. A run and a sweep that came with one say nobody made them.
- **Making them:** they're drawn in `web/scripts/examples/networks.ts`, in round numbers and made-up ones (the repository
  may be read by anyone: no real hardware's), and `node scripts/examples/make.mjs` runs each on a development server with the web app's
  own code (segments, history, sweeps) and writes the files. Run it when an example, or what FullFlow works out,
  changes: `test_fullflow_examples.py` runs the steady one again, and fails if it's different.
- **Found on the way:** a valve that opens into, or shuts all the way on, a very small volume near the outlet's pressure makes the solver
  crawl. So the COPV's 20 mL node starts at the pressure it's held at, and its cold guard closes the valve to 5%, not 0.
- The turbine and pump are matched by hand, as nothing holds two speeds together yet.

### A network's JSON

```json
{"format": 1,
 "nodes": [{"id": "p1", "domain": "fluid", "role": "interior", "type": "tank", "name": "LOX tank",
            "x": 0, "y": 0, "rotation": 0, "flip": false,
            "settings": {"mode": "ullage", "volume": 0.02, "pressure": 2e6, "temperature": 90},
            "mix": {"basis": "volume", "rows": [{"fluid": "liquid:Oxygen", "x": 0.75}, {"fluid": "gas:Nitrogen", "x": 0.25}]},
            "links": {}, "fields": [], "description": "",
            "inputs": {"temperature": {"source": "table", "rows": [[0, 90], [2, 95]]}},
            "fitted": {"heat_transfer": {"how": "fit", "test": "Cold flow 3", "at": "2026-12-18T03:00:00Z"}},
            "caliper": {"volume": {"file": 31, "name": "LOX tank.SLDPRT", "version": 4, "configuration": "Default",
                                   "what": "space inside 4 faces, 1 opening closed flat", "value": 0.02, "about": false,
                                   "at": "2026-12-28T03:00:00Z", "sources": [{"file": 31, "version": 4}]}}}],
 "edges": [{"id": "p2", "domain": "fluid", "type": "valve", "name": "LOX MOV", "x": 150, "y": 0, ...,
            "source": {"node": "p1", "port": "e"}, "target": null}],
 "notes": [{"id": "p3", "kind": "text", "x": 0, "y": -80, "w": 120, "h": 24, "text": "Feed system",
            "rotation": 0, "flip": false}],
 "units": {"setup": {"pressure": "psi", ...}},
 "fluids": ["liquid:Oxygen", "gas:Nitrogen"], "materials": [],
 "run": {"mode": "transient", "length": 1, "dt": 0.01, "rtol": 1e-6, "gas_model": "real"},
 "tests": [{"id": "t1", "name": "Cold flow 3", "dataset": 12, "test": "CF3", "start": 3.0,
            "measured": {"p2.flow": {"channel": "FM-1", "less": "", "anchor": true, "from": null, "to": null}},
            "follows": {}}],
 "test": "t1",
 "sequences": [{"id": "s1", "kind": "link", "name": "Tank guard", "x": 80, "y": -60, "source": "p1", "reads": "pressure",
                "target": "p2", "does": "hold", "way": "above", "at": 3.4e6, "until": 3.2e6, "position": 0, "delay": 0.05}]}
```

Close to a Yorg system model's shape (nodes, edges with a `source` and a `target`, settings in
SI, links to channels), with what the editor adds: each part's domain, a node's role (interior
or boundary), rotation and flip, a custom part's fields, a description, notes, and where an edge's
end is connected (`node`, at its point `port`), each part's values over time (`inputs`, by link:
`{"source": "table" | "csv", "rows": [[t, SI value], ...]}`, a CSV file's with its `file` name, or
`{"source": "yorg", "dataset", "test", "channel", "start"}`), and how it runs (`run`, its
Properties). Its `sequences` are above, in the order they rank, their
readings in SI and their gains in shares of the valve's travel; a throttle valve has `throttle` (`{"curve": [[position, share of its CdA], ...]}`, or a null `curve`). Its supernodes are `supers` (`{"id": "g1", "name", "x", "y", "within", "joins": [{"item": "p1", "port": "e", "at": "w", "end": null, "x", "y"}]}`:
each join's item, the points its line runs between, the end of an edge to connect, and where it's drawn inside), and what's in one has its
id as `within`. A segmentized node has `segments`, how many, and an end wired to one of them its number, or to the area `"all"` (`segment`). A run makes a system model of its fluid parts, each edge's end as its node's id
(`fullflow/runs.py`). A part's `type` is ""
until it's picked. A setting that isn't there is at its default. The server checks only that ids
are unique, that names are unique (FullFlow refuses a network where two components share one),
that an edge's ends are nodes of the network (or null: not connected yet), and not the same node,
that no part's value over time has more than 5000 rows, and its size (`invalid_network`); the rest is kept as sent (`fullflow/schemas.py`).

### API (`/api/fullflow`, anyone signed in; runs, fits, and sweeps, analysts)

| Route | What |
|---|---|
| `GET /about` | The FullFlow version the server has. |
| `GET /catalog` | The parts a network can have (the site's catalog, as Yorg's `GET /api/yorg/models/catalog`, which stays admins'). |
| `GET /networks` (`?deleted=true`), `POST /networks` | The networks, without what's drawn; a new one. |
| `GET`, `PATCH /networks/{id}` | One, as drawn; its name, description, folder, or Yorg folder (`yorg_folder_id`). |
| `PUT /networks/{id}/network` | Save it, from `version` (409 `changed`, `locked`; `fresh` for a new revision). |
| `GET /examples`, `GET /examples/{key}/files/{file}` | The examples a new network can start as (`key`, `label`, `name`, `files`), and one of an example's CSV files for Yorg. |
| `POST /examples/{key}` | A new network as an example is, with its run and sweep: `name`, `folder_id`, `yorg_folder_id`, and `tests` (the Yorg test each of its files is, by name). |
| `POST /networks/{id}/duplicate` | A copy: Piper links kept, Yorg folder not. |
| `GET /piper/{diagram}/uses` | The networks connected to a Piper diagram (not deleted), the most recently changed first: `id`, `name`, `folder`, and `parts` (the Piper parts' and lines' ids theirs were taken from: none, maybe). |
| `GET /vault/{file}/uses` | The networks with solids linked to a Vault file (not deleted), the most recently changed first: `id`, `name`, `folder`, and `solids` (their names). |
| `GET`, `POST`, `DELETE /networks/{id}/lock` | Who's editing it; start or keep editing (`force`, admins); done. |
| `GET /networks/{id}/revisions`, `/revisions/{n}`; `PATCH`, `POST .../restore` | History, named and restored as Piper's. |
| `POST /networks/move`, `/delete`, `/restore` | Several at once. |
| `GET`, `POST /folders`; `PATCH`, `DELETE /folders/{id}` | The folder tree (`name_taken`, `cycle`, `not_empty`). |
| `POST /runs` | (Analysts.) Run a network as sent (`network`, as its Properties say), with its values over time and what it's measured by (`series`, by `part.link`: `{name, t, v}`, SI, seconds from the run's start), and `anchors` (`[{part, link, start, end}]`): `{id}`, or 422 `unrunnable` or `bad_model` saying what keeps it from running. Its result has `anchors` (what each found) and `anchored` (each knob's value at its times). |
| `POST /fits` | (Analysts.) Fit `knobs` (`[{part, key, also}]`, 1 to 8 tunable settings; `also`, parts that turn with it) to what's measured and not anchored, the rest as `POST /runs`: `{id}`. Its status has `progress` (`tries`, `cost_start`, `cost`, `values`); its result is the best run, with `fit` (each knob's `start` and `value`, each compared output's `rms_start` and `rms`, `tries`, `stopped`). |
| `POST /gains` | (Analysts.) Work out an LQR's gains, for the `sequence` named, as `POST /runs` otherwise: `{id}`. Its result has `gains` (`proportional`, `integral`, `raises`, and the `position` and `reading` they were found at). |
| `GET`, `DELETE /runs/{id}` | How it's going (running, done with its result, failed and why); stop it. `?since=N`: a transient run's steps so far from N on (`live`: names, rows, count). |
| `GET /networks/{id}/history` | Its runs, the last first: how each ran (`mode`, `length`, `dt`, `rtol`), the `revision` it ran, `yorg_dataset_id` and `yorg_name` (a transient run's test), `values` (a steady run's, by `part.output`, SI), `method` (`run` or `fit`), `test_name` (its test config), `details` (`found`: `[{part, key, value, start, how}]`; `errors`: `[{name, key, rms, rms_start}]`), `ran_at`, `ran_by`, `overwrites`. |
| `GET /networks/{id}/sweeps` | Its sweeps, the last first: `number`, `name`, `kind` (`sweep`, `sensitivity`), `mode`, `length`, `revision`, `points`, `state` (`running`, `done`, `stopped`, `failed`), `message`, `elapsed`, `created_at`, `created_by`. |
| `POST /networks/{id}/sweeps` | (Analysts.) Start one: the network, series, and anchors as `POST /runs`, `name`, `kind`, `revision`, `setup` (the web app's, kept as sent), and `points` (`[{changes}]`, up to 400). |
| `GET /networks/{id}/sweeps/{number}` | One, with `setup`, `assumptions`, `warnings`, `names` (`part.output`), and `records`, a run each in the order made (`point`; `last`, `high`, `low`, `mean`, in `names`' order, SI; or `failed`; `notes`; `stopped`), from `?since=N` on; `count`, how many there are. |
| `GET /networks/{id}/sweeps/{number}/traces?output=` | That output over time in each run: `t`, and `traces` by point. |
| `POST /networks/{id}/sweeps/{number}/stop`, `DELETE` | Stop it, keeping its runs; delete it. While it's going, its starter's or an admin's (409 `sweep_going`). |
| `POST /networks/{id}/history` | (Analysts.) A run, done, kept: as sent, a new run (numbered), or `overwrite` over the last run of its mode (409 `no_last_run` if there's none). |
| `DELETE /networks/{id}/history/{number}` | A run out of its history (its Yorg test stays in Yorg). |
| `POST /script` | The FullFlow script that run runs, as the server writes it; `standalone`: one that runs without the site. |
| `GET /library` | FullFlow's own gases, liquids, and materials (`database`, from ThermoProp), the team's (`entries`), and `can_delete` (admins). |
| `POST /library`; `PATCH`, `DELETE /library/{id}` | A user-defined gas, liquid, or material (`kind`, `name`, `properties`, SI): 409 `library_name_taken`, 422 `invalid_library_entry`; deleting is admins' (403 `library_admins_delete`). |

The Yorg folder is kept by its id, which the web app finds through Yorg's API; FullFlow doesn't
read Yorg's tables.

## Design

- **Web:** `web/src/fullflow/`, under `/fullflow`. **Server:** `server/src/yjsp_server/fullflow/`,
  routes under `/api/fullflow`. No other app imports it, and it imports none: what it shares with
  Piper (the canvas's pan and zoom, routing lines, snapping, units, the editing lock and
  revisions) moves to the site, as `scale.ts` did, and Yorg's tests are read through Yorg's API,
  as Piper reads them.
- **A network** is JSON the server keeps with its revisions, as Piper keeps a drawing: its nodes
  (volumes, junctions, solids), the paths between them (flow, heat), its components with their
  settings in SI units, its boundary conditions, and its solver's settings. FullFlow itself has
  no file format (a model is Python), so the server writes a FullFlow script from a network to
  run it, as Yorg writes one from a P&ID's model, and runs only scripts it wrote.
- **Who runs simulations:** the site (`yjsp_server/simulation/`): the sandboxed runner (`runner.py`,
  `runs.py`), the catalog, the checks, and the script writer, moved out of Yorg so that Yorg (its
  system models) and FullFlow (its networks' runs) both run on it, importing neither's code.

## The editor, as planned

From Luke's drawings (December 2026):

- **Networks** are kept in folders, a file tree as Piper's diagrams are. **Duplicate** copies one:
  the copy keeps its linked Piper diagrams, and has no Yorg path (its runs go nowhere until one is
  set).
- **Piper beside it:** Import's Connect Piper opens Piper's file tree to pick a diagram; the
  diagrams connected (any number) are listed under Import. One opens on the left, split screen,
  to edit as in Piper (taking its editing lock), with its header, and on its left its inspector
  above its parts library, each with room; a Close button at its top right. FullFlow's header and
  inspector stay as they are. Piper's parts drag into FullFlow, a selection with the lines between
  them too, and FullFlow sees what each is, fills in its states and settings, and connects them.
  Each part dropped stays linked to its Piper part: a subtle blue dot at the top right of its icon.
  A change to the Piper part marks it to refresh. A change to its settings in FullFlow never
  changes Piper: its dot turns gray, and its settings offer Revert to link. The split is the
  site's, not either app's: a dragged part goes across as plain data (what it is, its settings,
  its diagram and part), so neither app imports the other.
- **The header:** Import (link a Piper diagram, which is marked when the diagram has changed since,
  to refresh; or upload a FullFlow `.py` file), Properties, Run (locked until every part is set
  up, and while anything conflicts), Display (plots, the FullFlow script), Export, and the zoom
  (− 2 cm +), in line with the rest.
- **Export:** FullFlow script; Copy diagram image; Set Yorg path (a Yorg folder tree), where a
  run's results go as a test, new or over the last; Open Yorg (the tree, at that folder, a green
  dot on the test last written).
- **Properties:** tabs for Solver, Models, and Results. Models turns domains on and off
  (thermofluids, thermosolids, electrical); turning one off grays out the parts that need it,
  each with a red dot, and asks whether to clear everything it no longer supports (with Undo).
- **The canvas:** parts and their connections; a part not fully set up has a red dot
  (underdefined); plots can sit on it. A part's menu: Copy, Paste, Cut, Duplicate, Rotate, Flip,
  Zoom to; the canvas's: Paste, Select all, Fit all.
- **The palette** (Fluid, Thermal, Electric) and **the part's panel** beside the canvas: its type
  and its settings (a pump's power, its head curve), and whether its plot shows.
- **Stratification**, for any component: one split evenly into nodes inside a dotted boundary,
  set with one line of master values; nodes connected at its boundary connect to all of them.
- **Uploading a FullFlow file** (proposed): the browser runs it in Yorg's Python sandbox (Pyodide; never on
  the server), stopping short of solving, and reads the network it built: each component, its
  settings, and the states components share, which are their connections. It lays the diagram
  out, and marks what it doesn't recognize. A file that doesn't build a FullFlow network is
  thrown away, saying why. Most uploads will be scripts people wrote by hand (like Vespula's
  model), so those are what it's tested on; a script FullFlow wrote is a network already, opened
  on the site.

## Roadmap

1. **Foundations** (done): FullFlow 5 on the server; the app's frame, for admins.
2. **The editor** (first version done; linked parts' Piper marks come with 6): networks in folders (a file tree, Duplicate), blocks by domain and place on a canvas, each typed as one of the 16 parts Yorg's catalog has, each part's
   settings from the catalog, units, saving, revisions, and the editing lock.
3. **Runs on their own** (first version done): steady and transient, from Properties; boundary
   values as constants, tables, CSV files, or Yorg channels; a steady run's values beside each
   part; a run's results as a CSV file; the script docked under the canvas. Transient results
   aren't plotted in FullFlow: they're for Yorg (split-screen with it, later).
4. **Against a test** (first version done): test configs, each part's Measured by channels, anchors
   with From/To, the red dot for anchors that hold the model too tight, measured and anchored channels
   in each run's Yorg test, History's findings with Apply, Fit… with Fitted marks, and Yorg's starting
   plots.
5. **More of FullFlow** (in progress, from Luke's M3 notes): fluid nodes that hold fluids by
   concentration, Properties' Fluids and Materials, and User-defined (done); solids and heat edges
   (done: conduction, convection by a coefficient, natural convection, or a flow correlation, radiation); Auto
   Segmentize (done); FullFlow's other
   edges (done: a pump, a gas line, a gas turbine, and a nozzle). Left for later: the polytropic pump
   (it needs the liquid's density where it leaves), the diffuser (meaningless between two volumes at
   rest), a rotor coupling a turbine to a pump (speeds are held instead), actuators (valves already
   have an opening time), and a thrust chamber, which FullFlow 6.0.1 doesn't have. A relief valve is an edge (done).
   Sequences: timers, control links, and aborts (done).
6. **Piper** (in progress, M5): Piper beside FullFlow, its parts dragged in and linked (done); a
   Piper diagram's model opened as a network (done); instruments as what parts are measured by, and
   FullFlow's mark in Piper (done); FullFlow's button in Piper, in place of its Simulation mode (done).
7. **Studies** (in progress): sweeps and sensitivities, steady and over time, with their plots beside the network in FullFlow's
   own split screen (done); Monte Carlo (next).

Later, with no date: subroutines (a group of parts used as one block), and the electrical
domain's components (FullFlow can solve circuits given the right assumptions).
