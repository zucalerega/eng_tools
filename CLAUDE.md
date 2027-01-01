# YJSP: agent guide

YJSP is a college rocketry team's site for its engineering tools: four apps on one
server. **Vault** is CAD version control (check-out/check-in, version history, folder
permissions) for the team's SolidWorks and STEP files; it replaces Kenesto. **Yorg**
plots the team's test data. **Piper** draws the team's fluid systems as P&IDs (and reads
Yorg's tests on them). **Buildflow** is each program's bill of design: its components, on the
vehicle, through design, build, test, and launch. **FullFlow**, a fifth, for admins while it's built, will draw and
simulate fluid networks with the FullFlow package (docs/fullflow.md). **Yansys**, a sixth, experimental until it's checked against a test, analyzes Vault's parts (finite elements, solved in the browser; docs/yansys.md). The team trusts them with flight-hardware designs and test
results, so correctness and not losing data come before speed. README.md is the user
guide, and docs/troubleshooting.md says what goes wrong and what every error means; the
site's help page (/help) shows both, for anyone, and Claude, in the web app's Help, reads
them. docs/design.md has the site's design (architecture, sign-in, the web app's frame,
the help and Claude, API conventions, the names from before YJSP); docs/vault.md,
docs/yorg.md, docs/piper.md, docs/buildflow.md, docs/fullflow.md, and docs/yansys.md have each app's design, API, and roadmap. Read the design
before changing
behavior.

The apps share the server, the database, sign-in and accounts, and the web app's
frame, and nothing else. No app imports another, and the site's own code imports none,
except where it puts them together (`app.py`, `migrations/env.py`, `App.tsx`, `main.tsx`)
and where accounts change (`people.py` tells Vault). Keep it that way: something more than
one app needs belongs to the site (as `diagram/` does, a diagram's geometry, routing, hops, units, and view, and as `pathTree.ts`, `FolderBrowser.tsx`, `FolderDialogs.tsx`, `zip.ts`,
`packed.ts`, `scale.ts`, and `FolderPath` do). Piper reads Yorg's tests only through Yorg's
API, as a client would (docs/piper.md).

## Layout

| Path | What |
|---|---|
| `server/` | Python 3.13 FastAPI server, the `yjsp_server` package. The site at its top level: `app.py` puts it together, `auth.py` accounts and tokens, `people.py` managing accounts and the whitelist, `config.py` the `YJSP_*` settings, `help.py` the help (the docs as a page, as Markdown, and as what Claude reads), `assistant.py` Claude in Help (its budgets, limits, and prompt), `feedback.py` bug reports and feature requests (Claude's look at each, and the owner's approval, which starts a Claude Code routine), `demo/` the demo, at /demo (its guest and its guard; `seed.py`, `yjsp-demo seed`, its made-up data, through the API; `data.py` its tests; `diagrams/` its P&IDs, Piper's examples; `files/` its CAD: SparkFun's servo, and four made-up parts; `analyses/` those parts' analyses in Yansys), `deals/` deals on eBay for what the team wants (`wants.py` what's wanted, as each app's own `wants.py` says it, handed over by `app.py`; `ebay.py` eBay's Browse API; `rank.py` how well a listing fits; `finder.py` the daily search, Claude's say, and keeping deals current, as eBay's terms ask), `api/` sign-in, people, downloads, the help's pages, Claude's, the requests', and the deals' routes, passing /demo on to the demo (`demo.py`), and serving the web app. `vault/`: Vault. Start at `vault.py` (every vault operation, no HTTP); `access.py`: folder tree and permissions; `paths.py`: path rules; `caliper.py`: the 3D models' mesh format; `solidworks.py`: reading the 3D view SolidWorks saves in its files; `api.py`: its routes. `yorg/`: Yorg, the test data app (its tables, reading CSV files into arrays, rules, and routes under `/api/yorg`; `yorg/system/` runs Piper's system models against a test, on the site's runner). `simulation/`: running system models with FullFlow, any app's (`catalog.py` the parts, `spec.py` checking a model, `script.py` its FullFlow script, `runs.py` and `runner.py` each run's own process, `standalone.py` a script that runs without the site, `fit.py` tuning, `controls.py` what moves valves as a run goes, `gains.py` an LQR's gains, `sweeps.py` a run made again at each of a sweep's points). `piper/`: Piper, the P&IDs (`diagrams.py` its rules: saving, revisions, who's editing, deleting; `releases.py` releasing a revision to its approvers; `schemes.py` the team's color schemes; `schemas.py` what the server checks of a drawing; routes under `/api/piper`). `buildflow/`: Buildflow, the bills of design (`programs.py` a program's layout, admins'; `progress.py` its components' progress, links, people, and what each needs first, anyone's; `reviews.py` design reviews held for several components at once, anyone's; `bom.py` each program's bill of materials, read in from the team's spreadsheets, anyone's; `templates.py` what a new program starts from; `shop.py` the shop: parts queued to be machined, machines, and who's trained on each; routes under `/api/buildflow`). `fullflow/`: FullFlow, the fluid networks, for admins while it's built (`networks.py` its rules: saving, revisions, who's editing, duplicating, deleting; `folders.py` its folders; `library.py` FullFlow's own and the team's gases, liquids, and materials; `schemas.py` what the server checks of a network; `runs.py` running one, and its script, on the site's runner; `sequences.py` checking what moves its valves; `assumptions.py` what a run takes for granted, listed for whoever reads it; `history.py` its runs, as kept; `sweeps.py` its sweeps; `examples.py` the examples a new network can start as, kept in `examples/`; routes under `/api/fullflow`). `yansys/`: Yansys, analyses of parts (`access.py` who sees and changes one; `analyses.py` its rules: saving, revisions, results, the people added, deleting; `materials.py` the material cards, and `library.json` the ones it comes with, each property with its source; `templates.py` the slides' template; `schemas.py` what the server checks of a model; routes under `/api/yansys`). |
| `client/` | Vault's clients, in C#. `Vault.Client`: workspace library (netstandard2.0 for the SolidWorks add-in, net10.0 for the rest). `Vault.Cli`: the `vault` command. `Vault.SolidWorks`: the SolidWorks 2026 add-in, which runs in 2025 too (net48, COM; see its README). `Vault.SolidWorks.Open`: `vault-open.exe`, which follows the web app's links into the add-in. `Vault.Setup`: `Vault-Setup.exe`, the add-in's installer, which carries the add-in's build inside it. Tests run against the real server. |
| `web/` | TypeScript and React, built with Vite into `web/dist`, which the server serves (`api/web.py`). The frame at the top of `src`: `App.tsx` (the top bar, the app switcher, the demo's banner), `split.ts` and `SplitFrame.tsx` (two apps side by side: what they share, as plain data, and the frame with its divider), `piperLink.ts` and `vaultLink.ts` (Piper's P&IDs and Vault's files as FullFlow takes them, as plain data, handed over by App.tsx), `fullflowLink.ts` (FullFlow's button in Piper's bar, handed over the same way), `session.ts` (who's signed in, and whether it's the demo), `root.ts` (where the site is: `/demo` for the demo), `api.ts` (requests, and the site's API), `help.tsx` and `chat.ts` (Help: the panel, and the conversation with Claude), `feedback.tsx` (Help's requests tab, and Admin > Requests), `markdown.tsx` (Markdown, shown), `deals.tsx` (the deals: the home page's cards, and Admin > Deals), `diagram/` (what a diagram's canvas needs, Piper's and FullFlow's: `geometry.ts` its grid, frames, and boxes, `route.ts` routing lines, `hops.ts` lines hopping where they cross, `units.ts` units and unit setups, `UnitMenu.tsx` the unit menu, `view.ts` zooming and framing). `vault/`: Vault's pages (`index.tsx`), and `store.ts`, the vault index, kept current through the sync feed while a Vault page is open; `vault/caliper/`: Caliper, the 3D viewer (three.js; `viewer.ts` draws, `geometry.ts` measures, `solid.ts` weighs a file for FullFlow, handed over by `vault/linking.ts`; `Beside.tsx` Caliper beside another app, `TakePanel.tsx` taking a measurement for its field, and `space.ts` the space inside the faces picked). `yorg/`: Yorg's pages and its canvas plots (`samples.ts` decides what's drawn; `Beside.tsx` Yorg's workspace beside another app, in the split frame). `piper/`: Piper's pages and its editor (`drawing.ts` a drawing's JSON, `library/` the parts, `edit.ts` every change to a drawing, `Canvas.tsx` the pointer, `vsdx.ts` reading a Visio drawing and `visio.ts` making a diagram of it, `pdf.ts` the PDF export, `sim/model.ts` the P&ID as a model, `sim/examples.ts` the examples; `linking.tsx` that model as FullFlow takes it, and `fullflowUses.tsx` the parts FullFlow networks use, marked). `buildflow/`: Buildflow's pages (`Program.tsx` a program's bill of design, `Panel.tsx` a component beside it, `Plan.tsx` its build plan and `planning.ts` what it works out, `Bom.tsx` its BOM, `billOfMaterials.ts` reading one's columns and `sheets.ts` its spreadsheet, `Review.tsx` a design review, `Layout.tsx` laying a program out, `vehicle.ts` the vehicle drawn and where each component is, `links.ts` links to the other apps' pages, `Shop.tsx` the shop's queue, who's trained, and machines). `fullflow/`: FullFlow's pages, for admins while it's built (`index.tsx` its mark and routes; `Networks.tsx` the networks in folders; `NewNetwork.tsx` a new one, empty or an example; `network.ts` a network's JSON and every change to one; `Editor.tsx` the editor, saving and the editing lock; `Canvas.tsx` the pointer; `shapes.ts` where parts and their 8 points are; `icons.tsx` how they look; `Library.tsx` the blocks, text, and shapes; `Inspector.tsx` a part's type and settings; `FluidNode.tsx` a fluid node's values and what it holds, and `fluids.ts` the fluids and materials there are; `UserDefined.tsx` the User-defined page; `solids.ts` the solids and heat edges, and `SolidPanel.tsx` their fields; `segments.ts` Auto Segmentize, a node cut into segments as it's drawn and run, and `SegmentsPanel.tsx` its fields; `sequences.ts` the sequences, what moves its valves, and every change to them, `SequenceLayer.tsx` them drawn on the network, and `SequencePanel.tsx` their fields; `supers.ts` the supernodes, what's drawn in each and connected across, and every change to them, and `SuperLayer.tsx` them drawn; `Switch.tsx` the gold switch; `CommitField.tsx` a field that's set on Enter; `Boundary.tsx` a boundary value's field (a constant, rows, a CSV file, a Yorg channel) and `inputs.ts` what a run's sent of them; `Properties.tsx` how it runs, in tabs; `Studies.tsx` the Studies menu (Fit to Data, Tests, Sweeps); `sweeps.ts` what can be swept, what each of a sweep's runs changes, and reading what came of them, `SweepDialog.tsx` setting one up, `SweepViewer.tsx` its plots beside the network, and `SweepPlots.tsx` the plots themselves; `runs.ts` runs, their results, and keeping them; `RunMenus.tsx` Run's dropdown, History, and the Yorg path; `ScriptDock.tsx` the script under the canvas; `PiperLinks.tsx` Import, the Piper diagrams a network's connected to, and its parts' links to them; `PiperButton.tsx` FullFlow's button in Piper; `VaultLinks.tsx` a solid's link to a Vault file, `solidLinks.ts` its rules, and `vaultMaterials.ts` which of FullFlow's materials Vault's is; `Measure.tsx` filling in a field from a measurement in Caliper, and `caliper.ts` its rules; `Find.tsx` finding a part; `Help.tsx` its Help). `yansys/`: Yansys's pages (`Analyses.tsx` the list; `Editor.tsx` an analysis: saving, undo, solving; `People.tsx` who can edit it; `panels.tsx` and `MeshPanels.tsx` the fields beside the part; `Probe.tsx` what's read at the nodes and elements picked; `Charts.tsx` and `curves.ts` its graphs; `Sheet.tsx`, `Requirements.tsx`, `Materials.tsx`, `Report.tsx`, `Slides.tsx`; `SymmetryPanel.tsx` solving a piece of a symmetric part; `MaterialPanels.tsx` a card's fields, tables, and sources, and `cards.ts` a card at a temperature; `model.ts` an analysis's JSON and every change to it; `resolve.ts` from what's typed to what's solved, and which results are still good; `calc/` units, formulas, sheets, and writing them out; `fea/` the part's shape, cutting it and its problem by symmetry (`cut.ts`, `symmetry.ts`), a mesh cut open to be seen (`section.ts`), meshing, CalculiX's deck, its results, and the workers; `slides/` the PowerPoint review; `View.ts` and `ViewPane.tsx` the part drawn; `kernels/` CalculiX and the mesher, as `web/kernels/build.py` builds them). `systemModels.ts`: the catalog of a model's parts, as Piper and FullFlow read it. `web/scripts/examples/`: FullFlow's examples, as drawn (`networks.ts`), and what runs them and writes the server's files (`make.mjs`). Tests run against the real server. |
| `docs/design.md`, `docs/vault.md`, `docs/yorg.md`, `docs/piper.md`, `docs/buildflow.md`, `docs/fullflow.md`, `docs/yansys.md` | The site's design, and each app's: design, API, roadmap, open questions. |
| `docs/troubleshooting.md` | What goes wrong and what to do, and what every error the server sends means. Public, on /help. |
| `docs/deploying.md` | How the live site is hosted, and how to deploy and look after it. |
| `docs/self-hosting.md` | Running the site for another team, with Docker: the compose setup, sign-in, the team's name and logo, backups, upgrades. |
| `docs/renumbering.md` | Numbering the vault's files all at once: what has to be checked in SolidWorks 2026 first, the plan, and the run. |
| `deploy/` | `deploy.sh`, which deploys the live site (and remakes its demo); `migrate-to-yjsp.sh`, which moves the live server to the YJSP layout once; and copies of the server's service files, the demo's (`yjsp-demo*`) among them. `compose/`: a team's own site with Docker (`compose.yaml`, Caddy's `Caddyfile`, the settings' examples, and `backup.sh`), which `.github/compose-test.sh` tests in CI. |
| `scripts/` | Running the site on a laptop: `dev.sh` to work on it, `demo.sh` to show a branch to others as the demo, and `lib.sh`, what they share. |
| `.github/workflows/ci.yml` | The checks every change must pass, and a release's downloads (`.github/sign-installer.sh` signs the installer). |

## Commands

The full check, the same one CI runs. Run it before every commit:

```bash
cd server && uv sync --locked && uv run ruff check . && uv run ruff format --check . && uv run pytest
cd client && dotnet format --verify-no-changes && dotnet build && dotnet test
cd web && npm ci && npm run check && npm test && npm run build
```

- `cd server && uv run ruff format .`: format the Python.
- `cd server && uv run alembic revision --autogenerate -m "..."`: after changing any `models.py`.
- `cd server && YJSP_DEV_AUTH=1 YJSP_BOOTSTRAP_ADMINS=you@example.com uv run yjsp-server`: local
  server at http://localhost:8000 (API docs at `/docs`).
- `bash scripts/dev.sh`: the local server and `npm run dev` together, Ctrl+C stopping both (`--seed`: on the demo's
  made-up data, in `server/data/seeded`). `bash scripts/demo.sh`: your branch as the demo (no sign-in, read-only) at
  http://localhost:8200, and on the tailnet with `tailscale serve` while it runs (`--local`: not). Both are bash, for
  Git Bash on Windows too; `scripts/lib.sh` is what they share.
- `cd client && dotnet run --project src/Vault.Cli -- <command>`: the `vault` CLI.
- `cd web && npm run build`: build the web app; the local server then serves it at
  http://localhost:8000. `npm run dev` serves it at http://localhost:5173 and reloads as you
  edit (sign in at http://localhost:8000 first). `npm run format`: format the TypeScript.
- The add-in builds anywhere (`dotnet build`), but it only runs inside SolidWorks (2026, and
  2025 for laptops moving over) on Windows. CI puts a release tag's downloads on its GitHub
  release, a draft until it's published: `Vault-Setup.exe` (which installs it; the server
  offers it from `YJSP_DOWNLOADS_DIR`) with its signature, `Vault-Setup.exe.sig`, and a
  self-contained `vault.exe`. A build of `main` keeps the `vault-setup` artifact (the installer
  and its signature) and `vault-solidworks-addin` (its files, for install.ps1) for 3 days;
  artifacts count against the account's storage, which GitHub blocks once a month's is used.
  Install and manual-testing steps are in `client/src/Vault.SolidWorks/README.md`.
- `docker build -f server/Dockerfile -t yjsp-server .`: the production image, server and web app.
- In a Claude Code cloud session, the SessionStart hook (`.claude/settings.json`) runs
  `.claude/cloud-setup.sh`, which installs Node 24 and the .NET 10 SDK, since the cloud
  image lacks them, so the full check runs there too. It does nothing on a laptop. If it
  says a download was blocked, the cloud environment's network access needs those hosts.
  Run as root, 4 client tests that make a file impossible to replace fail; CI runs them
  as a normal user. Cloud sessions can't reach the live site, so deploys happen from a
  laptop.

## How changes are made

- **`main` is always releasable.** Work on a branch, open a PR, and merge only when
  CI is green. One logical change per PR. Never push to `main` directly or rewrite
  its history. `.github/CODEOWNERS` names the owner as the code owner of everything, so
  where `main`'s ruleset requires a code owner's review, a PR merges only once they approve it.
- **Commits:** an imperative subject line of at most 72 characters ("Add undo for
  check-outs"), and a body that explains why. Every commit builds and passes tests.
- **Done means** the code, its tests, and the docs it affects are in the same PR,
  the full check passes, and you have read the whole diff. No debug output, no
  commented-out code, no TODO without an issue link.
- **User-facing changes update the help people read, in the same PR.** Anything people
  see or do differently (a new button, a setting, a rule about who can do what) goes in
  the site's help: Yorg's Help page (`web/src/yorg/Help.tsx`, `/yorg/help`), Piper's
  (`web/src/piper/Help.tsx`, `/piper/help`), Buildflow's (`web/src/buildflow/Help.tsx`,
  `/buildflow/help`), Yansys's (`web/src/yansys/Help.tsx`, `/yansys/help`), the SolidWorks page for the add-in
  (`web/src/vault/pages/SolidWorks.tsx`), the page's own hints, and README.md, the user
  guide; a new way for something to go wrong goes in docs/troubleshooting.md. A feature
  the help doesn't mention isn't done. Claude, in Help, knows only the docs `help.PARTS`
  lists, so what they don't say, it can't answer.
- **A PR that changes what people see shows it: screenshots in its description.** Take
  them from the PR's own branch, running on a scratch server with data made for them, and
  add one from `main` beside each when the change is to something already there (before
  and after). They go on the repository's `screenshots` branch, which has nothing else and
  is never merged, as `pr-<number>/<name>.png`, and the description links each as
  `https://github.com/zucalerega/eng_tools/blob/screenshots/pr-<number>/<name>.png?raw=true`
  (the repository is private, so a link anywhere else wouldn't show). Images never go into
  `main`. A PR whose change can't be seen (the server, the CLI) needs none.
- **Report what actually happened.** Say which checks you ran and what they showed.
  Never claim tests pass without running them. If a check couldn't run, say so.
- **Clean up after yourself.** Once a PR merges, delete its branch, on GitHub and
  locally, and its worktree: `git push origin --delete <branch>`, `git worktree remove
  <path>`, `git branch -d <branch>`. Check first that it's merged (its PR says MERGED,
  and `git merge-base --is-ancestor origin/<branch> origin/main` agrees), and use `-d`,
  not `-D`, so git refuses a branch that isn't. A closed, unmerged PR's branch goes only
  once its work is abandoned or done elsewhere; ask before deleting a branch someone is
  still working on. The `screenshots` branch stays. When you're done, also stop the
  servers and background processes you started, and delete their scratch copies and
  databases: never leave a test or a server running.

## Code standards

- **One home for each rule.** The site's rules live in `auth.py`/`people.py` (and `feedback.py`), Vault's in
  `vault/vault.py`, Yorg's in `yorg/` (`datasets.py`, ...), Piper's in `piper/diagrams.py`
  (and what a drawing is, and how it changes, in `web/src/piper`), Buildflow's in
  `buildflow/programs.py`, `buildflow/progress.py`, `buildflow/reviews.py`, `buildflow/bom.py`, and `buildflow/shop.py`, FullFlow's in `fullflow/networks.py` (and what a network is, and how it changes, in `web/src/fullflow/network.ts`), Yansys's in `yansys/access.py`, `yansys/analyses.py`, and `yansys/materials.py` (and what a model is, and what it comes to, in `web/src/yansys/model.ts` and `resolve.ts`), and Vault's client rules in
  `Vault.Client`. Routes, the CLI, and the add-in only translate.
- **Errors tell people what to do next,** e.g. "X is checked out by Alice on ALICE-PC".
  Server errors are `ApiError` subclasses with a stable `code`, and docs/troubleshooting.md
  says what each code means (a test fails when one isn't there).
- **Comments explain why.** Match the style of the code around you.
- **Dependencies:** add one only with a reason given in the PR. Lockfiles (`uv.lock`,
  `packages.lock.json`, `package-lock.json`) are committed and only change on purpose.
- **Licenses:** `server/` and `web/` are GPL-3.0-only (`LICENSE`), `client/` is MIT (`client/LICENSE`), and code
  keeps its part's license. A new dependency must allow that (GPL-compatible for the server and the web app;
  permissive for the client, which runs inside SolidWorks), and one with terms of its own (copyleft, a notice, a
  file the repository or a download carries) goes in `THIRD_PARTY_NOTICES.md`.
- **Python:** type hints on every function, SQLAlchemy 2.0 typed models, ruff clean
  (line length 120).
- **C#:** `Vault.Client` must build for netstandard2.0 (the add-in runs on .NET
  Framework 4.8), so .NET 5+ APIs only inside `#if NET...`. Nullable references are
  on, warnings are errors, `dotnet format` must be clean, and library awaits use
  `ConfigureAwait(false)`.
- **TypeScript:** strict, Prettier-formatted (line length 120), no `any`. The web app only
  shows what the server allows and asks it to do things; permission rules stay on the
  server, and the app hides what your role can't do.

## Testing

- Every behavior change ships with tests. Every bug fix starts with a failing test
  that reproduces the bug.
- **Test through the public surface:**
  - server: the HTTP API, using the `Team` helper in `tests/conftest.py`
  - Vault's client: `Workspace`, against the real server via `ServerFixture`
  - web: the rendered app (Testing Library), against the real server started by
    `web/tests/server.ts`, with data set up through the API (`web/tests/team.tsx`)

  Don't mock the protocol. Claude is the exception: the tests talk to a stand-in for
  Anthropic's API (`server/tests/fake_claude.py`, `web/tests/claude.ts`), never the real
  one, which costs money; and so is eBay, whose API the tests reach as a stand-in too
  (`server/tests/fake_ebay.py`, `web/tests/ebay.ts`).
- Tests are offline, deterministic, and isolated: temporary folders, no sleeping to
  wait for timing, no state shared between tests.
- `tests/test_database.py` fails if models and migrations disagree. Keep it green.
- The add-in has no automated tests, because they would need SolidWorks. Keep its logic in
  `Vault.Client`, where it is tested, and keep the add-in a thin layer over SolidWorks. Before
  releasing it, run the manual checks in its README on SolidWorks 2026.

## Invariants

Server:
- Every mutating vault operation, and every change to an account (`people.py`), calls
  `vault.begin_write(db)` before reading anything it validates. That serializes writers (SQLite and Postgres) and keeps
  `change_seq` in commit order, which the sync feed relies on.
- Check-in needs the lock, held by the same user on the same computer (`host`). A
  check-in is all-or-nothing, references included.
- Versions and blobs never change. Blobs are named by their SHA-256 and verified on
  upload.
- Vault paths are case-insensitive, NFC-normalized, valid Windows names, and at most
  200 characters. Compare them with `paths.key()` (`VaultPaths.Key` in C#), never
  `==`. `vault/paths.py` and `VaultPaths.cs` must agree; their tests share cases.
- Permission checks go through `Access`. A file the user can't see is 404, not 403.
- Every route that changes the vault takes `ChangingUser`, not `ActiveUser`, so the oldest
  client admins set holds for it (`clients.refuse_old`). Reads take `ActiveUser`.
- Timestamps are timezone-aware UTC (`db.UTCDateTime`).
- When a change makes the server read SolidWorks files differently (`vault/solidworks.py`, `parasolid.py`, `brep.py`),
  bump `solidworks.READER`: the models an older reader made are then read again as they're next wanted. Models Vault
  for SolidWorks made are never replaced by the server's reading.

Vault's client:
- Files not checked out to you are read-only on disk.
- Never overwrite or delete local changes without first copying them to
  `.vault/backup/`.
- Downloads are verified against their SHA-256 and then moved into place, so a
  failed download leaves the old file untouched.
- Every machine uses the same workspace root (default `C:\VLT`), because SolidWorks
  stores absolute paths to referenced files.

SolidWorks add-in:
- Call the SolidWorks API only on SolidWorks' main thread, and only through
  `SolidWorksHost`. Awaits in the task pane resume on that thread (`Session` keeps WinForms'
  synchronization context there, which a dialog closing would otherwise take away); `Vault.Client` code does
  not, so compute SolidWorks data before calling into it (see `ReferenceMap`). The one
  exception, `Workspace.GetUsedFilesAsync`, reads each level as it comes down, so it calls
  back on the caller's thread, and a test holds it to that.
- Nothing may throw into SolidWorks. Event handlers and UI handlers catch everything and
  log to `%LOCALAPPDATA%\Vault\addin.log`.
- One workspace operation at a time (the pane's gate), because `Workspace` isn't
  thread-safe. Synchronous paths, such as the save hook, must never block waiting for the
  gate.
- Never close a document that has unsaved changes on the user's behalf.
- The add-in's COM GUID (`AddIn.Id`) never changes; changing it orphans every install.

## API compatibility

The CLI and the add-in live on team laptops and update slowly, so the server must
keep working with older clients:
- API changes are additive only: new endpoints, new optional request fields, new
  response fields. Never rename or remove a field or endpoint, or change its
  meaning.
- A breaking change gets a new endpoint (or `/api/v2`). The old one stays until no
  client release still in use needs it.
- Error `code` values are part of the API, because clients branch on them.
- So are the names a client or a browser keeps: the `vault://` link scheme, cookie and
  header names, where clients keep their files. Renaming one means accepting the old name
  until no client needs it, as docs/design.md, "Names from before YJSP", does.
- The one exception is the admins' to make: the oldest add-in and CLI that can change the
  vault (Admin > People, `min_client_version`), so a release's fixes reach every laptop.
  It's off until an admin sets it, older clients can still read, and it can be no newer
  than the installer offered (docs/design.md, "The oldest client that can make changes").

## Database migrations

- After changing `models.py`, generate a migration, then read and fix it: naming,
  backfilling existing data, SQLite batch mode. Never trust autogenerate blindly.
- Never edit a migration once it has been merged; fix forward with a new one.
- Migrations must work on SQLite and Postgres, and on databases that already have
  data. A new non-null column needs a default or a backfill. SQLite changes a table by
  copying it and dropping the old one, which only works with foreign keys off (`db.migrate`
  does that): test a migration like that on a database with rows that point at the table,
  as `test_upgrades_keep_the_vault` does.
- The server migrates itself at startup, so a release that contains a migration
  needs a fresh backup before it is deployed.

## Security

- **Secrets** live only in environment variables or the host's secret store. Never put
  them in the repo, in logs, in error messages, or in URLs. `.env` is git-ignored, and
  `server/.env.example` lists every setting.
- **The help is public:** README.md, the add-in's README, and docs/troubleshooting.md are
  on /help for anyone, signed in or not (the design docs only for members, as the
  repository is private). Keep anything private (addresses, keys, the live server's
  details) out of them; docs/deploying.md isn't on it at all.
- **And it's every team's:** other teams' sites, and the demo, show the same help, so what it
  shows says "the team", "the school", and "the site", never YJSP, Georgia Tech, or GT. YJSP's own
  site goes in README.md's About and The live site, which the help leaves out (`help.PARTS`);
  `test_the_help_anyone_reads_is_any_teams` holds the rest to it. The demo is a made-up team's,
  the Liquid Rocket Team's (`demo/__init__.py`), never YJSP's.
- **Tokens** are stored only as hashes on the server, and DPAPI-encrypted or owner-only
  on clients. Never log tokens or `Authorization` headers.
- **Paths and permissions:** every vault path goes through `paths.split` /
  `VaultPaths.Split`, and every permission check through `Access`.
- **Untrusted input:** validate request bodies with pydantic, never build SQL from
  strings, and never redirect to a URL a user supplied (`_safe_next`).
- **Production settings:** production refuses dev sign-in and weak settings
  (`Settings.check()`), and the server refuses settings named the old way (`CVC_*`).
  Never weaken that.
- **CI supply chain:** third-party GitHub Actions are pinned to a full commit SHA,
  with the version in a comment. GitHub's own `actions/*` may use a major-version tag.
  CI jobs get the smallest `permissions` they need.

## Data safety

- Normal code never modifies or hard-deletes Vault's versions or blobs. Deleting a file
  puts it in the trash. Any future purge must be an explicit admin action that runs only
  after a backup.
- Never run destructive operations (dropping tables, deleting blob files or Yorg's
  files, rewriting the database) against the live site's data. Do them on a copy.

## Deployment

The live site (https://lucazerega.tail07089c.ts.net) is an Oracle Cloud VM behind
Tailscale Funnel, running the server from a uv environment as a systemd service.
**docs/deploying.md has all of it:** where it runs, getting access, deploying, the checks,
rolling back, backups, setting up a new server, and the rules. In short:

- **Deploy with `bash deploy/deploy.sh`** (`main`) or `bash deploy/deploy.sh v1.2.3` (a
  release). It builds exactly that commit in a checkout of its own, backs up the
  database, switches over, and puts the old version back if `/healthz` doesn't answer.
  Deploy only `main` or a release tag, and only when the owner asks for a deploy.
- **Releasing:**
  1. Bump the version in `server/pyproject.toml`, `server/src/yjsp_server/__init__.py`,
     and `client/Directory.Build.props`, and the release teams are told to run:
     `YJSP_VERSION` in `deploy/compose/.env.example`, and the tags in docs/self-hosting.md.
  2. Tag `main`. CI makes the tag's GitHub release, a draft with the Windows downloads on it
     (`Vault-Setup.exe`, its signature, and `vault.exe`).
  3. Write release notes in that release, and publish it.
- **Before deploying:**
  - CI is green on what you deploy.
  - You have read every migration in the release (the script backs the database up).
  - The team knows if check-ins will be briefly unavailable.
- **After deploying:**
  - The script says "Deployed: YJSP answers." (`/healthz`).
  - You can sign in.
  - On a scratch folder, you can check a file in, out, and in again.
  - The logs are clean.
- **Rolling back:** deploy the previous tag. If the release ran a migration, also
  restore the database backup taken before the deploy. Blobs are append-only, so they
  never need restoring.
- **Backups:** the server backs its database up every night on the host (kept 14 days), and
  `deploy/yjsp-offsite` copies the database, Vault's folder (`YJSP_VAULT_DIR`), and Yorg's
  (`YJSP_YORG_DIR`) off it every night, encrypted, to an R2 bucket (restic, as root, with
  keys the site can't read), and checks a restore every week; Admin > People shows how it
  went. Do a full restore on a scratch VM every semester (docs/deploying.md, "Off-site
  backups").
- **Configuration:** production runs with `YJSP_ENV=production`, and every setting
  comes from `/srv/yjsp/.env` on the server. Never print it, copy it off, or commit it.
- **Never expose a development server** (dev sign-in) through Funnel or any other way.
- **The server's own files** (its systemd units and backup script) are copied in
  `deploy/`. Change them there too when you change them on the server.
- **Clients:** each CLI and add-in release must work with both the current and the
  previous server release.
- **The move to YJSP:** until 0.4.0 the live server was laid out as `/srv/vault`, with
  `CVC_*` settings. `deploy.sh` refuses it until `deploy/migrate-to-yjsp.sh` has moved it,
  once, when the owner asks (docs/deploying.md, "Moving to YJSP").
- The Docker image (`server/Dockerfile`, which CI publishes to
  `ghcr.io/<owner>/yjsp-server:<tag>` for version tags) is another way to run the server.
  The live site doesn't use it; other teams' sites do, with `deploy/compose`
  (docs/self-hosting.md).
