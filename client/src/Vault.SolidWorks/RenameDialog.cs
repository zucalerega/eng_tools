using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

namespace Vault.SolidWorks;

/// <summary>Asks what to rename a file or a folder in the vault to. A file keeps its type.</summary>
internal sealed class RenameDialog : Form
{
    private readonly TextBox _name = new TextBox
    {
        Dock = DockStyle.Fill,
        BorderStyle = BorderStyle.FixedSingle,
        MaxLength = 150,
        Margin = new Padding(0, 4, 0, 8),
    };

    private readonly string _current;
    private readonly bool _folder;

    public RenameDialog(string current, bool folder)
    {
        _current = current;
        _folder = folder;
        SuspendLayout();
        Text = "Rename";
        Font = Theme.Base;
        BackColor = Theme.Surface;
        ForeColor = Theme.Text;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterParent;
        MinimizeBox = false;
        MaximizeBox = false;
        ShowInTaskbar = false;
        ClientSize = new Size(440, 200);
        Padding = new Padding(16, 12, 16, 12);

        var heading = Dialogs.Words($"Rename {current}", Theme.Heading, Theme.Text);
        var prompt = Dialogs.Words(
            folder
                ? "Everyone's copies of what's in it follow. A folder with parts in it that assemblies use somewhere else "
                    + "can't keep them findable: Vault asks first."
                : "The file keeps its type, and everyone's copies follow. A file that assemblies or drawings use, or "
                    + "that's checked out, or named by a part number, can't change its name without a word from Vault first.",
            Theme.Base,
            Theme.Muted);
        _name.Text = current;
        var ok = Dialogs.Button("Rename", DialogResult.OK);
        ok.Primary = true;
        var cancel = Dialogs.Button("Cancel", DialogResult.Cancel);
        _name.TextChanged += (_, _) => ok.Enabled = Changed();
        ok.Enabled = false;
        Controls.Add(Dialogs.Layout(heading, prompt, _name, Dialogs.Buttons(ok, cancel)));
        AcceptButton = ok;
        CancelButton = cancel;
        // Sizes are for a 100% (96 DPI) display; SolidWorks is DPI-aware, so this scales them.
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        ResumeLayout(false);
        PerformLayout();
    }

    /// <summary>The name typed, without the spaces round it.</summary>
    public string NewName => _name.Text.Trim();

    // Different from now (its case may change), and for a file, the same type: the vault says no to another.
    private bool Changed() =>
        NewName.Length > 0
        && !string.Equals(NewName, _current, StringComparison.Ordinal)
        && (_folder || string.Equals(Path.GetExtension(NewName), Path.GetExtension(_current), StringComparison.OrdinalIgnoreCase));

    // A file's name is selected without its type, so typing leaves that as it was.
    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        _name.Focus();
        _name.Select(0, _folder ? _current.Length : _current.Length - Path.GetExtension(_current).Length);
    }
}
