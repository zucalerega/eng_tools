using System;
using System.IO;
using System.Text.Json;
using Vault.Client.Machining;

namespace Vault.SolidWorks;

/// <summary>
/// %APPDATA%\Vault\addin.json: where the workspace is, which server it was set up with, and the machines the machining
/// guide is for.
/// </summary>
internal sealed class AddinSettings
{
    private static readonly string AppData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
    private static readonly string FilePath = Path.Combine(AppData, "Vault", "addin.json");

    public string WorkspaceRoot { get; set; } = @"C:\VLT";

    public string? Server { get; set; }

    /// <summary>The machines picked in the machining guide's window, and their limits; null until they're changed.</summary>
    public Shop? Shop { get; set; }

    public static AddinSettings Load()
    {
        try
        {
            return File.Exists(FilePath)
                ? JsonSerializer.Deserialize<AddinSettings>(File.ReadAllText(FilePath)) ?? new AddinSettings()
                : new AddinSettings();
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            Log.Error("Couldn't read " + FilePath + "; using defaults", e);
            return new AddinSettings();
        }
    }

    public void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(FilePath));
        File.WriteAllText(FilePath, JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }));
    }
}
