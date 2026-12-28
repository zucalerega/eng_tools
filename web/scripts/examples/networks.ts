import { STANDARD_SETUP, unitOf, type Dimension, type UnitSetup } from "../../src/diagram/units";
import type { Network, Port } from "../../src/fullflow/network";

// The examples a new network can start as (New network > Start with), as they're drawn. make.ts runs them, and writes
// what they come with, runs and all, for the server to hand out (server: fullflow/examples.py). Every value is a round
// number in its example's units, each example in units of its own.

export interface Example {
    key: string;
    label: string; // what the New network dialog says of it
    name: string; // what its network is called, until it's named
    description: string;
    network: Partial<Network> & Record<string, unknown>;
    gather?: { ids: string[]; name: string }; // the parts a supernode of its holds
    material?: { name: string; properties: Record<string, unknown> }; // one it needs in User-defined, as "example:material"
    test?: { name: string; channel: string; measures: string; changes: [string, string, number][]; noise: number };
    sweep?: { name: string; where: string; key: string; from: number; to: number; count: number };
}

type Settings = Record<string, number | string>;
type Raw = Record<string, unknown>;

/** What an example's written with: values in its units, and parts by name. */
function drawing(setup: Partial<UnitSetup>) {
    const units = { setup: { ...STANDARD_SETUP, ...setup } };
    const si = (dimension: Dimension, value: number): number =>
        // Without the last digits' rounding (2.0000000000000003e-6), so a field shows the number typed.
        Number(unitOf(dimension, units.setup).toSI(value).toPrecision(12));
    const nodes: Raw[] = [];
    const edges: Raw[] = [];
    const at = (x: number, y: number) => ({ x, y, rotation: 0, flip: false });
    return {
        units,
        si,
        nodes,
        edges,
        /** A fluid node: what it holds, by volume. */
        fluid(
            id: string,
            name: string,
            [x, y]: [number, number],
            role: "interior" | "boundary",
            holds: Record<string, number>,
            settings: Settings,
            more: Raw = {},
        ) {
            const mix = { basis: "volume", rows: Object.entries(holds).map(([fluid, x]) => ({ fluid, x })) };
            nodes.push({ id, domain: "fluid", role, type: "", name, ...at(x, y), settings, mix, ...more });
        },
        solid(id: string, name: string, [x, y]: [number, number], settings: Settings, more: Raw = {}) {
            nodes.push({
                id,
                domain: "thermal",
                role: "interior",
                type: "solid",
                name,
                ...at(x, y),
                settings,
                ...more,
            });
        },
        edge(
            id: string,
            type: string,
            name: string,
            [x, y]: [number, number],
            [from, out]: [string, Port],
            [to, into]: [string, Port],
            settings: Settings,
            more: Raw = {},
        ) {
            const domain = ["conduction", "convection", "radiation"].includes(type) ? "thermal" : "fluid";
            const ends = { source: { node: from, port: out }, target: { node: to, port: into } };
            edges.push({ id, domain, type, name, ...at(x, y), settings, ...ends, ...more });
        },
    };
}

const RUN = { rtol: 1e-6, gas_model: "real", start_from: "steady" };

/** The least there is to a network: a bottle, a hole, and the air. With a test to fit it to, and a sweep. */
function simpleBlowdown(): Example {
    const d = drawing({
        pressure: "bar",
        temperature: "°C",
        volume: "L",
        massFlow: "g/s",
        area: "mm²",
        length: "mm",
        mass: "kg",
    });
    const nitrogen = { "gas:Nitrogen": 1 };
    d.fluid("p1", "Bottle", [-160, 0], "interior", nitrogen, {
        volume: d.si("volume", 10),
        pressure: d.si("pressure", 200),
        temperature: d.si("temperature", 20),
    });
    d.fluid("p2", "Atmosphere", [160, 0], "boundary", nitrogen, {
        pressure: d.si("pressure", 1),
        temperature: d.si("temperature", 20),
    });
    d.edge("p3", "gas_orifice", "Orifice", [0, 0], ["p1", "e"], ["p2", "w"], { cda: d.si("area", 1.5) });
    return {
        key: "simple-blowdown",
        label: "Simple blowdown: a nitrogen bottle venting through an orifice, with a sweep and test data to fit to",
        name: "Simple blowdown",
        description:
            "A 10 L nitrogen bottle at 200 bar empties through an orifice to the atmosphere, with no heat transfer. " +
            "The smallest network that does something: a fluid node, an edge, and a boundary node.\n\n" +
            "Its orifice's CdA (1.5 mm²) is a guess, and the made-up test it's compared with says it's wrong: " +
            "Tests/Studies > Fit to Data finds the CdA that matches. " +
            "Tests/Studies > Sweeps has a finished sweep of the same CdA.",
        network: {
            nodes: d.nodes,
            edges: d.edges,
            units: d.units,
            fluids: ["gas:Nitrogen"],
            materials: [],
            run: { ...RUN, mode: "transient", length: 60, dt: 0.1 },
        } as Example["network"],
        test: {
            name: "Simple blowdown test (made up)",
            channel: "PT-1",
            measures: "p1.pressure",
            changes: [["p3", "cda", d.si("area", 2)]],
            noise: d.si("pressure", 1),
        },
        sweep: { name: "Orifice CdA", where: "p3", key: "cda", from: d.si("area", 1), to: d.si("area", 3), count: 11 },
    };
}

/** A pressure vessel with its walls, a throttle valve, and sequences that move it. */
function copvBlowdown(): Example {
    const d = drawing({
        pressure: "psi",
        temperature: "K",
        volume: "L",
        massFlow: "kg/s",
        area: "in²",
        length: "in",
        mass: "kg",
    });
    const nitrogen = { "gas:Nitrogen": 1 };
    const warm = { temperature: 293 };
    const full = { pressure: d.si("pressure", 4500), ...warm };
    const small = { volume: d.si("volume", 0.02) };
    const long = d.si("length", 45);
    const along = { rotation: 90, segments: 3 };
    d.fluid(
        "p1",
        "COPV",
        [-240, -290],
        "interior",
        nitrogen,
        { volume: d.si("volume", 50), ...full, length: long, roughness: d.si("length", 0.0001) },
        along,
    );
    d.solid("p2", "Liner", [40, -290], { material: "material:Aluminum 6061", mass: 12, length: long, ...warm }, along);
    d.solid("p4", "Overwrap", [280, -290], { material: "example:material", mass: 15, length: long, ...warm }, along);
    d.fluid("p6", "Ambient", [540, -290], "boundary", { "gas:Air": 1 }, { pressure: d.si("pressure", 15), ...warm });
    d.fluid("p8", "Tube", [-240, 10], "interior", nitrogen, { ...small, ...full });
    d.fluid("p10", "Orifice inlet", [40, 10], "interior", nitrogen, {
        ...small,
        pressure: d.si("pressure", 15),
        ...warm,
    });
    d.fluid("p12", "Outlet", [320, 10], "boundary", nitrogen, { pressure: d.si("pressure", 15), ...warm });
    const free = { correlation: "NaturalConvection", characteristic_length: long };
    d.edge("p3", "convection", "Inside convection", [-105, -290], ["p2", "s"], ["p1", "n"], {
        area: d.si("area", 1400),
        ...free,
    });
    d.edge("p5", "conduction", "Liner to overwrap", [160, -290], ["p4", "s"], ["p2", "n"], {
        area: d.si("area", 1400),
        length: d.si("length", 0.3),
    });
    d.edge("p7", "convection", "Outside convection", [410, -290], ["p6", "w"], ["p4", "n"], {
        area: d.si("area", 1500),
        ...free,
    });
    d.edge("p9", "gas_line", "Outlet tube", [-240, -90], ["p1", "e"], ["p8", "n"], {
        length: d.si("length", 10),
        diameter: d.si("length", 0.5),
        roughness: d.si("length", 0.0001),
    });
    d.edge(
        "p11",
        "gas_valve",
        "Control valve",
        [-100, 10],
        ["p8", "e"],
        ["p10", "w"],
        { cda: d.si("area", 0.1), opening_time: 0.5, position: 0 },
        { throttle: { curve: null } },
    );
    d.edge("p13", "gas_orifice", "Blowdown orifice", [180, 10], ["p10", "e"], ["p12", "w"], {
        cda: d.si("area", 0.04),
    });
    const link = { kind: "link", target: "p11" };
    return {
        key: "copv-blowdown",
        label: "COPV blowdown: a composite tank and its walls, with a control valve run by sequences",
        name: "COPV blowdown",
        description:
            "A 50 L COPV of nitrogen at 4,500 psi blows down through a control valve and an orifice, while its aluminum " +
            "liner and carbon fiber overwrap give their heat to the cooling gas. The tank and both walls are cut into 3 " +
            "segments (Auto Segmentize).\n\n" +
            "Three sequences run it. A PID moves the valve to hold 1,000 psi at the orifice. A cold guard, ranked above it, " +
            "shuts the valve when the gas in the tube falls to 210 K, until the walls have warmed it back to 225 K. " +
            "An abort ends the run once the COPV is under 500 psi.",
        network: {
            nodes: d.nodes,
            edges: d.edges,
            units: d.units,
            fluids: ["gas:Nitrogen", "gas:Air"],
            materials: ["material:Aluminum 6061", "example:material"],
            run: { ...RUN, mode: "transient", length: 90, dt: 0.02 },
            sequences: [
                {
                    ...link,
                    id: "s1",
                    name: "Cold guard",
                    x: -170,
                    y: 110,
                    source: "p8",
                    reads: "temperature",
                    does: "hold",
                    way: "below",
                    at: 210,
                    until: 225,
                    position: 0,
                },
                {
                    ...link,
                    id: "s2",
                    name: "Hold 1,000 psi",
                    x: -30,
                    y: 110,
                    source: "p10",
                    reads: "pressure",
                    does: "pid",
                    setpoint: d.si("pressure", 1000),
                    proportional: 5e-9,
                    integral: 1e-7,
                    derivative: 0,
                    rate: 50,
                    raises: true,
                },
                {
                    id: "s3",
                    kind: "stop",
                    name: "COPV empty",
                    x: -380,
                    y: -290,
                    source: "p1",
                    reads: "pressure",
                    way: "below",
                    at: d.si("pressure", 500),
                },
            ],
        } as unknown as Example["network"],
        material: {
            name: "Carbon fiber (example)",
            properties: {
                density: 1600,
                ultimate_strength: 3e9,
                yield_strength: 3e9,
                specific_heat: { value: 900, rows: [], file: "" },
                conductivity: { value: 1, rows: [], file: "" },
            },
        },
    };
}

/** Liquid oxygen into a warm line: two-phase flow, and a segmentized wall chilling down. */
function chilldown(): Example {
    const d = drawing({
        pressure: "kPa",
        temperature: "K",
        volume: "mL",
        massFlow: "g/s",
        area: "mm²",
        length: "mm",
        mass: "g",
    });
    const oxygen = { "gas:Oxygen": 1 };
    const cut = { segments: 5 };
    const bore = { diameter: d.si("length", 10), roughness: d.si("length", 0.002) };
    d.fluid(
        "p1",
        "LOX supply",
        [-420, 0],
        "boundary",
        { "liquid:Oxygen": 1 },
        { pressure: d.si("pressure", 800), temperature: 90 },
    );
    d.fluid(
        "p2",
        "Pipe",
        [-40, 0],
        "interior",
        oxygen,
        {
            volume: d.si("volume", 80),
            pressure: d.si("pressure", 100),
            temperature: 295,
            length: d.si("length", 1000),
            ...{ roughness: bore.roughness },
        },
        cut,
    );
    d.fluid("p3", "Outlet", [560, 0], "boundary", oxygen, { pressure: d.si("pressure", 100), temperature: 295 });
    d.solid(
        "p4",
        "Pipe wall",
        [-40, -200],
        {
            material: "material:Stainless Steel 304",
            mass: d.si("mass", 300),
            temperature: 295,
            length: d.si("length", 1000),
        },
        cut,
    );
    d.edge("p5", "line", "Inlet line", [-330, 0], ["p1", "e"], ["p2", "w"], { length: d.si("length", 100), ...bore });
    d.edge("p6", "valve", "Valve", [420, 0], ["p2", "e"], ["p3", "w"], {
        cda: d.si("area", 10),
        opening_time: 0.05,
        position: 1,
    });
    d.edge("p7", "convection", "Boiling", [-40, -100], ["p4", "s"], ["p2", "n"], {
        area: d.si("area", 30000),
        correlation: "Boiling",
    });
    return {
        key: "lox-chilldown",
        label: "LOX chilldown: liquid oxygen boiling its way down a warm pipe, segment by segment",
        name: "LOX chilldown",
        description:
            "Liquid oxygen at 90 K flows through a 1 m stainless pipe that starts at room temperature, out through a valve. " +
            "The pipe and its wall are each cut into 5 segments (Auto Segmentize), so the wall's temperatures show the cold " +
            "front moving along it, and each segment's quench as the liquid first wets it.\n\n" +
            "It needs Compressible liquids and Two-phase flow (Properties > Models), and the Boiling correlation between the wall and the oxygen.",
        network: {
            nodes: d.nodes,
            edges: d.edges,
            units: d.units,
            fluids: ["liquid:Oxygen", "gas:Oxygen"],
            materials: ["material:Stainless Steel 304"],
            run: { ...RUN, mode: "transient", length: 20, dt: 0.02, compressible: true, two_phase: true },
        } as Example["network"],
    };
}

/** A valve slammed on moving water. */
function waterHammer(): Example {
    const d = drawing({
        pressure: "MPa",
        temperature: "°C",
        volume: "L",
        massFlow: "kg/s",
        area: "cm²",
        length: "m",
        mass: "kg",
        flow: "L/min",
    });
    const water = { "liquid:Water": 1 };
    const cool = d.si("temperature", 20);
    const bore = { roughness: d.si("length", 0.000002) };
    d.fluid("p1", "Supply", [-520, 0], "boundary", water, { pressure: d.si("pressure", 5), temperature: cool });
    d.fluid(
        "p2",
        "Pipe",
        [0, 0],
        "interior",
        water,
        {
            volume: d.si("volume", 6),
            pressure: d.si("pressure", 5),
            temperature: cool,
            length: d.si("length", 20),
            ...bore,
        },
        { segments: 10 },
    );
    d.fluid("p3", "Drain", [900, 0], "boundary", water, { pressure: d.si("pressure", 0.1), temperature: cool });
    d.edge("p4", "line", "Inlet line", [-420, 0], ["p1", "e"], ["p2", "w"], {
        length: 1,
        diameter: d.si("length", 0.02),
        ...bore,
    });
    d.edge("p5", "valve", "Fast valve", [720, 0], ["p2", "e"], ["p3", "w"], {
        cda: d.si("area", 0.06),
        opening_time: 0.005,
        position: 1,
    });
    return {
        key: "water-hammer",
        label: "Water hammer: a valve shuts fast on a long line, and the pressure spike runs back up it",
        name: "Water hammer",
        description:
            "Water at 5 MPa flows down a 20 m line until a timer shuts the valve at its end in 5 ms. The moving water " +
            "stops against it, and the pressure spike runs up the line and back, again and again.\n\n" +
            "It needs Compressible liquids (Properties > Models), a line cut into segments (10 here), and a time step short enough " +
            "for the wave to cross each segment (0.5 ms). It starts from the steady flow with the valve open.",
        network: {
            nodes: d.nodes,
            edges: d.edges,
            units: d.units,
            fluids: ["liquid:Water"],
            materials: [],
            run: { ...RUN, mode: "transient", length: 0.3, dt: 0.0005, compressible: true },
            sequences: [
                {
                    id: "s1",
                    kind: "timer",
                    name: "Shut the valve",
                    x: 720,
                    y: 110,
                    target: "p5",
                    input: {
                        source: "table",
                        rows: [
                            [0, 1],
                            [0.05, 0],
                        ],
                    },
                },
            ],
        } as unknown as Example["network"],
    };
}

/** Nitrous oxide pushed out by its own vapor. */
function nitrous(): Example {
    const d = drawing({
        pressure: "psi",
        temperature: "°F",
        volume: "gal",
        massFlow: "lbm/s",
        area: "in²",
        length: "in",
        mass: "lbm",
        flow: "gpm",
    });
    const warm = { temperature: d.si("temperature", 70) };
    d.fluid(
        "p1",
        "Nitrous tank",
        [-320, 0],
        "interior",
        { "liquid:NitrousOxide": 0.8, "gas:NitrousOxide": 0.2 },
        { volume: d.si("volume", 3), pressure: d.si("pressure", 750), ...warm },
    );
    d.fluid(
        "p2",
        "Manifold",
        [0, 0],
        "interior",
        { "gas:NitrousOxide": 1 },
        { volume: d.si("volume", 0.02), pressure: d.si("pressure", 300), ...warm },
    );
    d.fluid(
        "p3",
        "Chamber",
        [320, 0],
        "boundary",
        { "gas:NitrousOxide": 1 },
        { pressure: d.si("pressure", 300), ...warm },
    );
    d.edge("p4", "valve", "Main valve", [-160, 0], ["p1", "e"], ["p2", "w"], {
        cda: d.si("area", 0.1),
        opening_time: 0.1,
        position: 0,
    });
    d.edge("p5", "orifice", "Injector", [160, 0], ["p2", "e"], ["p3", "w"], { cda: d.si("area", 0.05) });
    return {
        key: "nitrous",
        label: "Self-pressurized nitrous: a tank under its own vapor, through a main valve and an injector",
        name: "Self-pressurized nitrous",
        description:
            "Nitrous oxide pushes itself out of its tank: as liquid leaves, more boils to fill the space, which cools the tank and " +
            "lowers its pressure. It flows through the main valve and an injector into a chamber held at 300 psi.\n\n" +
            "A timer opens the main valve at 0.5 s, and an abort ends the run when the liquid's nearly gone. It needs Compressible liquids and " +
            "Two-phase flow (Properties > Models). The flow through the injector is by Dyer's model, which reads high for a tank this warm: " +
            "try Equilibrium beside it.",
        network: {
            nodes: d.nodes,
            edges: d.edges,
            units: d.units,
            fluids: ["liquid:NitrousOxide", "gas:NitrousOxide"],
            materials: [],
            run: { ...RUN, mode: "transient", length: 20, dt: 0.02, compressible: true, two_phase: true },
            sequences: [
                {
                    id: "s1",
                    kind: "timer",
                    name: "Open the main valve",
                    x: -160,
                    y: 110,
                    target: "p4",
                    input: {
                        source: "table",
                        rows: [
                            [0, 0],
                            [0.5, 1],
                        ],
                    },
                },
                {
                    id: "s2",
                    kind: "stop",
                    name: "Tank empty",
                    x: -320,
                    y: 110,
                    source: "p1",
                    reads: "liquid_volume",
                    way: "below",
                    at: d.si("volume", 0.1),
                },
            ],
        } as unknown as Example["network"],
    };
}

/** A turbopump's two halves, their powers matched by hand. */
function turbopump(): Example {
    const d = drawing({
        pressure: "psi",
        temperature: "°R",
        volume: "in³",
        massFlow: "lbm/min",
        area: "in²",
        length: "ft",
        mass: "lbm",
        flow: "gpm",
        power: "hp",
    });
    const room = { temperature: d.si("temperature", 530) };
    const small = { volume: d.si("volume", 10), ...room };
    const speed = 20000;
    d.fluid(
        "p1",
        "Water tank",
        [-320, 0],
        "boundary",
        { "liquid:Water": 1 },
        { pressure: d.si("pressure", 50), ...room },
    );
    d.fluid(
        "p2",
        "Pump outlet",
        [0, 0],
        "interior",
        { "liquid:Water": 1 },
        { ...small, pressure: d.si("pressure", 600) },
    );
    d.fluid(
        "p3",
        "Water outlet",
        [320, 0],
        "boundary",
        { "liquid:Water": 1 },
        { pressure: d.si("pressure", 15), ...room },
    );
    d.edge("p4", "pump", "Pump", [-160, 0], ["p1", "e"], ["p2", "w"], {
        speed,
        rated_speed: speed,
        shutoff_head: d.si("length", 2000),
        rated_head: d.si("length", 1500),
        rated_flow: d.si("flow", 20),
        efficiency: 0.6,
    });
    d.edge("p5", "orifice", "Discharge orifice", [160, 0], ["p2", "e"], ["p3", "w"], { cda: d.si("area", 0.02) });
    d.fluid(
        "p6",
        "Nitrogen supply",
        [-320, -160],
        "boundary",
        { "gas:Nitrogen": 1 },
        { pressure: d.si("pressure", 500), ...room },
    );
    d.fluid(
        "p7",
        "Turbine outlet",
        [0, -160],
        "interior",
        { "gas:Nitrogen": 1 },
        { ...small, pressure: d.si("pressure", 50) },
    );
    d.fluid(
        "p8",
        "Atmosphere",
        [320, -160],
        "boundary",
        { "gas:Nitrogen": 1 },
        { pressure: d.si("pressure", 15), ...room },
    );
    d.edge("p9", "turbine", "Turbine", [-160, -160], ["p6", "e"], ["p7", "w"], {
        speed,
        flow_parameter: d.si("area", 0.016),
        efficiency: 0.5,
    });
    d.edge("p10", "gas_orifice", "Exhaust", [160, -160], ["p7", "e"], ["p8", "w"], { cda: d.si("area", 0.2) });
    return {
        key: "turbopump",
        label: "Pump and turbine: a water pump and the nitrogen turbine that would drive it, solved steady",
        name: "Pump and turbine",
        description: "",
        network: {
            nodes: d.nodes,
            edges: d.edges,
            units: d.units,
            fluids: ["liquid:Water", "gas:Nitrogen"],
            materials: [],
            run: { ...RUN, mode: "steady", length: 5, dt: 0.1 },
        } as Example["network"],
        gather: { ids: ["p6", "p7", "p8", "p9", "p10"], name: "Turbine side" },
    };
}

export const EXAMPLES: Example[] = [
    simpleBlowdown(),
    copvBlowdown(),
    chilldown(),
    waterHammer(),
    nitrous(),
    turbopump(),
];
