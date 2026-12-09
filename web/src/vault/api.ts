// Vault's part of the server's API (server/src/yjsp_server/vault/schemas.py, or /docs on a running server).

import { apiUrl, ApiError, Bytes, query, request, requestBytes, type UserRef } from "../api";

export type Role = "admin" | "lead" | "editor" | "viewer";

export interface Folder {
    id: number;
    path: string;
    name: string;
    role: Role | null; // yours here; null: you can only pass through to a folder below
    deleted_at?: string | null; // in a folder's trash: when it was deleted, and by whom
    deleted_by?: UserRef | null;
}

export interface Lock {
    user: UserRef;
    host: string;
    since: string;
}

/** A file that another file's latest version uses, and the version it was checked in with. */
export interface Use {
    file_id: number;
    version: number;
}

export interface VaultFile {
    id: number;
    path: string;
    name: string;
    folder_id: number;
    version: number;
    size: number;
    sha256: string;
    created_at: string; // when it was added (its version 1), and by whom
    created_by: UserRef | null;
    modified_at: string; // its latest version's: when it was last changed, and by whom
    modified_by: UserRef;
    checked_out: Lock | null;
    deleted_at: string | null;
    deleted_by?: UserRef | null;
    uses: Use[]; // an assembly's parts, a drawing's model: files you can see, maybe deleted since
    title: string; // what it's called: its name without its type, until someone names it
    vendor: boolean; // a vendor's part (a McMaster screw), which keeps the vendor's name rather than a part number
    former_names: string[]; // the names it had before, oldest first: SolidWorks files saved then still use them
}

export interface Listing {
    folder: Folder;
    folders: Folder[];
    files: VaultFile[];
}

export interface Reference {
    file_id: number;
    path: string;
    version: number;
    deleted: boolean;
}

export interface Version {
    number: number;
    size: number;
    sha256: string;
    created_at: string;
    author: UserRef;
    comment: string;
    host: string;
    checkin_id: number;
    references: Reference[];
    // Its check-in's comment, changed since it was made: when, and by whom (null if it never was).
    comment_edited_at?: string | null;
    comment_edited_by?: UserRef | null;
    comment_editable?: boolean; // you may change it: you checked it in, or you lead its files' folders
}

export interface FileDetail {
    file: VaultFile;
    versions: Version[]; // newest first
    used_by: { file: VaultFile; uses_version: number }[];
}

export interface Sync {
    seq: number;
    full: boolean;
    folders: Folder[];
    files: VaultFile[];
    paused?: Pause | null; // an admin has the vault paused: changes wait until it's back
}

/** An admin's pause: every change but theirs, from the computer they paused it on, waits until it's back. */
export interface Pause {
    by: UserRef;
    since: string;
    host: string;
    reason: string;
}

/** Whether new files take part numbers, and the next number to hand out (docs/vault.md, "Part numbers"). */
export interface Numbering {
    mode: "off" | "offer" | "require";
    next_number: number;
}

/** A kind of part number, its last three digits: 001 Part, 501 Assembly. */
export interface PartKind {
    code: string;
    label: string;
    applies: "part" | "assembly" | "any";
    retired: boolean;
}

/** A part number handed out: 00000123-001, with what the file that takes it is to be called. */
export interface PartNumber {
    number: string;
    kind: string;
    title: string;
    issued_at: string;
    file_id: number | null; // the file that has it, once one does
}

export interface VaultEvent {
    id: number;
    at: string;
    action: string;
    user: UserRef | null;
    folder_id: number | null;
    file_id: number | null;
    detail: Record<string, unknown>;
    checkin_id?: number | null;
    comment?: string | null;
}

export interface Grant {
    folder: string; // where it's granted: this folder or one above it
    user: UserRef | null; // null: everyone
    role: Role;
}

export interface Grants {
    folder: Folder;
    grants: Grant[];
}

export interface Moved {
    folders: Folder[];
    files: VaultFile[];
}

/** What a delete did: the folders it deleted, and the files it was given. */
export type Deleted = Moved;

export interface CheckinRequest {
    comment: string;
    host: string;
    items: { path: string; sha256: string; size: number; references: { path: string }[]; vendor?: boolean }[];
}

/**
 * Where a 3D model is from: Vault for SolidWorks made it, from what SolidWorks had open ("solidworks"); or the server
 * read it from the version's file: a part's from the 3D view SolidWorks saved there ("view": the triangles it drew),
 * or made from the solid it kept ("solid": the server's own triangles, close to SolidWorks'); an assembly's components,
 * or a part's from before the server noted which ("file").
 */
export type CaliperSource = "solidworks" | "view" | "solid" | "file";

/** A version's 3D model in one configuration, for Caliper. */
export interface CaliperModel {
    version: number;
    configuration: string;
    kind: "part" | "assembly"; // a part's is a mesh; an assembly's, its components
    units: "mm" | "cm" | "m" | "in" | "ft"; // the document's length unit
    created_at: string;
    created_by: UserRef; // who made it, in SolidWorks; for one the server read, who first opened it
    source: CaliperSource;
    // Its mass properties, as SolidWorks worked them out when Vault for SolidWorks made it; null (or missing, from a
    // server from before it kept them): not known.
    mass?: CaliperMass | null;
}

/**
 * A model's mass properties, as SolidWorks works them out (Evaluate > Mass Properties) in its configuration: in
 * kilograms and meters, in the model's own coordinates. Matrices are 3 x 3, by rows.
 */
export interface CaliperMass {
    mass: number; // kg
    volume: number; // m³
    area: number; // m², its surface's
    density: number | null; // kg/m³, as SolidWorks has it; null: not given
    center: number[]; // its center of mass (m)
    inertia: number[]; // its moments of inertia about its center of mass, along its axes (kg·m²): Lxx, Lxy, ... Lzz
    inertia_at_origin: number[]; // and about its origin: Ixx, Ixy, ... Izz
    principal_moments: number[]; // about its center of mass (kg·m²), as SolidWorks orders them
    principal_axes: number[]; // theirs: Px, Py, Pz, three unit vectors one after the other
    materials: string[]; // a part's materials, each once; none: SolidWorks was given none (and took water's density)
}

/**
 * What Caliper estimates a part's, or a STEP, IGES, or STL file's, mass properties with where SolidWorks gave none:
 * the materials its bodies are of, as its file keeps them, or as someone picked.
 */
export interface CaliperMaterial {
    file_id: number;
    version: number;
    configuration: string; // "" for a STEP, IGES, or STL file
    bodies: Record<string, { material: string; density: number }>; // by body name: those with their own (kg/m³)
    // The other bodies': their material (null: none named, or not known), density (kg/m³; null: not known), and where
    // it's from: the file; none (no material in the file, so SolidWorks takes water's); picked; or null, not known.
    material: string | null;
    density: number | null;
    source: "file" | "none" | "picked" | null;
    picked: { material: string; density: number; created_at: string; created_by: UserRef } | null;
    can_pick: boolean; // whether you may pick one: editor rights to the folder
}

/** A model, by the file version and configuration it's of. */
export interface CaliperModelKey {
    file_id: number;
    version: number;
    configuration: string;
}

/** The model that shows a part in an assembly: the one wanted, or the nearest there is, and the better ones missed. */
export interface CaliperBest {
    model: CaliperModel;
    missed: { version: number; configuration: string; message: string }[]; // best first; "": as it was saved
}

/** A configuration of a version, as its file lists it, for Caliper to offer. */
export interface CaliperConfiguration {
    name: string;
    active: boolean; // the one SolidWorks had open when it saved the file
    saved: boolean; // up to date then, so the file keeps its shape: the server can read its model
    model: boolean; // it has a 3D model
}

export interface CaliperConfigurations {
    version: number;
    configurations: CaliperConfiguration[]; // as the file lists them, then any others that have models
    unreadable: string | null; // why the file's own list couldn't be read: then those with models are listed
}

/** A component of an assembly's model: a part or sub-assembly, where the assembly has it. */
export interface CaliperComponent {
    name: string;
    file_id: number | null; // null: its file isn't in the vault (a virtual part's is kept inside the assembly)
    version: number | null; // the one shown: its file's latest, or the one the assembly was checked in with
    pinned: number | null; // the version the assembly was checked in with
    configuration: string;
    transform: number[]; // rows of a 3 x 4 matrix to the assembly's coordinates (mm)
    hidden: boolean;
    color: [number, number, number] | null;
    opacity: number;
    mesh: string | null; // a shape the model carries: a virtual part's, or a part's that isn't in the vault
    carrier: CaliperModelKey | null; // the model that carries it: this assembly's, or a sub-assembly's
    model: boolean; // whether its file has a model of its own, at the version shown and in its configuration
    source: CaliperSource | null; // where that model, or the shape carried, is from
    kind: "part" | "assembly" | null; // its file's
    format?: "step" | "iges" | null; // a STEP or IGES file's, placed with 3D Interconnect: read as it is
    virtual?: boolean; // kept inside the assembly (a routed tube): without a mesh, no shape of it was found there
    layout: number | null; // a sub-assembly's: the version whose components these are
    deleted: boolean; // its file is in the trash
    file: string | null; // its file's name, for one that isn't in the vault
    children: CaliperComponent[];
}

export interface CaliperAssembly {
    model: CaliperModel;
    components: CaliperComponent[];
    left_out: number; // components in files you can't see
    wanted: CaliperModelKey[]; // newer sub-assemblies without a model yet: made, they show their own components
}

/** A sheet of a drawing: its name ("" where the file doesn't say), and whether SolidWorks saved a picture of it. */
export interface DrawingSheet {
    name: string;
    picture: boolean;
}

/** What Caliper shows of a drawing's version: the PDF Vault for SolidWorks made of it, or the pictures of its sheets. */
export interface DrawingView {
    version: number;
    pdf: { size: number; created_at: string; created_by: UserRef } | null;
    sheets: DrawingSheet[];
    unreadable: string | null; // why its sheets couldn't be read
    // The files it was checked in with that you can see (its model), at those versions and their latest: SolidWorks
    // draws its views from the latest, so a newer one means its PDF may show an older shape.
    models?: { file_id: number; path: string; version: number; latest_version: number }[];
}

export const vaultApi = {
    folder: (path: string) => request<Listing>("GET", "/api/folders?" + query({ path })),
    /** A folder's trash: the folders and files deleted from it. */
    trash: (path: string) => request<Listing>("GET", "/api/folders?" + query({ path, deleted: true })),
    sync: (since: number) => request<Sync>("GET", "/api/sync?" + query({ since })),
    file: (id: number) => request<FileDetail>("GET", `/api/files/${id}`),
    activity: (options: { before?: number; fileId?: number; limit?: number } = {}) =>
        request<VaultEvent[]>(
            "GET",
            "/api/activity?" + query({ before: options.before, file_id: options.fileId, limit: options.limit }),
        ),
    /** Lock files for you on host: a computer's name, or the web app's (WEB_HOST). */
    checkout: (fileIds: number[], host: string) =>
        request<{ files: VaultFile[] }>("POST", "/api/checkout", { files: fileIds, host }),
    /** Your own check-outs undone, or (for a lead) someone else's released. */
    releaseCheckouts: (fileIds: number[]) =>
        request<{ files: VaultFile[] }>("POST", "/api/undo-checkout", { files: fileIds }),
    revert: (fileId: number, version: number, comment: string, force: boolean) =>
        request<VaultFile>("POST", `/api/files/${fileId}/revert`, { version, comment, force }),
    /** Change a check-in's comment, for every file in it: no new version, and no check-out. */
    editComment: (checkinId: number, comment: string) =>
        request<{ checkin_id: number; comment: string; edited_at: string | null; edited_by: UserRef | null }>(
            "PUT",
            `/api/checkins/${checkinId}/comment`,
            { comment },
        ),
    grants: (path: string) => request<Grants>("GET", "/api/grants?" + query({ path })),
    setGrant: (path: string, userId: number | null, role: Role | null) =>
        request<Grants>("PUT", "/api/grants", { path, user_id: userId, role }),
    downloadUrl: (fileId: number, version?: number) =>
        apiUrl(`/api/files/${fileId}/content` + (version === undefined ? "" : "?" + query({ version }))),
    createFolder: (path: string) => request<Folder>("POST", "/api/folders", { path }),
    /** Into a folder. force: even if files that use them wouldn't find them there (they're pointed at them again). */
    move: (files: number[], folders: string[], to: string, force = false) =>
        request<Moved>("POST", "/api/move", { files, folders, to, force }),
    /** Where it is. force: even if files that use it, or what's in it, wouldn't find it under the new name. */
    rename: (target: { file: number } | { folder: string }, name: string, force = false) =>
        request<Moved>("POST", "/api/rename", { ...target, name, force }),
    numbering: () => request<Numbering>("GET", "/api/numbering"),
    /** Turn part numbers on or off for new files, or move the next number on (admins). */
    setNumbering: (change: { mode?: Numbering["mode"]; next_number?: number }) =>
        request<Numbering>("PUT", "/api/numbering", change),
    partKinds: () => request<PartKind[]>("GET", "/api/part-kinds"),
    addPartKind: (kind: Omit<PartKind, "retired">) => request<PartKind>("POST", "/api/part-kinds", kind),
    changePartKind: (code: string, change: Partial<Omit<PartKind, "code">>) =>
        request<PartKind>("PATCH", `/api/part-kinds/${code}`, change),
    /** Hand out the next part numbers, of a kind, for new files: a file checked in named by one takes it. */
    reserveNumbers: (kind: string, title: string, count = 1) =>
        request<{ numbers: PartNumber[] }>("POST", "/api/numbers", { kind, title, count }),
    /** Your part numbers that no file has yet. */
    myNumbers: () => request<{ numbers: PartNumber[] }>("GET", "/api/numbers"),
    releaseNumbers: (numbers: string[]) =>
        request<{ numbers: PartNumber[] }>("POST", "/api/numbers/release", { numbers }),
    /** Pause the vault (admins): every change but yours, from host, waits until it's unpaused. */
    pause: (host: string, reason: string) => request<Pause>("PUT", "/api/vault/pause", { host, reason }),
    unpause: () => request<unknown>("DELETE", "/api/vault/pause"),
    /** Say what files are called, or whether they're vendors' parts: not a new version, and no check-out. */
    describe: (files: { file: number; title?: string; vendor?: boolean }[]) =>
        request<{ files: VaultFile[] }>("POST", "/api/files/metadata", { files }),
    /** To the trash: files, and folders with everything in them. force: even if files elsewhere use them. */
    delete: (files: number[], folders: string[], force: boolean) =>
        request<Deleted>("POST", "/api/delete", { files, folders, force }),
    restore: (fileId: number) => request<VaultFile>("POST", `/api/files/${fileId}/restore`),
    restoreFolder: (folderId: number) => request<Folder>("POST", `/api/folders/${folderId}/restore`),
    /** Whether the server has these contents already (so the upload can be skipped). */
    hasBlob: async (sha256: string): Promise<boolean> => {
        try {
            await request<unknown>("HEAD", `/api/blobs/${sha256}`);
            return true;
        } catch (error) {
            if (error instanceof ApiError && error.status === 404) {
                return false;
            }
            throw error;
        }
    },
    uploadBlob: (sha256: string, data: Uint8Array<ArrayBuffer>) =>
        request<unknown>("PUT", `/api/blobs/${sha256}`, new Bytes(data)),
    checkin: (body: CheckinRequest) =>
        request<{ files: { status: string; file: VaultFile }[] }>("POST", "/api/checkin", body),
    /** A file's 3D models for Caliper: each version's, newest first, in each configuration. */
    caliperModels: (fileId: number) => request<{ models: CaliperModel[] }>("GET", `/api/files/${fileId}/caliper`),
    /**
     * Make a version's 3D model from the 3D view SolidWorks saved in the file; or the model it has already. In a
     * configuration, from the solid SolidWorks kept of it, where it kept one.
     */
    makeCaliperModel: (fileId: number, version: number, configuration?: string) =>
        request<CaliperModel>("POST", `/api/files/${fileId}/caliper/make`, { version, configuration }),
    /** A version's configurations: which SolidWorks saved it in, which it kept, and which have models. */
    caliperConfigurations: (fileId: number, version: number) =>
        request<CaliperConfigurations>("GET", `/api/files/${fileId}/caliper/configurations?` + query({ version })),
    /**
     * An assembly's components: as its version was checked in, each part at the version it had then; or, with latest,
     * as it is now, each part and sub-assembly at its latest version.
     */
    caliperAssembly: (fileId: number, version: number, configuration: string, latest = false) =>
        request<CaliperAssembly>(
            "GET",
            `/api/files/${fileId}/caliper/assembly?` + query({ version, configuration, latest: latest || undefined }),
        ),
    /** The model that shows a part in an assembly, made from its file if need be: the one wanted, or the nearest. */
    caliperBest: (fileId: number, version: number, configuration: string, pinned: number | null) =>
        request<CaliperBest>("POST", `/api/files/${fileId}/caliper/best`, {
            version,
            configuration,
            pinned: pinned ?? undefined,
        }),
    /** What these parts', and STEP, IGES, and STL files', mass properties are estimated with: their materials. */
    caliperMaterials: (models: CaliperModelKey[]) =>
        request<{ materials: CaliperMaterial[] }>("POST", "/api/caliper/materials", { models }).then(
            (result) => result.materials,
        ),
    /** Pick the material a version's mass properties are estimated with, for everyone; or, with null, take it away. */
    pickMaterial: (fileId: number, model: CaliperModelKey, material: { name: string; density: number } | null) =>
        request<CaliperMaterial>("PUT", `/api/files/${fileId}/caliper/material`, {
            version: model.version,
            configuration: model.configuration,
            material: material?.name ?? null,
            density: material?.density,
        }),
    /** A part's mesh (caliper/format.ts), or with mesh, a virtual part's that an assembly's model carries. */
    caliperMesh: (fileId: number, version: number, configuration: string, mesh?: string) =>
        requestBytes(`/api/files/${fileId}/caliper/mesh?` + query({ version, configuration, mesh })),
    /** A drawing's version, for Caliper: the PDF Vault for SolidWorks made of it, if it made one, and its sheets. */
    drawing: (fileId: number, version: number) =>
        request<DrawingView>("GET", `/api/files/${fileId}/drawing?` + query({ version })),
    /** The picture of a drawing's sheet (1 for the first) that SolidWorks saved in the file: a PNG. */
    sheetPictureUrl: (fileId: number, version: number, sheet: number) =>
        apiUrl(`/api/files/${fileId}/drawing/sheet?` + query({ version, sheet })),
    /** The PDF Vault for SolidWorks made of a drawing's version, to show in a frame. */
    drawingPdfUrl: (fileId: number, version: number) =>
        apiUrl(`/api/files/${fileId}/drawing/pdf?` + query({ version })),
};
