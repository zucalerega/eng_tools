// CalculiX 2.21, built by web/kernels/build.py.
export interface Ccx {
    FS: {
        writeFile(path: string, data: string | Uint8Array): void;
        readFile(path: string): Uint8Array<ArrayBuffer>;
        readFile(path: string, options: { encoding: "utf8" }): string;
    };
    callMain(args: string[]): number;
}
export default function ccx(options: {
    wasmBinary?: ArrayBuffer;
    locateFile?: (name: string) => string;
    print?: (line: string) => void;
    printErr?: (line: string) => void;
    thisProgram?: string;
}): Promise<Ccx>;
