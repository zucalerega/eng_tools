import { useEffect, useState } from "react";
import { Notice } from "../components";
import { Link } from "../router";
import { useSession } from "../session";
import { fullflow, type About } from "./api";

/** FullFlow's first page, while the app is built: what it will be, and which FullFlow the server has. */
export function HomePage() {
    const { me } = useSession();
    const [about, setAbout] = useState<About | null>(null);
    const [error, setError] = useState<string | null>(null);
    const admin = me?.is_admin ?? false;
    useEffect(() => {
        if (admin) {
            fullflow.about().then(setAbout, (failed: Error) => setError(failed.message));
        }
    }, [admin]);
    if (!admin) {
        return <Notice tone="error">FullFlow is for admins, while it&apos;s being built.</Notice>;
    }
    return (
        <section className="ff-coming">
            <div className="page-head">
                <h1 className="page-title">FullFlow</h1>
            </div>
            <p className="ff-lead muted">
                The team&apos;s fluid networks, drawn as networks of FullFlow&apos;s components and simulated with
                FullFlow. It&apos;s being built, and only admins see it for now.
            </p>
            {error ? (
                <Notice tone="error">{error}</Notice>
            ) : (
                <p>{about ? `The server simulates with FullFlow ${about.fullflow}.` : "Loading…"}</p>
            )}
            <p>
                <Link to="/fullflow/help">Help</Link> says what&apos;s coming.
            </p>
        </section>
    );
}
