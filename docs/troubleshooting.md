# Troubleshooting

Find your problem under the part of the site it's in, or search this page for words from the
message you saw: every error the server sends is under [What an error means](#what-an-error-means),
with its code. If your problem isn't here, see [Getting more help](#getting-more-help), at the end.

## Signing in

- **Signing in with Google says your email has no account here.** Google signs in only to accounts
  already there: one made with Google before, or an admin's invite (except at a school whose
  accounts are Google's: there, the school's addresses make one). New people join with their school
  account: click the sign-in button with the school's name. Without an account at the school (a
  mentor, say), ask an admin to invite the address you use with Google (Admin > People).
- **Signing in says your email isn't on the site's whitelist.** The admins have turned the whitelist
  on, so only the school's addresses on it, and people they invite, can make an account. Ask an admin
  to add your school email (Admin > Whitelist), then sign in again.
- **Signing in says only the school's accounts sign in this way.** The sign-in with the school's name
  takes only the school's own accounts, at one of its addresses; a personal Microsoft account, or a
  guest the school invited from outside, isn't one. Sign in on the school's login page with your
  school username.
- **You joined with Google, then signed in with your school account, and your check-outs are gone.**
  Signing in with the school's account finds your account only if its email is your school address;
  otherwise it makes a new, empty account, and what you have checked out stays with the old one. Sign
  out (in the account menu, top right) and keep signing in with Google for now: admins can't change an
  account's email yet.
- **The page says "Waiting for approval".** Your account was made when new accounts waited for an
  admin. Ask an admin to approve it (*Approve*, on Admin > People), then reload the page; or to put
  your school email on the whitelist, then sign in again.
- **The page says the account is disabled.** An admin disabled it. If that's a mistake, ask an admin
  to enable it (*Enable*, on Admin > People).
- **Google says your email address isn't verified.** The site takes a Google account only once
  Google has verified its email. Verify it with Google, or sign in with your school account.
- **Signing in says your email belongs to a different Google account, or school account.** The
  account with that email here is tied to another Google or school account than the one you used.
  Sign in with the one you used before; if you can't, ask an admin.
- **Signing in says "sign-in failed"**, after the school's name or Google's. The trip to the school's
  or Google's login page didn't finish, and the rest of the message is theirs: often it was
  cancelled, or took more than 10 minutes. Go back to the sign-in page and start again.
- **Signing in says the school's sign-in, or Google's, "isn't set up on this server".** That way to
  sign in isn't ready on the site. Use the other button, and tell an admin.
- **The web app sends you to the sign-in page.** A browser stays signed in for 30 days, or until you
  sign out. Sign in again, and you come back to the page you were on.
- **A link to Yorg's plots opens without them after you sign in.** Signing in brings you back to the
  link's page, but a link over 2,000 characters loses its plots on the way. Now that you're signed
  in, open the link again.
- **SolidWorks or the `vault` command says your sign-in expired.** Their sign-ins lapse after 90
  days unused, so a laptop in a drawer, or one gone missing, isn't signed in forever. Sign in again
  in the Vault tab, or with `vault login` and the address you open the site at; your workspace and
  check-outs stay.
- **Signing in from SolidWorks, the browser says the page expired, or the request doesn't match.**
  The *Sign in to Vault* page, which the Vault tab and `vault login` open, has to be answered within
  10 minutes, by whoever was signed in when it opened. Start signing in again, and click *Allow* on
  the page that opens.

## Vault

### Checking out and in

- **Check out says someone else has the file checked out.** One person at a time has a file checked
  out, on one computer, and the message says who and where. Ask them to check it in, or to undo
  their check-out. If they can't (gone for the summer, say), a lead of the folder or an admin can
  release it, and their changes stay on their computer: in the web app, turn on *Admin mode* in the
  account menu and click *Release check-out* on the file's page; in SolidWorks, *Take over...* on
  the Vault tab.
- **A file is checked out to you, but on another computer or in the web app.** A check-out is yours
  on one computer, and only that one can check the file in. Check it in there, or move the check-out
  here: in SolidWorks, start changing the file and Vault offers to, or click
  *Move check-out here...*; with the `vault` command, `vault checkout --force`. Changes made on the
  other computer stay there.
- **Check in says to check the file out first.** Only a file checked out to you gets a new version;
  a new file needs no check-out. Check it out, then check it in. If your check-out was released or
  taken over, Vault says who did it and when, and your changes are still on your computer: check it
  out again, settling the conflict first if someone checked in since (see [Conflicts](#conflicts)).
- **A file is read-only, or SolidWorks opens it read-only.** Files you haven't checked out are
  read-only on your computer, so two people can't change one file at once. Check it out: in
  SolidWorks, start editing and Vault offers to, or click *Check out* on the Vault tab's card; with
  the `vault` command, `vault checkout` and the file.
- **Vault stopped offering to check a file out.** It offers once per file each time SolidWorks runs.
  Click *Check out* on the Vault tab's card, or save the file, and it offers again.
- **Saving in SolidWorks asks to check the file out, or offers to save under another name.** The
  file isn't checked out to you, so it's read-only. Say Yes, and Vault checks it out and saves it in
  place. If someone else has it checked out, or there's a newer version, Vault says so and offers to
  save your changes under another name.
- **You undid a check-out: where are your changes?** Undoing puts the vault's version back, and
  copies yours into `C:\VLT\.vault\backup` first. Undoing in the web app a check-out made on a
  computer leaves its changes on that computer.
- **Get latest skipped a file.** Vault never replaces a file you've changed here, or an open file
  with unsaved changes, and says which it skipped. Check your change in, or undo it;
  `vault get --force` replaces it, copying yours into `.vault\backup` first.
- **"Can't replace ... If it's open in SolidWorks, close it and try again."** Windows wouldn't let
  Vault replace the file. Close it, and any assembly or drawing that uses it, then try again.
- **"Can't get ...: there's another file at ..."** A file that didn't come from the vault is where
  the vault's goes. Move it out of the way, then try again.
- **There's no *Edit comment…* beside a check-in's comment.** Whoever checked it in can change
  its comment, while they're still an editor of every file it has, and so can a lead of all
  their folders, or an admin. A revert's comment ("Reverted to v2: …") can't be changed.
- **A revert is refused.** *Revert to v2* (say) needs editor access, a version older than the
  latest, and the file not checked out by someone else. A lead of the folder or an admin can revert
  it anyway in admin mode, which releases the check-out.

### Conflicts

- **A file is "in conflict".** You changed it here, and someone checked in a newer version since,
  so Vault won't check it in or out until you choose. *Keep mine...* (or
  `vault resolve <file> --mine`) checks your copy out as it is, to check in as the next version, on
  top of theirs. *Use the vault's version...* (or `vault resolve <file> --vault`) replaces your copy
  with the latest, keeping yours in `C:\VLT\.vault\backup`; changes you haven't saved in SolidWorks
  are lost.
- **A copy you put in `C:\VLT` by hand is in conflict.** A copy that didn't come from the vault
  (copied in, or there before Vault was installed) is in conflict when it differs from the vault's
  latest version. Settle it the same way.
- **Check in says the assembly uses a file that's in conflict.** The message names the file, which
  changed here after someone checked in a newer version. Settle that first (*Keep mine...* or
  *Use the vault's version...*), then check the assembly in.

### Assemblies and Kenesto

- **Check in says the assembly uses files the vault doesn't have.** An assembly goes in with every
  file it uses, all or nothing. A missing file (not here or in the vault, like a part left in
  Kenesto or saved only on someone's computer) needs adding to the vault, by upload or check-in, or
  taking out of the assembly. A file outside `C:\VLT`, like a Toolbox part in `C:\SOLIDWORKS Data`,
  needs moving into it first (Pack and Go can), and a file in a folder you can't see counts as
  missing.
- **Check in names a file in `...\AppData\Local\Temp\swx...\IC~~\`, like `BMS.step.SLDASM`.** That's
  the copy SolidWorks makes of a STEP file placed with 3D Interconnect, never a real file. An add-in
  before 0.7.1 refused it; update the add-in (*Update* in the Vault tab, or Vault-Setup.exe from the
  SolidWorks page). From 0.7.1 the check-in records the STEP file itself (`BMS.step`): the one in the
  vault, or new in `C:\VLT`, nearest the assembly. If it's nowhere, or there are two of its name
  equally near, the check-in names it: put it in the vault beside the assembly, then check in again.
- **A STEP part placed with 3D Interconnect won't unsuppress, or SolidWorks says it can't find it.**
  SolidWorks rebuilds it from the STEP file, so that file has to be on this computer. Right-click the
  assembly in Browse > *Get latest*, or open it from Browse: Vault gets the STEP files it uses too.
  If the Vault tab then names the STEP file as missing, it isn't in the vault: upload it beside the
  assembly. Still missing? `%LOCALAPPDATA%\Vault\addin.log` has a line "SolidWorks couldn't find ..."
  with the path SolidWorks looked for: send it to an admin.
- **Check in says a part uses an assembly that was deleted.** The part was edited in the context
  of that assembly, so SolidWorks links it there. The add-in checks such a part in without the
  link, and the assemblies that use it too. An older add-in refuses them: restore the assembly from
  its folder's trash, check them in, then delete it again; or break the part's link in SolidWorks
  (right-click the part at the top of its tree, *External References*, *Break All*), save it, and
  check it in.
- **An assembly opens with parts missing.** Open it from the Browse list in the Vault tab, or with
  *Open in SolidWorks* in the web app: Vault gets everything it uses first, at every level, STEP
  files placed with 3D Interconnect included. Whatever the vault doesn't have, the Vault tab names:
  add it to the vault, or take it out of the assembly.
- **An assembly from Kenesto names its parts on Kenesto's drive.** Files brought over from Kenesto
  name their parts where Kenesto had them (`K:\Team\Project CAD\...`). Open
  them from the Vault tab, or with *Open in SolidWorks*: the add-in gets the vault's files whose
  paths end the same way. To keep the vault's paths in an assembly for good, check it out, save it,
  and check it in.
- **A part from Kenesto is named missing, though it's in the vault.** Vault takes each old path to
  the vault file whose path ends most like it, and takes neither when two end alike. Upload
  Kenesto's project folders as they are (`09_Hopper` stays `09_Hopper`), so the paths line up.
- **An assembly uploaded or checked in on the web doesn't list its parts.** The web app can't read
  SolidWorks files, so the assembly records no parts until it's checked in from SolidWorks: check
  it out there, then in.

### Drawings

- **Check in says a drawing doesn't show a part or assembly in the vault.** A drawing goes in only
  with what it shows, a part or assembly in the vault (or in the same check-in), and only SolidWorks
  can say what that is: the `vault` command can't read drawings, and the web app only keeps what a
  drawing's last version showed. Check it in from the Vault tab in SolidWorks.
- **Check in says to name the drawing after what it shows.** A drawing's name is its model's, or
  starts with it and goes on after a space or a symbol: `Fin.SLDDRW` or `Fin - machining.SLDDRW`
  for `Fin.SLDPRT`, but not `Fin2.SLDDRW`. That keeps it next to its model. Save it under such a
  name, then check it in.
- **An upload leaves a drawing out.** Drawings are checked in from SolidWorks, so they stay linked
  to what they show. To start one, click *New drawing* on the part's or assembly's page in the web
  app, or make it in SolidWorks.
- **A drawing's page says it isn't linked to what it shows.** Check it in again from SolidWorks,
  where Vault records what each drawing shows.

### Moving, renaming, deleting, and the trash

- **Move or rename says SolidWorks wouldn't find a file.** SolidWorks finds the files an assembly or
  drawing uses by name, in its folder or where they were next to it, so Vault stops at a move or
  rename that would lose one, and names the files that use it. To keep the links, move a part into
  its assembly's folder, or move their whole folder together; to rename a file something uses,
  rename it in SolidWorks, then check both in. To break them on purpose, when the vault is being
  reorganized, say, click *Move anyway* or *Rename anyway*: it moves, history and all, and each file
  that used it has to be pointed at it again. Get the moved file, check out the assembly or drawing
  that used it, open it in SolidWorks, and when SolidWorks says it can't find the file, browse to
  where it is now; then save and check in. Until then it opens with that file missing. The activity
  page says who made the move, and how many links it broke. A file that's checked out still doesn't
  move.
- **Move, rename, or delete is refused because a file is checked out.** Files don't move or get
  renamed while anyone has them checked out, you included: check them in, or undo the check-out,
  first. A file someone else has checked out can't be deleted until it's checked in or released.
- **Delete warns that other files use what you're deleting.** SolidWorks would miss it in the files
  that stay. Delete them together, or click *Delete anyway* if you mean it.
- **You can't move, rename, delete, or restore a folder.** A folder takes a lead of it, or an admin;
  files take editor access.
- **A name is refused.** Names have to work on Windows: none of `< > : " / \ | ? *`, no space at
  either end or dot at the end, not a name Windows reserves (`CON`, `NUL`, `COM1`...), not a
  temporary file (`~$...`), and at most 255 characters. A whole path is at most 200 characters, so
  that `C:\VLT\` and it stay under Windows' 260-character limit: shorten the name or its folders.
- **"... is taken", or "already exists".** Names are unique in a folder, whatever their case. Pick
  another name, or move the other one out of the way.
- **You deleted something by mistake.** Deleting puts it in the trash of the folder it was in,
  history and all: click *Trash* on the folder's page, then *Restore*. Restoring a file takes editor
  access, and a folder a lead; a folder comes back with everything deleted along with it. If
  something else has the name now, move or rename that first.

### Uploading

- **An upload leaves files out.** It says why for each: it's in the vault already (check it out on
  its page, then upload it as its next version), someone has it checked out, it's a drawing, there's
  a folder with its name, or its name doesn't work on Windows. Temporary files (`~$...`, `*.tmp`,
  `Thumbs.db`, `desktop.ini`, `.DS_Store`) are left out without a word.
- **An upload says the server's disk is nearly full.** Every upload has to leave 2 GB free on the
  server's disk, for the database and its backups. Ask an admin to make room (Admin > People shows
  what's using it).
- **An upload says files over a size aren't accepted.** A file can be up to the server's limit,
  which the message names (2 GB, unless the site is set up otherwise). Anything else sent at once
  can be up to 10 MB: check in or upload fewer files at a time.
- **An upload says it doesn't match its SHA-256.** The file was damaged on the way: upload it
  again.

### Access

- **Vault says you need editor (or lead) access.** Your role in that folder doesn't allow it.
  Viewers browse and download; editors also check out, check in, add, delete, restore, and revert;
  leads also release or take over other people's check-outs, and change who has access. Ask the
  folder's lead, or an admin, for the role (Admin > Vault Access).
- **A file or folder isn't there, or Vault says it isn't in the vault.** Files in folders you can't
  view don't show anywhere, and asking for one says it isn't there, not that it's forbidden. Check
  the path and the folder's *Trash*, or ask the folder's lead for access.

### Caliper

- **Caliper says it can't read a SolidWorks file.** Caliper shows the 3D view Vault for SolidWorks
  makes when a file is checked in; for other versions, the server reads the 3D view SolidWorks saved
  in the file, and some files have none it can read. Open the file in SolidWorks and click
  *Make 3D view* on the Vault tab: Caliper shows it after.
- **Caliper shows an assembly with parts missing.** The strip under the header says how many of its
  parts are shown, and the list beside the tree says why the rest aren't: a part whose file isn't in
  the vault, a file with no 3D view Caliper reads, a part kept inside the assembly (a routed tube,
  say) without a shape Caliper read, or a sub-assembly with no components. Open the assembly in
  SolidWorks and click *Make 3D view* on the Vault tab, or check it in from there: SolidWorks then
  gives Caliper every part as it shows it, those that aren't in the vault too. Parts in folders you
  can't see are left out, and the page says how many.
- **A part in an assembly is tagged as an older version, or another configuration.** Caliper has no
  3D view of the version or configuration the assembly uses, so it shows the nearest it has, and
  the tag says which and why. *Make 3D view* on the assembly in SolidWorks makes the right one.
- **An assembly in Caliper doesn't match SolidWorks after a part changed.** Caliper shows each part
  at its latest version, where the assembly last had it. It can't solve mates, so if the change
  moved what's mated to the part, check the assembly in again from SolidWorks.
- **Caliper says the server is reading other SolidWorks files.** The server reads two at a time,
  and Caliper keeps asking for a few minutes. If it gives up, wait a minute and reload the page.
- **A file's first look in Caliper is slow.** The server reads each file's 3D view a few minutes
  after it's checked in, newest first; one opened before its turn is read then. After an update
  that reads files better, or the first start with this feature, the server works through the
  whole vault, which can take hours.
- **Caliper shows a drawing's sheets as small pictures, too small to read.** Its version has no PDF:
  Vault for SolidWorks (0.6.0 and later) saves one each time it checks a drawing in. Update the
  add-in from the SolidWorks page, then open the drawing in SolidWorks and click *Make PDF* on the
  Vault tab.
- **Caliper says a drawing's model has changed since the drawing was checked in.** The PDF was saved
  when the drawing was checked in; SolidWorks redraws the views from the model's latest version
  when it opens the drawing. Open the drawing in SolidWorks, check it out, save, and check it in
  again: its new PDF shows the model as it is now.
- **Make 3D view says a part's view wasn't made.** A part with unsaved changes, or changed and not
  checked in, gets none until it is. A part loaded lightweight needs resolving first: right-click
  the assembly, choose Set Lightweight to Resolved, then click *Make 3D view* again.
- **A STEP, IGES, or STL file is slow to open, or measures wrong.** Caliper reads these in your
  browser, fetching its STEP and IGES reader (7 MB) the first time. STL keeps no units, so its
  numbers are taken as mm, and a text STL that doesn't end with `endsolid` was cut off, which
  Caliper says.
- **Caliper's mass has a ≈, or says "estimated".** SolidWorks gave none for that version (one
  checked in before Vault for SolidWorks 0.7.1, from the web, or whose view the server read from
  the file), so Caliper estimated it from the 3D view and the file's materials. It's close, but
  curved faces come out slightly light and mass overrides aren't seen. Check a new version in from
  SolidWorks for its exact mass properties. A part an assembly uses in another configuration than
  SolidWorks has its file open in gets none from that assembly's check-in: open the part itself,
  show that configuration, and check it in.
- **Caliper says a file's material isn't known.** A STEP, IGES, or STL file names none, and for a
  part of several materials Caliper can't always tell which body is which. Someone who edits the
  folder picks its material in the mass panel, for everyone. An assembly's estimate leaves such
  parts out, and says how many: open each in Caliper to pick its material.
- **Caliper's mass doesn't match what you expect.** It's what SolidWorks' Mass Properties gives for
  that configuration, overrides included: a part with no material is taken as water (1000 kg/m³),
  which the panel says. Set the material in SolidWorks and check the part in again. An assembly's
  mass is of it as it was checked in, with every component, hidden ones too: parts checked in
  since, which Caliper shows, aren't in it until the assembly is checked in again.
- **A file from SolidWorks 2014 or older measures in mm.** Its units aren't saved where the server
  reads them, so it starts in mm: pick its units in Caliper.

## The SolidWorks add-in

### Installing and connecting

- **Windows won't run `Vault-Setup.exe`.** It isn't signed for Windows yet, so Windows warns about
  it: click *More info*, then *Run anyway*. Your browser may ask whether to keep the download first.
- **Setup says it needs SolidWorks 2026.** Setup installs the add-in new only where SolidWorks 2026
  is, since files saved in 2026 don't open in older versions and the team stays on one. With
  SolidWorks 2025, it only updates an add-in that's there already.
- **The SolidWorks page says the server doesn't have the installer yet.** Ask an admin for
  `Vault-Setup.exe`.
- **There's no Vault tab in SolidWorks.** Open Tools > Add-ins and tick Vault in both columns, so it
  loads now and every time SolidWorks starts. This happens when setup ran as another Windows user.
- **Connect SolidWorks does nothing.** Install the add-in first (step 1 on the SolidWorks page):
  it's what follows the link. If your browser asks whether to open it, say yes.
- **SolidWorks asks whether to connect to a vault.** Say Yes only if the address it shows is the
  one you open Vault at in your browser: any web page can make a Connect link, and a server that
  isn't your team's would get your sign-in. It asks the first time, and for a vault it isn't set up
  for.
- **SolidWorks is set up for another vault.** Each vault needs a folder of its own. In the Vault
  tab, sign out, type another folder (like `C:\VLT-2`), then connect again.

### Opening files

- **Open in SolidWorks does nothing at all.** The add-in isn't installed on this computer (run
  `Vault-Setup.exe`), or your browser asked whether to open `vault-open.exe` and was told no: click
  again, and say yes. In a Command Prompt,
  `reg query HKLM\SOFTWARE\Classes\vault\shell\open\command` shows whether the links are registered.
- **A Vault message on top of SolidWorks says the add-in isn't answering.** The add-in is turned
  off. Tick Vault in both columns of Tools > Add-ins, so it loads now and every time SolidWorks
  starts; if they're ticked already, `addin.log` says why the add-in didn't start.
- **A message says Vault is still busy with a link you clicked before.** The add-in follows one
  link at a time. Wait for that file to open, or answer Vault's message in SolidWorks, then try
  again.
- **A message says SolidWorks 2026 isn't installed.** *Open in SolidWorks* starts SolidWorks when it
  isn't running, and found none to start. Start SolidWorks yourself, then click again.
- **Open in SolidWorks says the file was saved in a newer SolidWorks.** A file saved in SolidWorks
  2026 doesn't open in 2025 or older. Open it in SolidWorks 2026, the team's.
- **Open in SolidWorks says SolidWorks has another file of the same name open.** SolidWorks can't
  open two files with the same name at once. Close that one, and any assembly or drawing that uses
  it, then try again.
- **The right-click menu says to open an assembly first.** *Insert into* puts a part or assembly
  from Browse into the assembly you have open, so an assembly has to be the active document. A
  drawing has no *Insert into*.

### Machining guides

- **The machining guide says a part can't be made.** Each problem names the corner, face, or hole
  that's in the way, why, and what would fix it: click it to see it in the model. Most often it's a
  sharp inside corner in a pocket, which a round cutter can't leave (add a fillet), or a machine that
  isn't ticked.
- **It says that, but you can make the part.** It goes by the machines ticked in its window and by
  their *Limits...*: tick *CNC mill* if yours follows curves on its own, and set how large a part each
  machine takes, and which cutters you have. It doesn't know special cutters (for T-slots, dovetails,
  and keyseats), so it calls what they cut an undercut.
- **The machining guide says the part has changed.** Its steps are about the part as it was read, and
  SolidWorks has rebuilt it since, or closed it. Click *Read again*.
- **The machining guide has no speeds.** The part has no material in SolidWorks, or one it has no
  speeds for. Right-click *Material* in the part's tree to set it, then click *Read again*.
- **The Machining guide button isn't there.** It shows for a part (not an assembly or a drawing) that
  has been saved, once you're signed in on the Vault tab.

### Sign-in, updates, and the log

- **The Vault tab says your sign-in expired.** The add-in's sign-in lapses after 90 days unused.
  Sign in again in the Vault tab; your workspace and check-outs stay.
- **Update appears at the top of the Vault tab.** A newer add-in is out. Click it, say Yes, and let
  setup make changes when Windows asks; then save your work and close SolidWorks, and setup
  finishes. Your sign-in, settings, and workspace stay.
- **Update says the update isn't signed, or isn't the version offered.** Vault installs only an
  update it can check: signed with the key Vault's releases are signed with, at the version it was
  offered as. Nothing was installed: keep working, and tell an admin.
- **Update says it needs permission.** Windows asked to let setup make changes, and the answer was
  No. Click *Update* again, and say Yes.
- **There's no Update button, though a newer add-in is out.** The add-in looks every few hours.
  Add-ins 0.4.0 and older have no *Update*: run the new `Vault-Setup.exe` once, from the web app's
  SolidWorks page.
- **The Vault tab says its record of the files here was damaged.** Vault keeps what it knows of
  your copies in `C:\VLT\.vault\state.json`, and that file couldn't be read: most often the
  computer lost power, or was shut down hard, while it was being saved. Nothing of yours is gone.
  Vault set the file aside (`state.json.damaged`) and compares every file here with the vault
  again, which takes a little longer once. A copy that isn't the vault's latest version then shows
  as a conflict, since Vault no longer knows which version it came from: *Keep mine...* if you
  changed it (a file you had checked out stays checked out to you), *Use the vault's version...*
  if you didn't, which keeps your copy in `C:\VLT\.vault\backup` all the same. The `vault`
  command says the same in a note.
- **The Vault tab shows `'0x00' is an invalid start of a value`, with Needs attention stuck on
  "Loading..." and Browse empty.** An older add-in, stopped by the same damaged file. Update the
  add-in (run the new `Vault-Setup.exe` from the web app's SolidWorks page), which gets past it on
  its own. Or by hand: close SolidWorks, delete `C:\VLT\.vault\state.json` (`.vault` is a hidden
  folder: type the path into File Explorer's address bar), and open SolidWorks again. Your files
  stay as they are, and what isn't the latest version shows as a conflict, as above. If the
  message is still there, the damaged file is one of the other two, which
  `%LOCALAPPDATA%\Vault\addin.log` names: for `tokens.json` (in `%APPDATA%\Vault`), delete it and
  sign in again; for `config.json`, see the next one.
- **A message says `C:\VLT\.vault\config.json` is damaged.** That file says which server the
  folder is a workspace for, and it can't be read. Close SolidWorks, delete it, open SolidWorks
  again, and sign in in the Vault tab with the same folder (or run `vault init` with the server's
  address). The files in the folder stay as they are, and so do your check-outs.
- **A part is listed twice in Browse: in its folder, and under an assembly.** It's one file, shown
  where it is and again under each assembly that uses it; hover over either and the tip says so, with
  the same path. Nothing is copied: checking a part out, or renaming it, is the same file wherever
  you do it. If the web app lists two files with different paths (`Table/Beam.SLDPRT` and
  `Table/Parts/Beam.SLDPRT`), those are two files, most often from saving an assembly as a new one
  with its parts copied (SolidWorks' *Save as* or *Pack and Go*): check in the one the assembly
  uses, and delete the other.
- **Rename in the Vault tab says the file is checked out, or asks about assemblies.** A file checked
  out by anyone, you included, is checked in first. One that assemblies or drawings use is asked
  about: Vault names them, and *Yes* renames it anyway, after which each one has to be pointed at the
  new name in SolidWorks (open it, browse to the file when SolidWorks can't find it, save, check in).
  A file named by a part number can't be renamed, and a folder takes a lead of it.
- **The Vault tab says it couldn't redraw the Browse tree.** The tree is left as it was, and tried again
  at the next refresh. `%LOCALAPPDATA%\Vault\addin.log` says why: send it to an admin. Until then,
  Needs attention still lists your files.
- **The Vault tab says it can't reach the Vault server, or couldn't refresh.** The rest of the
  message says why, most often that the vault is out of reach from this computer; the tab tries
  again every 20 seconds. Files already on this computer still open, but checking out and in need
  the connection.
- **Something else went wrong.** The add-in logs to `%LOCALAPPDATA%\Vault\addin.log`: a line for
  each click on *Open in SolidWorks* and what became of it, and the details of anything that
  failed. Send it to an admin with what you clicked and when. `vault status` in `C:\VLT` is a good
  second opinion.

## Yorg

### Getting data in

- **A file was read wrong: the wrong time column, wrong times, or names in the wrong row.** Yorg
  works out each file's layout, and keeps the file as it was uploaded. A dataset's *About* page says
  how it was read and what was left out; its Read settings choose the time column, what the time is
  in, the row the names are in, and what the values are separated by, and *Read it again* reads the
  file that way. Only whoever added the dataset, or an admin, can read it again, and a read that
  fails leaves the last one standing.
- **An upload says it couldn't be read.** The file is kept: change its Read settings on the
  dataset's *About* page and click *Read it again*, rather than upload it again. Yorg reads CSV
  files of test data, of up to 2,000 columns.
- **Rows or values are missing.** Rows without a readable time are left out, rows out of time order
  are put in order, and cells that aren't numbers are left empty; the *About* page says so, with a
  row number. A column empty in at least half the rows (a slower sensor in the same file) keeps only
  its own samples, with their times.
- **A file is too big to upload.** A file can be up to the server's limit, which the message names
  (2 GB, unless the site is set up otherwise), and an upload has to leave 2 GB free on the server's
  disk.

### Time and T0

- **Times read as time of day in UTC, not your time zone.** Data with Unix times reads as time of
  day in UTC until there's a T0. Options > Time reads switches to your computer's time zone, or to
  time from T0.
- **You want time to read T−10, T0, T+15.** Set T0 from the *T0* menu: type a time of day
  (`21:15:03.25`), a Unix time, or `T+12`; click a plot; or pick an event like MOV OPEN. Drag its
  line to move it.
- **Your plots, T0, or markers aren't there on another computer, or for someone else.** Each browser
  keeps its own plots for each dataset. *Save view* keeps them for everyone, and *Copy link* sends
  what's on screen without saving a view.
- **A compared test doesn't line up.** Shift it in time to line them up; two tests with dates line
  up by their clock times.

### Exports

- **Export > Video says the browser can't make MP4 video.** The video is made in the browser
  with WebCodecs and H.264, which recent Chrome, Edge, Safari (16.4 and later), and Firefox
  (130 and later) have. Use one of those, or pick a smaller size: some computers can't encode
  1080p.
- **A video takes a long time to make.** It has a frame for every frame of the video, and at 1×
  it's as long as the time in view: zoom in to the part you want, play it faster, or pick a
  smaller size or a lower frame rate. Cancel stops it.

### Calculated channels and views

- **A calculated channel doesn't show in a dataset.** It shows in every dataset that has the
  channels it uses, by name (or the calculated channels it uses can be worked out there), so a
  dataset missing one of them doesn't list it. Check the names in brackets against the dataset's
  channels. One that uses channels of more than one test shows only with them compared, under
  **Across datasets**.
- **"... isn't a channel of ..., or a calculated channel"** The name in brackets is neither a
  channel of the dataset (or of any dataset compared) nor a calculated channel. Check its spelling;
  a calculated channel renamed since keeps nothing that used its old name, so change those to it.
- **"A calculated channel can't use itself: A uses B, which uses A"** Following the calculated
  channels it uses comes back to it, so it could never be worked out. Write one of them from
  channels instead.
- **A calculated channel across tests is missing or looks shifted.** It's worked out on the first
  test's times, with the others as they're shifted on the page: where they don't overlap, it has
  no values, and changing a shift changes it. Line the tests up first.
- **A calculated channel has gaps.** It's missing outside the samples of the channels it uses, and
  where it divides by zero; `min`, `max`, and `avg` skip missing samples, as for redundant sensors.
- **"There's already a calculated channel called ..."** Calculated channels are the whole team's,
  and their names are unique whatever their case. Pick another name.
- **A view opened with another test is missing plots.** A view plots channels by name, so it shows
  another test's channels of the same names, and leaves out those the test hasn't got.
- **You can't change or delete a dataset, view, calculated channel, script, or folder.** Only
  whoever added it, or an admin, can. To keep your changes to someone's view, click
  *Save as a new view*; for a copy of someone's script, *Save as…*.

### Organizing

- **A folder won't delete.** Only an empty folder can be deleted: move its datasets (or views) and
  folders out first. Deleted datasets that were in it go to the folder it's in.
- **You deleted a dataset by mistake.** It waits in Deleted datasets, at the foot of the list:
  *Restore* puts it back in its folder. You can restore your own, or anyone's if you're an admin.
- **You deleted a view by mistake.** A deleted view is gone for good; the data it plotted stays.
  Plot the data again and *Save view*.
- **A view, or a folder of views, won't move, or has no box to check.** Only whoever saved a view,
  or made a folder, can move it (or an admin): a view of someone else's has no box to check, and
  doesn't drag. Moving several is all or none. Views' folders are their own, apart from the
  datasets' folders.
- **A test split out of a file can't be read again or downloaded.** It has no file of its own. Read
  the file it came from again, and split it again.
- **Split says a test would be empty.** One of its spans has no samples, so nothing was made. Change
  that span's times, and split again.
- **A plot says the dataset has been read again since.** Its file was read again while you had it
  open. Reload the page.

### Scripts

- **A script says to attach a test, or that a test isn't attached.** A script works on the tests
  attached to it, under *Data* beside it, and `yorg.channel("PT-TANK")` takes from the first. Attach
  the test there; for another one, add `dataset="Hotfire 4"`, and when two attached tests share a
  name, name one by its id (`dataset=12`), as the message says.
- **A script says a channel isn't loaded.** Channels named in quotes in the code are loaded before
  it runs. For a name the code makes as it runs, use `await yorg.load(name, dataset=...)`.
- **Python is slow to start, or to import.** Python runs in your browser, not on the server. It
  downloads the first time, and CoolProp's first import reads its whole fluid library (20 seconds to
  a minute); while a script is open, Python gets its slow imports ready, and the output says what
  it's doing, and for how long.
- **Python forgot your variables or imports.** Python stays open while the tab does, but stopping a
  running cell starts it again without what it had, and 30 minutes without using it stops it, to
  give its memory back. Run the cells that load your data again.
- **A package isn't there.** NumPy, SciPy, pandas, matplotlib, and CoolProp load when a script
  imports them, and pure-Python packages install from PyPI with micropip (`import micropip`, then
  `await micropip.install("tabulate")`), until Python starts again. REFPROP isn't there: it needs
  NIST's license.

## Piper

### FullFlow

- **There's no Simulation in Piper's bar.** It's gone: **FullFlow**, in its place, opens a FullFlow
  network of the diagram beside it, where it's set up, run, and fitted. What was set in Simulation
  mode is still in the diagram, and goes with its parts.
- **The diagram's last change isn't saved yet.** FullFlow takes the diagram as it's saved, so it
  opens once it is. Beside the diagram's name, *Not saved* says why it isn't.
- **It opened the network, but didn't ask to connect the diagram.** It's connected already (Import
  lists it), or someone else is editing the network, which the bar at its top says: it asks once
  they're done and you open it again, or once an admin takes it over.
- **Parts came over red.** What nobody set in Piper is left blank: select a part and fill in what's
  red. Blank isn't zero, or a default: the network doesn't run until it's filled in.
- **Import lists what FullFlow can't take** (click the diagram's name). Each says which part and what to change in Piper: say
  what a part's lines carry (give one a fluid; *Carry along its run* gives it to the rest), put a
  valve or an orifice between two tanks joined by a plain line, or make a part in the wrong lines
  something else (a regulator in liquid lines, a cavitating venturi in gas ones).

## Buildflow

- **There's no Layout button, or New program.** Admins lay programs out: ask one. Anyone signed in
  sets statuses, dates, notes, people, and links.
- **A component isn't on the vehicle.** It hasn't been placed: an admin places it on the program's
  Layout page (*Place*, then a click where it goes). It's in the bill either way.
- **A dot is gray, or the caption says fewer than you expected.** A dot's color is where its component
  is in the phase picked above the vehicle, through every milestone it needs in that phase: one
  milestone not done keeps it orange (or gray, if none has started). Mark what it doesn't need
  *Not needed*. The caption counts the components through the phase's last milestone (CDR, in
  design).
- **A link shows its address, not its name.** Its page is gone, or isn't yours to see (a folder in
  Vault you can't open). Links to other sites show the name they were given, or their address.
- **Nothing on a program can be changed.** It's archived: an admin brings it back from *Show archived
  programs*, on Programs.
- **A part isn't in the shop's queue.** The queue shows parts not done, unless *Status* says
  otherwise; set it to *All*. Someone may have taken it off: *Show parts taken off the queue*, at
  the bottom, puts it back.
- **No one "can make it".** No one's said they run that machine on their own (level 2) or train
  others on it (3). Set your own level under *Who's trained*; an admin can set anyone's.
- **A machine isn't offered for a new part.** It's retired: an admin brings it back under
  *Machines*.
- **A review's day didn't change a component's date.** A review's day is each of its components'
  date at its milestone, but those through it already (passed, or *Not needed*) keep theirs. One
  taken off the review keeps the date it had.
- **Pass… is greyed out on a review.** Every component it covers is through its milestone already.
  A component that's come back from it with actions to close is set apart in its own row (*In
  progress*, its note saying what).
- **A review isn't on the program's page.** Someone removed it: *Removed reviews*, under the
  program's reviews, lists them, and *Bring it back* on its page puts it back.
- **A component has no order-by day on the build plan.** It takes a lead time and a day it has to be
  ready by, both: the day to order it (or start making it) by is the one less the other.
- **A component is at risk though its dates look right.** What it needs first won't be ready in time:
  it can't start until that's ready (made, or bought and in hand), and then takes its lead time.
  *Waiting on* says which. Or its day to order or start it by has passed, and it hasn't started.
- **A BOM spreadsheet won't read in.** The BOM page reads an Excel workbook (.xlsx) or a CSV
  file. An older Excel file (.xls) has to be saved as .xlsx first (File > Save As); from Google
  Sheets, download it as .xlsx or CSV (File > Download). A sheet with a title above its headers is
  fine: say which row the headers are in (*Header row*).
- **A BOM's columns aren't guessed right.** Each is guessed from its header (*Part No.*, *Qty*,
  *Supplier*, *Unit Price*, *Lead Time (wks)*, ...): pick the right column for each under *Which
  column says what*, and whether its lead times are in weeks or days. Only a part number or a
  description is needed.
- **A part on the BOM has no component.** Its *Component* (or *Assembly*) column names one the
  program doesn't have, by that name (case and spaces don't matter): rename one or the other, and
  read it in again. Or read each component's BOM in on its own (*Lines are for*: the component).
- **Reading a BOM in took parts off.** It becomes what the spreadsheet says: the program's whole
  BOM, or one component's (*Lines are for*). Parts no longer in it go; a part already on it keeps
  its note, and where it is (to order, ordered, received), unless the spreadsheet has a status
  column that says otherwise.
- **A part has no order-by day on the BOM.** It takes the part's lead time, and its component's
  ready-by day on the build plan: the part has to be in hand by the day the component's build has
  to start.
- **A component still shows on the build plan once it's in hand.** It's ready when it's through the
  build phase: every build milestone done, or *Not needed*. *Hide what's ready* hides those.

## Deals

- **There are no deals on the site's own page.** None were found, or eBay isn't set up on the server
  (Admin > Deals says so, for admins). Deals are searched for once a day: what's wanted is
  Buildflow's components not yet procured, vendors' parts in Vault, and parts on P&IDs with a
  model. A component with nothing to search for (no part number, no material in what it is) has no
  deals: say what it is on its panel, as "Swagelok SS-43GS4, 1/4 in ball valve" or "6061-T6
  aluminum, 8 in OD, 0.125 in wall".
- **A deal went away.** It sold, ended, or eBay said nothing of it for six hours (eBay's terms: what's
  shown is checked every four hours); or what it was for was procured (through Procurement), or
  someone hid it with ✕.
- **A deal won't do.** ✕ hides it for everyone, and it isn't found for that again. Say more of what
  it has to be (a rating, a size, a fluid) in the component's description, so the next search, and
  Claude, can tell.
- **The deals' reasons stopped coming from Claude.** Claude says which listings would do only while
  less than half of its budget (this month's, or the one in all) is spent, so Help's questions keep
  the rest; past that, a listing's words decide until the month turns, or an admin has the budget
  raised.
- **A run on Admin > Deals says something went wrong.** Each search and check notes it:
  - *eBay turned down the site's keyset*: the keyset's App ID or Cert ID is wrong, or eBay hasn't
    enabled it for production yet (docs/deploying.md, "Deals").
  - *The server couldn't reach eBay*, or *eBay's answer to ... wasn't one it gives*: eBay, or the
    network between, was down; the next run tries again, and the deals found before stay.
  - *eBay's limit of calls for the day is reached*: the next day's run goes on.
  - *The run broke partway, on something unforeseen*: whoever runs the server finds why in its log.
    The next run goes on.

## Running the site

For whoever runs the server. [docs/self-hosting.md](self-hosting.md) sets one up for a team with
Docker.

- **The server won't start, and its log says "Can't start in production: …".** It names each
  setting it needs (a secret key, a way to sign in, an `https://` address): set them in its
  settings (`.env`), and start it again. With Docker, `docker compose logs server` shows the log.
- **The site doesn't answer at its address, or the browser refuses its certificate.** Caddy gets
  the certificate from Let's Encrypt, which needs the domain's DNS to point at the machine and
  ports 80 and 443 open to it from the internet. `docker compose logs caddy` says what it tried;
  it tries again on its own.
- **Signing in ends on Microsoft's or Google's page, with an error about the redirect URI**
  (AADSTS50011, or `redirect_uri_mismatch`). The app's redirect URI has to be the site's address
  exactly: `https://<the site>/auth/microsoft/callback` for Microsoft, and
  `https://<the site>/auth/callback` for Google.
- **Microsoft says the application wasn't found in the directory** (AADSTS700016).
  `YJSP_MICROSOFT_TENANT` has to be the directory the app is registered in: its Directory (tenant)
  ID, on the app's Overview.
- **Admin > People says the off-site backup failed.** The warning says what failed and what the
  backup said, and its log has the rest: `backup.log` beside `backup.sh` with Docker, or
  `journalctl -u yjsp-offsite` where it runs as a service (docs/deploying.md). The usual causes are a wrong password or key
  (`backup.env`), a token that was revoked or expired, and a full bucket.
- **Admin > People says no off-site copy is recent.** It didn't run: check that it's still in
  root's crontab (`sudo crontab -l`), or, where it runs as a service,
  `systemctl status yjsp-offsite.timer`.
- **The weekly check, a restore, failed.** A copy didn't come back as it went. Run the check again
  (`./backup.sh check`); if it fails again, read the whole repository back
  (`docker compose run --rm backup check --read-data`), and make a new copy at once.

## What an error means

Each error the server sends has a code, in backticks below, and a message, which is what the web
app, the add-in, and the `vault` command show. In the messages, "..." stands for a name, a path, or
a number. A few codes come up in more than one place.

### Signing in and accounts

- **Sign in first** (`unauthorized`): you aren't signed in, or your sign-in has ended: a browser's
  after 30 days or when you sign out there, and the add-in's or the `vault` command's after 90 days
  unused. Sign in again.
- **This account is disabled** (`disabled`): an admin disabled your account. If that's a mistake,
  ask an admin to enable it on Admin > People.
- **An admin needs to approve your account first**, or **Your account isn't active**
  (`pending_approval`): the account is waiting for an admin, from when new accounts did (signing in
  from SolidWorks or the `vault` command, it may be disabled instead). Ask an admin to approve it on
  Admin > People, or to put your school email on the whitelist, then sign in again.
- **... has no ... account, and Google doesn't make new ones** (`no_account`): you signed in with a
  Google account whose email has no account here. Sign in with your school account, or ask an admin
  to invite the email you use with Google. On a site where Google makes accounts, it says **only ...
  addresses make one** instead: sign in with your school address, or ask for an invite.
- **... isn't on ...'s whitelist** (`not_whitelisted`): the whitelist is on, and your school email
  isn't on it. Ask an admin to add it on Admin > Whitelist, then sign in again.
- **Only ... accounts sign in this way** (`not_georgia_tech`, a name from before the school was a
  setting): the Microsoft account you used isn't one of the school's own, at one of its addresses.
  Sign in with your school username.
- **Your Google account's email address isn't verified** (`unverified_email`): verify it with
  Google, or sign in with your school account.
- **... belongs to a different Google account**, or **... account** (`identity_mismatch`): the
  account with that email here is tied to another Google or school account than the one you used.
  Sign in with that one; if you can't, ask an admin.
- **... sign-in isn't set up on this server** (`signin_unavailable`): that way to sign in isn't
  ready on the site. Use the other one, and tell an admin.
- **... sign-in failed: ...** (`signin_failed`): the school's or Google's login didn't finish, and
  the rest of the message is theirs. Start again from the sign-in page.
- **Requests from the browser need an X-YJSP-Request header** (`csrf`): a change came with your
  browser's sign-in, but not from the web app; that's how the site keeps other sites from acting as
  you. If it happens in the web app, reload the page.
- **This sign-in request from the Vault client is malformed** (`bad_client_request`): the address
  SolidWorks or the `vault` command opened in your browser was cut short or changed. Start signing
  in again from it; if it keeps happening, update the add-in or the `vault` command.
- **This page expired; start signing in again from the client** (`expired`): the
  *Sign in to Vault* page waited more than 10 minutes for *Allow*. Start again from the Vault tab,
  or with `vault login`.
- **This sign-in request doesn't match** (`mismatch`): *Allow* was for another request than the one
  the page was made for, as when someone else signed in on that browser meanwhile. Start again from
  the client.
- **This sign-in has expired**, or **Sign-in verification failed** (`invalid_code`): the one-time
  code that finishes signing in from SolidWorks or the `vault` command was used already, was over 5
  minutes old, or didn't match. Sign in again from the client.
- **Only admins can do that**, **Only admins can see what the assistant has cost**, **Only
  admins can change how long Claude keeps the help loaded**, or **Only admins can see everyone's
  requests and answer them** (`admin_only`): inviting, approving, and disabling people, the
  whitelist, Admin > People's figures and settings, and Admin > Requests are for admins. Ask an
  admin.
- **... isn't an email address** (`bad_email`): an invite, or an email for the whitelist, that isn't
  an email address. Check what was typed.
- **... already has an account** (`exists`): the person you're inviting has one already. One waiting
  for approval, or disabled, is approved or enabled on Admin > People. (In Vault, `exists` is about
  names: see [Vault files and folders](#vault-files-and-folders).)
- **You can't disable yourself or drop your own admin rights** (`self_lockout`): another admin can.
- **An account can be set active or disabled** (`bad_status`): a request asked for another status.
  In the web app, *Approve*, *Enable*, and *Disable* are the ways to change one.
- **A name can't be empty**, or **A name can be at most 200 characters** (`bad_name`):
  *Change your name…*, in the account menu, takes 1 to 200 characters.
- **That email isn't on the whitelist** (`not_on_whitelist`): someone took it off meanwhile. Reload
  the Whitelist tab to see the list.

### Vault files and folders

- **... contains characters Windows doesn't allow**, **... is a reserved name on Windows**,
  **... is longer than 200 characters**, and the like (`bad_path`): a name or path that won't work
  in a Windows folder, as every workspace is. "A name is refused", under
  [Moving, renaming, deleting, and the trash](#moving-renaming-deleting-and-the-trash), has the
  rules: rename it, or shorten its folders.
- **... already exists**, **... is taken**, **... is a folder**, **... is a file, not a folder**, or
  **Something else is at ... now** (`exists`): something in that folder has the name already,
  whatever its case. Pick another name, or move or rename the other one first; restoring from the
  trash needs the old name free.
- **Still used by ...** (`in_use`): files that stay use what you're deleting, and SolidWorks would
  miss it. Delete them together, or *Delete anyway*.
- **... is used by ..., and SolidWorks wouldn't find it after this** (`in_use`): a move or rename
  would lose a file from what uses it. Keep it in their folder, or where it was next to them (move
  their folder together); to rename it, rename it in SolidWorks, then check both in. Or go ahead
  anyway (*Move anyway*, *Rename anyway*; `force` in the API), and point the files that use it at it
  again in SolidWorks.
- **... can't go inside itself**, **... is moving with its folder already**,
  **The top of the vault doesn't move**, or **Say what to move** (`bad_move`): a move that can't be
  done as asked, like a folder into one of its own folders. Pick another place, or move the folder
  without the files in it.
- **... would change what kind of file ... is** (`bad_rename`): a rename keeps a file's type, so
  keep its extension. **Rename a file or a folder** and **The top of the vault has no name** are the
  same code.
- **The top of the vault can't be deleted**, or **Say what to delete** (`bad_delete`): pick the
  files and folders to delete.
- **You need editor access to ... to ...** (`forbidden`): your role in that folder doesn't allow
  it, as with **You need editor access somewhere to upload files**. Ask the folder's lead, or an
  admin, for the role (Admin > Vault Access).
- **... is not in the vault**, **There's no folder ...**, or **Not found** (`not_found`): it isn't
  there, or it's in a folder you can't view, which answers the same. Check the path and the
  folder's trash, or ask the folder's lead for access.

### Check-out and check-in

- **Already checked out: ...**, or **... is checked out by ...** (`checked_out`): someone else has
  the file checked out, and the message says who and on which computer. Ask them to check it in; if
  they can't, a lead of the folder or an admin can release it in admin mode, or take it over in
  SolidWorks. A move or rename waits for any check-out to end, yours too.
- **... is checked out to you on ..., not ...** (`checked_out_elsewhere`): you have it checked out
  on another computer (`web` is the web app). Check it in there, or move the check-out here:
  *Move check-out here...* in SolidWorks, or `vault checkout --force`.
- **Check out ... before checking it in** (`not_checked_out`): only a file checked out to you gets
  a new version. Check it out, then check it in.
- **Some referenced files aren't in the vault; add them to this check-in** (`missing_references`):
  a file being checked in uses files that aren't in the vault, or that you can't see, so nothing was
  checked in. Add them to the vault, or take them out of what uses them.
- **... has no version ...** (`bad_reference`): the check-in records a file it uses at a version the
  vault doesn't have. Get the latest version of that file, then check in again.
- **... doesn't show a part or assembly in the vault** (`drawing_without_model`): a drawing goes in
  only with what it shows, and only SolidWorks can say what that is. Check it in from SolidWorks,
  with the Vault add-in.
- **Name each drawing after what it shows** (`drawing_name`): a drawing's name has to start with its
  model's, like `Fin.SLDDRW` or `Fin - machining.SLDDRW` for `Fin.SLDPRT`. Save it under such a
  name, then check it in.
- **Upload ... before checking it in** (`blob_missing`): the file's contents didn't reach the server
  first, as when an upload was cut off. Check in again: it uploads them.
- **The size of ... doesn't match its upload** (`size_mismatch`): the file changed between its
  upload and the check-in. Let SolidWorks finish saving, then check in again.
- **v... is already the latest version of ...**, or **... has no version ...** (`bad_version`): a
  revert to the latest version, or to one that isn't there. Pick an older version in the history.
- **Only whoever checked it in, or a lead of every folder it has files in, can change its
  comment**, **You can't change every file this check-in has any more, so its comment stays**, or
  **A revert's comment says which version came back, so it can't be changed** (`comment_locked`):
  ask whoever checked it in, or a lead of the folders its files are in. A revert's comment stays
  as the vault wrote it.
- **Say what changed: a comment can't be empty** (`bad_comment`): a check-in's comment can be
  changed, not emptied. Write what changed.
- **Say which computer this is (host)** (`bad_host`): the client didn't say which computer it's on.
  Update the add-in or the `vault` command; if it keeps happening, tell an admin.
- **... is at v... now, not v..., which these changes start from** (`out_of_date`): someone checked
  in a newer version after the one your changes (a rename in a check-in, say) were made on. Get its
  latest version, and make the changes again there.

### Part numbers and titles

- **Say what ... is called**, **...'s title is longer than ... characters**, or **...'s title has a
  tab or a line break in it** (`bad_title`): a title is one line that says what the file is. Type
  one, shorter if need be.
- **... needs a part number** (`part_number_needed`): new parts and assemblies take part numbers
  now (Admin > Part numbers). Start them with *New part* or *New assembly*, in the web app or in
  SolidWorks, which gives them one, or name them by your team's own numbers; for a vendor's part,
  say it's a vendor's.
- **... is named by a part number, so it isn't a vendor's part**, or **... isn't a part number,
  like 00000123-001** (`bad_part_number`): a file named by a part number can't be marked a
  vendor's, and a number you give back has to be written as one.
- A name that looks like a part number the vault didn't hand out (your team's own), or one
  another file has, or one with more after it, isn't refused: the file goes in by its name, without
  taking a number. Until November 2026 the vault refused these (`unknown_part_number`,
  `part_number_taken`, and `bad_part_number`'s **Call it ...**).
- **... is named by its part number, ..., which never changes** (`part_number_fixed`): a numbered
  file keeps its name. To say what it is, change its title instead.
- **... is a file's, for good** (`part_number_used`): a number a file has taken can't be given back.
  Give back only the ones no file has.
- **Part numbers aren't handed out yet** (`numbering_off`): an admin turns them on, on Admin > Part
  numbers. Until then, name new files as before.
- **... isn't a kind of part number**, **A kind is three digits, like 001**, or **Say what a kind is
  in a line of at most 100 characters** (`bad_kind`): pick a kind from the list. An admin adding
  one gives it three digits and a one-line label.
- **Files have numbers of ... already, so it stays a kind of ...** (`kind_in_use`): what a kind is
  for can't change once files have numbers of it. Add another kind instead.
- **Part numbers only go up** (`bad_next_number`): the next number can only move forward, never back
  to numbers that may have been handed out.
- **Ask for 1 to ... part numbers at a time** (`bad_count`): ask for fewer at once.
- **You have ... part numbers you haven't used** (`too_many_numbers`): use the ones you have
  (*New part* offers them first), or give back the ones you won't, then ask again.
- **The vault has run out of part numbers** (`numbers_exhausted`): every number has been handed out.
  Tell an admin.
- **The vault is paused while ... works on it**, or **... has the vault paused already**
  (`paused`): an admin is working on the whole vault (numbering its files, say). You can still look
  at everything and undo your check-outs; changes wait until it's unpaused. Another admin waits for
  that pause to end before pausing it again.
- **Say why in at most 500 characters** (`bad_reason`): a pause's reason, which everyone sees, is
  short. Shorten it.

### Uploads and downloads

- **Files over ... MB aren't accepted** (`too_large`): the file is bigger than the server takes
  (2 GB, unless the site is set up otherwise). **That request is over 10 MB** is the same code, for
  anything else sent at once, like a check-in of a great many files: send fewer at a time. So is
  **A view can be up to 512 KB**, for a saved view's plots.
- **The server's disk is nearly full** (`disk_full`): the upload would leave the server's disk under
  2 GB free, which the database and its backups need. Ask an admin to make room (Admin > People
  shows what's using it).
- **The upload doesn't match its SHA-256** (`hash_mismatch`): the file was damaged on the way.
  Upload it again.
- **Blobs are named by their SHA-256** (`bad_sha256`): a client asked to upload under a name that
  isn't a SHA-256. Update the add-in or the `vault` command; if it keeps happening, tell an admin.
- **There's no download called ...** (`not_found`): the server doesn't offer that file. Ask an
  admin for it.

### Old add-ins and `vault` commands

- **Vault for SolidWorks ... is too old to make changes in this vault, which takes ... and newer**,
  or **This vault command (...) is too old to make changes in this vault** (`client_too_old`): an
  admin has set the oldest version that can change the vault. You can still open and get files; to
  change anything, update first: click *Update* at the top of the Vault tab, then close SolidWorks,
  or download Vault-Setup.exe (or the new `vault.exe`) from the web app's SolidWorks page.
- **This server offers no Vault-Setup.exe for add-ins to update to** (`no_installer`): setting the
  oldest version that can change the vault needs a release's downloads on the server first, so
  add-ins have something to update to. Put them on (docs/deploying.md), then set it.
- **No add-in could update to ...: the Vault-Setup.exe this server offers is ...**
  (`not_offered`): the oldest version can be no newer than the installer the server offers. Put that
  release's downloads on the server first, or pick a version no newer than it.

### Caliper

- **SolidWorks saved no 3D view in it**, **Caliper can't make sense of the 3D view**,
  **... is over 256 MB, too big to read here**, or **It has no components: there's nothing to show**
  (`unreadable_file`): the server can't read a 3D view from that version of the file, and the
  message says why (one that *takes the server too long to work out* has no 3D view saved in it, or
  not one Caliper can follow, and a solid of too many curved faces to read instead). Open the file
  in SolidWorks and click *Make 3D view* on the Vault tab.
- **SolidWorks marked its ... configuration as needing a rebuild when it saved it**, or
  **SolidWorks kept no solid of its ... configuration in it** (`configuration_not_saved`): SolidWorks
  keeps a configuration's shape in the file only while it's up to date, and that version was saved
  with that configuration not shown since the file last changed, so the file has nothing of it
  Caliper can trust. Check the file out in SolidWorks, show that configuration (or right-click it in
  the ConfigurationManager and click *Add Rebuild/Save Mark*, so every save keeps it), save, and
  check it in: Caliper shows it in the new version. In an assembly, *Make 3D view* makes the models
  of the parts it uses in such configurations.
- **... has no configuration named ...** (`no_configuration`): that version of the file has no
  configuration of that name (a link to another version can ask for one). Pick one from the
  *Configuration* list.
- **The server is reading other SolidWorks files: try again in a minute** (`busy`): it reads two at
  a time. Open it again in a minute.
- **... has no 3D model in its ... configuration** (`no_model`): Caliper asked for a 3D view that
  isn't there. Reload the page; if it stays, open the file in SolidWorks and click *Make 3D view*.
- **Caliper's models are of SolidWorks parts and assemblies**,
  **Component ... is of file ..., which isn't in the vault**,
  **An assembly's model has at most 20000 components**, and the like (`bad_model`): a 3D view the
  server won't keep, from *Make 3D view* or a check-in. Tell an admin, with the add-in's log.
- **The mesh ends early: it was cut off on the way**, **That isn't a Caliper mesh**, or
  **This server reads Caliper meshes of version 1, not ...** (`bad_mesh`): a 3D view from the
  add-in didn't arrive whole, or is newer than the server reads. Click *Make 3D view* again; if it
  says to update the server, tell an admin.
- **Upload the mesh first** (`blob_missing`): a 3D view's file didn't reach the server. Click
  *Make 3D view* again.
- **... isn't a SolidWorks drawing**, or **PDFs are of SolidWorks drawings: ... isn't one**
  (`not_a_drawing`): sheets and PDFs are only for drawings (`.SLDDRW`). Open a part or an assembly
  in 3D instead.
- **... has no PDF** (`no_pdf`): that version went in without one (from the web app, or before Vault
  for SolidWorks made them). Open it in SolidWorks and click *Make PDF* on the Vault tab;
  meanwhile Caliper shows the pictures of its sheets.
- **... has no picture of sheet ...** (`no_picture`): SolidWorks saved no picture of that sheet in
  the file. Make the drawing's PDF in SolidWorks (*Make PDF*).
- **That isn't a PDF** (`bad_pdf`): what the add-in sent as a drawing's PDF isn't one. Click
  *Make PDF* again; if it keeps happening, tell an admin, with the add-in's log.

### Yorg

- **... is empty** (`empty`): the uploaded file has nothing in it. Upload the file with its data.
- **That didn't work: ...** (`unreadable`): reading a dataset's file again with other Read settings
  failed, and the last read stands. The message says what went wrong: try other settings.
- **... hasn't been read, so there's nothing to split** (`not_read`): the dataset's file couldn't be
  read. Fix its Read settings, on its *About* page, first.
- **... was split from ..., and has no file of its own** (`split`): a test split out of a file can't
  be read again, or downloaded as a file. Read the file it came from again, and split it again.
- **... would be empty: ... has no samples from ... to ... s** (`empty_piece`): a span of the split
  has no samples, so nothing was made. Change its times.
- **... has been read again since: load it again** (`stale`): the dataset's file was read again
  while you had it open. Reload the page.
- **... is deleted: restore it first** (`conflict`): reading a deleted dataset again, or splitting
  it. Restore it from Deleted datasets first.
- **There's already a folder called ... there**, or
  **There's already a calculated channel called ...** (`name_taken`): names are unique in a folder,
  and calculated channels' across the team, whatever their case. Pick another.
- **... can't go inside itself** (`cycle`): a folder can't move into one of its own folders.
- **... isn't empty: move what's in it out first** (`not_empty`): only an empty folder (of datasets,
  or of views) can be deleted.
- **Only whoever added this ..., or an admin, can change it** (`not_yours`): a dataset, folder,
  view, calculated channel, or script is its owner's to change, move, or delete; when several are
  moved or deleted together, none are if one isn't yours. *Save as a new view*, or *Save as…* a
  script, for a copy of your own.
- **Simulations are for admins, while they're tried out** (`admins_only`): Yorg's system
  models, which its API runs, are admins'. FullFlow runs networks for its analysts.
- **...'s ... is ..., which ... doesn't have** (`no_channel`): a simulation's part is linked to a
  channel the test hasn't got. Run it against a test that has it.
- **Draw the system first**, **... isn't connected to a tank, so nothing says what liquid is there**,
  **... isn't ready to run against: open it in Yorg first**, and the like (`bad_model`): the P&ID's
  model can't run as it is, and the message names the part (by its tag) and what's wrong. Fix that
  in Piper, and run again.
- **Other runs are using the server: try again in a minute** (`busy`): two simulations go at once.
  Run it again in a minute.

### Piper

- **You saved ... in another window after you opened it here**, or **... saved ..., or restored it
  to revision ..., after you opened it** (`changed`): the diagram changed after you opened it. Copy
  what you need, reload it, and make your changes again on what's there now.
- **... is editing ...: you can look at it, and edit it once they're done**, **...: your change
  isn't saved...**, or **...: restore a revision once they're done** (`locked`): one person
  edits a diagram at a time, and someone else is editing it. Look at it meanwhile; its Edit
  works once they're done (Done editing, closing their tab, or about 25 minutes without a
  click in it). If it was yours and an admin took it over, or you were away long enough for
  someone else to start, your changes since your last save are still in your window: Save mine
  as a new diagram keeps them, or Load theirs. An admin can Take over if it can't wait.
- **... is deleted: restore it first** (`deleted`): restore the diagram from Piper's deleted
  diagrams, then change it.
- **... has pages** (or **simulation settings**, **links on its parts**, **port types and
  fittings**, **fittings' masses**, or **values kept in units**)**, which this tab's Piper is too old to keep: reload the page, then make your
  change again** (`drawing_newer`): the tab was opened before Piper had pages (or kept parts'
  settings in a simulation, links on parts, or ports' connections), and saving from it would
  leave them out. Reload it, which gets the new Piper, and make your change again. A drawing's values written
  before units that Piper couldn't read as numbers stay as they were, marked in the inspector and listed when
  it opens: type a number to replace each.
- **Part ...'s link ... isn't an http, https, or mailto link** (`invalid_drawing`): a link on a part
  can only open a web page (`https://`, `http://`) or an email (`mailto:`), with no spaces in it, so
  opening it from the part can't run anything. Piper's own Add a link won't take any other, so
  this comes from a drawing sent another way (the API). Fix or remove that link, and save again.
- **Two parts or lines share the id ...**, **The drawing has text that isn't valid Unicode**, and
  the like (`invalid_drawing`): the drawing as the web app sent it isn't one the server keeps.
  Reload the diagram; if it keeps happening, tell an admin, with what you did.
- **Name at least one approver besides yourself**, or **Account ... isn't an active member**
  (`needs_approver`): a release needs someone else to approve it. Pick approvers from the team.
- **Revision ... is waiting on ... to approve it** (`release_pending`): a diagram has one release
  waiting at a time, and a revision waiting to be released keeps its name. Its approvers approve
  or reject it, or whoever asked withdraws it, first.
- **Revision ... isn't after Rev ...** (`older_than_released`): each release is of a revision
  after the last one released. Release a newer revision.
- **Revision ... is Rev ..., released: it stays as it was** (`revision_released`): a released
  revision never changes, its name included. Name a later revision instead.
- **Only the approvers named for this release can approve or reject it** (`not_an_approver`):
  ask whoever asked for the release to ask again, naming you.
- **This release was ... already**, or **You've approved this release already**
  (`already_decided`): the release is over, or you've had your say. History shows where it stands.
- **Only whoever asked for this release, or an admin, can withdraw it** (`not_yours`): ask them,
  or reject it if you're one of its approvers.
- **Only whoever made ..., or an admin, can change it** (or **delete it**) (`not_yours`): a color
  scheme is its maker's (the team's first one, the admins'), since a change reaches
  every diagram that takes its colors again. Make a scheme of your own with **New scheme**.
- **... is the team's default: make another the default first** (`scheme_default`): the team's
  default color scheme can't be deleted. An admin makes another the default on Schemes, then
  this one can go.
- **Only an admin can pick the team's default color scheme**, or **Only an admin can take over
  editing from someone else** (`admin_only`): ask an admin, or ask whoever's editing the
  diagram to finish.
- **There's already a folder called ... there** (`name_taken`): two folders in one can't have the
  same name, whatever its case. Pick another, or use the one there is.
- **... can't go inside itself** (`cycle`): a folder can't move into one of its own folders.
- **... isn't empty: move what's in it out first** (`not_empty`): only an empty folder can be
  deleted. Move its diagrams and folders out (or delete the diagrams) first.
- **That isn't a PNG or a JPEG picture** (`not_an_image`): a picture on a drawing (or a
  screenshot in Help) is a PNG or a JPEG. Save it as one (File > Export in most programs; a
  screenshot is a PNG), then add it.
- **A picture can be up to 5 MB**, or **That picture is ... by ... pixels** (`too_large`): save
  it smaller (fewer pixels, or a JPEG instead of a PNG for a photo), then add it.
- **... is a Visio drawing from before 2013 (.vsd)**, or **... is a Visio XML drawing (.vdx)**:
  Piper reads Visio 2013 and later's .vsdx files. Open it in Visio, save it as a .vsdx (File >
  Save As > Visio Drawing), and import that.
- **... isn't a Visio drawing (.vsdx), or it's damaged**, **...: it has no pages**, or **Its ...
  isn't XML Piper can read**: the file isn't a .vsdx, or it's damaged. Open it in Visio and save
  it again, then import that.
- **A page has more than 20000 shapes**, **Its ... is too big to read here**, or **A drawing can be
  up to 2 MB** (`too_large`) on importing a Visio drawing: it's too big to import whole (what's
  drawn as Visio drew it keeps every outline). In Visio, delete what the P&ID doesn't need (old
  pages, pictures, hidden layers), or save its pages as drawings of their own, and import those.
- **A part of an imported drawing is drawn as it was in Visio, not as Piper's part**: Piper didn't
  know it, by its stencil's name or by its tag. Drag the part it is from the library onto it,
  give it its tag, draw its lines to it, and delete the figure; the import lists the symbols it
  drew this way.

### Buildflow

- **Only admins can ...: ask one** (`admin_only`): laying a program out (making programs, their
  drawing, subsystems, components, and milestones, archiving) is the admins'.
- **There's a program called ... already**, **There's a milestone called ... already**, **There's a
  subsystem called ... already**, or **There's a component called ... already** (`name_taken`): two
  can't have the same name, whatever its case (an archived program keeps its name: bring it back
  instead). Pick another.
- **... is archived: an admin can bring it back to change it** (`archived`): an archived program is
  kept as it was, its progress too. An admin brings it back from *Show archived programs*.
- **... was removed from its program: an admin can bring it back to change it** (`removed`): the
  component was taken off the program, with everything said of it kept. An admin brings it back
  from the program's Layout page, under *Removed*. **... was taken off the shop's queue: bring it
  back to change it** (`removed`): put the part back in the queue first (*Show parts taken off the
  queue*, at the bottom of the Shop page).
- **... has progress on ... components, ... links and ... reviews kept on it: rename it, or move it,
  instead** (`milestone_in_use`): a milestone something's been kept on stays (a review held at it
  too, even one removed), so nothing said of a component is lost. Rename it, or move it to where it
  belongs.
- **... is work, not a review: a review is held at one of ...'s review milestones, as its CDR**
  (`not_a_review`): a review is held at a milestone that's a review (DCR, CoDR, PDR, CDR, TRR, QRR,
  FRR, as a program starts), not at one for work, as Manufacturing. An admin marks a milestone a
  review on the program's Layout page.
- **... needs ... already (through ...): a component can't need one that needs it**, or **... can't
  need itself** (`needs_cycle`): what a component needs first has to be ready before it can start, so
  it can't need one that needs it, however far along: neither could ever start. Take one of them off
  what the other needs first.
- **The review ... was removed: bring it back to change it** (`removed`): bring it back first, with
  *Bring it back* on its page (*Removed reviews*, on the program's page, lists it).
- **... has ... components in it: move them to another subsystem first**, or **... removed components
  to come back to it** (`not_empty`): only an empty subsystem is deleted. Move its components
  elsewhere first; removed ones keep their subsystem, so bring them back and move them too.
- **There's no active member ...: only people who've joined the site can be named** (`not_a_member`):
  a component's lead and people, and a shop part's responsible engineer and machinist, are people
  who've joined the site. Pick someone from the list.
- **The ... is retired: put the part on another machine, or ask an admin** (`machine_retired`): a
  retired machine takes no new parts. Pick another, or an admin brings it back under *Machines and
  places*.
- **There's a machine called ... already**, or **There's a place called ... already**
  (`name_taken`): two machines, or two places people are trained in, can't have the same name,
  whatever its case (a retired one keeps its name: bring it back instead).
- **... isn't a link a component can have** (or **a review can have**)**: a link is an http or https
  address, or a page of the site's own, like /vault/file/12** (`bad_link`): copy the page's whole
  address from the browser (`https://...`), or a page of the site's own from its path
  (`/vault/file/12`). A file on SharePoint: its *Copy link*, or its address from the browser.

### FullFlow

- **Only FullFlow's analysts run networks: ask an admin** (`fullflow_analysts_only`): anyone can open and
  edit FullFlow networks, but only analysts run, fit, or sweep them, as runs take the server's time. An admin
  makes you one, under Admin > Vault Access (FullFlow analysts). Being an admin doesn't make you one.
- **Your fit is still going: stop it, or wait for it to finish** (or *Your run is still going*;
  `one_at_a_time`): an analyst runs one thing at a time. A new run replaces your run still going, but not
  your fit (nor a fit your run): stop the other one first, or wait. A sweep isn't replaced by anything, another
  sweep included: stop it from its plots (Tests/Studies > Sweeps, in the network it's of).
- **...'s sweep is still going: only they, or an admin, can stop it** (`sweep_going`): wait for it, or ask them.
  Once it's done, anyone can delete it.
- **... runs of ... parts is more than a sweep keeps** (`unrunnable`): take fewer points, as it says.
- **A sweep that says it reached its 30-minute limit, or was stopped**, has the runs it made: sweep a narrower
  range, take fewer points, or shorten the run in Properties. **The server restarted before it was done**: start it again. A **✕** in
  its plot is a run that failed: click it for why (a value the part can't have, or the solver not settling there).
- **Two parts are called ...: FullFlow needs each part's name to be its own**, **... goes to ..., which isn't
  one of the network's nodes**, **Node ... has no name**, and the like (`invalid_network`): the network as
  the web app sent it isn't one the server keeps, so nothing was saved. FullFlow names every part in the
  script it writes, and refuses a network where two share a name, so rename one. **The network's format is
  newer than this server knows of**: the page is newer than the server; reload it.
- **... saved ... after you opened it** (`changed`), **... is editing ...** (`locked`), **... is deleted:
  restore it first** (`deleted`): as for Piper's diagrams. Someone saved the network after you opened it,
  is editing it now (it's let go 10 minutes after their editor last said so), or deleted it. Duplicate it
  to keep your change, or reload theirs.
- **Pick ...'s type**, **Connect ...'s outlet to a node**, **There's nothing to run**, and the like
  (`unrunnable`): the network can't be run as it's drawn. Each fluid part needs a type, and each fluid
  edge both ends connected to fluid nodes (thermal, electrical, and custom parts are drawn, not run).
  A boundary value set over time needs times that go up, row by row. Fix what it names, then run it
  again. What a run's model can't be (a liquid line between gas parts, a setting past its limits)
  comes as `bad_model`.
- **Set ...'s CdA**, **Set ...'s absolute roughness** (`unrunnable`), and a red field: a size is never filled in for you, as a run
  would then be of a part nobody chose. Type a valve's or orifice's CdA (or its Cv, or its Cd and orifice diameter, by the switch
  before it), and a line's absolute roughness (drawn stainless tube is about 1.5 µm, 60 µin). A line from before roughness
  had a friction factor, which isn't used now.
- **... has no viscosity, which ...'s friction is worked out from** (`unrunnable`): give the user-defined liquid its viscosity, on
  the User-defined page.
- **A solid linked to a Vault file has no mass, or no material**: hover over the file's name in the
  inspector to see why. The part has no
  material in Vault (SolidWorks would weigh it as water): pick one in FullFlow, or give it one in SolidWorks,
  check it in, and Refresh. An assembly has a part like that, or one with no 3D shape in Vault: fix the part, check the
  assembly in again, and Refresh. FullFlow doesn't have the material: add it to User-defined from there.
  **It couldn't be read now: it's in a folder of Vault you can't see**: what it gave stays; someone who can see
  the folder can refresh it.
- **...'s pressure has more than 5000 rows: shorten the file** (`invalid_network`): a network keeps at
  most 5000 rows of each value over time. Thin the CSV file (a row every few milliseconds is more than a
  run needs), or link the test's channel in Yorg instead. A CSV file the editor won't take says which
  row: each row is two numbers, a time in seconds and then the value, with times going up.
- **The simulation didn't settle**, in a steady run: a steady run looks for the one point the network
  holds at, and a tank with an ullage being filled or drained may have none. Run it transient, or make the
  tank a boundary node (a tank at a fixed pressure) for a steady run.
- **... starts at ... K, not its ... K**, a note on a run: the node's liquid would be a gas (or solid) at the temperature you
  gave it, as a warm manifold ahead of a cryogenic liquid is. A node holds one phase, so it starts at its tank's
  temperature, and chilling it down isn't modeled. With Two-phase flow (Properties > Models) it starts warm, and chills down.
- **...'s outlet was above its inlet's pressure from ...**, a note on a run: the pressures would push flow back through a
  turbine or a nozzle, which FullFlow only runs forward. Don't trust its flow from then on. **... flowed back through
  ..., where ... is a gas**: a boundary in liquid lines flowed back at a temperature where its liquid boils; take what follows
  as rough, or give the boundary a temperature it's liquid at.
- **A run's results changed since an older run of the same network**: before History listed a run's assumptions, a network's tanks and
  vessels had a wall nobody drew, gas valves and regulators stopped flow back, and gas came back from an outlet at 293 K.
  None of that is so now. Add a solid and a convection edge for a wall, and set Check valve to yes where there is one.
  History > Assumptions lists what a run takes for granted.
- **FullFlow already has a ... called ...**, **There's already a user-defined ... called ...**
  (`library_name_taken`): Properties > User-defined keeps one entry of each name for each kind (gas,
  liquid, material), and none named as one of FullFlow's own. Pick FullFlow's in the Fluids or Materials
  tab, or name yours another way. **Its gamma ...**, **Its specific heat: its temperatures have to go up,
  row by row**, and the like (`invalid_library_entry`): a property can't be what was typed; it says which,
  and why. **Only admins delete user-defined entries** (`library_admins_delete`): anyone who uses FullFlow
  adds and changes them; ask an admin to delete one.
- **Pick what ... holds**, **...'s concentration adds up to ...**, **... holds a mix of gases**, **...
  holds two liquids**, **... holds a fluid that's gone**, **..., a user-defined gas: FullFlow doesn't run
  those yet** (`unrunnable`): a fluid node runs as what it holds. Give it at least one fluid, with
  fractions that add up to 1. For now a node runs with one liquid and one gas at most (a tank with an
  ullage), and user-defined gases are kept but not run; a fluid someone deleted needs picking again.
- **Pick ...'s material**, **...'s material isn't one of the network's**, **Set ...'s mass or its volume**,
  **... is a solid boundary: it connects only to solids inside the network**, **...: convection is between
  a solid and a fluid**, **...: conduction is between two solids** (`unrunnable`): a solid needs a
  temperature, a material picked in Properties > Materials, and its mass or its volume; a heat edge needs
  a solid at one end, and the type its nodes allow. A solid boundary holds a temperature for solids inside
  the network: for heat to the surroundings, use a fluid boundary node and a convection or radiation edge.
- **Set ...'s inner diameter**, **Set ...'s absolute roughness** (`unrunnable`), of a heat edge: a correlation that reads the flow
  (Gnielinski, Petukhov, Sieder-Tate, Dittus-Boelter, Boiling) at a node in one piece needs the tube the flow goes through: type
  it on the edge. A node in segments has its own.
- **Connect ... to the node or edge it reads**, **Connect ... to the valve it moves**, **... is connected to ..., which isn't a
  valve**, **Set when ... opens its valve, or closes it**, **Set the target ... holds**, **Set ...'s gains** (`unrunnable`): a
  sequence isn't finished. Click the ones with a red dot: their settings say what's missing.
  **... moves its valve part way, and ... only opens and closes**: switch the valve to Throttle, in its inspector.
  **... has two timers**: only the first would ever move it, so delete one.
- **A sequence never moves its valve**: something ranked above it always has something to say (a timer or a controller
  does), so it's dotted and the ranking says **Never acts**. Move it up with the arrows, in **Priority**. In a steady run
  none of them act: valves stay at their fixed positions.
- **Moving ... doesn't move what the controller reads**, **The run used to work out the gains ... ended early**, and the like, from
  Work out gains: it holds the valve a little to each side of its fixed position and watches the reading. Set the valve's
  Fixed position near where it will work, with the network's pressures as they are then, or use a PID with gains of your own.
- **A valve opens later than in older runs**: a row of a valve's times used to act over the time step before it, or ramp from
  the row before; now a simple valve is told to move at the time you typed.
- **...: FullFlow's ... correlation ...: give its coefficient, or use ...** (`unrunnable`):
  Miropolskii and Bartz don't run: Boiling covers the first, and the second is for a chamber's gas.
- **Set its length, to segmentize it**, **Set its roughness, to segmentize it**, **Its segments are too short, or too
  long**, **Its volume and its length make a line 0.1 mm across at least, and 2 m at most**: a node with Auto Segmentize on
  needs its length from end to end, and, for a fluid, its absolute roughness (0 is a smooth wall). Its diameter is worked out from its volume and length,
  so a diameter that looks wrong means one of those is.
- **... has no coefficient of its own to fit**, **...'s ... can't be fitted as one with ...'s** (`unrunnable`): a fit turns a
  convection edge's coefficient only where you give it (User-specified), not where a correlation works it out.
- **Segments with test channels**: fewer segments (or none) would leave a channel with no segment to measure. Cancel, or
  change it anyway, and pick that channel on another segment.
- **...'s correlation needs the properties of what ... holds**: a correlation reads the fluid's
  properties from FullFlow's database, which a user-defined liquid isn't in; give its coefficient.
- **This network has no ... run to overwrite yet** (`no_last_run`): Overwrite last run file runs over the
  network's last run of the same mode (steady or transient), and it has none. Run it in a new file.
- **It ran, but wasn't kept**: the run finished, but writing it to Yorg (or to the network's history)
  failed: the Yorg folder may be gone (set the Yorg path again), or the server was unreachable. Export >
  Export last run as .csv still saves its results.
- **... has no channel ...**, when a run starts: a boundary value is linked to a channel its Yorg test
  no longer has (or the test was deleted). Link it again, from the field's arrow. With a test config
  picked, the channel is read from that config's test: pick one it has in the part's Measured by rows,
  or link the boundary again (it then follows that channel in this test config).
- **Anchor ...'s flow or its ΔP, not both**, **...'s ΔP is held by the pressures at both its ends**,
  **Every flow through ... is anchored, but what flows in has to flow out**, **Anchor ...'s pressure
  too: a gas's temperature can only be held with its pressure**, **...'s anchor ends before it starts,
  or outside the run** (`unrunnable`): the anchors hold the model tighter than it can be, and the part
  they'd hold has a red dot saying so. An edge's flow and its ΔP move the same CdA; a ΔP between two
  nodes whose pressures are held (boundaries, or anchored) can't be moved by any CdA, so anchor its
  flow; a junction can't have every flow through it anchored (anchor one fewer, or its pressure); and a
  gas's temperature is held only with its pressure. Take an anchor off, or anchor what it says.
- **Pick the channel ... is measured by in ...**, **... has no channel ...: pick another**, **Pick the
  Yorg test ... is of** (orange dots): the picked test config is missing what a run needs from it. Pick
  the channel in the part's Measured by rows, or the test in the header's Test menu.
- **Nothing measured is left to fit to** (`unrunnable`), from Fit: a fit compares the model with what the
  test config measured but isn't anchored. Measure a part by a channel and leave it unanchored. **... is
  anchored, so it can't be fitted too**: an anchor already moves that knob in each run; take the anchor off
  to fit it.
- **Due to solver's minimum line loss constraints ..., the fluid nodes in ... are treated as lossless**, as a run starts: a wide gas vessel cut into segments loses so little to
  friction from one to the next (less than 0.1% of its pressure, even with every opening choked) that the solver can't work with
  it, and took minutes a step trying. Its segments share one pressure instead, each with its own temperature, and friction
  and the gas's inertia between them aren't used. Steps shorter than sound takes to cross the vessel keep both, and so does a vessel
  with a test's pressure on a segment past its first, one held to a pressure measured, and a fit of its roughness.
- **... ran as lossless between its segments, but at the flow it had ...**, a note on a run: more flowed through than could at
  the pressures it started at (a neighbor's pressure rose), so friction left out would have mattered. Use a time step shorter
  than sound takes to cross the vessel (its length over about 350 m/s, for nitrogen), which keeps the friction.
- **The run took its first time step in shorter ones**, a note on a run: a node started far from its
  neighbors (a manifold at the atmosphere beside a pressed tank), so the run's first step couldn't be
  solved in one, and was taken in 10 (or 100) shorter ones. The run is fine; a starting pressure or
  temperature nearer its neighbors' lets it start in its own.
- **The run stopped at ... s, where ... fell to its liquid's boiling pressure**, a note on a run with
  Compressible liquids on: a pressure wave pulled that node down to where its liquid boils. Vapor in a line isn't
  modeled, so the run ends there, with its results up to then kept. The real spike as that vapor collapses can be
  higher than the first. Close the valve slower, or raise the pressure, to keep the line liquid, or turn on Two-phase flow
  (Properties > Models), which goes on through it.
- **...'s gas would be liquid as it starts**, or **... is hot enough to boil the ... in ...**, as a run starts: with Two-phase flow
  off, a run keeps a gas a gas and a liquid a liquid, whatever they'd really do, so its pressures can come out far off, or it can
  hardly move. Turn on Two-phase flow (Properties > Models), and for a wall that boils a liquid use the Boiling correlation; the
  others (Gnielinski and the like) are for one phase. Or stop the run, and start the gas warmer or the wall colder.
- **... holds ... under ...: a non-mixed tank is a liquid under its own gas**, **... is a non-mixed tank, which needs real gases**,
  **...'s gas would be liquid at its start** (`unrunnable`): a Non-mixed tank holds one fluid that boils (nitrogen over liquid
  nitrogen, say), with its gas starting warm enough to be a gas at the tank's pressure, and real gases in Properties > Models.
  Turn its toggle off for any other tank.
- **The run stopped at ... s, where ... ran out of liquid** (or gas), a note on a run: a non-mixed tank needs both. The results up to
  there are kept. Turn its Non-mixed tank toggle off to go on past it.
- **...'s liquid got as much as ... K warmer than it boils**, a note on a run: a non-mixed tank boils only at its surface, and its
  pressure fell faster than that could cool the liquid. A real tank boils all through, which holds its pressure up more.
- **Two-phase flow is gray** (Properties > Models): it needs Compressible liquids on, above it.
- **...'s boiling correlation needs a fluid that can boil** (`unrunnable`): the convection edge's coefficient is from Boiling, and
  Two-phase flow is off, or its node holds something that doesn't boil here (helium, RP-1, a user-defined fluid).
- **... starts at ... psia, where ... boils at its ... K, not at the ... psia typed**, a note on a run with Two-phase flow: a
  tank of a liquid under its own vapor is at its boiling pressure, whatever's typed. Change its temperature to change it.
- **The run stopped at ... s, where ... got as cold as ... freezes**, a note on a run with Two-phase flow: carbon dioxide, below
  about 75 psia, turns to dry ice, which isn't modeled. The results up to there are kept.
- **... starts at ... K, where ... is frozen** (Two-phase flow): that fluid is solid at the temperature typed. Raise it.
- **A pressure wave crosses this network's liquid lines in ... ms, and the time step is ...**, a note on a run with
  Compressible liquids on: the time step is too long to follow the wave, so its spikes come out low. Set the one it
  says (Properties > Solver).
- **The run couldn't find the steady solution it starts from**, or **... starts at ... psia, and its liquid boils at
  ... psia there**: a run with Compressible liquids on couldn't start. Check the valves' positions and boundary pressures
  at the start, or set Properties > Solver > Start from to Typed pressures, and type each liquid node's.
- **... has no bulk modulus, so it can't compress** (`unrunnable`): a user-defined liquid needs one with Compressible
  liquids on. Add it (User-defined > the liquid > Edit), or turn Compressible liquids off (Properties > Models).

### Yansys

- **Only ..., the people added to ..., leads of its part's folder in Vault, and admins can change it**
  (`not_an_editor`): it's someone else's analysis. *Duplicate to edit* makes a copy of your own, or ask whoever made it to
  add you (*People*, at the top of the analysis).
- **An analysis you had is gone from the list**, or **There's no analysis ...**: you can't see its part in Vault any more,
  or it was deleted. Ask a lead of the part's folder for access, or look in *Deleted analyses*.
- **... can't see ...'s part in Vault**, or **The analysis's part isn't in Vault, or you can't see it there**
  (`cant_see_part`): whoever works on an analysis has to see its part. A lead of the part's folder gives access, in Vault.
- **This browser can't solve**: the solver needs Chrome or Edge 133, or Firefox 134, or newer. Safari can't run it yet.
  Analyses still open there, with the numbers they came to.
- **Nothing stops the part moving ...: add a support**: a part that isn't held every way has no answer. A frictionless
  face holds only in and out, so it takes three that face different ways, or a fixed one.
- **... isn't on any face of the mesh: pick its faces again**: the part changed, or its body did, and the face is gone.
- **Two supports move the same place differently**: they share an edge, and each says something else of it. Take the
  shared face off one, or have them agree.
- **... shares an edge with another support: only one can hold it**: a remote displacement's faces move as one, so
  nothing else can hold their edges. Take the other support off the faces beside it.
- **The part lifts off its compression only supports**: the loads pull it away, so nothing holds it. Check the loads'
  directions, or hold it another way. **The compression only support didn't settle**: where it touches kept changing;
  try a smaller element size, or a frictionless support.
- **... isn't the same on both sides of the cut: solve the whole part**, or **... ties faces on both sides of the cut
  together**: Geometry's *Symmetry* solves one piece in place of the part, which is only right where the load or support
  it names mirrors across each cut. Set *Solve* to *Whole part*, or move the cut to where it does.
- **The cut misses the part**, **The cut leaves nothing of the part**, or **The cut leaves the part in more than one
  piece**: change *Symmetry*'s position, side, or angle. **The sector's middle face is on its axis**: pick a face to the
  side, such as a bolt's hole. **The part's surface isn't closed, so it can't be cut**: solve the whole part, or use a
  STEP file of it.
- **... load case needs the whole part** (modal and buckling): their shapes needn't be symmetric, so a piece would miss
  some. Set *Solve* to *Whole part*, in a duplicate if the other load cases use the piece.
- **... is on the kept piece alone**, or **... is on the part cut away, and is left out**: a warning, not an error. The
  solve takes every piece to have the same. If the rest of the part doesn't, solve the whole part.
- **The mesher stopped on this part**: its triangles are ones the mesher can't work with. Try another element size, or a
  STEP file of the part.
- **The part can't be swept**: a sweep needs one section all the way between two flat faces. Set *Method* to Automatic
  or Tetrahedrons.
- **... is suppressed in the mesh**: a mesh control takes out a face that a load or a support is on. Take the face off
  one of them.
- **... ran out of memory: ask for a coarser mesh**: raise the element size, and put the small elements only where the
  stress is, with a *Face sizing* or a *Sphere of influence*. Closing other tabs helps too.
- **The part's surface couldn't be remeshed**: the mesh is of its CAD triangles, whose elements are poorer. Try another
  element size, or take out features much smaller than an element.
- **A result says the model has changed since this was solved**: something it depends on did (a load, the material's
  card, a sheet's number, the part's version). Solve it again. Undoing the change brings the result back.
- **... saved ... after you opened it: copy yours to a new analysis, or load theirs**, or **... changed ...
  after you opened it: reload it first** (`changed`): two people changed the analysis, or the material's card, at once.
  Nothing of either is lost: *History* has theirs.
- **The model isn't one Yansys can keep**, **Two things in the model share the id ...**, **... applies ..., which isn't
  one of the model's loads**, and the like (`invalid_model`): the page sent something the server doesn't keep, so nothing
  was saved. Reload the page; if it happens again, report it from Help. **The model is newer than this server knows of**:
  the page is newer than the server; reload it.
- **... is missing: a solve needs it**, **The yield strength is more than the ultimate strength**, and the like
  (`invalid_material`): the card's property it names can't be what was typed. Check its unit first.
  **...'s table has ... at 20 °C, and the card says ...: make them agree** is a property whose one value isn't its
  table's at 20 °C: correct whichever's wrong. A table's temperatures go up, each once, and density can't have one.
  **The yield strength is more than the ultimate strength at ...** compares the two tables there: change both from the
  same certificate, or correct the table that's wrong.
- **... is one Yansys comes with, which doesn't change: name yours apart**, or **Someone just made a material with that
  name** (`name_taken`): give the card another name, such as the stock's heat or its supplier.
- **The team has ... materials, the most there can be** (`too_many`): an admin deletes ones no longer used.
- **... is deleted: restore it first** (`deleted`): bring the analysis back from *Deleted analyses*. A deleted material
  can't be changed: make a new card.
- **Only whoever made ..., or an admin, can delete or restore it**, or **Only ..., leads of its part's folder in Vault, and
  admins can say who changes ...** (`not_yours`): ask one of them.
- **Only an admin can add, change, or delete a material**, or **change the slide template** (`admin_only`): ask an admin.
  A property you change on an analysis's *Material* panel is for that analysis alone, and needs no admin.
- **That isn't a PowerPoint file**, or **A slide template can't have slides or macros in it** (`invalid_template`): set
  the template from *Make slides*, which takes a file's slides out and keeps its style. A file it still can't read:
  open it in PowerPoint, and save it again as a .pptx.
- **Slides have no picture of a load case**: only load cases solved since you opened the page have one. Pick *Solve all*,
  then make the slides.

### Deals

- **Deals aren't set up on this server** (`deals_off`): the server has no eBay keyset. Whoever runs it
  sets one up (docs/deploying.md, "Deals").
- **The deals finder is busy with a ... now: wait for it to finish** (`deals_running`): a search, or a
  check of the deals shown, is going. Admin > Deals says when it's done; then search again.

### Asking Claude

- **Claude isn't set up on this server**, or **Claude has nothing to read on this server**
  (`assistant_off`): the site isn't set up to ask Claude, or has no help for it to read. An admin
  can ask whoever runs the server; meanwhile, search this help.
- **Claude has spent this month's budget for questions: it answers again on ...**
  (`assistant_month_spent`): its answers this month have cost what the site sets aside for them
  each month. It answers again on the day it says, the 1st of next month (from 00:00 UTC, which
  is the evening before in the US); meanwhile, search this help.
- **Claude has spent its budget for questions** (`assistant_spent`): its answers have cost what the
  site set aside for them in all, so it stops until that's raised. An admin can ask whoever runs
  the server to raise it.
- **Claude is out of API credits** (`assistant_no_credits`): the site's credits for Claude have run
  out. Credits that come each month come back with the next month's; otherwise, an admin can ask
  whoever runs the server.
- **Claude has reached its monthly spending limit at Anthropic: it answers again on ...**
  (`assistant_spend_limit`): Anthropic stopped the site's questions at a monthly limit on its
  account there, which starts again on the 1st (at 00:00 UTC, the evening before in the US). An
  admin can ask whoever runs the server to raise it sooner; meanwhile, search this help.
- **You've asked Claude as much as one person can in a day** (`assistant_daily_limit`): each
  person's questions can cost so much in 24 hours. As your questions from 24 hours ago fall out of
  that, you can ask again.
- **Claude is still answering your last question** (`assistant_busy`): Claude answers one question
  of yours at a time. Wait for the answer, or click *Stop*, then ask.
- **This conversation is too long for Claude: start a new one**,
  **A question holds up to 20,000 characters**, and the like (`bad_conversation`): a question, or
  the conversation so far, is longer than Claude takes. Shorten the question, or click
  *New conversation*.
- **A question takes up to 3 screenshots**, or **A conversation takes up to 6 screenshots in
  all: start a new one** (`bad_conversation`): take one off with its ×, or click
  *New conversation*. **Only a question has screenshots**: whatever sent it sent a screenshot
  with an answer, which Help never does.
- **A screenshot can be up to 3 MB**, or **That screenshot is ... by ... pixels: Claude reads up
  to 8,000 on a side** (`too_large`): Help makes a screenshot smaller before it sends it, so this
  comes from something else sending one; crop it, or save it smaller, then add it.
- **That isn't a PNG or a JPEG picture** (`not_an_image`), with a screenshot: add a PNG or a
  JPEG (a screenshot pasted is a PNG).
- **That isn't a picture**, **This browser can't make that picture smaller**, or **That picture
  is too big to send, even made smaller** (in Help, as you add one): the file isn't a picture
  the browser can open, or it's too big for the browser to shrink. Save it as a PNG or a JPEG,
  cropped to what matters, then add it. **You can add up to 3 screenshots**: take one off first.
- **Claude is overloaded or down**, **The server couldn't reach Claude**,
  **Claude's answer broke off**, and the like (`assistant_failed`): Claude didn't take the question,
  or its answer stopped partway. Try again in a minute or two, or ask another way if it says to; if
  it says Claude's API key isn't working, tell an admin.

### Requests

- **You've sent 10 requests in the last 24 hours** (`feedback_daily_limit`): each request has
  Claude look at it, so each person sends so many a day. Send more tomorrow, or put several
  things in one.
- **A request takes up to 3 screenshots** (`bad_request`): take one off with its ×. A screenshot
  that's too big, or isn't a PNG or a JPEG, says so as a question's does (see *Asking Claude*).
- **Request #... has no screenshot ...** (`not_found`): the screenshot's address is wrong. Open
  it from the request instead. Only whoever sent a request and admins see its screenshots: to
  anyone else, the request isn't there.
- **Only the site's owner can approve requests** (`feedback_owner_only`): approving starts
  Claude Code building it on the owner's Claude account, so only they can. Other admins can
  decline a request, or mark it done.
- **No one can approve requests on this server**, or **Approving needs the Claude Code routine
  that builds requests** (`feedback_routine_off`): whoever runs the server hasn't set up the
  owner, or the routine (its `YJSP_FEEDBACK_*` settings). Requests can still be sent, looked at,
  and declined.
- **Claude Code turned down the routine's token**, **Claude Code has no routine at ...**,
  **Claude Code has started as many routines as it will this hour**, and the like
  (`feedback_routine_failed`): Claude Code didn't start building it, and the request is still
  waiting, to approve again. Do what the message says: a token turned down needs a new one,
  made on the routine's page at claude.ai/code/routines and put in the server's settings; a
  paused routine needs turning back on there.
- **Request #... was approved already**, **was declined already**, or **is done already**
  (`feedback_decided`): someone else answered it first, or it was approved in another tab. Load
  the page again to see it.
- **Claude is looking at request #... now** (`feedback_looking`): wait for its look; the page
  shows it when it's done.
- **Claude isn't set up on this server**, **Claude has spent this month's budget**, and the like,
  as a request's look: Claude couldn't look at it then (see *Asking Claude*, above). Once it
  can, *Ask Claude to look again*.
- **Request #... not found** (`not_found`): there's no request with that number.

### The demo

The demo, at `/demo`, has made-up data that anyone can look at without signing in.

- **This is the demo, with made-up data: nothing in it can be changed** (`demo_read_only`): the
  demo can only be looked at. Uploading, checking out, editing a P&ID, and the rest work on a real
  site.
- **The demo's busy: try again in a minute** (`demo_busy`): too many people are looking at it at
  once. Wait a minute, and reload.
- **The demo isn't answering right now: try again in a few minutes** (`demo_down`): the demo's own
  server isn't running, perhaps because it's being remade, as it is each night. Try again in a few
  minutes. The site itself isn't affected.
- **The demo has no sign-in: everyone's its guest** (`not_found`): the demo has no sign-in pages.
  Open it at `/demo`.

### Anything

- **Nothing to check in**, **... is listed twice**, and other messages that say what's wrong
  (`bad_request`): a request that can't be done as asked. Do what the message says.
- **Not found**, **There's no ...**, or **... not found** (`not_found`): it isn't there (deleted, or
  never was), or you can't see it. Reload the page; for access, ask an admin or the folder's lead.
- **You need ... access**, and other refusals (`forbidden`): your role doesn't allow it. Ask an
  admin, or for Vault, the folder's lead.
- **... is deleted: restore it first**, and other clashes (`conflict`): what you asked for clashes
  with how things are now. Reload the page, and do what the message says.
- **... MB aren't accepted**, and other sizes (`too_large`): see
  [Uploads and downloads](#uploads-and-downloads).
- **Sign in first** (`unauthorized`): see [Signing in and accounts](#signing-in-and-accounts).
- **The server said** and a number, or **Can't reach the server**: no code, since the answer wasn't
  one of the server's own, or none came. The site may be restarting, or out of reach from where you
  are: check your connection, wait a minute, and try again. If it keeps happening, tell an admin.

## Glossary

- **Check out**: take a file to change it, on one computer (or in the web app); everyone else can
  still open it, read-only, until you check it in.
- **Check in**: save your changes to the vault as a new version, with a comment saying what
  changed; it ends your check-out.
- **Version**: a file's contents at one check-in, numbered v1, v2, v3...; versions never change, and
  every one is kept.
- **Workspace**: your computer's copy of the vault, at `C:\VLT` on every computer so assemblies find
  their parts; it holds only the files you've opened, checked out, or got.
- **References**: the files a file uses (an assembly's parts and sub-assemblies, the part or
  assembly a drawing shows), recorded at each check-in with the version of each.
- **Drawing**: a SolidWorks drawing (`.SLDDRW`); in the vault, it shows a part or assembly there,
  and is named after it.
- **Viewer, editor, lead**: the roles a folder gives, for everything in it. Viewers browse and
  download; editors also change files; leads also release check-outs and decide who has access.
- **Admin**: an account that can do everything, everywhere, and manages people and the whitelist
  (Admin, in the account menu).
- **Admin mode**: a switch in the account menu, for admins and folder leads, that adds releasing
  someone's check-out, and reverting a file they have checked out.
- **Trash**: where deleted files and folders wait, with their history; each folder has its own, and
  *Restore* brings things back.
- **Caliper**: Vault's 3D viewer in the browser, for parts, assemblies, and STEP, IGES, and STL
  files: turn them, cut them, and measure them, without SolidWorks.
- **The `vault` command**: Vault on the command line (`vault.exe`, from the web app's SolidWorks
  page), sharing the add-in's workspace and sign-in.
- **Dataset**: one uploaded file of test data in Yorg, read into channels; the file is kept as it
  came.
- **Channel**: one column of a dataset (a PT, a TC, a load cell, a valve's state), with its unit and
  its times.
- **Calculated channel**: a channel worked out from others by an expression, like `[LC-1] + [LC-2]`;
  it's the whole team's, in every dataset that has the channels it uses.
- **View**: plots saved for everyone, which open with any test's channels of the same names.
- **Mask**: a test on channels, like a valve open, that shades the plots where it holds and can hide
  the data elsewhere.
- **T0**: the time the plots count from, so time reads T−10, T0, T+15.
- **Marker**: a named line across the plots at a time (*M*); drag it to move it.
- **Script**: Python kept for everyone in Yorg's Scripts, working on the tests attached to it, and
  run in your browser.
- **Notebook**: how a script is laid out: cells run one at a time, sharing their variables, as in
  Jupyter.
- **Network**: a fluid system in FullFlow, its nodes and the edges between them, which FullFlow runs.
- **Knob**: a setting of a network's part that a fit or an anchor turns until the network matches a
  test.

## Getting more help

- **The rest of the help page**: [the user guide](../README.md), and
  [the SolidWorks add-in's](../client/src/Vault.SolidWorks/README.md), with its
  [When something goes wrong](../client/src/Vault.SolidWorks/README.md#when-something-goes-wrong).
  Signed in, members also see how Vault and Yorg work inside. In the web app, Yorg's *Help* page
  has Yorg's keys, and Vault's SolidWorks page has "If something's not right".
- **Ask Claude**: signed-in members can ask Claude from *Help*, the question mark at the top right
  of the web app. It has read this help, and answers from it with links to it, but it can be wrong:
  check what it says in the app. When it can't answer, it says why (see
  [Asking Claude](#asking-claude)).
- **An admin, or the folder's lead**: for access to a folder, a check-out someone left behind, an
  account waiting for approval, or the whitelist.
- **For the add-in**: its log, `%LOCALAPPDATA%\Vault\addin.log`. Send it with what you clicked, and
  when.

When you ask, give the message as you saw it, the file or dataset, and what you clicked.
