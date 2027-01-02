using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Vault.SolidWorks;

/// <summary>
/// Machining guide: how to make the active part with the shop's machines, step by step, in a window of its own beside
/// the model (MachiningDialog), one for each part. It only reads the part, so it doesn't need the vault, or a check-out.
/// </summary>
internal sealed partial class VaultPane
{
    private readonly Dictionary<string, MachiningDialog> _guides = new Dictionary<string, MachiningDialog>(StringComparer.OrdinalIgnoreCase);

    private Task OpenMachiningGuideAsync(string path)
    {
        if (_guides.TryGetValue(path, out var open))
        {
            open.Activate();
            return open.ReadAsync();
        }
        var guide = new MachiningDialog(Path.GetFileName(path), _settings, () => _sw.ReadForMachining(path), faces => _sw.ShowFaces(path, faces));
        _guides[path] = guide;
        guide.FormClosed += (_, _) =>
        {
            _guides.Remove(path);
            guide.Dispose(); // a window that isn't a dialog isn't done with until it's told
        };
        guide.Show(new SolidWorksWindow(_sw.Window));
        return guide.ReadAsync();
    }

    private void CloseMachiningGuides() => _guides.Values.ToList().ForEach(guide => guide.Close());

    private sealed class SolidWorksWindow : IWin32Window
    {
        public SolidWorksWindow(IntPtr handle) => Handle = handle;

        public IntPtr Handle { get; }
    }
}
