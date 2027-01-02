import type { ReactNode } from "react";
import { labelOf, type MaterialInfo } from "./fluids";
import { boils, isEdge, type Network, type NetworkUnits, type Part } from "./network";
import { ValueBox } from "./FluidNode";
import { countOf } from "./segments";
import { Switch } from "./Switch";
import { VaultLinkButton } from "./VaultLinks";
import {
    CORRELATIONS,
    correlationOf,
    fieldValue,
    flowPast,
    heatChoices,
    heatFields,
    pastWhole,
    sizeOf,
    SOLID_TEMPERATURE,
    type HeatKind,
} from "./solids";

// A solid part's own fields in the inspector (solids.ts): a solid node's temperature, material (from those the network
// uses, Properties > Materials), and mass or volume, the other worked out from the material's density and grayed
// (emptied, both can be typed again); a heat edge's type, grayed where its nodes rule one out, and its numbers (a
// convection edge's coefficient, given or from a correlation, and the length the correlation needs). A solid
// boundary's temperature, and a solid node's heat source, are boundary values, shown with the inspector's.

export function SolidPanel({
    network,
    part,
    materials,
    units,
    disabled,
    mark,
    fitted,
    onSet,
    onType,
    onVaultLink,
}: {
    network: Network;
    part: Part;
    materials: ReadonlyMap<string, MaterialInfo>; // every material FullFlow and the team have
    units: NetworkUnits;
    disabled: boolean;
    mark: (key: string) => ReactNode; // the dot of a value its Vault file gives
    fitted: (key: string, label: string) => ReactNode; // the tag of a value a fit found
    onSet: (key: string, value: number | string | undefined) => void;
    onType: (type: HeatKind | null) => void;
    onVaultLink?: () => void;
}) {
    if (isEdge(part)) {
        const choices = heatChoices(network, part);
        const split = countOf(network, part); // how many edges it runs as, to a segmentized node (segments.ts)
        const kind = part.type ? (part.type as HeatKind) : null;
        const correlation = correlationOf(part.settings);
        const fields = kind ? heatFields(kind, part.settings, pastWhole(network, part)) : [];
        const box = (field: (typeof fields)[number]) => (
            <ValueBox
                key={field.key}
                label={field.key === "area" && split !== null ? "Total area" : field.label}
                mark={fitted(field.key, field.label)}
                measure={field.key}
                quantity={field.quantity}
                value={fieldValue(field, part.settings)}
                units={units}
                help={
                    field.key === "area" && split !== null
                        ? `${field.help}, all ${split} segments together: each has an equal share`
                        : field.help
                }
                disabled={disabled}
                most={field.most}
                zero={field.zero}
                onSet={(value) => onSet(field.key, value)}
            />
        );
        return (
            <>
                <label className="field ff-field" title="How the heat moves between its nodes">
                    <span>Type</span>
                    <select
                        value={kind ?? ""}
                        disabled={disabled}
                        onChange={(event) => onType(event.target.value ? (event.target.value as HeatKind) : null)}
                    >
                        <option value="">Pick a type</option>
                        {choices.map((one) => (
                            <option
                                key={one.type}
                                value={one.type}
                                disabled={one.disabled !== null}
                                title={one.disabled ?? undefined}
                            >
                                {one.label}
                            </option>
                        ))}
                    </select>
                </label>
                {kind && (
                    <div className="ff-settings">
                        <h3>Settings</h3>
                        {fields.slice(0, 1).map(box)}
                        {kind === "convection" && (
                            <label
                                className="field ff-field"
                                title={
                                    correlation.help ??
                                    "The convection coefficient: one you give, or one worked out by a correlation"
                                }
                            >
                                <span>Coefficient from</span>
                                <select
                                    value={correlation.key}
                                    disabled={disabled}
                                    onChange={(event) =>
                                        onSet(
                                            "correlation",
                                            event.target.value === "user" ? undefined : event.target.value,
                                        )
                                    }
                                >
                                    {CORRELATIONS.map((one) => (
                                        <option
                                            key={one.key}
                                            value={one.key}
                                            disabled={one.unread !== undefined || (one.boils && !boils(network.run))}
                                            title={
                                                one.unread ??
                                                (one.boils && !boils(network.run)
                                                    ? "Turn on Two-phase flow first (Properties > Models)"
                                                    : one.help)
                                            }
                                        >
                                            {one.label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}
                        {fields.slice(1).map(box)}
                        {kind === "convection" && correlation.key === "HorizontalPlateConvection" && (
                            <div
                                className="field ff-field"
                                title="Which side of the flat plate is exposed: a hot plate facing up (or cold facing down) stirs the fluid and transfers more heat"
                            >
                                <span>Facing</span>
                                <Switch
                                    on={part.settings.faces_up === "no"}
                                    off="Up"
                                    onLabel="Down"
                                    label="Horizontal plate facing"
                                    disabled={disabled}
                                    onChange={() =>
                                        onSet("faces_up", part.settings.faces_up === "no" ? undefined : "no")
                                    }
                                />
                            </div>
                        )}
                        {kind === "convection" && correlation.needs === "flow" && !pastWhole(network, part) && (
                            <ValueBox
                                label="Hydraulic diameter"
                                quantity="length"
                                value={undefined}
                                units={units}
                                help="Of what the fluid flows through"
                                disabled={disabled}
                                locked={{
                                    value: flowPast(network, part) ?? null,
                                    why: "The fluid node's, segmentized: a round tube of its volume and length",
                                }}
                                onSet={() => undefined}
                            />
                        )}
                    </div>
                )}
            </>
        );
    }
    if (part.role === "boundary") {
        return null; // its temperature is a boundary value
    }
    const material = typeof part.settings.material === "string" ? part.settings.material : "";
    const info = materials.get(material);
    const size = sizeOf(part.settings, info);
    const lockedBy = (other: "mass" | "volume") =>
        size.typed === other
            ? {
                  value: size[other === "mass" ? "volume" : "mass"],
                  why: info?.density
                      ? `Worked out from its ${other} and ${info.name}'s density: empty its ${other} to type this instead`
                      : `Pick a material with a density to work it out from its ${other}`,
              }
            : undefined;
    return (
        <div className="ff-settings">
            <ValueBox
                label={SOLID_TEMPERATURE.label}
                quantity={SOLID_TEMPERATURE.quantity}
                value={fieldValue(SOLID_TEMPERATURE, part.settings)}
                units={units}
                help={SOLID_TEMPERATURE.help}
                disabled={disabled}
                onSet={(value) => onSet("temperature", value)}
            />
            <label
                className="field ff-field"
                title="What it's made of: the materials the network uses (Properties > Materials)"
            >
                <span>
                    Material
                    {mark("material")}
                </span>
                <span className="ff-input">
                    <select
                        value={material}
                        disabled={disabled}
                        aria-invalid={!material || !network.materials.includes(material)}
                        onChange={(event) => onSet("material", event.target.value || undefined)}
                    >
                        <option value="">
                            {network.materials.length === 0 ? "Pick materials in Properties first" : "Pick a material"}
                        </option>
                        {material && !network.materials.includes(material) && (
                            <option value={material}>{info ? labelOf(info) : material} (not picked)</option>
                        )}
                        {network.materials.map((ref) => {
                            const one = materials.get(ref);
                            return (
                                <option key={ref} value={ref}>
                                    {one ? labelOf(one) : ref.replace(/^\w+:/, "")}
                                </option>
                            );
                        })}
                    </select>
                    {onVaultLink && !disabled && <VaultLinkButton label="Material" onLink={onVaultLink} />}
                </span>
            </label>
            <ValueBox
                label="Mass"
                mark={mark("mass")}
                quantity="mass"
                value={size.typed === "mass" ? size.mass! : undefined}
                units={units}
                help="Its mass, or its volume: the other's worked out from its material's density"
                disabled={disabled}
                clearable
                locked={lockedBy("volume")}
                action={
                    onVaultLink
                        ? (reset) => <VaultLinkButton label="Mass" onOpen={reset} onLink={onVaultLink} />
                        : undefined
                }
                onSet={(value) => onSet("mass", value)}
            />
            <ValueBox
                label="Volume"
                mark={mark("volume")}
                measure="volume"
                quantity="volume"
                value={size.typed === "volume" ? size.volume! : undefined}
                units={units}
                help="Its volume, or its mass: the other's worked out from its material's density"
                disabled={disabled}
                clearable
                locked={lockedBy("mass")}
                onSet={(value) => onSet("volume", value)}
            />
        </div>
    );
}
