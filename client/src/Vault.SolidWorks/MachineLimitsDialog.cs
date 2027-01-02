using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;
using Vault.Client.Machining;

namespace Vault.SolidWorks;

/// <summary>
/// What a shop's machines can do, for the machining guide to go by: how large a part each takes, and which cutters there
/// are. It starts from a school shop's usual ones.
/// </summary>
internal sealed class MachineLimitsDialog : Form
{
    private readonly Shop _shop;
    private readonly TableLayoutPanel _limits = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 3 };
    private readonly List<(Action<Shop> Show, Action Keep)> _fields = new List<(Action<Shop>, Action)>();

    public MachineLimitsDialog(Shop shop)
    {
        _shop = shop;
        SuspendLayout();
        Text = "Limits";
        Font = Theme.Base;
        BackColor = Theme.Surface;
        ForeColor = Theme.Text;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterParent;
        MinimizeBox = false;
        MaximizeBox = false;
        ShowInTaskbar = false;
        ClientSize = new Size(440, 560);
        Padding = new Padding(16, 12, 16, 12);

        _limits.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        _limits.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        _limits.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        Heading("Lathe");
        Length("Widest part", s => s.LatheSwing, (s, value) => s.LatheSwing = value);
        Length("Longest part", s => s.LatheLength, (s, value) => s.LatheLength = value);
        Length("Smallest hole a boring bar goes in", s => s.SmallestBoring, (s, value) => s.SmallestBoring = value);
        Tick("It's a CNC lathe, so it follows curves", s => s.CncLathe, (s, on) => s.CncLathe = on);
        Heading("Mill");
        Length("Table travel, the long way", s => s.MillLength, (s, value) => s.MillLength = value);
        Length("Table travel, the short way", s => s.MillWidth, (s, value) => s.MillWidth = value);
        Length("Tallest part", s => s.MillHeight, (s, value) => s.MillHeight = value);
        Length("Smallest end mill", s => s.SmallestEndMill, (s, value) => s.SmallestEndMill = value);
        Length("Largest end mill", s => s.LargestEndMill, (s, value) => s.LargestEndMill = value);
        Length("Largest corner-rounding radius", s => s.LargestRounding, (s, value) => s.LargestRounding = value);
        Length("Largest hole the boring head cuts", s => s.LargestBore, (s, value) => s.LargestBore = value);
        Tick("There's a rotary table, for cutting around circles", s => s.RotaryTable, (s, on) => s.RotaryTable = on);
        Heading("Waterjet");
        Length("Bed, the long way", s => s.WaterjetLength, (s, value) => s.WaterjetLength = value);
        Length("Bed, the short way", s => s.WaterjetWidth, (s, value) => s.WaterjetWidth = value);
        Length("Thickest plate", s => s.WaterjetThickness, (s, value) => s.WaterjetThickness = value);
        Length("Width of its cut", s => s.WaterjetKerf, (s, value) => s.WaterjetKerf = value);
        Heading("Bandsaw");
        Length("Tallest part", s => s.BandsawHeight, (s, value) => s.BandsawHeight = value);
        Length("Longest part", s => s.BandsawLength, (s, value) => s.BandsawLength = value);
        Length("Tightest curve, its radius", s => s.BandsawRadius, (s, value) => s.BandsawRadius = value);
        Heading("Drills, and how deep cutters go");
        Length("Smallest drill", s => s.SmallestDrill, (s, value) => s.SmallestDrill = value);
        Length("Largest drill", s => s.LargestDrill, (s, value) => s.LargestDrill = value);
        Length("Drills go as deep as", s => s.DrillReach, (s, value) => s.DrillReach = value, "× their width");
        Length("End mills go as deep as", s => s.EndMillReach, (s, value) => s.EndMillReach = value, "× their width");
        Length("Boring bars go as deep as", s => s.BoringReach, (s, value) => s.BoringReach = value, "× the hole's width");
        _limits.RowCount = _limits.RowStyles.Count;

        var scroll = new Panel { Dock = DockStyle.Fill, AutoScroll = true, Margin = new Padding(0, 4, 0, 8), Padding = new Padding(0, 0, 8, 0) };
        scroll.Controls.Add(_limits);
        var ok = Dialogs.Button("OK", DialogResult.OK);
        ok.Primary = true;
        ok.Click += (_, _) => _fields.ForEach(field => field.Keep());
        var usual = Dialogs.Button("Usual sizes", DialogResult.None);
        usual.Click += (_, _) => _fields.ForEach(field => field.Show(new Shop()));
        var cancel = Dialogs.Button("Cancel", DialogResult.Cancel);
        var layout = Dialogs.Layout(
            Dialogs.Words("What your machines can do, for the guide to go by. A part past one of these isn't given to that machine.", Theme.Base, Theme.Muted),
            scroll,
            Dialogs.Buttons(usual, ok, cancel));
        layout.RowStyles[1] = new RowStyle(SizeType.Percent, 100);
        Controls.Add(layout);
        AcceptButton = ok;
        CancelButton = cancel;
        _fields.ForEach(field => field.Show(shop));
        // Sizes are for a 100% (96 DPI) display; SolidWorks is DPI-aware, so this scales them.
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        ResumeLayout(false);
        PerformLayout();
    }

    private void Heading(string text)
    {
        var heading = Dialogs.Words(text, Theme.Bold, Theme.Text);
        heading.Margin = new Padding(0, _limits.RowStyles.Count == 0 ? 0 : 10, 0, 4);
        Add(heading, null, null);
    }

    private void Length(string text, Func<Shop, double> get, Action<Shop, double> set, string unit = "in")
    {
        var box = new NumericUpDown
        {
            DecimalPlaces = 3,
            Minimum = 0.001m,
            Maximum = 1000,
            Increment = 0.25m,
            Width = 84,
            TextAlign = HorizontalAlignment.Right,
            AccessibleName = text,
            Margin = new Padding(8, 0, 4, 2),
        };
        var name = Dialogs.Words(text, Theme.Base, Theme.Text);
        name.Margin = new Padding(0, 4, 0, 2);
        var units = Dialogs.Words(unit, Theme.Base, Theme.Muted);
        units.Margin = new Padding(0, 4, 0, 2);
        Add(name, box, units);
        _fields.Add((
            shop => box.Value = Math.Min(box.Maximum, Math.Max(box.Minimum, (decimal)get(shop))),
            () =>
            {
                // Only what was changed: a size shown to three places isn't always all of it (1/16).
                if (Math.Abs((double)box.Value - get(_shop)) > 0.0006)
                {
                    set(_shop, (double)box.Value);
                }
            }
        ));
    }

    private void Tick(string text, Func<Shop, bool> get, Action<Shop, bool> set)
    {
        var box = new CheckBox { Text = text, AutoSize = true, UseCompatibleTextRendering = false, Margin = new Padding(0, 4, 0, 2) };
        Add(box, null, null);
        _fields.Add((shop => box.Checked = get(shop), () => set(_shop, box.Checked)));
    }

    // A row: what it is, a box, and its unit; or one thing right across.
    private void Add(Control what, Control? box, Control? unit)
    {
        var row = _limits.RowStyles.Count;
        _limits.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        _limits.Controls.Add(what, 0, row);
        if (box == null || unit == null)
        {
            _limits.SetColumnSpan(what, 3);
            return;
        }
        _limits.Controls.Add(box, 1, row);
        _limits.Controls.Add(unit, 2, row);
    }
}
