# Yansys's kernels

What builds the two WebAssembly programs in `web/src/yansys/kernels`, which are committed as built:

- `ccx`: CalculiX 2.21, the solver, with SPOOLES, ARPACK, and the parts of LAPACK it uses.
- `mesher`: Yansys's own (`mesher/`: `sizing.h` how big elements are where, `remesh.h` the surface, `defeature.h` faces
  taken out, `sweep.h` swept parts, `mesher.cpp` the rest) with TetGen 1.6.0.

Their licenses are in `THIRD_PARTY_NOTICES.md`.

```bash
python3 web/kernels/build.py            # both; or name one: mesher, ccx
```

It needs Linux on x86-64, `micromamba`, `patch`, and about 12 GB free. It downloads the sources from Ubuntu's archive and
checks each against its SHA-256, gets its compilers from conda-forge at set versions, and says each file's SHA-256 at
the end. Then run `npm test -- yansys-fea`, which solves problems with known answers on what was built.

## Why CalculiX is built this way

Most of it is Fortran, and no Fortran compiler aims at WebAssembly. So LLVM's flang compiles it for x86-64 as far as
LLVM's own language, which is then said to be 64-bit WebAssembly's: the two have the same sizes and layouts. What differs
is put right:

- **Complex numbers and rounding** are passed differently: `ccx/numbers.ll` and `ccx/numbers.c`.
- **C calls Fortran without its strings' lengths**, which machines let by and WebAssembly doesn't: `adapt()` in
  `build.py` finds every call whose signature isn't its callee's, and puts a function between them.
- **Threads:** one. `ccx/threads.h` does each thread's work as it's created, and `ccx/omp_lib.f90` answers for OpenMP.
- **Fortran's own library** (reading and writing, mostly) is LLVM's flang-rt, compiled from source.

One source file is changed to compile (`writeobj.f`, in `build.py`), and Debian's patch declares some functions. Nothing
of what CalculiX works out is changed.

## What's changed in TetGen

One thing (`TETGEN_REFUSES`, in `build.py`): on a surface that cuts through itself, it wrote out the mesh it had before
refusing, past the end of its own memory. What it wrote isn't used, so it's left out.
