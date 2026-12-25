namespace Vault.Client.Machining;

/// <summary>What a face is: the surfaces a cutter leaves, and Other for the rest (a spline, a loft).</summary>
public enum SurfaceKind
{
    Plane,
    Cylinder,
    Cone,
    Sphere,
    Torus,
    Other,
}

/// <summary>
/// One face of a solid: its surface, and the triangles it's drawn with, whose corners go around so that their normals
/// point out of the part. In millimeters, in the part's own coordinates.
/// </summary>
public sealed class PartFace
{
    /// <param name="kind">Its surface.</param>
    /// <param name="triangles">Nine numbers a triangle: its three corners.</param>
    /// <param name="normals">
    /// The part's outward normal at each corner, where they're known: a triangle that faces the other way is turned
    /// around. Null when the triangles go around the right way already.
    /// </param>
    /// <param name="origin">A point on a cylinder's, cone's, or torus's axis (a torus's center), or a sphere's center.</param>
    /// <param name="axis">A cylinder's, cone's, or torus's axis.</param>
    /// <param name="radius">A cylinder's or sphere's radius, or a torus's: from its center to the middle of its tube.</param>
    /// <param name="minor">The radius of a torus's tube.</param>
    /// <param name="halfAngle">A cone's angle from its axis to its side, in radians.</param>
    /// <param name="feature">The SolidWorks feature that made it ("Cut-Extrude1").</param>
    /// <param name="thread">The thread it's tapped or cut with ("1/4-20 UNC"), if any.</param>
    public PartFace(
        SurfaceKind kind,
        double[] triangles,
        double[]? normals = null,
        Vec origin = default,
        Vec axis = default,
        double radius = 0,
        double minor = 0,
        double halfAngle = 0,
        string feature = "",
        string? thread = null)
    {
        Kind = kind;
        Triangles = Facing(triangles, normals);
        (Origin, Axis, Radius, Minor, HalfAngle) = (origin, axis.Unit(), Math.Abs(radius), Math.Abs(minor), Math.Abs(halfAngle));
        (Feature, Thread) = (feature, thread);
        var area = 0.0;
        var normal = default(Vec);
        for (var i = 0; i + 8 < Triangles.Length; i += 9)
        {
            var (a, b, c) = Triangle(i / 9);
            var twice = (b - a).Cross(c - a);
            area += twice.Length / 2;
            normal += twice;
        }
        Area = area;
        Whole = normal.Unit();
    }

    public SurfaceKind Kind { get; }

    public double[] Triangles { get; }

    public Vec Origin { get; }

    public Vec Axis { get; }

    public double Radius { get; }

    public double Minor { get; }

    public double HalfAngle { get; }

    public string Feature { get; }

    public string? Thread { get; }

    /// <summary>In square millimeters.</summary>
    public double Area { get; }

    /// <summary>A flat face's outward normal; of another, the way it faces on the whole (nothing, for one all around).</summary>
    public Vec Normal => Whole;

    /// <summary>Where it is in its shape's faces, which is how everything else names it.</summary>
    public int Index { get; internal set; }

    private Vec Whole { get; }

    internal int Count => Triangles.Length / 9;

    internal (Vec A, Vec B, Vec C) Triangle(int index)
    {
        var i = 9 * index;
        return (
            new Vec(Triangles[i], Triangles[i + 1], Triangles[i + 2]),
            new Vec(Triangles[i + 3], Triangles[i + 4], Triangles[i + 5]),
            new Vec(Triangles[i + 6], Triangles[i + 7], Triangles[i + 8]));
    }

    internal IEnumerable<Vec> Corners()
    {
        for (var i = 0; i + 2 < Triangles.Length; i += 3)
        {
            yield return new Vec(Triangles[i], Triangles[i + 1], Triangles[i + 2]);
        }
    }

    /// <summary>
    /// The outward normal at a point on (or near) the face: the surface's own, which its triangles are only close to,
    /// on the side a triangle there faces.
    /// </summary>
    internal Vec NormalAt(Vec point, Vec triangle)
    {
        var exact = Kind switch
        {
            SurfaceKind.Plane => Normal,
            SurfaceKind.Cylinder => (point - Origin).Across(Axis).Unit(),
            SurfaceKind.Sphere => (point - Origin).Unit(),
            SurfaceKind.Torus => FromTube(point),
            _ => triangle, // a cone's flat triangles lean as it does, near enough; a spline's are all there is
        };
        return exact.Length < 0.5 ? triangle : exact.Dot(triangle) < 0 ? -exact : exact;
    }

    /// <summary>How far a point is off the surface its triangles stand for: what drawing it with flat ones costs.</summary>
    internal double Sag(Vec point) => Kind switch
    {
        SurfaceKind.Cylinder => Math.Abs((point - Origin).Across(Axis).Length - Radius),
        SurfaceKind.Sphere => Math.Abs((point - Origin).Length - Radius),
        SurfaceKind.Torus => Math.Abs((point - TubeCenter(point)).Length - Minor),
        _ => 0,
    };

    private Vec FromTube(Vec point) => (point - TubeCenter(point)).Unit();

    private Vec TubeCenter(Vec point) => Origin + ((point - Origin).Across(Axis).Unit() * Radius);

    private static double[] Facing(double[] triangles, double[]? normals)
    {
        var whole = triangles.Length / 9 * 9; // a last triangle cut short isn't one
        var facing = new double[whole];
        Array.Copy(triangles, facing, whole);
        if (normals == null || normals.Length < whole)
        {
            return facing;
        }
        Vec At(double[] from, int i) => new Vec(from[i], from[i + 1], from[i + 2]);
        for (var i = 0; i < whole; i += 9)
        {
            var (a, b, c) = (At(facing, i), At(facing, i + 3), At(facing, i + 6));
            var outward = At(normals, i) + At(normals, i + 3) + At(normals, i + 6);
            if ((b - a).Cross(c - a).Dot(outward) < 0)
            {
                for (var k = 0; k < 3; k++)
                {
                    (facing[i + 3 + k], facing[i + 6 + k]) = (facing[i + 6 + k], facing[i + 3 + k]);
                }
            }
        }
        return facing;
    }
}

/// <summary>Where two faces meet: points along it, in order, in millimeters.</summary>
public sealed class PartEdge
{
    public PartEdge(int faceA, int faceB, IReadOnlyList<Vec> points) => (FaceA, FaceB, Points) = (faceA, faceB, points);

    public int FaceA { get; }

    public int FaceB { get; }

    public IReadOnlyList<Vec> Points { get; }

    internal double Length
    {
        get
        {
            var length = 0.0;
            for (var i = 1; i < Points.Count; i++)
            {
                length += (Points[i] - Points[i - 1]).Length;
            }
            return length;
        }
    }
}

/// <summary>
/// One solid body, as SolidWorks has it: its faces and where they meet, with what the guide says of it (its name, its
/// material, and whether its drawings are in inches).
/// </summary>
public sealed class PartShape
{
    /// <param name="name">What the guide calls it.</param>
    /// <param name="faces">Its faces.</param>
    /// <param name="edges">Where they meet.</param>
    /// <param name="material">Its material's name in SolidWorks.</param>
    /// <param name="inches">Its document is in inches or feet; else, the guide's in millimeters.</param>
    /// <param name="sheetMetal">It was made with SolidWorks' sheet metal tools.</param>
    /// <param name="front">The way SolidWorks' Front view looks from: Z, unless its template has another way up.</param>
    /// <param name="top">The way its Top view looks from: Y, unless its template has another way up.</param>
    public PartShape(
        string name,
        IReadOnlyList<PartFace> faces,
        IReadOnlyList<PartEdge> edges,
        string? material = null,
        bool inches = true,
        bool sheetMetal = false,
        Vec? front = null,
        Vec? top = null)
    {
        (Name, Faces, Edges, Material, Inches, SheetMetal) = (name, faces, edges, material, inches, sheetMetal);
        (Front, Top) = (front ?? new Vec(0, 0, 1), top ?? new Vec(0, 1, 0));
        for (var i = 0; i < faces.Count; i++)
        {
            faces[i].Index = i;
        }
    }

    public string Name { get; }

    public IReadOnlyList<PartFace> Faces { get; }

    public IReadOnlyList<PartEdge> Edges { get; }

    public string? Material { get; }

    public bool Inches { get; }

    /// <summary>Made with SolidWorks' sheet metal tools, so probably meant to be bent.</summary>
    public bool SheetMetal { get; }

    /// <summary>The way out of the part toward someone looking at SolidWorks' Front view of it.</summary>
    public Vec Front { get; }

    /// <summary>The same, for the Top view.</summary>
    public Vec Top { get; }
}
