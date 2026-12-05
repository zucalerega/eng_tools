import { expect, test } from "vitest";
import { documentOf, emptyDrawing, readDocument, type Drawing, type Part } from "../src/piper/drawing";
import {
    addPart,
    connect,
    copyItems,
    deleteItems,
    moveItems,
    pasteClip,
    putInside,
    settleInside,
    updatePart,
} from "../src/piper/edit";
import { boxOf, kindOf, presetOf } from "../src/piper/library/index";
import { labelPlace } from "../src/piper/labels";
import { portsOf } from "../src/piper/ports";

// A diffuser put inside a tank at its port (edit.ts putInside, settleInside).

/** A tank, and a diffuser beside it. */
function tankAndDiffuser(): { drawing: Drawing; tank: string; diffuser: string } {
    const tank = addPart(emptyDrawing(), presetOf("tank")!, { x: 0, y: 0 });
    const diffuser = addPart(tank.drawing, presetOf("diffuser")!, { x: 200, y: 0 });
    return { drawing: diffuser.drawing, tank: tank.id, diffuser: diffuser.id };
}

const partOf = (drawing: Drawing, id: string): Part => drawing.parts.find((part) => part.id === id)!;
const placedAt = (drawing: Drawing, id: string) => {
    const part = partOf(drawing, id);
    return [part.x, part.y, part.rotation];
};

test("a diffuser put inside a tank sits just inside the port, facing in, over the tank, with no ports of its own", () => {
    const { drawing, tank, diffuser } = tankAndDiffuser();
    const top = putInside(drawing, diffuser, { part: tank, port: "top" });
    // The top port is at (0, -60): its inlet there, its middle 20 below, turned to face down.
    expect(placedAt(top, diffuser)).toEqual([0, -40, 90]);
    expect(kindOf("diffuser").ports(partOf(top, diffuser))).toEqual([]);
    expect(top.parts.map((part) => part.id)).toEqual([tank, diffuser]);
    const side = putInside(drawing, diffuser, { part: tank, port: "left-lower" });
    expect(placedAt(side, diffuser)).toEqual([-10, 30, 0]);
    const bottom = putInside(drawing, diffuser, { part: tank, port: "bottom" });
    expect(placedAt(bottom, diffuser)).toEqual([0, 40, 270]);
});

test("it's drawn over its tank, even when it was placed first", () => {
    const diffuser = addPart(emptyDrawing(), presetOf("diffuser")!, { x: 200, y: 0 });
    const tank = addPart(diffuser.drawing, presetOf("tank")!, { x: 0, y: 0 });
    const inside = putInside(tank.drawing, diffuser.id, { part: tank.id, port: "top" });
    expect(inside.parts.map((part) => part.id)).toEqual([tank.id, diffuser.id]);
});

test("it moves and turns with its tank", () => {
    const { drawing, tank, diffuser } = tankAndDiffuser();
    let inside = putInside(drawing, diffuser, { part: tank, port: "top" });
    inside = settleInside(moveItems(inside, new Set([tank]), { x: 100, y: 50 }));
    expect(placedAt(inside, diffuser)).toEqual([100, 10, 90]);
    // Turned on its side, its top faces right: the diffuser faces left, into it.
    inside = settleInside(updatePart(inside, tank, (part) => ({ ...part, rotation: 90 })));
    const port = portsOf(partOf(inside, tank)).find((entry) => entry.id === "top")!;
    expect(port.dir).toBe("right");
    expect(placedAt(inside, diffuser)).toEqual([port.at.x - 20, port.at.y, 180]);
});

test("the lines on a diffuser put inside go to the tank's port, and the one between them goes", () => {
    const { drawing, tank, diffuser } = tankAndDiffuser();
    const valve = addPart(drawing, presetOf("ball-valve")!, { x: 400, y: -100 });
    const feed = connect(valve.drawing, { part: valve.id, port: "b" }, { part: diffuser, port: "a" })!;
    const short = connect(feed.drawing, { part: diffuser, port: "b" }, { part: tank, port: "right-upper" })!;
    const inside = putInside(short.drawing, diffuser, { part: tank, port: "right-upper" });
    expect(inside.lines.map((line) => [line.id, line.to])).toEqual([[feed.id, { part: tank, port: "right-upper" }]]);
});

test("a tank copied or deleted takes what's inside it, and a diffuser copied alone comes out", () => {
    const { drawing, tank, diffuser } = tankAndDiffuser();
    const inside = putInside(drawing, diffuser, { part: tank, port: "top" });
    const pasted = pasteClip(inside, copyItems(inside, new Set([tank]))!, { x: 300, y: 0 });
    const copies = pasted.drawing.parts.filter((part) => pasted.ids.includes(part.id));
    const [tankCopy, diffuserCopy] = [
        copies.find((part) => part.kind === "tank")!,
        copies.find((p) => p.kind === "diffuser")!,
    ];
    expect(diffuserCopy.inside).toEqual({ part: tankCopy.id, port: "top" });
    expect([diffuserCopy.x, diffuserCopy.y]).toEqual([300, -40]);
    const alone = pasteClip(inside, copyItems(inside, new Set([diffuser]))!, { x: 300, y: 0 });
    expect(alone.drawing.parts.find((part) => part.id === alone.ids[0])!.inside).toBeUndefined();
    expect(deleteItems(inside, new Set([tank])).parts).toEqual([]);
});

test("one whose tank is gone, or whose port is, is left where it is, not inside anything", () => {
    const { drawing, tank, diffuser } = tankAndDiffuser();
    const inside = putInside(drawing, diffuser, { part: tank, port: "top-3" }); // a port it hasn't got
    expect(inside).toBe(drawing);
    const odd = {
        ...drawing,
        parts: drawing.parts.map((p) => (p.id === diffuser ? { ...p, inside: { part: "x", port: "top" } } : p)),
    };
    const settled = settleInside(odd);
    expect(partOf(settled, diffuser).inside).toBeUndefined();
    expect(placedAt(settled, diffuser)).toEqual([200, 0, 0]);
    expect(settleInside(drawing)).toBe(drawing); // nothing inside anything: just as it was
});

test("what it's inside is read back as saved", () => {
    const { drawing, tank, diffuser } = tankAndDiffuser();
    const inside = putInside(drawing, diffuser, { part: tank, port: "top" });
    const read = readDocument(JSON.parse(JSON.stringify(documentOf(inside))));
    expect(read.pages[0]!.parts.find((part) => part.id === diffuser)!.inside).toEqual({ part: tank, port: "top" });
    expect(putInside(inside, diffuser, null).parts.find((part) => part.id === diffuser)!.inside).toBeUndefined();
});

test("its tag is past its face, in the tank, not across the tank's wall", () => {
    const { drawing, tank, diffuser } = tankAndDiffuser();
    const inside = putInside(drawing, diffuser, { part: tank, port: "top" });
    const part = partOf(inside, diffuser);
    const place = labelPlace(part, boxOf(part, inside), 8, inside);
    expect([place.at.x, place.anchor]).toEqual([0, "middle"]);
    expect(place.at.y).toBeGreaterThan(boxOf(part, inside).y1); // below it: in the tank, its top at -60
    expect(place.at.y).toBeLessThan(60);
});
