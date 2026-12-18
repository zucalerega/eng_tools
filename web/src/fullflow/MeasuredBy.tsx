import type { PartKind } from "../systemModels";
import type { YorgChannel } from "./inputs";
import { measuredLinksOf, type MeasuredLink } from "./measured";
import type { Measured, Network, Part, TestConfig } from "./network";

// A part's "Measured by" rows, in the inspector: for each link it can be measured by (a junction's pressure, an edge's
// flow or ΔP, a tank's pressure and temperatures), a channel of the picked test config's Yorg test, or none. A ΔP can
// be two pressure channels' difference instead of a ΔP transducer's. Measured, a link can be anchored, where the model
// can be held to it, from and to a time in the run (blank: its start, its end); a part with an anchor shows a filled
// gauge on the canvas, one only measured an outlined one.

const TIME = /^\s*$|^\s*-?\d*\.?\d+(e-?\d+)?\s*$/i;

function MeasuredRow({
    row,
    measured,
    channels,
    steady,
    disabled,
    onChange,
}: {
    row: MeasuredLink;
    measured: Measured | undefined;
    channels: readonly YorgChannel[] | null;
    steady: boolean;
    disabled: boolean;
    onChange: (measured: Measured | null) => void;
}) {
    const label = row.label;
    const drop = row.link.key === "pressure_drop";
    const pair = drop && measured !== undefined && measured.less !== "";
    const numbers = (channels ?? []).filter((one) => one.kind === "number");
    const options = (chosen: string) => (
        <>
            {chosen && !numbers.some((one) => one.name === chosen) && (
                <option value={chosen}>{chosen} (not in the test)</option>
            )}
            {numbers.map((one) => (
                <option key={one.name} value={one.name}>
                    {one.unit ? `${one.name} (${one.unit})` : one.name}
                </option>
            ))}
        </>
    );
    const time = (which: "from" | "to") => (
        <label className="ff-measured-time">
            <span>{which === "from" ? "From" : "To"}</span>
            <input
                aria-label={`${label}: anchored ${which} (s in the run)`}
                placeholder={which === "from" ? "start" : "end"}
                defaultValue={measured?.[which] ?? ""}
                key={`${which}-${measured?.[which] ?? ""}`}
                disabled={disabled}
                onBlur={(event) => {
                    const typed = event.target.value;
                    if (!measured || !TIME.test(typed)) {
                        event.target.value = String(measured?.[which] ?? "");
                        return;
                    }
                    const value = typed.trim() === "" ? null : Number(typed);
                    if (value !== measured[which]) {
                        onChange({ ...measured, [which]: value });
                    }
                }}
                onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
            />
            <span className="muted">s</span>
        </label>
    );
    return (
        <div className="ff-measured-row" title={row.link.help || undefined}>
            <label className="field ff-field">
                <span>{pair ? `${label}: inlet's pressure` : label}</span>
                <select
                    value={measured?.channel ?? ""}
                    disabled={disabled || channels === null}
                    onChange={(event) => {
                        const channel = event.target.value;
                        onChange(
                            channel === "" && !pair
                                ? null
                                : {
                                      channel,
                                      less: measured?.less ?? "",
                                      anchor: measured?.anchor ?? false,
                                      from: measured?.from ?? null,
                                      to: measured?.to ?? null,
                                  },
                        );
                    }}
                >
                    <option value="">{pair ? "Pick a channel" : "Not measured"}</option>
                    {options(measured?.channel ?? "")}
                </select>
            </label>
            {pair && (
                <label className="field ff-field">
                    <span>less its outlet&apos;s pressure</span>
                    <select
                        aria-label={`${label}: outlet's pressure`}
                        value={measured.less}
                        disabled={disabled}
                        onChange={(event) => onChange({ ...measured, less: event.target.value })}
                    >
                        {options(measured.less)}
                    </select>
                </label>
            )}
            {drop && (
                <label className="ff-check ff-small">
                    <input
                        type="checkbox"
                        checked={pair}
                        disabled={disabled || channels === null || numbers.length === 0}
                        onChange={(event) =>
                            onChange(
                                event.target.checked
                                    ? {
                                          channel: measured?.channel || numbers[0]!.name,
                                          less:
                                              numbers.find(
                                                  (one) => one.name !== (measured?.channel || numbers[0]!.name),
                                              )?.name ?? numbers[0]!.name,
                                          anchor: measured?.anchor ?? false,
                                          from: measured?.from ?? null,
                                          to: measured?.to ?? null,
                                      }
                                    : measured
                                      ? { ...measured, less: "" }
                                      : null,
                            )
                        }
                    />{" "}
                    From two pressure transducers
                </label>
            )}
            {measured?.channel && row.anchorable && (
                <div className="ff-measured-anchor">
                    <label className="ff-check" title={row.note}>
                        <input
                            type="checkbox"
                            aria-label={`Anchor its ${label === "ΔP" ? "ΔP" : label.toLowerCase()}`}
                            checked={measured.anchor}
                            disabled={disabled}
                            onChange={(event) => onChange({ ...measured, anchor: event.target.checked })}
                        />{" "}
                        Anchor
                    </label>
                    {measured.anchor && !steady && (
                        <span className="ff-measured-span">
                            {time("from")}
                            {time("to")}
                        </span>
                    )}
                </div>
            )}
            {measured?.channel && (measured.anchor || !row.anchorable) && <p className="muted ff-small">{row.note}</p>}
        </div>
    );
}

/** A part's Measured by section: its rows, from the picked test config, or a way to make one. */
export function MeasuredSection({
    part,
    kind,
    network,
    test,
    channels,
    disabled,
    onMeasured,
    onAddTest,
    onPickTest,
}: {
    part: Part;
    kind: PartKind | undefined;
    network: Network;
    test: TestConfig | undefined;
    channels: readonly YorgChannel[] | null; // the test's, once read
    disabled: boolean;
    onMeasured: (link: string, measured: Measured | null) => void;
    onAddTest: () => void;
    onPickTest: () => void; // its test, in Yorg
}) {
    const rows = measuredLinksOf(part, kind);
    if (rows.length === 0) {
        return null;
    }
    return (
        <div className="ff-settings ff-measured">
            <div className="ff-settings-head">
                <h3>Measured by</h3>
                {test && <span className="muted ff-small">{test.test ? `${test.name}: ${test.test}` : test.name}</span>}
            </div>
            {!test ? (
                <>
                    <p className="muted ff-small">
                        Compare the network with a test: a test config says which Yorg test, and which of its channels
                        each part is measured by.
                    </p>
                    <button type="button" className="button-small" disabled={disabled} onClick={onAddTest}>
                        Add a test config
                    </button>
                </>
            ) : test.dataset === null ? (
                <>
                    <p className="muted ff-small">Pick the Yorg test {test.name} is of, to pick its channels.</p>
                    <button type="button" className="button-small" disabled={disabled} onClick={onPickTest}>
                        Pick the test…
                    </button>
                </>
            ) : (
                rows.map((row) => (
                    <MeasuredRow
                        key={row.link.key}
                        row={row}
                        measured={test.measured[`${part.id}.${row.link.key}`]}
                        channels={channels}
                        steady={network.run.mode === "steady"}
                        disabled={disabled}
                        onChange={(measured) => onMeasured(row.link.key, measured)}
                    />
                ))
            )}
        </div>
    );
}
