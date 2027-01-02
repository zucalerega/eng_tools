namespace Vault.Client.Machining;

/// <summary>A spot on a face to try cutters at: where, and which way is out of the part there.</summary>
internal readonly struct Spot
{
    public Spot(Vec at, Vec normal) => (At, Normal) = (at, normal);

    public Vec At { get; }

    public Vec Normal { get; }
}

/// <summary>A spot on an edge: where, along which way the edge runs, and each face's way out there.</summary>
internal readonly struct EdgeSpot
{
    public EdgeSpot(Vec at, Vec along, Vec normalA, Vec normalB) => (At, Along, NormalA, NormalB) = (at, along, normalA, normalB);

    public Vec At { get; }

    public Vec Along { get; }

    public Vec NormalA { get; }

    public Vec NormalB { get; }
}

/// <summary>How two faces meet at an edge.</summary>
internal sealed class EdgeReading
{
    public EdgeReading(PartEdge edge, IReadOnlyList<EdgeSpot> spots, bool smooth, bool inside, double air) =>
        (Edge, Spots, Smooth, Inside, Air) = (edge, spots, smooth, inside, air);

    public PartEdge Edge { get; }

    public IReadOnlyList<EdgeSpot> Spots { get; }

    /// <summary>One face runs into the other, as into a fillet.</summary>
    public bool Smooth { get; }

    /// <summary>An inside corner: the part is on more than half of the way around it.</summary>
    public bool Inside { get; }

    /// <summary>How much of the way around the edge is outside the part, in radians: a quarter turn, in a pocket's corner.</summary>
    public double Air { get; }

    public int Other(int face) => Edge.FaceA == face ? Edge.FaceB : Edge.FaceA;
}

/// <summary>Cylinders on one axis with one radius, all hollow or all solid: a hole, or a shaft, however it's cut up.</summary>
internal sealed class Round
{
    public Round(Vec on, Vec axis, double radius, bool hollow) => (On, Axis, Radius, Hollow) = (on, axis, radius, hollow);

    public Vec On { get; }

    public Vec Axis { get; }

    public double Radius { get; }

    public bool Hollow { get; }

    public List<PartFace> Faces { get; } = new List<PartFace>();

    /// <summary>How far along its axis it starts and ends, from <see cref="On"/>.</summary>
    public double Low { get; set; } = double.MaxValue;

    public double High { get; set; } = double.MinValue;

    public double Length => High - Low;

    /// <summary>How much of the way around there is of it, from 0 to 1.</summary>
    public double Around { get; set; }

    /// <summary>All the way around, or near enough to be drilled or turned: a hole a slot breaks into still is one.</summary>
    public bool Whole => Around > 0.7;

    public double Diameter => 2 * Radius;
}

/// <summary>
/// What the planner knows of a part's shape: spots all over its faces and inside corners to try cutters at, how its
/// faces meet, its holes and rounds, and its directions.
/// </summary>
internal sealed class PartReading
{
    public const int MostSpots = 64; // one bit each

    private const int FewestSpots = 8;
    private const double SpotArea = 25; // a spot for each 5 mm square, between those two
    private const double SmoothCosine = 0.985; // 10 degrees

    public PartReading(PartShape shape)
    {
        Shape = shape;
        Solid = new Solid(shape);
        (Low, High) = Extent(shape);
        // A curve drawn with flat triangles is off by a little, more on a coarse display. Spots stand off the face by
        // more than that, so a hole's own wall, drawn elsewhere along it, isn't in the way.
        var sag = shape.Faces.Max(face => MostSag(face));
        Skin = Math.Min(0.5, 0.05 + (2 * sag));
        Spots = shape.Faces.Select(SpotsOn).ToList();
        Edges = shape.Edges.Select(Read).Where(edge => edge != null).Select(edge => edge!).ToList();
        FaceEdges = shape.Faces.Select(_ => new List<EdgeReading>()).ToList();
        foreach (var edge in Edges)
        {
            FaceEdges[edge.Edge.FaceA].Add(edge);
            if (edge.Edge.FaceB != edge.Edge.FaceA)
            {
                FaceEdges[edge.Edge.FaceB].Add(edge);
            }
        }
        Rounds = FindRounds();
        _roundOf = Rounds.SelectMany(round => round.Faces.Select(face => (face, round))).ToDictionary(of => of.face.Index, of => of.round);
        Frame = FindFrame();
    }

    public PartShape Shape { get; }

    public Solid Solid { get; }

    public Vec Low { get; }

    public Vec High { get; }

    public Vec Center => (Low + High) * 0.5;

    /// <summary>How far off a face its spots are tried from, in millimeters.</summary>
    public double Skin { get; }

    /// <summary>Each face's spots.</summary>
    public IReadOnlyList<Spot[]> Spots { get; }

    public IReadOnlyList<EdgeReading> Edges { get; }

    /// <summary>Each face's edges.</summary>
    public IReadOnlyList<List<EdgeReading>> FaceEdges { get; }

    public IReadOnlyList<Round> Rounds { get; }

    /// <summary>The part's own three directions, square to each other: the first is its flattest side's, or its axis.</summary>
    public (Vec X, Vec Y, Vec Z) Frame { get; }

    /// <summary>The hole or shaft a face is of, if it's a cylinder.</summary>
    public Round? RoundOf(PartFace face) => _roundOf.TryGetValue(face.Index, out var round) ? round : null;

    private readonly Dictionary<int, Round> _roundOf;

    /// <summary>How far the part goes in a direction: from, and to, measured from the part's origin.</summary>
    public (double From, double To) Along(Vec direction)
    {
        if (!_extents.TryGetValue(direction, out var extent))
        {
            var (from, to) = (double.MaxValue, double.MinValue);
            foreach (var corner in Shape.Faces.SelectMany(face => face.Corners()))
            {
                var at = corner.Dot(direction);
                (from, to) = (Math.Min(from, at), Math.Max(to, at));
            }
            _extents[direction] = extent = (from, to);
        }
        return extent;
    }

    private readonly Dictionary<Vec, (double, double)> _extents = new Dictionary<Vec, (double, double)>();

    public double Size(Vec direction) => Along(direction) is var (from, to) ? to - from : 0;

    /// <summary>The shaft the whole part is inside of, for one that's round; null for one that isn't.</summary>
    public Round? Shaft => Rounds.FirstOrDefault(round => !round.Hollow && round.Whole && round.Radius > Reach(round.On, round.Axis) - 0.02);

    /// <summary>The largest radius the part reaches from an axis.</summary>
    public double Reach(Vec on, Vec axis) => Shape.Faces.SelectMany(face => face.Corners()).Max(corner => (corner - on).Across(axis).Length);

    /// <summary>Whether a flat face is on the outside with all the part behind it, so a straight cut right across leaves it.</summary>
    public bool Outermost(PartFace face) =>
        face.Kind == SurfaceKind.Plane && Along(face.Normal).To - face.Corners().First().Dot(face.Normal) < 0.02;

    /// <summary>Whether a curved face is hollow: its surface curves away from the part, as a hole's or an inside fillet's does.</summary>
    public bool Hollow(PartFace face) => face.Kind switch
    {
        SurfaceKind.Cylinder or SurfaceKind.Cone => Spots[face.Index] is { Length: > 0 } spots
            && spots.Sum(spot => (spot.At - face.Origin).Across(face.Axis).Unit().Dot(spot.Normal)) < 0,
        SurfaceKind.Sphere => Spots[face.Index].Sum(spot => (spot.At - face.Origin).Unit().Dot(spot.Normal)) < 0,
        SurfaceKind.Torus => Spots[face.Index].Sum(spot => (spot.At - TubeCenter(face, spot.At)).Unit().Dot(spot.Normal)) < 0,
        _ => false,
    };

    /// <summary>Across a narrow face: its area over its longest edge. A chamfer's width.</summary>
    public double Width(PartFace face)
    {
        var longest = FaceEdges[face.Index].Select(edge => edge.Edge.Length).DefaultIfEmpty(0).Max();
        return longest > 0 ? face.Area / longest : double.PositiveInfinity;
    }

    /// <summary>The groups of faces that touch each other: one, or the part's outside and each closed hollow inside it.</summary>
    public IReadOnlyList<List<PartFace>> Shells()
    {
        var shell = Enumerable.Repeat(-1, Shape.Faces.Count).ToArray();
        var shells = new List<List<PartFace>>();
        foreach (var start in Shape.Faces)
        {
            if (shell[start.Index] >= 0)
            {
                continue;
            }
            var faces = new List<PartFace>();
            var pending = new Stack<int>();
            pending.Push(start.Index);
            shell[start.Index] = shells.Count;
            while (pending.Count > 0)
            {
                var face = pending.Pop();
                faces.Add(Shape.Faces[face]);
                foreach (var next in FaceEdges[face].Select(edge => edge.Other(face)).Where(next => shell[next] < 0))
                {
                    shell[next] = shells.Count;
                    pending.Push(next);
                }
            }
            shells.Add(faces);
        }
        return shells;
    }

    /// <summary>What faces close in, in cubic millimeters: below nothing for a hollow's, whose faces look into it.</summary>
    public static double Volume(IEnumerable<PartFace> faces)
    {
        var volume = 0.0;
        foreach (var face in faces)
        {
            for (var i = 0; i < face.Count; i++)
            {
                var (a, b, c) = face.Triangle(i);
                volume += a.Dot(b.Cross(c)) / 6;
            }
        }
        return volume;
    }

    private static Vec TubeCenter(PartFace torus, Vec at) => torus.Origin + ((at - torus.Origin).Across(torus.Axis).Unit() * torus.Radius);

    private static (Vec, Vec) Extent(PartShape shape)
    {
        double x0 = double.MaxValue, y0 = double.MaxValue, z0 = double.MaxValue;
        double x1 = double.MinValue, y1 = double.MinValue, z1 = double.MinValue;
        foreach (var corner in shape.Faces.SelectMany(face => face.Corners()))
        {
            (x0, y0, z0) = (Math.Min(x0, corner.X), Math.Min(y0, corner.Y), Math.Min(z0, corner.Z));
            (x1, y1, z1) = (Math.Max(x1, corner.X), Math.Max(y1, corner.Y), Math.Max(z1, corner.Z));
        }
        return (new Vec(x0, y0, z0), new Vec(x1, y1, z1));
    }

    private static double MostSag(PartFace face)
    {
        var most = 0.0;
        if (face.Kind is SurfaceKind.Plane or SurfaceKind.Cone or SurfaceKind.Other)
        {
            return most;
        }
        for (var i = 0; i < face.Count; i++)
        {
            var (a, b, c) = face.Triangle(i);
            most = Math.Max(most, Math.Max(face.Sag((a + b) * 0.5), Math.Max(face.Sag((b + c) * 0.5), face.Sag((c + a) * 0.5))));
        }
        return most;
    }

    // Spots spread evenly over a face, the same ones every time: each an equal share of its area along its triangles,
    // and inside each triangle where Halton's sequence says.
    private static Spot[] SpotsOn(PartFace face)
    {
        if (face.Count == 0 || face.Area <= 0)
        {
            return Array.Empty<Spot>();
        }
        var count = Math.Max(FewestSpots, Math.Min(MostSpots, (int)Math.Ceiling(face.Area / SpotArea)));
        var spots = new Spot[count];
        var (triangle, before) = (0, 0.0);
        var (a, b, c) = face.Triangle(0);
        var area = (b - a).Cross(c - a).Length / 2;
        for (var i = 0; i < count; i++)
        {
            var target = (i + 0.5) / count * face.Area;
            while (before + area < target && triangle < face.Count - 1)
            {
                before += area;
                (a, b, c) = face.Triangle(++triangle);
                area = (b - a).Cross(c - a).Length / 2;
            }
            // Kept off the triangle's own sides, which may be the face's.
            var (u, v) = (0.02 + (0.96 * Halton(i + 1, 2)), 0.02 + (0.96 * Halton(i + 1, 3)));
            if (u + v > 1)
            {
                (u, v) = (1 - u, 1 - v);
            }
            var at = a + ((b - a) * u) + ((c - a) * v);
            spots[i] = new Spot(at, face.NormalAt(at, (b - a).Cross(c - a).Unit()));
        }
        return spots;
    }

    private static double Halton(int index, int by)
    {
        var (result, share) = (0.0, 1.0);
        while (index > 0)
        {
            share /= by;
            result += share * (index % by);
            index /= by;
        }
        return result;
    }

    // How two faces meet, from a few spots along their edge; null for an edge with no length.
    private EdgeReading? Read(PartEdge edge)
    {
        var (faceA, faceB) = (Shape.Faces[edge.FaceA], Shape.Faces[edge.FaceB]);
        var spots = new List<EdgeSpot>();
        var (inside, smooth, air) = (0.0, 0, 0.0);
        var segments = edge.Points.Count - 1;
        var step = Math.Max(1, segments / 5.0);
        for (var at = step / 2; at < segments && faceA.Count > 0 && faceB.Count > 0; at += step)
        {
            var (from, to) = (edge.Points[(int)at], edge.Points[(int)at + 1]);
            var along = (to - from).Unit();
            if (along.Length < 0.5)
            {
                continue;
            }
            var point = (from + to) * 0.5;
            var (normalA, intoA) = Beside(faceA, point, along);
            var (normalB, intoB) = Beside(faceB, point, along);
            spots.Add(new EdgeSpot(point, along, normalA, normalB));
            smooth += normalA.Dot(normalB) > SmoothCosine ? 1 : 0;
            var rises = intoA.Dot(normalB) + intoB.Dot(normalA);
            inside += rises;
            var between = Math.Acos(Math.Max(-1, Math.Min(1, intoA.Dot(intoB))));
            air += rises > 0 ? between : (2 * Math.PI) - between;
        }
        return spots.Count == 0 ? null : new EdgeReading(edge, spots, 2 * smooth > spots.Count, inside > 0, air / spots.Count);
    }

    // At a point on a face's edge: the face's way out, and the way into the face, square to the edge.
    private (Vec Normal, Vec Into) Beside(PartFace face, Vec point, Vec along)
    {
        var (a, b, c) = Solid.Nearest(face.Index, point);
        var normal = face.NormalAt(point, (b - a).Cross(c - a).Unit());
        return (normal, (((a + b + c) * (1 / 3.0)) - point).Across(along).Across(normal).Unit());
    }

    private List<Round> FindRounds()
    {
        const int Shares = 36;
        var rounds = new List<Round>();
        foreach (var face in Shape.Faces.Where(face => face.Kind == SurfaceKind.Cylinder && Spots[face.Index].Length > 0))
        {
            var hollow = Hollow(face);
            var round = rounds.FirstOrDefault(r => r.Hollow == hollow
                && Math.Abs(r.Radius - face.Radius) < 0.002 * (1 + face.Radius)
                && r.Axis.Parallel(face.Axis)
                && (face.Origin - r.On).Across(r.Axis).Length < 0.02);
            if (round == null)
            {
                rounds.Add(round = new Round(face.Origin, face.Axis, face.Radius, hollow));
            }
            round.Faces.Add(face);
        }
        foreach (var round in rounds)
        {
            var (x, around) = (round.Axis.AnyAcross(), new bool[Shares]);
            var y = round.Axis.Cross(x);
            foreach (var face in round.Faces)
            {
                foreach (var corner in face.Corners())
                {
                    var at = (corner - round.On).Dot(round.Axis);
                    (round.Low, round.High) = (Math.Min(round.Low, at), Math.Max(round.High, at));
                }
                // Each triangle covers from its first corner around to its last.
                for (var i = 0; i < face.Count; i++)
                {
                    var (a, b, c) = face.Triangle(i);
                    double Turn(Vec point) => Math.Atan2((point - round.On).Dot(y), (point - round.On).Dot(x));
                    var middle = Turn((a + b + c) * (1 / 3.0));
                    double From(Vec point) => Math.IEEERemainder(Turn(point) - middle, 2 * Math.PI);
                    var (least, most) = (Math.Min(From(a), Math.Min(From(b), From(c))), Math.Max(From(a), Math.Max(From(b), From(c))));
                    for (var turn = Math.Ceiling(((middle + least) / (2 * Math.PI) * Shares) - 0.5); turn + 0.5 <= (middle + most) / (2 * Math.PI) * Shares; turn++)
                    {
                        around[(((int)turn % Shares) + Shares) % Shares] = true;
                    }
                }
            }
            round.Around = around.Count(share => share) / (double)Shares;
        }
        return rounds;
    }

    private (Vec, Vec, Vec) FindFrame()
    {
        // The way the most of the part faces, either side; a shaft's axis counts for its round.
        var ways = new List<(Vec Way, double Area)>();
        void Count(Vec way, double area)
        {
            var i = ways.FindIndex(w => w.Way.Parallel(way));
            if (i < 0)
            {
                ways.Add((way, area));
            }
            else
            {
                ways[i] = (ways[i].Way, ways[i].Area + area);
            }
        }
        foreach (var face in Shape.Faces)
        {
            if (face.Kind == SurfaceKind.Plane)
            {
                Count(face.Normal, face.Area);
            }
            else if (face.Kind is SurfaceKind.Cylinder or SurfaceKind.Cone or SurfaceKind.Torus)
            {
                Count(face.Axis, face.Area);
            }
        }
        // The part's own directions first, where it's a draw.
        foreach (var way in new[] { new Vec(0, 0, 1), new Vec(0, 1, 0), new Vec(1, 0, 0) })
        {
            Count(way, 1e-3);
        }
        var z = Upright(ways.OrderByDescending(w => w.Area).First().Way);
        var across = ways.Where(w => Math.Abs(w.Way.Dot(z)) < 0.01).OrderByDescending(w => w.Area).Select(w => w.Way).FirstOrDefault();
        var x = across.Length > 0.5 ? Upright(across.Across(z).Unit()) : z.AnyAcross();
        return (x, z.Cross(x), z);
    }

    // The way a direction goes, up rather than down.
    private static Vec Upright(Vec way) => way.X + way.Y + way.Z < 0 ? -way : way;
}
