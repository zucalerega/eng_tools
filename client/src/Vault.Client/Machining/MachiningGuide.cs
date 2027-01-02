namespace Vault.Client.Machining;

/// <summary>
/// How to make a part, step by step, with the shop's machines; or, where they can't make it, what about its shape
/// they can't, and what would change that. <see cref="MachiningPlanner"/> writes it.
/// </summary>
public sealed class MachiningGuide
{
    internal MachiningGuide(
        string part, string material, string size, string machines, string stock, IReadOnlyList<GuideStep> steps, IReadOnlyList<MachiningProblem> problems, IReadOnlyList<string> notes) =>
        (Part, Material, Size, Machines, Stock, Steps, Problems, Notes) = (part, material, size, machines, stock, steps, problems, notes);

    public string Part { get; }

    public string Material { get; }

    /// <summary>The finished part, across each way.</summary>
    public string Size { get; }

    /// <summary>The machines it was planned for, in words.</summary>
    public string Machines { get; }

    /// <summary>What to start from; nothing, for a part that can't be made.</summary>
    public string Stock { get; }

    /// <summary>What to do, in order; none, for a part that can't be made.</summary>
    public IReadOnlyList<GuideStep> Steps { get; }

    /// <summary>What about the part's shape these machines can't make; none, for a part they can.</summary>
    public IReadOnlyList<MachiningProblem> Problems { get; }

    /// <summary>What to know before starting.</summary>
    public IReadOnlyList<string> Notes { get; }

    public bool CanBeMade => Problems.Count == 0;
}

/// <summary>One step: a machine, with the part held one way, and what to cut before it's let go.</summary>
public sealed class GuideStep
{
    internal GuideStep(string machine, string title, string hold, IReadOnlyList<GuideOperation> operations) =>
        (Machine, Title, Hold, Operations) = (machine, title, hold, operations);

    /// <summary>"Lathe", "Mill", "Waterjet", "Bandsaw", or "Bench".</summary>
    public string Machine { get; }

    public string Title { get; }

    /// <summary>How the part's held, and which way up.</summary>
    public string Hold { get; }

    public IReadOnlyList<GuideOperation> Operations { get; }

    /// <summary>Every face the step cuts.</summary>
    public IReadOnlyList<int> Faces => Operations.SelectMany(operation => operation.Faces).Distinct().ToList();
}

/// <summary>One cut: what, and with which cutter.</summary>
public sealed class GuideOperation
{
    internal GuideOperation(string text, IEnumerable<int> faces) => (Text, Faces) = (text, faces.Distinct().ToList());

    public string Text { get; }

    /// <summary>The faces it leaves, by their place in the shape.</summary>
    public IReadOnlyList<int> Faces { get; }
}

/// <summary>Something about a part's shape that the machines can't make: what, where, why, and what would fix it.</summary>
public sealed class MachiningProblem
{
    internal MachiningProblem(string title, string why, string fix, IEnumerable<int> faces, Vec at) =>
        (Title, Why, Fix, Faces, At) = (title, why, fix, faces.Distinct().ToList(), at);

    public string Title { get; }

    public string Why { get; }

    public string Fix { get; }

    /// <summary>The faces it's about, by their place in the shape.</summary>
    public IReadOnlyList<int> Faces { get; }

    /// <summary>Where it is, in the part's coordinates, in millimeters.</summary>
    public Vec At { get; }
}
