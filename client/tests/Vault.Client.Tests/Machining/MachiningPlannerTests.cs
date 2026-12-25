using Vault.Client.Machining;
using static Vault.Client.Tests.Machining.TestSolids;

namespace Vault.Client.Tests.Machining;

public sealed class MachiningPlannerTests
{
    private static readonly Loop Block = Loop.Rectangle(0, 0, In(3), In(2));

    private static double In(double inches) => inches * Inch;

    private static MachiningGuide Plan(PartShape shape, Machines machines = Machines.All, bool cnc = false) =>
        MachiningPlanner.Plan(shape, new Shop { Machines = machines, CncMill = cnc });

    private static PartShape Plate(double thick = 0.25, params Loop[] openings) => Stack([new Slice(In(thick), Block, openings)]);

    // A block with an opening sunk into it from the front.
    private static PartShape Sunk(Loop opening, double deep = 0.5, double under = 0.5, string? thread = null, double threaded = 0) =>
        Stack([new Slice(In(under), Block), new Slice(In(deep), Block, opening)], thread: thread, threaded: threaded);

    // The same part, with a thread on its round faces that are this many inches across.
    private static PartShape Threaded(PartShape part, string thread, params double[] across) => new PartShape(
        part.Name,
        part.Faces.Select(face => new PartFace(
            face.Kind,
            face.Triangles.ToArray(),
            null,
            face.Origin,
            face.Axis,
            face.Radius,
            feature: face.Feature,
            thread: face.Kind == SurfaceKind.Cylinder && across.Any(size => Math.Abs((2 * face.Radius) - In(size)) < 0.01) ? thread : null)).ToList(),
        part.Edges,
        part.Material);

    // The same with a pocket 0.5 in deep, whose walls lean out as they go up by some degrees of draft, or in.
    private static PartShape Drafted(double degrees)
    {
        var by = In(0.5) * Math.Tan(degrees * Math.PI / 180);
        PartShape Pocket(double wider) => Sunk(Loop.Rectangle(In(0.9) - wider, In(0.5) - wider, In(1.2) + (2 * wider), In(1) + (2 * wider), In(0.25) + wider));
        return Leaning(Pocket(0), Pocket(by), degrees);
    }

    private static List<string> Used(MachiningGuide guide) => guide.Steps.Select(step => step.Machine).Distinct().ToList();

    private static string Text(MachiningGuide guide) =>
        string.Join("\n", guide.Steps.SelectMany(step => step.Operations.Select(cut => cut.Text).Prepend($"[{step.Machine}] {step.Title}. {step.Hold}")));

    // Every face is cut by some step, but for flat outsides, and a bar's own round, that stock can have already.
    private static void MakesAllOf(PartShape shape, MachiningGuide guide)
    {
        Assert.True(guide.CanBeMade, string.Join("\n", guide.Problems.Select(problem => $"{problem.Title}: {problem.Why}")));
        Assert.NotEmpty(guide.Stock);
        var cut = guide.Steps.SelectMany(step => step.Faces).ToHashSet();
        foreach (var face in shape.Faces.Where(face => !cut.Contains(face.Index)))
        {
            var at = face.Corners().First().Dot(face.Normal);
            var outside = face.Kind == SurfaceKind.Plane && shape.Faces.SelectMany(other => other.Corners()).All(corner => corner.Dot(face.Normal) < at + 0.01);
            var bar = face.Kind == SurfaceKind.Cylinder && guide.Stock.StartsWith("Round bar", StringComparison.Ordinal);
            Assert.True(outside || bar, $"Nothing cuts face {face.Index} ({face.Feature})");
        }
    }

    // One problem, about these machines and this part, that says what and where.
    private static MachiningProblem OneProblem(MachiningGuide guide, string title)
    {
        Assert.False(guide.CanBeMade);
        Assert.Empty(guide.Steps);
        Assert.Empty(guide.Stock);
        var problem = Assert.Single(guide.Problems);
        Assert.Equal(title, problem.Title);
        Assert.NotEmpty(problem.Faces);
        Assert.NotEmpty(problem.Fix);
        return problem;
    }

    // --- parts that can be made ---------------------------------------------------------------------

    [Fact]
    public void AFlatPlateWithHolesGoesOnTheWaterjet()
    {
        var plate = Plate(0.25, Loop.Circle(In(0.5), In(0.5), In(0.5)), Loop.Circle(In(2.5), In(0.5), In(0.5)), Loop.Rectangle(In(1), In(1), In(1), In(0.5)));
        var guide = Plan(plate, Machines.Waterjet | Machines.Bandsaw);

        MakesAllOf(plate, guide);
        Assert.StartsWith("1/4 in plate", guide.Stock, StringComparison.Ordinal);
        Assert.Equal(["Bandsaw", "Waterjet", "Bench"], Used(guide));
        Assert.Contains("2 Ø0.5 in holes (Cut)", Text(guide), StringComparison.Ordinal);
        Assert.Contains("Cut the outline last, 3 × 2 in", Text(guide), StringComparison.Ordinal);
        Assert.Contains(guide.Notes, note => note.StartsWith("Sharp inside corners come off the waterjet", StringComparison.Ordinal));
    }

    [Fact]
    public void ATappedHoleIsDrilledAndNotJetted()
    {
        var hole = Loop.Circle(In(0.5), In(0.5), In(0.201));
        var block = Sunk(hole, thread: "1/4-20 UNC", threaded: In(0.201));
        var guide = Plan(block);

        MakesAllOf(block, guide);
        Assert.Contains("drill Ø0.201 in (#7) 0.5 in deep", Text(guide), StringComparison.Ordinal);
        Assert.Contains("tap 1/4-20 UNC", Text(guide), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("1/4-20", true, "0.201 in (#7)")]
    [InlineData("1/4-20 UNC", true, "0.201 in (#7)")]
    [InlineData("#10-32", true, "0.159 in (#21)")]
    [InlineData("1/2-13", true, "0.4219 in (27/64)")]
    [InlineData("1-8", true, "0.875 in (7/8)")]
    [InlineData("1-1/4-7", true, "1.107 in")] // no drill's that large
    [InlineData("M6x1.0", false, "5 mm")]
    [InlineData("M8x1.25", false, "6.8 mm")]
    [InlineData("M12 X 1.75", false, "10.3 mm")]
    [InlineData("Special", true, null)]
    [InlineData("M6", false, null)]
    public void AThreadHasItsTapDrill(string thread, bool inches, string? drill) =>
        Assert.Equal(drill, new ShopTalk(Stack([new Slice(10, Block)], inches: inches)).TapDrill(thread, new Shop())?.Name);

    [Fact]
    public void AThreadDrawnAsAWiderHoleIsTappedAndNotCounterbored()
    {
        // The Hole Wizard draws a thread this way: the drill's hole, and, as deep as the thread, one as wide as it is.
        var block = Stack(
            [new Slice(In(0.4), Block), new Slice(In(0.1), Block, Loop.Circle(In(0.5), In(0.5), In(0.201))), new Slice(In(0.5), Block, Loop.Circle(In(0.5), In(0.5), In(0.25)))]);
        var guide = Plan(Threaded(block, "1/4-20", 0.201, 0.25));

        Assert.Contains("center-drill, then drill Ø0.201 in (#7) 0.6 in deep", Text(guide), StringComparison.Ordinal);
        Assert.Contains("tap 1/4-20, 0.5 in deep", Text(guide), StringComparison.Ordinal);
        Assert.DoesNotContain("counterbore", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void AHoleDrawnAsWideAsItsThreadGetsTheTapsDrill()
    {
        var guide = Plan(Sunk(Loop.Circle(In(0.5), In(0.5), In(0.25)), thread: "1/4-20", threaded: In(0.25)));

        Assert.Contains("drill Ø0.201 in (#7) 0.5 in deep", Text(guide), StringComparison.Ordinal);
        Assert.Contains("tap 1/4-20", Text(guide), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(Machines.Mill | Machines.Bandsaw, "bore, with a boring head, to Ø1.107 in, 0.5 in deep; tap 1-1/4-7")]
    [InlineData(Machines.Lathe | Machines.Bandsaw, "Bore Ø1.107 in to 0.5 in from the end")]
    public void AThreadTooWideToDrillForIsBoredAndTapped(Machines machines, string says)
    {
        var part = machines.HasFlag(Machines.Mill)
            ? Sunk(Loop.Circle(In(1.5), In(1), In(1.25)), thread: "1-1/4-7", threaded: In(1.25))
            : Threaded(Turned([(0, 0), (In(1), 0), (In(1), In(2)), (In(0.625), In(2)), (In(0.625), In(1.5)), (0, In(1.5))]), "1-1/4-7", 1.25);
        var guide = Plan(part, machines);

        Assert.Contains(says, Text(guide), StringComparison.OrdinalIgnoreCase);
        Assert.Contains("tap", Text(guide), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void ACounterboreOverATappedHoleIsStillOne()
    {
        var block = Stack(
            [new Slice(In(0.4), Block), new Slice(In(0.4), Block, Loop.Circle(In(0.5), In(0.5), In(0.201))), new Slice(In(0.2), Block, Loop.Circle(In(0.5), In(0.5), In(0.5)))]);
        var guide = Plan(Threaded(block, "1/4-20", 0.201));

        Assert.Contains("tap 1/4-20; counterbore Ø0.5 in, 0.2 in deep", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void OnTheLatheAThreadIsTappedAndNotBored()
    {
        var shaft = Turned([(0, In(0)), (In(0.75), 0), (In(0.75), In(2)), (In(0.125), In(2)), (In(0.125), In(1.5)), (In(0.1005), In(1.5)), (In(0.1005), In(1.4)), (0, In(1.4))]);
        var guide = Plan(Threaded(shaft, "1/4-20", 0.201, 0.25), Machines.Lathe | Machines.Bandsaw);

        Assert.True(guide.CanBeMade, Text(guide));
        Assert.Contains("drill Ø0.201 in (#7) to 0.6 in from the end", Text(guide), StringComparison.Ordinal);
        Assert.Contains("Tap it 1/4-20, to 0.5 in from the end.", Text(guide), StringComparison.Ordinal);
        Assert.DoesNotContain("Bore Ø0.25", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void HolesAlikeAreOneLineWithTheirCounterbores()
    {
        Loop[] At(double size) => [Loop.Circle(In(0.5), In(0.5), In(size)), Loop.Circle(In(2.5), In(0.5), In(size))];
        var block = Stack([new Slice(In(0.75), Block, At(0.257)), new Slice(In(0.25), Block, At(0.4375))]);
        var guide = Plan(block, Machines.Mill | Machines.Bandsaw);

        MakesAllOf(block, guide);
        Assert.Equal("Block, at least 3-1/8 × 2-1/8 × 1-1/8 in, 6061 Alloy", guide.Stock);
        Assert.Contains("2 holes alike (Cut and Floor): center-drill, then drill Ø0.257 in (letter F) through", Text(guide), StringComparison.Ordinal);
        Assert.Contains("counterbore Ø0.438 in, 0.25 in deep", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void AStepIsMilledAfterTheBlockIsSquared()
    {
        var part = Stack([new Slice(In(0.5), Block), new Slice(In(0.5), Loop.Rectangle(0, 0, In(3), In(1)))]);
        var guide = Plan(part, Machines.Mill | Machines.Bandsaw);

        MakesAllOf(part, guide);
        Assert.Equal(["Cut the stock", "Square up the block", "Mill from the Front", "Finish and check"], guide.Steps.Select(step => step.Title));
        Assert.Contains("Mill the step (Boss and Floor)", Text(guide), StringComparison.Ordinal);
        Assert.Contains("down to 0.5 in below the top", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void APocketWithRoundedCornersSaysWhichCutterFitsThem()
    {
        var part = Sunk(Loop.Rectangle(In(0.75), In(0.5), In(1.5), In(1), In(0.125)));
        var guide = Plan(part, Machines.Mill);

        MakesAllOf(part, guide);
        Assert.Contains("Mill the pocket (Cut and Floor), 1 × 1.5 in, down to 0.5 in below the top, with an end mill 1/4 in wide or less", Text(guide), StringComparison.Ordinal);
        Assert.Contains("Its inside corners are R0.125 in.", Text(guide), StringComparison.Ordinal);
        Assert.Contains(guide.Notes, note => note.Contains("no saw", StringComparison.Ordinal));
    }

    [Fact]
    public void AShaftIsTurnedFromTheEndWithNothingWiderInTheWay()
    {
        // Wide in the middle: each end's steps are turned with that end out of the chuck.
        var shaft = Turned([(0, 0), (In(0.25), 0), (In(0.25), In(1)), (In(0.75), In(1)), (In(0.75), In(2)), (In(0.375), In(2)), (In(0.375), In(4)), (0, In(4))]);
        var guide = Plan(shaft, Machines.Lathe | Machines.Bandsaw);

        MakesAllOf(shaft, guide);
        Assert.StartsWith("Round bar, 1-5/8 in diameter", guide.Stock, StringComparison.Ordinal);
        var turning = guide.Steps.Where(step => step.Machine == "Lathe").ToList();
        Assert.Equal(["Turn it from the Front end", "Turn the Back end"], turning.Select(step => step.Title));
        Assert.Contains(turning[0].Operations, cut => cut.Text.StartsWith("Turn Ø0.75 in for 2 in from the end", StringComparison.Ordinal));
        Assert.Contains(turning[1].Operations, cut => cut.Text.StartsWith("Turn Ø0.5 in for 1 in from the end", StringComparison.Ordinal));
        Assert.DoesNotContain(turning[0].Operations, cut => cut.Text.Contains("Ø0.5 in", StringComparison.Ordinal));
    }

    [Fact]
    public void AMetricPartIsInMillimeters()
    {
        // A bore from the front, a hole on through, and a groove around the outside.
        var part = Turned([(5, 0), (20, 0), (20, 20), (17, 20), (17, 23), (20, 23), (20, 60), (12, 60), (12, 40), (5, 40)], inches: false, material: "AISI 304");
        var guide = Plan(part);

        MakesAllOf(part, guide);
        Assert.Equal("Round bar, 45 mm diameter, 89 mm long, AISI 304", guide.Stock);
        Assert.Contains("drill Ø10 mm through", Text(guide), StringComparison.Ordinal);
        Assert.Contains("Bore Ø24 mm to 20 mm from the end", Text(guide), StringComparison.Ordinal);
        Assert.Contains("Cut the groove (Revolve), 3 mm wide, down to Ø34 mm", Text(guide), StringComparison.Ordinal);
        Assert.DoesNotContain(" in,", Text(guide) + guide.Size, StringComparison.Ordinal);
    }

    [Fact]
    public void SidesAreNamedAsThePartsOwnViewsNameThem()
    {
        // A SolidWorks template with Z up: Front looks along X, and Top along Z.
        var plain = Stack([new Slice(In(0.5), Block), new Slice(In(0.5), Loop.Rectangle(0, 0, In(3), In(1)))]);
        var upright = new PartShape(plain.Name, plain.Faces, plain.Edges, plain.Material, front: new Vec(1, 0, 0), top: new Vec(0, 0, 1));

        Assert.Contains(Plan(plain, Machines.Mill).Steps, step => step.Title == "Mill from the Front");
        Assert.Contains(Plan(upright, Machines.Mill).Steps, step => step.Title == "Mill from the Top");
        Assert.Contains("Face Left and Right, to 2 in between them", Text(Plan(upright, Machines.Mill)), StringComparison.Ordinal);
    }

    [Fact]
    public void InchPlateIsStockForAPartInMillimeters()
    {
        // Half of 1/8 in is 3.175 mm, which rounds either way, and holes the same size stay on one line all the same.
        var holes = new[] { 0.5, 1, 1.5, 2 }.Select((x, i) => Loop.Circle(In(x), In(0.5), In(0.25) + (i * 1e-10))).ToArray();
        var plate = Stack([new Slice(In(0.25), Block, holes)], inches: false);
        var guide = Plan(plate, Machines.Waterjet | Machines.Mill);

        MakesAllOf(plate, guide);
        Assert.StartsWith("6.35 mm (1/4 in) plate, at least 109 × 83 mm", guide.Stock, StringComparison.Ordinal);
        Assert.Contains("Cut the 4 Ø6.35 mm holes", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void PlateThatsTooThickIsBroughtToSize()
    {
        var plate = Plate(0.3, Loop.Circle(In(1), In(1), In(1)));
        var guide = Plan(plate, Machines.Waterjet | Machines.Mill);

        MakesAllOf(plate, guide);
        Assert.StartsWith("3/8 in plate", guide.Stock, StringComparison.Ordinal);
        Assert.Contains(guide.Steps, step => step.Title == "Bring it to size" && step.Operations.Single().Text.Contains("to 0.3 in between them", StringComparison.Ordinal));
    }

    [Fact]
    public void WallsWithDraftGetATaperedEndMill()
    {
        // Its round corners are parts of cones, which a lathe could bore, each on its own: nobody would.
        var pocket = Drafted(5);
        var guide = Plan(pocket);

        MakesAllOf(pocket, guide);
        Assert.DoesNotContain("Lathe", Used(guide));
        Assert.Contains("Its inside corners are R0.25 in at the bottom. Its walls lean back 5°: finish them with a tapered end mill, 5° a side.", Text(guide), StringComparison.Ordinal);
        Assert.Contains("Mill the pocket", Text(guide), StringComparison.Ordinal);
        Assert.DoesNotContain("sloped", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void WallsThatLeanInAreOneUndercut()
    {
        var pocket = Drafted(-5);
        var problems = Plan(pocket).Problems;

        // Where the walls meet the floor is narrower than square, but that's the same trouble, not more of it.
        Assert.All(problems, problem => Assert.Equal("Undercut", problem.Title));
        Assert.Superset(
            pocket.Faces.Where(face => face.Feature == "Cut").Select(face => face.Index).ToHashSet(),
            problems.SelectMany(problem => problem.Faces).ToHashSet());
    }

    [Fact]
    public void ABarThatsAlreadyTheRightWidthOnlyHasItsEndsFaced()
    {
        var bar = Turned([(0, 0), (In(0.5), 0), (In(0.5), In(2)), (0, In(2))], inches: false);
        var (turned, milled) = (Plan(bar), Plan(bar, Machines.Mill | Machines.Bandsaw));

        MakesAllOf(bar, turned);
        MakesAllOf(bar, milled);
        Assert.Equal("Ø25.4 × 50.8 mm", turned.Size);
        Assert.Contains("Lathe", Used(turned));
        Assert.DoesNotContain("Mill", Used(turned));
        Assert.StartsWith("Stand the bar in V-blocks", milled.Steps.Single(step => step.Machine == "Mill").Hold, StringComparison.Ordinal);
    }

    [Fact]
    public void ATaperGetsTheCompoundsAngle()
    {
        var part = Turned([(0, 0), (In(0.5), 0), (In(1), In(3)), (In(1), In(4)), (0, In(4))]);
        var guide = Plan(part, Machines.Lathe);

        MakesAllOf(part, guide);
        Assert.Contains("set the compound to 9.5°", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void ACncMillFollowsCurvesThatAManualOneCant()
    {
        var part = Stack([new Slice(In(1), Loop.Rectangle(0, 0, In(3), In(2), In(0.75)))]);

        var byHand = OneProblem(Plan(part, Machines.Mill | Machines.Bandsaw), "Curved wall");
        Assert.Contains("R0.75 in", byHand.Why, StringComparison.Ordinal);
        Assert.StartsWith("The waterjet or a CNC mill can make this.", byHand.Fix, StringComparison.Ordinal);
        Assert.Equal(4, byHand.Faces.Count);

        MakesAllOf(part, Plan(part, Machines.Mill | Machines.Bandsaw, cnc: true));
        MakesAllOf(part, Plan(part, Machines.Mill | Machines.Waterjet));
    }

    [Fact]
    public void APartIsPlannedTheSameWhicheverWayItsModeled()
    {
        var pocket = Loop.Rectangle(In(0.75), In(0.5), In(1.5), In(1), In(0.25));
        var slices = new[] { new Slice(In(0.5), Block), new Slice(In(0.5), Block, pocket) };
        var turned = Stack(slices, place: at => new Vec(at.Z, at.X, at.Y) + new Vec(100, -250, 40));
        var tilted = Stack(slices, place: at => at.Turned(new Vec(1, 2, 3), new Vec(1, 1, 1).Unit(), 0.7));

        var guide = Plan(Stack(slices), Machines.Mill);
        MakesAllOf(turned, Plan(turned, Machines.Mill));
        Assert.Equal(guide.Steps.Select(step => step.Operations.Count), Plan(turned, Machines.Mill).Steps.Select(step => step.Operations.Count));
        MakesAllOf(tilted, Plan(tilted, Machines.Mill));
        Assert.Equal(guide.Stock, Plan(tilted, Machines.Mill).Stock);
    }

    [Theory]
    [MemberData(nameof(EveryCombination))]
    public void EveryCombinationOfMachinesGivesAGuideOrSaysWhy(int machines)
    {
        PartShape[] parts =
        [
            Plate(0.25, Loop.Circle(In(1), In(1), In(0.5))),
            Sunk(Loop.Rectangle(In(0.75), In(0.5), In(1.5), In(1), In(0.25))),
            Turned([(0, 0), (In(1), 0), (In(1), In(2)), (In(0.5), In(2)), (In(0.5), In(4)), (0, In(4))]),
        ];
        foreach (var part in parts)
        {
            var guide = Plan(part, (Machines)machines);
            if (guide.CanBeMade)
            {
                MakesAllOf(part, guide);
                // Only machines that were picked.
                var names = new Dictionary<string, Machines> { ["Lathe"] = Machines.Lathe, ["Mill"] = Machines.Mill, ["Waterjet"] = Machines.Waterjet, ["Bandsaw"] = Machines.Bandsaw };
                Assert.All(Used(guide).Where(names.ContainsKey), used => Assert.NotEqual(Machines.None, names[used] & (Machines)machines));
            }
            else
            {
                Assert.Empty(guide.Steps);
                Assert.All(guide.Problems, problem => Assert.NotEmpty(problem.Faces));
            }
        }
    }

    public static TheoryData<int> EveryCombination => [.. Enumerable.Range(1, 15)];

    // --- parts that can't -----------------------------------------------------------------------------

    [Fact]
    public void ASharpPocketCornerIsNamed()
    {
        var problem = OneProblem(Plan(Sunk(Loop.Rectangle(In(0.75), In(0.5), In(1.5), In(1)))), "Sharp inside corner");

        Assert.StartsWith("Cut has 4 inside corners with no radius, up to 0.5 in deep.", problem.Why, StringComparison.Ordinal);
        Assert.Contains("Add a fillet to those edges: 0.094 in or more", problem.Fix, StringComparison.Ordinal);
        Assert.Equal(4, problem.Faces.Count);
        // One of the pocket's corners.
        Assert.Contains(problem.At.X, new[] { In(0.75), In(2.25) }, new Near());
        Assert.Contains(problem.At.Y, new[] { In(0.5), In(1.5) }, new Near());
    }

    [Fact]
    public void ASharpCornerRightThroughIsTheWaterjets()
    {
        var plate = Plate(0.25, Loop.Rectangle(In(1), In(0.5), In(1), In(1)));

        var problem = OneProblem(Plan(plate, Machines.Mill), "Sharp inside corner");
        Assert.StartsWith("The waterjet can make this.", problem.Fix, StringComparison.Ordinal);
        MakesAllOf(plate, Plan(plate));
    }

    [Fact]
    public void AnUndercutIsAProblemOnceAndNotForEachOfItsCorners()
    {
        var part = Stack([
            new Slice(In(0.5), Block),
            new Slice(In(0.25), Block, Loop.Rectangle(In(0.5), In(0.25), In(2), In(1.5), In(0.25))),
            new Slice(In(0.25), Block, Loop.Rectangle(In(1), In(0.5), In(1), In(1), In(0.25))),
        ]);
        var guide = Plan(part);

        Assert.False(guide.CanBeMade);
        Assert.All(guide.Problems, problem => Assert.Equal("Undercut", problem.Title));
    }

    [Fact]
    public void ADeepNarrowSlotSaysHowDeepAndHowNarrow()
    {
        var part = Sunk(Loop.Rectangle(In(0.5), In(0.9), In(2), In(0.125), In(0.0625)), deep: 2, under: 0.25);
        var problem = OneProblem(Plan(part), "Too deep and narrow");

        Assert.Contains("0.125 in wide that goes 2 in down", problem.Why, StringComparison.Ordinal);
        Assert.Contains("16 times as long as it's wide", problem.Why, StringComparison.Ordinal);
        Assert.Contains("open it to 0.25 in or more", problem.Fix, StringComparison.Ordinal);
    }

    [Fact]
    public void AHollowWithNoWayInIsNamed()
    {
        var part = Hollowed(Plate(1), Stack([new Slice(In(0.5), Loop.Rectangle(In(1), In(0.5), In(1), In(1)))], place: at => at + new Vec(0, 0, In(0.25))));
        var problem = OneProblem(Plan(part), "Closed-in hollow");

        Assert.Equal(6, problem.Faces.Count);
        Assert.Equal(In(1.5), problem.At.X, 3);
    }

    [Fact]
    public void AHoleTooDeepForADrillSaysHowDeep()
    {
        PartShape Drilled(double deep) => Stack([new Slice(In(deep), Loop.Rectangle(0, 0, In(1), In(1)), Loop.Circle(In(0.5), In(0.5), In(0.125)))]);
        var problem = OneProblem(Plan(Drilled(6), Machines.Mill), "Hole too deep");
        Assert.Contains("Ø0.125 in hole 6 in deep, 48 times its width", problem.Why, StringComparison.Ordinal);

        // Half from each end is as deep as it takes.
        var guide = Plan(Drilled(4), Machines.Mill);
        MakesAllOf(Drilled(4), guide);
        Assert.Contains("halfway through", Text(guide), StringComparison.Ordinal);
    }

    [Fact]
    public void APartThatWantsAnotherMachineSaysWhich()
    {
        var part = Sunk(Loop.Rectangle(In(0.75), In(0.5), In(1.5), In(1), In(0.25)));
        var guide = Plan(part, Machines.Lathe | Machines.Bandsaw);

        Assert.False(guide.CanBeMade);
        Assert.All(guide.Problems, problem => Assert.Equal("Needs the mill", problem.Title));
        Assert.All(guide.Problems, problem => Assert.Equal("The mill can make this.", problem.Fix));
    }

    [Fact]
    public void APartTooBigForTheMachinesSaysSoAndLimitsChangeThat()
    {
        var part = Stack([new Slice(In(5), Loop.Rectangle(0, 0, In(60), In(10)))]);

        OneProblem(Plan(part), "Too big for the machines");
        MakesAllOf(part, MachiningPlanner.Plan(part, new Shop { MillLength = 72 }));
    }

    [Fact]
    public void SheetMetalSaysNothingHereBends()
    {
        var flat = Plate(0.125);
        var bent = new PartShape(flat.Name, flat.Faces, flat.Edges, flat.Material, sheetMetal: true);

        Assert.Contains(Plan(bent).Notes, note => note.Contains("brake", StringComparison.Ordinal));
    }

    // --- nothing to plan ------------------------------------------------------------------------------

    [Fact]
    public void NoSolidAndNoMachineAreRefused()
    {
        Assert.Contains("no solid body", Assert.Throws<ArgumentException>(() => Plan(new PartShape("Empty", [], []))).Message, StringComparison.Ordinal);
        Assert.Contains("at least one machine", Assert.Throws<ArgumentException>(() => Plan(Plate(), Machines.None)).Message, StringComparison.Ordinal);
    }

    [Fact]
    public void APartWithManyFacesIsPlannedInSeconds()
    {
        var holes = Enumerable.Range(0, 100).Select(i => Loop.Circle(In(0.3 + (0.5 * (i % 20))), In(0.3 + (0.5 * (i / 20))), In(0.25))).ToArray();
        var plate = Stack([new Slice(In(0.25), Loop.Rectangle(0, 0, In(10.1), In(5.1)), holes)]);
        var watch = System.Diagnostics.Stopwatch.StartNew();

        MakesAllOf(plate, Plan(plate));
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(20), $"It took {watch.Elapsed.TotalSeconds:0.0} s");
    }

    private sealed class Near : IEqualityComparer<double>
    {
        public bool Equals(double x, double y) => Math.Abs(x - y) < 0.01;

        public int GetHashCode(double value) => 0;
    }
}
