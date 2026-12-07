import { expect, test } from "vitest";
import { emptyDrawing, type Drawing, type Part } from "../src/piper/drawing";
import { addPart, connect, stretchPart, updatePart } from "../src/piper/edit";
import { boxOf, kindOf, presetOf } from "../src/piper/library/index";
import { placeEnd, partsById } from "../src/piper/ports";

// Tanks, bottles, and manifolds stretched wider or taller by their handles (Kind.stretch, edit.ts stretchPart).

function placed(preset: string, change: (part: Part) => Part = (part) => part): { drawing: Drawing; id: string } {
    const made = addPart(emptyDrawing(), presetOf(preset)!, { x: 0, y: 0 });
    return { drawing: updatePart(made.drawing, made.id, change), id: made.id };
}

const partOf = (drawing: Drawing, id: string) => drawing.parts.find((part) => part.id === id)!;
const portsAt = (drawing: Drawing, id: string) =>
    Object.fromEntries(
        kindOf(partOf(drawing, id).kind)
            .ports(partOf(drawing, id))
            .map((port) => [port.id, [port.x, port.y]]),
    );

test("a tank stretched by its right side is wider, its left side where it was, and its ports go with its sides", () => {
    const { drawing, id } = placed("tank");
    const before = boxOf(partOf(drawing, id), drawing);
    const wider = stretchPart(drawing, id, { x: 1, y: 0 }, { x: 72, y: 0 }); // 30 out from its right side's 30
    const part = partOf(wider, id);
    expect([part.w, part.h]).toEqual([100, 0]); // in steps of 20 from its own 60; its height its own
    const after = boxOf(part, wider);
    expect([after.x0, after.y0, after.y1]).toEqual([before.x0, before.y0, before.y1]);
    expect(after.x1).toBe(70);
    expect(portsAt(wider, id)["right-upper"]).toEqual([50, -30]);
    expect([part.x, part.y]).toEqual([20, 0]); // its middle moved half as far, on the grid
});

test("a tank stretched taller by its top corner keeps its bottom and its other side, and isn't made too small", () => {
    const { drawing, id } = placed("tank");
    const taller = stretchPart(drawing, id, { x: -1, y: -1 }, { x: -50, y: -100 });
    const part = partOf(taller, id);
    expect([part.w, part.h]).toEqual([80, 160]);
    const box = boxOf(part, taller);
    expect([box.x1, box.y1]).toEqual([30, 60]);
    expect(portsAt(taller, id)["left-upper"]).toEqual([-40, -40]); // halfway up its stretched side, on the grid
    const tiny = stretchPart(drawing, id, { x: 1, y: 1 }, { x: -100, y: -100 });
    expect([partOf(tiny, id).w, partOf(tiny, id).h]).toEqual([0, 80]); // no narrower than its own, nor under 80 tall
});

test("a turned tank is stretched along its own length, by the handle at its end as it's drawn", () => {
    const { drawing, id } = placed("tank", (part) => ({ ...part, rotation: 90 }));
    // Turned clockwise, its bottom is on the left of the drawing: dragging that further left makes it longer.
    const longer = stretchPart(drawing, id, { x: 0, y: 1 }, { x: -100, y: 0 });
    const part = partOf(longer, id);
    expect([part.w, part.h]).toEqual([0, 160]);
    expect(boxOf(part, longer).x1).toBe(60); // its top, on the right, stays put
});

test("a line on a stretched tank's port follows it", () => {
    const { drawing: placedTank, id } = placed("tank");
    const valve = addPart(placedTank, presetOf("ball-valve")!, { x: 200, y: -30 });
    const line = connect(valve.drawing, { part: id, port: "right-upper" }, { part: valve.id, port: "a" })!;
    const wider = stretchPart(line.drawing, id, { x: 1, y: 0 }, { x: 72, y: 0 });
    const end = placeEnd(partsById(wider), wider.lines[0]!.from)!;
    expect([end.at.x, end.at.y]).toEqual([70, -30]);
});

test("a bottle stretched taller grows at both ends, its middle and its label staying where they were", () => {
    const { drawing, id } = placed("copv");
    const taller = stretchPart(drawing, id, { x: 0, y: 1 }, { x: 0, y: 100 });
    const part = partOf(taller, id);
    expect(part.h).toBe(150);
    const box = boxOf(part, taller);
    expect([box.y0, box.y1]).toEqual([-50, 100]); // its neck's top where it was, its base 40 lower
    expect(portsAt(taller, id).top).toEqual([0, -70]); // in its own frame, its middle 20 lower
});

test("a spherical tank stretched is an ellipsoid, its ports at its new sides", () => {
    const { drawing, id } = placed("sphere");
    const wider = stretchPart(drawing, id, { x: 1, y: 0 }, { x: 80, y: 0 });
    expect(portsAt(wider, id)).toEqual({ top: [0, -40], bottom: [0, 40], left: [-60, 0], right: [60, 0] });
});

test("a manifold stretched longer spreads its ports over it on the grid, and one not stretched keeps them 20 apart", () => {
    const { drawing, id } = placed("manifold", (part) => ({ ...part, props: { ...part.props, bottomPorts: "2" } }));
    expect(portsAt(drawing, id)).toMatchObject({
        1: [-30, -10],
        4: [30, -10],
        "bottom-1": [-10, 10],
        "bottom-2": [10, 10],
    });
    const longer = stretchPart(drawing, id, { x: 1, y: 0 }, { x: 150, y: 0 });
    const part = partOf(longer, id);
    expect(part.w).toBe(200);
    const ports = portsAt(longer, id);
    // 200 long: four on its top 40 apart, two on its bottom 60 apart, about its middle.
    expect([ports[1], ports[2], ports[3], ports[4]]).toEqual([
        [-60, -10],
        [-20, -10],
        [20, -10],
        [60, -10],
    ]);
    expect([ports["bottom-1"], ports["bottom-2"]]).toEqual([
        [-30, 10],
        [30, 10],
    ]);
    expect([ports.in, ports.end]).toEqual([
        [-100, 0],
        [100, 0],
    ]);
    // As near evenly as the grid allows: four on 160, 40 apart rather than 32.
    const shorter = stretchPart(drawing, id, { x: 1, y: 0 }, { x: 110, y: 0 });
    expect([1, 2, 3, 4].map((port) => portsAt(shorter, id)[port]![0])).toEqual([-60, -20, 20, 60]);
    // Stretched taller too, its ends' ports spread down them.
    const both = updatePart(longer, id, (now) => ({ ...now, h: 120, props: { ...now.props, leftPorts: "2" } }));
    expect([portsAt(both, id).in, portsAt(both, id)["in-2"]]).toEqual([
        [-100, -20],
        [-100, 20],
    ]);
});

test("a manifold given more ports than its stretched length has room for grows with them", () => {
    const { drawing, id } = placed("manifold");
    const longer = stretchPart(drawing, id, { x: 1, y: 0 }, { x: 50, y: 0 }); // 100: its own
    expect(partOf(longer, id).w).toBe(0);
    const stretched = stretchPart(drawing, id, { x: 1, y: 0 }, { x: 70, y: 0 });
    expect(partOf(stretched, id).w).toBe(120);
    const more = updatePart(stretched, id, (part) => ({ ...part, props: { ...part.props, outlets: "8" } }));
    expect(boxOf(partOf(more, id), more).x1 - boxOf(partOf(more, id), more).x0).toBe(180); // its own, for 8
});

test("a part that isn't stretched isn't changed by stretching it", () => {
    const { drawing, id } = placed("ball-valve");
    expect(stretchPart(drawing, id, { x: 1, y: 0 }, { x: 100, y: 0 })).toEqual(drawing);
});
