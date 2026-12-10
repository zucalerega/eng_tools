import { expect, test } from "vitest";
import type { CaliperMass } from "../src/vault/api";
import { figures, formatMass, massReadings, massUnitsFor } from "../src/vault/caliper/mass";

// A model's mass properties in the units chosen: lengths in the length units, mass in the mass units beside them.

const BLOCK: CaliperMass = {
    mass: 0.0123456,
    volume: 4.5724e-6,
    area: 0.0021,
    density: 2700,
    center: [0.01, 0.02, 0.003],
    inertia: [1e-6, 0, 0, 0, 2e-6, 0, 0, 0, 3e-6],
    inertia_at_origin: [6e-6, -2.5e-6, 0, -2.5e-6, 3.3e-6, 0, 0, 0, 9.2e-6],
    principal_moments: [1e-6, 2e-6, 3e-6],
    principal_axes: [0, 0, 1, 1, 0, 0, 0, 1, 0],
    materials: ["6061-T6 (SS)"],
};

test("mass units go with length units as SolidWorks pairs them", () => {
    expect((["mm", "cm", "m", "in", "ft"] as const).map(massUnitsFor)).toEqual(["g", "g", "kg", "lb", "lb"]);
});

test("numbers are shown to about five figures, with an exponent only when tiny", () => {
    expect([12.3456, 0.0123456, 4572.4, 1234567.8, 0, -0.5].map(figures)).toEqual([
        "12.346",
        "0.012346",
        "4572.4",
        "1234568",
        "0",
        "-0.50000",
    ]);
    expect(figures(1.5e-9)).toBe("1.5000e-9");
    expect([formatMass(0.0123456, "g"), formatMass(1, "lb"), formatMass(1, "oz")]).toEqual([
        "12.346 g",
        "2.2046 lb",
        "35.274 oz",
    ]);
});

test("each reading is in the units chosen", () => {
    const value = (readings: { label: string; value: string }[], label: string) =>
        readings.find((reading) => reading.label === label)?.value;

    const metric = massReadings(BLOCK, "mm", "g");
    expect(metric.summary.map((reading) => reading.label)).toEqual(["Density", "Mass", "Volume", "Surface area"]);
    expect(value(metric.summary, "Density")).toBe("0.0027000 g/mm³");
    expect(value(metric.summary, "Volume")).toBe("4572.4 mm³");
    expect(metric.center.map((reading) => reading.value)).toEqual(["10.000 mm", "20.000 mm", "3.000 mm"]);
    expect(metric.principal.map((reading) => [reading.label, reading.value])).toEqual([
        ["Px (0.000, 0.000, 1.000)", "1000.0 g·mm²"],
        ["Py (1.000, 0.000, 0.000)", "2000.0 g·mm²"],
        ["Pz (0.000, 1.000, 0.000)", "3000.0 g·mm²"],
    ]);
    expect(metric.inertia[1]).toEqual(["0", "2000.0", "0"]);
    expect(metric.atOrigin[0]).toEqual(["6000.0", "-2500.0", "0"]);

    const imperial = massReadings(BLOCK, "in", "lb");
    expect(value(imperial.summary, "Mass")).toBe("0.027217 lb");
    expect(value(imperial.summary, "Density")).toBe("0.097544 lb/in³");
    expect(value(imperial.summary, "Volume")).toBe("0.27902 in³");
    expect(imperial.center[0]!.value).toBe("0.3937 in");
    expect(imperial.principal[0]!.value).toBe("0.0034172 lb·in²");

    const tilted = massReadings({ ...BLOCK, principal_axes: [0.6, -0.8, -0.0001, 0.8, 0.6, 0, 0, 0, 1] }, "mm", "g");
    expect(tilted.principal[0]!.label).toBe("Px (0.600, -0.800, 0.000)");

    // A part of several materials has none of its own, as SolidWorks says.
    const mixed = massReadings({ ...BLOCK, density: null, materials: ["PTFE (general)", "6061-T6 (SS)"] }, "in", "lb");
    expect(mixed.summary[0]).toEqual({ label: "Density", value: "varies" });

    // An assembly's has no one density: none is listed.
    expect(massReadings({ ...BLOCK, density: null, materials: [] }, "m", "kg").summary[0]!.label).toBe("Mass");
});
