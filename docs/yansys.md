# Yansys design

Yansys is finite element analysis of Vault's parts, in the browser: stress, displacement, frequencies, and buckling, with
the material cards, the load cases, the requirements, the hand calculations, and the review that goes with them, kept
together. It's modeled on Ansys Mechanical's outline (part, material, mesh, supports, loads, results), for a team whose
members have a term to learn it. It's one of the site's apps, and shares the server, the database, sign-in, and the web
app's frame with the others, and nothing else ([design.md](design.md)): its own tables (`yansys_*`), API
(`/api/yansys`), and pages (`/yansys`). Its code is `server/src/yjsp_server/yansys`, `web/src/yansys`, and
`web/kernels`.

It's for admins while it's built (`analyses.may_use`, `mayUseYansys`): 403 `yansys_admins_only` for anyone else.

## Where it runs

**Everything heavy runs in the browser**: reading the part, meshing, solving, drawing, and making slides. The server
keeps analyses and the numbers they came to. The site's server is a small VM that also holds the team's CAD, so a solve
there would compete with check-ins, and would need a queue; a laptop has more memory and faster cores, and the wait is
nobody else's. Solving on the server, for a model too big for a laptop, is on the roadmap: the deck is plain CalculiX
input, so a native `ccx` runs the same one.

## The kernels

- **CalculiX 2.21** (GPL-2.0-or-later) solves: linear static, frequencies, and linear buckling, with SPOOLES for the
  equations and ARPACK for the modes. It was picked over writing a solver because its elements and its results have been
  checked by others for decades, and people can run the same deck outside the site.
- **TetGen 1.6.0** (AGPL-3.0) fills the part with tetrahedra. Yansys's own code (`web/kernels/mesher`) remeshes its
  surface first, takes small faces out of it, and sweeps the parts that can be.
- Both are compiled to WebAssembly and committed as built (`web/src/yansys/kernels`: 6.3 MB and 0.6 MB), as building them
  takes an hour's tools ([web/kernels/README.md](https://github.com/zucalerega/eng_tools/blob/main/web/kernels/README.md)).
- **CalculiX is 64-bit** (WebAssembly's memory64), because 32-bit WebAssembly stops at 4 GB, which a model of about
  100,000 nodes takes. That needs Chrome or Edge 133, or Firefox 134; Safari doesn't have it, so `canSolve()` asks the
  browser, and the page says so there. Analyses still open, with their kept numbers.
- **One thread.** WebAssembly's threads need the whole page to be cross-origin isolated, which would break what the site
  embeds.
- Each mesh and each solve is a worker of its own (`fea/run.ts`), ended when it's done or stopped, which gives its memory
  back.

## A solve

1. **The part** is Vault's model of it, the one Caliper shows: triangles, in runs that are its CAD faces, handed over by
   `App.tsx` as plain data (`vaultLink.shape`). It's as fine as SolidWorks's display quality, or as the STEP reader
   makes it, so a curved face is a polygon to that tolerance.
2. **Meshing** (below). Elements are second-order unless first-order ones are asked for, which are far too stiff in
   bending. Their sides follow the part: each middle node on the outside is put on its face (`curve`), or a rod 16
   elements around would be a 16-sided bar, 5% less stiff than the rod. Each boundary triangle keeps its
   face, so loads and supports stay on faces, not nodes. Where the remeshed surface can't be filled, TetGen gets CAD's
   own triangles, and the page warns that the elements are poorer.
3. **The deck** (`fea/deck.ts`) is CalculiX's input in mm, N, MPa, and tonnes. Loads are worked out here as forces on
   nodes, integrated over the faces' triangles, so the total is what was typed; a bearing load presses the half of the
   hole it pushes on, as a cosine, with its resultant made exact. Supports that share nodes are combined into
   independent rules, and refused where they contradict each other. A part that's loose is refused before it's solved,
   saying which way it can move, since a loose part otherwise comes back as a nonsense answer or none. An elastic
   support is a spring at each node, a remote displacement ties its faces to a point by equations, and a distributed
   mass is a mass at each node. A compression only support is solved again (`run.ts`), letting go of the nodes it would
   have to pull and taking back the ones that have come down on it, until none change.
4. **Results** (`fea/results.ts`) are read into arrays for drawing, and summed up as measures (`MEASURES`): the numbers
   requirements check and `result()` reads. "Away from supports" leaves out every element touching a support, as the
   stress at a fixed edge grows without end as the mesh gets finer. Those elements shrink as the mesh does, so near a
   fixed edge this measure can drift too: on the seed's bracket it's 150 to 183 MPa, by how fine its holes are, where the
   stress 4 mm away stays at 122.
5. **Check mesh convergence** solves again with finer elements and says how far the stress and the displacement moved,
   with a warning over 5%.

`web/tests/yansys-fea.test.ts` runs the committed kernels against theory: a cantilever's deflection, first frequency,
and Euler load; uniform tension; thermal growth and restrained thermal stress; an enforced displacement; Lamé's hoop
stress in a pressurized tube; a spinning bar's ρω²L²/2; a beam turned by its end; a mass on a beam's tip; and a block on
an elastic foundation. Every kind of element is checked against beam theory, and defeaturing against the part drawn
without the feature. `yansys-examples.test.ts` solves the seed's three analyses against their own hand
calculations: Euler's load within 5% (it comes to 1%), and the pressure's push on a closed end within 2%. Every load type's nodal forces are checked to add up to what was asked for.

## Meshing

`web/kernels/mesher`, asked by `fea/kernels.ts` and answered as one mixed mesh (`fea/mesh.ts`). Names on the page are
Ansys Meshing's.

- **Sizes** (`sizing.h`): the part's, less on faces, edges, and spheres given their own, where the surface curves, and
  where a ray through the part finds its other side close. No size grows faster than the growth rate from the next.
- **Remeshing** (`remesh.h`): CAD's triangles are long and thin, so edges are split, collapsed, flipped, and smoothed to
  those sizes, never across an edge between faces. A curved edge keeps as many pieces as its faces' size asks for, as
  their middles are put on the curve. TetGen then fills the surface; where it can't, it gets CAD's own triangles, and
  the page warns that the elements are poorer.
- **Defeaturing** (`defeature.h`): a face taken out is closed over by carrying its flat neighbors on until they meet,
  or else by a patch over the hole it leaves. One that can't be closed is an error, never a hole.
- **Sweeps** (`sweep.h`): a part whose section is the same all the way between two flat faces has that section meshed,
  in quadrilaterals, triangles, or both, and carried along. Hex20 and Wedge15 (C3D20, C3D15).
- **Quality** (`qualityOf`): element quality, aspect ratio, Jacobian ratio, and skewness, after Ansys's definitions.

## Materials

A card has room-temperature numbers, no tables. Its stress-strain graph (`curves.ts`) is worked out from them:
ε = σ/E + 0.002(σ/S_y)^n, with n putting the ultimate strength at the elongation at break. That's MMPDS's use of
Ramberg-Osgood, except that total elongation stands in for uniform elongation, which overstates the strain at ultimate.
The page says it's an approximation, and no solve uses it past its slope.

## The model

An analysis is one JSON model (`web/src/yansys/model.ts`), saved whole. The server checks only what it relies on
(`schemas.py`: its lists, each item's id, that load cases apply loads there are) and keeps the rest as sent, so a new
field needs no server release.

- **Every number is kept as it was typed** ("5 kN", "=1.5*MEOP") and worked out by `calc/book.ts`, so units and formulas
  survive, and changing SI to US changes no value.
- **Staleness.** Each load case has a key: a hash of everything its solve takes, worked out (`resolve.ts`). A result is
  kept with the key it was solved at, and counts only while the two are the same. So a changed card, sheet, load, or part
  version makes exactly the results it affects stale, and undoing the change makes them good again. A stale result is
  shown, marked, and never satisfies a requirement.
- **Faces** are kept as a number, an area, and a middle (`FaceRef`). A move to the part's next version finds each again
  by its area and place, and drops those it can't, saying so (`rematch`).

## Sheets

A sheet is a grid of cells: a quantity, words, or a formula. Units are part of the arithmetic (`calc/units.ts`), so a
formula that mixes them up is an error. Cells are worked out as they're asked for, and circles are found, including one
that goes through a load case's own result. `calc/typeset.ts` writes a named formula out in symbols and then in numbers,
once, for the page (MathML), the report, and the slides (PowerPoint's own equations).

## Slides

`web/src/yansys/slides` makes a .pptx in the browser, without a library: `template.ts` reads a template, `review.ts`
says what's on each slide, `deck.ts` lays it out and writes it, and `omml.ts` writes equations.

- **The template** is any .pptx or .potx in the team's style, set by an admin. The browser takes out its slides, notes,
  comments, authors, and macros, and sends only the master, layouts, theme, fonts, and their images; the server refuses
  one that has slides or macros (422 `invalid_template`). It's kept in the database (`yansys_slide_templates`, one row,
  up to 20 MB), so backups have it, and never in the repository. Without one, slides are plain.
- **Everything's PowerPoint's own**: placeholders, tables, legends, and equations, so a review is finished in
  PowerPoint. Only the pictures of the part are pictures.
- **It says what's wrong**: unmet requirements, load cases not solved, meshes not checked, typical material values,
  and loads nobody said the source of, on the case they're about and again under Open Points.

## On the server

- `yansys_analyses`, and `yansys_revisions`: each save moves the analysis's version, and takes the version it was changed
  from (409 `changed`, so nobody's work is overwritten). One person's saves within 30 minutes are one revision; a named
  or restored one is left as it is.
- `yansys_results`: each load case's last numbers, with the key they were solved at.
- `yansys_materials`, and `yansys_material_revisions`: the team's cards, in SI, each with its history. A deleted card is
  hidden, and analyses of it keep it. The materials Yansys comes with are in `materials.py`, and don't change.
- `yansys_slide_templates`: the template.
- Deleting an analysis is restorable, by whoever made it or an admin (403 `not_yours`).

## API

All under `/api/yansys`, and all for whoever may use Yansys.

| Request | What |
|---|---|
| `GET, POST /analyses` | the list (`?deleted=true`: the deleted ones), and a new one |
| `GET, PATCH, DELETE /analyses/{id}` | one with its model and results; its name; delete it |
| `POST /analyses/{id}/restore`, `/duplicate` | bring it back; copy it |
| `PUT /analyses/{id}/model` | save its model, from `version` |
| `PUT /analyses/{id}/results/{case}` | what a load case came to |
| `GET /analyses/{id}/revisions`, `GET, PATCH .../{number}`, `POST .../{number}/restore` | its history |
| `GET, POST /materials`, `PATCH, DELETE /materials/{id}`, `GET /materials/{id}/revisions` | the materials |
| `GET, PUT, DELETE /template`, `GET /template/file` | the slides' template (changing it: admins) |

## Limits, and why

- **Linear, one solid, no contact.** That covers brackets, bodies, plates, and fittings, which is most of what the team
  sizes. Plasticity and contact need load steps, convergence controls, and someone who knows when not to believe them.
- **Results are the browser's word.** The server keeps the numbers a page sends, as it can't solve them again. Everyone
  who may write one is trusted, and a result says who solved it, when, and with what.
- **The whole stress field isn't kept**, only the measures: it's tens of MB, and a solve gives it back. So a load case
  has a picture only once it's been solved since the page opened.
- **Buckling** is linear, so it's an upper bound.

## Roadmap

1. Opening it to everyone, once the team has checked it against an analysis it trusts, and against a test.
2. Importing requirements from a spreadsheet, with how each is verified (inspection, analysis, test).
3. Keeping a load case's picture with its result, for reports and slides without solving again.
4. Bolted joints: a sheet to start from, with preload, separation, and the pressure's end load; then bolts in the model.
5. Solving on the server, natively, for models too big for a browser, and for Safari.
6. Plasticity, then contact, then assemblies; heat transfer. Bolt pretension, line loads, and loads and supports on
   edges and corners.
7. "Away from supports" by a distance someone sets, so it doesn't depend on the mesh.
8. Links from a Buildflow component to its analysis.
