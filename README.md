# Engineering Tools

The team's engineering tools, on one site: **Vault** (`/vault`), for
the team's SolidWorks and STEP files; **[Yorg](#yorg-test-data)** (`/yorg`), for its test
data; **[Piper](#piper-pids)** (`/piper`), for its P&IDs; and
**[Buildflow](#buildflow-bills-of-design)** (`/buildflow`), for each program's bill of design.
The site's address on its own shows all four (the team's logo at the top left goes back to it),
how full the server's disk is, and how much of it each takes, and **[deals](#deals)** on eBay for
what the team wants; the switcher beside the logo, the four names with a dot between each,
goes between them.

> **Status:** early development. The server, the web app, and Vault's `vault` command-line
> tool work and are tested. Vault's SolidWorks add-in had its first run in SolidWorks
> in September 2026, and is for SolidWorks 2026 since October 2026. See [docs/design.md](docs/design.md) for how the site works, and
> [docs/vault.md](docs/vault.md), [docs/yorg.md](docs/yorg.md), [docs/piper.md](docs/piper.md),
> [docs/buildflow.md](docs/buildflow.md), [docs/fullflow.md](docs/fullflow.md), and [docs/yansys.md](docs/yansys.md) for each app and its roadmap.

## About

YJSP, the Yellow Jacket Space Program at Georgia Tech, built these tools for its own team, and runs
them on its own site ([The live site](#the-live-site)). **Its demo**, at `/demo`, is the site as a
made-up team's, the Liquid Rocket Team's, with made-up data: a rocket, its tests, P&IDs, and bill of
design, for anyone to look around without signing in (send someone the link), and for no one to
change. Any team can run a site of its own, with its own name, its school's sign-in, and its own
data: [docs/self-hosting.md](docs/self-hosting.md).

The rest of this page is also each site's user guide: its help (`/help`) shows it, all but this
section and the ones about the code and YJSP's own site, so it's written for any team's site.

## Signing in

Sign in with your school's account, on its own login page (the sign-in page's button names
the school): it's how new people join. Anyone with an account at the school can, unless an
admin turns on the whitelist (Admin > Whitelist, from the account menu at the top right): then
only the school's addresses on it, and people an admin invites, can, and anyone else who signs
in is told to ask an admin to add theirs. Admins put the team's emails on the whitelist by uploading a roster's
CSV, or one at a time, and see who on it has joined.

Google signs in to accounts already there: one made with Google before, or an admin's
invite; and, at a school whose accounts are Google's, the school's own people, as above.
Someone without an account at the school (a mentor, say) joins by an invite to the address
they use with Google (Admin > People). Admin > People also shows how many people used the site
each day this past month and how long they spent on it (on the web app, and working in
SolidWorks with the add-in), who has the SolidWorks add-in (on
how many computers and which versions, and how many people in all), what Claude in Help has
cost, and on whose questions, how hard the server is working
(whether the site is overloaded), how many people there are and how many are on now, and
when each joined and was last on. Change the name everyone sees you by
from your account menu.

Under who has the add-in, admins can set the oldest version of the add-in and the `vault`
command that can change the vault, for when the team needs a release's fixes: older ones can
still open, get, and browse files, but checking out, checking in, and anything else that
changes the vault says to update first. It's off until an admin sets it, and it can be no
newer than the `Vault-Setup.exe` the site offers, so everyone can update to it.

Joined with Google, at a school whose own sign-in isn't Google's? Keep signing in with Google
for now. Signing in with the school's account finds your account only if its email is your
school address; otherwise it makes a new, empty one, and what you have checked out stays
with the old one.

## Help

The help is at the site's address with `/help` after it, for anyone, signed in or not: this
guide, the SolidWorks add-in's, and [troubleshooting](docs/troubleshooting.md), which says what
every error means. Search it (Ctrl+F) for words from a message you saw. **Copy for an AI**, at its
top, puts all of it on your clipboard as Markdown, to paste into a chat with an AI assistant you
use, or give the assistant the address of `/help.md`. Signed in, the help also has how Vault and
Yorg work inside.

In the web app, **Help** (the question mark at the top right) opens beside the page you're on:
the help, the app's own (Yorg's Help page, Vault's SolidWorks page), and Claude, to ask how to do
something or what an error means. An error on the page is offered as a question, in a click.
Claude has read all of the help, and answers with links to it, but it can be wrong: all it knows
is the help, and it can't see your files or change anything. To show it what you see, add up to
3 screenshots to a question: paste one into the box (after Win+Shift+S on Windows, or
Cmd+Ctrl+Shift+4 on a Mac), or pick a file with the paperclip; × takes one off before you ask. A
conversation holds 6 in all. What you ask goes to Anthropic, screenshots and all, so never paste
a password or a key, or a screenshot of one. The tab keeps the conversation until you start a new one. Each
person can ask so much a day, and the server sets what Claude may spend each month, or in all;
admins see what it has spent, and on whose questions, on Admin > People. There, _Keep the help
loaded_ says whether the server keeps the help loaded for Claude around the clock, so every
question costs a fraction of one that has to read all of it, or only for some hours after each
question, for a team that asks rarely.

**Report a bug or idea**, Help's other tab, sends the site's owner a bug report or a feature
request, with the page you're on. Say what you did, what happened (an error's exact words, if
there was one), and what you expected; or what you'd like, and what it's for. Add up to 3
screenshots of what you saw, as for Claude: paste them into the description, or _Add a
screenshot_. Only you and the site's admins see them. Claude looks at it first, from the help
and the screenshots, and the owner decides whether Claude Code builds it: approved, it
becomes a change the owner reviews like any other. _Your requests_, under the form, says what's
become of each, with any reply. You can send 10 a day. Admins see every request on
Admin > Requests, with Claude's look at it, and can decline one, saying why, or mark one done;
only the owner can approve one, as Claude Code builds it on their Claude account.

## Vault: CAD files

Version control for the team's SolidWorks and STEP files: check out, check in, version
history, and per-folder permissions, from SolidWorks, the command line, or the web. It
replaces Kenesto.

- **Check out a file before you edit it.** While it's checked out, everyone else
  can open it read-only. Check it back in with a comment to save a new version.
- **Every version is kept.** See who changed what and why, and download any old
  version.
- **Fix a check-in's comment** with **Edit comment…** beside it in a file's history on the
  web: a typo, or a note that says too little. It's one comment for every file checked in
  together, so it changes on all of them; the files stay as they are (no new version, no
  check-out). Whoever checked it in can change it, and so can a lead of the folders its
  files are in. The history says it was edited, by whom and when, and the activity log
  keeps what it said before. A revert's comment ("Reverted to v2: …") stays as it is.
- **Assemblies stay consistent.** An assembly is checked in together with the new
  or changed parts it uses. Getting an assembly brings its parts along. Saving one in
  SolidWorks saves its changed parts too, and SolidWorks 2026 counts every part saved in
  an older SolidWorks as changed: Vault asks once about those you haven't checked out
  (No, the default, leaves them as they are), not once for each.
- **Drawings stay with what they show.** A drawing is checked in only if it shows a
  part or assembly in the vault, and only if it's named after it (`Fin.SLDDRW`, or
  `Fin - machining.SLDDRW`, for `Fin.SLDPRT`), so it sits next to it in its folder.
  Check drawings in from SolidWorks: the `vault` command can't read what a drawing shows.
- **Access is per folder:** viewer, editor, or lead, plus admins. Subteams can own
  their folders.
- **Every file has a title,** what it's called (`Fin bracket`), shown with its name
  wherever it says more than the name does: once part numbers make CAD files' names
  numbers, the title says what each one is. A file's title starts as its name without its
  type; anyone who can edit the file changes it with **Edit title…** on its page, which
  isn't a new version and doesn't need it checked out. A renamed file lists the names it
  had ("Formerly …"), and search finds it by them too.
- **Part numbers** (`00000123-001`: eight digits the vault hands out in order, then a
  kind, from a list admins keep) name parts and assemblies, for good: a file that took one
  can't be renamed. A file takes a number when it's named by exactly one the vault handed
  out; any other name that looks like a number (your team's own, say) goes in as it is. A
  drawing or PDF of a numbered part is named after its number
  (`00000123-001 - machining.SLDDRW`). Vendors' parts keep their vendors' names. Ground
  Structures' numbers stay as they are, and its new files can use the vault's numbers or
  the team's own. Once an admin turns them on, **New part** or **New assembly** in the web app asks
  what kind it is and what it's called (its title), gets the next number (numbers you got and
  haven't used yet come first), and starts it in SolidWorks. When you upload vendors' parts,
  tick that they're vendors': they keep their names. Admins turn numbers on (offered, then
  required), keep the list of kinds, and skip the next number ahead in Admin > Part numbers.
  In SolidWorks, the Vault tab's Browse shows titles after names (right-click a file for Edit
  title or Rename, and a folder for Rename), and right-click a folder for New part or New assembly; checking in, tick that new
  parts without numbers are vendors'.
- **An admin can pause the vault** (Admin > Part numbers) for work on all of it, such as
  numbering every file at once. While it's paused, a banner says who paused it and why, and
  check-outs, check-ins and other changes wait; you can still look at everything, download,
  and undo your check-outs.
- **See everything on the web:** browse the vault with a folder tree beside the files;
  search by name or title and filter by kind, status, date, and person, and sort by name, date,
  or size; see what each assembly contains and which assemblies each part is in, at every
  level, and whether each file is checked in, who created it, and who changed it last;
  see each file's history and drawings and who has what checked out;
  download any version; follow the activity as it happens; start new parts,
  assemblies, and drawings, which SolidWorks makes on your computer; and organize the
  vault: new folders, uploads (files, whole folders, or what's in a zip, by dropping them
  on the page), moving or renaming, which every computer's copies follow (Vault asks
  first before one that would leave an assembly without a part), and deleting,
  to a trash each folder keeps. Admins and folder leads find Admin (people, access, the
  whitelist, and how full the server's disk is) and admin mode in the account menu; admin mode releases someone's check-out
  or reverts a file they have checked out.
- **See any part or assembly in 3D** with **Open in Caliper**, beside Open in SolidWorks:
  in the browser, on any computer, without SolidWorks. Turn it, zoom, pick a standard view,
  cut it with section planes across X, Y, and Z (each part's cut in its own shade, outlined),
  and measure: a face's area, a hole's diameter, an edge's length, and the distance or angle
  between two faces, edges, or corners, on a section's cut too (its area, a wall's thickness). In an assembly, show, hide, or isolate its parts, and open a sub-assembly or a
  part on its own, in a new tab, so the assembly stays loaded. **Right-click a part**, in the
  view or in the components tree, for its menu: its name, Open part, Isolate part, Hide part,
  Find part in components tree, and what it weighs (`mass = 1.2345 lb`, in the mass units
  chosen; `≈` where it's estimated). A right-drag still pans. Nothing in it changes a file.
  STEP, IGES, and STL files open as they are.
  The header, after the version, says what you're looking at: **Latest version** (or
  **Old version**, the header in yellow, with a link to show the newest), how many of an assembly's parts
  are shown (at their latest versions, or as the assembly was last saved), and when it was
  last saved and by whom; hover over it for where the view is from. A part or assembly
  checked in from SolidWorks shows its **mass** in a button beside Open in SolidWorks, as SolidWorks' Mass Properties
  works it out in that configuration; click it for the rest of its mass properties, as
  SolidWorks lists them: material, density, volume, surface area, center of mass, and
  moments of inertia (principal, about the center of mass, and about the origin). Pick the
  mass units beside the length units (grams with mm or cm, kg with m, and pounds with
  inches or feet, to start). An assembly's are of it as it was checked in, all of it,
  whatever's hidden in Caliper. Where SolidWorks gave none (a version checked in before Vault
  for SolidWorks 0.7.1, or a view the server read from the file), Caliper **estimates** them
  from the 3D view and the materials the file names, marked with ≈: close to SolidWorks'
  (curved faces come out a touch light), but blind to mass overrides. An assembly's estimate
  adds up its parts as shown, and says how many it couldn't count. A STEP, IGES, or STL file
  names no material, nor can Caliper always tell a multi-material part's bodies apart: if you
  edit the folder, pick its material from SolidWorks' list in the panel, and everyone sees the
  estimate with it. An assembly shows
  the latest version of every part in it, as SolidWorks opens it, each where the assembly
  last had it; pick an older version of the assembly to see it as it was checked in.
  SolidWorks parts and assemblies show the 3D model Vault for SolidWorks makes of each
  version it checks in, which is exactly what SolidWorks draws; for any other version, the
  server reads the 3D view SolidWorks saved in the file (any SolidWorks up to 2026), in the
  configuration it was saved in, a few minutes after it's checked in, so it's ready when
  you open it. Pick
  another configuration from the Configuration list: the server reads it from the solid
  SolidWorks keeps of it in the file, which SolidWorks does for each configuration that was up
  to date when it saved (one shown since the file last changed, or one with a Rebuild/Save
  Mark: right-click it in SolidWorks' ConfigurationManager). One it didn't keep says so; to see
  it, check the file out, show that configuration (or add the mark), save, and check it in. An
  assembly shows each of its parts that's in the vault, read from the part's own file, even
  if it was uploaded in the web app, and the STEP and IGES files placed in it, in each of its
  configurations. Checked in from SolidWorks, it shows the parts that aren't in the vault
  too (Toolbox screws, say), as SolidWorks had them. Caliper lists every part it couldn't
  show, and why, and marks any that shows an older version or another configuration than
  the assembly uses. A part saved without
  its 3D view, as vendors' parts often are, is drawn from the solid SolidWorks keeps in it,
  in the colors SolidWorks shows, and so are routed tubes, which their assembly keeps inside
  its file. The server reads a version's model once and keeps it; when an update reads files
  better, it reads each one again the first time it's opened after. If Caliper can't read a
  file, it says so: open the file in SolidWorks and click Make 3D view on the Vault tab.
- **See drawings and DXF files** with **Open in Caliper** too. A SolidWorks drawing shows
  as a PDF of all its sheets, as SolidWorks prints them, in the browser's own PDF viewer (to
  zoom, print, or open in a tab of its own with Open PDF): Vault for SolidWorks saves one
  each time it checks a drawing in. A version from before (or from Kenesto, or checked in
  from the web) shows the pictures of its sheets SolidWorks saved in it, which are too small
  to read: open the drawing in SolidWorks and click Make PDF on the Vault tab. The strip
  under the header says which it is, and who made the PDF and when. If the part or
  assembly a drawing shows has been checked in since the drawing was, Caliper warns that
  the sheets may show its older shape, as SolidWorks redraws the views from the latest:
  check the drawing in again from SolidWorks to update them. A DXF file (a
  flat pattern for the laser cutter or waterjet, say) is drawn as it is, in its own units:
  drag to pan, scroll to zoom, show and hide its layers, and measure a line's length, a
  hole's diameter, or the distance between two holes, lines, or corners.
- **Check out and in on the web** too, to change a file without SolidWorks (a PDF, a STEP
  file, or on a computer without the add-in): Check out on its page (or for files picked
  in a folder), download it and change it, then Check in… with the new version, or
  upload it into its folder. A check-out there is "in the web app"; in SolidWorks, the
  Vault tab offers to move it to that computer when you start changing the file. An
  assembly checked in on the web doesn't list its parts until it's next checked in from
  SolidWorks; a drawing stays linked to what it shows.
- **Everything you have checked out, in one place:** the Checked out page (in Vault's top
  bar) lists every check-out: whose, on which computer, and since when. Tick your own (or
  tick the box at the top for all of them) to undo the check-outs together, or to check in
  the ones checked out in the web app together, each with its new version and one comment
  for them all; either they're all checked in, or none is. What's checked out on a
  computer is checked in from SolidWorks on that computer, where the changes are.
- **Get a machining guide for any part** with **Machining guide** on the Vault tab in
  SolidWorks: tick the machines you have (a lathe, a mill, a waterjet, a bandsaw), and it
  gives the stock to start from and the steps, with how to hold the part and which cutters
  to use. If they can't make the part, it says which corner, slot, or face is in the way,
  why, and what would fix it. Click a step or a problem to see it on the model. It goes by
  the shape alone, so check the drawing for tolerances and finishes.
- **SolidWorks in one download:** the web app's SolidWorks page offers `Vault-Setup.exe`,
  which installs the add-in, and a button that connects it to the vault. When there's a
  newer add-in, **Update** appears at the top of the Vault tab: take it soon, since admins
  can have the vault stop taking changes from older ones. If they have, the Vault tab says
  the add-in is too old to make changes: click Update and close SolidWorks (or run the new
  `Vault-Setup.exe`); until then, you can open and get files as before.
- **When Open in SolidWorks can't open a file,** Vault says why: the Vault tab comes to the
  front with what it's doing, and a message says what went wrong (a file saved in a newer
  SolidWorks, the add-in turned off, still busy with your last click). Nothing at all
  happens on a computer without the add-in. `%LOCALAPPDATA%\Vault\addin.log` has a line for
  each click; the SolidWorks page's "If something's not right" has the rest.
- **Bringing files over from Kenesto:** upload the project folders as they are (the web
  app takes whole folders), so `09_Hopper` stays `09_Hopper`. Assemblies from there still
  name their parts where Kenesto had them (`K:\Team\Project
CAD\09_Hopper\Stringer.SLDPRT`), and the web app can't read that. So open them from
  the Vault pane in SolidWorks, or with Open in SolidWorks on the web: the add-in reads the
  paths from the files, gets the vault's files whose paths end the same way, and shows
  SolidWorks where they are. A STEP file placed in one with 3D Interconnect comes along
  too: SolidWorks names it by a copy it made, and the add-in gets the STEP file that copy
  was made from (of two with its name, the one nearest the assembly). It says which parts
  aren't in the vault. Check an assembly out, save it, and check it in to store the vault's paths in it for good; while it still
  uses files the vault doesn't have, checking it in lists them, to upload them or take them
  out of it. Once the team works from the vault, disconnect Kenesto's drive, so no one
  opens a part from there.
- **Move files with Move, not by uploading them again:** Move or Rename in the web app
  keeps a file's history, and asks first before a move that would leave an assembly
  without its parts: **Move anyway** (or **Rename anyway**) is for reorganizing, when the
  links are worth breaking, and each assembly or drawing that used the file then has to be
  pointed at it again in SolidWorks, and checked in. Uploading a folder again under another name and deleting the old one starts every
  file's history over, and assemblies saved before still name the old folder. The add-in
  finds the new copies when it opens such an assembly (the file whose path ends the same
  way, in a folder of the same name at least), but check the assembly out, save it, and
  check it in, so it names them for good.

## Yorg: test data

The site's second app, **Yorg** (the switcher is at the top left), is for the team's
test data: upload a CSV from a hotfire or cold flow, and plot its channels
together on one time axis. Help, in Yorg's top bar, has all of this on one page, with
the keys.

- **Upload a file** (Upload data, or drop it on the page): a column of times and a
  column per channel (PTs, TCs, load cells, valve states). Yorg works out the rest: the
  delimiter (comma, tab, semicolon, spaces; decimal commas too), notes above the column
  names, units (`PT-1 (psi)`, `PT-1 [psi]`, a row of units under the names, units written
  with every value like `23.958 V`, or a name ending in one, `Pressure PSI`), and
  which column is time and in what format (seconds, milliseconds, Unix time, or dates
  and times). Channels logged at a slower rate in the same file keep their own times; a
  text column becomes a state (CLOSED/OPEN, a mode; a valve logged as closed, 1, fault,
  open reads closed = 0, open = 1, fault = 2) or, if it's mostly empty, events,
  like a sequence's IGNITION, which show as markers. If it guessed wrong, change how it's
  read on the dataset's About page: the file is kept as it was uploaded.
- **Folders:** New folder makes one (a test campaign, a day of cold flows). Drag datasets
  onto a folder, or onto a folder above in the path at the top, or check some and Move
  to…. The list shows each dataset's size, and Find datasets looks in every folder.
- **Deleting:** check datasets and Delete… to delete them together (or delete one from its
  About page): your own, or anyone's if you're an admin. Deleted datasets wait in Deleted
  datasets, at the foot of the list: Restore one, or check several and Restore them
  together, back in their folders.
- **Plot:** click a channel to add it to the selected plot (click it again to take it
  off), shift-click for a plot of its own, or drag it onto one. **Group by**, under the search
  box, groups the channel list by part (or what they start with: PT, TC), value, or unit, and
  the arrow beside it sorts A to Z or Z to A. Each unit gets an axis
  of its own, so thrust, pressures, and valves share a plot, each on its scale (psi on
  the left, lbf on the right, the valves further out); drag a channel in a legend onto
  another axis, a new one, or another plot. Plots share the window's height, the time
  window, and the cursor. Drag across a plot to zoom to that time (shift-drag: a box),
  right-drag to pan, scroll to zoom; arrow keys, Home (everything), and Backspace (back)
  work too. The legend reads each channel's value at the cursor.
- **Calculated channels:** New calculated channel (under a dataset's channels) makes one
  for the whole team from an expression, like `[LC-1] + [LC-2]` for total thrust or
  `where([FM-FU] > 0.05, [FM-OX] / [FM-FU])` for O/F while fuel flows; `ddt`,
  `integral`, `smooth`, `avg`, and the usual math are there too. It shows in every
  dataset that has the channels it uses, and plots like any channel. One can use
  another by its name: make `mdot` once, then CdA as
  `[mdot] / sqrt(2 * 997 * ([PT-1] - [PT-2]) * 6894.76)`, never one that comes back to
  itself. Comparing datasets (two loggers' files of one test, say), one can use channels
  of more than one of them: it's worked out on the first one's times, with each lined
  up as it's shifted on the page, and listed under **Across datasets**. The expression's
  box colors channels, calculated channels, and functions, and colors parentheses by
  depth, boxing the pair at the cursor (and marking one without a partner) so you can
  see what goes together. Masks can use calculated channels too.
- **Scale, label, and line up:** a channel's settings rename it and set its color, a
  scale and offset (volts to psi, psi to bar) with its unit, its axis, and lines or
  steps. Set T0 (type a time of day or a Unix time, click the plot, or pick an event like
  MOV OPEN) and time reads T−10, T0, T+15; drag its line to move it. Unix-time data reads
  as time of day in UTC (or your computer's zone, in Options) until then. Add markers
  (drag them to move them) and fix an axis's range. Compare with another dataset to
  overlay two tests, shifted in time to line them up: it opens in the folder of the test
  you're looking at, and you go into a folder, back up by the path above, or type a few
  letters of a name to find it in any folder.
- **Masks:** Mask makes a test on channels, like the main valve open or a pressure over
  its redline: pick a channel, a comparison, and a value (a valve's OPEN, by name), or
  write one like a calculated channel (`and([MOV-OX] == 1, [PT-CHAMBER] > 450)`). A mask
  shades the plots where it holds, and can hide data everywhere else (Hide, in the list
  on the left); a compared test is masked by its own channels.
- **Split a file into its tests:** Split makes a dataset of each test in a file of
  several: where a mask holds (from a second before each valve opening to two after, say,
  with chatter joined and blips left out), cut at times you type or at your markers. Each
  test's time can start where its valve opened. They go in a new folder next to the file,
  or in a folder there is, chosen from the datasets' folders (it opens where the file is,
  and New folder makes one there). The file stays as it was.
- **Labels:** Label (or L), then click a plot: a label with an arrow to the data there.
  Drag the label to move it, or the arrow's tip to point it somewhere else; double-click
  it to change the words, or right-click it for more.
- **Setpoints:** Setpoint, then click a plot at about the level: a dashed line across the
  plot at a value on that axis, like a target pressure or a redline, with no calculated
  channel needed. Type its exact value and a label (Redline: 500 psi) in the box that
  opens. It's listed in the legend under its axis's channels; click it there, or
  double-click or right-click its line, to change or remove it. Views and links keep it.
- **Measure:** Measure (or D), then click two points on a plot: the time between them,
  the change, and the slope (per second). Click on a channel and the second point stays
  on it; Esc clears the measurement.
- **Save a view** for everyone, and open it with another test's data: the same plots,
  with that test's channels of the same names (More > Use with another dataset picks the
  test from the datasets' folders, starting in the folder of the view's test). A dataset's
  views are listed on its page (Saved views); open one and Save as a new view to keep your
  changes. Export the plots as an image (labels and all), the samples in view as CSV, or a
  video (MP4) of the time in view played at 0.1× to 2×, with the time from T0 in the corner and
  each channel's reading in the legend: the channels draw in as time passes, or a cursor sweeps
  across them whole. It's made in the browser (up to 1080p, 30 fps), with a bar and Cancel.
- **Averages, lows, and highs:** Options > Show average values, Show min values, and Show max
  values put each channel's under it in the legend, over the time in view (without what masks
  hide; valve states have none). Views and links keep the choice, and exported images and
  videos show them.
- **Views' folders:** the Views tab keeps views in folders of their own (not the datasets'),
  and works as the datasets' list does. New folder makes one where you are; open one to see
  what's in it, with the way back up above its name, and rename it, or delete it once it's
  empty (your own folders, or anyone's if you're an admin). Drag views or folders onto a
  folder (or a folder in the way back up) to move them, or check views and Move to…, or
  Delete… to delete them together, for good (the data stays). Only whoever saved a view, or
  an admin, moves or deletes it. Find views looks in every folder (names, folders, notes,
  and data), and says where each is. A view's folder is also picked when you save it, by going
  into it as the Views tab does (or finding it by name, or making a new one where you
  are with New folder), or later with More > Rename or move.
- **Copy link** (beside Save view, on a dataset's or a view's page) to send someone what's
  on screen without saving a view: the plots, the tests compared and their shifts, the time
  in view, T0, and the rest. Whoever opens it sees those plots as unsaved changes, and can
  Save view to keep them; on a dataset's page they become the plots their browser keeps for
  it.
- **Scripts:** a Python notebook. Its cells run
  one at a time in the notebook's variables, so the cell that loads the data runs once and
  the ones after it as often as you change them: Shift+Enter runs a cell and goes on, Run all
  runs them in order and stops at one that fails, and each cell's output is under it. Text
  cells are Markdown. After Escape, Jupyter's keys move between cells and add, delete, and
  turn them into text or code (the keyboard button in the notebook's bar lists them). A script
  works on the tests attached to it (Data, beside it; Attach a test picks one from the
  datasets' folders, starting in the first one's): their channels are listed there, and a
  click puts one in the code (`yorg.channel("PT-TANK")`, or with `dataset="Hotfire 4"` for
  another test). Beside it too, the **Reference** says what the `yorg` module has: each name
  with what it does, found by a word, and an example that **Insert** puts in your code. The editor
  colors Python, folds, finds and replaces (Ctrl+F), and suggests as you type: channels in
  quotes, what the module has after `yorg.`, and what your variables have, from the running
  Python (`pt.` offers `values`, `t`, `si`...); hovering a name says what it is, and a syntax
  error is underlined as you type it. Work them over with NumPy, SciPy, pandas, matplotlib, and
  CoolProp (pure-Python packages install from PyPI with micropip); `yorg.plot` draws on Yorg's
  plots, matplotlib's figures show as images, and `yorg.download` offers a file to save. Python
  (Pyodide) runs in your browser, sandboxed from the site, and stays open while the tab does:
  come back to Scripts and its imports and the channels it had are still there. While a
  script's open, Python gets its slow imports ready (CoolProp's first import reads its whole
  fluid library: 20 seconds to a minute), so Run can go straight away; Run while Python's busy
  and the run waits, saying for what. As it runs, the output says each step (loading
  packages, importing a module, running your code) and how long it's taken, and after, how
  long the run took and where the time went. Scripts are kept for everyone in folders
  (chosen above the script from the scripts' folders, where New folder makes one, or dragged
  onto one in the list of scripts), with their tests, as .py code with a `# %%` line starting
  each cell (as VS Code and
  Spyder read them); upload .py files as scripts and download scripts as them. Anyone can
  open and run a script; only whoever saved it (or an admin) can change or delete it, and
  saving someone else's keeps a copy of your own.
  Examples to start from: a channel's peak, an injector's CdA, ullage gas from CoolProp, a
  spectrum, and more.
- **Python on a dataset or a view:** **Python** on its page docks a notebook
  beside the plots, started on what they show: its cells work on the page's channels, with
  `yorg.window` the time in view (as it is when a cell runs), and what they `yorg.plot` goes on
  the page's own plots, on the same time axis (× takes one off). Drag its edge to widen it;
  the book opens the Reference in the notebook's place, and **Open in Scripts** keeps it as a
  script. **Model** runs a model on the test over the time in
  view, and links back to it.

## Piper: P&IDs

The site's third app, **Piper** (the switcher's at the top left), draws the team's fluid
systems: P&IDs of the test stands, the vehicle's feed system, and the GSE, with the parts
the team uses, each tagged and described, lines in their fluids' colors, and valves in the
colors of their normal states. Help, in Piper's top bar, has all of this on one page, with
the keys.

- **Diagrams**: in folders, as Yorg's datasets are. **New folder** makes one where you are;
  open one to see what's in it, with the way back up above its name, and rename it, or delete
  it once it's empty. **New diagram** makes one, empty or from an example (a pressure-fed
  engine's feed system, a cold flow, a pressurized flow, or Vespula's prop system), in the folder you're in. Drag
  diagrams or folders onto a folder (or a folder in the way back up) to move them, or check
  diagrams and **Move to…**. Everyone can open, edit, and move every diagram, and make and
  change folders; whoever made a diagram (or an admin) can delete it, checked ones together
  with **Delete…**, to **Deleted diagrams**, where they're checked and restored together.
  **Find diagrams** looks in every folder, in names, folders, and the tags on each drawing:
  PT-101 finds every diagram it's on, each says its folder, and each opens at it. A diagram's
  name, at the top of it, renames, moves, or describes it: its folder is chosen from the
  diagrams' folders, starting in the one it's in, and New folder makes one there. In a diagram,
  **Find a tag** (Ctrl+F) goes to a part by its tag (PUREG, PT-101) or what it is, on whichever
  page, and **Parts** opens every part of the diagram in a table on a page of its own (in a new
  tab): click a column to sort by it, show only valves, instruments, tanks, one fluid, or one
  page, find a tag or a model, and save what's shown as a CSV. A tag opens the drawing at its
  part.
- **Mass**: every part, tube, and fitting has a **Mass**, a number in the diagram's unit of mass (see
  **Units**). A fitting's is said in its line's panel, under **Fittings**.
  Select several things and the panel says what they weigh together. **Parts** says what's shown
  weighs (open Instruments to see the instruments'), and the whole diagram, and counts what has no mass set rather than counting it as nothing. A drawing with
  fittings' masses is in a newer format, so a tab opened before this is told to reload.
- **Editing**: a diagram opens to be looked at. **Edit**, at the top, makes it yours to change:
  one person edits a diagram at a time, so no one's changes go over anyone else's, and the
  diagrams list and everyone with it open see who's editing it. **Done editing** saves what's
  left and lets it go; so does closing the tab, and leaving it alone for about 25 minutes (a
  laptop shut: ten). While someone else edits it, you can still look around it, read its parts,
  see a test on it, and export it, and what they save shows within half a minute. An admin can
  **Take over**; whoever had it is told, and a change of theirs after that can be saved as a
  new diagram. A diagram you've just made opens ready to edit.
- **Right-click menu**: right-click a part or a line for **Cut**, **Copy**, **Paste**,
  **Duplicate**, **Rotate**, **Flip**, **Bring to front**, **Send to back**, **Zoom to**,
  **Fit all**, **Select all**, and **Delete**, each with its key beside it. It's for what's
  selected if you right-click one of those, else just what you clicked, which it selects;
  right-click an empty spot for the drawing (what needs something to act on is grayed out).
  **Paste** puts what was last copied from a drawing in this browser (in any tab or diagram)
  where you right-clicked, and is grayed out until something is; Ctrl+V still pastes the
  clipboard, a step down from where it was copied. **Zoom to** puts what's selected, all of it
  together, in the middle of the view, a quarter of its height (or of its width, if that's
  less). On a diagram you're only looking at, it has Copy, Zoom to, Fit all, and Select all.
- **Pages**: a diagram can have pages, as a P&ID's sheets are (the vehicle, the GSE): tabs at
  the foot of the drawing, **+** to add one, and each one's **⋯** menu to rename, move, or
  delete it (undo brings it back). **Printed sheet**, with nothing selected, picks a page's
  paper: its outline shows on the drawing, border and title block corner, and the page prints
  just there; **Fit the sheet to the page** moves it to what's on it. An **Off-page connector**
  goes to another page, and a part on it (**To page**, **At**): **Go to**, or a double-click,
  goes there, and the part it arrives at lists it under **Comes from**. A part can be drawn on
  more than one page (the pressurant and propellant systems on sheets of their own, to print,
  and a combined schematic, to look at online): parts pasted onto another page keep their tags
  and are taken out of the parts list, so it has each part once; **In the parts list**, in a
  part's panel, takes one out or puts it back. Once a diagram has
  pages, a tab opened before Piper had them is told to reload rather than save one page of it.
- **Units**: **Units**, in the toolbar, says the diagram's units, "(in, lbm, lbf, psi, K, V, mA)", and picks
  each one on its own: length, area, volume, mass, force, pressure, temperature, flow, mass flow, power, voltage,
  current, flow coefficient, density, specific heat, and thermal conductance. A field takes just the number, with
  its unit beside it, and everything (the panel, the parts list, the drawing, the exports)
  converts at once. A valve's **Flow coefficient (Cv)** reads in gpm (as Kv, in m³/h). A sensor's output is a signal (volts, 4-20 mA, or mV/V) and its range. What you pick is yours;
  **Make the diagram's** saves it with the diagram.
- **Fittings and tubing**: **Ports**, in a part's panel, says what each port is (NPT, AN,
  Swage, ORB, ORFS, Weld, or Flange; 1/16 to 1 1/2; male or female, which a weld or flange isn't). Every pipe, tube, flex hose, and
  pneumatic line gets a fitting where it meets a part: male AN on the tube's side, the other
  side to suit the port, in the sizes the port and line say, with a B-nut and sleeve (not on
  flex hose). A port that's already male AN needs only the B-nut and sleeve. A small mark on
  the drawing shows each; a line's panel changes it under **Fittings**, where each side can be a thread, a **Weld**, or
  a **Flange** (a weld-to-NPT adapter, say), the worked-out choice at the top of each. Tees are fittings too.
  **Parts** has **Fittings** and **Tubing** tabs, listing each or their **Totals**, saved as
  CSV there or from **Export**. A connection is **Tubing** until it's set otherwise. Parts joined with no tube: a line's **Type** makes it one
  **Fitting** (a block at its middle), a **Screw-in** (no fitting), a **Flange** (two flanges,
  a gasket, and a bolt set), or a **Weld** (a wavy line, nothing listed), and it's left off the tubing. A tube on a
  **Weld** port is welded straight in, with no fitting; any weld has a **Filler** to set. Each fitting has a **Material**, the
  line's until it's set, and **Totals** counts materials apart. Materials are picked from FullFlow's and the
  team's (FullFlow > User-defined); one typed before
  stays as it was.
- **Parts**: drag one from the library on the left (search it: valve, PT, COPV, cav, 3x2...), or
  click it and click where it goes. Valves (ball, solenoid, pneumatic, motorized, needle,
  check, relief, regulators, burst discs, quick disconnects, 3/2 and 5/2 solenoid valves...),
  tanks (1 to 5 ports on the top and on the bottom: **Top ports** and **Bottom ports**, on the
  right; every port on its top is its ullage), bottles and COPVs, orifices and venturis, flow meters, filters, diffusers (in a line, or
  inside a tank at its port: its **Inside**, on the right), instruments,
  engines (its injector and its chamber in one: fuel and ox into its injector's top, a tap each
  side of its chamber, and up to 2 ports on each of its injector's manifolds for their sensors,
  **Fuel manifold ports** and **Ox manifold ports**, on the right; its injector's element type,
  elements, stiffness, CdAs, and material beside its thrust and chamber pressure),
  pumps, vents (a spray), tees, manifolds (2 to 8 outlets: **Outlets**, on the right), a
  box for anything else, shapes and arrows, notes, regions, a legend, a title block, and pictures of your own (a PNG
  or a JPEG of an injector or a TCA, up to 5 MB: drop it on the drawing, or **Choose a picture…**
  on the right; it keeps its shape as it's sized, and the exports have it). What works a valve is
  on a stem above it: a handle, or a box with S (solenoid), P (pneumatic), or M (motor). A
  pneumatic valve's P box has a port on its top for the air that works it: a line drawn to it is
  a pneumatic signal, follows the valve when it moves, and carries none of what flows through the
  valve (FullFlow leaves it out). The 3/2
  and 5/2 solenoid valves are drawn as pneumatic schematics draw them (ISO 1219): a box for each
  position, the solenoid at one end and the return spring at the other, their ports numbered as
  ISO 5599 numbers them, and the position they're in tinted in their state's color. An
  instrument is a bubble with the letter of what it measures in it, whatever its tag says (P
  for pressure, T for temperature, F, W, L, Z, PD), and its whole tag at its side;
  a duplicated or triplicated transducer is two or three bubbles on one tap, reading PT-101A,
  PT-101B (and C). Each part is tagged with the next number free (PT-3); **R** turns it, **F**
  flips it (its words move with it but still read forwards: a flip never mirrors them, and a
  note's, a region's, a legend's, or a title block's stay just as they were), and where parts overlap, **Bring to front** (**]**) and **Send to back** (**[**,
  under the lines too) choose which is on top. Drag the round handle at a selected part's corner (or type its **Size**, in percent)
  to draw it at any size from a quarter of its own to four times, and give it a **Label size**
  of its own, in percent too. Tanks, dewars, bottles, COPVs, spherical tanks, and manifolds
  have square handles on their sides and corners instead, to stretch them wider or taller (a
  manifold's ports spread out along it); **Size** still sizes them as a whole. A **Text** note dragged
  by its square handle becomes a block of that size, its words wrapped, in bold, italic, a serif
  or monospace font, aligned, and boxed as you choose.
- **Shapes**: the library's **Shapes** (search _cosmetic_) are rectangles, rounded rectangles,
  ellipses, triangles, diamonds, lines, arrows, and double arrows, drawn for how the drawing looks.
  Drag a selected one's square handle to size it. On the right, a shape has a **Fill** (none until
  you pick one), an **Outline** color, an **Outline style** (solid, dashed, dotted, or none), a
  **Weight**, and a **Transparency**; a line or an arrow has its **Arrowheads** (none, at its end,
  its start, or both), a **Direction** (level, or corner to corner across its box, so sizing it
  sets its angle; **R** turns it upright), a **Color**, a **Style**, a **Weight**, and a
  **Transparency**. Black and white are the page's ink and paper, so they read on a dark page too.
  Shapes aren't part of the system: lines route straight through them and labels sit on them, and
  the parts list, the legend, Find, and FullFlow leave them out. The exports have them, see-through
  as they're drawn.
- **Lines**: drag from a part's port (the dots on it) to another's, to a line (a tee), or
  anywhere. Lines route themselves around parts, leaving each port the way it faces, and stay
  as they are until their parts move. Drag a segment to move it; **Route automatically** puts
  it back (**Route again** tidies a line that routes itself). A line moved by hand, or brought
  in from Visio, follows its parts, unless that would tangle it (back over itself, into a port
  from behind, through a part, or round a loop it didn't have): then it routes itself again. Parts dragged together take the
  lines between them along, and a tee comes too. Everything snaps to a grid, and a part being
  dragged lines up with what its lines go to (a gold guide shows it; **Alt** drags freely).
  Lines that cross hop over each other. A new line is tubing, and a tee is the type of the line
  it tees into; change a line's type in its properties.
- **Into a line**: drop a valve (an orifice, a filter...) on a line and it goes into it;
  delete it and the line joins up again.
- **Properties**: select anything to name it and say what it is, on the right: a valve's body,
  actuation, normal state (NO green, NC red, FIP for a double-acting valve that fails in
  place), size, Cv, and MAWP; a tank's fluid, volume, MEOP, and MAWP; an orifice's diameter;
  a sensor's range, model, and what fits what it measures (a pressure transducer's output and
  MAWP; a thermocouple's type, junction, probe, and sheath; a load cell's range and mV/V output);
  a line's fluid, type, size, and MAWP; and any field of your own. Every part that holds
  pressure has a MAWP. The eye beside one shows it under the part's tag.
- **Links**: a part can link to pages about it (an FMV to its Notion page, a COTS valve to its
  spec sheet): **+ Add a link**, under its tag on the right while you're editing, takes a name
  and an address. Anyone looking at the diagram selects the part and clicks a link to open it in
  a tab of its own; a part with links has a small chain mark. Only web pages (https://,
  http://) and email (mailto:) can be linked.
- **Used in FullFlow**: a part a FullFlow network was made of has
  FullFlow's mark at its top left (hover for which networks). Changing it changes nothing there, but
  marks the network's part to refresh.
- **Fluids**: each line carries one, in its color (LOX blue, RP-1 red, GN2 green, combustion
  gas rose...); a line drawn from a run takes its fluid, and **Carry along its run** sets it
  on the lines beyond. A line's fluid and a valve's state aren't written beside them unless you
  show them (the eye, or with nothing selected, **Show on every line** and **Show on every
  valve**); a label that's the same along a run (its fluid, or a pipe's tag) is written once,
  on its longest stretch. With nothing selected, change the diagram's fluids' colors and labels, add its own,
  or set its labels' size, in percent.
- **Color schemes**: **Schemes**, in Piper's top bar, has the team's color schemes, each one's
  fluids (color, label, name, gas or not) and valve state colors: anyone makes one, and only
  whoever made it, or an admin, changes or deletes it. New diagrams start in the team's default
  (an admin picks it, and only admins change it), and
  **Colors from**, with nothing selected, gives a diagram another's; when that scheme changes,
  **Take its colors again**. A PDF can be in black and white, to print without color.
- **Saving and history**: a diagram you're editing saves itself as you go; if a save fails,
  **Not saved** beside its name says why, and it tries again on its own (too big: with your
  next change). If you saved it from another window while you had it open here, it asks whether
  to keep this one (the other stays in the history), save it as a new diagram, or load the
  other. **History** lists its revisions:
  look at one, name one (Rev B, for HF-3) to keep it as it is, or restore it.
- **Releases**: for a design review or before a test, **Release…** a revision, saying what
  it's for, to approvers you pick (at least one besides you). Each approves it or rejects it
  with why; once all of them approve, it's released as the diagram's next Rev (A, B...) and
  never changes, and editing goes on in a draft after it. One waits at a time; whoever asked
  can withdraw it. A PDF on a drawing sheet lists the releases and who approved each.
- **Test data**: pick a test from Yorg, in Yorg's folders (it opens in the folder of the test
  chosen, each test says when it was added, and a few letters find one in any folder), and
  each instrument shows its channel's value and each valve whether it was open, in a badge
  on a line to it, at the time on the timeline: drag it or play the test. A part reads the
  channel named as its tag (or its **Test channel**). **Plot in Yorg** opens the test with
  those channels plotted, and the page's address keeps the test and the time. The diagram
  opens to them again in the same browser until you close **Test data**.
- **FullFlow**: **FullFlow**, in the editor's bar, simulates the P&ID as a network in FullFlow
  (below), beside it. **New FullFlow network…** makes one, in a folder of FullFlow's you pick or
  make; **Connect to existing network…** picks one there is. Your changes here are saved, and
  FullFlow opens with the diagram on its left, asking to connect it (**Add all parts now** brings
  the whole P&ID). **Connected networks** lists the ones this diagram is connected to, to open the
  same way, with how many of each one's parts are outdated: changed here since the network took
  them. What a part is comes from the drawing: tanks, bottles, the engine, and vents hold the
  pressures; valves, regulators, orifices, venturis, and pumps carry the flow between them; lines
  and tees join into one point; and whether it's liquid or gas comes from its lines' fluids, so
  give each run of lines its fluid. An engine's **Injector stiffness** (20 %, or 0.2: the
  injector's drop over the chamber's pressure, absolute) goes with it (leave it empty when the
  injector's drawn as orifices of its own, or its drop counts twice). A relief valve goes with its **Set**
  pressure, and opens by it; one with a Test data channel of its own goes as a valve that follows the
  channel. Everything else a run needs
  (a CdA, a tank's volume and fill) is set in FullFlow. A bottle comes over as a supply at a given
  pressure: for one that blows down, click **Convert to interior node** there. **New diagram** has a cold flow, a
  pressurized flow, and Vespula's prop system (Saaketh's FullFlow model), with its run's data,
  which it adds to Yorg the first time.
- **Visio**: **Import Visio…** asks for a Visio drawing (or drop a .vsdx on the diagrams), shows
  it, and makes a diagram of it in the folder you're in, with its pages. Its valves (3/2 and 5/2
  ones too), regulators, relief valves, orifices, diffusers, quick disconnects, and sensors become
  parts (by their stencil, or by their tags: PRV, FTPT, FO-1, ODIFF), tagged with their labels,
  with their set pressures, worked as
  their actuators' letters say (a line glued to a P box ends on its air port); everything else (the vehicle, its tanks, the key, the title
  block) is drawn as Visio drew it, as figures. Its connectors become lines along their routes,
  on the parts they were glued to, carrying what the drawing's key (or their words, or their
  color) says they carry, and sized as the key says. The import lists the symbols Piper has no
  part for. FullFlow doesn't take figures: to simulate a drawing whose tanks are drawn, put Piper's
  tanks in their place. Save an old .vsd as a .vsdx first.
- **Export**: **PDF**, a page for each of the diagram's, on its printed sheet or else on
  Tabloid, Letter, ANSI D, A3, or A4, on a drawing sheet as Visio's P&IDs are (a border with its
  zones, the named revisions, and a title block that says which sheet of how many), vector and
  searchable; SVG or PNG images of the page shown; printing; and the parts of every page as a
  CSV (a valve list, an instrument list). Each can have a legend (**With a legend**, in its
  dialog): every kind of part on the page with its symbol and name, by category, then its types
  of line, its fluids, and its valves' state colors, beside the drawing (a page whose printed
  sheet is set has its legend on a sheet of its own after it, in a PDF).

## Buildflow: bills of design

The site's fourth app, **Buildflow**, is each program's bill of design: Hopper, Elytra,
Felicette 2, HETS, each with its components, by subsystem, on its vehicle, and how far each has
come through design (DCR, CoDR, PDR, CDR), build (drawings, procurement, manufacturing,
inspection), test (TRR, testing, QRR), and launch (integration, FRR, flight). Help, in
Buildflow's top bar, has all of this on one page.

- **Programs**: a card for each, with its vehicle and a bar for each phase (done, under way,
  blocked). Open one to see its bill of design.
- **The vehicle**: on a black stage, with the phases across the top. Its components are dots in
  the colors of where each is in the phase picked: gold done (through every milestone it needs in
  that phase), orange under way, red blocked, gray not started, and a small ring when it needs
  nothing in it. Under it, in big letters, how many are through the phase: in design, how many
  have passed their CDR ("18 component-level CDRs across the vehicle"); then how many are built,
  through QRR, and flown. Click a dot to open its component. The phase and the component picked
  are in the page's address, to share.
- **The bill**: every component by subsystem, with its lead, a chip for each milestone, and
  what's due next. Click a chip to set the component's status there: _Not started_, _In
  progress_, _Done_ (_Passed_, for a review), _Blocked_, or _Not needed_; a chip with a red edge
  is late. _Coming up_ lists what's due and not done, the late first, and _Recent activity_ what
  everyone's changed, and who.
- **A component** opens beside the page: what it is, its lead, and for each phase its milestones
  (status, due date or a review's day, the day it was done, and a note: a review's actions, or
  what's holding it up), who's on it (designing, making, testing, and flying it: the build
  phase's people are who's manufacturing it), and its links: CAD and drawings in Vault,
  requirements, design documents, reviews' slides (on their milestone), P&IDs in Piper, test data
  in Yorg, procedures. A link to a page of the site (copy its address: `/vault/file/12`,
  `/piper/diagrams/3`, `/yorg/datasets/7`) shows its app and the name of what it goes to; any
  other is an `http` or `https` address, which opens in a tab of its own. Anyone signed in keeps
  all of this up.
- **The build plan** (**Build plan**, on a program's page) is each component's lead time (how long
  it takes to get once it's ordered, or to make once it's started), the day it has to be ready by,
  and what it needs first (what has to be ready before it can start). From them it works out the day
  to order or start each one by, and draws it all on a calendar: the soonest to order first, so the
  long leads (six weeks or more) come to the top. It counts what to order or start now (past its
  day), what's late, what's at risk (it won't be ready in time as things stand, waiting on what it
  needs), and what isn't planned yet. Set a component's lead time (in weeks) and ready-by day in the
  plan's table or on its panel, in the build phase, and what it needs first with **What ... needs
  first** (not one that needs it). The bill marks a long lead not in hand yet with _Long lead_.
- **The BOM** (**BOM**, on a program's page) is its bill of materials, read in from the team's own
  spreadsheet: **Read in a spreadsheet…** takes an Excel workbook (.xlsx) or a CSV file, guesses
  which column says what from its headers (part number, description, the component it's for,
  quantity, vendor, cost each, lead time, link, status), and shows the lines as they'll come in.
  Each line goes to the component its _Component_ column names, or all to one component (that
  component's BOM alone). Reading it in again as the spreadsheet changes keeps what the site says
  of a part already on it (where it is, and its note). The page lists each part with the day to
  order it by (to have it when its component's build has to start, by the build plan), the long
  leads (six weeks or more), what to order now, and the cost in all; set where each is (to order,
  ordered, received) and a note (a PO, a tracking number) there. A component's panel lists its
  parts in its build phase, the longest lead first.
- **Reviews** cover several components at once: a subsystem's PDR, say, for its eight components.
  **New review**, under the bill, takes the milestone it's held at (a review: DCR, CoDR, PDR, CDR,
  TRR, QRR, FRR), a name, its day, and the components it covers (**All of** a subsystem picks
  them all). Its day is each component's date at that milestone, and **Pass…** on its page passes
  each of them there (those through it already stay as they are). Its page lists each component's
  status at the milestone and its actions, to set one apart (back _In progress_ with its actions
  to close, say); its files (its slides, its package, its minutes: SharePoint links, say); and the
  notes taken in it (**Edit notes**, in Markdown). The bill's chips and a component's panel name the
  review it's in. **Remove…** keeps a review, to bring back from _Removed reviews_. Anyone signed in
  keeps reviews.
- **Laying out a program** is the admins': **New program** starts one from a rocket's, a
  hopper's, or a test stand's layout (its drawing, subsystems, and components), or with nothing but
  the milestones. **Layout**, on a program's page, draws the vehicle from its sections (an engine
  with its nozzles, body tubes, tanks, couplers, transitions, and the nose cone, with fins, landing
  legs, or a test stand's frame), places components on it by dragging their dots, and changes its
  subsystems, components, and milestones. The name, the description, and the drawing are saved
  together with **Save**, in the bar at the foot of the window that says what isn't saved yet;
  everything else is saved as it's changed. **Remove** keeps everything said of a component, to
  **Bring back**; a milestone with anything kept on it can be renamed but not deleted; and
  **Archive…** takes a program off the list, kept as it was, until an admin brings it back.
- **The shop** (**Shop**, in Buildflow's top bar) is the queue of parts the team needs machined,
  as the machining tracker was. The cards across the top say how many hours each machine has
  waiting, and how many people can run it. **Add part** queues one: what it is, what it's for (a
  program, and one of its components, or neither), the machine, its material, how many, about how
  many hours they'll take in all, links to its drawing and CAD (a web address, or a page of the
  site's own like `/vault/file/12`), who asked for it (you, unless you say), who's making it, and
  when it's needed. Anyone can change a part, or move it along: queued, in progress, blocked (say
  why in its note), done. **Remove** takes a part off the queue and keeps it: **Show parts taken
  off the queue** puts it back. A part for a component shows on the component's panel, in its build
  phase (_In the shop_), and **Queue a part for it**, there, starts one for it. **Who's trained**
  is each person's level on each machine (0 not trained, 1 supervised only, 2 runs it on their
  own, 3 trains others): set your own there, and admins can set anyone's. Those at 2 or 3 are who
  can make a machine's parts, and the queue names them. It's also where each person is trained:
  each place the team makes parts in, such as a department's machine shop or a makerspace, has
  training of its own, so you say your level at each the same way, from 0 not trained to 3 trains
  others there. **Trained at** shows only who's trained at one place, those who train others there
  first. Admins add, rename, and retire machines and places (**Machines and places**); a retired
  machine takes no new parts, and a retired place isn't offered, keeping who was trained there.
  **Export CSV** saves the queue and who's trained as a spreadsheet.

## FullFlow: fluid networks

FullFlow (`/fullflow`) draws the team's fluid systems as networks of FullFlow's components, for
the systems a P&ID can't say enough about, and simulates them. It's everyone's: anyone signed in
opens it from the switcher or the site's own page, and makes and edits networks. Only FullFlow's
**analysts** run, fit, and sweep networks, as runs take the server's time; for anyone else **Run**,
**Fit to Data**, and starting a sweep are grayed ("Only analysts can run networks. Ask an admin."). An admin makes
analysts under **FullFlow analysts** on Admin > Vault Access (being an admin doesn't make you one),
and Admin > People marks each with an "analyst" badge. An analyst runs one thing at a time: a run
waits for their fit to finish or be stopped, and a fit for their run, and all of them for their sweep.

- **Networks** are in folders, as Piper's diagrams are: **New folder**, **New network**, drag
  networks and folders onto a folder (or choose some and **Move to**), and **Delete** (they go to
  **Deleted networks**, where whoever made one, or an admin, restores it). **Duplicate** makes a
  copy that keeps its links to Piper but not the Yorg folder its runs' results go to.
- **Examples:** a new network starts empty, or with an example (**Start with**), to learn from or change. Its
  description says what it shows, and a finished run of it is in **History**, so there's something to look at
  before anyone runs anything (making one doesn't take an analyst; running it again does):
  - **Simple blowdown:** a nitrogen bottle, an orifice, and the atmosphere. Its orifice's CdA is a wrong guess, and a
    made-up test (with noise) says so: **Tests/Studies > Fit to Data** finds the right one, 2 mm². **Tests/Studies >
    Sweeps** has a finished sweep of the same CdA.
  - **COPV blowdown:** a composite tank with its liner and overwrap, emptied through a control valve. Sequences run
    the valve: a PID holding a pressure, a guard that closes it when the gas gets cold, and an abort.
  - **Self-pressurized nitrous:** a tank under its own vapor, through a main valve (on a timer) and an injector.
  - **Water hammer:** a valve shut fast on a long line of water, cut into segments.
  - **LOX chilldown:** liquid oxygen boiling its way down a warm tube, the tube and its wall in segments.
  - **Pump and turbine:** solved steady, the turbine's side in a supernode. Nothing links the two: their powers were
    matched by hand.

  Each is in different units, and every number in them is a round one, made up. The results over time are
  tests in Yorg, in a **FullFlow examples** folder: the first time anyone makes an example, they're added there, and
  every network made from it uses the same ones. So deleting an example's run from History leaves its test in Yorg.
  Runs you make of an example go in that folder too, until **Export > Set Yorg path** puts them elsewhere.
- **The editor:** everything is drawn in black. Nodes are boxes (a boundary node, a box in a box)
  and edges are circles; a solid part's outline is thick, and an electrical one's box has
  shaded corners. Node boxes are empty; an edge's circle shows its type. Drag a block from the library
  on the right (a column for each domain, Fluid and Solid, with Electric and Custom to come; a row for interior node,
  boundary node, and edge) onto the canvas,
  or click it. An edge's **type** (a valve, an orifice, ...) is picked in the inspector below, and
  decides its settings. A fluid node has no type: give it a **volume** (inside the network), a
  **pressure** (absolute), and a **temperature**, which a new node starts without, and what it
  holds, its **Fluid concentration**: **+** adds a row, a fluid (from those the network uses,
  Properties > Fluids; a new node has its first row ready) and its fraction, from 0 to 1, adding up to 1; the switch beside the title
  says whether they're by mass or by volume. Every fluid node has the same
  fields, whatever it holds and wherever it came from. What it holds decides how it's worked out: a gas
  stores its mass and energy, a liquid with a gas over it is a tank (the liquid at the bottom, the gas its
  ullage), and a liquid alone doesn't compress, so what flows in flows out, mixed with what its volume
  holds (unless **Compressible liquids** is on: Water hammer, below). **Flow goes either way** through every edge, at the temperature and density of the end it comes
  from, so an outlet whose pressure rises above what's upstream flows back in, at the outlet's own
  temperature. To stop it, set a gas valve's or a regulator's **Check valve** to yes. (A turbine and a nozzle only run
  forward in FullFlow; a run says when one was pushed backwards.) No node has a wall: draw a solid
  and a convection edge for one. For now a node runs with one liquid and one gas at
  most, and user-defined gases are kept but not run. A network from before nodes held fluids is read
  with what each node held filled in (a junction's from upstream); give each the values it's missing.
  A custom part has fields of your own (a name, a value, and a unit each) instead.
  **Solids** (the Solid column) hold and move heat. A solid node inside the network has a
  **temperature** (at the start), a **material** (from those the network uses, Properties >
  Materials), and its **mass** or its **volume**: type one, and the other's worked out from the
  material's density and grayed (empty it to type the other instead); its **Heat source** is a
  boundary value (watts put into it: a constant, rows, a CSV file, or a Yorg channel). A solid
  boundary node holds a temperature. A heat edge's type is **Conduction** (between two solids,
  picked for you: its area and the distance through), **Convection** (between a solid and a fluid:
  its area, and a coefficient you give, or one of FullFlow's correlations: Natural
  convection or Churchill-Chu, with the surface's characteristic length, or Gnielinski,
  Petukhov, Sieder-Tate, or Dittus-Boelter, from the flow past it: a segment's own (below), or, for a node in one piece, the
  average of what flows in and out, through the **Inner diameter** you type, with its **Absolute roughness** for the first two), or **Radiation** (between
  a solid and a fluid: its area, the view factor, 1 until you type one, and each side's
  emissivity); the types its nodes rule out are grayed, and its circle shows CD, CV, or R. A solid
  boundary connects only to solids inside the network; heat to the surroundings is a fluid boundary
  node and a convection or radiation edge to it. Heat into a gas junction's gas, or a tank's ullage,
  warms it; a liquid, a boundary, and a held node stay at their temperature. A solid's
  specific heat and conductivity are its material's at its starting temperature.
  **Auto Segmentize**, under the settings of a node inside the network, cuts it into segments: a long tube, or its wall. Tick
  it, say how many, and give its **Length** (and a fluid's **Absolute roughness**). A fluid node's segments share its volume and are
  joined by lines, as wide as a round tube of its volume and length; a solid's share its mass and heat source, joined by
  conduction. They're drawn in a dotted box that moves as one, numbered; click one for its name (*Tube-segment-1*,
  *Tube-edge-1*), its share, and what a test measures it by. Runs, Yorg, and the script use those names. What flows in goes to
  the first and leaves the last; drag a wire to another segment for a tee. Click the dotted box for a point on each of its 4
  sides. A wire from a node to a segment is one edge; from a node to one of those points, an edge to every segment; and from one
  dotted box to another, segment to segment, which gives both the same number (the one the wire's drawn from decides), and
  FullFlow asks before a change that would lose a segment's test channels. It's the same for fluids and solids. Edges drawn
  together are set up as one: heat edges share the **Total area** you type, and fluid edges each have the settings you type.
  More segments are closer and slower: 5 to 10 is a good start. In a
  wide gas vessel (a COPV), friction from one segment to the next can be too little for the solver to work with. A run over time
  then treats the vessel as lossless between its segments: they share one pressure, and friction and the gas's inertia between them
  are left out. It says so as it starts, and in its Assumptions. A node with a liquid and a gas can't be segmentized yet.
  Besides Yorg's edges, a fluid edge can be one of FullFlow's: a **Pump** (liquid: its speed, its
  rated speed, its head at no flow, **Shutoff head**, and at its **Rated flow**, **Rated head**, and
  its efficiency; it reports its head and power), a **Gas line** (length, diameter, and absolute
  roughness; it reports the gas's velocity), a **Gas turbine** (its speed, its flow parameter, the flow
  it passes per unit of upstream pressure over √(R·T), and its efficiency; what its shaft takes cools
  the gas past it, and it reports its power), or a **Nozzle** (its throat area and expansion ratio,
  out to its downstream node's pressure; it reports its exit Mach number, pressure, and velocity, its
  thrust, and its specific impulse). Speeds stay as set through a run. Anchoring one to a measured
  flow fits a pump's shutoff head, a gas line's fittings' loss coefficient, a turbine's flow parameter, or a
  nozzle's throat area.
  **Sizes** start blank, and red until you type them. The switch at the start of a valve's, orifice's, or injector's size picks
  how: a **CdA**, a **Cv** (a Kv, where the units have that), or a **Cd** and an **orifice diameter**. It's kept as a CdA; a Cv
  is the CdA that passes the same water, so for a gas it's approximate. A **line's** friction is worked out as it runs, from its
  **Absolute roughness** and its Reynolds number (Colebrook's equation; laminar below 2300, and a blend up to 4000). A network
  from before had a friction factor there: type each line's roughness.
  A **Relief valve**, in gas or liquid lines, is shut until its cracking pressure, opens in proportion
  to the pressure past that, and is fully open at its **Set pressure** (both gauge pressures, as on its
  nameplate). Type its **Cracking pressure** or its **Cracking margin**, how far below the set pressure it
  cracks, as a percentage: the other is worked out and grayed (clear one to type the other). It carries what's at its ends; straight from a tank with an ullage to an outlet
  that's the gas, so for the liquid put a node that holds it between them. It closes the way it opened, or, with a **Reseat pressure**, holds its opening
  as the pressure falls and shuts at that. With **Stay open after pop** ticked, it goes fully open as it cracks
  and stays open for the rest of the run. Each run says when it cracked, when it was fully open or how
  far it got, and when it shut (over the canvas as the run ends, and under the run in **History**).
  **Text** and **Shape** put notes on the drawing. Hover over a node for its 8 points: drag from one
  onto an edge to connect them, or from an edge's free end onto a node (an edge's first connection
  is its inlet, and the arrow shows the flow); drag from one onto another node to put a new edge,
  with no type yet, between them, or let go over nothing for a new edge and a new node there. Click a wire to select it, then Delete (or right-click > Delete)
  disconnects it; the edge stays. A wire between two solids, or a solid and a fluid node, is a heat
  edge. A red dot marks a part with no type yet, or an edge that isn't connected at both ends.
  Click a part to set its name (no two can share one, as FullFlow needs), its settings, in the
  network's units, and its description (hover over a field's name for what it is); with nothing
  selected, set the network's name, description, and units (Piper's unit menu: a unit for each
  quantity). Pressures are always absolute (psia, bara). Drag to select several; Space or the middle button drags the view, the wheel scrolls,
  and Ctrl or ⌘ with the wheel zooms, as does − 100% + in the header (click the level to fit all).
  Find a part by its name in the header's box (Ctrl+F). Right-click for Cut, Copy, Paste, Duplicate,
  Rotate, Flip, Bring to front, Send to back, Zoom to, Fit all, Select all, and Delete.
- **Boundary values:** a boundary node's pressure and temperature, and a valve's timer's position, are in
  the inspector: type a constant, or click the arrow at its
  right to **Upload a .csv** (two columns: time in seconds, then the value in the field's unit; a
  header row is fine; at most 5000 rows) or **Link a Yorg channel** (pick a test, then a channel,
  and where in the test the run starts: the test's T0 if you've set one in Yorg, else its first
  sample. **Select from file** beside it shows the channel: scroll to zoom, drag to pan, click
  where the run starts (the run's length is shaded), then **Use this start**; Escape goes back). **+** under the
  box adds a row, with a time column: the value ramps between rows. Hover over a row's cell under
  the arrow for its trash can, to take it out. A Yorg channel's unit comes from its name (PT-101
  (psig)): psig, and plain psi or bar, are read as gauge, so the atmosphere is added; a valve's position is 0 closed, 1 open, and its channel is its command, read with the
  valve's **Closed command** and **Open command**: what the channel reads there.
- **Supernodes** clear up the main diagram: click the gem in the parts menu, double-click it on the network to open it, and
  add parts in it, or another supernode. Parts already on the network go in one by dragging them onto it, by right-clicking
  them selected and picking **Create supernode**, or by dropping the gem on them. Drag a line from anything outside to the gem, then connect it in there. **Expel contents** puts everything back
  on the main diagram. A network runs the same with or without them.
- **Sequences** control the valves as a transient run goes, and are drawn on the network with its parts. **Timer**,
  **Control link**, and **Abort run** are in the last column of the parts menu. Drag from a sequence's points to
  the part it reads and the valve it controls, or select those first, then click **Control link**. A timer moves its valve at
  set times. A link's **Function** is **Bang bang control** (the valve opens and closes as the reading crosses your
  values), or **Bounded control** (kept at a position while the reading is past a value), each after a delay if you
  set one. A valve switched to **Throttle**, in its inspector, has its **CdA by position** in a table, and can also have a **PID** or
  an **LQR control loop**, which holds a target (**Work out gains** finds the LQR's from two short runs), or a **Fixed
  schedule**, its position by the reading, from a table. **Abort run** ends the run once a reading passes a value, and keeps
  what ran. When a valve has several, **Priority** ranks them: the highest with something to say at the moment controls it.
  With none, and in a steady run, a valve is at its **Fixed position** (0 closed, 1 open). Click a sequence's line, then press
  Delete (or right-click > Delete), to disconnect it.
- **Running it:** **Properties**, beside Run, has tabs: **Solver** switches between steady (one
  operating point) and transient, and sets the run's length and time step (grayed for a steady run)
  and solver residual (the most residual the solver accepts at each step: 1e-6 by default; smaller is
  closer and slower); **Models** picks real gases (the default) or ideal ones, and whether liquids compress; **Fluids**
  and **Materials** pick the ones the network uses, from FullFlow's and the team's (tagged
  [custom]): a node's lists offer only these; **Units** is the unit menu, laid out. **Run**, the blue button first in the header, opens a dropdown: **Overwrite last run file** or **Run in new Yorg
  file** (**New file** for a steady run). A transient run's results go to the network's Yorg folder
  (**Export > Set Yorg path**) as a test, "Feed system run 3"; overwriting replaces that test (the
  old one goes to Yorg's deleted datasets). A steady run stays in the network: its values are shown
  beside each part (pressure, and temperature where there is one, at nodes; mass flow at edges).
  **History** lists every run, with its Yorg test or **Show its values**, and **Assumptions**: every
  setting the run took at its default, and what its model leaves out or simplifies; its red × deletes a run,
  once you say so, and its Yorg test with it (in Yorg's deleted datasets, where it can be restored). A red dot on a part means
  it keeps the network from running (no type, an end not connected, a setting past its limits); an
  orange one means Yorg isn't set (a channel not picked, or its test gone); Run shows them too, with
  its options grayed and the reason in its dropdown (no Yorg path is orange for a transient run).
  **Export > Export last run as .csv** saves the last run's results, steady or transient.
  **Export > Export FullFlow script as .py** saves the script it runs, once nothing keeps the network from running.
  **Export > Open Yorg** opens Yorg beside the network, at its last run (grayed until one's kept):
  drag the divider to resize. The row above Yorg's buttons lists the network's runs, with **Close** at
  its end: click one to plot it (the plots stay), shift-click another to draw it beside, dashed;
  right-click one to **Delete** it, as History does. Selecting a part draws its traces bold, clicking a trace selects its part, and deleting a
  part takes its traces off the plots (the test keeps them). Script's dock stays under FullFlow.
  Beside FullFlow, Yorg's channels are listed under its plots. A transient run opens Yorg as it
  starts and plots it as it goes, over the last run (dashed), then its test once it's kept.
  Each run writes every part's outputs and more, as channels named "Part · Quantity": pressures,
  temperatures, densities, enthalpies, vapor pressure margins, a tank's liquid and gas masses and
  mass fractions, fill, flows by mass and volume, pressure drops, effective CdAs, a line's velocity
  and Reynolds number. A steady run's every value is under **History > All values**.
  **Script** shows, under the canvas, the FullFlow code a run runs, with **Copy** and **Download**;
  it changes as the network does. What Download gives runs on its own, with its data in it: install Python and the packages it
  names, run it, and its results are in a CSV file beside it. Yorg beside a network starts with a plot of its pressures and one
  of its flows (and of ΔPs and temperatures, where they're measured); what's measured is dashed, in
  the color of what it's compared with.
- **Water hammer:** tick **Compressible liquids** in **Properties > Models** (off by default) for a transient
  run in which each liquid node stores compressed liquid, so a valve that closes fast sends a pressure wave up its
  line. Make a long line a node with **Auto Segmentize** on (5 to 10 segments), its volume and length the line's,
  and shorten the time step (down to 0.00001 s): a run warns when it's too long to follow the wave.
  With it off, a fast valve's spike can come out far too high. **Properties > Solver** then has **Start from**:
  **Steady solution** starts the liquid nodes from the settled flow and pressures, with the boundary values and valves
  as they are at the start (a node's own pressure is then only a first guess, unless it's closed off on all sides);
  **Typed pressures** starts each at its own. Boundary nodes, gas nodes, and tanks with an ullage start at their own
  values either way. **History** lists each liquid node's highest and lowest pressure, at any time step. The run stops
  where a node's liquid falls to its boiling pressure, and keeps its results up to there: vapor in a line isn't
  modeled, nor the spike as it collapses, which can be higher than the first. Pipe walls don't stretch, so in flex
  hose a real spike is lower. A user-defined liquid needs a bulk modulus here, and a viscosity in any line. RP-1 runs
  slower than the rest.
- **Two-phase flow:** tick **Two-phase flow** in **Properties > Models** (grayed until **Compressible liquids** is on)
  for fluids that boil and condense: nitrous oxide, oxygen, nitrogen, methane, carbon dioxide, water, methanol, and
  ethanol. A bubble in a line no longer stops a run, warm nitrogen can cool until it's liquid, and each node has a **Gas mass
  fraction** and **Gas volume fraction**, in Yorg too. A tank of a liquid and its own gas (saturated nitrous, or liquid
  nitrogen pushed by warm nitrogen) stays at its boiling pressure, up and down with its temperature. **Flow while boiling** picks
  how much gets through a valve, orifice, or injector: **Dyer** (for short holes, the default) or **Homogeneous
  equilibrium** (the least). For a warm line chilling down, turn on Auto Segmentize for the line and its wall, wire one dotted
  box to the other, and set the edge between them to **Boiling**; expect its time within about 25%. A run stops where carbon dioxide would
  turn to dry ice.
- **Non-mixed tanks:** tick it in **Properties > Models** and each tank of a liquid and its own gas (liquid nitrogen under
  warm nitrogen) has a **Non-mixed tank** toggle under its concentration. On, the gas has its own temperature and the two only
  trade heat and boil or condense at the surface between them, by the **Liquid's surface area**
  and **Surface heat transfer coefficient** you type. Off, they're mixed: one temperature, at the boiling pressure. A liquid drained fast can get warmer than it boils
  here, as nothing boils inside it (a run says so), and the run stops when the liquid or the gas runs out.
- **Tests/Studies**, in the header: **Fit to Data**, **Tests**, **Sweeps**, and (to come, grayed) Monte
  Carlo.
- **User-defined** (beside Networks): the team's own gases (assumed ideal: gamma and molecular weight), liquids
  (density and vapor pressure, a viscosity if it's to run in a line, and a bulk modulus if it's to compress), and materials (density, ultimate and yield strengths, and Cp and K,
  each a value or, with **+**, rows of temperature and value, or a CSV file's from the arrow), every
  value in SI. **Add +** under a column adds one, saved once each value is typed; click a name for its
  properties, and **Edit** changes it for the whole team. Admins delete one with its red ×. **View
  database** shows FullFlow's own. Edges take none yet.
- **Against a test:** **Tests/Studies > Tests** keeps a test config for each test of the system, to
  compare several in one network: **Add a test config** (a copy of the picked one's channels), pick its
  Yorg test and where in it the run starts (**Pick test…**, **Change test…**), **Rename**, **Delete**, or
  None. The one picked is what runs and fits read. In the inspector, a part's **Measured by** rows pick
  the channel each of its sensors read in that test: a junction's pressure (and temperature), a tank's
  pressure and temperatures, a solid's thermocouple (compared, not anchored), an edge's flow meter or ΔP (a ΔP transducer's channel, or tick **From two
  pressure transducers** for its inlet's less its outlet's). A measured part has a small gauge at its top
  left. **Anchor** holds the model to what was measured, **From** and **To** seconds in the run (blank:
  all of it): an edge's CdA (a line's fittings' K) moves in each time step until its flow or ΔP matches;
  a node's pressure (and a gas's temperature, with its pressure) is held to it. An anchored part's gauge is
  filled, and its CdA says Anchored. Anchors that hold the model too tight are a red dot (a junction with
  every flow anchored, a ΔP held at both ends, a gas's temperature without its pressure). Each run writes
  what was measured beside its own channels ("Injector · Mass flow (measured)") and each anchored knob
  ("Injector · CdA (anchored)"), and **History** shows the test config, what each anchor found (**Apply**
  sets it), and how far the run was from each channel (RMS). **Tests/Studies > Fit to Data** turns up to 8 knobs
  you tick until the model best matches what's measured and not anchored, run after run, as Properties
  say (up to 30 minutes; you can keep editing, and **Stop** keeps the best so far): it shows each knob's
  start and what it found, and how far the model was from each channel before and after. **Apply** sets
  them all at once (one undo), and its best run is kept as a run of its own ("Run 4 · fit"). A setting a
  fit or an anchor found is marked **Fitted** (hover for which test config, and when) until you change it;
  ↺ beside it puts back what it was before.
- **Sweeps** (Tests/Studies > Sweeps) run the network many times, steady or over time as Properties say, and plot the
  results beside it as they come. **New sweep** steps a setting (a CdA, a pressure, a controller's gain or delay) from one
  value to another in so many points, and **+ Second setting** another with it. **Sensitivity** moves each setting you tick
  0.5% down and up, and ranks how far 1% more of each moves a result. Pick the result to plot (or click its part on the
  network), and, over time, its final, highest, lowest, or average value; under that is every run over time. Two settings
  make a map, or lines, and **Swap axes** turns it. The dashed line on a steady plot is what a linear model of the network as it is now
  would say. Click a run for everything it came to, and **Use these settings** puts them in the network (one undo). ✕ is a run
  that failed; click it for why. **Table** and **Export .csv** have the numbers, and **Assumptions** what the runs took for
  granted. Up to 400 runs and 30 minutes, keeping what it's made; it goes on if you close the page, and anyone can open
  it later from the menu.
- **Piper diagrams:** **From Piper diagram**, beside New network, makes a network of a whole P&ID,
  laid out as it's drawn. In the editor, **Import** (at the top left) lists the Piper diagrams the
  network uses by name, each with its parts' dot (below); click one for **Show**, **Add all parts**, **Refresh**,
  and **Disconnect** (its parts stay, no longer linked); **Connect Piper diagram** picks another from Piper's folders.
  **Show** puts Piper on the network's left, to edit as in Piper (its header, with **Close**; its inspector over
  its library). Drag a part (or several, selected) with the right mouse button from Piper into the network, or
  right-click it > **Add to FullFlow**; dropped on Piper, nothing happens. The keyboard goes to the side you
  last clicked. Under those is what FullFlow can't take as it's drawn, if anything. In
  Piper, the **FullFlow** button opens a network the same way, from the diagram. FullFlow sees what
  each part is (a pump in liquid lines is a pump here), with what's set in Piper. What isn't is left
  blank on a node, red until you fill it in; an edge's is at FullFlow's default, which **History**'s
  assumptions list for each run. What you fill in is the network's own: it's kept when Piper's
  changes are taken. Lines meeting are one node, a liquid line with a length is a line
  edge, and an edge brings the nodes it goes between, joining those already there. An instrument's
  channel is what its node is measured by in the picked test config (a new test config takes them
  too). Each part taken stays linked to its Piper part, at the diagram's latest save, with Piper's
  symbol in its middle (in place of an edge's own) and a small dot at its top right: blue while it's as Piper has it, gray once it's changed
  here (the inspector's **Revert to link** puts it back, and each of its values has a dot of its own),
  ringed when Piper's changed since
  (**Refresh** takes the change into the parts not changed here), and hollow when its Piper part is
  gone. A change here never changes Piper; in Piper, a part a network uses has FullFlow's mark at its
  top left (hover for which networks).
- **Vault files:** with a solid node inside the network selected, **Link Vault file** takes its mass and
  material from a part, an assembly, or a STEP, IGES, or STL file, in the configuration you pick (at first,
  the one it was saved in). It follows the file's latest version, with a dot as Piper's parts have: blue while it's as
  Vault has it, gray once it's changed here (**Revert to link** puts it back), ringed when Vault has a newer
  version (**Refresh**, in the inspector, or in Import: click the file's name), and hollow when the file is in the trash. Hover
  over the file in the inspector for more: why something wasn't filled in, or that the mass is an estimate. A solid has one
  file: **Unlink** it to link another. Linking one clears the mass and material typed before. The mass is
  SolidWorks' own, or, where Vault has none, Vault's estimate from the 3D shape, which History's assumptions
  list too (a mass typed over in SolidWorks isn't in an estimate). A part with no material gives only its volume, and its mass is
  worked out once you pick a material. An assembly's material is yours to pick, and its mass is left blank if
  any of its parts' materials isn't known; a part changed since counts once the assembly is checked in again. Materials match by alloy, whatever the temper
  (`6061-T6 (SS)` is Aluminum 6061); one that FullFlow doesn't have (316L, say) is left blank, with a button
  that adds it to User-defined. Anyone who opens the network sees the file's name and mass, even if they
  can't see its folder in Vault. On the file's page in Vault, **Used in FullFlow** lists the networks that use it.
- **Measure it in Caliper:** click into a length, diameter, area, or volume, then Vault's mark at its right (gone when
  you leave the field). Pick a file (at first, the last one you measured for this network), and it opens in Caliper on the
  right: click what to measure, then the reading to use; those the field can't take are grayed out. An area adds up every
  face you click. A solid node's volume is the whole file's, or the part's you click. A fluid node's volume is the space
  inside the faces you click: cut the part open with **Section** to reach them, and flat open ends are closed for you. A
  blue dot by the field's name says it was measured (hover for the file and version), and turns gray once the file has
  changed since. Nothing updates by itself: measure again for the new value, or type over it, which takes the dot away.
- Every change is saved a moment later, and kept in the network's history. One person edits a
  network at a time: anyone else sees it, and an admin can take it over.

[docs/fullflow.md](docs/fullflow.md) has the plan.

## Yansys: analyses

Yansys (`/yansys`) says how a part in Vault holds up: its stress, how far it moves, the frequencies it rings at, and when
it buckles. It's finite element analysis, solved in your browser by CalculiX, an open solver, and it keeps the
requirements, the hand calculations, and the results together.

**It's experimental.** It's checked against textbook solutions, not yet against another program or a test: check a margin
another way before flight hardware relies on it.

- **New analysis** picks a part from Vault (a SolidWorks part, or a STEP file), at its latest version. An outline on the
  left has everything about it, and what's selected there is set on the right, beside the part. Everything saves by
  itself, **Undo** and **Redo** work on all of it, and **History** has every version.
- **Who can edit it:** whoever made it, the people they add (**People**, at the top), leads of its part's folder in Vault,
  and admins. Everyone else who can see the part in Vault can view the analysis, solve it without keeping the result, and
  duplicate it to work on their own copy. Someone who can't see the part doesn't see its analyses.
- **Material:** pick one of the team's cards, or one Yansys comes with. A property changed here is changed for this
  analysis alone, unless an admin saves it to the team's card or as a new one: only admins change cards. **Materials** has all the cards, each with its
  source and its history. The ones Yansys comes with are mostly the design minimums of MIL-HDBK-5G, and NIST's
  measurements for the cold, with the table or figure each property is from. MIL-HDBK-5G is from 1994, and MMPDS has
  replaced it, and a few values (Steel A36, Brass 360, and some of 316 and C110) aren't checked against a source, and
  say so: before flight, check yours against MMPDS and the stock's certificate.
  A property can have a **table** by temperature, pasted from a spreadsheet, with its source; **View** shows a card's
  properties, their graphs, and where each is from. A load case with a thermal condition is solved with the material as
  it is at that temperature, and says which properties it had none for.
  A graph shows each one's stress-strain curve, drawn from its card (an approximation past yield, and it says so), and
  **Materials** compares up to four.
- **Mesh:** tetrahedrons, or a sweep (Hex20 and Wedge15) where the part's section allows it, with quadratic or linear
  elements. Set the element size, the growth rate, and how curves and thin walls are refined; leave out fillets and
  holes too small to matter (**Defeaturing**); and add **mesh controls**: face and edge sizing, a sphere of influence,
  refinement, or faces to suppress. Four quality metrics are graphed, and a bar picks out its elements on the part.
- **Symmetry** (under Geometry) solves half of a symmetric part, or one sector of a round one (one bolt's eighth of a ring
  with eight), in place of all of it. Loads are typed as the whole part's. The part, supports, and loads have to mirror
  across each cut; modal and buckling load cases need the whole part. A load or support that's wholly to one side of a cut
  is solved as if every piece had it, and the load case, the report, and the slides say so.
- **Supports** (fixed, displacement, remote displacement, frictionless, cylindrical, elastic, compression only) and
  **loads** (force, remote force, pressure, hydrostatic pressure, moment, bearing load, gravity, acceleration, rotational
  velocity and acceleration, distributed mass, thermal condition) go on faces, or on the whole part: click the faces.
- **Load cases** say which loads act together, and what each is multiplied by. A **static** one gives stress,
  displacement, and safety factors; a **modal** one, frequencies; a **buckling** one, how many times the loads the part
  takes. **Check mesh convergence** solves a static one again on a finer mesh, and says how much the answer
  changed.
- **Results** are drawn on the mesh. Click a node or an element, or type its ID, to read its coordinates, stress, and
  deformation; Ctrl+click selects more. **Section** cuts the view open along X, Y, or Z, to see inside the part, its mesh,
  or a result.
- **Requirements** are checked by a load case's result, by a sheet's value, or by someone, and each says whether it's met
  and by how much.
- **Sheets** are spreadsheets whose numbers have units, for hand calculations. A cell with a name can be used in any
  load, factor, or requirement (`=1.5*MEOP`), and a sheet can use what a load case came to
  (`=result("Proof", "max_von_mises")`) and the material's properties, at
  20 °C or at a temperature (`=material("yield_strength", 90 K)`). **Written out** shows each calculation as you'd
  write it by hand, with the numbers in.
- **Old results say so.** Change a load, a card, a sheet's number, or the part's version, and every result it affects is
  marked as old, and meets no requirement until it's solved again.
- **When the part changes** in Vault, the analysis stays on its version until you press **Move to**, which finds each
  load's, support's, and mesh control's faces on the new one and says which it couldn't.
- **Report** puts it all on a page, to print or save as a PDF. **Make slides** makes an analysis review in PowerPoint, on
  the team's template (an admin sets it there, from any PowerPoint file in the team's style), with tables and equations
  you can edit, and what's not met, not solved, or not checked under Open Points.

**What it can't tell you:** it's linear (no yielding, no large bending), one solid at a time, with no contact, bolts, or
fatigue. Yansys's own Help page (`/yansys/help`) says what that means for a part. Check every result by hand.

Solving needs Chrome or Edge 133, or Firefox 134, or newer; Safari shows analyses, and can't solve them yet.
[docs/yansys.md](docs/yansys.md) has the design and the plan.

## Deals

Once a day the site searches eBay for what the team wants, and shows the listings that would do
at the foot of its own page, as cards that slide by (or with the arrows): each with its picture,
price and shipping, condition, how far under the typical price it is (against the others found
like it), why it would do, what it's for (a link to it: a component on its program's bill of
design, a vendor's part in Vault, a part on a P&ID), how long ago it was checked, and **View on
eBay**, to buy it there. What it searches for:

- **Buildflow's components not yet procured** (through Procurement): a bought one by the part
  numbers in its description and links (`Swagelok SS-43GS4`), and by what it is; one the team
  makes by the stock its description says it's made from ("6061-T6 aluminum, 8 in OD, 0.125 in
  wall"). Those through design, and lately worked on, first. So say a component's part number,
  or its material, form, and sizes, in what it is, for its deals to be found.
- **Vendors' parts in Vault**, by their part numbers, in folders everyone can see.
- **Parts on Piper's P&IDs** that say their model (`Omega PX309-1KG5V`).

A component's links bring its CAD in Vault and its parts on P&IDs with it (a link to a diagram
found at a tag, `/piper/diagrams/3?find=PR-101`), so their deals are the component's. On a
program's bill of design, a component with deals has a small tag with how many beside its name,
and a speck of gold by its dot on the vehicle; its panel lists them under **On eBay**. ✕ on a deal
hides it for everyone, and it isn't found again for what it's for (**Undo** brings it back).
Claude says which listings would do, and why, when it's set up and less than half of its budget is
spent (so Help keeps the rest); otherwise a listing's words do.
Deals are checked again on eBay every four hours, and one sold, ended, or not checked in six hours
isn't shown. Admins see each search and check, and search at once, on Admin > Deals.

## Layout

| Path                          | What                                                                                                                                                                                                                                                                       | Status  |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `server/`                     | The server: Python, FastAPI, SQLAlchemy; Docker image. The site (sign-in, accounts, deals in `deals/`) at the top of `src/yjsp_server`, Vault in `vault/`, Yorg in `yorg/`, Piper in `piper/`, Buildflow in `buildflow/`                                                   | working |
| `web/`                        | The web app: TypeScript, React, Vite; served by the server. The frame (and the deals, `deals.tsx`) at the top of `src`, Vault's pages in `src/vault`, Yorg's in `src/yorg`, Piper's in `src/piper`, Buildflow's in `src/buildflow`                                         | working |
| `client/`                     | Vault's clients, in C#: the workspace library and the `vault` CLI                                                                                                                                                                                                          | working |
| `client/src/Vault.SolidWorks` | Vault's SolidWorks 2026 add-in ([install](client/src/Vault.SolidWorks/README.md))                                                                                                                                                                                          | working |
| `client/src/Vault.Setup`      | `Vault-Setup.exe`, the add-in's installer                                                                                                                                                                                                                                  | working |
| `deploy/`                     | The deploy script, the one-time move to YJSP, and the live server's service files; in `compose/`, a team's own site with Docker ([running it for your team](docs/self-hosting.md))                                                                                         | working |
| `docs/`                       | The site's design ([design.md](docs/design.md)), each app's ([vault.md](docs/vault.md), [yorg.md](docs/yorg.md), [piper.md](docs/piper.md), [buildflow.md](docs/buildflow.md), [fullflow.md](docs/fullflow.md), [yansys.md](docs/yansys.md)), [troubleshooting](docs/troubleshooting.md), and [hosting and deploying](docs/deploying.md) |         |

## Run the server locally

You need [uv](https://docs.astral.sh/uv/).

```bash
cd server && uv sync
```

```bash
cd server && YJSP_DEV_AUTH=1 YJSP_BOOTSTRAP_ADMINS=you@example.com uv run yjsp-server
```

Open http://localhost:8000 and sign in with the development form as
`you@example.com`, which makes you an admin. The API is at
http://localhost:8000/docs. The local database (`yjsp.db`) and files (`vault/`, `yorg/`)
go in `server/data/`, which git ignores. (A database from before YJSP is `cvc.db`, with
`blobs/` beside it: rename them to `yjsp.db` and `vault/blobs/` to keep them.)

To get the web app there too, build it once. You need [Node.js](https://nodejs.org/) 24:

```bash
cd web && npm ci && npm run build
```

To work on the web app, `cd web && npm run dev` serves it at http://localhost:5173 and
updates it as you edit. Sign in at http://localhost:8000 first; the dev server passes
API requests to it.

### Or with one command

Two scripts do all of the above. They need bash: on Windows, run them in Git Bash.

```bash
bash scripts/dev.sh
```

starts the server and the web app together in one terminal (installing what they need
first), with your own data in `server/data`. Sign in at http://localhost:8000, then work
at http://localhost:5173. Ctrl+C stops both. `bash scripts/dev.sh --seed` uses a made-up
team's data instead (the demo's: files in Vault, tests in Yorg, P&IDs, programs in
Buildflow, and four analyses in Yansys to solve), kept apart in `server/data/seeded`; `--reseed` makes it again from nothing.

Never put a development server where anyone else can reach it, on Tailscale or any other
way: its sign-in lets anyone sign in as anyone, an admin included. To show your work to
others, run

```bash
bash scripts/demo.sh
```

It builds the web app from your copy, makes the made-up team's data fresh, and runs it as
the demo, where there is no sign-in and no one can change anything, at
http://localhost:8200. With [Tailscale](https://tailscale.com/) on your computer, it also
puts it on your tailnet with `tailscale serve`, only for as long as it runs: the address
it prints reaches people on your tailnet, never the internet. Ctrl+C stops it.
`bash scripts/demo.sh --local` keeps it on your computer.

## Use the `vault` command

Vault's command line. On Windows, download `vault.exe` from the web app's SolidWorks page
(each release has it, on its GitHub release). It runs without installing anything.
Otherwise you need the [.NET 10 SDK](https://dotnet.microsoft.com/download). With the
server running, sign in through your browser, create a workspace, and work in it:

```bash
cd client && dotnet run --project src/Vault.Cli -- login http://localhost:8000
```

```bash
cd client && dotnet run --project src/Vault.Cli -- init ~/VLT --server http://localhost:8000
```

In the workspace (`C:\VLT` on Windows):

| Command                                   | What it does                                                                                                                                                                                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vault status`                            | What's new, changed, out of date, or checked out                                                                                                                                                                                                                   |
| `vault get`                               | Update the files you have here to their latest versions. `vault get <folder or file>` downloads those too, and `vault get .` everything in the current folder. Your local changes are never overwritten unless you add `--force`, and even then they're backed up. |
| `vault checkout <files>`                  | Check files out to edit them. Everyone else sees who has them. `--force` takes over a check-out on another computer: yours, or anyone's if you're a lead there.                                                                                                    |
| `vault checkin <files> -m "what changed"` | Check in changed and new files as one version                                                                                                                                                                                                                      |
| `vault undo <files>`                      | Give up a check-out. Local changes are backed up in `.vault/backup`.                                                                                                                                                                                               |
| `vault free`                              | Free up space: remove the copies here of files you haven't changed and don't have checked out. They stay in the vault, and `vault get` brings them back.                                                                                                           |
| `vault resolve <files> --mine`            | Settle a conflict (you changed a file here, and someone checked in a newer version since) by keeping yours: it's checked out to you as it is, to check in on top. `--vault` takes the vault's version instead, with yours backed up.                               |
| `vault history <file>`                    | Every version, with who changed it and why                                                                                                                                                                                                                         |
| `vault locks`                             | Who has what checked out                                                                                                                                                                                                                                           |
| `vault title <file> "what it's called"`   | Give a file a title, shown with its name: no new version, and no check-out. `vault status` and `vault history` show titles where they say more than the names do (a part number's), and `history` the names a file had.                                            |

## Tests

```bash
cd server && uv run pytest
```

```bash
cd client && dotnet test
```

```bash
cd web && npm test
```

The client and web app tests start the real server, so they need uv too. How we work
(branches, reviews, releases) is in [CLAUDE.md](CLAUDE.md).

## The live site

YJSP, with Vault and Yorg, runs at https://lucazerega.tail07089c.ts.net, on an Oracle
Cloud VM, with its demo at https://lucazerega.tail07089c.ts.net/demo. How it's hosted, how to deploy a new version (`bash deploy/deploy.sh`), and how
to look after it are in [docs/deploying.md](docs/deploying.md). To run it for your own team, with your name, your
school's sign-in, and your data, see [docs/self-hosting.md](docs/self-hosting.md).

## License

The server and the web app (`server/`, `web/`) are under the GNU General Public License, version 3
([LICENSE](LICENSE)); the `vault` command, the SolidWorks add-in, and their library (`client/`) are under the MIT
license ([client/LICENSE](client/LICENSE)). What the repository uses and carries under others' terms, and why the
server's is the GPL, is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). [CONTRIBUTING.md](CONTRIBUTING.md) says how
to contribute, and [SECURITY.md](SECURITY.md) how to report a vulnerability.
