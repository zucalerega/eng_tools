import { expect, test } from "vitest";
import { analyzeFace, cross, dot, sub, type Vec3 } from "../src/vault/caliper/geometry";
import { spaceInside, type Space, type SpaceFace } from "../src/vault/caliper/space";

// The space inside a part's faces (space.ts), against shapes whose volume is known.

const N = 24; // sides to a circle, as a coarse 3D view has

/** A face from its triangles, wound so that they face the way said at their middle. */
function face(key: string, triangles: Vec3[][], toward: (p: Vec3) => Vec3, outward = 1): SpaceFace {
    const corners = triangles.flatMap(([a, b, c]) => {
        const middle = [0, 1, 2].map((k) => (a![k]! + b![k]! + c![k]!) / 3) as Vec3;
        const facing = dot(cross(sub(b!, a!), sub(c!, a!)), toward(middle)) * outward;
        return facing > 0 ? [a!, b!, c!] : [a!, c!, b!];
    });
    const positions = new Float32Array(corners.flat());
    const indices = new Uint32Array(corners.map((_, i) => i));
    return { key, geometry: analyzeFace(positions, indices, 0, corners.length / 3), corners, outward };
}

const ring = (r: number, z: number): Vec3[] =>
    Array.from({ length: N }, (_, i) => {
        const turn = (2 * Math.PI * i) / N;
        return [r * Math.cos(turn), r * Math.sin(turn), z];
    });
/** Two rings joined. */
const band = (a: Vec3[], b: Vec3[]): Vec3[][] =>
    a.flatMap((p, i) => {
        const j = (i + 1) % a.length;
        return [
            [p, a[j]!, b[i]!],
            [a[j]!, b[j]!, b[i]!],
        ];
    });
const inward = ([x, y]: Vec3): Vec3 => [-x, -y, 0];
const outwards = ([x, y]: Vec3): Vec3 => [x, y, 0];
const bore = (r: number, length: number) => face("bore", band(ring(r, 0), ring(r, length)), inward);

/** A hemisphere on the end of a bore, up from z. */
function dome(r: number, z: number): SpaceFace {
    const rows = 8;
    const triangles: Vec3[][] = [];
    for (let k = 0; k < rows; k++) {
        const at = (n: number) => (Math.PI / 2) * (n / rows);
        const low = ring(r * Math.cos(at(k)), z + r * Math.sin(at(k)));
        if (k === rows - 1) {
            low.forEach((p, i) => triangles.push([p, low[(i + 1) % N]!, [0, 0, z + r]]));
        } else {
            triangles.push(...band(low, ring(r * Math.cos(at(k + 1)), z + r * Math.sin(at(k + 1)))));
        }
    }
    return face("dome", triangles, ([x, y, h]) => [-x, -y, z - h]);
}

const volume = (space: Space) => ("mm3" in space ? space.mm3 : space.problem);

test("a tube's bore holds a true cylinder's volume, its ends closed flat", () => {
    const space = spaceInside([bore(10, 100)]);
    expect(volume(space)).toBeCloseTo(Math.PI * 100 * 100, 0); // the 24 flats alone would be 1.1% under
    expect(space).toMatchObject({ about: false });
    expect("caps" in space && space.caps.length).toBe(2);
});

test("it's the same whichever way the body's triangles are wound", () => {
    const wound = face("bore", band(ring(10, 0), ring(10, 100)), inward, -1);
    expect(volume(spaceInside([wound]))).toBeCloseTo(Math.PI * 100 * 100, 0);
});

test("a tank with a domed end, and one with a tapered one", () => {
    const domed = volume(spaceInside([bore(10, 100), dome(10, 100)]));
    const known = Math.PI * 100 * 100 + (2 / 3) * Math.PI * 1000;
    expect(Math.abs((domed as number) / known - 1)).toBeLessThan(1e-3);

    const taper = face("taper", band(ring(10, 100), ring(4, 120)), inward);
    const tapered = volume(spaceInside([bore(10, 100), taper]));
    const frustum = (Math.PI * 20 * (100 + 40 + 16)) / 3;
    expect(Math.abs((tapered as number) / (Math.PI * 10000 + frustum) - 1)).toBeLessThan(1e-3);
});

test("a space round a rod leaves the rod out", () => {
    const rod = face("rod", band(ring(4, 0), ring(4, 100)), outwards);
    const annulus = [0, 100].map((z) =>
        face(`end ${z}`, band(ring(4, z), ring(10, z)), () => [0, 0, z === 0 ? 1 : -1]),
    );
    const space = spaceInside([bore(10, 100), rod, ...annulus]);
    expect(volume(space)).toBeCloseTo(Math.PI * (100 - 16) * 100, 0);
    expect("caps" in space && space.caps.length).toBe(0);
});

test("what can't be closed for sure is refused, and says why", () => {
    expect(spaceInside([])).toEqual({ problem: "Pick the inside faces" });
    // The outside of the tube.
    const outside = face("outside", band(ring(12, 0), ring(12, 100)), outwards);
    expect(volume(spaceInside([outside]))).toMatch(/outside faces/);
    // Half a bore: its opening bends.
    const half = band(ring(10, 0), ring(10, 100)).slice(0, N);
    expect(volume(spaceInside([face("half", half, inward)]))).toMatch(/isn't flat/);
    // One flat end holds nothing.
    const disc = ring(10, 0).map((p, i, all) => [p, all[(i + 1) % N]!, [0, 0, 0] as Vec3]);
    expect(volume(spaceInside([face("disc", disc, () => [0, 0, 1])]))).toMatch(/pick more/);
    // The same face twice.
    expect(volume(spaceInside([bore(10, 100), bore(10, 100)]))).toMatch(/don't close up/);
});
