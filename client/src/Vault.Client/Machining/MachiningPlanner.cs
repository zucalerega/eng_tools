namespace Vault.Client.Machining;

/// <summary>What a plan starts from.</summary>
internal enum StockKind
{
    Plate,
    RoundBar,
    Block,
}

/// <summary>The stock a part could start from, and which of its faces it has already.</summary>
internal sealed class Stock
{
    public Stock(StockKind kind, Vec way, ulong[] has, double cost, Round? bar = null, bool asDrawn = false) =>
        (Kind, Way, Has, Cost, Bar, AsDrawn) = (kind, way, has, cost, bar, asDrawn);

    public StockKind Kind { get; }

    /// <summary>Through a plate; along a bar; a block's height.</summary>
    public Vec Way { get; }

    public ulong[] Has { get; }

    public double Cost { get; }

    public Round? Bar { get; }

    /// <summary>Its flat sides, or its round, are the part's own: it has to be bought to size.</summary>
    public bool AsDrawn { get; }
}

/// <summary>Stock, the setups that make the part from it, in order, and which each face is left to.</summary>
internal sealed class Plan
{
    public Plan(Stock stock, IReadOnlyList<Setup> setups, IReadOnlyList<int> undone, ulong[] cut, double cost) =>
        (Stock, Setups, Undone, Cut, Cost) = (stock, setups, undone, cut, cost);

    public Stock Stock { get; }

    public IReadOnlyList<Setup> Setups { get; }

    /// <summary>The faces and corners nothing makes.</summary>
    public IReadOnlyList<int> Undone { get; }

    /// <summary>What of each is made, all told.</summary>
    public ulong[] Cut { get; }

    public double Cost { get; }
}

/// <summary>
/// Plans how to make a part with a shop's machines. It works out what every machine can cut of the part, every way it
/// could be held (<see cref="Capability"/>); picks the stock and the fewest, easiest setups that between them leave
/// every face and inside corner; and writes them up in order. A face or a corner none of them can cut means the part
/// can't be made as it is, and the guide says which, why, and what would change that, instead of steps.
/// </summary>
public static class MachiningPlanner
{
    // Plate and bar thicknesses and diameters stock comes in: inches, then millimeters.
    private static readonly double[] InchPlates = { 0.0625, 0.08, 0.09, 0.1, 0.125, 0.16, 0.1875, 0.25, 0.3125, 0.375, 0.5, 0.625, 0.75, 0.875, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6 };
    private static readonly double[] MetricPlates = { 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 16, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 100, 120, 150 };

    /// <summary>
    /// How to make a part, or why these machines can't. It takes a second or two for a part with hundreds of faces;
    /// nothing in it is SolidWorks', so it can run on any thread.
    /// </summary>
    /// <exception cref="ArgumentException">There's nothing to plan: no solid, or no machine.</exception>
    public static MachiningGuide Plan(PartShape shape, Shop shop)
    {
        if (shape.Faces.Sum(face => face.Count) == 0 || shape.Faces.Sum(face => face.Area) <= 0)
        {
            throw new ArgumentException($"{shape.Name} has no solid body to machine.", nameof(shape));
        }
        if ((shop.Machines & Machines.All) == Machines.None)
        {
            throw new ArgumentException("Pick at least one machine.", nameof(shop));
        }
        var part = new PartReading(shape);
        var able = new Capability(part, shop);
        var plan = Best(part, able, shop);
        return plan.Undone.Count > 0
            ? new ProblemWriter(part, able, plan, shop, With).Write()
            : new GuideWriter(part, able, plan, shop).Write();

        // Which of these faces and corners the shop could make if it had something else too.
        ISet<int> With(Shop other)
        {
            var undone = Best(part, new Capability(part, other), other).Undone;
            return new HashSet<int>(plan.Undone.Except(undone));
        }
    }

    /// <summary>The best plan there is: the one that leaves the least unmade, then the easiest.</summary>
    private static Plan Best(PartReading part, Capability able, Shop shop)
    {
        var setups = able.Setups();
        Plan? best = null;
        foreach (var stock in Stocks(part, able, shop))
        {
            var plan = From(stock, setups, able, shop);
            if (best == null || plan.Undone.Count < best.Undone.Count || (plan.Undone.Count == best.Undone.Count && plan.Cost < best.Cost - 1e-9))
            {
                best = plan;
            }
        }
        return best!;
    }

    // --- stock -------------------------------------------------------------------------------------

    private static IEnumerable<Stock> Stocks(PartReading part, Capability able, Shop shop)
    {
        var machined = shop.Has(Machines.Mill) || shop.Has(Machines.Lathe);
        var frame = new[] { part.Frame.Z, part.Frame.X, part.Frame.Y };
        // A round bar along each shaft, a little over size to turn down; or, with no lathe, of the shaft's own size.
        foreach (var shaft in part.Rounds.Where(round => !round.Hollow && round.Whole && round.Radius > part.Reach(round.On, round.Axis) - 0.02).Take(3))
        {
            yield return new Stock(StockKind.RoundBar, shaft.Axis, able.AsStock(Array.Empty<Vec>()), 2, shaft);
            yield return new Stock(StockKind.RoundBar, shaft.Axis, able.AsStock(Array.Empty<Vec>(), shaft), Bought(shaft.Diameter, shop.Has(Machines.Lathe)), shaft, asDrawn: true);
        }
        // Plate as thick as the part, whose two sides stay as they come; or thicker, to machine down. A part is cut lying
        // flat if it can be: standing on its edge, it takes plate many times thicker, slow to cut and dear to buy.
        var thinnest = frame.Min(part.Size);
        foreach (var way in frame)
        {
            if (shop.Has(Machines.Waterjet) || !machined)
            {
                var thick = 4 * Math.Log(part.Size(way) / thinnest, 2);
                yield return new Stock(StockKind.Plate, way, able.AsStock(new[] { way }), Bought(part.Size(way), machined) + thick, asDrawn: true);
                yield return new Stock(StockKind.Plate, way, able.AsStock(Array.Empty<Vec>()), 4 + thick);
            }
        }
        // A sawn block, over size all around; or flat bar, whose four sides stay as they come.
        yield return new Stock(StockKind.Block, part.Frame.Z, able.AsStock(Array.Empty<Vec>()), 5);
        foreach (var way in frame)
        {
            var sides = frame.Where(side => !side.Parallel(way)).ToList();
            var cost = sides.Sum(side => Bought(part.Size(side), machined)) + (shop.Has(Machines.Mill) ? 8 : 2);
            yield return new Stock(StockKind.Block, way, able.AsStock(sides), cost, asDrawn: true);
        }
    }

    // What it costs a plan to need stock of just this size: little, for one it comes in; more than machining it, else.
    private static double Bought(double size, bool machined) => Comes(size) ? 2 : machined ? 30 : 5;

    /// <summary>Whether stock comes in a size, in inches or in millimeters: 1/4 in plate is 1/4 in plate, whatever the drawing's in.</summary>
    internal static bool Comes(double size) => (StandardSize(size, true) ?? StandardSize(size, false)) != null;

    /// <summary>The size stock comes in that this is, in millimeters, or null for a size it doesn't come in.</summary>
    internal static double? StandardSize(double size, bool inches)
    {
        var sizes = inches ? InchPlates.Select(plate => plate * Capability.Inch) : MetricPlates;
        var nearest = sizes.OrderBy(plate => Math.Abs(plate - size)).First();
        return Math.Abs(nearest - size) <= 0.03 ? nearest : null;
    }

    /// <summary>The next size stock comes in that's at least this, in millimeters; past the largest, the next half inch or 10 mm.</summary>
    internal static double NextSize(double atLeast, bool inches)
    {
        var sizes = inches ? InchPlates.Select(plate => plate * Capability.Inch) : MetricPlates;
        var step = inches ? Capability.Inch / 2 : 10;
        return sizes.Where(size => size >= atLeast - 0.01).DefaultIfEmpty(Math.Ceiling((atLeast - 0.01) / step) * step).Min();
    }

    /// <summary>The next diameter round bar comes in that's at least this, in millimeters.</summary>
    internal static double NextBar(double atLeast, bool inches)
    {
        var step = !inches ? 5 : atLeast <= 2 * Capability.Inch ? Capability.Inch / 8 : atLeast <= 4 * Capability.Inch ? Capability.Inch / 4 : Capability.Inch / 2;
        return Math.Ceiling((atLeast - 0.01) / step) * step;
    }

    // --- setups ------------------------------------------------------------------------------------

    // The setups that make the part from stock: the one the stock's for, then whichever makes the most of what's left for
    // its trouble, until nothing more can be made; then without any the others turn out to cover.
    private static Plan From(Stock stock, List<Setup> setups, Capability able, Shop shop)
    {
        var byHand = setups.FirstOrDefault(setup => setup.Job == Job.Hand);
        var pool = setups.Where(setup => setup.Job != Job.Hand && Suits(setup, stock)).ToList();
        var chosen = new List<Setup>();
        var cut = (ulong[])stock.Has.Clone();
        bool ByHand(int element) => byHand != null && byHand.Cuts[element] != 0;
        void Choose(Setup setup)
        {
            chosen.Add(setup);
            pool.Remove(setup);
            for (var i = 0; i < cut.Length; i++)
            {
                cut[i] |= setup.Cuts[i];
            }
        }
        if (pool.FirstOrDefault(setup => IsFor(setup, stock)) is { } first)
        {
            Choose(first);
        }
        while (true)
        {
            var (best, most) = ((Setup?)null, 0.0);
            foreach (var setup in pool)
            {
                var gain = 0.0;
                for (var i = 0; i < cut.Length; i++)
                {
                    var added = setup.Cuts[i] & ~cut[i];
                    if (added == 0 || ByHand(i) || able.Done(i, cut[i]))
                    {
                        continue;
                    }
                    gain += able.Done(i, cut[i] | setup.Cuts[i]) ? 1 : 0.3 * Capability.Ones(added) / Capability.Ones(able.Whole[i]);
                }
                if (gain / setup.Cost > most + 1e-9)
                {
                    (best, most) = (setup, gain / setup.Cost);
                }
            }
            if (best == null)
            {
                break;
            }
            Choose(best);
        }
        // The last chosen were chosen for the least, so what a cheaper set doesn't need goes the dearest first.
        foreach (var setup in chosen.OrderByDescending(setup => setup.Cost).ToList())
        {
            var without = (ulong[])stock.Has.Clone();
            foreach (var other in chosen.Where(other => other != setup))
            {
                for (var i = 0; i < without.Length; i++)
                {
                    without[i] |= other.Cuts[i];
                }
            }
            if (Enumerable.Range(0, cut.Length).All(i => ByHand(i) || able.Done(i, without[i]) || (!able.Done(i, cut[i]) && without[i] == cut[i])))
            {
                chosen.Remove(setup);
                cut = without;
            }
        }
        var handed = Enumerable.Range(0, cut.Length).Count(i => ByHand(i) && !able.Done(i, cut[i]));
        if (byHand != null)
        {
            for (var i = 0; i < cut.Length; i++)
            {
                cut[i] |= byHand.Cuts[i];
            }
            chosen.Add(byHand);
        }
        var undone = Enumerable.Range(0, cut.Length).Where(i => !able.Done(i, cut[i])).ToList();
        // Machines in the order a part goes through a shop, the setup that cuts the most first on each.
        var ordered = chosen.OrderBy(setup => setup.Job == Job.Saw ? Job.Stock : setup.Job)
            .ThenByDescending(setup => Enumerable.Range(0, cut.Length).Count(i => able.Done(i, setup.Cuts[i]))).ToList();
        return new Plan(stock, ordered, undone, cut, stock.Cost + chosen.Sum(setup => setup.Cost) + (0.5 * handed));
    }

    // The jet cuts plate, square through it; a block's side or a bar could go under it too, but nobody would.
    private static bool Suits(Setup setup, Stock stock) =>
        setup.Job != Job.Waterjet || (stock.Kind == StockKind.Plate && setup.Way.Parallel(stock.Way));

    // The setup a kind of stock is for: turning, for bar, and the jet, for plate.
    private static bool IsFor(Setup setup, Stock stock) => stock.Kind switch
    {
        StockKind.RoundBar => setup.Job == Job.Turn && !stock.AsDrawn && setup.Way.Parallel(stock.Way) && (setup.On - stock.Bar!.On).Across(stock.Way).Length < 0.02,
        StockKind.Plate => setup.Job == Job.Waterjet,
        _ => false,
    };
}
