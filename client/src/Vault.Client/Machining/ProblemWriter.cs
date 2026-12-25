namespace Vault.Client.Machining;

/// <summary>
/// Says what about a part's shape the shop can't make: each face or corner no way of cutting gets to, with those like it
/// in the same feature, why, and what would change it: the shape, or a machine that wasn't picked.
/// </summary>
internal sealed class ProblemWriter
{
    private readonly PartReading _part;
    private readonly Capability _able;
    private readonly Plan _plan;
    private readonly Shop _shop;
    private readonly Func<Shop, ISet<int>> _with;
    private readonly ShopTalk _say;

    public ProblemWriter(PartReading part, Capability able, Plan plan, Shop shop, Func<Shop, ISet<int>> with) =>
        (_part, _able, _plan, _shop, _with, _say) = (part, able, plan, shop, with, new ShopTalk(part.Shape));

    private int Faces => _part.Shape.Faces.Count;

    public MachiningGuide Write()
    {
        var shape = _part.Shape;
        var others = Others();
        var closed = ClosedIn();
        var problems = _plan.Undone.Where(element => element < Faces && closed.Contains(element)).Any()
            ? new List<MachiningProblem> { Closed(closed) }
            : new List<MachiningProblem>();
        problems.AddRange(_plan.Undone
            .Where(element => element < Faces ? !closed.Contains(element) : Own(element, closed, others))
            .GroupBy(element => (Why: Why(element), Corner: element >= Faces, Feature: Feature(element)))
            .OrderByDescending(group => group.Key.Why)
            .Select(group => Problem(group.Key.Why, group.Key.Corner, group.ToList(), others)));
        return new MachiningGuide(
            shape.Name,
            shape.Material ?? "",
            _say.Overall(_part),
            ShopTalk.Named(_shop.Machines, _shop.CncMill),
            "",
            Array.Empty<GuideStep>(),
            problems,
            shape.SheetMetal ? new[] { GuideWriter.SheetMetalNote } : Array.Empty<string>());
    }

    // Whether a corner is a problem of its own, and not just the edge of a face nothing gets to: both its faces can be made,
    // here or with one more machine, and it still can't.
    private bool Own(int element, HashSet<int> closed, List<(string Name, ISet<int> Makes)> others)
    {
        var edge = Corner(element).Edge;
        var faces = new[] { edge.FaceA, edge.FaceB }.Where(_plan.Undone.Contains).ToList();
        return !closed.Contains(edge.FaceA)
            && (faces.Count == 0 || others.Any(other => faces.All(other.Makes.Contains) && !other.Makes.Contains(element)));
    }

    private Obstacle Why(int element) => _able.WhyNot(element, _plan.Cut[element]);

    private EdgeReading Corner(int element) => _able.Corners[element - Faces];

    private string Feature(int element) => element < Faces
        ? _part.Shape.Faces[element].Feature
        : _part.Shape.Faces[Newer(Corner(element))].Feature;

    // The face of a corner's two that a feature cut into the other: the later one, as SolidWorks lists them.
    private static int Newer(EdgeReading corner) => Math.Max(corner.Edge.FaceA, corner.Edge.FaceB);

    // What the machines that weren't picked would make, one at a time.
    private List<(string Name, ISet<int> Makes)> Others()
    {
        var others = new List<(string, ISet<int>)>();
        foreach (var machine in new[] { Machines.Mill, Machines.Lathe, Machines.Waterjet, Machines.Bandsaw })
        {
            if (!_shop.Has(machine))
            {
                others.Add(("the " + ShopTalk.Named(machine, _shop.CncMill), _with(_shop.With(_shop.Machines | machine))));
            }
        }
        if (!_shop.CncMill)
        {
            others.Add(("a CNC mill", _with(_shop.With(_shop.Machines | Machines.Mill, cncMill: true))));
        }
        if (!_shop.CncLathe && _part.Shape.Faces.Any(face => face.Kind is SurfaceKind.Sphere or SurfaceKind.Torus or SurfaceKind.Other))
        {
            others.Add(("a CNC lathe", _with(_shop.With(_shop.Machines | Machines.Lathe, cncLathe: true))));
        }
        return others;
    }

    // --- closed-in hollows -------------------------------------------------------------------------

    private HashSet<int> ClosedIn() =>
        new HashSet<int>(_part.Shells() is { Count: > 1 } shells
            ? shells.Where(shell => PartReading.Volume(shell) < 0).SelectMany(shell => shell).Select(face => face.Index)
            : Enumerable.Empty<int>());

    private MachiningProblem Closed(HashSet<int> faces) => new MachiningProblem(
        "Closed-in hollow",
        "There's a space inside the part with no way in, so no cutter gets to it.",
        "Open it to the outside, or make the part in two pieces and join them.",
        faces,
        Middle(_part.Shape.Faces.Where(face => faces.Contains(face.Index))));

    // --- everything else -----------------------------------------------------------------------------

    private MachiningProblem Problem(Obstacle why, bool corner, List<int> elements, List<(string Name, ISet<int> Makes)> others)
    {
        var faces = corner
            ? elements.SelectMany(element => new[] { Corner(element).Edge.FaceA, Corner(element).Edge.FaceB }).Distinct().ToList()
            : elements;
        var feature = Feature(elements[0]) is { Length: > 0 } name ? name : "The part";
        var (title, because, fix) = corner ? CornerProblem(why, elements, feature) : FaceProblem(why, elements.Select(i => _part.Shape.Faces[i]).ToList(), feature);
        var helps = others.Where(other => elements.All(other.Makes.Contains)).Select(other => other.Name).ToList();
        // A CNC mill is only worth saying where a mill of any kind isn't enough.
        if (helps.Contains("the mill"))
        {
            helps.Remove("a CNC mill");
        }
        if (helps.Contains("the lathe"))
        {
            helps.Remove("a CNC lathe");
        }
        if (helps.Count > 0)
        {
            var can = ShopTalk.Capital(ShopTalk.List(helps, "or")) + " can make this.";
            if (why is Obstacle.Shape or Obstacle.Blocked)
            {
                // Nothing's wrong with the shape: it only wants another machine.
                var it = corner ? $"{feature}'s {(elements.Count == 1 ? "inside corner" : "inside corners")}" : Described(elements.Select(i => _part.Shape.Faces[i]).ToList(), feature);
                (because, fix) = ($"With only the {ShopTalk.Named(_shop.Machines, _shop.CncMill)}, nothing cuts {it}.", can);
            }
            else
            {
                fix = $"{can} Or: {Lower(fix)}";
            }
            title = why is Obstacle.Shape or Obstacle.Blocked ? "Needs " + ShopTalk.List(helps, "or") : title;
        }
        var at = corner ? Corner(elements[0]).Spots[0].At : Middle(elements.Select(i => _part.Shape.Faces[i]));
        return new MachiningProblem(title, because, fix, faces, at);
    }

    private (string Title, string Why, string Fix) CornerProblem(Obstacle why, List<int> elements, string feature)
    {
        var corners = elements.Select(Corner).ToList();
        var tallest = corners.Max(corner => corner.Edge.Length);
        var many = ShopTalk.Count(corners.Count, "inside corner");
        if (corners.All(corner => corner.Air < 88 * Math.PI / 180) && why != Obstacle.Sharp)
        {
            return (
                "Undercut corner",
                $"{feature} has {many} narrower than square ({ShopTalk.Degrees(corners[0].Air)}), where the square end of a cutter doesn't fit.",
                "Open the corner to 90° or more, or, for a dovetail, use a dovetail cutter of that angle and check by hand that it gets in.");
        }
        if (why != Obstacle.Sharp)
        {
            return (
                "Inside corner out of reach",
                $"{feature} has {many} the end of a cutter doesn't get to: whichever way it comes from, another part of the part is in the way.",
                "Open the corner up to one side, or give it a fillet a ball end mill can follow.");
        }
        // A cutter reaches a few times its width without chattering, so a radius a sixth of the depth cuts well.
        var step = _part.Shape.Inches ? Capability.Inch / 32 : 0.5;
        var radius = Math.Ceiling((Math.Max(_shop.SmallestEndMill * Capability.Inch, tallest / 6) / step) - 0.01) * step;
        return (
            "Sharp inside corner",
            $"{feature} has {many} with no radius, up to {_say.Size(tallest)} deep. A cutter is round, so it leaves its own radius there, and nothing gets at "
                + $"{(corners.Count == 1 ? "it" : "them")} from the side.",
            $"Add a fillet to {(corners.Count == 1 ? "that edge" : "those edges")}: {_say.Size(radius)} or more cuts well"
                + $"{(ThroughCorner(corners[0]) ? "" : ", or let the pocket open out to the side")}.");
    }

    // Whether a corner goes right through the part, so a waterjet could cut it.
    private bool ThroughCorner(EdgeReading corner)
    {
        var spot = corner.Spots[0];
        var off = spot.At + ((spot.NormalA + spot.NormalB).Unit() * (2 * _part.Skin));
        return !_part.Solid.Blocks(off, spot.Along) && !_part.Solid.Blocks(off, -spot.Along);
    }

    private (string Title, string Why, string Fix) FaceProblem(Obstacle why, List<PartFace> faces, string feature)
    {
        var face = faces.OrderByDescending(f => f.Area).First();
        var round = _part.RoundOf(face);
        var hole = round is { Hollow: true, Whole: true } ? round : null;
        var machines = ShopTalk.Named(_shop.Machines, _shop.CncMill, "or");
        switch (why)
        {
            case Obstacle.Large:
                return (
                    "Too big for the machines",
                    $"{feature} could be cut, but the part, {_say.Overall(_part)}, "
                        + "doesn't fit in the machine that would cut it.",
                    "Make it in smaller pieces, or, if your machine is bigger than Limits says, change it there.");
            case Obstacle.Deep when hole != null:
                return (
                    "Hole too deep",
                    $"{feature} has a Ø{_say.Size(hole.Diameter)} hole {_say.Size(hole.Length)} deep, {hole.Length / hole.Diameter:0} times its width. "
                        + $"{(hole.Diameter > _shop.LargestDrill * Capability.Inch ? $"A boring bar goes about {_shop.BoringReach:0} times" : $"A drill goes about {_shop.DrillReach:0} times")}, from each end that's open.",
                    "Make the hole wider or shorter, open one end out wider, or, if it stops inside the part, take it right through.");
            case Obstacle.Tight when hole != null:
                return (
                    "Hole too small",
                    $"{feature} has a Ø{_say.Size(hole.Diameter)} hole, and the smallest drill is {_say.Size(_shop.SmallestDrill * Capability.Inch)}.",
                    "Make the hole wider, or, if you have a smaller drill, change the smallest in Limits.");
            case Obstacle.Deep or Obstacle.Tight:
                var (room, down) = Room(faces);
                var radius = round is { Hollow: true } && round.Diameter <= room + 0.1;
                var what = radius ? $"an inside corner of R{_say.Size(face.Radius)}" : $"a gap {_say.Size(room)} wide";
                return why == Obstacle.Tight
                    ? (
                        "Too narrow for a cutter",
                        $"{feature} has {what}, and the smallest end mill is {_say.Size(_shop.SmallestEndMill * Capability.Inch)} across.",
                        $"Make it at least {_say.Size((radius ? 0.5 : 1) * _shop.SmallestEndMill * Capability.Inch)}{(radius ? " in radius" : " wide")}.")
                    : (
                        "Too deep and narrow",
                        $"{feature} has {what} that goes {_say.Size(down)} down. An end mill that fits is {down / room:0} times as long as it's wide, "
                            + $"and past about {_shop.EndMillReach:0} times, it bends and chatters.",
                        $"Make it shallower, or {(radius ? $"give the corner R{_say.Size(down / _shop.EndMillReach / 2)}" : $"open it to {_say.Size(down / _shop.EndMillReach)}")} or more.");
            case Obstacle.Curved when hole != null:
                return (
                    "Hole too big to bore",
                    $"{feature} has a Ø{_say.Size(hole.Diameter)} hole, and the mill's boring head goes to {_say.Size(_shop.LargestBore * Capability.Inch)}.",
                    "Make the hole smaller, or turn it on a lathe big enough to swing the part.");
            case Obstacle.Curved:
                return (
                    "Curved wall",
                    $"{feature} has a wall that curves{(face.Kind == SurfaceKind.Cylinder ? $" (R{_say.Size(face.Radius)})" : "")}. "
                        + (Turnable(face) ? $"By hand, the {machines} cuts straight lines, tapers, and small radii, not a curve like this." : $"By hand, the {machines} cuts straight lines and holes, not a curve like this."),
                    "Make it straight or chamfered, or a radius small enough for a cutter's own.");
            case Obstacle.Sculpted:
                return (
                    "Sculpted surface",
                    $"{feature} has a surface that curves in more than one direction ({Shape(face)}), which only a mill that moves all its axes at once follows.",
                    "Use flat faces, straight chamfers, or a plain fillet along a straight edge instead.");
            case Obstacle.Blocked or Obstacle.Sharp:
                return (
                    "Undercut",
                    $"No cutter gets to {Described(faces, feature)}: whichever way it comes from, another part of the part is in the way.",
                    "Open it up to one side, or make the part in two pieces. If it's a T-slot, a dovetail, or a keyseat, a special cutter for one may do it: check by hand.");
            default:
                return (
                    "Not a shape these machines cut",
                    $"The {machines} {(ShopTalk.Count(MachineCount(), "machine").StartsWith("1 ", StringComparison.Ordinal) ? "doesn't" : "don't")} make {Described(faces, feature)}.",
                    "Change the shape to one of flat faces, straight walls, round holes, or turned rounds.");
        }
    }

    private int MachineCount() => Capability.Ones((ulong)(_shop.Machines & Machines.All));

    // Whether a face goes evenly around some shaft or hole of the part, so it's a lathe's kind of curve.
    private bool Turnable(PartFace face) => !_shop.Has(Machines.Mill) && face.Kind is SurfaceKind.Sphere or SurfaceKind.Torus or SurfaceKind.Other;

    // The least room there is in front of some faces, and how far down in it they go.
    private (double Room, double Down) Room(List<PartFace> faces)
    {
        var (room, down) = (_shop.LargestEndMill * Capability.Inch, 0.0);
        foreach (var face in faces)
        {
            var radius = _part.Hollow(face) && face.Kind == SurfaceKind.Cylinder ? 2 * face.Radius : double.MaxValue;
            // Down the way the wall stands: a cylinder's axis, or whichever of a flat wall's ways out is the shorter.
            var ways = face.Kind == SurfaceKind.Cylinder
                ? new[] { face.Axis, -face.Axis }
                : new[] { _part.Frame.X, _part.Frame.Y, _part.Frame.Z }.Where(way => Math.Abs(way.Dot(face.Normal)) < 0.02).SelectMany(way => new[] { way, -way }).ToArray();
            foreach (var spot in _part.Spots[face.Index])
            {
                room = Math.Min(room, Math.Min(radius, _part.Solid.First(spot.At + (spot.Normal * _part.Skin), spot.Normal).Distance + _part.Skin));
                // From the top of the wall here to the bottom of the face, the way out that's shortest.
                var deepest = ways.Where(way => !_part.Solid.Blocks(spot.At + (spot.Normal * _part.Skin), way))
                    .Select(way => (Way: way, Top: _part.Solid.First(spot.At - (spot.Normal * _part.Skin), way)))
                    .Where(top => top.Top.Leaving)
                    .Select(top => top.Top.Distance + spot.At.Dot(top.Way) - face.Corners().Min(corner => corner.Dot(top.Way)))
                    .DefaultIfEmpty(0).Min();
                down = Math.Max(down, deepest);
            }
        }
        return (Math.Max(room, 0.01), down);
    }

    private string Described(List<PartFace> faces, string feature)
    {
        var face = faces.OrderByDescending(f => f.Area).First();
        var what = face.Kind switch
        {
            _ when faces.Count > 1 && faces.Select(f => _part.RoundOf(f)).Distinct().Count() > 1 => $"{faces.Count} faces of {feature}",
            _ when faces.Count > 1 && faces.Any(f => f.Kind != face.Kind) => $"{faces.Count} faces of {feature}",
            SurfaceKind.Plane when faces.Count > 1 => $"{faces.Count} flat faces of {feature}",
            SurfaceKind.Plane => $"the flat face of {feature} that looks toward {_say.Side(face.Normal)}",
            SurfaceKind.Cylinder when _part.RoundOf(face) is { Hollow: true, Whole: true } hole => $"the Ø{_say.Size(hole.Diameter)} hole of {feature}",
            SurfaceKind.Cylinder => $"the R{_say.Size(face.Radius)} {(_part.Hollow(face) ? "inside" : "outside")} curve of {feature}",
            _ => $"the {Shape(face)} of {feature}",
        };
        return what;
    }

    private static string Shape(PartFace face) => face.Kind switch
    {
        SurfaceKind.Plane => "flat face",
        SurfaceKind.Cylinder => "round face",
        SurfaceKind.Cone => "cone",
        SurfaceKind.Sphere => "ball",
        SurfaceKind.Torus => "rounded edge that goes around a curve",
        _ => "free-form surface",
    };

    private static Vec Middle(IEnumerable<PartFace> faces)
    {
        var corners = faces.SelectMany(face => face.Corners()).ToList();
        return corners.Aggregate(default(Vec), (sum, corner) => sum + corner) * (1.0 / Math.Max(1, corners.Count));
    }

    private static string Lower(string text) => char.ToLowerInvariant(text[0]) + text.Substring(1);
}
