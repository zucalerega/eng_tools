#!/usr/bin/env python3
"""Build Yansys's kernels, CalculiX and the mesher, into web/src/yansys/kernels.

    python3 web/kernels/build.py [mesher] [ccx]

Run on Linux (x86-64), with `micromamba` on the path (or in $MICROMAMBA), `patch`, and about 12 GB free. Everything
is made in $YANSYS_WORK (default: ~/.cache/yansys-kernels), which can be deleted afterwards. README.md, beside this,
says why it goes the way it does.
"""

import concurrent.futures
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "src" / "yansys" / "kernels"
WORK = Path(os.environ.get("YANSYS_WORK", Path.home() / ".cache" / "yansys-kernels"))
SRC, OBJ, ENVS = WORK / "src", WORK / "obj", WORK / "mamba"

UBUNTU = "http://archive.ubuntu.com/ubuntu/pool/"
# Ubuntu's copies of the originals, checked by hash: (where, SHA-256, the folder it's unpacked into).
SOURCES = {
    "ccx": (
        "universe/c/calculix-ccx/calculix-ccx_2.21.orig.tar.bz2",
        "51d229aee320cf685216d360f7c04f9a57af0148fbe840483a964c86c315da82",
    ),
    "ccx-debian": (
        "universe/c/calculix-ccx/calculix-ccx_2.21-1build1.debian.tar.xz",
        "c2fe6b748ee93784532f9fb52d22fc97f2502a6d2b20129d116afdeece4281e2",
    ),
    "spooles": (
        "universe/s/spooles/spooles_2.2.orig.tar.gz",
        "a84559a0e987a1e423055ef4fdf3035d55b65bbe4bf915efaa1a35bef7f8c5dd",
    ),
    "arpack": (
        "universe/a/arpack/arpack_3.9.1.orig.tar.gz",
        "f6641deb07fa69165b7815de9008af3ea47eb39b2bb97521fbf74c97aba6e844",
    ),
    "lapack": (
        "main/l/lapack/lapack_3.12.1.orig.tar.gz",
        "2ca6407a001a474d4d4d35f3a61550156050c48016d949f0da0529c0aa052422",
    ),
    "llvm": (
        "universe/l/llvm-toolchain-22/llvm-toolchain-22_22.1.2.orig.tar.xz",
        "e5d00552ad112976d418823bfa63cd5f5972af40bee3e448b953befbffd14dce",
    ),
    "tetgen": (
        "universe/t/tetgen/tetgen_1.6.0%2bdfsg1.orig.tar.gz",
        "ee7e4c0ea0da563be57a819cc479f01ad57700429f9e3547cdcef503fd14f291",
    ),
}
# conda-forge's tools, each in an environment of its own, as they don't all go together.
TOOLS = {"em": "emscripten=4.0.9", "flang": "flang=22.1.8", "binaryen": "binaryen=121"}

HERE_IS = f"-ffile-prefix-map={WORK}=."  # so what's built doesn't say where it was
CC = ["-O2", "-msimd128", "-sMEMORY64=1", "-w", HERE_IS]  # 64-bit addresses: a model of 100,000 nodes takes over 4 GB
CLANG = ["--target=wasm64-unknown-emscripten", "-msimd128", "-O2", "-Wno-override-module"]


def run(*command: str | Path, cwd: Path | None = None) -> str:
    done = subprocess.run([str(c) for c in command], cwd=cwd, env=environment(), capture_output=True, text=True)
    if done.returncode:
        raise SystemExit(f"{' '.join(str(c) for c in command)[:400]}\n{done.stderr[-3000:]}")
    return done.stdout


def environment() -> dict[str, str]:
    env = dict(os.environ)
    env["PATH"] = f"{ENVS / 'envs/em/bin'}:{env['PATH']}"
    env["EM_CACHE"] = str(WORK / "emcache")
    env["EM_BINARYEN_ROOT"] = str(ENVS / "envs/binaryen")  # emscripten 4.0.9's own is older than it needs
    return env


def each(what: str, work, items) -> None:  # noqa: ANN001
    items = list(items)
    print(f"{what}: {len(items)}", flush=True)
    with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as pool:
        for _ in pool.map(work, items):
            pass


def tools() -> None:
    mamba = os.environ.get("MICROMAMBA") or shutil.which("micromamba")
    for name, spec in TOOLS.items():
        if not (ENVS / "envs" / name / "conda-meta" / "history").exists():
            if not mamba:
                raise SystemExit("micromamba isn't on the path: https://mamba.readthedocs.io, or set MICROMAMBA")
            print(f"installing {spec}", flush=True)
            run(mamba, "create", "-r", ENVS, "-y", "-q", "-n", name, "-c", "conda-forge", spec)


def source(name: str) -> Path:
    """A source, unpacked; downloaded and checked first, once."""
    folder = SRC / name
    if folder.exists():
        return folder
    where, sha = SOURCES[name]
    archive = WORK / "downloads" / where.rsplit("/", 1)[1]
    archive.parent.mkdir(parents=True, exist_ok=True)
    if not archive.exists():
        print(f"downloading {archive.name}", flush=True)
        part = archive.with_suffix(".part")
        urllib.request.urlretrieve(UBUNTU + where, part)
        part.rename(archive)
    with archive.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != sha:
            raise SystemExit(f"{archive} isn't the file this was built from: its SHA-256 differs")
    fresh = SRC / f"{name}.part"
    shutil.rmtree(fresh, ignore_errors=True)
    with tarfile.open(archive) as tar:
        # Of LLVM, Fortran's own library alone.
        only = re.compile(r"[^/]+/(flang-rt|flang/include|flang/lib/Decimal)/")
        for member in tar:
            if name != "llvm" or only.match(member.name):
                tar.extract(member, fresh, filter="data")
    fresh.rename(folder)
    return folder


# Where a surface cuts through itself, TetGen writes out the mesh it has before it refuses, past the end of what it made
# room for. What it writes isn't used, so it's left out.
TETGEN_REFUSES = """      if (!b->nonodewritten) m.outnodes(out);
      if (!b->noelewritten)  m.outelements(out);
      if (!b->nofacewritten) m.outsubfaces(out);
      if (!b->nofacewritten) m.outsubsegments(out);

      terminatetetgen(NULL, 3);"""


def mesher() -> None:
    tetgen = next(source("tetgen").rglob("tetgen.cxx")).parent
    out = OBJ / "mesher"
    out.mkdir(parents=True, exist_ok=True)
    original = (tetgen / "tetgen.cxx").read_text(encoding="latin-1")
    if original.count(TETGEN_REFUSES) != 1:
        raise SystemExit("TetGen isn't as it was: where it refuses a surface that cuts itself has to be found again")
    fixed = out / "tetgen.cxx"
    fixed.write_text(original.replace(TETGEN_REFUSES, "      terminatetetgen(NULL, 3);"), encoding="latin-1")
    cxx = ["em++", "-fwasm-exceptions", "-DTETLIBRARY", "-w"]
    each(
        "mesher",
        lambda job: run(*cxx, *job),
        [
            ("-O2", f"-I{tetgen}", "-c", fixed, "-o", out / "tetgen.o"),
            # Its exact arithmetic counts on the order it's written in.
            ("-O1", "-c", tetgen / "predicates.cxx", "-o", out / "predicates.o"),
            ("-O2", "-std=c++20", f"-I{tetgen}", "-c", HERE / "mesher/mesher.cpp", "-o", out / "mesher.o"),
        ],
    )
    functions = ["mesh", "message", "fallback", "swept", "became", "nodes", "node_count", "elements", "starts"]
    functions += ["element_count", "boundary", "boundary_count"]
    exported = ",".join([f"_yy_{f}" for f in functions] + ["_malloc", "_free"])
    run(
        *["em++", "-O2", "-fwasm-exceptions", *sorted(out.glob("*.o")), "-o", OUT / "mesher.mjs"],
        *["-sMODULARIZE", "-sEXPORT_ES6", "-sALLOW_MEMORY_GROWTH", "-sMAXIMUM_MEMORY=4GB", "-sSTACK_SIZE=4MB"],
        *["-sINITIAL_MEMORY=32MB", "-sFILESYSTEM=0", "-sENVIRONMENT=web,worker,node"],
        f"-sEXPORTED_FUNCTIONS={exported}",
        "-sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPF32,HEAPF64,HEAP32,HEAPU32",
    )


def fortran(file: Path, into: Path) -> None:
    """Fortran to LLVM's language. flang can't aim at wasm, so it's compiled for x86-64, and then said to be wasm64's:
    the two agree on every size and layout here but what numbers.c and `adapt` put right."""
    ll = into / f"{file.stem}.ll"
    flang = ENVS / "envs/flang/bin/flang"
    run(flang, "-O2", f"-I{HERE / 'ccx'}", f"-I{into}", f"-J{into}", "-S", "-emit-llvm", file, "-o", ll, cwd=file.parent)
    text = ll.read_text(errors="replace")
    text = re.sub(r"^target datalayout.*$", "", text, flags=re.M)
    text = re.sub(r"^target triple.*$", 'target triple = "wasm64-unknown-emscripten"', text, flags=re.M)
    text = re.sub(r'"target-cpu"="[^"]*"', '"yansys"', text)  # an attribute group can't be left empty
    text = re.sub(r'"(target-features|tune-cpu)"="[^"]*"', "", text)
    # Fortran's own errors name the file they're in: from WORK, so what's built doesn't say where that was.
    here = re.compile(r'\[(\d+) x i8\] c"' + re.escape(f"{WORK}/"))
    text = here.sub(lambda m: f'[{int(m[1]) - len(f"{WORK}/")} x i8] c"', text)
    text = text.replace("= common ", "= weak ")  # wasm has no common blocks
    for wide, ours in [("i32.f64", "lround"), ("i32.f32", "lroundf"), ("v2i32.v2f64", "lround2")]:
        text = text.replace(f"@llvm.lround.{wide}", f"@yc_{ours}")
    text = re.sub(r"i32 @(lroundf?)\(", r"i32 @yc_\1(", text)
    text = re.sub(r"@(cabs|csqrt|cexp|__divdc3|__divsc3)\(", r"@yc_\1(", text)
    ll.write_text(text)


def assemble(ll: Path) -> None:
    run(ENVS / "envs/flang/bin/clang", *CLANG, "-c", ll, "-o", ll.with_suffix(".o"))


def arguments(text: str) -> list[str]:
    out, depth, one = [], 0, ""
    for ch in text:
        depth += (ch in "([{<") - (ch in ")]}>")
        if ch == "," and depth == 0:
            out.append(one.strip())
            one = ""
        else:
            one += ch
    return [*out, one.strip()] if one.strip() else out


TYPE = r"ptr|double|float|i\d+|<[^>]*>|\{[^}]*\}"
Signature = tuple[str, tuple[str, ...]]


def signature(line: str, name: str) -> Signature:
    at = line.index("@" + name)
    start = line.index("(", at)
    depth = 0
    for end in range(start, len(line)):
        depth += (line[end] == "(") - (line[end] == ")")
        if depth == 0:
            break
    takes = tuple(re.match(rf"({TYPE}|\.\.\.)", a)[1] for a in arguments(line[start + 1 : end]))  # type: ignore[index]
    gives = re.findall(rf"(void|{TYPE})$", line[:at].rstrip())
    return (gives[0] if gives else "?", takes)


def adapt(files: list[Path], into: Path) -> None:
    """Make every call's signature its callee's own. C calls Fortran without its strings' lengths, which Fortran takes
    last: machines let that go by, and wasm stops. So each such call goes through a function that fills them in."""
    text = {f: f.read_text(errors="replace") for f in files}
    defined: dict[str, Signature] = {}
    for t in text.values():
        for m in re.finditer(r"^define (?!internal|linkonce)[^@\n]*@([\w.]+)\(.*$", t, re.M):
            defined[m[1]] = signature(m[0], m[1])
    adapters: dict[tuple[str, Signature], str] = {}
    for f, was in text.items():
        t, renamed = was, {}
        for m in re.finditer(r"^declare [^@\n]*@([\w.]+)\(.*$", was, re.M):
            name = m[1]
            if name not in defined or (called := signature(m[0], name)) == defined[name]:
                continue
            if called[1] in ((), ("...",)):  # only its address is used here (an EXTERNAL passed on): say what it is
                gives, takes = defined[name]
                t = t.replace(m[0], f"declare {gives} @{name}({','.join(takes)})")
            else:
                renamed[name] = adapters.setdefault((name, called), f"yj_{name}_{len(adapters)}")
        if renamed:
            t = re.sub(r"@(" + "|".join(map(re.escape, renamed)) + r")\b", lambda m, r=renamed: "@" + r[m[1]], t)
        if t != was:
            f.write_text(t)
    nothing = {"ptr": "null", "double": "0.0", "float": "0.0"}
    lines = ['target triple = "wasm64-unknown-emscripten"']
    for name in sorted({name for name, _ in adapters}):
        gives, takes = defined[name]
        lines.append(f"declare {gives} @{name}({','.join(takes)})")
    for (name, (gives, takes)), alias in adapters.items():
        real, wants = defined[name]
        passed = ",".join(
            f"{w} %a{i}" if i < len(takes) and takes[i] == w else f"{w} {nothing.get(w, '0')}"
            for i, w in enumerate(wants)
        )
        lines.append(f"define {gives} @{alias}({','.join(f'{t} %a{i}' for i, t in enumerate(takes))}){{")
        lines.append(f" {'' if real == 'void' else '%r='}call {real} @{name}({passed})")
        value = "" if gives == "void" else " %r" if gives == real else f" {nothing.get(gives, '0')}"
        lines.append(f" ret {gives}{value}\n}}")
    (into / "adapters.ll").write_text("\n".join(lines) + "\n")
    print(f"adapters: {len(adapters)}", flush=True)


def lapack_wanted(lapack: Path, users: list[Path]) -> list[Path]:
    """The BLAS and LAPACK files needed, theirs included, of the 2,000 there are."""
    there = {f.stem.lower(): f for d in ("INSTALL", "SRC", "BLAS/SRC") for f in (lapack / d).glob("*.[fF]*")}
    own = {f.stem.lower() for f in users}
    want, got = set(), {}
    for f in users:
        want |= {n for n in re.findall(r"@(\w+)_\(", f.read_text(errors="replace")) if n in there and n not in own}
    while want:
        name = want.pop()
        got[name] = there[name]
        code = "\n".join(
            line for line in there[name].read_text(errors="replace").lower().splitlines() if line[:1] not in "*c!"
        )
        want |= {w for w in re.findall(r"[a-z][a-z0-9_]{2,}", code) if w in there} - set(got)
    return list(got.values())


def ccx() -> None:
    code = next(source("ccx").rglob("ccx_2.21.c")).parent
    if not (code / ".patched").exists():  # Debian's: declares functions its C calls without
        fix = next(source("ccx-debian").rglob("0004-*"))
        run("patch", "-p1", "-d", code.parent.parent, "-i", fix)
        # A REAL subscript, which flang refuses.
        write = code / "writeobj.f"
        text = write.read_text().replace("nk,nobjectstart\n", "nk,nobjectstart\n      integer inode\n", 1)
        write.write_text(text.replace(",dd,inode", ",dd"))
        (code / ".patched").touch()
    spooles, arpack, lapack = source("spooles"), source("arpack"), source("lapack")
    llvm = next(source("llvm").glob("*"))
    f, c, sp, la, rt, x = (OBJ / d for d in ("f", "c", "spooles", "lapack", "rt", "extra"))
    for folder in (f, c, sp, la, rt, x):
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(parents=True)

    fortran(HERE / "ccx/omp_lib.f90", f)
    included = {"gauss", "xlocal"}  # not routines: other files' include them
    each("CalculiX's Fortran", lambda s: fortran(s, f), [s for s in code.glob("*.f") if s.stem not in included])
    flags = ["-I" + str(spooles), "-DARCH=Linux", "-DSPOOLES", "-DARPACK", "-DMATRIXSTORAGE", "-DNETWORKOUT"]
    threads = HERE / "ccx/threads.h"
    each(
        "CalculiX's C",
        lambda s: run("emcc", *CC, "-S", "-emit-llvm", "-include", threads, *flags, s, "-o", c / f"{s.stem}.ll"),
        [s for s in code.glob("*.c") if s.stem != "ccx_2.21step"],  # another main
    )
    wanted = re.compile(r"(d|z|i|sec|seco)[a-z0-9]*\.f")
    root = next(arpack.glob("*"))
    each(
        "ARPACK",
        lambda s: fortran(s, la),
        [s for d in ("SRC", "UTIL") for s in (root / d).glob("*.f") if wanted.fullmatch(s.name)],
    )
    lapack = next(lapack.glob("*"))
    for module in ("la_constants.f90", "la_xisnan.F90"):
        fortran(lapack / "SRC" / module, la)
    users = [*f.glob("*.ll"), *c.glob("*.ll"), *la.glob("*.ll")]
    needed = lapack_wanted(lapack, users)
    each("LAPACK", lambda s: fortran(s, la), [s for s in needed if not s.stem.startswith("la_")])

    unused = {"MPI", "MT", "LinSol", "Eigen"}
    parts = [s for s in spooles.rglob("src/*.c") if s.parts[-3] not in unused | {"misc"}]
    parts += spooles.rglob("misc/src/orderVia*.c")
    each(
        "SPOOLES",
        lambda s: run(
            "emcc", *CC, "-Wno-int-conversion", f"-I{spooles}", "-c", s, "-o", sp / f"{s.parts[-3]}_{s.stem}.o"
        ),
        parts,
    )
    lib = llvm / "flang-rt/lib/runtime"
    include = [f"-I{HERE / 'ccx'}", f"-I{llvm / 'flang-rt/include'}", f"-I{llvm / 'flang/include'}", f"-I{lib}"]
    plain = ["-std=c++17", "-fno-exceptions", "-fno-rtti"]
    each(
        "Fortran's library",
        lambda s: run(
            *(["emcc"] if s.suffix == ".c" else ["em++", *plain]),
            *[*CC, "-DNDEBUG", "-DHAVE_CONFIG_H", *include, "-c", s, "-o", rt / f"{s.stem}.o"],
        ),
        [*lib.glob("*.cpp"), *lib.glob("*.c"), *(llvm / "flang/lib/Decimal").glob("*.cpp")],
    )

    adapt(sorted([*f.glob("*.ll"), *c.glob("*.ll"), *la.glob("*.ll")]), x)
    shutil.copy(HERE / "ccx/numbers.ll", x / "calls.ll")
    run("emcc", *CC, "-c", HERE / "ccx/numbers.c", "-o", x / "numbers.o")
    each("assembling", assemble, [ll for d in (f, c, la, x) for ll in d.glob("*.ll")])

    library = OBJ / "library.a"
    library.unlink(missing_ok=True)
    archived = OBJ / "library.txt"
    archived.write_text("\n".join(str(o) for d in (sp, la, rt) for o in sorted(d.glob("*.o"))))
    run("emar", "rcs", library, f"@{archived}")
    objects = OBJ / "objects.txt"
    objects.write_text("\n".join(str(o) for d in (c, f, x) for o in sorted(d.glob("*.o"))))
    print("linking", flush=True)
    run(
        *["em++", *CC, f"@{objects}", library, "-o", OUT / "ccx.mjs", "-sMODULARIZE", "-sEXPORT_ES6"],
        "-Wl,--allow-multiple-definition",
        *["-sALLOW_MEMORY_GROWTH", "-sINITIAL_MEMORY=64MB", "-sMAXIMUM_MEMORY=16GB", "-sSTACK_SIZE=16MB"],
        *["-sEXPORTED_RUNTIME_METHODS=FS,callMain", "-sINVOKE_RUN=0", "-sEXIT_RUNTIME=1", "-sFORCE_FILESYSTEM"],
        "-sENVIRONMENT=web,worker,node",
    )


def main() -> None:
    which = sys.argv[1:] or ["mesher", "ccx"]
    if unknown := set(which) - {"mesher", "ccx"}:
        raise SystemExit(f"There's no kernel called {' or '.join(sorted(unknown))}: mesher and ccx are the two")
    for folder in (SRC, OBJ, OUT):
        folder.mkdir(parents=True, exist_ok=True)
    tools()
    for one in which:
        {"mesher": mesher, "ccx": ccx}[one]()
    for made in sorted(OUT.iterdir()):
        print(f"{made.name}: {made.stat().st_size:,} bytes, SHA-256 {hashlib.sha256(made.read_bytes()).hexdigest()}")


if __name__ == "__main__":
    main()
