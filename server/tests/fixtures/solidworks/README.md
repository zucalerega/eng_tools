# SolidWorks test files

The server's tests read these SolidWorks files for their 3D view (`vault/solidworks.py`), and so do the web app's
(`web/tests/caliper.test.tsx`). Most are SparkFun's, unchanged, from
[sparkfun/3D_Models](https://github.com/sparkfun/3D_Models/tree/master/products), © SparkFun Electronics, under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

Their model of the SM-S4303R continuous-rotation servo (product 9347), saved by SolidWorks 2015:

- `Embout.SLDPRT`: the output spline, a part of two bodies.
- `Servomoteur.SLDPRT`: the servo's case, a part whose faces have colors of their own.
- `9347.SLDASM`: the two together, the spline turned and moved onto the case.

A box and its lid (product 11351), saved by SolidWorks 2014 or older, as an OLE compound file:

- `11351_body.SLDPRT` and `11351_lid.SLDPRT`.
- `11351_assembly.SLDASM`: the two together, the box where it was drawn and the lid turned over onto it.

The team's own, made for reading mass properties from files (the server's estimates where Vault for SolidWorks gave
none), under the repository's license: a 2 x 3 x 1 in block, its center of mass at (1, 1.5, -0.5) in, saved by
SolidWorks 2026 in its Default configuration. What SolidWorks' Mass Properties gives for each, in pounds and inches
(products of inertia in its positive tensor notation, so Ixy at the origin is Lxy plus the mass times x and y):

| File | Material | Density (lb/in³) | Mass (lb) | Px, Py, Pz (lb·in²) | Ixx, Iyy, Izz at the origin (lb·in²) |
|---|---|---|---|---|---|
| `Block-6061.SLDPRT` | 6061-T6 (SS), from SolidWorks Materials | 0.10 | 0.59 | 0.24, 0.49, 0.63 | 1.95, 0.98, 2.54 |
| `Block-PTFE.SLDPRT` | PTFE (general), from SolidWorks Materials | 0.08 | 0.50 | 0.21, 0.42, 0.54 | 1.68, 0.84, 2.18 |
| `Block-two-materials.SLDPRT` | two bodies, PTFE (general) and 6061-T6 (SS): surface area 28 in², center of mass x 0.96 in | varies | 0.54 | 0.23, 0.45, 0.59 | 1.81, 0.87, 2.32 |
| `Block-mass-override.SLDPRT` | 6061-T6 (SS), its mass overridden | 0.12 | 0.75 | 0.31, 0.63, 0.81 | 2.50, 1.25, 3.25 |
| `Block-custom-material.SLDPRT` | defined in the part, unnamed (1,000,000 kg/m³) | 36.13 | 216.76 | 90.32, 180.64, 234.83 | 722.55, 361.27, 939.31 |

Each has volume 6.00 in³ and, but for the two-material block, surface area 22.00 in². Each file keeps its density as
SolidWorks' `moDensityParameter_c` (kg/m³) in `Contents/Config-0`, but for the two-material block, which keeps 1000
there and names each body's material (`SOLIDWORKS Materials|<name>|<id>`).
