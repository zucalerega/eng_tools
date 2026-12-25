using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;
using Vault.Client;
using Vault.Client.Machining;

namespace Vault.SolidWorks;

/// <summary>
/// What the machining guide needs from SolidWorks: an open part's solid bodies, face by face, with where the faces meet,
/// the features that made them, their threads, and what they're made of; and pointing some of those faces out again.
/// How to make it is Vault.Client's to work out (MachiningPlanner). Call only on SolidWorks' main thread.
/// </summary>
internal sealed partial class SolidWorksHost
{
    private const double Millimeters = 1000; // SolidWorks' API is in meters

    /// <summary>An open part's solid bodies, as they are now, saved or not; null if it isn't open, or isn't a part.</summary>
    public MachinablePart? ReadForMachining(string path)
    {
        var document = OpenDocument(path);
        if (document is not PartDoc part || document.GetActiveConfiguration() is not Configuration configuration)
        {
            return null;
        }
        var name = Path.GetFileNameWithoutExtension(path);
        var inches = UnitsOf(document) is "in" or "ft";
        var own = part.GetMaterialPropertyName2(configuration.Name, out _);
        var bodies = Bodies(part.GetBodies2((int)swBodyType_e.swSolidBody, true), true).Select(body => body.Body).ToList();
        var threads = new Dictionary<string, List<Threaded>>();
        var views = (ViewedFrom(document, swStandardViews_e.swFrontView), ViewedFrom(document, swStandardViews_e.swTopView));
        var read = new MachinablePart(path);
        foreach (var body in bodies)
        {
            var material = body.GetMaterialPropertyName(configuration.Name, out _) is { Length: > 0 } bodys ? bodys : own;
            read.Bodies.Add(ReadBody(body, bodies.Count == 1 ? name : $"{name}: {body.Name}", material, inches, views, threads));
        }
        return read;
    }

    /// <summary>
    /// Select some faces of a part, and bring them into view. False if they're gone: the part was closed, or changed
    /// since it was read.
    /// </summary>
    public bool ShowFaces(string path, IEnumerable<Face2> faces)
    {
        if (OpenDocument(path) is not { } document)
        {
            return false;
        }
        try
        {
            var errors = 0;
            _app.ActivateDoc3(path, false, (int)swRebuildOnActivation_e.swDontRebuildActiveDoc, ref errors);
            document.ClearSelection2(true);
            // Every face, not stopping at one that's gone.
            var shown = faces.Count(face => ((Entity)face).Select4(true, null));
            if (shown > 0)
            {
                document.ViewZoomToSelection();
            }
            return shown > 0;
        }
        catch (Exception e) when (e is COMException or InvalidComObjectException or InvalidCastException)
        {
            Log.Info($"Couldn't show faces of {Path.GetFileName(path)} read before it changed: {e.Message}");
            return false;
        }
    }

    private static MachinableBody ReadBody(Body2 body, string name, string? material, bool inches, (Vec? Front, Vec? Top) views, Dictionary<string, List<Threaded>> threads)
    {
        var faces = (body.GetFaces() as object[] ?? Array.Empty<object>()).OfType<Face2>().ToList();
        var read = faces.Select(face => ReadFace(face, threads)).ToList();

        // SolidWorks hands out another object for the same face each time it's asked, so an edge's faces are found among
        // the body's by where they are, and then by asking.
        var places = faces.Select((face, i) => (Place: PlaceOf(face), Index: i)).ToLookup(face => face.Place, face => face.Index);
        int IndexOf(object? side)
        {
            if (side is not Face2 face)
            {
                return -1;
            }
            var there = places[PlaceOf(face)].ToList();
            return there.Count == 1 ? there[0] : there.Where(i => faces[i].IsSame(face)).DefaultIfEmpty(-1).First();
        }
        var edges = new List<PartEdge>();
        foreach (var edge in (body.GetEdges() as object[] ?? Array.Empty<object>()).OfType<Edge>())
        {
            var sides = edge.GetTwoAdjacentFaces2() as object[];
            var (a, b) = (IndexOf(sides?.ElementAtOrDefault(0)), IndexOf(sides?.ElementAtOrDefault(1)));
            // A cylinder's seam has the one face on both sides: nothing meets there.
            if (a >= 0 && b >= 0 && a != b && PointsOf(edge) is { Count: > 1 } points)
            {
                edges.Add(new PartEdge(a, b, points));
            }
        }
        return new MachinableBody(new PartShape(name, read, edges, material, inches, body.IsSheetMetal(), views.Front, views.Top), faces);
    }

    // Which way a standard view looks at the part from. Front is Z and Top is Y in most parts, but SolidWorks 2026 has
    // templates with Z up, and anyone can redefine them. Its rotation's last column is what of X, Y, and Z comes toward you.
    private static Vec? ViewedFrom(ModelDoc2 document, swStandardViews_e view) =>
        document.GetStandardViewRotation((int)view) is double[] { Length: >= 9 } turned ? new Vec(turned[2], turned[5], turned[8]) : null;

    private static string PlaceOf(Face2 face) => string.Join(" ", (face.GetBox() as double[] ?? Array.Empty<double>())
        .Concat(new[] { face.GetArea() * Millimeters })
        .Select(value => Math.Round(value, 7).ToString("R", System.Globalization.CultureInfo.InvariantCulture)));

    private static PartFace ReadFace(Face2 face, Dictionary<string, List<Threaded>> threads)
    {
        // Its display triangles, and which way is out at each corner: SolidWorks doesn't say which way around they go.
        var triangles = InMillimeters(face.GetTessTriangles(true) as float[]);
        var normals = (face.GetTessNorms() as float[])?.Select(value => (double)value).ToArray();
        var feature = face.GetFeature() as Feature;
        var name = feature?.Name ?? "";
        PartFace Read(SurfaceKind kind, double[]? values = null, double radius = 0, double minor = 0, double halfAngle = 0, bool hasAxis = true) => new PartFace(
            kind,
            triangles,
            normals,
            values == null ? default : new Vec(values[0], values[1], values[2]) * Millimeters,
            values == null || !hasAxis ? default : new Vec(values[3], values[4], values[5]),
            radius * Millimeters,
            minor * Millimeters,
            halfAngle,
            name,
            kind is SurfaceKind.Cylinder or SurfaceKind.Other && feature != null ? ThreadOf(feature, kind, 2 * radius, values != null && Hollow(values), threads) : null);
        // Whether a cylinder is a hole's wall: out of it is toward its axis.
        bool Hollow(double[] cylinder) => normals is { Length: >= 3 } && triangles.Length >= 3
            && (new Vec(triangles[0], triangles[1], triangles[2]) - (new Vec(cylinder[0], cylinder[1], cylinder[2]) * Millimeters))
                .Across(new Vec(cylinder[3], cylinder[4], cylinder[5])).Dot(new Vec(normals[0], normals[1], normals[2])) < 0;
        var surface = face.GetSurface() as Surface;
        return surface switch
        {
            null => Read(SurfaceKind.Other),
            _ when surface.IsPlane() => Read(SurfaceKind.Plane),
            _ when surface.IsCylinder() && surface.CylinderParams is double[] { Length: >= 7 } cylinder => Read(SurfaceKind.Cylinder, cylinder, cylinder[6]),
            _ when surface.IsCone() && surface.ConeParams is double[] { Length: >= 8 } cone => Read(SurfaceKind.Cone, cone, cone[6], halfAngle: cone[7]),
            _ when surface.IsSphere() && surface.SphereParams is double[] { Length: >= 4 } sphere => Read(SurfaceKind.Sphere, sphere, sphere[3], hasAxis: false),
            _ when surface.IsTorus() && surface.TorusParams is double[] { Length: >= 8 } torus => Read(SurfaceKind.Torus, torus, torus[6], torus[7]),
            _ => Read(SurfaceKind.Other),
        };
    }

    private static double[] InMillimeters(float[]? meters) => meters?.Select(value => value * Millimeters).ToArray() ?? Array.Empty<double>();

    // Points along an edge, in order: a straight one's ends, and enough of a curve's to follow it.
    private static List<Vec> PointsOf(Edge edge)
    {
        const int Curved = 24;
        var points = new List<Vec>();
        if (edge.GetCurveParams3() is not CurveParamData along)
        {
            return points;
        }
        var steps = (edge.GetCurve() as Curve)?.IsLine() == true ? 1 : Curved;
        for (var i = 0; i <= steps; i++)
        {
            if (edge.Evaluate2(along.UMinValue + ((along.UMaxValue - along.UMinValue) * i / steps), 0) is double[] { Length: >= 3 } at)
            {
                points.Add(new Vec(at[0], at[1], at[2]) * Millimeters);
            }
        }
        return points;
    }

    // The thread on a face: the Hole Wizard's, a cosmetic one on its feature, or, for a face that's a thread's own helix,
    // the Thread feature's. A cylinder's has to be about the size of the thread, so a tapped hole's counterbore has none.
    private static string? ThreadOf(Feature feature, SurfaceKind kind, double diameter, bool hollow, Dictionary<string, List<Threaded>> known)
    {
        var name = feature.Name ?? "";
        if (!known.TryGetValue(name, out var threads))
        {
            known[name] = threads = ThreadsOn(feature);
        }
        return threads.FirstOrDefault(thread => kind == SurfaceKind.Other ? thread.Modeled : thread.Fits(diameter, hollow))?.Size;
    }

    private static List<Threaded> ThreadsOn(Feature feature)
    {
        var threads = new List<Threaded>();
        void Read(Feature of)
        {
            try
            {
                switch (of.GetDefinition())
                {
                    case WizardHoleFeatureData2 { FastenerSize: { Length: > 0 } size } hole when hole.ThreadDiameter > 0:
                        threads.Add(new Threaded(size, hole.ThreadDiameter));
                        break;
                    case CosmeticThreadFeatureData cosmetic:
                        threads.Add(new Threaded(cosmetic.Size is { Length: > 0 } standard ? standard : cosmetic.ThreadCallout ?? "", cosmetic.Diameter));
                        break;
                    case ThreadFeatureData thread:
                        threads.Add(new Threaded(thread.Size ?? "", thread.Diameter, modeled: true));
                        break;
                }
            }
            catch (COMException e)
            {
                // Some features don't have what they're asked for: a legacy hole, say. It's a plain hole, then.
                Log.Info($"Couldn't read the thread of {of.Name}: {e.Message}");
            }
        }
        Read(feature);
        for (var under = feature.GetFirstSubFeature() as Feature; under != null; under = under.GetNextSubFeature() as Feature)
        {
            if (under.GetTypeName2() == "CosmeticThread")
            {
                Read(under);
            }
        }
        return threads.Where(thread => thread.Size.Length > 0).ToList();
    }

    // A thread: its size ("1/4-20"), and the diameter SolidWorks gives it, in meters: its widest, on a hole, and its
    // narrowest, on a shaft.
    private sealed class Threaded
    {
        private readonly double _diameter;

        public Threaded(string size, double diameter, bool modeled = false) => (Size, _diameter, Modeled) = (size.Trim(), diameter, modeled);

        public string Size { get; }

        public bool Modeled { get; }

        // A hole's drilled narrower than its thread is, or drawn as wide; a shaft's turned as wide as its thread is.
        public bool Fits(double cylinder, bool hollow) => !Modeled
            && (hollow ? cylinder > 0.7 * _diameter && cylinder < 1.02 * _diameter : cylinder > 0.98 * _diameter && cylinder < 1.4 * _diameter);
    }
}

/// <summary>An open part, read for its machining guide (SolidWorksHost.ReadForMachining).</summary>
internal sealed class MachinablePart
{
    public MachinablePart(string path) => Path = path;

    public string Path { get; }

    public List<MachinableBody> Bodies { get; } = new List<MachinableBody>();
}

/// <summary>A solid body: its shape, for the planner, and SolidWorks' own faces, in the shape's order, to point out.</summary>
internal sealed class MachinableBody
{
    public MachinableBody(PartShape shape, IReadOnlyList<Face2> faces) => (Shape, Faces) = (shape, faces);

    public PartShape Shape { get; }

    public IReadOnlyList<Face2> Faces { get; }
}
