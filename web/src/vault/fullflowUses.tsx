import { useEffect, useState } from "react";
import { request } from "../api";
import { Link } from "../router";

// The FullFlow networks with solids linked to a file, on its page: whoever changes it sees what it bears on. Read
// through FullFlow's API, as any client of it.

/** A network with solids linked to the file (FullFlow's GET /api/fullflow/vault/{id}/uses). */
interface Use {
    id: number;
    name: string;
    folder: string;
    solids: string[];
}

/** The networks, by name, with the solids linked to it; nothing while there are none. */
export function FullflowUses({ file }: { file: number }) {
    const [uses, setUses] = useState<Use[]>([]);
    useEffect(() => {
        let current = true;
        request<Use[]>("GET", `/api/fullflow/vault/${file}/uses`).then(
            (found) => current && setUses(found),
            () => undefined, // it can't be told: the page is as it was before there were any
        );
        return () => {
            current = false;
        };
    }, [file]);
    if (uses.length === 0) {
        return null;
    }
    return (
        <section aria-labelledby="fullflow-uses">
            <h2 id="fullflow-uses">Used in FullFlow</h2>
            <p className="muted">These networks take its mass and material. A new version marks them to refresh.</p>
            <ul>
                {uses.map((one) => (
                    <li key={one.id}>
                        <Link to={`/fullflow/networks/${one.id}`}>
                            {one.folder ? `${one.folder}/${one.name}` : one.name}
                        </Link>
                        <span className="muted">: {one.solids.join(", ")}</span>
                    </li>
                ))}
            </ul>
        </section>
    );
}
