namespace Vault.Client.Machining;

/// <summary>The machines a guide can use: any of them together.</summary>
[Flags]
public enum Machines
{
    None = 0,
    Lathe = 1,
    Mill = 2,
    Waterjet = 4,
    Bandsaw = 8,
    All = Lathe | Mill | Waterjet | Bandsaw,
}

/// <summary>
/// What the shop has to make a part with: which machines, and what each can do. The sizes are a school shop's usual ones
/// (a 13 x 40 lathe, a knee mill, a small waterjet, an upright bandsaw), in inches, as the machines' plates give them.
/// </summary>
public sealed class Shop
{
    public Machines Machines { get; set; } = Machines.All;

    /// <summary>The mill follows curves on its own. By hand, it cuts straight lines, and holes.</summary>
    public bool CncMill { get; set; }

    /// <summary>There's a rotary table for the mill, so by hand it can cut around a circle too.</summary>
    public bool RotaryTable { get; set; }

    /// <summary>The lathe follows curves on its own. By hand, it turns straight lines, tapers, and small radii.</summary>
    public bool CncLathe { get; set; }

    /// <summary>The widest part the lathe turns.</summary>
    public double LatheSwing { get; set; } = 13;

    /// <summary>The longest part the lathe holds.</summary>
    public double LatheLength { get; set; } = 40;

    /// <summary>How far the mill's table goes, the long way.</summary>
    public double MillLength { get; set; } = 30;

    /// <summary>How far the mill's table goes, the short way.</summary>
    public double MillWidth { get; set; } = 12;

    /// <summary>The tallest part that goes under the mill's spindle with a cutter in it.</summary>
    public double MillHeight { get; set; } = 14;

    /// <summary>The smallest end mill.</summary>
    public double SmallestEndMill { get; set; } = 1 / 16.0;

    /// <summary>The largest end mill.</summary>
    public double LargestEndMill { get; set; } = 1;

    /// <summary>The largest radius there's a corner-rounding end mill for.</summary>
    public double LargestRounding { get; set; } = 0.5;

    /// <summary>The largest hole the mill's boring head cuts.</summary>
    public double LargestBore { get; set; } = 6;

    /// <summary>The smallest drill.</summary>
    public double SmallestDrill { get; set; } = 0.04;

    /// <summary>The largest drill.</summary>
    public double LargestDrill { get; set; } = 1;

    /// <summary>The smallest hole a boring bar goes in, on the lathe.</summary>
    public double SmallestBoring { get; set; } = 0.25;

    /// <summary>The long side of the waterjet's bed.</summary>
    public double WaterjetLength { get; set; } = 26;

    /// <summary>The short side of the waterjet's bed.</summary>
    public double WaterjetWidth { get; set; } = 26;

    /// <summary>The thickest plate the waterjet cuts.</summary>
    public double WaterjetThickness { get; set; } = 2;

    /// <summary>The width of the waterjet's cut: it leaves half of it as a radius in a sharp inside corner.</summary>
    public double WaterjetKerf { get; set; } = 0.04;

    /// <summary>The tallest part that goes under the bandsaw's guides.</summary>
    public double BandsawHeight { get; set; } = 6;

    /// <summary>The longest part there's room to push through the bandsaw.</summary>
    public double BandsawLength { get; set; } = 36;

    /// <summary>The tightest curve the bandsaw's blade follows.</summary>
    public double BandsawRadius { get; set; } = 2.5;

    /// <summary>The deepest an end mill cuts, in its own diameters: past it, it bends and chatters.</summary>
    public double EndMillReach { get; set; } = 8;

    /// <summary>The deepest a drill goes, in its own diameters, clearing its chips as it does.</summary>
    public double DrillReach { get; set; } = 20;

    /// <summary>The deepest a boring bar goes, in the hole's diameters.</summary>
    public double BoringReach { get; set; } = 6;

    /// <summary>Whether it has a machine.</summary>
    public bool Has(Machines machine) => (Machines & machine) == machine;

    /// <summary>The same shop as it is now, for a plan to go by while this one's changed.</summary>
    public Shop Copy() => (Shop)MemberwiseClone();

    /// <summary>The same shop, with other machines, or its mill or lathe the other way.</summary>
    internal Shop With(Machines machines, bool? cncMill = null, bool? cncLathe = null)
    {
        var shop = Copy();
        shop.Machines = machines;
        shop.CncMill = cncMill ?? CncMill;
        shop.CncLathe = cncLathe ?? CncLathe;
        return shop;
    }
}
