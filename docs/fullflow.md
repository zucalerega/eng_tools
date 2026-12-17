# FullFlow

FullFlow is the site's fluid network app: a team's fluid, thermal, and (later) electrical systems
drawn as networks of [FullFlow](https://github.com/saakethramoju/FullFlow)'s components and
simulated with FullFlow and ThermoProp, the Python packages it's named for. Piper draws P&IDs,
and its Simulation mode runs a P&ID as a model ([piper.md](piper.md#simulation)); FullFlow is
for the systems a P&ID can't say enough about, with every component FullFlow has, set up as
FullFlow sets it up. It's for admins while it's built (`/api/fullflow` refuses anyone else,
`fullflow_admins_only`, and the app switcher and the site's own page show it only to admins).

## Now

The editor's first version (roadmap 2). **Networks** (`/fullflow`) are in folders, as Piper's
diagrams are: New folder, New network, drag networks and folders onto a folder (or Move to),
Delete (to Deleted networks, restorable by whoever made it or an admin), and **Duplicate**, a copy
that keeps its parts' Piper links but not its Yorg folder. A network opens in the **editor**
(`/fullflow/networks/{id}`), all drawn in black: nodes are boxes (an interior node, one box; a
boundary node, a box in a box) and edges are circles two thirds as wide, each with its type's
glyph once it has one. A part's domain is in its outline: fluid plain, thermal three times as
thick, electrical with shaded corners, and a custom boundary node one thick box. The **library**
on the right is a grid of blocks, a column for each domain (Fluid, Thermal, Electric, Custom) and
a row for each place (Interior, Boundary, Edge), then, past a dotted line, **Text** and **Shape**
(a pop-up of rectangle, ellipse, triangle, line, arrow, double arrow): notes on the drawing, not
part of the network. Below it, with a space between, the **inspector**: a part's name, then its
**type**, picked from its domain's and place's (fluid interior: junction, gas junction, tank with
an ullage; fluid boundary: gas supply, outlet, tank at a fixed pressure; fluid edge: Yorg's 7 edge
parts; thermal and electrical have none yet), which decides its settings from the catalog, in the
network's units (a tank's mode is its place's, not shown); an edge's From (inlet), To (outlet), and
Reverse the flow; a custom part's own fields (name, value, unit) instead; and its description at
the bottom. With nothing selected: the network's name, description, units, and gauge or absolute
pressures. Each node has 8 points (n, ne, e, se, s, sw, w, nw), and an edge its free ends (1 or
2), shown on hover: a wire dragged from a node's point to an edge (or from an edge's free end to a
node) connects them, the edge's first connection its inlet and its second its outlet. A wire is
drawn straight, at any angle, from the node's point to the edge's middle, under its circle, with a
small arrowhead where the flow leaves the edge. A wire from a node to a node, or an edge to an
edge, isn't drawn; an edge's end is let go in the inspector (Not connected). A fluid part with no type, or an edge not connected at both ends, has a red
dot (it's kept, but can't run). The header has Piper's zoom (− 100% +) and a find box (Ctrl+F: a
part by its name or type, which the view goes to). Right-click is Piper's menu: Cut, Copy, Paste,
Duplicate; Rotate (R), Flip (F), Bring to front (]), Send to back ([); Zoom to, Fit all, Select
all; and Delete, in red. Every change is saved a moment later, as the next version; the editor
holds the network while it's open (`locked`, as Piper's editing lock).

The server reads FullFlow's version without importing it (`GET /api/fullflow/about`): only a
run's own process imports FullFlow ([yorg.md](yorg.md), System models).

### A network's JSON

```json
{"format": 1,
 "nodes": [{"id": "p1", "domain": "fluid", "role": "interior", "type": "tank", "name": "LOX tank",
            "x": 0, "y": 0, "rotation": 0, "flip": false, "settings": {"fluid": "Oxygen", "mode": "ullage"},
            "links": {}, "fields": [], "description": ""}],
 "edges": [{"id": "p2", "domain": "fluid", "type": "valve", "name": "LOX MOV", "x": 150, "y": 0, ...,
            "source": {"node": "p1", "port": "e"}, "target": null}],
 "notes": [{"id": "p3", "kind": "text", "x": 0, "y": -80, "w": 120, "h": 24, "text": "Feed system",
            "rotation": 0, "flip": false}],
 "units": {"setup": {"pressure": "psi", ...}, "gauge": true, "ambient": 101325}}
```

Close to a Yorg system model's shape (nodes, edges with a `source` and a `target`, settings in
SI, links to channels), with what the editor adds: each part's domain, a node's role (interior
or boundary), rotation and flip, a custom part's fields, a description, notes, and where an edge's
end is connected (`node`, at its point `port`). A run (roadmap 3)
makes a system model of its fluid parts, each edge's end as its node's id. A part's `type` is ""
until it's picked. A setting that isn't there is at its default. The server checks only that ids
are unique, that names are unique (FullFlow refuses a network where two components share one),
that an edge's ends are nodes of the network (or null: not connected yet), and not the same node,
and its size (`invalid_network`); the rest is kept as sent (`fullflow/schemas.py`).

### API (`/api/fullflow`, admins)

| Route | What |
|---|---|
| `GET /about` | The FullFlow version the server has. |
| `GET /networks` (`?deleted=true`), `POST /networks` | The networks, without what's drawn; a new one. |
| `GET`, `PATCH /networks/{id}` | One, as drawn; its name, description, folder, or Yorg folder (`yorg_folder_id`). |
| `PUT /networks/{id}/network` | Save it, from `version` (409 `changed`, `locked`; `fresh` for a new revision). |
| `POST /networks/{id}/duplicate` | A copy: Piper links kept, Yorg folder not. |
| `GET`, `POST`, `DELETE /networks/{id}/lock` | Who's editing it; start or keep editing (`force`, admins); done. |
| `GET /networks/{id}/revisions`, `/revisions/{n}`; `PATCH`, `POST .../restore` | History, named and restored as Piper's. |
| `POST /networks/move`, `/delete`, `/restore` | Several at once. |
| `GET`, `POST /folders`; `PATCH`, `DELETE /folders/{id}` | The folder tree (`name_taken`, `cycle`, `not_empty`). |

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
  `runs.py`), the catalog, the checks, and the script writer, moved out of Yorg so that Yorg (Piper's
  runs against a test) and FullFlow (its networks' runs) both run on it, importing neither's code.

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
2. **The editor** (first version done; linked parts' Piper marks come with 6): networks in folders (a file tree, Duplicate), blocks by domain and place on a canvas, each typed as one of the 12 parts Yorg's catalog has, each part's
   settings from the catalog, units, saving, revisions, and the editing lock.
3. **Runs on their own:** steady and transient, boundary conditions typed in (constants or
   timed), results plotted, the script to read and download.
4. **Against a test:** linked channels, compared, fitted, and anchored, as Piper's Simulation
   mode does now.
5. **More of FullFlow:** pumps and turbines with their maps, heat transfer and walls, a thrust
   chamber and nozzle, relief valves, actuators, and controllers.
6. **Piper:** Piper beside FullFlow, its parts dragged in and linked; a Piper diagram's model
   opened as a network; Piper's Simulation mode on FullFlow's API.
7. **Studies:** sweeps, Monte Carlo, linearization, runs side by side.

Later, with no date: subroutines (a group of parts used as one block), and the electrical
domain's components (FullFlow can solve circuits given the right assumptions).
