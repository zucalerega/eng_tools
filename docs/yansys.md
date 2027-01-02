# Yansys design

Yansys is finite element analysis of Vault's parts, in the browser: stress, displacement, frequencies, and buckling, with
the material cards, the load cases, the requirements, the hand calculations, and the review that goes with them, kept
together. It's modeled on Ansys Mechanical's outline (part, material, mesh, supports, loads, results), for a team whose
members have a term to learn it. It's one of the site's apps, and shares the server, the database, sign-in, and the web
app's frame with the others, and nothing else ([design.md](design.md)): its own tables (`yansys_*`), API
(`/api/yansys`), and pages (`/yansys`). Its code is `server/src/yjsp_server/yansys`, `web/src/yansys`, and
`web/kernels`.

Anyone on the team uses it. Until the team has checked it against an analysis it trusts and a test, its list, its editor,
its report, and its help say it's experimental (`UNPROVEN`, in `People.tsx`).

## Who sees and changes an analysis

`yansys/access.py` has the rules, and every route goes through it:

| | Admins | Leads of its part's folder in Vault | Whoever made it | People added to it | Anyone else who sees the part |
|---|---|---|---|---|---|
| See it, its history, and its results; duplicate it | yes | yes | yes | yes | yes |
| Change it: its model, name, results, and revisions | yes | yes | yes | yes | no |
| Add people, and take them off | yes | yes | yes | themselves off | no |
| Delete and restore it | yes | no | yes | no | no |

- **Seeing it takes seeing its part in Vault, now.** An analysis says where a part is held, its loads, and how near it is
  to breaking, and the part's own folder says who should know. Someone who can't see the part gets a 404, as for a file,
  even if they made the analysis or were added to it; one with no part yet is everyone's to see. A revision of another
  part, one they can't see, is a 404 too. Nobody can put an analysis on a part they can't see (403 `cant_see_part`), or
  add someone who can't see it (409 `cant_see_part`).
- **What someone may do with a part is Vault's to say**, and no app imports another, so `app.py` hands Yansys
  `vault.file_roles` (`app.state.part_roles`).
- **Someone who only reads it can still solve it**, in their own browser: the page keeps what it came to until it's
  closed, and sends the server nothing. Its fields are locked (`ReadOnly` and `Editing`, in `fields.tsx`), and the
  server refuses a change in any case (403 `not_an_editor`).
- **The materials' cards are admins' to change** (403 `admin_only`), as one card's numbers are in everyone's analyses.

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
without the feature. `yansys-examples.test.ts` solves the seed's four analyses against their own hand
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

## A piece of a symmetric part

`model.symmetry` is a half or a sector; `solvedOf` (`resolve.ts`) gives the piece it leaves, and everything from the mesh
on is of that.

- **Cutting** (`fea/cut.ts`) is of CAD's triangles, before meshing. The part's faces keep their numbers, so loads and
  supports are still of the whole part, and a cut's own faces come after them.
- **The problem** (`fea/symmetry.ts`): each cut is held along its normal and free in its plane, with no turning to hold, as
  solid elements have none. A load that's on both sides is the piece's share, by area, of what was typed; a bearing load's
  or a moment's spread is worked out over the whole part first.
- **What's refused, and what's only said.** A load or support that crosses a cut has to mirror across it, and is refused
  where it doesn't. One that's wholly to one side can be one of several alike (a bolt's hole each), so it's solved as if it
  were, and said (`assumedOf`) in the load case, the report, and the slides. So is a part that isn't the same on both sides.
- **Mirror symmetry, not cyclic.** Cyclic (blades, a spiral) ties one cut's nodes to the other's, which the mesher would have
  to match. Modal and buckling load cases are refused, as half of a symmetric part has only its symmetric shapes.
- **The section view** (`fea/section.ts`) is apart from this: it cuts what's drawn, and each corner it makes is between two
  nodes, so a result there is between theirs. It's the page's own, and isn't saved.

## Materials

A card has each property at 20 °C, and may have a table of it by temperature and a source of its own. All of it is in the
card's `properties`: `tables` (`{property: [[K, value], ...]}`) and `sources`, which are additions, so older cards are
as they were.

- **Between rows it's a straight line, and outside them it isn't known.** A strength that falls off a cliff past the
  last test is why nothing's extrapolated: a stiffness or an expansion that isn't known stops the solve, and a strength
  leaves its safety factor blank, with a warning.
- **A thermal condition is one temperature for the whole part**, so `materialAt` (`cards.ts`) works the properties out
  there, and CalculiX is given plain numbers. That's exact for a linear solve, and makes a result's key take only what's
  used: adding a table to a card makes no result at 20 °C old.
- **Expansion tables are means from 20 °C**, as handbooks and NIST give them. From another reference temperature, the
  coefficient is the difference of the two strains, over the length at the reference (`expansionOver`).
- **A property without a table is taken as at 20 °C**, and more than 30 K from it the load case says which were.
- **A new value on a card scales its table**, as a handbook's percentages of room temperature would, and says so in the
  source (`withValue`). Yield and ultimate scaled apart can cross, so a scaled yield is held to the ultimate when the
  card's saved (`heldToUltimate`). A value with no table loses its source, which it isn't from any more.
- **An analysis's own value for a property drops the card's table of it**: what someone typed is good at every
  temperature, and isn't the source's.

### Where Yansys's own cards are from

`library.json` has 13 materials, and every property in it has a `source`: the table or figure, and its page, or "Not
checked against a source".

- **MIL-HDBK-5G** (1 November 1994, [volume 1](https://archive.org/details/DTIC_ADA295150) and
  [volume 2](https://archive.org/details/DTIC_ADA322636)) has the strengths, the stiffness, and the
  properties from room temperature up. Strengths are its A-basis design minimums, or S-basis where it has no A, for the
  product and thicknesses the card names, and the lowest of the directions it gives. MMPDS replaced it in 2003, and isn't
  free, so a flight part's numbers are to be checked there.
- **[NIST's Cryogenic Material Properties](https://trc.nist.gov/cryogenics/materials/materialproperties.htm)** has the
  expansion, conductivity, and specific heat below room temperature, and 304's and 316's stiffness. Tables are NIST's
  fits, worked out at each temperature; the source gives how far a fit is from its data.
- **Strength by temperature** is the room temperature minimum times the handbook's percentage, after half an hour at
  temperature. Longer is weaker: 6061-T6 and 7075-T6 lose much more in 10 hours above 150 °C.
- **The handbook's percentages are graphs**, so they were read off scans of its pages: each graph was straightened on its
  own gridlines, its line followed, and the values drawn back over the page and looked at, every table. That's good to
  about 1 point in 100. `test_the_library_is_what_its_sources_say` holds them to readings made separately, by eye.
- **The handbook's coldest stiffness is at −320 °F**, its liquid nitrogen, and is kept at 77 K: −195.56 °C would leave
  −196 °C just outside the table.
- **Where the two sources overlap they were compared.** 6061's expansion and conductivity, and titanium's expansion,
  agree within about 2%, and 304's stiffness within 0.3%. They don't for 718's conductivity (17% apart at 20 °C) or
  6061's specific heat (8%), and those sources say so.
- **Not checked:** all of Steel A36 and Brass 360; 316's strengths, elongation, Poisson's ratio, and density; and C110's
  apart from its thermal properties, which are NIST's for oxygen-free copper. Neither source has them.

A card's stress-strain graph (`curves.ts`) is worked out from it:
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
- **Suppression and outline actions.** Mesh controls, supports, and loads can carry `suppressed: true`, disabling them
  during meshing, solving, and 3D overlays without deleting them; unsuppressing clears the flag so previous results
  become fresh again. The outline's right-click menu (`ContextMenu.tsx`) mirrors Piper's and FullFlow's (Copy, Paste,
  Duplicate, Suppress/Unsuppress, and red Delete, plus shortcuts); view-only users see only Copy. Pasted or duplicated
  loads aren't added to existing load cases automatically. Suppressed items are listed in the Report and slides.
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
- **It says what's wrong**: unmet requirements, load cases not solved, meshes not checked, materials that are Yansys's own cards,
  and loads nobody said the source of, on the case they're about and again under Open Points.

## On the server

- `yansys_analyses`, and `yansys_revisions`: each save moves the analysis's version, and takes the version it was changed
  from (409 `changed`, so nobody's work is overwritten). One person's saves within 30 minutes are one revision; a named
  or restored one is left as it is.
- `yansys_results`: each load case's last numbers, with the key they were solved at.
- `yansys_materials`, and `yansys_material_revisions`: the team's cards, in SI, each with its history. A deleted card is
  hidden, and analyses of it keep it. The materials Yansys comes with are in `library.json`, and don't change.
- `yansys_slide_templates`: the template.
- `yansys_editors`: the people added to each analysis, and by whom.
- Deleting an analysis is restorable (403 `not_yours`).

## API

All under `/api/yansys`, for anyone signed in, each answering by the rules above. An analysis says what you may do with
it: `can_edit`, `can_share`, `can_delete`.

| Request | What |
|---|---|
| `GET, POST /analyses` | the list (`?deleted=true`: the deleted ones), and a new one |
| `GET, PATCH, DELETE /analyses/{id}` | one with its model and results; its name; delete it |
| `POST /analyses/{id}/restore`, `/duplicate` | bring it back; copy it |
| `PUT, DELETE /analyses/{id}/editors/{user}` | add someone to it; take them off |
| `PUT /analyses/{id}/model` | save its model, from `version` |
| `PUT /analyses/{id}/results/{case}` | what a load case came to |
| `GET /analyses/{id}/revisions`, `GET, PATCH .../{number}`, `POST .../{number}/restore` | its history |
| `GET, POST /materials`, `PATCH, DELETE /materials/{id}`, `GET /materials/{id}/revisions` | the materials (changing them: admins) |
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

1. Checking it against an analysis the team trusts, and against a test, and then not calling it experimental.
2. Importing requirements from a spreadsheet, with how each is verified (inspection, analysis, test).
3. Keeping a load case's picture with its result, for reports and slides without solving again.
4. Bolted joints: a sheet to start from, with preload, separation, and the pressure's end load; then bolts in the model.
5. Solving on the server, natively, for models too big for a browser, and for Safari.
6. Plasticity, then contact, then assemblies; heat transfer. Bolt pretension, line loads, and loads and supports on
   edges and corners.
7. "Away from supports" by a distance someone sets, so it doesn't depend on the mesh.
8. Links from a Buildflow component to its analysis.
9. Sources for the values of Yansys's own cards that have none, and MMPDS's current minimums, if the team gets it.
