namespace Vault.Client.Machining;

/// <summary>
/// A part's triangles, sorted into boxes, to ask what a straight line through the part meets: whether a cutter can come
/// in along it, how much room there is beside a wall, how deep a hole is. Not thread-safe: one planner, one Solid.
/// </summary>
internal sealed class Solid
{
    private const int Leaf = 4;
    private const double Closest = 1e-7; // a hit at a ray's very start is where it started
    private const double Rounding = 1e-9; // so a line at two triangles' shared side meets one of them

    private readonly double[] _corners; // nine a triangle, in the order the boxes want them
    private readonly int[] _faces; // each triangle's face
    private readonly List<Box> _boxes = new List<Box>();
    private readonly int[] _pending = new int[128];

    public Solid(PartShape shape)
    {
        var count = shape.Faces.Sum(face => face.Count);
        _corners = new double[9 * count];
        _faces = new int[count];
        var order = new int[count];
        var corners = new double[9 * count];
        var faces = new int[count];
        var next = 0;
        foreach (var face in shape.Faces)
        {
            Array.Copy(face.Triangles, 0, corners, 9 * next, 9 * face.Count);
            for (var i = 0; i < face.Count; i++)
            {
                order[next] = next;
                faces[next++] = face.Index;
            }
        }
        if (count > 0)
        {
            Build(corners, order, 0, count);
        }
        for (var i = 0; i < count; i++)
        {
            Array.Copy(corners, 9 * order[i], _corners, 9 * i, 9);
            _faces[i] = faces[order[i]];
        }
    }

    /// <summary>Whether anything of the part is on the line from a point in a direction, up to so far along it.</summary>
    public bool Blocks(Vec from, Vec direction, double upTo = double.PositiveInfinity) => Cast(from, direction, upTo, any: true).Distance < upTo;

    /// <summary>The first thing on the line from a point in a direction: how far (infinity for nothing), and whether it's met from inside.</summary>
    public (double Distance, int Face, bool Leaving) First(Vec from, Vec direction) => Cast(from, direction, double.PositiveInfinity, any: false);

    /// <summary>The corners of a face's triangle that's nearest to a point.</summary>
    public (Vec A, Vec B, Vec C) Nearest(int face, Vec point)
    {
        // Points asked about are on the face or nearly, so close by first: the boxes there hold other faces' triangles too,
        // and with nothing found yet to be nearer than, all of them would be looked in.
        return Nearest(face, point, 0.1) ?? Nearest(face, point, double.MaxValue) ?? default;
    }

    private (Vec A, Vec B, Vec C)? Nearest(int face, Vec point, double within)
    {
        var (nearest, found) = (within, default((Vec A, Vec B, Vec C)?));
        var waiting = 0;
        _pending[waiting++] = 0;
        while (waiting > 0)
        {
            var box = _boxes[_pending[--waiting]];
            if (box.Away(point) >= nearest)
            {
                continue;
            }
            if (box.Count == 0)
            {
                // The nearer half last, to be looked at first.
                var nearer = _boxes[box.First].Away(point) <= _boxes[box.Second].Away(point);
                _pending[waiting++] = nearer ? box.Second : box.First;
                _pending[waiting++] = nearer ? box.First : box.Second;
                continue;
            }
            for (var i = box.First; i < box.First + box.Count; i++)
            {
                var (a, b, c) = (Corner(i, 0), Corner(i, 1), Corner(i, 2));
                if (_faces[i] == face && (b - a).Cross(c - a).Length >= 1e-9 && Distance(point, a, b, c) is var distance && distance < nearest)
                {
                    (nearest, found) = (distance, (a, b, c));
                }
            }
        }
        return found;
    }

    private Vec Corner(int triangle, int corner) =>
        new Vec(_corners[(9 * triangle) + (3 * corner)], _corners[(9 * triangle) + (3 * corner) + 1], _corners[(9 * triangle) + (3 * corner) + 2]);

    private static double Distance(Vec point, Vec a, Vec b, Vec c)
    {
        var normal = (b - a).Cross(c - a).Unit();
        var inside = (b - a).Cross(point - a).Dot(normal) >= 0 && (c - b).Cross(point - b).Dot(normal) >= 0 && (a - c).Cross(point - c).Dot(normal) >= 0;
        return inside
            ? Math.Abs((point - a).Dot(normal))
            : Math.Min(ToLine(point, a, b), Math.Min(ToLine(point, b, c), ToLine(point, c, a)));
    }

    private static double ToLine(Vec point, Vec from, Vec to)
    {
        var way = to - from;
        var share = way.Dot(way) < 1e-18 ? 0 : Math.Max(0, Math.Min(1, (point - from).Dot(way) / way.Dot(way)));
        return (point - (from + (way * share))).Length;
    }

    private (double Distance, int Face, bool Leaving) Cast(Vec from, Vec way, double upTo, bool any)
    {
        var (best, face, leaving) = (double.PositiveInfinity, -1, false);
        if (_boxes.Count == 0)
        {
            return (best, face, leaving);
        }
        var limit = upTo;
        double inverseX = 1 / way.X, inverseY = 1 / way.Y, inverseZ = 1 / way.Z;
        var waiting = 0;
        _pending[waiting++] = 0;
        while (waiting > 0)
        {
            var box = _boxes[_pending[--waiting]];
            if (!box.Meets(from, inverseX, inverseY, inverseZ, limit))
            {
                continue;
            }
            if (box.Count == 0)
            {
                _pending[waiting++] = box.First;
                _pending[waiting++] = box.Second;
                continue;
            }
            for (var i = box.First; i < box.First + box.Count; i++)
            {
                if (Meet(i, from, way, out var distance, out var outward) && distance < limit)
                {
                    (best, face, leaving) = (distance, _faces[i], outward > 0);
                    limit = distance;
                    if (any)
                    {
                        return (best, face, leaving);
                    }
                }
            }
        }
        return (best, face, leaving);
    }

    // Moller and Trumbore's: where a line meets a triangle, from either side. outward: above 0 when it's met from inside.
    private bool Meet(int triangle, Vec from, Vec way, out double distance, out double outward)
    {
        var i = 9 * triangle;
        var c = _corners;
        double ax = c[i], ay = c[i + 1], az = c[i + 2];
        double e1x = c[i + 3] - ax, e1y = c[i + 4] - ay, e1z = c[i + 5] - az;
        double e2x = c[i + 6] - ax, e2y = c[i + 7] - ay, e2z = c[i + 8] - az;
        double px = (way.Y * e2z) - (way.Z * e2y), py = (way.Z * e2x) - (way.X * e2z), pz = (way.X * e2y) - (way.Y * e2x);
        var determinant = (e1x * px) + (e1y * py) + (e1z * pz);
        (distance, outward) = (0, -determinant);
        // Along the triangle, to within a rounding: a line beside a wall doesn't meet it.
        var size = Math.Sqrt(((e1x * e1x) + (e1y * e1y) + (e1z * e1z)) * ((e2x * e2x) + (e2y * e2y) + (e2z * e2z)));
        if (Math.Abs(determinant) <= 1e-9 * size)
        {
            return false;
        }
        var inverse = 1 / determinant;
        double tx = from.X - ax, ty = from.Y - ay, tz = from.Z - az;
        var u = ((tx * px) + (ty * py) + (tz * pz)) * inverse;
        if (u < -Rounding || u > 1 + Rounding)
        {
            return false;
        }
        double qx = (ty * e1z) - (tz * e1y), qy = (tz * e1x) - (tx * e1z), qz = (tx * e1y) - (ty * e1x);
        var v = ((way.X * qx) + (way.Y * qy) + (way.Z * qz)) * inverse;
        if (v < -Rounding || u + v > 1 + Rounding)
        {
            return false;
        }
        distance = ((e2x * qx) + (e2y * qy) + (e2z * qz)) * inverse;
        return distance > Closest;
    }

    // Split what's in a box in two at the middle triangle, by the box's longest side, until there are few enough.
    private int Build(double[] corners, int[] order, int start, int count)
    {
        double[] low = { double.MaxValue, double.MaxValue, double.MaxValue };
        double[] high = { double.MinValue, double.MinValue, double.MinValue };
        for (var i = start; i < start + count; i++)
        {
            for (var k = 0; k < 9; k++)
            {
                var value = corners[(9 * order[i]) + k];
                low[k % 3] = Math.Min(low[k % 3], value);
                high[k % 3] = Math.Max(high[k % 3], value);
            }
        }
        var index = _boxes.Count;
        _boxes.Add(new Box(low, high, start, count, 0));
        if (count > Leaf)
        {
            var side = high[0] - low[0] >= high[1] - low[1] && high[0] - low[0] >= high[2] - low[2] ? 0 : high[1] - low[1] >= high[2] - low[2] ? 1 : 2;
            double Middle(int triangle) => corners[(9 * triangle) + side] + corners[(9 * triangle) + side + 3] + corners[(9 * triangle) + side + 6];
            Array.Sort(order, start, count, Comparer<int>.Create((a, b) => Middle(a).CompareTo(Middle(b)) is var by and not 0 ? by : a.CompareTo(b)));
            var half = count / 2;
            var first = Build(corners, order, start, half);
            var second = Build(corners, order, start + half, count - half);
            _boxes[index] = new Box(low, high, first, 0, second);
        }
        return index;
    }

    // A box of triangles, or of the two boxes it's split into (Count 0).
    private readonly struct Box
    {
        private const double Slack = 1e-6;
        private readonly double _x0;
        private readonly double _y0;
        private readonly double _z0;
        private readonly double _x1;
        private readonly double _y1;
        private readonly double _z1;

        public Box(double[] low, double[] high, int first, int count, int second)
        {
            (_x0, _y0, _z0) = (low[0] - Slack, low[1] - Slack, low[2] - Slack);
            (_x1, _y1, _z1) = (high[0] + Slack, high[1] + Slack, high[2] + Slack);
            (First, Count, Second) = (first, count, second);
        }

        public int First { get; }

        public int Count { get; }

        public int Second { get; }

        /// <summary>How far a point is outside the box; nothing, inside it.</summary>
        public double Away(Vec point)
        {
            var x = Math.Max(0, Math.Max(_x0 - point.X, point.X - _x1));
            var y = Math.Max(0, Math.Max(_y0 - point.Y, point.Y - _y1));
            var z = Math.Max(0, Math.Max(_z0 - point.Z, point.Z - _z1));
            return Math.Sqrt((x * x) + (y * y) + (z * z));
        }

        public bool Meets(Vec from, double inverseX, double inverseY, double inverseZ, double limit)
        {
            var (near, far) = (0.0, limit);
            return Between(_x0, _x1, from.X, inverseX, ref near, ref far)
                && Between(_y0, _y1, from.Y, inverseY, ref near, ref far)
                && Between(_z0, _z1, from.Z, inverseZ, ref near, ref far);
        }

        private static bool Between(double low, double high, double from, double inverse, ref double near, ref double far)
        {
            if (double.IsInfinity(inverse))
            {
                return from >= low && from <= high;
            }
            double a = (low - from) * inverse, b = (high - from) * inverse;
            near = Math.Max(near, Math.Min(a, b));
            far = Math.Min(far, Math.Max(a, b));
            return near <= far;
        }
    }
}
