import { request } from "../api";

// FullFlow's API (/api/fullflow): admins' while the app is built.

/** The FullFlow package the server simulates with. */
export interface About {
    fullflow: string; // its version
}

export const fullflow = {
    about: () => request<About>("GET", "/api/fullflow/about"),
};
