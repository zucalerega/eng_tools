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
(`/fullflow/networks/{id}`): the canvas, with nodes as circles and components (edges) as boxes,
each with its kind's glyph, colored by what flows (liquid blue, gas teal); the **parts library**
on the right (Fluid: Yorg's catalog's 12 parts; Thermal and Electrical empty for now), and the
**inspector** under it (a part's name, an edge's nodes and Reverse the flow, and its settings from
the catalog in the network's units; with nothing selected, the network's name, description,
units, and gauge or absolute pressures). Parts are dragged from the library (or clicked into the
view's middle), moved on the grid, and an edge's inlet (left) and outlet (right) are dragged to
its nodes. An edge not connected at both ends has a red dot (it's kept, but can't run). Right-click:
Cut, Copy, Paste, Duplicate, Zoom to, Fit all, Select all, Delete; the same keys as Piper's, with
undo and redo. The zoom (− 100% +) is in the header. Every change is saved a moment later, as the
next version; the editor holds the network while it's open (`locked`, as Piper's editing lock).

The server reads FullFlow's version without importing it (`GET /api/fullflow/about`): only a
run's own process imports FullFlow ([yorg.md](yorg.md), System models).

### A network's JSON

```json
{"format": 1,
 "nodes": [{"id": "p1", "type": "tank", "name": "LOX tank", "x": 0, "y": 0, "settings": {"fluid": "Oxygen"}, "links": {}}],
 "edges": [{"id": "p2", "type": "valve", "name": "LOX MOV", "x": 150, "y": 0, "settings": {}, "links": {},
            "source": "p1", "target": null}],
 "units": {"setup": {"pressure": "psi", ...}, "gauge": true, "ambient": 101325}}
```

The shape of a Yorg system model (nodes, edges with `source` and `target`, settings in SI, links
to channels), so a network runs as it is. A setting that isn't there is at its default. The server
checks only that ids are unique, that names are unique (FullFlow refuses a network where two
components share one), that an edge's ends are nodes of the network (or null: not connected yet),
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
- **Who runs simulations:** the plan is that FullFlow becomes their home. The sandboxed runner
  (`yorg/system/runner.py`, `runs.py`) moves to the site, the catalog and script writer to
  FullFlow, and Piper's Simulation mode becomes FullFlow's client, as it's Yorg's now.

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
2. **The editor** (first version done; linked parts' Piper marks come with 6): networks in folders (a file tree, Duplicate), nodes and paths on a canvas, the 12 parts Yorg's catalog has, each part's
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
