using Vault.Client.Machining;
using static Vault.Client.Tests.Machining.TestSolids;

namespace Vault.Client.Tests.Machining;

public sealed class GuidePageTests
{
    private static readonly Loop Block = Loop.Rectangle(0, 0, 3 * Inch, 2 * Inch);

    [Fact]
    public void AGuideIsAPageWithEveryStepAndCut()
    {
        var guide = MachiningPlanner.Plan(Stack([new Slice(Inch, Block, Loop.Circle(Inch, Inch, Inch / 4))]), new Shop());
        var page = GuidePage.Html("Bracket", [guide]);

        Assert.StartsWith("<!DOCTYPE html>", page, StringComparison.Ordinal);
        Assert.Contains("<title>Bracket: machining guide</title>", page, StringComparison.Ordinal);
        Assert.All(guide.Steps, step => Assert.Contains(step.Title, page, StringComparison.Ordinal));
        Assert.Equal(guide.Steps.Sum(step => step.Operations.Count), page.Split("<li>").Length - 1);
    }

    [Fact]
    public void AProblemIsOnThePageWithItsFix()
    {
        var guide = MachiningPlanner.Plan(Stack([new Slice(Inch, Block), new Slice(Inch, Block, Loop.Rectangle(Inch, Inch / 2, Inch, Inch))]), new Shop());
        var page = GuidePage.Html("Bracket", [guide]);

        Assert.Contains("Sharp inside corner", page, StringComparison.Ordinal);
        Assert.Contains("To fix it:", page, StringComparison.Ordinal);
        Assert.DoesNotContain("Stock:", page, StringComparison.Ordinal);
    }

    [Fact]
    public void NamesCantAddToThePage()
    {
        var plate = Stack([new Slice(Inch, Block)], material: "<script>alert(1)</script>");
        var page = GuidePage.Html("A<b> & C", [MachiningPlanner.Plan(plate, new Shop())]);

        Assert.DoesNotContain("<script", page, StringComparison.Ordinal);
        Assert.Contains("A&lt;b&gt; &amp; C", page, StringComparison.Ordinal);
    }
}
