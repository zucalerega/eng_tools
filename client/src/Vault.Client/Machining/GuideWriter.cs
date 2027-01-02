namespace Vault.Client.Machining;

/// <summary>
/// Writes a plan up as steps: the stock, then each machine with the part held one way, what to cut there, in order, and
/// with what. Faces that belong to one thing (a hole and its counterbore, a pocket's walls and floor) go in one line.
/// </summary>
internal sealed partial class GuideWriter
{
    public const string SheetMetalNote =
        "This is a sheet metal part, and none of these machines bends. The guide cuts it from solid; to bend it instead, cut its flat pattern on the waterjet, then use a brake.";

    private const double Inch = Capability.Inch;
    private const double MillSpeed = 3000; // the fastest these say to run, whatever the cutter's size allows
    private const double LatheSpeed = 1500;

    private readonly PartReading _part;
    private readonly Capability _able;
    private readonly Plan _plan;
    private readonly Shop _shop;
    private readonly ShopTalk _say;
    private readonly Dictionary<Setup, List<int>> _leftTo = new Dictionary<Setup, List<int>>();
    private readonly List<string> _notes = new List<string>();
    private bool _oneFinishedFace; // whether there's a machined side yet to hold the part against

    public GuideWriter(PartReading part, Capability able, Plan plan, Shop shop)
    {
        (_part, _able, _plan, _shop, _say) = (part, able, plan, shop, new ShopTalk(part.Shape));
        foreach (var setup in plan.Setups)
        {
            _leftTo[setup] = new List<int>();
        }
        for (var element = 0; element < able.Elements; element++)
        {
            foreach (var setup in Leave(element))
            {
                _leftTo[setup].Add(element);
            }
        }
    }

    private PartShape Shape => _part.Shape;

    // What's left on each sawn side, to clean up.
    private double Facing => Shape.Inches ? Inch / 16 : 2;

    // How much of a bar the lathe's chuck holds.
    private double Grip => Shape.Inches ? Inch : 25;

    public MachiningGuide Write()
    {
        var steps = new List<GuideStep>();
        var stock = Stock(steps);
        foreach (var setup in _plan.Setups)
        {
            var faces = FacesOf(setup);
            switch (setup.Job)
            {
                case Job.Waterjet when faces.Count > 0:
                    steps.Add(Jet(setup, faces));
                    break;
                case Job.Saw when faces.Count > 0:
                    steps.Add(SawToShape(faces));
                    break;
                case Job.Turn when faces.Count > 0:
                    steps.AddRange(Turn(setup, faces));
                    break;
                case Job.Square when faces.Count > 0:
                    steps.Add(SquareUp(faces));
                    break;
                case Job.Mill when _leftTo[setup].Count > 0:
                    steps.Add(Mill(setup, faces));
                    break;
            }
            _oneFinishedFace |= faces.Count > 0;
        }
        steps.Add(Bench());
        if (Shape.SheetMetal)
        {
            _notes.Insert(0, SheetMetalNote);
        }
        if (_say.KnowsMaterial && steps.Any(step => (step.Hold + string.Concat(step.Operations.Select(cut => cut.Text))).Contains(" rpm")))
        {
            _notes.Add("Speeds are starting points for high-speed-steel cutters: go by your shop's charts, and slow down if it chatters or squeals.");
        }
        else if (!_say.KnowsMaterial)
        {
            _notes.Add(string.IsNullOrEmpty(Shape.Material)
                ? "The part has no material in SolidWorks, so there are no speeds here. Give it one, then click Read again."
                : $"There are no speeds here for {Shape.Material}: go by your shop's charts.");
        }
        _notes.Add("Front, Back, Top, Bottom, Left, and Right are the sides you see in SolidWorks' views of those names.");
        _notes.Add("The guide goes by the model's shape alone: check the drawing for tolerances, finishes, and threads the model doesn't show.");
        return new MachiningGuide(
            Shape.Name,
            Shape.Material ?? "",
            _say.Overall(_part),
            ShopTalk.Named(_shop.Machines, _shop.CncMill),
            stock,
            steps,
            Array.Empty<MachiningProblem>(),
            _notes);
    }

    // Which setups a face or corner is left to: one that makes all of it, where there is one, else all that add to it.
    private IEnumerable<Setup> Leave(int element)
    {
        if (_able.Done(element, _plan.Stock.Has[element]))
        {
            return Enumerable.Empty<Setup>();
        }
        var whole = _plan.Setups.Where(setup => _able.Done(element, setup.Cuts[element])).ToList();
        if (whole.Count > 0)
        {
            // A small hole is truer drilled than cut by the jet, where there's drilling to do anyway; and a saw's cut
            // is rough, so it's the last to be left anything.
            var hole = element < Shape.Faces.Count && _part.RoundOf(Shape.Faces[element]) is { Hollow: true, Whole: true } round && round.Diameter <= Inch / 2;
            var best = hole ? whole.FirstOrDefault(setup => setup.Job is Job.Mill or Job.Turn) : null;
            return new[] { best ?? whole.OrderBy(setup => setup.Job).First() };
        }
        var (left, parts) = (_able.Whole[element] & ~_plan.Stock.Has[element], new List<Setup>());
        foreach (var setup in _plan.Setups.Where(setup => setup.Job != Job.Hand))
        {
            if ((setup.Cuts[element] & left) != 0)
            {
                parts.Add(setup);
                left &= ~setup.Cuts[element];
            }
        }
        return parts;
    }

    private List<PartFace> FacesOf(Setup setup) => _leftTo[setup].Where(i => i < Shape.Faces.Count).Select(i => Shape.Faces[i]).ToList();

    private static GuideOperation Cut(string text, IEnumerable<PartFace> faces) => new GuideOperation(text, faces.Select(face => face.Index));

    // --- the stock, and sawing it --------------------------------------------------------------------

    private string Stock(List<GuideStep> steps)
    {
        var stock = _plan.Stock;
        var material = string.IsNullOrEmpty(Shape.Material) ? "" : $", {Shape.Material}";
        string what, cut;
        switch (stock.Kind)
        {
            case StockKind.RoundBar:
                var turned = _plan.Setups.Any(setup => setup.Job == Job.Turn);
                var bar = stock.AsDrawn ? stock.Bar!.Diameter : MachiningPlanner.NextBar(stock.Bar!.Diameter + Facing, Shape.Inches);
                var length = Whole(_part.Size(stock.Way) + (2 * Facing) + (turned ? Grip : 0));
                what = $"Round bar, {_say.Bought(bar)} diameter, {_say.Standard(length)} long{material}";
                cut = $"Cut the bar {_say.Standard(length)} long" + (turned ? $": {_say.Standard(Grip)} of it is for the lathe's chuck to hold." : ".");
                NeedsSize(stock.AsDrawn, "a round bar", bar);
                break;
            case StockKind.Plate:
                var thick = _part.Size(stock.Way);
                var plate = stock.AsDrawn ? thick : MachiningPlanner.NextSize(thick + Facing, Shape.Inches);
                var (long1, short1) = Across(stock.Way);
                var room = _plan.Setups.Any(setup => setup.Job == Job.Waterjet) ? 8 * Facing : Facing;
                what = $"{_say.Bought(plate)} plate, at least {_say.Stock(Whole(long1 + (2 * room)), Whole(short1 + (2 * room)))}{material}";
                cut = $"Cut a blank at least {_say.Stock(Whole(long1 + (2 * room)), Whole(short1 + (2 * room)))}, if the plate is bigger than the machine takes.";
                NeedsSize(stock.AsDrawn, "plate", plate);
                break;
            case StockKind.Block when stock.AsDrawn:
                var sides = new[] { _part.Frame.X, _part.Frame.Y, _part.Frame.Z }.Where(way => !way.Parallel(stock.Way)).Select(_part.Size).OrderByDescending(size => size).ToList();
                var end = _shop.Has(Machines.Mill) || _shop.Has(Machines.Lathe) ? Whole(_part.Size(stock.Way) + (2 * Facing)) : _part.Size(stock.Way);
                what = $"Flat bar, {_say.Bought(sides[0])} × {_say.Bought(sides[1])}, {_say.Standard(end)} long{material}";
                cut = $"Cut the bar {_say.Standard(end)} long.";
                sides.ForEach(side => NeedsSize(true, "bar", side));
                break;
            default:
                var over = new[] { _part.Frame.X, _part.Frame.Y, _part.Frame.Z }.Select(way => Whole(_part.Size(way) + (2 * Facing))).OrderByDescending(size => size).ToArray();
                what = $"Block, at least {_say.Stock(over)}{material}";
                cut = $"Saw a block {_say.Stock(over)}: about {_say.Standard(Facing)} over on every side, to clean up.";
                break;
        }
        if (_shop.Has(Machines.Bandsaw))
        {
            steps.Add(new GuideStep("Bandsaw", "Cut the stock", "Mark the cut with a scribe or a marker, and saw just outside the line.", new[] { new GuideOperation(cut, Enumerable.Empty<int>()) }));
        }
        else if (stock.Kind != StockKind.Plate)
        {
            _notes.Add("Get the stock cut to that size where you buy it: there's no saw among the machines you picked.");
        }
        return what;
    }

    // A length to saw to: the next 1/16 in, or millimeter.
    private double Whole(double length)
    {
        var step = Shape.Inches ? Inch / 16 : 1;
        return Math.Ceiling((length / step) - 0.01) * step;
    }

    private void NeedsSize(bool asDrawn, string what, double size)
    {
        if (asDrawn && !MachiningPlanner.Comes(size))
        {
            _notes.Add($"{ShopTalk.Capital(what)} doesn't usually come {_say.Size(size)} {(what == "a round bar" ? "across" : "thick")}, and nothing here cuts it to that: change the part to a size it comes in, or find some that is.");
        }
    }

    private (double Long, double Short) Across(Vec way)
    {
        var x = new[] { _part.Frame.X, _part.Frame.Y, _part.Frame.Z }.First(axis => Math.Abs(axis.Dot(way)) < 0.1);
        var (a, b) = (_part.Size(x), _part.Size(way.Cross(x).Unit()));
        return a >= b ? (a, b) : (b, a);
    }

    private GuideStep SawToShape(List<PartFace> faces)
    {
        _notes.Add($"Sawn sides are rough, and good to about {_say.Standard(Shape.Inches ? Inch / 32 : 1)}: file or sand them to the line.");
        var curves = faces.Where(face => face.Kind == SurfaceKind.Cylinder).ToList();
        var straight = faces.Except(curves).ToList();
        var cuts = new List<GuideOperation>();
        if (straight.Count > 0)
        {
            cuts.Add(Cut($"Saw the {ShopTalk.Count(straight.Count, "straight side")}{Of(straight)}, a little outside the line, then file to it.", straight));
        }
        if (curves.Count > 0)
        {
            cuts.Add(Cut($"Follow the {ShopTalk.Count(curves.Count, "wide curve")}{Of(curves)} with a narrow blade.", curves));
        }
        return new GuideStep("Bandsaw", "Saw it to shape", "Lay out the outline on the stock: a print of the drawing at full size, glued on, works well. Keep the part flat on the table.", cuts);
    }

    // --- the waterjet --------------------------------------------------------------------------------

    private GuideStep Jet(Setup setup, List<PartFace> faces)
    {
        var cuts = new List<GuideOperation>();
        var holes = faces.Where(face => _part.RoundOf(face) is { Hollow: true, Whole: true }).ToList();
        foreach (var size in Alike(holes, face => face.Radius).OrderBy(size => size.Key))
        {
            var count = size.Select(face => _part.RoundOf(face)).Distinct().Count();
            cuts.Add(Cut($"Cut the {(count == 1 ? "" : count.ToString(System.Globalization.CultureInfo.InvariantCulture) + " ")}Ø{_say.Size(2 * size.Key)} {(count == 1 ? "hole" : "holes")}{Of(size)}.", size));
        }
        var (inside, outside) = (new List<List<PartFace>>(), new List<PartFace>());
        foreach (var loop in Touching(faces.Except(holes).ToList()))
        {
            if (loop.Any(face => Outside(face, setup.Way)))
            {
                outside.AddRange(loop);
            }
            else
            {
                inside.Add(loop);
            }
        }
        if (inside.Count > 0)
        {
            cuts.Add(Cut($"Cut the {(inside.Count == 1 ? "opening" : ShopTalk.Count(inside.Count, "opening"))} inside the outline{Of(inside.SelectMany(loop => loop))}.", inside.SelectMany(loop => loop)));
        }
        if (outside.Count > 0)
        {
            var (longer, shorter) = Across(setup.Way);
            cuts.Add(Cut($"Cut the outline last, {_say.Sizes(longer, shorter)}, so the plate holds the part still until then. Leave a small tab or two if it could tip into the tank.", outside));
        }
        if (_able.Corners.Any(corner => Math.Abs(corner.Spots[0].Along.Dot(setup.Way)) > 0.98
            && faces.Any(face => face.Index == corner.Edge.FaceA) && faces.Any(face => face.Index == corner.Edge.FaceB)))
        {
            _notes.Add($"Sharp inside corners come off the waterjet with about R{_say.Size(_shop.WaterjetKerf * Inch / 2)}: file them if something square has to fit.");
        }
        return new GuideStep(
            "Waterjet",
            "Cut the shape from plate",
            $"Clamp the plate flat, {_say.Side(_say.Up(setup.Way))} up. For the cutting file, right-click that face in SolidWorks and choose Export to DXF / DWG.",
            cuts);
    }

    // Whether a wall is on the part's outside: from somewhere on it, there's nothing of the part in front. Level with it,
    // seen from a way: a pocket's wall with draft faces the other wall, though it leans back enough to look out over it.
    private bool Outside(PartFace face, Vec up) =>
        _part.Spots[face.Index].Any(spot => !_part.Solid.Blocks(spot.At + (spot.Normal * _part.Skin), spot.Normal.Across(up).Unit()));

    // --- the bench -----------------------------------------------------------------------------------

    private GuideStep Bench()
    {
        var cuts = new List<GuideOperation>();
        var hand = _plan.Setups.FirstOrDefault(setup => setup.Job == Job.Hand) is { } byHand ? FacesOf(byHand) : new List<PartFace>();
        var threads = hand.Where(Capability.ModeledThread).ToList();
        foreach (var thread in threads.GroupBy(face => face.Feature))
        {
            cuts.Add(Cut($"Cut the thread{Of(thread)} with a tap or a die: {thread.First().Thread}.", thread));
        }
        var breaks = hand.Except(threads).ToList();
        var (rounded, flat) = (breaks.Where(face => face.Kind is not (SurfaceKind.Plane or SurfaceKind.Cone)).ToList(), breaks.Where(face => face.Kind is SurfaceKind.Plane or SurfaceKind.Cone).ToList());
        if (flat.Count > 0)
        {
            cuts.Add(Cut($"File or chamfer the small edge breaks{Of(flat)}, about {_say.Size(flat.Average(_part.Width))} wide.", flat));
        }
        if (rounded.Count > 0)
        {
            cuts.Add(Cut($"Round the small edges{Of(rounded)} with a file, up to R{_say.Size(rounded.Max(face => face.Kind == SurfaceKind.Torus ? face.Minor : Math.Max(face.Radius, face.Minor)))}.", rounded));
        }
        cuts.Add(new GuideOperation("Take the burrs off every edge, clean the part, and check its sizes against the drawing.", Enumerable.Empty<int>()));
        return new GuideStep("Bench", "Finish and check", "", cuts);
    }

    // --- what goes together --------------------------------------------------------------------------

    // " (Cut-Extrude1 and Fillet2)", to find some faces by in SolidWorks' tree.
    private static string Of(IEnumerable<PartFace> faces) => ShopTalk.Features(faces) is { Length: > 0 } names ? $" ({names})" : "";

    private static string? ThreadOf(IEnumerable<PartFace> faces) => faces.Select(face => face.Thread).FirstOrDefault(name => name != null);

    // The drill for a tapped hole: its own size, or, where the model has it as wide as the thread is outside, the tap's.
    private (string Name, bool Exact, double Size) Tapped(Round hole, string thread) =>
        _say.TapDrill(thread, _shop) is { } tap && hole.Diameter > tap.Size * 1.08 ? (tap.Name, true, tap.Size) : _say.Drill(hole.Diameter, _shop);

    // Faces grouped by a size, where it's the same to a hundredth of a millimeter.
    private static IEnumerable<IGrouping<double, PartFace>> Alike(List<PartFace> faces, Func<PartFace, double> size) =>
        faces.GroupBy(face => size(faces.First(other => Math.Abs(size(other) - size(face)) < 0.01)));

    // Faces in the groups that touch each other.
    private List<List<PartFace>> Touching(List<PartFace> faces)
    {
        var groups = new List<List<PartFace>>();
        var left = new HashSet<int>(faces.Select(face => face.Index));
        while (left.Count > 0)
        {
            var (group, pending) = (new List<PartFace>(), new Stack<int>());
            pending.Push(left.Min());
            left.Remove(pending.Peek());
            while (pending.Count > 0)
            {
                var face = pending.Pop();
                group.Add(Shape.Faces[face]);
                foreach (var next in _part.FaceEdges[face].Select(edge => edge.Other(face)).Where(left.Contains).Distinct().ToList())
                {
                    left.Remove(next);
                    pending.Push(next);
                }
            }
            groups.Add(group);
        }
        return groups;
    }
}
