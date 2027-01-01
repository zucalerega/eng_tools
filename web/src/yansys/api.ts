import { Bytes, request, requestBytes, type UserRef } from "../api";
import type { Values } from "./fea/results";
import type { MaterialProperties, Model } from "./model";

// Yansys's API (/api/yansys, server/src/yjsp_server/yansys/schemas.py).

const V = "/api/yansys";

export interface AnalysisInfo {
    id: number;
    name: string;
    description: string;
    version: number; // each save names the version it changed, and gets the next
    revision: number;
    summary: { part?: { file: number; version: number; path: string } | null; cases?: number; requirements?: number };
    created_at: string;
    created_by: UserRef | null;
    updated_at: string;
    updated_by: UserRef | null;
    deleted_at: string | null;
    editors: UserRef[]; // the people added to it, who change it as whoever made it does
    can_edit: boolean;
    can_share: boolean; // add people to it, and take them off
    can_delete: boolean;
}

/** What a load case came to when it was last solved (in SI), and what it was solved of (inputs: resolve.ts's key). */
export interface CaseResult {
    case: string;
    inputs: string;
    values: Values;
    mesh: Record<string, number>;
    solver: string;
    elapsed: number;
    solved_at: string;
    solved_by: UserRef | null;
}

export interface AnalysisDetail extends AnalysisInfo {
    model: Record<string, unknown>; // model.ts reads it
    results: CaseResult[];
}

export interface RevisionInfo {
    number: number;
    note: string;
    author: UserRef | null;
    created_at: string;
    saved_at: string;
    restored_from: number | null;
    size: number;
}

export interface LibraryMaterial {
    key: string;
    name: string;
    properties: MaterialProperties;
    source: string;
}

export interface MaterialCard {
    id: number;
    name: string;
    revision: number;
    properties: MaterialProperties;
    source: string;
    created_by: UserRef | null;
    updated_at: string;
    updated_by: UserRef | null;
    deleted_at: string | null;
}

export interface MaterialRevision {
    number: number;
    name: string;
    properties: MaterialProperties;
    source: string;
    note: string;
    author: UserRef | null;
    saved_at: string;
}

export interface Materials {
    library: LibraryMaterial[];
    cards: MaterialCard[];
}

/** The team's slide template, which admins set. */
export interface TemplateInfo {
    name: string; // the file it was made of
    size: number;
    updated_at: string;
    updated_by: UserRef | null;
}

/** An analysis's page. */
export const analysisUrl = (id: number): string => `/yansys/analyses/${id}`;

export const yansys = {
    analyses: (deleted = false) => request<AnalysisInfo[]>("GET", `${V}/analyses${deleted ? "?deleted=true" : ""}`),
    analysis: (id: number) => request<AnalysisDetail>("GET", `${V}/analyses/${id}`),
    create: (name: string, model: Model) => request<AnalysisDetail>("POST", `${V}/analyses`, { name, model }),
    change: (id: number, change: { name?: string; description?: string }) =>
        request<AnalysisInfo>("PATCH", `${V}/analyses/${id}`, change),
    delete: (id: number) => request<AnalysisInfo>("DELETE", `${V}/analyses/${id}`),
    restore: (id: number) => request<AnalysisInfo>("POST", `${V}/analyses/${id}/restore`),
    duplicate: (id: number) => request<AnalysisDetail>("POST", `${V}/analyses/${id}/duplicate`),
    addEditor: (id: number, user: number) => request<AnalysisInfo>("PUT", `${V}/analyses/${id}/editors/${user}`),
    removeEditor: (id: number, user: number) => request<AnalysisInfo>("DELETE", `${V}/analyses/${id}/editors/${user}`),
    save: (id: number, model: Model, version: number) =>
        request<AnalysisInfo>("PUT", `${V}/analyses/${id}/model`, { model, version }),
    saveResult: (id: number, caseId: string, result: Omit<CaseResult, "case" | "solved_at" | "solved_by">) =>
        request<CaseResult>("PUT", `${V}/analyses/${id}/results/${encodeURIComponent(caseId)}`, result),
    revisions: (id: number) => request<RevisionInfo[]>("GET", `${V}/analyses/${id}/revisions`),
    noteRevision: (id: number, number: number, note: string) =>
        request<RevisionInfo>("PATCH", `${V}/analyses/${id}/revisions/${number}`, { note }),
    restoreRevision: (id: number, number: number, version: number) =>
        request<AnalysisDetail>("POST", `${V}/analyses/${id}/revisions/${number}/restore`, { version }),
    materials: () => request<Materials>("GET", `${V}/materials`),
    createMaterial: (card: { name: string; properties: MaterialProperties; source: string }) =>
        request<MaterialCard>("POST", `${V}/materials`, card),
    changeMaterial: (
        id: number,
        change: { revision: number; name?: string; properties?: MaterialProperties; source?: string; note?: string },
    ) => request<MaterialCard>("PATCH", `${V}/materials/${id}`, change),
    deleteMaterial: (id: number) => request<void>("DELETE", `${V}/materials/${id}`),
    materialRevisions: (id: number) => request<MaterialRevision[]>("GET", `${V}/materials/${id}/revisions`),
    template: () => request<TemplateInfo | null>("GET", `${V}/template`),
    templateFile: () => requestBytes(`${V}/template/file`),
    setTemplate: (name: string, file: Uint8Array<ArrayBuffer>) =>
        request<TemplateInfo>("PUT", `${V}/template?name=${encodeURIComponent(name)}`, new Bytes(file)),
    removeTemplate: () => request<void>("DELETE", `${V}/template`),
};
