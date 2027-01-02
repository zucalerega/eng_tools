using System.Globalization;

namespace Vault.Client.Machining;

/// <summary>The mill's steps: the block squared up, then one step for each way the cutter comes from.</summary>
internal sealed partial class GuideWriter
{
    private GuideStep SquareUp(List<PartFace> faces)
    {
        var cuts = new List<GuideOperation>();
        foreach (var way in new[] { _part.Frame.Z, _part.Frame.X, _part.Frame.Y })
        {
            var sides = faces.Where(face => face.Normal.Parallel(way)).ToList();
            if (sides.Count > 0)
            {
                var names = sides.Select(face => _say.Side(face.Normal)).Distinct().ToList();
                var both = sides.Any(face => face.Normal.Dot(way) > 0) && sides.Any(face => face.Normal.Dot(way) < 0);
                cuts.Add(Cut($"Face {ShopTalk.List(names)}{(both ? $", to {_say.Size(_part.Size(way))} between them" : "")}.", sides));
            }
        }
        var cutter = _shop.LargestEndMill * Inch;
        var tool = $"Use a face mill, or a {_say.EndMill(cutter, _shop)} end mill{_say.Speed(cutter, MillSpeed)}.";
        if (cuts.Count == 1)
        {
            // Plate that's thicker than the part: its outline's cut already, so only its two sides are left.
            return new GuideStep(
                "Mill",
                "Bring it to size",
                (_plan.Stock.Kind == StockKind.RoundBar
                    ? "Stand the bar in V-blocks or a collet block in the vise. "
                    : "Hold the part by its other sides, up on parallels so it stands above the jaws, or, if it's too thin for that, flat on a sacrificial plate. ")
                    + $"Clean up one side, then turn it over and cut the other down to size. {tool}",
                cuts);
        }
        return new GuideStep(
            "Mill",
            "Square up the block",
            $"In the vise, on parallels. Cut the widest side first, then keep it against the fixed jaw for the next ones, with a round rod between the part and the moving jaw. {tool}",
            cuts);
    }

    private GuideStep Mill(Setup setup, List<PartFace> faces)
    {
        var up = setup.Way;
        var top = _part.Along(up).To;
        var cuts = new List<GuideOperation>();

        var tops = faces.Where(face => face.Kind == SurfaceKind.Plane && face.Normal.Same(up) && _part.Outermost(face)).ToList();
        if (tops.Count > 0)
        {
            cuts.Add(Cut($"Face the top{Of(tops)}.", tops));
        }
        var left = faces.Except(tops).ToList();
        var (holes, inHoles) = Holes(left, up, top);
        left = left.Except(inHoles).ToList();

        // Along an edge, or into an inside one, with a cutter of its shape. Walls with draft are walls all the same.
        bool Upright(PartFace face) => Math.Abs(face.Normal.Dot(up)) < 0.02 || Drafted(face, up) != null;
        var edges = left.Where(face => Drafted(face, up) == null && (face.Kind is SurfaceKind.Cylinder && !face.Axis.Parallel(up)
            || face.Kind == SurfaceKind.Cone
            || face.Kind is SurfaceKind.Torus or SurfaceKind.Sphere
            || (face.Kind == SurfaceKind.Plane && face.Normal.Dot(up) is > 0.02 and < 0.99))).ToList();
        var sculpted = _shop.CncMill
            ? edges.Concat(left).Where(face => face.Kind == SurfaceKind.Other && _part.Spots[face.Index].Any(spot => spot.Normal.Dot(up) > 0.03)
                || (edges.Contains(face) && !IsEdgeCut(face))).Distinct().ToList()
            : new List<PartFace>();
        edges = edges.Except(sculpted).ToList();
        // Everything around the outside is one cut, however many faces apart; each pocket, slot, and step is its own.
        var groups = Touching(left.Except(edges).Except(sculpted).ToList());
        var around = groups.Where(group => group.All(face => Upright(face) && Outside(face, up))).ToList();
        foreach (var pocket in groups.Except(around).Concat(around.Count > 0 ? new[] { around.SelectMany(group => group).ToList() } : Array.Empty<List<PartFace>>())
            .OrderByDescending(group => group.Sum(face => face.Area)))
        {
            cuts.Add(Pocket(pocket, up, top));
        }
        if (sculpted.Count > 0)
        {
            cuts.Add(Cut($"Rough, then finish, the curved {(sculpted.Count == 1 ? "surface" : "surfaces")}{Of(sculpted)} with a ball end mill, from a CAM program, in small steps over.", sculpted));
        }
        cuts.AddRange(holes);
        cuts.AddRange(edges.GroupBy(face => (face.Kind, Hollow: _part.Hollow(face))).SelectMany(kind => Alike(kind.ToList(), EdgeSize)).Select(group => EdgeCut(group.ToList(), up)));

        var corners = _leftTo[setup].Where(i => i >= Shape.Faces.Count).Select(i => _able.Corners[i - Shape.Faces.Count]).ToList();
        if (cuts.Count == 0 && corners.Count > 0)
        {
            var beside = corners.SelectMany(corner => new[] { Shape.Faces[corner.Edge.FaceA], Shape.Faces[corner.Edge.FaceB] }).Distinct().ToList();
            cuts.Add(Cut($"Square out {ShopTalk.The(corners.Count, "inside corner")}{Of(beside)} with the end of an end mill, run along {(corners.Count == 1 ? "it" : "them")}.", beside));
        }
        // Down its own sides, there's nowhere for the vise.
        var sides = left.Any(face => Upright(face) && Outside(face, up) && face.Corners().Min(corner => corner.Dot(up)) < _part.Along(up).From + 0.05);
        return new GuideStep("Mill", $"Mill from the {_say.Side(up).Split(',')[0]}", Hold(up, sides), cuts);
    }

    private string Hold(Vec up, bool sides)
    {
        var side = _say.Side(up);
        var size = _part.Size(up);
        var (longer, _) = Across(up.Parallel(_part.Frame.X) || up.Parallel(_part.Frame.Y) || up.Parallel(_part.Frame.Z) ? up : _part.Frame.Z);
        var shaft = _part.Rounds.FirstOrDefault(round => !round.Hollow && round.Whole && round.Radius > 0.6 * _part.Reach(round.On, round.Axis));
        var tilted = !new[] { _part.Frame.X, _part.Frame.Y, _part.Frame.Z }.Any(axis => axis.Parallel(up));
        var how = shaft != null && shaft.Axis.Parallel(up) ? "Stand the part in a three-jaw chuck or a collet block on the table"
            : shaft != null && Math.Abs(shaft.Axis.Dot(up)) < 0.02 ? "Lay the part in V-blocks, or hold it in a collet block in the vise"
            : sides ? "Fix the part to a sacrificial plate"
            : size < Inch / 2 && longer > 6 * size ? "Clamp the part flat on a sacrificial plate"
            : "Hold the part in the vise, on parallels";
        return $"{how}, {side} up{(tilted ? ", on an angle plate or in a tilting vise, set with a protractor" : "")}. "
            + (shaft == null && sides ? "The cutter goes right down its sides, so hold it with screws through its holes, or with clamps you move from one side to the other. " : "")
            + (_oneFinishedFace ? "Find its edges with an edge finder, and measure from them." : "Mill it over size first, then measure from the finished sides.");
    }

    // --- holes ---------------------------------------------------------------------------------------

    // The holes among some faces, those alike in one line: each with the counterbores, countersinks, and bottom it has.
    private (List<GuideOperation> Cuts, List<PartFace> Faces) Holes(List<PartFace> faces, Vec up, double top)
    {
        var rounds = faces.Where(face => face.Kind == SurfaceKind.Cylinder && face.Axis.Parallel(up))
            .Select(face => _part.RoundOf(face)!).Where(round => round.Hollow && round.Whole).Distinct().ToList();
        var (found, used) = (new List<(string Text, double Size, List<PartFace> Faces)>(), new List<PartFace>());
        foreach (var stack in rounds.GroupBy(round => rounds.First(other => (other.On - round.On).Across(up).Length < 0.02)))
        {
            var sizes = stack.OrderBy(round => round.Radius).ToList();
            var hole = sizes[0];
            var own = sizes.SelectMany(round => round.Faces).Where(faces.Contains).ToList();
            // The flat steps and bottom, and the cones, on the same axis, that meet its walls.
            var around = own.SelectMany(face => _part.FaceEdges[face.Index].Select(edge => Shape.Faces[edge.Other(face.Index)]))
                .Distinct().Where(faces.Contains).Except(own).ToList();
            var cones = around.Where(face => face.Kind == SurfaceKind.Cone && face.Axis.Parallel(up) && _part.Hollow(face)).ToList();
            var steps = around.Where(face => face.Kind == SurfaceKind.Plane && face.Normal.Same(up)
                && _part.FaceEdges[face.Index].All(edge => own.Contains(Shape.Faces[edge.Other(face.Index)]) || cones.Contains(Shape.Faces[edge.Other(face.Index)]))).ToList();
            double Highest(IEnumerable<PartFace> of) => of.SelectMany(face => face.Corners()).Max(corner => corner.Dot(up));
            double Lowest(IEnumerable<PartFace> of) => of.SelectMany(face => face.Corners()).Min(corner => corner.Dot(up));

            var middle = hole.On + (up * (Lowest(hole.Faces) - hole.On.Dot(up))) + (up.AnyAcross() * 0.013);
            var through = !_part.Solid.Blocks(middle, -up);
            var starts = Highest(own.Concat(cones));
            var depth = !through ? $"{_say.Size(starts - Lowest(hole.Faces))} deep" : _able.FromBothEnds(hole) ? "halfway through, then turn the part over for the rest" : "through";
            var thread = ThreadOf(hole.Faces);
            var threaded = sizes.Skip(1).FirstOrDefault(wider => thread != null && ThreadOf(wider.Faces) == thread);
            var text = Drilling(hole, depth, thread) + (threaded == null ? "" : $", {_say.Size(starts - Lowest(threaded.Faces))} deep");
            foreach (var wider in sizes.Skip(1).Where(wider => wider != threaded))
            {
                var deep = _say.Size(starts - Lowest(wider.Faces)) + " deep";
                text += ThreadOf(wider.Faces) is { } its ? $"; drill Ø{Tapped(wider, its).Name}, {deep}, and tap it {its}" : $"; counterbore Ø{_say.Size(wider.Diameter)}, {deep}";
            }
            foreach (var cone in cones)
            {
                var wide = 2 * cone.Corners().Max(corner => (corner - hole.On).Across(up).Length);
                if (wide > hole.Diameter + 0.05)
                {
                    text += $"; countersink {ShopTalk.Degrees(2 * cone.HalfAngle)} to Ø{_say.Size(wide)}";
                }
            }
            if (!through && thread == null && steps.Any(step => _part.FaceEdges[step.Index].Any(edge => hole.Faces.Contains(Shape.Faces[edge.Other(step.Index)]) && edge.Inside)))
            {
                text += "; finish the bottom flat with an end mill";
            }
            if (top - starts > 0.05)
            {
                text += $" (it starts {_say.Size(top - starts)} below the top)";
            }
            var all = own.Concat(cones).Concat(steps).ToList();
            used.AddRange(all);
            found.Add((text, hole.Diameter, all));
        }
        return (found.GroupBy(hole => hole.Text).Select(alike =>
        {
            var count = alike.Count();
            var all = alike.SelectMany(hole => hole.Faces).ToList();
            return Cut($"{(count == 1 ? "1 hole" : $"{count} holes alike")}{Of(all)}: {alike.Key}.", all);
        }).ToList(), used);
    }

    private string Drilling(Round hole, string depth, string? thread)
    {
        var tap = thread == null ? "" : $"; tap {thread}";
        var drill = thread == null ? _say.Drill(hole.Diameter, _shop) : Tapped(hole, thread);
        if (Math.Min(hole.Diameter, thread == null ? hole.Diameter : drill.Size) > _shop.LargestDrill * Inch * 1.001)
        {
            return $"drill out the middle, then {(_shop.CncMill ? "mill around" : "bore, with a boring head,")} to Ø{(thread == null ? _say.Size(hole.Diameter) : drill.Name)}, {depth}{tap}";
        }
        var peck = hole.Length > 4 * hole.Diameter ? ", backing out often to clear the chips" : "";
        return (drill.Exact
                ? $"center-drill, then drill Ø{drill.Name} {depth}{peck}{_say.Speed(drill.Size, MillSpeed)}"
                : $"center-drill, drill {drill.Name}{_say.Speed(drill.Size, MillSpeed)}, then ream or bore to Ø{_say.Size(hole.Diameter)}, {depth}{peck}")
            + tap;
    }

    // --- pockets, slots, steps, and outlines -----------------------------------------------------------

    private GuideOperation Pocket(List<PartFace> faces, Vec up, double top)
    {
        var floors = faces.Where(face => face.Kind == SurfaceKind.Plane && face.Normal.Same(up)).ToList();
        var walls = faces.Except(floors).ToList();
        var bottom = faces.SelectMany(face => face.Corners()).Min(corner => corner.Dot(up));
        var deep = _say.Size(top - bottom);
        var down = bottom < _part.Along(up).From + 0.05 ? $"all the way down, {deep}" : $"down to {deep} below the top";
        if (walls.Count == 0)
        {
            return Cut($"Mill {(floors.Count == 1 ? "the flat" : "the flats")}{Of(floors)} {down}.", faces);
        }
        // What's across from the walls: the pocket's own other side, or nothing, past a step or an outline.
        var closed = walls.Count(wall => !Outside(wall, up));
        var (x, y) = Seen(up);
        double Wide(Vec way) => faces.SelectMany(face => face.Corners()).Select(corner => corner.Dot(way)).ToList() is var at ? at.Max() - at.Min() : 0;
        var outline = floors.Count == 0 && closed == 0;
        var what = outline ? walls.All(wall => wall.Kind == SurfaceKind.Cylinder) ? "outside curves" : "sides"
            : closed == walls.Count ? floors.Count == 0 ? "opening" : "pocket"
            : closed > 0 ? "slot or open pocket"
            : "step";
        var inside = walls.Where(wall => wall.Kind is SurfaceKind.Cylinder or SurfaceKind.Cone && _part.Hollow(wall))
            .Select(wall => wall.Kind == SurfaceKind.Cone ? Capability.Narrowest(wall) / 2 : wall.Radius).ToList();
        var drafts = walls.Select(wall => Drafted(wall, up)).Where(draft => draft != null).Select(draft => draft!.Value).Distinct().OrderBy(draft => draft)
            .Select(draft => draft.ToString("0.#", CultureInfo.InvariantCulture) + "°").ToList();
        var room = walls.SelectMany(wall => _part.Spots[wall.Index].Select(spot => _part.Solid.First(spot.At + (spot.Normal * _part.Skin), spot.Normal).Distance + _part.Skin)).Min();
        var cutter = Math.Min(room, inside.Select(radius => 2 * radius).DefaultIfEmpty(double.MaxValue).Min());
        var size = outline ? "" : $", {_say.Sizes(Wide(x), Wide(y))}";
        var most = Math.Min(cutter, _shop.LargestEndMill * Inch);
        var tool = $"an end mill {_say.EndMill(cutter, _shop)} wide{(cutter < _shop.LargestEndMill * Inch ? " or less" : "")}{_say.Speed(most, MillSpeed)}";
        var corners = inside.Count > 0 ? $" Its inside corners are R{_say.Size(inside.Min())}{(drafts.Count > 0 ? " at the bottom" : "")}." : "";
        var lean = drafts.Count > 0 ? $" Its walls lean back {ShopTalk.List(drafts)}: finish them with a tapered end mill, {ShopTalk.List(drafts)} a side." : "";
        var reach = top - bottom > 4 * most ? " That's a long reach for its width: take light cuts." : "";
        return Cut($"Mill the {what}{Of(faces)}{size}, {down}, with {tool}.{corners}{lean}{reach}", faces);
    }

    // The draft of a wall a tapered end mill leaves, in degrees, or null for a wall that's upright, or any other face.
    private double? Drafted(PartFace face, Vec up) => face.Kind == SurfaceKind.Plane || _part.Hollow(face) ? Capability.Taper(face, up) : null;

    private (Vec X, Vec Y) Seen(Vec up)
    {
        var x = new[] { _part.Frame.X, _part.Frame.Y, _part.Frame.Z }.OrderBy(axis => Math.Abs(axis.Dot(up))).First().Across(up).Unit();
        return (x, up.Cross(x));
    }

    // --- edges -------------------------------------------------------------------------------------------

    // Whether a face is an edge's own: a chamfer, a rounding, or an inside fillet, which a cutter of its shape leaves.
    private bool IsEdgeCut(PartFace face) => _able.EdgeBreak(face, _shop.LargestRounding * Inch)
        || (_part.Hollow(face) && (face.Kind == SurfaceKind.Torus ? face.Minor : face.Radius) <= _shop.LargestEndMill * Inch / 2)
        || (face.Kind == SurfaceKind.Plane && _part.Width(face) <= Inch / 2);

    private double EdgeSize(PartFace face) => face.Kind switch
    {
        SurfaceKind.Torus => face.Minor,
        SurfaceKind.Cylinder or SurfaceKind.Sphere => face.Radius,
        _ => _part.Width(face),
    };

    private GuideOperation EdgeCut(List<PartFace> faces, Vec up)
    {
        var face = faces[0];
        var hollow = _part.Hollow(face);
        var size = _say.Size(EdgeSize(face));
        var edges = ShopTalk.The(faces.Count, "edge");
        return Cut(face.Kind switch
        {
            SurfaceKind.Plane => $"Cut {ShopTalk.The(faces.Count, "sloped face")}{Of(faces)}, {ShopTalk.Degrees(Math.Acos(Math.Min(1, face.Normal.Dot(up))))} from flat and {size} wide, with a chamfer mill.",
            SurfaceKind.Cone => $"Chamfer {edges}{Of(faces)}, {size} wide at {ShopTalk.Degrees(face.HalfAngle)}, with a {(hollow ? "countersink" : "chamfer mill")}.",
            _ when hollow => $"Cut the R{size} inside {(faces.Count == 1 ? "fillet" : "fillets")}{Of(faces)} with a ball end mill, or one with that corner radius.",
            _ => $"Round over {edges}{Of(faces)}, R{size}, with a corner-rounding end mill.",
        }, faces);
    }
}
