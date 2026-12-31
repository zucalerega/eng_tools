import { render, screen, waitFor, within } from "@testing-library/react";
import { createHash, randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { expect, inject, onTestFinished } from "vitest";
import { App } from "../src/App";
import { configureApi, type Account, type DealsStatus, type SiteSettings, type WhitelistEntry } from "../src/api";
import { type FileDetail, type VaultFile } from "../src/vault/api";
import { writeMesh, type Mesh } from "../src/vault/caliper/format";
import { SessionContext, SessionStore } from "../src/session";
import { StoreContext, VaultStore } from "../src/vault/store";
import type {
    BomLine,
    BomLineIn,
    BomRead,
    Component,
    ProgramDetail,
    ProgressChange,
    Review,
    Shop,
    ShopPart,
    ShopPartChange,
    Template,
} from "../src/buildflow/api";
import type { Diagram, DiagramDetail, DiagramFolder, Revision, Scheme } from "../src/piper/api";
import { readDocument, readDrawing, type Document, type Drawing } from "../src/piper/drawing";
import type { Catalog } from "../src/systemModels";
import type { Library, NetworkDetail, NetworkInfo, RunRecord, SweepInfo } from "../src/fullflow/api";
import type { DataFolder, Dataset, DatasetDetail, Formula, SavedView, ViewFolder } from "../src/yorg/api";
import { CHIEF } from "./server";

// Drives the real server the way the add-in and the CLI do, to set up what a test looks at.

const serverUrl = () => inject("serverUrl");

async function call<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (token) {
        headers["Authorization"] = `Bearer ${token}`;
    }
    // Bytes go as they are (isView: jsdom's TextEncoder makes arrays from another realm); the rest is JSON.
    const bytes = ArrayBuffer.isView(body) ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength) : null;
    if (body !== undefined && !bytes) {
        headers["Content-Type"] = "application/json";
    }
    const payload: BodyInit | undefined =
        body === undefined ? undefined : bytes ? new Uint8Array(bytes) : JSON.stringify(body);
    const response = await fetch(new URL(path, serverUrl()), { method, headers, body: payload });
    if (!response.ok) {
        throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
}

export interface Member {
    token: string;
    user: Account;
}

async function signIn(email: string): Promise<Member> {
    return call<Member>("POST", "/auth/dev-token", null, { email });
}

export class Team {
    /** A folder of its own, so tests don't see each other's files. */
    readonly folder = "Test-" + randomUUID().slice(0, 8);

    private constructor(readonly chief: Member) {}

    /** A new folder in which everyone may edit (as in ServerFixture, the C# tests' server). */
    static async create(): Promise<Team> {
        const team = new Team(await signIn(CHIEF));
        await call("POST", "/api/folders", team.chief.token, { path: team.folder });
        await team.grant(team.folder, null, "editor");
        await team.analyst(team.chief); // runs FullFlow networks (an admin isn't one by default)
        return team;
    }

    /** Make someone one of FullFlow's analysts, who alone run networks, as an admin does (Admin > Vault Access). */
    async analyst(member: Member, is = true): Promise<void> {
        await call("PATCH", `/api/users/${member.user.id}`, this.chief.token, { is_analyst: is });
    }

    /** Someone the chief invited, so they're approved from the start. */
    async member(name: string): Promise<Member> {
        const email = `${name.toLowerCase()}@rocketry.test`;
        try {
            await call("POST", "/api/users", this.chief.token, { email, name });
        } catch (error) {
            if (!String(error).includes("409")) {
                throw error; // 409: invited by an earlier test
            }
        }
        return signIn(email);
    }

    /** Someone the chief invited and made an admin: not the site's owner, who alone approves requests. */
    async admin(name: string): Promise<Member> {
        const member = await this.member(name);
        await call("PATCH", `/api/users/${member.user.id}`, this.chief.token, { is_admin: true });
        return member;
    }

    /** Someone signed in with the SolidWorks add-in on a computer, whose requests have said its version. */
    async addInOn(email: string, computer: string, version = "0.5.2.0"): Promise<Member> {
        const member = await call<Member>("POST", "/auth/dev-token", null, {
            email,
            client: `SolidWorks add-in on ${computer}`,
        });
        await fetch(new URL("/api/me", serverUrl()), {
            headers: { Authorization: `Bearer ${member.token}`, "User-Agent": `vault-client/${version}` },
        });
        return member;
    }

    /** Someone who made an account by signing in, as with a Georgia Tech account: without an invite. */
    async signUp(email: string): Promise<Member> {
        return signIn(email);
    }

    /**
     * Turn the whitelist on or off, as an admin does on the Whitelist tab. Every test starts with it off, as a new
     * server has it, so it goes off again when the test finishes.
     */
    async whitelist(on: boolean): Promise<void> {
        onTestFinished(async () => {
            await call("PATCH", "/api/settings", this.chief.token, { whitelist: false });
        });
        await call("PATCH", "/api/settings", this.chief.token, { whitelist: on });
    }

    /**
     * Set the oldest add-in and vault command that can change the vault, as an admin does in Admin > People. Every
     * test starts with any version allowed, as a new server has it, so any is allowed again when the test finishes.
     */
    async oldestClient(version: string | null): Promise<void> {
        onTestFinished(async () => {
            await call("PATCH", "/api/settings", this.chief.token, { min_client_version: null });
        });
        await call("PATCH", "/api/settings", this.chief.token, { min_client_version: version });
    }

    async settings(): Promise<SiteSettings> {
        return call<SiteSettings>("GET", "/api/settings", this.chief.token);
    }

    async addToWhitelist(emails: string[]): Promise<void> {
        await call("POST", "/api/whitelist", this.chief.token, { emails });
    }

    async whitelisted(): Promise<string[]> {
        return (await call<WhitelistEntry[]>("GET", "/api/whitelist", this.chief.token)).map((entry) => entry.email);
    }

    async grant(path: string, userId: number | null, role: string | null): Promise<void> {
        await call("PUT", "/api/grants", this.chief.token, { path, user_id: userId, role });
    }

    path(relative: string): string {
        return `${this.folder}/${relative}`;
    }

    /** Check files in as one check-in, each its text or its bytes; refs says which files each one uses. */
    async checkin(
        who: Member,
        files: Record<string, string | Uint8Array>,
        options: { comment?: string; host?: string; refs?: Record<string, string[]> } = {},
    ): Promise<VaultFile[]> {
        const items = [];
        for (const [relative, contents] of Object.entries(files)) {
            const data = typeof contents === "string" ? new TextEncoder().encode(contents) : contents;
            const sha256 = createHash("sha256").update(data).digest("hex");
            await call("PUT", `/api/blobs/${sha256}`, who.token, data);
            const references = (options.refs?.[relative] ?? []).map((used) => ({ path: this.path(used) }));
            items.push({ path: this.path(relative), sha256, size: data.length, references });
        }
        const body = { comment: options.comment ?? "", host: options.host ?? "TEST-PC", items };
        const result = await call<{ files: { file: VaultFile }[] }>("POST", "/api/checkin", who.token, body);
        return result.files.map((entry) => entry.file);
    }

    /** Put a file in the trash. */
    async trash(who: Member, relative: string): Promise<void> {
        await call("POST", "/api/delete", who.token, { files: [this.path(relative)] });
    }

    async checkout(who: Member, relative: string, host: string): Promise<void> {
        await call("POST", "/api/checkout", who.token, { files: [this.path(relative)], host });
    }

    /** Rename a file where it is: given its part number, say. force: even if files that use it wouldn't find it. */
    async rename(who: Member, relative: string, name: string, force = false): Promise<void> {
        await call("POST", "/api/rename", who.token, { file: this.path(relative), name, force });
    }

    /** Move a file into a folder. force: even if files that use it wouldn't find it there. */
    async move(who: Member, relative: string, to: string, force = false): Promise<void> {
        await call("POST", "/api/move", who.token, {
            files: [this.path(relative)],
            folders: [],
            to: this.path(to),
            force,
        });
    }

    /** A part number handed out (00000123-001), as New gets one; admins get them before numbering is turned on. */
    async partNumber(who: Member, kind = "001"): Promise<string> {
        const issued = await call<{ numbers: { number: string }[] }>("POST", "/api/numbers", who.token, { kind });
        return issued.numbers[0]!.number;
    }

    /** Say what a file is called (its title), as Edit title does. */
    async title(who: Member, relative: string, title: string): Promise<void> {
        await call("POST", "/api/files/metadata", who.token, { files: [{ file: this.path(relative), title }] });
    }

    /** A mesh uploaded as Vault for SolidWorks uploads them, gzip-compressed: its SHA-256. */
    async mesh(who: Member, mesh: Mesh): Promise<string> {
        const data = gzipSync(writeMesh(mesh));
        const sha256 = createHash("sha256").update(data).digest("hex");
        await call("PUT", `/api/blobs/${sha256}`, who.token, data);
        return sha256;
    }

    /** A version's 3D model, as Vault for SolidWorks makes them: a part's mesh, or an assembly's components. */
    async model(
        who: Member,
        file: VaultFile,
        model: { mesh?: Mesh; components?: unknown[]; configuration?: string; units?: string; mass?: object },
    ): Promise<void> {
        await call("PUT", `/api/files/${file.id}/caliper`, who.token, {
            version: file.version,
            configuration: model.configuration ?? "Default",
            units: model.units ?? "mm",
            mesh: model.mesh ? await this.mesh(who, model.mesh) : undefined,
            components: model.components,
            mass: model.mass,
        });
    }

    /** A file's 3D models, as Caliper lists them. */
    async caliperModels(id: number): Promise<{ version: number; configuration: string }[]> {
        return (
            await call<{ models: { version: number; configuration: string }[] }>(
                "GET",
                `/api/files/${id}/caliper`,
                this.chief.token,
            )
        ).models;
    }

    /** A drawing's PDF, of its latest version, as Vault for SolidWorks saves one when it checks the drawing in. */
    async drawingPdf(who: Member, file: VaultFile, pdf: string): Promise<void> {
        const data = new TextEncoder().encode(pdf);
        const sha256 = createHash("sha256").update(data).digest("hex");
        await call("PUT", `/api/blobs/${sha256}`, who.token, data);
        await call("PUT", `/api/files/${file.id}/drawing/pdf`, who.token, { version: file.version, pdf: sha256 });
    }

    /** A file's history, newest first, as its page shows it to someone. */
    async history(id: number, who: Member = this.chief): Promise<FileDetail["versions"]> {
        return (await call<FileDetail>("GET", `/api/files/${id}`, who.token)).versions;
    }

    /** Make an older version the latest again, as Revert does. */
    async revert(who: Member, file: VaultFile, version: number): Promise<void> {
        await call("POST", `/api/files/${file.id}/revert`, who.token, { version });
    }

    /** Change the comment of the check-in that made a file's latest version, as Edit comment does. */
    async editComment(who: Member, file: VaultFile, comment: string): Promise<void> {
        const [latest] = await this.history(file.id, who);
        await call("PUT", `/api/checkins/${latest!.checkin_id}/comment`, who.token, { comment });
    }

    /** Ask Yansys's API: its analyses, and its materials. */
    async yansys<T>(who: Member, method: string, path: string, body?: unknown): Promise<T> {
        return call<T>(method, `/api/yansys${path}`, who.token, body);
    }

    async file(id: number): Promise<VaultFile> {
        return (await call<{ file: VaultFile }>("GET", `/api/files/${id}`, this.chief.token)).file;
    }

    async account(email: string): Promise<Account | undefined> {
        const people = await call<Account[]>("GET", "/api/users", this.chief.token);
        return people.find((person) => person.email === email);
    }

    /** A saved view of a dataset, with one plot of one channel, in a folder: by its path ("": at the top), or its id. */
    async view(
        who: Member,
        name: string,
        dataset: number,
        channel: string,
        folder: string | number = "",
    ): Promise<SavedView> {
        const config = { datasets: [{ id: dataset, shift: 0 }], panels: [{ series: [{ dataset, channel }] }] };
        const where = typeof folder === "number" ? { folder_id: folder } : { folder };
        return call("POST", "/api/yorg/views", who.token, { name, ...where, datasets: [dataset], config });
    }

    /** A folder of Yorg's saved views (named to be unique to this test), in another or at the top. */
    async viewFolder(who: Member, name: string, parent: number | null = null): Promise<ViewFolder> {
        return call<ViewFolder>("POST", "/api/yorg/view-folders", who.token, {
            name: this.named(name),
            parent_id: parent,
        });
    }

    /** Every views' folder, as the server keeps them. */
    async viewFolders(who: Member): Promise<ViewFolder[]> {
        return call<ViewFolder[]>("GET", "/api/yorg/view-folders", who.token);
    }

    /** A new saved script, in a folder ("": at the top). */
    async addScript(
        who: Member,
        name: string,
        folder = "",
        code = "print(1)\n",
    ): Promise<{ id: string; name: string }> {
        return call("POST", "/api/yorg/scripts", who.token, { name, folder, code });
    }

    /** Every saved view, as the server keeps it. */
    async views(who: Member): Promise<SavedView[]> {
        return call<SavedView[]>("GET", "/api/yorg/views", who.token);
    }

    /** A script (the Python window's), as the server keeps it: found by its name. */
    async script(who: Member, name: string): Promise<{ id: string; name: string; code: string }> {
        const all = await call<{ id: string; name: string }[]>("GET", "/api/yorg/scripts", who.token);
        const found = all.find((one) => one.name === name);
        if (!found) {
            throw new Error(`There's no script called ${name}`);
        }
        return call("GET", `/api/yorg/scripts/${found.id}`, who.token);
    }

    /** Yorg's datasets, as the server lists them. */
    async datasets(who: Member): Promise<Dataset[]> {
        return call<Dataset[]>("GET", "/api/yorg/datasets", who.token);
    }

    /** A file of test data, uploaded to Yorg (named to be unique to this test), in a folder or at the top. */
    async data(who: Member, name: string, csv: string, folder: number | null = null): Promise<DatasetDetail> {
        const params = new URLSearchParams({
            filename: `${name}.csv`,
            name: `${name} ${this.folder}`,
            ...(folder === null ? {} : { folder: String(folder) }),
        });
        return call<DatasetDetail>("POST", `/api/yorg/datasets?${params}`, who.token, new TextEncoder().encode(csv));
    }

    /** A calculated channel, for the whole team (named to be unique to this test). */
    async formula(who: Member, name: string, expression: string, unit = ""): Promise<Formula> {
        return call<Formula>("POST", "/api/yorg/formulas", who.token, {
            name: this.named(name),
            expression,
            unit,
            description: "",
        });
    }

    /** A folder of Yorg's datasets (named to be unique to this test), in another or at the top. */
    async dataFolder(who: Member, name: string, parent: number | null = null): Promise<DataFolder> {
        return call<DataFolder>("POST", "/api/yorg/folders", who.token, {
            name: this.named(name),
            parent_id: parent,
        });
    }

    /** Yorg's folders of datasets, as the server lists them. */
    async yorgFolders(who: Member): Promise<DataFolder[]> {
        return call<DataFolder[]>("GET", "/api/yorg/folders", who.token);
    }

    /** A Piper diagram (named to be unique to this test), with a drawing, or an empty one. */
    async diagram(who: Member, name: string, drawing?: Drawing, folder = ""): Promise<DiagramDetail> {
        return call<DiagramDetail>("POST", "/api/piper/diagrams", who.token, {
            name: this.named(name),
            folder,
            drawing,
        });
    }

    /** A Piper folder (named to be unique to this test), in another or at the top. */
    async piperFolder(who: Member, name: string, parent: number | null = null): Promise<DiagramFolder> {
        return call<DiagramFolder>("POST", "/api/piper/folders", who.token, {
            name: this.named(name),
            parent_id: parent,
        });
    }

    /** A FullFlow network (named to be unique to this test), as drawn (nothing, if not given). */
    async network(who: Member, name: string, network?: unknown, folder: number | null = null): Promise<NetworkDetail> {
        return call<NetworkDetail>("POST", "/api/fullflow/networks", who.token, {
            name: this.named(name),
            folder_id: folder,
            network,
        });
    }

    /** A FullFlow network as the server keeps it. */
    async fullflowNetwork(who: Member, id: number): Promise<NetworkDetail> {
        return call<NetworkDetail>("GET", `/api/fullflow/networks/${id}`, who.token);
    }

    /** What FullFlow's networks are made of: the parts there are, and the team's own fluids and materials. */
    async fullflowParts(who: Member): Promise<{ catalog: Catalog; library: Library }> {
        const [catalog, library] = await Promise.all([
            call<Catalog>("GET", "/api/fullflow/catalog", who.token),
            call<Library>("GET", "/api/fullflow/library", who.token),
        ]);
        return { catalog, library };
    }

    /** A FullFlow network's sweeps, the last first. */
    async fullflowSweeps(who: Member, id: number): Promise<SweepInfo[]> {
        return call<SweepInfo[]>("GET", `/api/fullflow/networks/${id}/sweeps`, who.token);
    }

    /** The Yorg folder a FullFlow network's runs go to. */
    async fullflowYorgPath(who: Member, id: number, folder: number | null): Promise<NetworkInfo> {
        return call<NetworkInfo>("PATCH", `/api/fullflow/networks/${id}`, who.token, { yorg_folder_id: folder });
    }

    /** A FullFlow network's run history, the last first. */
    async fullflowHistory(who: Member, id: number): Promise<RunRecord[]> {
        return call<RunRecord[]>("GET", `/api/fullflow/networks/${id}/history`, who.token);
    }

    /** Keep a run in a FullFlow network's history, as the editor does once it's done. */
    async fullflowRecord(who: Member, id: number, run: Partial<RunRecord>): Promise<RunRecord> {
        return call<RunRecord>("POST", `/api/fullflow/networks/${id}/history`, who.token, run);
    }

    /** Start editing a FullFlow network, as another window would. */
    async editNetwork(who: Member, id: number): Promise<NetworkInfo> {
        return call<NetworkInfo>("POST", `/api/fullflow/networks/${id}/lock`, who.token, { force: false });
    }

    /** A Piper diagram's name, as diagram() made it. */
    named(name: string): string {
        return `${name} ${this.folder}`;
    }

    /** A Piper diagram as the server keeps it, its drawing read: its first page, and all of them. */
    async piperDiagram(who: Member, id: number): Promise<DiagramDetail & { read: Drawing; document: Document }> {
        const found = await call<DiagramDetail>("GET", `/api/piper/diagrams/${id}`, who.token);
        return { ...found, read: readDrawing(found.drawing), document: readDocument(found.drawing) };
    }

    /** A drawing saved, as the editor saves one: from the version it was changed from. */
    async saveDrawing(who: Member, id: number, drawing: Drawing, version: number): Promise<Diagram> {
        return call<Diagram>("PUT", `/api/piper/diagrams/${id}/drawing`, who.token, { drawing, version });
    }

    /** Start editing a diagram (force: an admin taking it over), as another window would. */
    async editDiagram(who: Member, id: number, force = false): Promise<Diagram> {
        return call<Diagram>("POST", `/api/piper/diagrams/${id}/lock`, who.token, { force });
    }

    async doneEditing(who: Member, id: number): Promise<Diagram> {
        return call<Diagram>("DELETE", `/api/piper/diagrams/${id}/lock`, who.token);
    }

    async revisions(who: Member, id: number): Promise<Revision[]> {
        return call<Revision[]>("GET", `/api/piper/diagrams/${id}/revisions`, who.token);
    }

    async deleteDiagram(who: Member, id: number): Promise<Diagram> {
        return call<Diagram>("DELETE", `/api/piper/diagrams/${id}`, who.token);
    }

    /** The parts a FullFlow network can have. */
    async networkCatalog(): Promise<Catalog> {
        return call<Catalog>("GET", "/api/fullflow/catalog", this.chief.token);
    }

    /** A Piper color scheme of this test's own (named to be unique to it): not the team's default, which every
     * test's new diagrams start with. */
    async scheme(who: Member, name: string, fluids: Scheme["fluids"]): Promise<Scheme> {
        const states = { no: "#2e9e4f", nc: "#d64541", fip: "#5b7a99", other: "#e0a500" };
        return call<Scheme>("POST", "/api/piper/schemes", who.token, { name: this.named(name), fluids, states });
    }

    async changeScheme(who: Member, id: number, change: Partial<Pick<Scheme, "name" | "fluids">>): Promise<Scheme> {
        return call<Scheme>("PATCH", `/api/piper/schemes/${id}`, who.token, change);
    }

    /** A Buildflow program (named to be unique to this test), made by the chief from a starting layout. */
    async program(name: string, template: Template = "rocket"): Promise<ProgramDetail> {
        return call<ProgramDetail>("POST", "/api/buildflow/programs", this.chief.token, {
            name: this.named(name),
            template,
        });
    }

    /** A Buildflow program's bill of design, as the server keeps it. */
    async bill(id: number): Promise<ProgramDetail> {
        return call<ProgramDetail>("GET", `/api/buildflow/programs/${id}`, this.chief.token);
    }

    /** Buildflow's shop as the server keeps it: its machines, its queue, who's trained, and each machine's load. */
    async shop(): Promise<Shop> {
        return call<Shop>("GET", "/api/buildflow/shop", this.chief.token);
    }

    /** A part in the shop's queue, as someone queued it on the Shop page. */
    async queuePart(who: Member, part: ShopPartChange & { name: string; machine_id: number }): Promise<ShopPart> {
        return call<ShopPart>("POST", "/api/buildflow/shop/parts", who.token, part);
    }

    /** Say what a component is, as its panel does: a part number in it is what the deals finder searches for. */
    async describe(component: number, description: string): Promise<Component> {
        return call<Component>("PATCH", `/api/buildflow/components/${component}`, this.chief.token, { description });
    }

    /** Have the deals finder search now, as an admin does on Admin > Deals, and wait for it to finish. */
    async searchDeals(): Promise<DealsStatus> {
        let status = await call<DealsStatus>("POST", "/api/deals/search", this.chief.token);
        while (status.running) {
            await new Promise((wait) => setTimeout(wait, 100));
            status = await call<DealsStatus>("GET", "/api/deals/status", this.chief.token);
        }
        return status;
    }

    /** A component's build plan, as its panel or the plan page sets it: its lead time (days), and its ready-by day. */
    async plan(component: number, change: { lead_days?: number | null; need_by?: string | null }): Promise<Component> {
        return call<Component>("PATCH", `/api/buildflow/components/${component}`, this.chief.token, change);
    }

    /** A program's BOM read in, as the BOM page reads in a spreadsheet: the whole BOM (or one component's). */
    async readBom(program: number, lines: Partial<BomLineIn>[], componentId: number | null = null): Promise<BomRead> {
        const full = lines.map((line) => ({
            component_id: null,
            part_number: "",
            description: "",
            quantity: null,
            unit: "",
            vendor: "",
            unit_cost: null,
            lead_days: null,
            url: "",
            status: null,
            ...line,
        }));
        return call<BomRead>("PUT", `/api/buildflow/programs/${program}/bom`, this.chief.token, {
            lines: full,
            component_id: componentId,
            file: "BOM.xlsx",
        });
    }

    /** A program's BOM, as the server keeps it. */
    async bom(program: number): Promise<BomLine[]> {
        return call<BomLine[]>("GET", `/api/buildflow/programs/${program}/bom`, this.chief.token);
    }

    /** A design review, as someone starts one on a program's page with New review. */
    async review(
        who: Member,
        program: number,
        body: { milestone_id: number; name: string; held_on?: string | null; component_ids: number[] },
    ): Promise<Review> {
        return call<Review>("POST", `/api/buildflow/programs/${program}/reviews`, who.token, body);
    }

    /** A design review, as the server keeps it. */
    async reviewOf(id: number): Promise<Review> {
        return call<Review>("GET", `/api/buildflow/reviews/${id}`, this.chief.token);
    }

    /** A component's progress at a milestone, as the bill's chips and its panel set it. */
    async progress(who: Member, component: number, milestone: number, change: ProgressChange): Promise<Component> {
        return call<Component>(
            "PUT",
            `/api/buildflow/components/${component}/progress/${milestone}`,
            who.token,
            change,
        );
    }
}

// A folder's page names its folders twice: in its table, and in the folder tree beside it. These look
// in one of them (or in the breadcrumbs), waiting for it as findBy does.

/** The folder page's table of folders and files. */
export const table = async () => within(await screen.findByRole("table", { name: "Files" }));

/** The folder tree beside the table. */
export const folderTree = async () => within(await screen.findByRole("navigation", { name: "Folder tree" }));

/** The breadcrumbs above a page's title: Files / Team / Folder. */
export const breadcrumbs = async () => within(await screen.findByRole("navigation", { name: "Folders" }));

// A page can show a change it made as soon as the vault syncs, before it has finished making it (fetching the vault
// again): until then its dialog stays open, and its buttons wait. These wait for it to finish.

/** No dialog open: the last one has finished and closed (on a folder's page, unpicking what it changed). */
export const dialogClosed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

/** A button, once the page lets it be pressed. */
export const pressable = (name: string) =>
    waitFor(() => {
        const button = screen.getByRole<HTMLButtonElement>("button", { name });
        expect(button.disabled).toBe(false);
        return button;
    });

/** The web app at this page, as this person, talking to the test server. */
export function renderApp(who: Member, page: string) {
    configureApi({ baseUrl: serverUrl(), token: who.token });
    window.history.pushState(null, "", page);
    const session = new SessionStore();
    session.start();
    const store = new VaultStore(session, 150); // poll often, so changes elsewhere show up quickly
    onTestFinished(() => {
        store.stop();
        session.stop();
    });
    return render(
        <SessionContext.Provider value={session}>
            <StoreContext.Provider value={store}>
                <App />
            </StoreContext.Provider>
        </SessionContext.Provider>,
    );
}
