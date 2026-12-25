using System.Globalization;
using System.Text.RegularExpressions;

namespace Vault.Client.Machining;

/// <summary>
/// Sizes, directions, cutters, and speeds, as people in a shop say them: in the part's units, with drills by their names,
/// and sides by SolidWorks' views.
/// </summary>
internal sealed class ShopTalk
{
    private const double Inch = Capability.Inch;

    // Number drills, 1 to 60, and letter drills, A to Z, in thousandths of an inch.
    private static readonly double[] Numbers =
    {
        228, 221, 213, 209, 205.5, 204, 201, 199, 196, 193.5, 191, 189, 185, 182, 180, 177, 173, 169.5, 166, 161, 159, 157, 154, 152, 149.5, 147, 144, 140.5, 136, 128.5,
        120, 116, 113, 111, 110, 106.5, 104, 101.5, 99.5, 98, 96, 93.5, 89, 86, 82, 81, 78.5, 76, 73, 70, 67, 63.5, 59.5, 55, 52, 46.5, 43, 42, 41, 40,
    };

    private static readonly double[] Letters = { 234, 238, 242, 246, 250, 257, 261, 266, 272, 277, 281, 290, 295, 302, 316, 323, 332, 339, 348, 358, 368, 377, 386, 397, 404, 413 };

    // Surface speeds, in feet a minute, for high-speed-steel cutters: starting points, on the slow side. The names are what
    // SolidWorks' materials have in them, steels before the "Alloy" that aluminum's have too.
    private static readonly (string[] Names, double Speed)[] Speeds =
    {
        (new[] { "stainless", "aisi 30", "aisi 31", "aisi 32", "aisi 34", "aisi 41 ", "aisi 42 ", "aisi 44", "17-4", "15-5" }, 50),
        (new[] { "inconel", "monel", "hastelloy", "waspaloy" }, 15),
        (new[] { "titanium", "ti-6", "ti-", "commercially pure cp" }, 40),
        (new[] { "tool steel", "4130", "4140", "4340", "alloy steel", "aisi a2", "aisi d2", "aisi o1" }, 60),
        (new[] { "steel", "aisi", "astm a36", "iron" }, 90),
        (new[] { "brass", "bronze" }, 150),
        (new[] { "copper" }, 100),
        (new[] { "alumin", "6061", "6063", "7075", "7050", "2024", "2219", "5052", "3003", "1060", "alloy" }, 250),
        (new[] { "abs", "nylon", "peek", "delrin", "acetal", "pom", "ptfe", "teflon", "pvc", "acrylic", "polycarbonate", "hdpe", "uhmw", "pe ", "pp ", "plastic" }, 300),
    };

    private readonly bool _inches;
    private static readonly Regex ThreadSize = new Regex(
        @"^\s*(M\s*(?<metric>\d+(\.\d+)?)\s*[xX×]\s*(?<pitch>\d*\.?\d+)"
            + @"|(#(?<number>\d+)|((?<whole>\d+)[\s-]+)?(?<over>\d+)/(?<under>\d+)|(?<inches>\d*\.?\d+))\s*-\s*(?<threads>\d+(\.\d+)?))",
        RegexOptions.CultureInvariant);

    private readonly double? _speed;
    private readonly (Vec Way, string Name)[] _views;

    public ShopTalk(PartShape shape)
    {
        _inches = shape.Inches;
        var right = shape.Top.Cross(shape.Front);
        _views = new[] { (shape.Front, "Front"), (-shape.Front, "Back"), (shape.Top, "Top"), (-shape.Top, "Bottom"), (right, "Right"), (-right, "Left") };
        var material = (shape.Material ?? "").ToLowerInvariant() + " ";
        _speed = Speeds.Where(speed => speed.Names.Any(name => material.Contains(name))).Select(speed => (double?)speed.Speed).FirstOrDefault();
    }

    /// <summary>Whether the part's material is one there are speeds for.</summary>
    public bool KnowsMaterial => _speed != null;

    /// <summary>A length: "0.25 in", "6.35 mm".</summary>
    public string Size(double length) => _inches
        ? Number(length / Inch, 3) + " in"
        : Number(length, 2) + " mm";

    /// <summary>Lengths across each way: "3 x 2 x 0.25 in".</summary>
    public string Sizes(params double[] lengths) =>
        string.Join(" × ", lengths.Select(length => _inches ? Number(length / Inch, 3) : Number(length, 2))) + (_inches ? " in" : " mm");

    /// <summary>How large the part is: "3 × 2 × 1 in", or, for a round one, "Ø1.5 × 4 in".</summary>
    public string Overall(PartReading part) => part.Shaft is { } shaft
        ? "Ø" + Sizes(shaft.Diameter, part.Size(shaft.Axis))
        : Sizes(part.Size(part.Frame.X), part.Size(part.Frame.Y), part.Size(part.Frame.Z));

    /// <summary>Stock's lengths across each way, by their fractions where they have them: "3-1/8 × 2-1/8 × 1-1/8 in".</summary>
    public string Stock(params double[] lengths) => string.Join(" × ", lengths.Select(length => Standard(length).Split(' ')[0])) + (_inches ? " in" : " mm");

    /// <summary>A size cutters and stock come in, by its fraction: "1-1/4 in"; "20 mm"; else as any length.</summary>
    public string Standard(double length)
    {
        if (!_inches)
        {
            return Size(length);
        }
        var parts = length / Inch * 64;
        return Math.Abs(parts - Math.Round(parts)) < 0.05 && parts > 0.5 ? Fraction((int)Math.Round(parts)) + " in" : Size(length);
    }

    /// <summary>A thickness or diameter stock is bought in; by its own fraction, where the part's in millimeters: "6.35 mm (1/4 in)".</summary>
    public string Bought(double size) => MachiningPlanner.StandardSize(size, _inches) != null || MachiningPlanner.StandardSize(size, !_inches) is not { } other
        ? Standard(size)
        : $"{Size(size)} ({(_inches ? Number(other, 2) + " mm" : Fraction((int)Math.Round(other / Inch * 64)) + " in")})";

    /// <summary>The largest end mill people have that's no wider than this: by 1/16 in (or 1 mm), and 1/32 in small ones.</summary>
    public string EndMill(double atMost, Shop shop)
    {
        var width = Math.Min(atMost, shop.LargestEndMill * Inch) + 0.02;
        if (!_inches)
        {
            return Size(width >= 1 ? Math.Floor(width) : width);
        }
        var parts = Math.Floor(width / Inch * 64);
        parts -= parts > 8 ? parts % 4 : parts % 2;
        return Standard(Math.Max(1, parts) / 64 * Inch);
    }

    /// <summary>
    /// The drill a hole's thread wants, by its size ("1/4-20", "#10-32", "M6x1.0"): its major diameter less its pitch,
    /// which leaves about three quarters of a full thread. Null for a size this can't read.
    /// </summary>
    public (string Name, double Size)? TapDrill(string thread, Shop shop)
    {
        var size = ThreadSize.Match(thread);
        if (!size.Success)
        {
            return null;
        }
        double? Read(string group) => size.Groups[group] is { Success: true } found ? double.Parse(found.Value, CultureInfo.InvariantCulture) : null;
        var diameter = Read("metric") - Read("pitch")
            ?? ((Read("number") is { } number ? 0.06 + (0.013 * number) : Read("inches") ?? ((Read("whole") ?? 0) + (Read("over") / Read("under")))) - (1 / Read("threads"))) * Inch;
        if (diameter is not > 0)
        {
            return null;
        }
        if (!_inches)
        {
            var tenth = Math.Round(diameter.Value * 10, MidpointRounding.AwayFromZero) / 10;
            return (Size(tenth), tenth);
        }
        // Past the largest drill, it's bored to size.
        var drill = Drills(shop).OrderBy(drill => Math.Abs(drill.Size - (diameter.Value / Inch))).FirstOrDefault();
        return Math.Abs(drill.Size - (diameter.Value / Inch)) < 0.012 ? (Named(drill), drill.Size * Inch) : (Size(diameter.Value), diameter.Value);
    }

    private static string Named((string Name, double Size) drill) => $"{Number(drill.Size, 4)} in" + (drill.Size < 1 ? $" ({drill.Name})" : "");

    private static List<(string Name, double Size)> Drills(Shop shop) => Enumerable.Range(1, 64).Select(i => (Name: Fraction(i), Size: i / 64.0))
        .Concat(Letters.Select((size, i) => (Name: "letter " + (char)('A' + i), Size: size / 1000)))
        .Concat(Numbers.Select((size, i) => (Name: "#" + (i + 1).ToString(CultureInfo.InvariantCulture), Size: size / 1000)))
        .Where(drill => drill.Size <= shop.LargestDrill + 1e-6)
        .ToList();

    /// <summary>The drill for a hole: "0.201 in (#7)", "0.25 in (1/4)"; or the next one under it, for a hole none is right for.</summary>
    public (string Name, bool Exact, double Size) Drill(double diameter, Shop shop)
    {
        if (!_inches)
        {
            var tenth = Math.Round(diameter * 10) / 10;
            return Math.Abs(tenth - diameter) < 0.03
                ? (Size(tenth), true, tenth)
                : (Size(Math.Floor((diameter - 0.1) * 10) / 10), false, Math.Floor((diameter - 0.1) * 10) / 10);
        }
        var drills = Drills(shop);
        var wanted = diameter / Inch;
        // Fractions come first, so a hole two drills are right for (1/4, E) gets its fraction.
        var exact = drills.Where(drill => Math.Abs(drill.Size - wanted) < 0.0012).ToList();
        if (exact.Count > 0)
        {
            return (Named(exact[0]), true, exact[0].Size * Inch);
        }
        var under = drills.Where(drill => drill.Size < wanted - 0.004).OrderByDescending(drill => drill.Size).FirstOrDefault();
        return under.Size > 0 ? (Named(under), false, under.Size * Inch) : (Size(diameter), true, diameter);
    }

    /// <summary>", at about 1,900 rpm", for a cutter (or, turning, the work) this wide; nothing, for a material that isn't known.</summary>
    public string Speed(double diameter, double most, double share = 1)
    {
        if (_speed is not { } speed || diameter <= 0)
        {
            return "";
        }
        var turns = Math.Min(most, speed * share * 12 / (Math.PI * diameter / Inch));
        var step = turns >= 1000 ? 100 : turns >= 200 ? 50 : 10;
        return $", at about {(Math.Max(1, Math.Floor(turns / step)) * step).ToString("N0", CultureInfo.InvariantCulture)} rpm";
    }

    /// <summary>A side of the part, by SolidWorks' views: "Top", or "Top, tilted 30° toward Right".</summary>
    public string Side(Vec way)
    {
        var (view, name) = _views.OrderByDescending(v => v.Way.Dot(way)).First();
        if (view.Same(way))
        {
            return name;
        }
        var toward = _views.Where(v => Math.Abs(v.Way.Dot(view)) < 0.5).OrderByDescending(v => v.Way.Dot(way)).Take(2).Where(v => v.Way.Dot(way) > 0.01);
        return $"{name}, tilted {Degrees(Math.Acos(Math.Min(1, view.Dot(way))))} toward {string.Join(" and ", toward.Select(v => v.Name))}";
    }

    /// <summary>Of a direction's two ways, the one that Front, Top, or Right looks from.</summary>
    public Vec Up(Vec way) => _views.Where((_, i) => i % 2 == 0).Sum(view => view.Way.Dot(way)) < 0 ? -way : way;

    public static string Degrees(double radians) => Number(radians * 180 / Math.PI, 1) + "°";

    /// <summary>"the edge", or "the 4 edges".</summary>
    public static string The(int count, string one) => "the " + (count == 1 ? one : Count(count, one));

    public static string Count(int count, string one, string? many = null) => count == 1 ? "1 " + one : $"{count.ToString("N0", CultureInfo.InvariantCulture)} {many ?? one + "s"}";

    /// <summary>"a", "a and b", "a, b, and c".</summary>
    public static string List(IReadOnlyList<string> words, string and = "and") => words.Count switch
    {
        0 => "",
        1 => words[0],
        2 => $"{words[0]} {and} {words[1]}",
        _ => string.Join(", ", words.Take(words.Count - 1)) + $", {and} {words[words.Count - 1]}",
    };

    /// <summary>The features some faces are of, for people to find them by in SolidWorks' tree: "Cut-Extrude1 and Fillet2".</summary>
    public static string Features(IEnumerable<PartFace> faces)
    {
        var names = faces.Select(face => face.Feature).Where(name => name.Length > 0).Distinct().ToList();
        return names.Count > 3 ? $"{names[0]}, {names[1]}, and {names.Count - 2} more" : List(names);
    }

    /// <summary>Several machines, in words: "lathe, mill, and bandsaw".</summary>
    public static string Named(Machines machines, bool cnc, string and = "and") => List(
        new[] { (Machines.Lathe, "lathe"), (Machines.Mill, cnc ? "CNC mill" : "mill"), (Machines.Waterjet, "waterjet"), (Machines.Bandsaw, "bandsaw") }
            .Where(machine => (machines & machine.Item1) != 0).Select(machine => machine.Item2).ToList(),
        and);

    /// <summary>The same words, to start a sentence.</summary>
    public static string Capital(string text) => text.Length == 0 ? text : char.ToUpperInvariant(text[0]) + text.Substring(1);

    private static string Fraction(int sixtyFourths)
    {
        var (whole, top, bottom) = (sixtyFourths / 64, sixtyFourths % 64, 64);
        while (top > 0 && top % 2 == 0)
        {
            (top, bottom) = (top / 2, bottom / 2);
        }
        var fraction = FormattableString.Invariant($"{top}/{bottom}");
        return top == 0 ? whole.ToString(CultureInfo.InvariantCulture) : whole == 0 ? fraction : whole.ToString(CultureInfo.InvariantCulture) + "-" + fraction;
    }

    // A hair over, so sizes that are the same but for what computers lose in the last place round the same way: half of
    // 0.125 in is 3.175 mm, or 3.1749999999.
    private static string Number(double value, int places) =>
        Math.Round(value + (value < 0 ? -1e-5 : 1e-5), places, MidpointRounding.AwayFromZero).ToString("0." + new string('#', places), CultureInfo.InvariantCulture);
}
