// The mesher (web/kernels/mesher/mesher.cpp), built by web/kernels/build.py.
export interface Mesher {
    HEAPF32: Float32Array;
    HEAPF64: Float64Array;
    HEAP32: Int32Array;
    HEAPU32: Uint32Array;
    UTF8ToString(at: number): string;
    _malloc(bytes: number): number;
    _yy_mesh(
        positions: number,
        vertices: number,
        triangles: number,
        count: number,
        faceOf: number,
        wanted: number,
        faceCount: number,
        spheres: number,
        sphereCount: number,
        options: number,
    ): number;
    _yy_message(): number;
    _yy_fallback(): number;
    _yy_swept(): number;
    _yy_became(): number;
    _yy_nodes(): number;
    _yy_node_count(): number;
    _yy_elements(): number;
    _yy_starts(): number;
    _yy_element_count(): number;
    _yy_boundary(): number;
    _yy_boundary_count(): number;
}
export default function mesher(options: {
    wasmBinary?: ArrayBuffer;
    locateFile?: (name: string) => string;
}): Promise<Mesher>;
