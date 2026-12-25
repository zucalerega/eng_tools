using Vault.Client.Machining;

namespace Vault.Client.Tests.Machining;

/// <summary>A closed outline in the plane, of straight lines and arcs, counterclockwise around what it holds.</summary>
internal sealed class Loop
{
    private const int ArcSteps = 12; // a quarter turn's, as a coarse display draws it

    private Loop(IReadOnlyList<Side> sides) => Sides = sides;

    public IReadOnlyList<Side> Sides { get; }

    /// <summary>One side: its points in order, and its arc's center and radius (0 for a straight one).</summary>
    public sealed record Side(IReadOnlyList<(double X, double Y)> Points, (double X, double Y) Center, double Radius)
    {
        public string Key { get; } = FormattableString.Invariant(
            $"{Points[0].X:0.0000},{Points[0].Y:0.0000}>{Points[^1].X:0.0000},{Points[^1].Y:0.0000}@{Center.X:0.0000},{Center.Y:0.0000},{Radius:0.0000}");
    }

    public static Loop Polygon(params (double X, double Y)[] corners) =>
        new Loop(corners.Select((corner, i) => new Side([corner, corners[(i + 1) % corners.Length]], default, 0)).ToList());

    public static Loop Rectangle(double x, double y, double width, double height, double radius = 0)
    {
        if (radius <= 0)
        {
            return Polygon((x, y), (x + width, y), (x + width, y + height), (x, y + height));
        }
        var (r, right, top) = (radius, x + width, y + height);
        var sides = new List<Side>();
        void Line(double x0, double y0, double x1, double y1)
        {
            if (Math.Abs(x1 - x0) + Math.Abs(y1 - y0) > 1e-9)
            {
                sides.Add(new Side([(x0, y0), (x1, y1)], default, 0));
            }
        }
        Line(x + r, y, right - r, y);
        sides.Add(Arc((right - r, y + r), r, -90, 0));
        Line(right, y + r, right, top - r);
        sides.Add(Arc((right - r, top - r), r, 0, 90));
        Line(right - r, top, x + r, top);
        sides.Add(Arc((x + r, top - r), r, 90, 180));
        Line(x, top - r, x, y + r);
        sides.Add(Arc((x + r, y + r), r, 180, 270));
        return new Loop(sides);
    }

    public static Loop Circle(double x, double y, double diameter) =>
        new Loop([Arc((x, y), diameter / 2, 0, 180), Arc((x, y), diameter / 2, 180, 360)]);

    private static Side Arc((double X, double Y) center, double radius, double from, double to)
    {
        var steps = Math.Max(2, (int)Math.Ceiling((to - from) / 90 * ArcSteps));
        return new Side(
            Enumerable.Range(0, steps + 1).Select(i => (from + ((to - from) * i / steps)) * Math.PI / 180)
                .Select(angle => (Math.Round(center.X + (radius * Math.Cos(angle)), 9), Math.Round(center.Y + (radius * Math.Sin(angle)), 9))).ToList(),
            center,
            radius);
    }

    public bool Holds(double x, double y)
    {
        var inside = false;
        foreach (var side in Sides)
        {
            for (var i = 1; i < side.Points.Count; i++)
            {
                var (a, b) = (side.Points[i - 1], side.Points[i]);
                if (a.Y > y != b.Y > y && x < a.X + ((y - a.Y) / (b.Y - a.Y) * (b.X - a.X)))
                {
                    inside = !inside;
                }
            }
        }
        return inside;
    }
}

/// <summary>A slice of a stacked solid: how tall it is, its outline, and the openings in it.</summary>
internal sealed record Slice(double Height, Loop Outline, params Loop[] Openings)
{
    public bool Holds(double x, double y) => Outline.Holds(x, y) && !Openings.Any(opening => opening.Holds(x, y));
}

/// <summary>
/// Solids for the planner's tests, with the faces, triangles, and edges SolidWorks would give: slices stacked up Z, for
/// anything cut from above or below, and outlines turned about Z. In millimeters.
/// </summary>
internal static class TestSolids
{
    public const double Inch = 25.4;

    /// <summary>Slices stacked from z = 0 up. A wall that goes on from one slice to the next is one face.</summary>
    public static PartShape Stack(IReadOnlyList<Slice> slices, string? material = "6061 Alloy", bool inches = true, Func<Vec, Vec>? place = null, string? thread = null, double threaded = 0)
    {
        var faces = new List<Building>();
        var edges = new List<(Building A, Building B, List<Vec> Points)>();
        var levels = new List<double> { 0 };
        foreach (var slice in slices)
        {
            levels.Add(levels[^1] + slice.Height);
        }

        // The walls: each side of each loop, through every slice in a row that has it.
        var walls = new Dictionary<(int Slice, string Side), Building>();
        for (var s = 0; s < slices.Count; s++)
        {
            foreach (var (loop, opening) in slices[s].Openings.Select(l => (l, true)).Prepend((slices[s].Outline, false)))
            {
                var sides = new List<(Loop.Side Side, Building Wall)>();
                foreach (var side in loop.Sides)
                {
                    var key = side.Key + (opening ? "in" : "out");
                    if (!walls.TryGetValue((s - 1, key), out var wall))
                    {
                        wall = new Building(side.Radius > 0 ? SurfaceKind.Cylinder : SurfaceKind.Plane, opening ? "Cut" : "Boss")
                        {
                            Origin = new Vec(side.Center.X, side.Center.Y, 0),
                            Axis = new Vec(0, 0, 1),
                            Radius = side.Radius,
                            Bottom = levels[s],
                            Thread = opening && Math.Abs((2 * side.Radius) - threaded) < 1e-6 ? thread : null,
                        };
                        faces.Add(wall);
                    }
                    walls[(s, key)] = wall;
                    wall.Top = levels[s + 1];
                    sides.Add((side, wall));
                    for (var i = 1; i < side.Points.Count; i++)
                    {
                        var (a, b) = opening ? (side.Points[i], side.Points[i - 1]) : (side.Points[i - 1], side.Points[i]);
                        wall.Quad(new Vec(a.X, a.Y, levels[s]), new Vec(b.X, b.Y, levels[s]), new Vec(b.X, b.Y, levels[s + 1]), new Vec(a.X, a.Y, levels[s + 1]));
                    }
                }
                for (var i = 0; i < sides.Count; i++)
                {
                    var ((side, wall), (_, next)) = (sides[i], sides[(i + 1) % sides.Count]);
                    var (x, y) = side.Points[^1];
                    edges.Add((wall, next, [new Vec(x, y, levels[s]), new Vec(x, y, levels[s + 1])]));
                }
            }
        }

        // The flats: at each level, where there's part on one side of it only.
        for (var level = 0; level < levels.Count; level++)
        {
            var (below, above) = (level > 0 ? slices[level - 1] : null, level < slices.Count ? slices[level] : null);
            Flats(faces, edges, walls, level, levels[level], below, above, up: true);
            Flats(faces, edges, walls, level, levels[level], below, above, up: false);
        }
        return Finish(faces, edges, material, inches, place);
    }

    /// <summary>A solid turned about Z: its outline's corners (radius, z), counterclockwise with the radius to the right.</summary>
    public static PartShape Turned(IReadOnlyList<(double Radius, double Z)> outline, string? material = "6061 Alloy", bool inches = true, Func<Vec, Vec>? place = null)
    {
        const int Steps = 48;
        var faces = new List<Building>();
        var edges = new List<(Building, Building, List<Vec>)>();
        Vec At((double Radius, double Z) corner, int step) => new Vec(
            corner.Radius * Math.Cos(2 * Math.PI * step / Steps), corner.Radius * Math.Sin(2 * Math.PI * step / Steps), corner.Z);
        var turned = new List<Building?>();
        for (var i = 0; i < outline.Count; i++)
        {
            var (a, b) = (outline[i], outline[(i + 1) % outline.Count]);
            if (a.Radius < 1e-9 && b.Radius < 1e-9)
            {
                turned.Add(null); // the axis itself
                continue;
            }
            var kind = Math.Abs(a.Radius - b.Radius) < 1e-9 ? SurfaceKind.Cylinder : Math.Abs(a.Z - b.Z) < 1e-9 ? SurfaceKind.Plane : SurfaceKind.Cone;
            var face = new Building(kind, "Revolve")
            {
                Axis = new Vec(0, 0, 1),
                Radius = kind == SurfaceKind.Cylinder ? a.Radius : 0,
                HalfAngle = kind == SurfaceKind.Cone ? Math.Atan(Math.Abs((a.Radius - b.Radius) / (a.Z - b.Z))) : 0,
            };
            for (var step = 0; step < Steps; step++)
            {
                face.Quad(At(a, step), At(a, step + 1), At(b, step + 1), At(b, step));
            }
            faces.Add(face);
            turned.Add(face);
        }
        for (var i = 0; i < outline.Count; i++)
        {
            var (before, after) = (turned[i], turned[(i + 1) % outline.Count]);
            var corner = outline[(i + 1) % outline.Count];
            if (before != null && after != null && corner.Radius > 1e-9)
            {
                edges.Add((before, after, Enumerable.Range(0, Steps + 1).Select(step => At(corner, step)).ToList()));
            }
        }
        return Finish(faces, edges, material, inches, place);
    }

    /// <summary>One solid with another's shape as a hollow closed up inside it.</summary>
    public static PartShape Hollowed(PartShape outside, PartShape inside)
    {
        var faces = outside.Faces.ToList();
        faces.AddRange(inside.Faces.Select(face =>
        {
            var turned = (double[])face.Triangles.Clone();
            for (var i = 0; i < turned.Length; i += 9)
            {
                for (var k = 0; k < 3; k++)
                {
                    (turned[i + 3 + k], turned[i + 6 + k]) = (turned[i + 6 + k], turned[i + 3 + k]);
                }
            }
            return new PartFace(face.Kind, turned, null, face.Origin, face.Axis, face.Radius, feature: "Shell");
        }));
        var first = outside.Faces.Count;
        return new PartShape("Part", faces, outside.Edges.Concat(inside.Edges.Select(edge => new PartEdge(edge.FaceA + first, edge.FaceB + first, edge.Points))).ToList(), "6061 Alloy");
    }

    /// <summary>
    /// A solid with walls that lean: one stack's at the bottom, and at the top another's of the same sides. For an opening
    /// with draft, stacks whose openings differ by it.
    /// </summary>
    public static PartShape Leaning(PartShape bottom, PartShape top, double degrees)
    {
        var height = bottom.Faces.SelectMany(face => face.Corners()).Max(corner => corner.Z);
        Vec Between(Vec low, Vec high) => low.Z > height - 1e-6 ? high : low;
        var faces = bottom.Faces.Zip(top.Faces, (low, high) =>
        {
            var leans = low.Feature == "Cut";
            var corners = leans ? low.Corners().Zip(high.Corners(), Between) : low.Corners().All(corner => corner.Z > height - 1e-6) ? high.Corners() : low.Corners();
            return new PartFace(
                leans && low.Kind == SurfaceKind.Cylinder ? SurfaceKind.Cone : low.Kind,
                corners.SelectMany(at => new[] { at.X, at.Y, at.Z }).ToArray(),
                null,
                low.Origin,
                low.Axis,
                low.Radius,
                halfAngle: leans && low.Kind == SurfaceKind.Cylinder ? Math.Abs(degrees) * Math.PI / 180 : 0,
                feature: low.Feature);
        }).ToList();
        var edges = bottom.Edges.Zip(top.Edges, (low, high) => new PartEdge(low.FaceA, low.FaceB, low.Points.Zip(high.Points, Between).ToList())).ToList();
        return new PartShape("Part", faces, edges, bottom.Material);
    }

    private static void Flats(
        List<Building> faces,
        List<(Building, Building, List<Vec>)> edges,
        Dictionary<(int Slice, string Side), Building> walls,
        int level,
        double z,
        Slice? below,
        Slice? above,
        bool up)
    {
        var (solid, open) = up ? (below, above) : (above, below);
        if (solid == null)
        {
            return;
        }
        bool Here(double x, double y) => solid.Holds(x, y) && open?.Holds(x, y) != true;
        // Strips between every corner's x: inside one, nothing crosses, so it's cut into pieces by the sides that pass.
        var sides = new[] { below, above }.Where(slice => slice != null).SelectMany(slice => slice!.Openings.Prepend(slice.Outline))
            .SelectMany(loop => loop.Sides).SelectMany(side => side.Points.Skip(1).Zip(side.Points, (b, a) => a.X <= b.X ? (A: a, B: b) : (A: b, B: a))).Distinct().ToList();
        var cuts = sides.SelectMany(side => new[] { side.A.X, side.B.X }).Distinct().OrderBy(x => x).ToList();
        var pieces = new List<(double X0, double X1, double Low0, double Low1, double High0, double High1)>();
        for (var i = 1; i < cuts.Count; i++)
        {
            var (x0, x1) = (cuts[i - 1], cuts[i]);
            if (x1 - x0 < 1e-7)
            {
                continue;
            }
            double On(((double X, double Y) A, (double X, double Y) B) side, double x) => side.A.Y + ((x - side.A.X) / (side.B.X - side.A.X) * (side.B.Y - side.A.Y));
            var passing = sides.Where(side => side.A.X <= x0 + 1e-9 && side.B.X >= x1 - 1e-9 && side.B.X - side.A.X > 1e-9)
                .Select(side => (At0: On(side, x0), At1: On(side, x1))).OrderBy(side => side.At0 + side.At1).ToList();
            for (var k = 1; k < passing.Count; k++)
            {
                var (low, high) = (passing[k - 1], passing[k]);
                if (high.At0 + high.At1 - low.At0 - low.At1 > 1e-7 && Here((x0 + x1) / 2, (low.At0 + low.At1 + high.At0 + high.At1) / 4))
                {
                    pieces.Add((x0, x1, low.At0, low.At1, high.At0, high.At1));
                }
            }
        }
        // Pieces side by side are one face; apart, they're two.
        var flat = new Building?[pieces.Count];
        var here = new List<(Building Face, List<int> Pieces)>();
        for (var start = 0; start < pieces.Count; start++)
        {
            if (flat[start] != null)
            {
                continue;
            }
            var face = new Building(SurfaceKind.Plane, up ? "Floor" : "Under") { Axis = new Vec(0, 0, up ? 1 : -1) };
            var (group, pending) = (new List<int>(), new Stack<int>([start]));
            flat[start] = face;
            while (pending.Count > 0)
            {
                var p = pending.Pop();
                group.Add(p);
                for (var q = 0; q < pieces.Count; q++)
                {
                    var (a, b) = pieces[p].X0 < pieces[q].X0 ? (pieces[p], pieces[q]) : (pieces[q], pieces[p]);
                    if (flat[q] == null && ((Math.Abs(a.X1 - b.X0) < 1e-7 && Math.Min(a.High1, b.High0) - Math.Max(a.Low1, b.Low0) > 1e-7)
                        || (Math.Abs(a.X0 - b.X0) < 1e-7 && (Math.Abs(a.High0 - b.Low0) + Math.Abs(a.High1 - b.Low1) < 1e-7 || Math.Abs(b.High0 - a.Low0) + Math.Abs(b.High1 - a.Low1) < 1e-7))))
                    {
                        flat[q] = face;
                        pending.Push(q);
                    }
                }
            }
            foreach (var p in group)
            {
                var (x0, x1, low0, low1, high0, high1) = pieces[p];
                var corners = new[] { new Vec(x0, low0, z), new Vec(x1, low1, z), new Vec(x1, high1, z), new Vec(x0, high0, z) };
                if (!up)
                {
                    Array.Reverse(corners);
                }
                face.Quad(corners[0], corners[1], corners[2], corners[3]);
            }
            faces.Add(face);
            here.Add((face, group));
        }
        // Where a wall starts or stops at this level, it meets the flat beside it.
        foreach (var slice in new[] { level - 1, level })
        {
            foreach (var ((_, key), wall) in walls.Where(wall => wall.Key.Slice == slice))
            {
                var loops = (slice < level ? below : above)!;
                var side = loops.Openings.Prepend(loops.Outline).SelectMany(loop => loop.Sides).First(s => key.StartsWith(s.Key, StringComparison.Ordinal));
                if (Math.Abs(slice < level ? wall.Top - z : wall.Bottom - z) > 1e-9)
                {
                    continue;
                }
                var ((ax, ay), (bx, by)) = (side.Points[0], side.Points[1]);
                var (mx, my) = ((ax + bx) / 2, (ay + by) / 2);
                var length = Math.Sqrt(((bx - ax) * (bx - ax)) + ((by - ay) * (by - ay)));
                var (ox, oy) = ((by - ay) / length * 1e-4, -(bx - ax) / length * 1e-4);
                foreach (var (x, y) in new[] { (mx + ox, my + oy), (mx - ox, my - oy) })
                {
                    var found = here.FirstOrDefault(f => f.Pieces.Any(p => pieces[p] is var piece && x > piece.X0 - 1e-9 && x < piece.X1 + 1e-9
                        && (x - piece.X0) / (piece.X1 - piece.X0) is var share
                        && y > piece.Low0 + (share * (piece.Low1 - piece.Low0)) - 1e-9 && y < piece.High0 + (share * (piece.High1 - piece.High0)) + 1e-9)).Face;
                    if (found != null)
                    {
                        edges.Add((wall, found, side.Points.Select(point => new Vec(point.X, point.Y, z)).ToList()));
                    }
                }
            }
        }
    }

    private static PartShape Finish(List<Building> faces, List<(Building A, Building B, List<Vec> Points)> edges, string? material, bool inches, Func<Vec, Vec>? place)
    {
        place ??= point => point;
        var origin = place(default);
        var made = faces.Select(face => new PartFace(
            face.Kind,
            face.Triangles.SelectMany(corner => place(corner) is var at ? new[] { at.X, at.Y, at.Z } : []).ToArray(),
            null,
            place(face.Origin),
            place(face.Axis) - origin,
            face.Radius,
            halfAngle: face.HalfAngle,
            feature: face.Feature,
            thread: face.Thread)).ToList();
        return new PartShape("Part", made, edges.Select(edge => new PartEdge(faces.IndexOf(edge.A), faces.IndexOf(edge.B), edge.Points.Select(place).ToList())).ToList(), material, inches);
    }

    private sealed class Building(SurfaceKind kind, string feature)
    {
        public SurfaceKind Kind { get; } = kind;

        public string Feature { get; } = feature;

        public List<Vec> Triangles { get; } = new List<Vec>();

        public Vec Origin { get; init; }

        public Vec Axis { get; init; }

        public double Radius { get; init; }

        public double HalfAngle { get; init; }

        public string? Thread { get; init; }

        public double Bottom { get; init; }

        public double Top { get; set; }

        public void Quad(Vec a, Vec b, Vec c, Vec d)
        {
            Triangle(a, b, c);
            Triangle(a, c, d);
        }

        private void Triangle(Vec a, Vec b, Vec c)
        {
            if ((b - a).Cross(c - a).Length > 1e-9)
            {
                Triangles.AddRange([a, b, c]);
            }
        }
    }
}
