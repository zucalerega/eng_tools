namespace Vault.Client;

/// <summary>
/// A part's 3D model for Caliper: its file here, the configuration it's of, its document's units, its mesh, and its
/// mass properties, where SolidWorks gave them.
/// </summary>
public sealed class CaliperPart
{
    public CaliperPart(string localPath, string configuration, string units, CaliperMesh mesh, CaliperMass? mass = null)
    {
        (LocalPath, Configuration, Units, Mesh, Mass) = (localPath, configuration, units, mesh, mass);
    }

    public string LocalPath { get; }

    public string Configuration { get; }

    public string Units { get; }

    public CaliperMesh Mesh { get; }

    public CaliperMass? Mass { get; }
}

/// <summary>
/// An assembly's 3D model for Caliper: its file here, the configuration it's of, its units, its components, and its mass
/// properties, where SolidWorks gave them.
/// </summary>
public sealed class CaliperAssembly
{
    public CaliperAssembly(string localPath, string configuration, string units, IReadOnlyList<CaliperComponent> components, CaliperMass? mass = null)
    {
        (LocalPath, Configuration, Units, Components, Mass) = (localPath, configuration, units, components, mass);
    }

    public string LocalPath { get; }

    public string Configuration { get; }

    public string Units { get; }

    public IReadOnlyList<CaliperComponent> Components { get; }

    public CaliperMass? Mass { get; }
}

/// <summary>
/// A part's or an assembly's mass properties, as SolidWorks works them out in a configuration (Evaluate > Mass
/// Properties), which Caliper shows: in SI units (kilograms and meters), in the model's own coordinates.
/// </summary>
public sealed class CaliperMass
{
    private const int MaxMaterials = 100; // as the server keeps them
    private const int MaxName = 255;

    private CaliperMass(
        double mass,
        double volume,
        double area,
        double? density,
        double[] center,
        double[] inertia,
        double[] inertiaAtOrigin,
        double[] principalMoments,
        double[] principalAxes,
        IReadOnlyList<string> materials)
    {
        (Mass, Volume, Area, Density, Center, Materials) = (mass, volume, area, density, center, materials);
        (Inertia, InertiaAtOrigin, PrincipalMoments, PrincipalAxes) = (inertia, inertiaAtOrigin, principalMoments, principalAxes);
    }

    /// <summary>In kilograms.</summary>
    public double Mass { get; }

    /// <summary>In cubic meters.</summary>
    public double Volume { get; }

    /// <summary>Its surface's, in square meters.</summary>
    public double Area { get; }

    /// <summary>In kilograms per cubic meter, as SolidWorks has it; null if it gave none.</summary>
    public double? Density { get; }

    /// <summary>Its center of mass, in meters.</summary>
    public double[] Center { get; }

    /// <summary>Its moments of inertia about its center of mass, along the axes (kg·m²): Lxx, Lxy, Lxz, Lyx, ... Lzz.</summary>
    public double[] Inertia { get; }

    /// <summary>Its moments of inertia about its coordinates' origin (kg·m²): Ixx, Ixy, Ixz, Iyx, ... Izz.</summary>
    public double[] InertiaAtOrigin { get; }

    /// <summary>Its principal moments of inertia about its center of mass (kg·m²), as SolidWorks orders them.</summary>
    public double[] PrincipalMoments { get; }

    /// <summary>Their axes: three unit vectors (Px, Py, Pz), one after the other.</summary>
    public double[] PrincipalAxes { get; }

    /// <summary>The materials it's of, each once; none if SolidWorks was given none (it then takes water's density).</summary>
    public IReadOnlyList<string> Materials { get; }

    /// <summary>
    /// Mass properties from what SolidWorks gives (IMassProperty: its center of mass; its moments of inertia as nine
    /// numbers each, about that and about the origin; its principal moments, and each of their axes as three numbers),
    /// and the names of its materials. Null if they aren't mass properties: none given, numbers that aren't, or nothing
    /// to weigh (a part that's only surfaces has no volume).
    /// </summary>
    public static CaliperMass? FromSolidWorks(
        double mass,
        double volume,
        double area,
        double density,
        double[]? center,
        double[]? inertia,
        double[]? inertiaAtOrigin,
        double[]? principalMoments,
        IReadOnlyList<double[]?> principalAxes,
        IEnumerable<string?> materials)
    {
        if (center == null || center.Length < 3 || principalMoments == null || principalMoments.Length < 3)
        {
            return null;
        }
        if (inertia == null || inertia.Length < 9 || inertiaAtOrigin == null || inertiaAtOrigin.Length < 9)
        {
            return null;
        }
        if (principalAxes.Count < 3 || principalAxes.Take(3).Any(axis => axis == null || axis.Length < 3))
        {
            return null;
        }
        var axes = principalAxes.Take(3).SelectMany(axis => axis!.Take(3)).ToArray();
        var numbers = new[] { mass, volume, area }
            .Concat(center.Take(3))
            .Concat(inertia.Take(9))
            .Concat(inertiaAtOrigin.Take(9))
            .Concat(principalMoments.Take(3))
            .Concat(axes);
        if (numbers.Any(n => double.IsNaN(n) || double.IsInfinity(n)) || mass < 0 || volume <= 0 || area < 0)
        {
            return null;
        }
        var names = materials
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .Select(name => name!.Trim())
            .Select(name => name.Length > MaxName ? name.Substring(0, MaxName) : name)
            .Distinct(StringComparer.Ordinal)
            .Take(MaxMaterials)
            .ToList();
        // Of more than one material, SolidWorks lists it as varying ("Density varies"): it has no one density.
        var known = density > 0 && !double.IsInfinity(density) && names.Count <= 1 ? density : (double?)null;
        return new CaliperMass(
            mass,
            volume,
            area,
            known,
            center.Take(3).ToArray(),
            inertia.Take(9).ToArray(),
            inertiaAtOrigin.Take(9).ToArray(),
            principalMoments.Take(3).ToArray(),
            axes,
            names);
    }
}

/// <summary>
/// A component of an assembly, as SolidWorks has it: a part or sub-assembly (its file here, in a configuration), or a
/// virtual part, which the assembly keeps (its own mesh); where it is, whether it's hidden, its color over its part's.
/// A part whose file isn't in the vault (a Toolbox screw, one not checked in yet) has its mesh too, as the vault has no
/// file to show for it.
/// </summary>
public sealed class CaliperComponent
{
    public string Name { get; set; } = "";

    /// <summary>Its file here; null for a virtual part, which has none.</summary>
    public string? LocalPath { get; set; }

    public string Configuration { get; set; } = "";

    /// <summary>Where it is: the rows of a 3 x 4 matrix to the top assembly's coordinates, in mm (see CaliperTransforms).</summary>
    public double[] Transform { get; set; } = CaliperTransforms.Identity;

    public bool Hidden { get; set; }

    public CaliperColor? Color { get; set; }

    /// <summary>A virtual part's shape, or that of a part whose file isn't in the vault.</summary>
    public CaliperMesh? Mesh { get; set; }

    /// <summary>A sub-assembly's components, placed in the same coordinates.</summary>
    public List<CaliperComponent> Children { get; } = new List<CaliperComponent>();
}

/// <summary>Where components are, as Caliper keeps it: the rows of a 3 x 4 matrix, rotation then translation in mm.</summary>
public static class CaliperTransforms
{
    public static readonly double[] Identity = { 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0 };

    /// <summary>
    /// A component's transform from SolidWorks' (IComponent2.Transform2's ArrayData: the rotation by columns, then the
    /// translation in meters, then a scale), to the top assembly's coordinates.
    /// </summary>
    public static double[] FromSolidWorks(double[] data)
    {
        if (data.Length < 13)
        {
            throw new ArgumentException("A SolidWorks transform has 16 numbers", nameof(data));
        }
        var scale = data[12] == 0 ? 1 : data[12];
        var rows = new double[12];
        for (var i = 0; i < 3; i++)
        {
            for (var j = 0; j < 3; j++)
            {
                rows[(4 * i) + j] = data[(3 * j) + i] * scale;
            }
            rows[(4 * i) + 3] = data[9 + i] * 1000;
        }
        return rows;
    }

    /// <summary>
    /// Where a component is in a sub-assembly, from where both are in the top assembly: for the sub-assembly's own
    /// model, as SolidWorks places every component relative to the top. (The inverse of a turn is its transpose.)
    /// </summary>
    public static double[] Relative(double[] parent, double[] child)
    {
        var rows = new double[12];
        for (var i = 0; i < 3; i++)
        {
            for (var j = 0; j < 3; j++)
            {
                for (var k = 0; k < 3; k++)
                {
                    rows[(4 * i) + j] += parent[(4 * k) + i] * child[(4 * k) + j];
                }
            }
            for (var k = 0; k < 3; k++)
            {
                rows[(4 * i) + 3] += parent[(4 * k) + i] * (child[(4 * k) + 3] - parent[(4 * k) + 3]);
            }
        }
        return rows;
    }
}

/// <summary>The length units Caliper measures in, from a SolidWorks document's.</summary>
public static class CaliperUnits
{
    /// <summary>A document's length unit (swLengthUnit_e) as Caliper's: mm, cm, m, in, or ft.</summary>
    public static string FromSolidWorks(int unit) => unit switch
    {
        1 => "cm",
        2 => "m",
        3 or 5 or 9 or 10 => "in", // inches; feet and inches; mils; microinches
        4 => "ft",
        _ => "mm", // millimeters, and the small units: angstroms, nanometers, microns
    };
}

/// <summary>A file here, in a configuration, that a 3D model is wanted of. Always: whether or not it has one.</summary>
public sealed class CaliperWant
{
    public CaliperWant(string localPath, string configuration, bool always = false)
    {
        (LocalPath, Configuration, Always) = (localPath, configuration, always);
    }

    public string LocalPath { get; }

    public string Configuration { get; }

    public bool Always { get; }
}

/// <summary>Which 3D models to make, and the vault versions of the files they're of.</summary>
public sealed class CaliperPlan
{
    internal Dictionary<string, (long FileId, int Version)> Versions { get; } = new Dictionary<string, (long, int)>(StringComparer.Ordinal);

    internal HashSet<(string Key, string Configuration)> Needed { get; } = new HashSet<(string, string)>();

    internal HashSet<string> Outside { get; } = new HashSet<string>(StringComparer.Ordinal);

    /// <summary>Files there can be no model of, and why: changed here, or not in the vault yet.</summary>
    public List<string> Problems { get; } = new List<string>();

    /// <summary>How many models to make.</summary>
    public int Count => Needed.Count;

    /// <summary>Whether to make the model of this file here, in this configuration.</summary>
    public bool Needs(string localPath, string configuration) => Needed.Contains((Key(localPath), configuration));

    /// <summary>
    /// Whether this file isn't in the vault (outside the workspace, or not checked in yet), so that an assembly's model
    /// carries its shape. Not one that's in the vault and changed here: the vault's own version shows for that.
    /// </summary>
    public bool Carries(string localPath) => Outside.Contains(Key(localPath));

    // Local paths are compared as Windows does: case doesn't matter.
    internal static string Key(string localPath) => Path.GetFullPath(localPath).ToUpperInvariant();
}

/// <summary>What saving 3D models did.</summary>
public sealed class CaliperSaved
{
    public int Made { get; internal set; }

    /// <summary>What couldn't be saved, or was left out, and why.</summary>
    public List<string> Problems { get; } = new List<string>();
}

/// <summary>
/// Caliper's 3D models of files here, made in SolidWorks by the add-in: which ones to make (each of a vault version,
/// unchanged here, that has no model yet), and saving them. The add-in reads SolidWorks; this is everything else.
/// </summary>
public sealed class CaliperModels
{
    private const int MaxPath = 1024; // of where SolidWorks had a file, as the server keeps it

    private readonly Workspace _workspace;

    public CaliperModels(Workspace workspace) => _workspace = workspace;

    /// <summary>
    /// Which of these models to make: each file must be here as a version of the vault, unchanged, and that version
    /// must have no model in that configuration yet (unless it's wanted always). The plan keeps every file's version,
    /// for the assemblies that use them.
    /// </summary>
    public async Task<CaliperPlan> PlanAsync(IEnumerable<CaliperWant> wanted, CancellationToken ct = default)
    {
        var plan = new CaliperPlan();
        var wants = wanted.ToList();
        var paths = wants.Select(w => w.LocalPath).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (paths.Count == 0)
        {
            return plan;
        }
        var byKey = (await _workspace.StatusAsync(paths, ct).ConfigureAwait(false))
            .GroupBy(s => Key(s.LocalPath))
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
        foreach (var path in paths)
        {
            var name = Path.GetFileName(path);
            if (!byKey.TryGetValue(Key(path), out var status))
            {
                plan.Outside.Add(Key(path));
                plan.Problems.Add($"{name} isn't in the workspace, so it has no 3D model of its own: an assembly that uses it shows it as SolidWorks has it.");
                continue;
            }
            switch (status.State)
            {
                case FileState.UpToDate or FileState.Outdated when status.FileId is { } id && status.LocalVersion is { } version:
                    plan.Versions[Key(path)] = (id, version);
                    break;
                case FileState.New:
                    plan.Outside.Add(Key(path));
                    plan.Problems.Add($"{name} isn't in the vault yet: it gets a 3D model when it's checked in.");
                    break;
                case FileState.Modified or FileState.Conflict:
                    plan.Problems.Add($"{name} is changed here and not checked in: it gets a 3D model when it is.");
                    break;
                default:
                    plan.Problems.Add($"{name} isn't a version of the vault here, so it has no 3D model.");
                    break;
            }
        }

        var asked = new List<CaliperModelKey>();
        foreach (var want in wants)
        {
            if (!plan.Versions.TryGetValue(Key(want.LocalPath), out var at))
            {
                continue;
            }
            if (want.Always)
            {
                plan.Needed.Add((Key(want.LocalPath), want.Configuration));
            }
            else
            {
                asked.Add(new CaliperModelKey { FileId = at.FileId, Version = at.Version, Configuration = want.Configuration });
            }
        }
        if (asked.Count > 0)
        {
            var missing = await _workspace.Api.MissingCaliperModelsAsync(asked, ct).ConfigureAwait(false);
            var pathOf = plan.Versions.ToDictionary(p => p.Value, p => p.Key);
            foreach (var model in missing)
            {
                if (pathOf.TryGetValue((model.FileId, model.Version), out var key))
                {
                    plan.Needed.Add((key, model.Configuration));
                }
            }
        }
        return plan;
    }

    /// <summary>
    /// Save models made by the plan: each mesh uploaded if the server doesn't have it, then each model. An assembly's
    /// components are its files' versions; one whose file isn't a version of the vault here is listed with where
    /// SolidWorks had it, and its shape if it has one (a part that isn't in the vault). A model that can't be saved
    /// doesn't stop the rest.
    /// </summary>
    public async Task<CaliperSaved> SaveAsync(
        CaliperPlan plan,
        IEnumerable<CaliperPart> parts,
        IEnumerable<CaliperAssembly> assemblies,
        CancellationToken ct = default)
    {
        var saved = new CaliperSaved();
        var uploaded = new Dictionary<CaliperMesh, string>(); // a screw used a hundred times is hashed and sent once
        foreach (var part in parts)
        {
            await SaveOneAsync(plan, saved, part.LocalPath, async at => new CaliperModelRequest
            {
                Version = at.Version,
                Configuration = part.Configuration,
                Units = part.Units,
                Mesh = await UploadAsync(part.Mesh, uploaded, ct).ConfigureAwait(false),
                Mass = MassRequest(part.Mass),
            }, ct).ConfigureAwait(false);
        }
        foreach (var assembly in assemblies)
        {
            Func<bool, Func<(long FileId, int Version), Task<CaliperModelRequest>>> request = listed => async at => new CaliperModelRequest
            {
                Version = at.Version,
                Configuration = assembly.Configuration,
                Units = assembly.Units,
                Components = await ComponentsAsync(plan, assembly.Components, listed, uploaded, ct).ConfigureAwait(false),
                Mass = MassRequest(assembly.Mass),
            };
            // A server from before it listed components without a file or a shape refuses a model that has one
            // (bad_model): for that server, the model goes without them, as it used to.
            await SaveOneAsync(plan, saved, assembly.LocalPath, request(true), ct, request(false)).ConfigureAwait(false);
        }
        return saved;
    }

    private async Task SaveOneAsync(
        CaliperPlan plan,
        CaliperSaved saved,
        string localPath,
        Func<(long FileId, int Version), Task<CaliperModelRequest>> request,
        CancellationToken ct,
        Func<(long FileId, int Version), Task<CaliperModelRequest>>? otherwise = null)
    {
        if (!plan.Versions.TryGetValue(Key(localPath), out var at))
        {
            return; // the plan said why
        }
        try
        {
            try
            {
                await _workspace.Api.PutCaliperModelAsync(at.FileId, await request(at).ConfigureAwait(false), ct).ConfigureAwait(false);
            }
            catch (VaultApiException e) when (e.Code == "bad_model" && otherwise != null)
            {
                await _workspace.Api.PutCaliperModelAsync(at.FileId, await otherwise(at).ConfigureAwait(false), ct).ConfigureAwait(false);
            }
            saved.Made++;
        }
        catch (VaultApiException e)
        {
            saved.Problems.Add($"{Path.GetFileName(localPath)}'s 3D model wasn't saved: {e.Message}");
        }
    }

    private async Task<List<CaliperComponentRequest>> ComponentsAsync(
        CaliperPlan plan,
        IEnumerable<CaliperComponent> components,
        bool listed,
        Dictionary<CaliperMesh, string> uploaded,
        CancellationToken ct)
    {
        var requests = new List<CaliperComponentRequest>();
        foreach (var component in components)
        {
            var request = new CaliperComponentRequest
            {
                Name = component.Name,
                Configuration = component.Configuration,
                Transform = component.Transform,
                Hidden = component.Hidden,
                Color = component.Color is { } color ? new[] { color.Red, color.Green, color.Blue } : null,
                Opacity = component.Color?.Opacity ?? 1,
                Children = await ComponentsAsync(plan, component.Children, listed, uploaded, ct).ConfigureAwait(false),
            };
            if (component.LocalPath != null)
            {
                if (plan.Versions.TryGetValue(Key(component.LocalPath), out var at))
                {
                    (request.FileId, request.Version) = (at.FileId, at.Version);
                }
                else
                {
                    // Not a version of the vault here: the server looks for it by where SolidWorks has it, each time
                    // the assembly is shown, and until it finds it shows the shape that comes with it, if one does.
                    request.Path = component.LocalPath.Length > MaxPath ? component.LocalPath.Substring(component.LocalPath.Length - MaxPath) : component.LocalPath;
                }
            }
            if (component.Mesh != null)
            {
                request.Mesh = await UploadAsync(component.Mesh, uploaded, ct).ConfigureAwait(false);
            }
            if (request.FileId == null && request.Mesh == null && request.Children.Count == 0 && (request.Path.Length == 0 || !listed))
            {
                continue; // a virtual part SolidWorks gave no shape: nothing to show
            }
            requests.Add(request);
        }
        return requests;
    }

    // A server from before it kept mass properties ignores them, and keeps the model all the same.
    private static CaliperMassRequest? MassRequest(CaliperMass? mass) => mass == null ? null : new CaliperMassRequest
    {
        Mass = mass.Mass,
        Volume = mass.Volume,
        Area = mass.Area,
        Density = mass.Density,
        Center = mass.Center,
        Inertia = mass.Inertia,
        InertiaAtOrigin = mass.InertiaAtOrigin,
        PrincipalMoments = mass.PrincipalMoments,
        PrincipalAxes = mass.PrincipalAxes,
        Materials = mass.Materials.ToList(),
    };

    /// <summary>Upload a mesh (if the server doesn't have it already), and give its SHA-256.</summary>
    private async Task<string> UploadAsync(CaliperMesh mesh, Dictionary<CaliperMesh, string> uploaded, CancellationToken ct)
    {
        if (uploaded.TryGetValue(mesh, out var known))
        {
            return known;
        }
        var bytes = mesh.ToArray();
        var sha256 = Hashing.Sha256(bytes);
        if (!await _workspace.Api.HasBlobAsync(sha256, ct).ConfigureAwait(false))
        {
            using var content = new MemoryStream(bytes, writable: false);
            await _workspace.Api.UploadBlobAsync(sha256, content, ct).ConfigureAwait(false);
        }
        uploaded[mesh] = sha256;
        return sha256;
    }

    private static string Key(string localPath) => CaliperPlan.Key(localPath);
}
