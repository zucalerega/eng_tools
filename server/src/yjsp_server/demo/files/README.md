# The demo's CAD

SparkFun's model of the SM-S4303R continuous-rotation servo (product 9347) is unchanged,
from [sparkfun/3D_Models](https://github.com/sparkfun/3D_Models/tree/master/products), © SparkFun Electronics, under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The demo's seed (`../seed.py`) checks them in as a
vendor's part, saying so, so Caliper's 3D view and an assembly's parts can be seen. They're copies of three of the
server's test files (`server/tests/fixtures/solidworks`), which their README describes.

- `Embout.SLDPRT`: the output spline.
- `Servomoteur.SLDPRT`: the servo's case.
- `9347.SLDASM`: the two together.

Four parts are made up for the demo, under the repository's license, each analyzed in Yansys (`../analyses`). Changing one
renumbers its faces, which its analysis names: `web/tests/yansys-examples.test.ts` says when they don't match.

- `Valve bracket.step`: a 60 mm wide bracket, 4 mm thick, with four 5.4 mm holes and a 20 mm port.
- `Regulator housing.step`: a cup 80 mm long, 50 mm across and 30 mm inside, its closed end 14 mm thick.
- `Fuel tank lid.step`: a disc 160 mm across and 12 mm thick, with eight 9 mm holes around a 110 mm recess.
- `Airbrake pushrod.step`: a rod 6 mm across and 220 mm long.

They're made with [build123d](https://github.com/gumyr/build123d):

```python
from build123d import *

# The valve's bracket: a base with four bolts, an upright the valve bolts to, and a fillet between.
with BuildPart() as bracket:
    with BuildSketch(Plane.XZ):
        with BuildLine():
            Polyline((0, 0), (50, 0), (50, 4), (4, 4), (4, 55), (0, 55), (0, 0))
        make_face()
    extrude(amount=-60)
    at = lambda e: e.center()
    inner = bracket.edges().filter_by(Axis.Y).filter_by(lambda e: abs(at(e).X - 4) < 0.01 and abs(at(e).Z - 4) < 0.01)
    fillet(inner, 5)
    with Locations(*[Location((x, y, 0)) for x in (20, 40) for y in (10, 50)]):
        Hole(2.7)
    with Locations(Location((0, 30, 35), (0, 90, 0))):
        Hole(10)
# The regulator's housing: a thick cup, open at its flange end.
with BuildPart() as housing:
    Cylinder(25, 80, align=(Align.CENTER, Align.CENTER, Align.MIN))
    with BuildSketch(Plane.XY):
        Circle(15)
    extrude(amount=66, mode=Mode.SUBTRACT)
    corner = housing.edges().filter_by(GeomType.CIRCLE).filter_by(lambda e: abs(e.center().Z - 66) < 0.01)
    fillet(corner, 5)
# The fuel tank's lid: eight bolts around it, and a shallow recess that the fuel's pressure is on.
with BuildPart() as lid:
    Cylinder(80, 12, align=(Align.CENTER, Align.CENTER, Align.MIN))
    with BuildSketch(Plane.XY):
        Circle(55)
    extrude(amount=1, mode=Mode.SUBTRACT)
    with PolarLocations(70, 8):
        Hole(4.5)
with BuildPart() as pushrod:
    Cylinder(3, 220, align=(Align.CENTER, Align.CENTER, Align.MIN))
for name, made in (
    ("Valve bracket", bracket),
    ("Regulator housing", housing),
    ("Fuel tank lid", lid),
    ("Airbrake pushrod", pushrod),
):
    made.part.label = name
    export_step(made.part, f"{name}.step")
```
