namespace Vault.Client.Machining;

/// <summary>What makes a face: what the stock already has, a machine, or a file.</summary>
internal enum Job
{
    Stock,
    Waterjet,
    Turn,
    Square,
    Mill,
    Saw,
    Hand,
}

/// <summary>
/// Why a way of cutting doesn't do for a spot, from the furthest from working to the nearest: of all the ways tried, the
/// nearest is the one worth telling people about.
/// </summary>
internal enum Obstacle
{
    None,
    Shape, // not a shape this cuts, from here
    Blocked, // the part itself is in the way
    Sharp, // a round cutter can't cut a sharp inside corner it stands in
    Sculpted, // a surface that curves both ways
    Curved, // a curved wall
    Tight, // no cutter is small enough
    Deep, // the cutter that fits isn't long enough
    Large, // the part doesn't fit in the machine
}

/// <summary>The ends of a turned part a tool gets at a face from.</summary>
[Flags]
internal enum Reached
{
    Nowhere = 0,
    Outside = 1,
    HighEnd = 2,
    LowEnd = 4,
}

/// <summary>One way of cutting: a machine, with the part held one way, and which spots of the part it can cut.</summary>
internal sealed class Setup
{
    public Setup(Job job, Vec way, Vec on, double cost, int elements)
    {
        (Job, Way, On, Cost) = (job, way, on, cost);
        Cuts = new ulong[elements];
        From = new Reached[elements];
    }

    public Job Job { get; }

    /// <summary>Which way the cutter comes from; on the lathe, the axis; on the waterjet, through the plate.</summary>
    public Vec Way { get; }

    /// <summary>A point on the lathe's axis.</summary>
    public Vec On { get; }

    public double Cost { get; }

    /// <summary>For each face, then each inside corner, a bit for each of its spots this can cut.</summary>
    public ulong[] Cuts { get; }

    /// <summary>On the lathe, where a tool gets at each face from.</summary>
    public Reached[] From { get; }

    public bool Any => Cuts.Any(spots => spots != 0);
}

/// <summary>
/// What each of the shop's machines can cut of a part, one way of holding it at a time. Each spot on each face is tried
/// with straight lines through the part: the cutter has to get to it without going through what's to be left, and be
/// small enough to fit and stout enough to reach. Inside corners are tried as well as faces, since a round cutter
/// leaves its radius in one. The nearest any way came is kept for each spot, to say what's wrong when none does.
/// </summary>
internal sealed class Capability
{
    public const double Inch = 25.4;

    private const double Square = 0.012; // about 0.7 degrees off square, or off flat
    private const double Fine = 3.2; // an edge break or chamfer this small is as well done with a file
    private const double SmallestCornerRadius = 0.25; // of a bull-nose end mill
    private const double NarrowestGroove = 0.5;
    private const int RingSteps = 24;

    // Cutters that come to a point: the angle from their axis to their side. Countersinks, drills, and chamfer mills.
    private static readonly double[] PointAngles = { 30, 41, 45, 50, 55, 59, 60, 65, 67.5, 70 };

    // Tapered end mills, for walls with draft: the same angle.
    private static readonly double[] TaperAngles = { 0.5, 1, 1.5, 2, 3, 5, 7, 10 };

    private readonly PartReading _part;
    private readonly Shop _shop;
    private readonly Obstacle[][] _nearest;

    public Capability(PartReading part, Shop shop)
    {
        (_part, _shop) = (part, shop);
        // A modeled thread's faces are the tap's or the die's to cut, corners and all.
        Corners = part.Edges.Where(edge => edge.Inside && !edge.Smooth && edge.Air < 170 * Math.PI / 180
            && !ModeledThread(Face(edge.Edge.FaceA)) && !ModeledThread(Face(edge.Edge.FaceB))).ToList();
        Elements = part.Shape.Faces.Count + Corners.Count;
        Whole = part.Spots.Select(spots => Bits(spots.Length)).Concat(Corners.Select(corner => Bits(corner.Spots.Count))).ToArray();
        _nearest = part.Spots.Select(spots => new Obstacle[spots.Length]).Concat(Corners.Select(corner => new Obstacle[corner.Spots.Count])).ToArray();
    }

    /// <summary>The sharp inside corners, which count as elements after the faces.</summary>
    public IReadOnlyList<EdgeReading> Corners { get; }

    /// <summary>How many faces and corners there are to make.</summary>
    public int Elements { get; }

    /// <summary>For each face and corner, a bit for each of its spots.</summary>
    public ulong[] Whole { get; }

    private int Faces => _part.Shape.Faces.Count;

    /// <summary>Whether these spots are all of a face or corner's; one of many may be missed, at the very edge of another face.</summary>
    public bool Done(int element, ulong spots)
    {
        var missed = Ones(Whole[element] & ~spots);
        return missed == 0 || (missed == 1 && Ones(Whole[element]) >= 20);
    }

    /// <summary>What kept every way tried from cutting what's left of a face or corner: the nearest any of them came.</summary>
    public Obstacle WhyNot(int element, ulong spots) =>
        _nearest[element].Where((_, i) => (spots & (1UL << i)) == 0).Append(Obstacle.Shape).Max();

    /// <summary>Whether a face is a thread's own helix, which a model has when its thread isn't only a cosmetic one.</summary>
    public static bool ModeledThread(PartFace face) => face is { Thread: not null, Kind: SurfaceKind.Other };

    /// <summary>The tapered end mill, in degrees a side, that leaves a wall leaning back like this one; null where none does.</summary>
    public static double? Taper(PartFace face, Vec way)
    {
        var leans = face.Kind switch
        {
            SurfaceKind.Plane => Math.Asin(Math.Max(-1, Math.Min(1, face.Normal.Dot(way)))),
            SurfaceKind.Cone when face.Axis.Parallel(way) => face.HalfAngle,
            _ => 0,
        } * 180 / Math.PI;
        return TaperAngles.Where(taper => Math.Abs(leans - taper) < 0.15).Select(taper => (double?)taper).FirstOrDefault();
    }

    /// <summary>The narrowest a cone gets, across, in millimeters.</summary>
    public static double Narrowest(PartFace cone) => 2 * cone.Corners().Min(corner => (corner - cone.Origin).Across(cone.Axis).Length);

    public static int Ones(ulong bits)
    {
        var count = 0;
        for (; bits != 0; bits &= bits - 1)
        {
            count++;
        }
        return count;
    }

    // --- the ways of cutting ---------------------------------------------------------------------

    /// <summary>Everything the shop's machines can do with the part, each way that cuts anything.</summary>
    public List<Setup> Setups()
    {
        var setups = new List<Setup> { ByHand() };
        if (_shop.Has(Machines.Waterjet))
        {
            setups.AddRange(ThroughWays().Select(ThroughPlate));
        }
        if (_shop.Has(Machines.Lathe))
        {
            setups.AddRange(TurningAxes().Select(axis => OnLathe(axis.On, axis.Axis)));
        }
        if (_shop.Has(Machines.Mill))
        {
            setups.Add(SquaredUp());
            setups.AddRange(MillingWays().Select(OnMill));
        }
        if (_shop.Has(Machines.Bandsaw))
        {
            setups.Add(Sawn());
        }
        return setups.Where(setup => setup.Any).ToList();
    }

    /// <summary>Faces the stock has already: flat ones on its outside that face these ways, or a round bar's own.</summary>
    public ulong[] AsStock(IEnumerable<Vec> ways, Round? bar = null)
    {
        var has = new ulong[Elements];
        var faces = _part.Shape.Faces.Where(face => ways.Any(way => face.Normal.Parallel(way)) && _part.Outermost(face));
        foreach (var face in bar == null ? faces : faces.Concat(bar.Faces))
        {
            has[face.Index] = Whole[face.Index];
        }
        return has;
    }

    // The ways through a plate it could be cut from: square to its flat faces, or along its curved walls.
    private IEnumerable<Vec> ThroughWays() => Distinct(
        _part.Shape.Faces.Where(face => face.Kind == SurfaceKind.Plane).Select(face => (face.Normal, face.Area))
            .Concat(_part.Shape.Faces.Where(face => face.Kind == SurfaceKind.Cylinder).Select(face => (face.Axis, face.Area)))
            .Concat(new[] { (_part.Frame.X, 1e-3), (_part.Frame.Y, 1e-3), (_part.Frame.Z, 1e-3) }),
        eitherWay: true).Take(24);

    // Every way a cutter could come at the part: onto each flat face, along each hole, and the part's own six.
    private IEnumerable<Vec> MillingWays()
    {
        var ways = new List<(Vec, double)>();
        foreach (var face in _part.Shape.Faces)
        {
            if (face.Kind == SurfaceKind.Plane)
            {
                ways.Add((face.Normal, face.Area));
            }
            else if (face.Kind is SurfaceKind.Cylinder or SurfaceKind.Cone or SurfaceKind.Torus)
            {
                ways.Add((face.Axis, face.Area));
                ways.Add((-face.Axis, face.Area));
            }
            else if (_shop.CncMill && face.Normal.Length > 0.5)
            {
                ways.Add((face.Normal, face.Area * 0.1));
            }
        }
        foreach (var way in new[] { _part.Frame.Z, _part.Frame.X, _part.Frame.Y })
        {
            ways.Add((way, 1e-3));
            ways.Add((-way, 1e-3));
        }
        return Distinct(ways, eitherWay: false).Take(120);
    }

    // The axes the part could be turned about: those its round faces are on, and through its middle for facing a part
    // that isn't round in the four-jaw chuck, where there's no mill to do it.
    private IEnumerable<(Vec On, Vec Axis)> TurningAxes()
    {
        var axes = new List<(Vec On, Vec Axis, double Area)>();
        foreach (var face in _part.Shape.Faces.Where(face => face.Kind is SurfaceKind.Cylinder or SurfaceKind.Cone or SurfaceKind.Torus))
        {
            var i = axes.FindIndex(axis => axis.Axis.Parallel(face.Axis) && (face.Origin - axis.On).Across(axis.Axis).Length < 0.02);
            if (i < 0)
            {
                axes.Add((face.Origin, face.Axis.X + face.Axis.Y + face.Axis.Z < 0 ? -face.Axis : face.Axis, face.Area));
            }
            else
            {
                axes[i] = (axes[i].On, axes[i].Axis, axes[i].Area + face.Area);
            }
        }
        var found = axes.OrderByDescending(axis => axis.Area).Take(8).Select(axis => (axis.On, axis.Axis)).ToList();
        if (!_shop.Has(Machines.Mill))
        {
            found.AddRange(new[] { _part.Frame.Z, _part.Frame.X, _part.Frame.Y }
                .Where(way => !found.Any(axis => axis.Axis.Parallel(way)))
                .Select(way => (_part.Center, way)));
        }
        return found;
    }

    private static IEnumerable<Vec> Distinct(IEnumerable<(Vec Way, double Area)> ways, bool eitherWay)
    {
        var distinct = new List<(Vec Way, double Area)>();
        foreach (var (way, area) in ways.Where(way => way.Way.Length > 0.5))
        {
            var i = distinct.FindIndex(other => eitherWay ? other.Way.Parallel(way) : other.Way.Same(way));
            if (i < 0)
            {
                distinct.Add((way, area));
            }
            else
            {
                distinct[i] = (distinct[i].Way, distinct[i].Area + area);
            }
        }
        return distinct.OrderByDescending(way => way.Area).Select(way => way.Way);
    }

    // --- by hand ---------------------------------------------------------------------------------

    // Small outside edge breaks, with a file or a deburring tool, and threads, with a tap or a die.
    private Setup ByHand()
    {
        var setup = new Setup(Job.Hand, default, default, 0, Elements);
        foreach (var face in _part.Shape.Faces.Where(face => ModeledThread(face) || EdgeBreak(face, Fine)))
        {
            setup.Cuts[face.Index] = Whole[face.Index];
        }
        return setup;
    }

    /// <summary>Whether a face only takes the sharpness off an outside edge: a chamfer or a rounding, this wide at most.</summary>
    public bool EdgeBreak(PartFace face, double widest)
    {
        var edges = _part.FaceEdges[face.Index];
        if (edges.Count < 2 || (_part.Hollow(face) && face.Kind != SurfaceKind.Cone))
        {
            return false;
        }
        // Its long edges: the ones it lies between, not its ends.
        var longest = edges.Max(edge => edge.Edge.Length);
        var sides = edges.Where(edge => edge.Edge.Length > 0.45 * longest).ToList();
        return face.Kind switch
        {
            // Blunter than square at both sides, as a chamfer is and a thin rib's top isn't.
            SurfaceKind.Plane or SurfaceKind.Cone => _part.Width(face) <= widest * 1.5
                && sides.Count >= 2 && sides.All(edge => !edge.Inside && !edge.Smooth && edge.Air < 255 * Math.PI / 180),
            SurfaceKind.Cylinder => face.Radius <= widest && sides.Count(edge => edge.Smooth) >= 2,
            SurfaceKind.Torus => face.Minor <= widest && sides.Count(edge => edge.Smooth) >= 2,
            SurfaceKind.Sphere => face.Radius <= widest && edges.All(edge => edge.Smooth),
            _ => _part.Width(face) <= widest && sides.Count(edge => edge.Smooth) >= 2,
        };
    }

    // --- the waterjet ----------------------------------------------------------------------------

    // Everything the jet cuts, straight through a plate this way: walls with nothing of the part above or below them.
    private Setup ThroughPlate(Vec way)
    {
        var setup = new Setup(Job.Waterjet, way, default, 8, Elements);
        var sizes = Flat(way);
        var large = _part.Size(way) > _shop.WaterjetThickness * Inch
            || sizes.Long > _shop.WaterjetLength * Inch || sizes.Short > _shop.WaterjetWidth * Inch;
        foreach (var face in _part.Shape.Faces)
        {
            // A tapped hole wants its drill's size, which the jet doesn't hold.
            if (face.Thread != null && (_shop.Has(Machines.Mill) || _shop.Has(Machines.Lathe)))
            {
                continue;
            }
            Try(setup, face, large, Walls(face, way) ? spot =>
            {
                var from = Off(spot);
                return _part.Solid.Blocks(from, way) || _part.Solid.Blocks(from, -way) ? Obstacle.Blocked
                    : face.Kind == SurfaceKind.Cylinder && _part.Hollow(face) && face.Radius < 0.5 * _shop.WaterjetKerf * Inch ? Obstacle.Tight
                    : Obstacle.None;
            }
            : null);
        }
        TryCorners(setup, large, (corner, spot) =>
            Cut(setup, corner) ? Math.Abs(spot.Along.Dot(way)) > 1 - Square ? Obstacle.None : Obstacle.Sharp : Obstacle.Shape);
        return setup;
    }

    // --- the bandsaw -----------------------------------------------------------------------------

    // Straight cuts, and wide curves, that the blade gets to from outside: rough, so only for what nothing else cuts.
    private Setup Sawn()
    {
        var setup = new Setup(Job.Saw, default, default, 16, Elements);
        var ways = Distinct(_part.Shape.Faces.Where(face => face.Kind == SurfaceKind.Plane).Select(face => (face.Normal, face.Area))
            .Concat(new[] { (_part.Frame.X, 1.0), (_part.Frame.Y, 1.0), (_part.Frame.Z, 1.0) }), eitherWay: true).Take(24).ToList();
        foreach (var face in _part.Shape.Faces.Where(face => face.Kind is SurfaceKind.Plane or SurfaceKind.Cylinder))
        {
            if (face.Kind == SurfaceKind.Cylinder && (_part.RoundOf(face)!.Whole || face.Radius < _shop.BandsawRadius * Inch))
            {
                continue;
            }
            foreach (var blade in face.Kind == SurfaceKind.Cylinder ? new List<Vec> { face.Axis } : ways.Where(way => Walls(face, way)).ToList())
            {
                Try(setup, face, _part.Size(blade) > _shop.BandsawHeight * Inch || Flat(blade).Long > _shop.BandsawLength * Inch, spot => BladeGetsTo(spot, blade) ? Obstacle.None : Obstacle.Blocked);
            }
        }
        TryCorners(setup, large: false, (corner, _) => Cut(setup, corner) ? Obstacle.None : Obstacle.Shape);
        return setup;
    }

    // Whether a blade standing this way gets to a spot from outside the part, straight in along the cut or from in front.
    private bool BladeGetsTo(Spot spot, Vec blade)
    {
        bool Clear(Vec at) => !_part.Solid.Blocks(at, blade) && !_part.Solid.Blocks(at, -blade);
        var from = Off(spot);
        if (!Clear(from))
        {
            return false;
        }
        var across = (_part.High - _part.Low).Length;
        var side = spot.Normal.Cross(blade).Unit();
        return new[] { side, -side, spot.Normal }.Any(way => Enumerable.Range(1, 40).All(step => Clear(from + (way * (across * step / 40)))));
    }

    // --- the lathe -------------------------------------------------------------------------------

    private Setup OnLathe(Vec on, Vec axis)
    {
        var turned = _part.Shape.Faces.Where(face => Turned(face, on, axis)).ToList();
        if (!GoesAround(turned.Where(_part.Hollow), on, axis))
        {
            turned.RemoveAll(_part.Hollow);
        }
        var round = turned.Where(face => face.Kind != SurfaceKind.Plane).Sum(face => face.Area);
        var most = _part.Reach(on, axis);
        // Held in the three-jaw chuck by its round, or, for a part that isn't round, trued up in the four-jaw.
        var chucked = _part.Rounds.Any(r => !r.Hollow && r.Whole && OnAxis(r.On, r.Axis, on, axis) && r.Radius > 0.6 * most);
        var setup = new Setup(Job.Turn, axis, on, chucked ? 10 : 24, Elements);
        var large = 2 * most > _shop.LatheSwing * Inch || _part.Size(axis) > _shop.LatheLength * Inch;
        if (round <= 0 && _shop.Has(Machines.Mill))
        {
            return setup;
        }
        foreach (var face in turned)
        {
            var from = Reached.Outside | Reached.HighEnd | Reached.LowEnd;
            var curved = face.Kind is SurfaceKind.Sphere or SurfaceKind.Torus or SurfaceKind.Other && !_shop.CncLathe
                && (face.Kind == SurfaceKind.Other || Math.Max(face.Minor, face.Kind == SurfaceKind.Sphere ? face.Radius : 0) > _shop.LargestRounding * Inch);
            Try(setup, face, large, spot =>
            {
                var reached = TurningToolGetsTo(spot, on, axis);
                from &= reached == Reached.Nowhere ? from : reached;
                return reached == Reached.Nowhere ? Obstacle.Blocked : curved ? Obstacle.Curved : TurningToolFits(face, spot, on, axis, reached);
            });
            setup.From[face.Index] = from;
        }
        TryCorners(setup, large, (corner, _) => Cut(setup, corner) ? Obstacle.None : Obstacle.Shape);
        return setup;
    }

    // Whether hollow faces go at least half the way around an axis, as a bore does that something else cuts into. Less is
    // the round corner of a pocket: nobody bores one of those.
    private static bool GoesAround(IEnumerable<PartFace> faces, Vec on, Vec axis)
    {
        var x = axis.AnyAcross();
        var y = axis.Cross(x);
        var around = faces.SelectMany(face => face.Corners()).Select(corner => (corner - on).Across(axis)).Where(from => from.Length > 1e-3)
            .Select(from => Math.Atan2(from.Dot(y), from.Dot(x))).OrderBy(angle => angle).ToList();
        return around.Count > 1
            && around.Skip(1).Zip(around, (next, angle) => next - angle).Append(around[0] + (2 * Math.PI) - around[around.Count - 1]).Max() < Math.PI * 1.05;
    }

    private static bool OnAxis(Vec on, Vec axis, Vec lathe, Vec latheAxis) => axis.Parallel(latheAxis) && (on - lathe).Across(latheAxis).Length < 0.02;

    // Whether a face is what turning about an axis leaves: the same all the way around it.
    private bool Turned(PartFace face, Vec on, Vec axis) => face.Kind switch
    {
        SurfaceKind.Plane => face.Normal.Parallel(axis),
        SurfaceKind.Cylinder or SurfaceKind.Cone or SurfaceKind.Torus => OnAxis(face.Origin, face.Axis, on, axis),
        SurfaceKind.Sphere => (face.Origin - on).Across(axis).Length < 0.02,
        _ => _part.Spots[face.Index].All(spot =>
        {
            var from = (spot.At - on).Across(axis);
            return Math.Abs(spot.Normal.Dot(axis.Cross(from.Unit()))) < 0.03;
        }) && _part.Spots[face.Index].Any(spot => (spot.At - on).Across(axis).Length > 0.5 && spot.Normal.Across(axis).Length > 0.1),
    };

    // Where a turning tool gets to a spot from, all the way around, since the part turns under it: straight in from
    // outside, along a bore from either end, or, for a groove in a bore, along the middle and out.
    private Reached TurningToolGetsTo(Spot spot, Vec on, Vec axis)
    {
        var from = Off(spot);
        var middle = on + (axis * (from - on).Dot(axis));
        var radius = (from - middle).Length;
        var reached = Reached.Outside | Reached.HighEnd | Reached.LowEnd;
        var inward = true;
        for (var step = 0; step < RingSteps && (reached != Reached.Nowhere || inward); step++)
        {
            var at = from.Turned(on, axis, 2 * Math.PI * step / RingSteps);
            var outward = (at - middle).Unit();
            if ((reached & Reached.Outside) != 0 && _part.Solid.Blocks(at, outward.Length < 0.5 ? axis.AnyAcross() : outward))
            {
                reached &= ~Reached.Outside;
            }
            if ((reached & Reached.HighEnd) != 0 && _part.Solid.Blocks(at, axis))
            {
                reached &= ~Reached.HighEnd;
            }
            if ((reached & Reached.LowEnd) != 0 && _part.Solid.Blocks(at, -axis))
            {
                reached &= ~Reached.LowEnd;
            }
            inward = inward && radius > 1e-3 && !_part.Solid.Blocks(at, -outward, radius);
        }
        if (reached == Reached.Nowhere && inward)
        {
            // Out of the bore's middle: a hair off it, so the line doesn't run along where triangles meet.
            var hair = axis.AnyAcross() * 0.013;
            reached |= _part.Solid.Blocks(middle + hair, axis) ? Reached.Nowhere : Reached.HighEnd;
            reached |= _part.Solid.Blocks(middle + hair, -axis) ? Reached.Nowhere : Reached.LowEnd;
        }
        return reached;
    }

    private Obstacle TurningToolFits(PartFace face, Spot spot, Vec on, Vec axis, Reached reached)
    {
        if (face.Kind == SurfaceKind.Cylinder && _part.Hollow(face) && (reached & Reached.Outside) == 0)
        {
            var hole = _part.RoundOf(face)!;
            var through = (reached & (Reached.HighEnd | Reached.LowEnd)) == (Reached.HighEnd | Reached.LowEnd);
            return Hole(hole, through, _shop.SmallestBoring * Inch, _shop.BoringReach);
        }
        if (face.Kind == SurfaceKind.Plane && reached == Reached.Outside)
        {
            // A groove's side: the tool's no wider than the groove.
            var width = _part.Solid.First(Off(spot), spot.Normal).Distance + _part.Skin;
            var deep = _part.Reach(on, axis) - (spot.At - on).Across(axis).Length;
            return width < NarrowestGroove ? Obstacle.Tight : deep > 8 * width ? Obstacle.Deep : Obstacle.None;
        }
        return Obstacle.None;
    }

    // A round hole, drilled, or bored where no drill is that large: half from each end, where it's open at both.
    private Obstacle Hole(Round hole, bool through, double smallestBored, double boringReach)
    {
        var drilled = hole.Diameter <= _shop.LargestDrill * Inch * 1.001;
        return hole.Diameter < (drilled ? _shop.SmallestDrill * Inch : smallestBored) ? Obstacle.Tight
            : hole.Length > (through ? 2 : 1) * (drilled ? _shop.DrillReach : boringReach) * hole.Diameter ? Obstacle.Deep
            : Obstacle.None;
    }

    /// <summary>Whether a hole's deeper than a drill or a boring bar goes from one end, so it takes half from each.</summary>
    public bool FromBothEnds(Round hole) =>
        hole.Length > (hole.Diameter <= _shop.LargestDrill * Inch * 1.001 ? _shop.DrillReach : _shop.BoringReach) * hole.Diameter;

    // --- the mill --------------------------------------------------------------------------------

    // The block squared up in the vise, a side at a time: its flat outsides that face the part's own three ways.
    private Setup SquaredUp()
    {
        // A round part's ends are quicker faced in the lathe, where there is one.
        var setup = new Setup(Job.Square, _part.Frame.Z, default, _part.Shaft != null ? 14 : 9, Elements);
        var large = !OnTable(_part.Frame.Z) && !OnTable(_part.Frame.X) && !OnTable(_part.Frame.Y);
        foreach (var face in _part.Shape.Faces.Where(Squares))
        {
            Try(setup, face, large, _ => Obstacle.None);
        }
        return setup;
    }

    private bool Squares(PartFace face) => face.Kind == SurfaceKind.Plane
        && (face.Normal.Parallel(_part.Frame.X) || face.Normal.Parallel(_part.Frame.Y) || face.Normal.Parallel(_part.Frame.Z))
        && _part.Outermost(face);

    private bool OnTable(Vec up) => Flat(up) is var (longer, shorter)
        && longer <= _shop.MillLength * Inch && shorter <= _shop.MillWidth * Inch && _part.Size(up) <= _shop.MillHeight * Inch;

    // The part's length and width, seen from a way.
    private (double Long, double Short) Flat(Vec way)
    {
        var x = new[] { _part.Frame.X, _part.Frame.Y, _part.Frame.Z }.FirstOrDefault(axis => Math.Abs(axis.Dot(way)) < Square);
        x = x.Length > 0.5 ? x.Across(way).Unit() : way.AnyAcross();
        var (a, b) = (_part.Size(x), _part.Size(way.Cross(x)));
        return a >= b ? (a, b) : (b, a);
    }

    private Setup OnMill(Vec way)
    {
        // Held square is quick; tilted takes an angle plate or a tilting vise, and tilted two ways, both.
        var square = new[] { _part.Frame.X, _part.Frame.Y, _part.Frame.Z };
        var cost = square.Any(axis => axis.Parallel(way)) ? 10 : square.Any(axis => Math.Abs(axis.Dot(way)) < Square) ? 18 : 30;
        var setup = new Setup(Job.Mill, way, default, cost, Elements);
        var large = !OnTable(way);
        foreach (var face in _part.Shape.Faces)
        {
            Try(setup, face, large, Milling(face, way));
        }
        TryCorners(setup, large, (corner, spot) => Corner(corner, spot, way));
        return setup;
    }

    // How a cutter coming from a way would cut a face, to try at each of its spots; null where it's not a shape it cuts.
    private Func<Spot, Obstacle>? Milling(PartFace face, Vec way)
    {
        var spots = _part.Spots[face.Index];
        if (spots.Length == 0 || spots.All(spot => spot.Normal.Dot(way) < -Square))
        {
            return null;
        }
        Obstacle Seen(Spot spot) => spot.Normal.Dot(way) < -2 * Square ? Obstacle.Shape : Sees(spot, way) ? Obstacle.None : Obstacle.Blocked;
        Func<Spot, Obstacle> Only(Obstacle otherwise) => spot => Seen(spot) is var seen and not Obstacle.None ? seen : otherwise;
        // Any surface the spindle looks down on, a pass at a time, with a ball end mill that follows it.
        var sculpted = Only(_shop.CncMill ? Obstacle.None : Obstacle.Sculpted);
        var hollow = _part.Hollow(face);
        switch (face.Kind)
        {
            case SurfaceKind.Plane:
                var facing = face.Normal.Dot(way);
                if (facing > 1 - (Square * Square))
                {
                    return Seen;
                }
                if (facing < Square)
                {
                    // The block's own sides are squared up in the vise, a side at a time: held for a cut from above, the
                    // jaws are on them.
                    return Squares(face) ? null : spot => Wall(spot, way, _shop.LargestEndMill * Inch);
                }
                var angle = Math.Acos(facing) * 180 / Math.PI; // between the cutter's way in and the face's way out
                if (Taper(face, way) != null)
                {
                    return spot => Wall(spot, way, _shop.LargestEndMill * Inch);
                }
                return Pointed(90 - angle) && _part.Width(face) <= 0.5 * Inch ? Seen : _shop.CncMill ? Seen : null;
            case SurfaceKind.Cylinder when face.Axis.Parallel(way):
                return Around(face, way, hollow);
            case SurfaceKind.Cylinder when Math.Abs(face.Axis.Dot(way)) < Square:
                if (hollow)
                {
                    // A ball end mill, or a bull-nose one along the foot of a wall.
                    return face.Radius < SmallestCornerRadius ? Only(Obstacle.Tight)
                        : face.Radius <= _shop.LargestEndMill * Inch / 2 ? Seen : Only(_shop.CncMill ? Obstacle.None : Obstacle.Curved);
                }
                // A corner-rounding end mill along an edge.
                return EdgeBreak(face, _shop.LargestRounding * Inch) ? Seen : Only(_shop.CncMill ? Obstacle.None : Obstacle.Curved);
            case SurfaceKind.Cone when hollow && Taper(face, way) != null:
                // The corner between two walls with draft, or a hole with it: a tapered end mill takes its place there.
                return Narrowest(face) <= _shop.LargestEndMill * Inch * 1.001 || _shop.CncMill
                    ? spot => Wall(spot, way, Math.Min(Narrowest(face), _shop.LargestEndMill * Inch))
                    : Only(Obstacle.Curved);
            case SurfaceKind.Cone when face.Axis.Parallel(way):
                // A drill's point, a countersink, or, around a curve, a chamfer mill.
                var most = 2 * face.Corners().Max(corner => (corner - face.Origin).Across(face.Axis).Length);
                return Pointed(face.HalfAngle * 180 / Math.PI) && ((hollow && most <= _shop.LargestEndMill * Inch) || (_shop.RotaryTable && _part.Width(face) <= 0.5 * Inch))
                    ? Seen
                    : Only(_shop.CncMill ? Obstacle.None : Obstacle.Curved);
            case SurfaceKind.Torus when hollow && face.Axis.Parallel(way) && face.Radius + face.Minor <= _shop.LargestEndMill * Inch / 2:
            case SurfaceKind.Sphere when hollow && face.Radius <= _shop.LargestEndMill * Inch / 2:
                return (face.Kind == SurfaceKind.Torus ? face.Minor : face.Radius) < SmallestCornerRadius ? Only(Obstacle.Tight) : Seen;
            case SurfaceKind.Cone or SurfaceKind.Cylinder:
                return _shop.CncMill ? sculpted : null;
            default:
                return Walls(face, way)
                    ? spot => Wall(spot, way, _shop.LargestEndMill * Inch) is var wall and not Obstacle.None ? wall : _shop.CncMill ? Obstacle.None : Obstacle.Curved
                    : sculpted;
        }
    }

    // A cylinder that stands along the cutter: a hole, an inside corner's radius, a slot's end, or an outside curve.
    private Func<Spot, Obstacle> Around(PartFace face, Vec way, bool hollow)
    {
        var round = _part.RoundOf(face)!;
        var follows = _shop.CncMill || _shop.RotaryTable;
        if (hollow && round.Whole)
        {
            return spot => !Sees(spot, way) ? Obstacle.Blocked
                : !follows && round.Diameter > _shop.LargestBore * Inch ? Obstacle.Curved
                : Hole(round, Sees(spot, -way), 0, _shop.BoringReach);
        }
        if (!hollow)
        {
            return spot => Wall(spot, way, _shop.LargestEndMill * Inch) is var wall and not Obstacle.None ? wall : follows ? Obstacle.None : Obstacle.Curved;
        }
        return spot =>
        {
            // An end mill no larger than the radius takes its place in the corner; past that, a curve to follow, unless a
            // boring head can swing all the way around in the clear.
            var fits = Wall(spot, way, Math.Min(round.Diameter, _shop.LargestEndMill * Inch));
            return fits != Obstacle.None || follows || round.Diameter <= _shop.LargestEndMill * Inch * 1.001 ? fits
                : round.Diameter <= _shop.LargestBore * Inch && Swings(spot, round, way) ? Obstacle.None
                : Obstacle.Curved;
        };
    }

    private bool Swings(Spot spot, Round round, Vec way) => Enumerable.Range(0, RingSteps).All(step =>
        !_part.Solid.Blocks(Off(spot).Turned(round.On, round.Axis, 2 * Math.PI * step / RingSteps), way));

    // The side of an end mill along a wall: it gets there, it fits between the wall and what's across from it, and it's
    // stout enough for how far down the wall it goes.
    private Obstacle Wall(Spot spot, Vec way, double largest)
    {
        if (Math.Abs(spot.Normal.Dot(way)) > 0.2)
        {
            return Obstacle.Shape;
        }
        if (!Sees(spot, way))
        {
            return Obstacle.Blocked;
        }
        var from = Off(spot);
        var room = _part.Solid.First(from, spot.Normal).Distance + _part.Skin;
        var fits = Math.Min(largest, room);
        if (fits < _shop.SmallestEndMill * Inch * 0.98)
        {
            return Obstacle.Tight;
        }
        var down = _part.Solid.First(spot.At - (spot.Normal * _part.Skin), way) is { Leaving: true } top ? top.Distance : 0;
        if (down > _shop.EndMillReach * fits)
        {
            return Obstacle.Deep;
        }
        var needed = Math.Max(_shop.SmallestEndMill * Inch, down / _shop.EndMillReach);
        return _part.Solid.Blocks(spot.At + (spot.Normal * Math.Max(_part.Skin, 0.95 * needed)), way) ? Obstacle.Blocked : Obstacle.None;
    }

    // A sharp inside corner: cut by the end of an end mill as it runs along it, never by one standing in it.
    private Obstacle Corner(EdgeReading corner, EdgeSpot spot, Vec way)
    {
        if (Math.Abs(spot.Along.Dot(way)) > 1 - Square)
        {
            return Obstacle.Sharp;
        }
        if (Math.Abs(spot.Along.Dot(way)) > 2 * Square)
        {
            return Obstacle.Shape;
        }
        // The square corner of an end mill fits in where its side and its end are both clear of the two faces.
        var side = spot.Along.Cross(way);
        bool Clear(Vec to) => spot.NormalA.Dot(to) > -3 * Square && spot.NormalB.Dot(to) > -3 * Square;
        if (!Clear(way) || (!Clear(side) && !Clear(-side)))
        {
            return Obstacle.Shape;
        }
        var off = spot.At + ((spot.NormalA + spot.NormalB).Unit() * (2 * _part.Skin));
        return _part.Solid.Blocks(off, way) ? Obstacle.Blocked : Obstacle.None;
    }

    private static bool Pointed(double angle) => PointAngles.Any(point => Math.Abs(angle - point) < 1.1);

    // --- trying each spot ------------------------------------------------------------------------

    private PartFace Face(int index) => _part.Shape.Faces[index];

    private Vec Off(Spot spot) => spot.At + (spot.Normal * _part.Skin);

    private bool Sees(Spot spot, Vec way) => !_part.Solid.Blocks(Off(spot), way);

    // Whether a face stands along a way all over: what a straight cut that way leaves.
    private bool Walls(PartFace face, Vec way) => face.Kind switch
    {
        SurfaceKind.Plane => Math.Abs(face.Normal.Dot(way)) < Square,
        SurfaceKind.Cylinder => face.Axis.Parallel(way),
        SurfaceKind.Other => _part.Spots[face.Index].All(spot => Math.Abs(spot.Normal.Dot(way)) < 2 * Square),
        _ => false,
    };

    // Whether a setup cuts both of the faces at a corner.
    private bool Cut(Setup setup, EdgeReading corner) =>
        Done(corner.Edge.FaceA, setup.Cuts[corner.Edge.FaceA]) && Done(corner.Edge.FaceB, setup.Cuts[corner.Edge.FaceB]);

    private void Try(Setup setup, PartFace face, bool large, Func<Spot, Obstacle>? cut)
    {
        var spots = _part.Spots[face.Index];
        for (var i = 0; i < spots.Length; i++)
        {
            Keep(setup, face.Index, i, cut == null ? Obstacle.Shape : cut(spots[i]), large);
        }
    }

    private void TryCorners(Setup setup, bool large, Func<EdgeReading, EdgeSpot, Obstacle> cut)
    {
        for (var c = 0; c < Corners.Count; c++)
        {
            for (var i = 0; i < Corners[c].Spots.Count; i++)
            {
                Keep(setup, Faces + c, i, cut(Corners[c], Corners[c].Spots[i]), large);
            }
        }
    }

    private void Keep(Setup setup, int element, int spot, Obstacle obstacle, bool large)
    {
        obstacle = obstacle == Obstacle.None && large ? Obstacle.Large : obstacle;
        if (obstacle == Obstacle.None)
        {
            setup.Cuts[element] |= 1UL << spot;
        }
        else if (obstacle > _nearest[element][spot])
        {
            _nearest[element][spot] = obstacle;
        }
    }

    private static ulong Bits(int count) => count >= 64 ? ulong.MaxValue : (1UL << count) - 1;
}
