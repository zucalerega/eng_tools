namespace Vault.Client.Machining;

/// <summary>The lathe's steps: everything a tool gets to from one end, then the part turned around for the rest.</summary>
internal sealed partial class GuideWriter
{
    private IEnumerable<GuideStep> Turn(Setup setup, List<PartFace> faces)
    {
        var axis = setup.Way;
        // The end a face has to be cut from, where only one will do: a bore's own, or, of two, the one that has nothing
        // wider between it and an outside face, so the tool never works in behind a shoulder.
        Reached From(PartFace face) => setup.From[face.Index] & (Reached.HighEnd | Reached.LowEnd);
        // The end with more to cut goes first, sticking out of the chuck.
        double Only(Reached end) => faces.Where(face => From(face) == end && !IsEnd(face, axis)).Sum(face => face.Area);
        var highFirst = Only(Reached.HighEnd) >= Only(Reached.LowEnd);
        var second = highFirst ? Reached.LowEnd : Reached.HighEnd;
        var out1 = highFirst ? axis : -axis;
        var flipped = faces.Where(face => IsEnd(face, axis) ? face.Normal.Dot(out1) < 0 : From(face) == second).ToList();
        var before = faces.Except(flipped).ToList();

        var most = 2 * _part.Reach(setup.On, axis);
        var length = _part.Size(axis);
        var round = _plan.Stock.Kind == StockKind.RoundBar;
        var hold = round
            ? $"Hold the bar in the three-jaw chuck by the {_say.Standard(Grip)} left on for it, {_say.Side(out1)} end out."
            : $"Hold the part in the four-jaw chuck, {_say.Side(out1)} end out, and true it up with an indicator on the axis of {Named(faces)}.";
        if (length > 10 * most)
        {
            hold += " It's long and thin: support the end with a live center, and the middle with a steady rest.";
        }
        else if (length > 4 * most)
        {
            hold += " It's long for its width: center-drill the end and support it with a live center for the outside cuts.";
        }
        if (before.Count > 0)
        {
            yield return new GuideStep("Lathe", $"Turn it from the {_say.Side(out1)} end", hold, Turning(before, setup, out1, most, partOff: round && flipped.Count > 0));
        }
        if (flipped.Count > 0)
        {
            var again = before.Count > 0
                ? $"Turn the part around, {_say.Side(-out1)} end out, and hold it by a finished outside, with soft jaws or a strip of copper so the chuck doesn't mark it. True it up with an indicator."
                : hold;
            yield return new GuideStep("Lathe", $"Turn the {_say.Side(-out1)} end", again, Turning(flipped, setup, -out1, most, partOff: false));
        }
    }

    private static string Named(List<PartFace> faces) => ShopTalk.Features(faces.Where(face => face.Kind != SurfaceKind.Plane)) is { Length: > 0 } names ? names : "the round faces";

    private bool IsEnd(PartFace face, Vec axis) => face.Kind == SurfaceKind.Plane && face.Normal.Parallel(axis) && _part.Outermost(face);

    // The cuts from one end, as they're made: the end faced, the outside turned from its widest down, then its details,
    // then the hole, from its drill out.
    private List<GuideOperation> Turning(List<PartFace> faces, Setup setup, Vec out1, double most, bool partOff)
    {
        var cuts = new List<GuideOperation>();
        var end = _part.Along(out1).To;
        double Deep(PartFace face) => end - face.Corners().Min(corner => corner.Dot(out1));
        double Starts(PartFace face) => end - face.Corners().Max(corner => corner.Dot(out1));
        double Widest(PartFace face) => 2 * face.Corners().Max(corner => (corner - setup.On).Across(setup.Way).Length);
        string Turns(double diameter) => _say.Speed(diameter, LatheSpeed);
        var speed = Turns(most);

        var ends = faces.Where(face => IsEnd(face, out1)).ToList();
        if (ends.Count > 0)
        {
            cuts.Add(Cut(partOff || _plan.Stock.Kind != StockKind.RoundBar || faces.Count > ends.Count
                ? $"Face the end{speed}."
                : $"Face the end, down to {_say.Size(_part.Size(out1))} long in all{speed}.", ends));
        }
        var left = faces.Except(ends).ToList();

        var outsides = left.Where(face => face.Kind == SurfaceKind.Cylinder && !_part.Hollow(face)).ToList();
        foreach (var turned in outsides.GroupBy(face => _part.RoundOf(face)!).OrderByDescending(group => group.Key.Radius))
        {
            var (from, to) = (turned.Min(Starts), turned.Max(Deep));
            var groove = IsGroove(turned.First(), setup);
            var thread = ThreadOf(turned);
            var where = from < 0.05 ? $"for {_say.Size(to)} from the end" : $"from {_say.Size(from)} to {_say.Size(to)} from the end";
            cuts.Add(Cut((groove
                    ? $"Cut the groove{Of(turned)}, {_say.Size(to - from)} wide, down to Ø{_say.Size(turned.Key.Diameter)}, {_say.Size(from)} from the end, with a grooving tool no wider than that{_say.Speed(turned.Key.Diameter, LatheSpeed, 0.4)}."
                    : $"Turn Ø{_say.Size(turned.Key.Diameter)} {where}{Of(turned)}{Turns(turned.Key.Diameter)}.")
                + (thread == null ? "" : $" Then thread it {thread}, with a die or a threading tool."), turned));
        }
        left = left.Except(outsides).ToList();

        // Holes: the drill first, then each wider one, bored.
        var holes = left.Where(face => face.Kind == SurfaceKind.Cylinder).GroupBy(face => _part.RoundOf(face)!).OrderBy(group => group.Key.Radius).ToList();
        var bored = new List<GuideOperation>();
        foreach (var hole in holes)
        {
            var (from, to) = (hole.Min(Starts), hole.Max(Deep));
            var through = to > _part.Size(out1) - 0.05;
            var depth = !through ? $"to {_say.Size(to)} from the end" : _able.FromBothEnds(hole.Key) ? "halfway through, then the rest from the other end once the part's turned around" : "through";
            var thread = ThreadOf(hole);
            if (thread != null && bored.Count > 0 && holes.Any(other => other != hole && ThreadOf(other) == thread && bored.Any(cut => cut.Faces.Contains(other.First().Index))))
            {
                continue; // the thread itself, as wide as it is outside: the tap cuts it, in the hole that's drilled for it
            }
            var drill = thread == null ? _say.Drill(hole.Key.Diameter, _shop) : Tapped(hole.Key, thread);
            var outside = holes.Where(other => other != hole && thread != null && ThreadOf(other) == thread).ToList();
            var tap = thread == null ? "" : $" Tap it {thread}{(outside.Count > 0 ? $", to {_say.Size(outside.SelectMany(other => other).Max(Deep))} from the end" : "")}.";
            var all = hole.Concat(outside.SelectMany(other => other));
            if (Math.Min(hole.Key.Diameter, thread == null ? hole.Key.Diameter : drill.Size) <= _shop.LargestDrill * Inch * 1.001 && bored.Count == 0)
            {
                bored.Add(Cut($"Center-drill, then drill {(drill.Exact ? $"Ø{drill.Name}" : $"{drill.Name}, and bore or ream to Ø{_say.Size(hole.Key.Diameter)},")} {depth}{Of(hole)}{_say.Speed(drill.Size, LatheSpeed)}.{tap}", all));
            }
            else
            {
                var start = bored.Count == 0 ? $"Drill out the middle as wide as your largest drill, then bore" : "Bore";
                bored.Add(Cut($"{start} Ø{(thread == null ? _say.Size(hole.Key.Diameter) : drill.Name)} {(from > 0.05 && !through ? $"from {_say.Size(from)} " : "")}{depth}{Of(hole)}{Turns(hole.Key.Diameter)}.{tap}", all));
            }
        }
        left = left.Except(holes.SelectMany(hole => hole)).ToList();

        var tapers = left.Where(face => face.Kind == SurfaceKind.Cone).ToList();
        foreach (var taper in tapers)
        {
            var (from, to) = (Starts(taper), Deep(taper));
            var slant = (to - from) / Math.Max(0.05, Math.Cos(taper.HalfAngle));
            var inside = _part.Hollow(taper);
            var pointed = inside && taper.Corners().Min(corner => (corner - setup.On).Across(setup.Way).Length) < 0.1;
            if (pointed)
            {
                continue; // the drill's own point leaves it
            }
            (inside ? bored : cuts).Add(Cut(slant < Inch / 4
                ? $"Cut the {_say.Size(to - from)} × {ShopTalk.Degrees(taper.HalfAngle)} chamfer{Of(new[] { taper })}, {_say.Size(from)} from the end."
                : $"{(inside ? "Bore" : "Turn")} the taper{Of(new[] { taper })}, from {_say.Size(from)} to {_say.Size(to)} from the end, Ø{_say.Size(Widest(taper))} at its wide end: "
                    + $"set the compound to {ShopTalk.Degrees(taper.HalfAngle)}{speed}.", new[] { taper }));
        }
        var points = tapers.Where(taper => !cuts.Concat(bored).Any(cut => cut.Faces.Contains(taper.Index))).ToList();
        left = left.Except(tapers).ToList();

        var flats = left.Where(face => face.Kind == SurfaceKind.Plane).ToList();
        var bottoms = flats.Where(face => _part.FaceEdges[face.Index].Any(edge => edge.Inside && _part.Hollow(Shape.Faces[edge.Other(face.Index)]))).ToList();
        var shoulders = flats.Except(bottoms).ToList();
        if (shoulders.Count > 0)
        {
            var at = shoulders.Select(Starts).OrderBy(depth => depth).Select(_say.Size).Distinct().ToList();
            cuts.Add(Cut($"Square up the {(shoulders.Count == 1 ? "shoulder" : "shoulders")}{Of(shoulders)}, {ShopTalk.List(at)} from the end.", shoulders));
        }
        var curves = left.Except(flats).ToList();
        if (curves.Count > 0)
        {
            cuts.Add(Cut($"Cut the {(curves.Count == 1 ? "curve" : "curves")}{Of(curves)} with {(_shop.CncLathe ? "a contouring pass" : "a radius or form tool")}.", curves));
        }
        cuts.AddRange(bored);
        if (bottoms.Count + points.Count > 0)
        {
            cuts.Add(Cut(bottoms.Count > 0 ? $"Finish the {(bottoms.Count == 1 ? "bottom of the hole" : "steps in the hole")} flat with the boring bar{Of(bottoms)}." : "Leave the drill's point at the bottom of the hole.", bottoms.Concat(points)));
        }
        if (partOff)
        {
            cuts.Add(new GuideOperation($"Part it off, or saw it off, a little over {_say.Size(_part.Size(out1))} long.", Enumerable.Empty<int>()));
        }
        return cuts;
    }

    // Whether an outside round is down in a groove: something wider is on both sides of it.
    private bool IsGroove(PartFace face, Setup setup)
    {
        var spot = _part.Spots[face.Index][0];
        var off = spot.At + (spot.Normal * _part.Skin);
        return _part.Solid.Blocks(off, setup.Way) && _part.Solid.Blocks(off, -setup.Way);
    }
}
