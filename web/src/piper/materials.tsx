import { useEffect, useState } from "react";
import { request } from "../api";

// What a part, a tube, or a fitting is made of, picked from the materials FullFlow knows: its own, then the team's
// (User-defined, in FullFlow), read through FullFlow's API as any client of it. The drawing keeps the name, as it did
// when it was typed: one typed before, or no longer listed, is kept, and offered, as it is.

interface Listed {
    own: string[]; // FullFlow's
    team: string[];
}

/** FullFlow's GET /api/fullflow/library, what's read of it. */
interface Library {
    database: { materials: { name: string }[] };
    entries: { kind: string; name: string }[];
}

/** The materials there are: null while they're read, "none" where they can't be (a material's typed, then). */
function useMaterials(): Listed | "none" | null {
    const [listed, setListed] = useState<Listed | "none" | null>(null);
    useEffect(() => {
        let current = true;
        request<Library>("GET", "/api/fullflow/library").then(
            (found) =>
                current &&
                setListed({
                    own: found.database.materials.map((one) => one.name),
                    team: found.entries.filter((one) => one.kind === "material").map((one) => one.name),
                }),
            () => current && setListed("none"),
        );
        return () => {
            current = false;
        };
    }, []);
    return listed;
}

export function MaterialSelect({
    id,
    name,
    value,
    none,
    max,
    onChange,
}: {
    id?: string;
    name?: string; // what it's called, where it has no label of its own
    value: string;
    none: string; // what it's called with none picked: "Not set", or what stands in for it
    max?: number; // the longest one can be, typed
    onChange: (value: string) => void;
}) {
    const listed = useMaterials();
    if (listed === "none") {
        return (
            <input
                id={id}
                aria-label={name}
                value={value}
                maxLength={max}
                placeholder={none}
                onChange={(event) => onChange(event.target.value)}
            />
        );
    }
    const known = listed !== null && [...listed.own, ...listed.team].includes(value);
    const option = (one: string) => (
        <option key={one} value={one}>
            {one}
        </option>
    );
    return (
        <select id={id} aria-label={name} value={value} onChange={(event) => onChange(event.target.value)}>
            <option value="">{none}</option>
            {value !== "" && !known && option(value)}
            {listed?.own.map(option)}
            {listed !== null && listed.team.length > 0 && (
                <optgroup label="User-defined">
                    {listed.team.filter((one) => !listed.own.includes(one)).map(option)}
                </optgroup>
            )}
        </select>
    );
}
