import {
    AmbientLight,
    BufferAttribute,
    BufferGeometry,
    Color,
    ConeGeometry,
    CylinderGeometry,
    DataTexture,
    DirectionalLight,
    DoubleSide,
    Group,
    LineBasicMaterial,
    LineSegments,
    Matrix4,
    Mesh as Drawn,
    MeshBasicMaterial,
    MeshPhongMaterial,
    NearestFilter,
    OrthographicCamera,
    Points,
    PointsMaterial,
    Quaternion,
    Raycaster,
    RGBAFormat,
    Scene,
    SphereGeometry,
    SRGBColorSpace,
    Vector2,
    Vector3,
    WebGLRenderer,
} from "three";
import { BANDS, bands } from "./colors";
import { cutShape, type Plane } from "./fea/cut";
import { elementNodes, kindOf, type Mesh } from "./fea/mesh";
import { sectioned, skinOf, type Corners, type Skin } from "./fea/section";
import { add, corner, cross, norm, scale, sub, unit, type Shape, type Vec } from "./fea/shape";

// Yansys's 3D view, in WebGL (three.js), apart from the page's React: the part's faces to pick for a support or a load,
// with what's on them; its mesh; or a result, colored on the part as it's moved. You turn it as in Caliper: drag to
// turn, right-drag or Shift-drag to pan, and the wheel to zoom where it points. It draws only when something changes.

/** An arrow on the part: a load's, or a support's movement. */
export interface Arrow {
    at: Vec; // its point
    way: Vec;
    color: string;
    pull?: boolean; // it starts at the point, going away
}

export interface Look {
    /** Each face's color, where it isn't the part's own. */
    faces: Map<number, string>;
    arrows: Arrow[];
    points: { at: Vec; color: string }[]; // where a load or a support is, off the part
    spheres: { at: Vec; radius: number; color: string }[]; // where the mesh is finer
    picking: boolean; // faces light up under the mouse, and a click picks one
}

export interface Shown {
    mesh: Mesh;
    values: Float32Array; // at each node, or
    each: boolean; // of each element
    low: number; // what the lowest and highest colors are
    high: number;
    reversed: boolean; // a safety factor, or an element's quality: low is what to look at
    moved: Float32Array | null; // x, y, z of each node
    times: number; // how much its movement's exaggerated
    lines: boolean; // the mesh's lines
}

/** The nodes and elements picked out of a mesh, by number from 0. */
export interface Marks {
    nodes: readonly number[];
    elements: readonly number[];
}

export interface ViewEvents {
    pick: (face: number) => void;
    /** A click on the mesh: the node nearest it, and the element. `more`: with those picked already. */
    probe: (hit: { node: number; element: number }, more: boolean) => void;
    /** What's under the mouse: a face, or the value of the result there; null: nothing. */
    hover: (under: { face?: number; value?: number; x: number; y: number } | null) => void;
}

export const VIEWS = ["front", "back", "left", "right", "top", "bottom", "iso"] as const;
export type ViewName = (typeof VIEWS)[number];
const FROM: Record<ViewName, [Vec, Vec]> = {
    front: [
        [0, 0, 1],
        [0, 1, 0],
    ],
    back: [
        [0, 0, -1],
        [0, 1, 0],
    ],
    right: [
        [1, 0, 0],
        [0, 1, 0],
    ],
    left: [
        [-1, 0, 0],
        [0, 1, 0],
    ],
    top: [
        [0, 1, 0],
        [0, 0, -1],
    ],
    bottom: [
        [0, -1, 0],
        [0, 0, 1],
    ],
    iso: [
        [1, 0.8, 1],
        [0, 1, 0],
    ],
};
const PART = "#b9c2d0";
const CUT = "#8f9db3"; // inside it, where it's cut open
const HOVERED = "#5b9bff";
const LINE = 0x1b222c;
const MARKED = 0xd6008f; // no result's color

export class View {
    private readonly renderer: WebGLRenderer;
    private readonly scene = new Scene();
    private readonly camera = new OrthographicCamera();
    private readonly part = new Group();
    private readonly result = new Group();
    private readonly arrows = new Group();
    private readonly marked = new Group();
    private readonly observer: ResizeObserver;
    private readonly undo: (() => void)[] = [];
    private readonly triad: SVGSVGElement;
    private readonly turn = new Quaternion();
    private center = new Vector3();
    private middle = new Vector3();
    private radius = 50;
    private zoom = 1; // how many times closer than the whole part
    private frame = 0;
    private shape: Shape | null = null;
    private open: Shape | null = null; // what the section leaves of it, its cut as faces after the part's own
    private faces: Drawn<BufferGeometry, MeshPhongMaterial> | null = null;
    private look: Look = { faces: new Map(), arrows: [], points: [], spheres: [], picking: false };
    private hovered = -1;
    private shown: Shown | null = null;
    private skin: {
        mesh: Mesh;
        drawn: Drawn;
        edges: LineSegments;
        lines: LineSegments;
        of: Skin;
    } | null = null;
    private whole: { mesh: Mesh; skin: Skin } | null = null; // as it was before it was cut open
    private section: Plane | null = null;
    private marks: Marks = { nodes: [], elements: [] };
    private moving: { geometry: BufferGeometry; nodes: ArrayLike<number> }[] = []; // the marks' own
    private playing = 0;

    /** Throws where the browser has no WebGL. */
    constructor(
        private readonly box: HTMLElement,
        private readonly events: ViewEvents,
    ) {
        this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
        this.renderer.setPixelRatio(window.devicePixelRatio);
        box.append(this.renderer.domElement);
        const light = new DirectionalLight(0xffffff, 1.9);
        light.position.set(-0.5, 1, 1);
        this.camera.add(light);
        this.scene.add(this.camera, new AmbientLight(0xffffff, 1.5), this.part, this.result);
        this.scene.add(this.arrows, this.marked);
        this.triad = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        this.triad.setAttribute("class", "yy-triad");
        this.triad.setAttribute("viewBox", "-40 -40 80 80");
        this.triad.setAttribute("aria-hidden", "true");
        box.append(this.triad);
        this.observer = new ResizeObserver(() => this.draw());
        this.observer.observe(box);
        this.listen();
        this.setView("iso");
    }

    dispose(): void {
        cancelAnimationFrame(this.frame);
        cancelAnimationFrame(this.playing);
        this.observer.disconnect();
        this.undo.forEach((one) => one());
        for (const group of [this.part, this.result, this.arrows, this.marked]) empty(group);
        this.renderer.dispose();
        this.renderer.domElement.remove();
        this.triad.remove();
    }

    // --- what's shown -------------------------------------------------------------------------------------------------

    setShape(shape: Shape | null): void {
        const first = this.shape === null;
        this.shape = shape;
        if (shape) {
            this.middle.set(...(scale([0, 1, 2].map((k) => shape.low[k]! + shape.high[k]!) as Vec, 0.5) as Vec));
            this.radius = new Vector3(...shape.high).distanceTo(new Vector3(...shape.low)) / 2 || 1;
            this.center.copy(this.middle);
        }
        this.makePart();
        if (shape && first) this.setView("iso");
    }

    /** Cut what's shown open along a plane, to see inside; null: whole again. */
    setSection(plane: Plane | null): void {
        this.section = plane;
        this.makePart();
        this.skin = null;
        this.setResult(this.shown);
    }

    private makePart(): void {
        empty(this.part);
        this.faces = null;
        this.open = this.shape;
        if (this.shape && this.section)
            try {
                this.open = cutShape(this.shape, [this.section], true).shape;
            } catch {
                this.open = null; // all of it's on the other side
            }
        const shape = this.open;
        if (!shape) return this.draw();
        // Each triangle its own corners, so faces can be colored apart, with edges only where faces meet.
        const positions = new Float32Array(3 * shape.indices.length);
        shape.indices.forEach((index, i) => positions.set(shape.positions.subarray(3 * index, 3 * index + 3), 3 * i));
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new BufferAttribute(positions, 3));
        geometry.setAttribute("color", new BufferAttribute(new Float32Array(positions.length), 3));
        geometry.setAttribute("normal", new BufferAttribute(smoothNormals(shape), 3));
        const material = new MeshPhongMaterial({
            vertexColors: true,
            side: DoubleSide,
            shininess: 12,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
        });
        this.faces = new Drawn(geometry, material);
        const edges = new BufferGeometry();
        edges.setAttribute("position", new BufferAttribute(faceEdges(shape), 3));
        this.part.add(this.faces, new LineSegments(edges, new LineBasicMaterial({ color: LINE })));
        this.paint();
    }

    setLook(look: Look): void {
        this.look = look;
        if (!look.picking) this.hovered = -1;
        this.renderer.domElement.style.cursor = look.picking ? "crosshair" : "";
        empty(this.arrows);
        for (const arrow of look.arrows) this.arrows.add(this.arrow(arrow));
        for (const { at, color } of look.points) this.arrows.add(this.ball(at, 0.018 * this.radius, color, false));
        for (const { at, radius, color } of look.spheres) this.arrows.add(this.ball(at, radius, color, true));
        this.paint();
    }

    private paint(): void {
        const { open: shape, faces } = this;
        if (shape && faces) {
            const cuts = this.shape!.faces.length;
            const colors = faces.geometry.getAttribute("color") as BufferAttribute;
            const [own, lit, cut] = [PART, HOVERED, CUT].map((one) => new Color(one)) as [Color, Color, Color];
            const painted = new Map([...this.look.faces].map(([face, color]) => [face, new Color(color)]));
            shape.faceOf.forEach((face, t) => {
                const color = face === this.hovered ? lit : (painted.get(face) ?? (face < cuts ? own : cut));
                for (let k = 0; k < 3; k++) colors.setXYZ(3 * t + k, color.r, color.g, color.b);
            });
            colors.needsUpdate = true;
        }
        this.draw();
    }

    private ball(at: Vec, radius: number, color: string, clear: boolean): Drawn {
        const material = new MeshBasicMaterial({
            color,
            transparent: true,
            opacity: clear ? 0.25 : 1,
            depthTest: false,
            depthWrite: false,
        });
        const drawn = new Drawn(new SphereGeometry(radius, 32, 16), material);
        drawn.position.set(...at);
        drawn.renderOrder = 9;
        return drawn;
    }

    private arrow({ at, way, color, pull }: Arrow): Group {
        const long = this.radius * 0.32;
        // Over the part, as one in a hole would be hidden.
        const material = new MeshBasicMaterial({ color, depthTest: false, transparent: true });
        const group = new Group();
        const shaft = new Drawn(new CylinderGeometry(long * 0.025, long * 0.025, long * 0.75, 10), material);
        const head = new Drawn(new ConeGeometry(long * 0.08, long * 0.25, 16), material);
        shaft.position.y = -long * 0.625;
        head.position.y = -long * 0.125;
        shaft.renderOrder = head.renderOrder = 10;
        group.add(shaft, head);
        const along = new Vector3(...unit(way));
        group.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), along);
        group.position.set(...at);
        if (pull) group.position.addScaledVector(along, long);
        return group;
    }

    /** Show a result, or the mesh alone (its values all one), in place of the part; null: the part again. */
    setResult(shown: Shown | null): void {
        const same = shown && shown.mesh === this.skin?.mesh;
        this.shown = shown;
        this.part.visible = !shown;
        this.arrows.visible = !shown || shown.moved === null;
        this.result.visible = this.marked.visible = Boolean(shown);
        if (!shown) return this.draw();
        if (!same) this.makeSkin(shown.mesh);
        const { drawn, edges, lines, of } = this.skin!;
        lines.visible = shown.lines; // every element's edges, or only the part's own
        for (const one of [edges, lines]) (one.material as LineBasicMaterial).opacity = shown.lines ? 0.45 : 0.9;
        const material = drawn.material as MeshPhongMaterial;
        material.map?.dispose();
        const pixels = bands(shown.reversed).flatMap((color) => [...color, 255]);
        const plain = shown.high <= shown.low;
        material.map = plain ? null : new DataTexture(new Uint8Array(pixels), BANDS, 1, RGBAFormat);
        if (material.map) {
            material.map.colorSpace = SRGBColorSpace;
            material.map.magFilter = material.map.minFilter = NearestFilter;
            material.map.needsUpdate = true;
        }
        material.color.set(plain ? PART : 0xffffff);
        material.needsUpdate = true;
        const uv = drawn.geometry.getAttribute("uv") as BufferAttribute;
        const across = shown.high - shown.low || 1;
        of.triangles.a.forEach((_, i) => {
            const value = this.valueAt(i);
            uv.setXY(i, Math.min(Math.max((value - shown.low) / across, 0), 0.9999), 0.5);
        });
        uv.needsUpdate = true;
        this.mark(this.marks);
    }

    /** What's shown at a corner of the skin's. */
    private valueAt(i: number): number {
        const { values, each } = this.shown!;
        const { triangles, elements } = this.skin!.of;
        if (each) return values[elements[Math.floor(i / 3)]!]!;
        const from = values[triangles.a[i]!]!;
        return from + triangles.to[i]! * (values[triangles.b[i]!]! - from);
    }

    /** Pick out nodes and elements, whatever's in front of them. */
    mark(marks: Marks): void {
        this.marks = marks;
        empty(this.marked);
        this.moving = [];
        const { shown } = this;
        if (!shown) return this.draw();
        const { mesh } = shown;
        const add = (
            nodes: number[],
            drawn: (geometry: BufferGeometry) => Drawn | LineSegments | Points,
            order: number,
        ) => {
            if (!nodes.length) return;
            const geometry = new BufferGeometry();
            geometry.setAttribute("position", new BufferAttribute(new Float32Array(3 * nodes.length), 3));
            const one = drawn(geometry);
            one.renderOrder = order;
            one.frustumCulled = false;
            this.marked.add(one);
            this.moving.push({ geometry, nodes });
        };
        const over = { color: MARKED, depthTest: false, transparent: true };
        const [edges, fills]: [number[], number[]] = [[], []];
        for (const element of marks.elements) {
            const nodes = elementNodes(mesh, element);
            const kind = kindOf(mesh, element);
            kind.edges.forEach(([a, b], k) => {
                const middle = nodes.length > kind.corners ? nodes[kind.corners + k]! : null;
                edges.push(
                    ...(middle === null ? [a, b].map((i) => nodes[i]!) : [nodes[a]!, middle, middle, nodes[b]!]),
                );
            });
            for (const [a, b, c, d] of kind.sides)
                fills.push(...[a!, b!, c!, ...(d === undefined ? [] : [a!, c!, d])].map((i) => nodes[i]!));
        }
        add(
            fills,
            (geometry) => new Drawn(geometry, new MeshBasicMaterial({ ...over, opacity: 0.3, side: DoubleSide })),
            11,
        );
        add(edges, (geometry) => new LineSegments(geometry, new LineBasicMaterial(over)), 12);
        add(
            [...marks.nodes],
            (geometry) =>
                new Points(
                    geometry,
                    new PointsMaterial({
                        ...over,
                        map: disc(),
                        size: 11 * window.devicePixelRatio,
                        sizeAttenuation: false,
                    }),
                ),
            13,
        );
        this.move(shown.times);
    }

    /** The mesh's outside, or what the section leaves of it. */
    private makeSkin(mesh: Mesh): void {
        empty(this.result);
        if (this.whole?.mesh !== mesh) this.whole = { mesh, skin: skinOf(mesh) };
        const skin = this.section ? sectioned(mesh, this.whole.skin, this.section) : this.whole.skin;
        const positions = (of: Corners) => new BufferAttribute(new Float32Array(3 * of.a.length), 3);
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", positions(skin.triangles));
        geometry.setAttribute("uv", new BufferAttribute(new Float32Array(2 * skin.triangles.a.length), 2));
        const material = new MeshPhongMaterial({
            side: DoubleSide,
            shininess: 5,
            flatShading: true,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
        });
        const drawn = new Drawn(geometry, material);
        const lined = (of: Corners) => {
            const ends = new BufferGeometry();
            ends.setAttribute("position", positions(of));
            return new LineSegments(ends, new LineBasicMaterial({ color: LINE, transparent: true }));
        };
        const [edges, lines] = [lined(skin.edges), lined(skin.lines)];
        for (const one of [drawn, edges, lines]) one.frustumCulled = false;
        this.result.add(drawn, edges, lines);
        this.skin = { mesh, drawn, edges, lines, of: skin };
    }

    private move(times: number): void {
        const { shown, skin } = this;
        if (!shown || !skin) return;
        const { mesh, moved } = shown;
        const place = (node: number, k: number) =>
            mesh.nodes[3 * node + k]! + (moved ? times * moved[3 * node + k]! : 0);
        for (const { geometry, corners } of [
            { geometry: skin.drawn.geometry, corners: skin.of.triangles },
            { geometry: skin.edges.geometry, corners: skin.of.edges },
            { geometry: skin.lines.geometry, corners: skin.of.lines },
            ...this.moving.map(({ geometry, nodes }) => ({ geometry, corners: { a: nodes, b: nodes, to: null } })),
        ]) {
            const position = geometry.getAttribute("position") as BufferAttribute;
            const array = position.array as Float32Array;
            const { a, b, to } = corners;
            for (let i = 0; i < a.length; i++)
                for (let k = 0; k < 3; k++) {
                    const from = place(a[i]!, k);
                    array[3 * i + k] = to?.[i] ? from + to[i]! * (place(b[i]!, k) - from) : from;
                }
            position.needsUpdate = true;
            geometry.boundingSphere = null;
        }
        this.draw();
    }

    /** Move it back and forth: a mode's shape, or a load coming on. */
    play(on: boolean): void {
        cancelAnimationFrame(this.playing);
        this.playing = 0;
        if (!on) return this.move(this.shown?.times ?? 0);
        const started = performance.now();
        const step = (now: number) => {
            this.move((this.shown?.times ?? 0) * Math.sin(((now - started) / 1000) * Math.PI));
            this.playing = requestAnimationFrame(step);
        };
        this.playing = requestAnimationFrame(step);
    }

    // --- the camera ---------------------------------------------------------------------------------------------------

    setView(name: ViewName): void {
        const [from, up] = FROM[name];
        const back = unit(from);
        const right = unit(cross(up, back));
        const columns = [right, cross(back, right), back].map((way) => new Vector3(...way));
        this.turn.setFromRotationMatrix(new Matrix4().makeBasis(...(columns as [Vector3, Vector3, Vector3])));
        this.center.copy(this.middle);
        this.zoom = 1;
        this.draw();
    }

    /** A picture of what's shown, as a PNG's data URL. */
    picture(): string {
        this.render();
        return this.renderer.domElement.toDataURL("image/png");
    }

    private draw(): void {
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => this.render());
    }

    private render(): void {
        const { clientWidth: width, clientHeight: height } = this.box;
        if (!width || !height) return;
        const size = this.renderer.getSize(new Vector2());
        if (size.x !== width || size.y !== height) this.renderer.setSize(width, height, false);
        const half = this.half();
        const { camera } = this;
        [camera.left, camera.right] = [(-half * width) / height, (half * width) / height];
        [camera.top, camera.bottom] = [half, -half];
        camera.near = 0;
        camera.far = 40 * this.radius;
        camera.quaternion.copy(this.turn);
        camera.position.copy(this.center).add(new Vector3(0, 0, 20 * this.radius).applyQuaternion(this.turn));
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        this.renderer.render(this.scene, camera);
        this.drawTriad();
    }

    /** Half the height the view shows, mm: the whole part, whatever way it's turned. */
    private half(): number {
        const { clientWidth: width, clientHeight: height } = this.box;
        return (this.radius * 1.12 * Math.max(1, height / Math.max(width, 1))) / this.zoom;
    }

    private drawTriad(): void {
        const back = this.turn.clone().invert();
        const axes = (
            [
                ["x", "#d1242f", new Vector3(1, 0, 0)],
                ["y", "#1a7f37", new Vector3(0, 1, 0)],
                ["z", "#2f6fdb", new Vector3(0, 0, 1)],
            ] as const
        )
            .map(([name, color, axis]) => ({ name, color, to: axis.clone().applyQuaternion(back) }))
            .sort((a, b) => a.to.z - b.to.z);
        this.triad.innerHTML = axes
            .map(({ name, color, to }) => {
                const [x, y] = [24 * to.x, -24 * to.y];
                return `<path d="M0 0L${x} ${y}" stroke="${color}" stroke-width="3" stroke-linecap="round"/><text x="${1.4 * x}" y="${1.4 * y}" fill="${color}">${name}</text>`;
            })
            .join("");
    }

    // --- the mouse ----------------------------------------------------------------------------------------------------

    private listen(): void {
        const canvas = this.renderer.domElement;
        const on = <K extends keyof HTMLElementEventMap>(name: K, act: (event: HTMLElementEventMap[K]) => void) => {
            canvas.addEventListener(name, act, { passive: false });
            this.undo.push(() => canvas.removeEventListener(name, act));
        };
        let held: { x: number; y: number; pan: boolean; far: number } | null = null;
        on("contextmenu", (event) => event.preventDefault());
        on("pointerdown", (event) => {
            canvas.setPointerCapture(event.pointerId);
            held = { x: event.clientX, y: event.clientY, pan: event.button !== 0 || event.shiftKey, far: 0 };
        });
        on("pointermove", (event) => {
            if (!held) return this.point(event);
            const [dx, dy] = [event.clientX - held.x, event.clientY - held.y];
            held = { ...held, x: event.clientX, y: event.clientY, far: held.far + Math.abs(dx) + Math.abs(dy) };
            if (held.far < 4) return; // a click with a shake in it
            if (held.pan) {
                const per = (2 * this.half()) / this.box.clientHeight;
                this.center.add(new Vector3(-dx * per, dy * per, 0).applyQuaternion(this.turn));
            } else {
                const by = new Quaternion().setFromAxisAngle(
                    new Vector3(-dy, -dx, 0).normalize(),
                    Math.hypot(dx, dy) * 0.008,
                );
                this.turn.multiply(by).normalize();
            }
            this.draw();
        });
        on("pointerup", (event) => {
            const clicked = held && held.far < 4 && event.button === 0;
            held = null;
            if (clicked && this.shown) {
                const hit = this.meshAt(event);
                if (hit) this.events.probe(hit, event.ctrlKey || event.metaKey);
            } else if (clicked && this.look.picking) {
                const face = this.faceAt(event);
                if (face !== null) this.events.pick(face);
            }
        });
        on("pointercancel", () => (held = null));
        on("pointerleave", () => {
            this.events.hover(null);
            if (this.hovered >= 0) {
                this.hovered = -1;
                this.paint();
            }
        });
        on("wheel", (event) => {
            event.preventDefault();
            const before = this.under(event);
            this.zoom = Math.min(Math.max(this.zoom * Math.exp(-event.deltaY * 0.0015), 0.2), 400);
            const after = this.under(event);
            this.center.add(before.sub(after)); // what's under the mouse stays there
            this.draw();
        });
    }

    /** Where the mouse is on the plane through the view's middle. */
    private under(event: MouseEvent): Vector3 {
        const { left, top, width, height } = this.box.getBoundingClientRect();
        const half = this.half();
        const x = (((event.clientX - left) / width) * 2 - 1) * ((half * width) / height);
        const y = -(((event.clientY - top) / height) * 2 - 1) * half;
        return new Vector3(x, y, 0).applyQuaternion(this.turn).add(this.center);
    }

    private ray(event: MouseEvent): Raycaster {
        const { left, top, width, height } = this.box.getBoundingClientRect();
        const ray = new Raycaster();
        ray.setFromCamera(
            new Vector2(((event.clientX - left) / width) * 2 - 1, -(((event.clientY - top) / height) * 2 - 1)),
            this.camera,
        );
        return ray;
    }

    private faceAt(event: MouseEvent): number | null {
        if (!this.faces || !this.shape) return null;
        const [hit] = this.ray(event).intersectObject(this.faces);
        const face = hit?.faceIndex == null ? null : this.open!.faceOf[hit.faceIndex]!;
        return face !== null && face < this.shape.faces.length ? face : null; // a section's cut is no face of the part's
    }

    /** The element under the mouse, and the nearest of its nodes on that side. */
    private meshAt(event: MouseEvent): { node: number; element: number } | null {
        const { shown, skin } = this;
        if (!shown || !skin) return null;
        const [hit] = this.ray(event).intersectObject(skin.drawn);
        if (hit?.faceIndex == null) return null;
        const { triangles, elements } = skin.of;
        const position = skin.drawn.geometry.getAttribute("position") as BufferAttribute;
        const corners = [0, 1, 2].map((k) => {
            const i = 3 * hit.faceIndex! + k;
            return {
                node: (triangles.to[i]! < 0.5 ? triangles.a : triangles.b)[i]!,
                far: new Vector3().fromBufferAttribute(position, i).distanceTo(hit.point),
            };
        });
        corners.sort((a, b) => a.far - b.far);
        return { node: corners[0]!.node, element: elements[hit.faceIndex]! };
    }

    private point(event: MouseEvent): void {
        const [x, y] = [event.offsetX, event.offsetY];
        if (this.shown && this.skin) {
            const [hit] = this.ray(event).intersectObject(this.skin.drawn);
            if (hit?.faceIndex == null) return this.events.hover(null);
            if (this.shown.each) {
                return this.events.hover({ value: this.valueAt(3 * hit.faceIndex), x, y });
            }
            // Between its triangle's corners, by how near each is.
            const position = this.skin.drawn.geometry.getAttribute("position") as BufferAttribute;
            const [a, b, c] = [0, 1, 2].map((k) =>
                new Vector3().fromBufferAttribute(position, 3 * hit.faceIndex! + k),
            ) as [Vector3, Vector3, Vector3];
            const area = (p: Vector3, q: Vector3) => p.clone().sub(hit.point).cross(q.clone().sub(hit.point)).length();
            const shares = [area(b, c), area(c, a), area(a, b)];
            const whole = shares.reduce((sum, one) => sum + one, 0) || 1;
            const value = shares.reduce(
                (sum, share, k) => sum + (share / whole) * this.valueAt(3 * hit.faceIndex! + k),
                0,
            );
            return this.events.hover({ value, x, y });
        }
        const face = this.faceAt(event);
        this.events.hover(face === null ? null : { face, x, y });
        const lit = this.look.picking && face !== null ? face : -1;
        if (lit !== this.hovered) {
            this.hovered = lit;
            this.paint();
        }
    }
}

/** A round dot, for a node, as points are square. */
function disc(): DataTexture {
    const across = 32;
    const pixels = Uint8Array.from({ length: 4 * across * across }, (_, i) => {
        const [x, y] = [Math.floor(i / 4) % across, Math.floor(i / 4 / across)].map((at) => at - across / 2 + 0.5);
        const far = Math.hypot(x!, y!) / (across / 2);
        return i % 4 === 3 ? (far < 1 ? 255 : 0) : 255;
    });
    const texture = new DataTexture(pixels, across, across, RGBAFormat);
    texture.needsUpdate = true;
    return texture;
}

function empty(group: Group): void {
    group.traverse((one) => {
        if (one instanceof Drawn || one instanceof LineSegments || one instanceof Points) {
            one.geometry.dispose();
            for (const material of [one.material].flat() as (MeshPhongMaterial | PointsMaterial)[]) {
                material.map?.dispose();
                material.dispose();
            }
        }
    });
    group.clear();
}

/** Which way each corner of each triangle faces: its face's surface there, so a curve looks curved. */
function smoothNormals(shape: Shape): Float32Array {
    const { positions, indices, faceOf } = shape;
    const sums = new Map<string, Vector3>();
    const keys: string[] = [];
    const flat: Vector3[] = [];
    const at = (index: number) => new Vector3().fromArray(positions, 3 * index);
    for (let t = 0; t < faceOf.length; t++) {
        const [a, b, c] = [0, 1, 2].map((k) => at(indices[3 * t + k]!)) as [Vector3, Vector3, Vector3];
        const normal = b.clone().sub(a).cross(c.clone().sub(a));
        flat.push(normal);
        for (const p of [a, b, c]) {
            const key = `${faceOf[t]}:${p.x},${p.y},${p.z}`;
            keys.push(key);
            const sum = sums.get(key);
            if (sum) sum.add(normal);
            else sums.set(key, normal.clone());
        }
    }
    const normals = new Float32Array(3 * keys.length);
    keys.forEach((key, i) => {
        const sum = sums.get(key)!;
        (sum.lengthSq() > 0 ? sum.clone() : flat[Math.floor(i / 3)]!.clone()).normalize().toArray(normals, 3 * i);
    });
    return normals;
}

/** The lines where one face meets another: the sides only one of a face's triangles has. */
function faceEdges(shape: Shape): Float32Array {
    const { positions, indices, faceOf } = shape;
    const name = (index: number) => positions.subarray(3 * index, 3 * index + 3).join(",");
    const sides = new Map<string, [number, number] | null>();
    faceOf.forEach((face, t) => {
        for (let k = 0; k < 3; k++) {
            const [p, q] = [indices[3 * t + k]!, indices[3 * t + ((k + 1) % 3)]!];
            const [from, to] = [name(p), name(q)];
            const key = `${face}:${from < to ? `${from}|${to}` : `${to}|${from}`}`;
            sides.set(key, sides.has(key) ? null : [p, q]);
        }
    });
    return Float32Array.from(
        [...sides.values()].flatMap((side) =>
            side ? side.flatMap((i) => [...positions.subarray(3 * i, 3 * i + 3)]) : [],
        ),
    );
}

/** Where on a face to put an arrow's tip, and which way is out there: the face's own point nearest its middle, as a
 * curved one's middle is off it. */
export function spotOn(shape: Shape, face: number): { at: Vec; out: Vec } {
    const { at, area, normal } = shape.faces[face]!;
    let best = { at, out: normal };
    let least = Infinity;
    shape.faceOf.forEach((of, t) => {
        if (of !== face) return;
        const [a, b, c] = [0, 1, 2].map((k) => corner(shape.positions, shape.indices[3 * t + k]!)) as [Vec, Vec, Vec];
        const middle = scale(add(add(a, b), c), 1 / 3);
        const away = norm(sub(middle, at));
        if (away < least) {
            least = away;
            best = { at: middle, out: unit(cross(sub(b, a), sub(c, a))) };
        }
    });
    return least > 0.05 * Math.sqrt(area) ? best : { ...best, at };
}
