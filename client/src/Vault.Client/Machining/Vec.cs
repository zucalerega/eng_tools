namespace Vault.Client.Machining;

/// <summary>A point or a direction in a part's own coordinates, in millimeters.</summary>
public readonly struct Vec
{
    public Vec(double x, double y, double z) => (X, Y, Z) = (x, y, z);

    public double X { get; }

    public double Y { get; }

    public double Z { get; }

    public double Length => Math.Sqrt(Dot(this));

    public static Vec operator +(Vec a, Vec b) => new Vec(a.X + b.X, a.Y + b.Y, a.Z + b.Z);

    public static Vec operator -(Vec a, Vec b) => new Vec(a.X - b.X, a.Y - b.Y, a.Z - b.Z);

    public static Vec operator -(Vec a) => new Vec(-a.X, -a.Y, -a.Z);

    public static Vec operator *(Vec a, double by) => new Vec(a.X * by, a.Y * by, a.Z * by);

    public double Dot(Vec other) => (X * other.X) + (Y * other.Y) + (Z * other.Z);

    public Vec Cross(Vec other) =>
        new Vec((Y * other.Z) - (Z * other.Y), (Z * other.X) - (X * other.Z), (X * other.Y) - (Y * other.X));

    /// <summary>The same direction, one long; or no direction at all, for nothing.</summary>
    public Vec Unit()
    {
        var length = Length;
        return length < 1e-12 ? default : this * (1 / length);
    }

    /// <summary>What's left of this once what goes along a direction (one long) is taken away.</summary>
    public Vec Across(Vec direction) => this - (direction * Dot(direction));

    /// <summary>Any direction square to this one, always the same one for the same direction.</summary>
    public Vec AnyAcross()
    {
        var (x, y, z) = (Math.Abs(X), Math.Abs(Y), Math.Abs(Z));
        var least = x <= y && x <= z ? new Vec(1, 0, 0) : y <= z ? new Vec(0, 1, 0) : new Vec(0, 0, 1);
        return Cross(least).Unit();
    }

    /// <summary>This point turned about an axis (a point on it, and its direction, one long), in radians.</summary>
    public Vec Turned(Vec on, Vec axis, double angle)
    {
        var from = this - on;
        var along = axis * from.Dot(axis);
        var out1 = from - along;
        var out2 = axis.Cross(out1);
        return on + along + (out1 * Math.Cos(angle)) + (out2 * Math.Sin(angle));
    }

    /// <summary>Whether two directions (one long) are the same, or opposite, to within half a degree.</summary>
    public bool Parallel(Vec other) => Math.Abs(Dot(other)) > 0.99996;

    /// <summary>Whether two directions (one long) are the same to within half a degree.</summary>
    public bool Same(Vec other) => Dot(other) > 0.99996;

    public override string ToString() => FormattableString.Invariant($"({X:0.###}, {Y:0.###}, {Z:0.###})");
}
