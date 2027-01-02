using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Vault.Client.Machining;
using Face2 = SolidWorks.Interop.sldworks.Face2;

namespace Vault.SolidWorks;

/// <summary>
/// A part's machining guide, beside the model while you work: the machines to make it with, to tick; then the steps, or
/// what about its shape those machines can't make. Clicking a cut or a problem shows its faces in the model.
/// MachiningPlanner works the guide out, off SolidWorks' main thread, from what was read of the part.
/// </summary>
internal sealed class MachiningDialog : Form
{
    private readonly string _name;
    private readonly AddinSettings _settings;
    private readonly Shop _shop;
    private readonly Func<MachinablePart?> _read;
    private readonly Func<IEnumerable<Face2>, bool> _showFaces;
    private readonly ToolTip _tips = new ToolTip { AutoPopDelay = 20_000 };
    private readonly Label _about = Dialogs.Words("", Theme.Base, Theme.Muted);
    private readonly Pill _result = new Pill { Margin = new Padding(0, 4, 0, 6) };
    private readonly Label _message = Dialogs.Words("", Theme.Base, Theme.Ink(Tone.Attention));
    private readonly Panel _scroll = new Panel { Dock = DockStyle.Fill, AutoScroll = true, BackColor = Theme.Background };
    private readonly CheckBox _cnc;
    private readonly List<(CheckBox Box, Func<bool> On)> _ticks = new List<(CheckBox, Func<bool>)>();
    private readonly FlatButton _save;
    private MachinablePart? _part;
    private IReadOnlyList<MachiningGuide> _guides = Array.Empty<MachiningGuide>();
    private Label? _chosen;
    private bool _ticking; // the boxes are being set to the shop, and not the other way
    private int _asked; // each plan asked for has a number, so an older one that finishes late isn't shown

    /// <param name="name">The part's file name.</param>
    /// <param name="settings">Where the machines picked are kept.</param>
    /// <param name="read">Reads the part as it is now; null when it isn't open.</param>
    /// <param name="showFaces">Shows faces in the model; false when they're gone.</param>
    public MachiningDialog(string name, AddinSettings settings, Func<MachinablePart?> read, Func<IEnumerable<Face2>, bool> showFaces)
    {
        (_name, _settings, _read, _showFaces) = (name, settings, read, showFaces);
        _shop = settings.Shop ??= new Shop();
        SuspendLayout();
        Text = "Machining guide: " + name;
        Font = Theme.Base;
        BackColor = Theme.Background;
        ForeColor = Theme.Text;
        FormBorderStyle = FormBorderStyle.SizableToolWindow;
        StartPosition = FormStartPosition.CenterParent;
        ShowInTaskbar = false;
        ClientSize = new Size(480, 680);
        MinimumSize = new Size(380, 360);
        Padding = new Padding(12, 10, 12, 10);

        var machines = Row();
        _cnc = Tick("CNC mill", () => _shop.CncMill, on => _shop.CncMill = on, "The mill follows curves on its own. Without this, it cuts straight lines and holes, as you do by hand.");
        machines.Controls.AddRange(new Control[]
        {
            Machine("Lathe", Machines.Lathe),
            Machine("Mill", Machines.Mill),
            _cnc,
            Machine("Waterjet", Machines.Waterjet),
            Machine("Bandsaw", Machines.Bandsaw),
        });
        var limits = Action("Limits...", Limits, "How large a part your machines take, and which cutters you have.");
        var again = Action("Read again", () => Run(ReadAsync), "Read the part again, after you change it.");
        _save = Action("Save or print...", Save, "Save the guide as a web page, and open it in your browser, to print from there.");
        _save.Enabled = false;
        var buttons = Row();
        buttons.Controls.AddRange(new Control[] { _save, again, limits });

        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 7 };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        var rows = new Control[] { Dialogs.Words(Path.GetFileNameWithoutExtension(name), Theme.Heading, Theme.Text), _about, machines, _result, _message, _scroll, buttons };
        for (var i = 0; i < rows.Length; i++)
        {
            layout.RowStyles.Add(rows[i] == _scroll ? new RowStyle(SizeType.Percent, 100) : new RowStyle(SizeType.AutoSize));
            layout.Controls.Add(rows[i], 0, i);
        }
        Controls.Add(layout);
        ShowShop();
        // Sizes are for a 100% (96 DPI) display; SolidWorks is DPI-aware, so this scales them.
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        ResumeLayout(false);
        PerformLayout();
    }

    /// <summary>Read the part as it is in SolidWorks now, and work out its guide.</summary>
    public async Task ReadAsync()
    {
        ShowShop();
        _result.Show("Reading the part...", Tone.Muted);
        Say("");
        await Task.Yield(); // let that show before SolidWorks is busy for a moment
        _part = _read();
        if (_part == null || _part.Bodies.Count == 0)
        {
            _guides = Array.Empty<MachiningGuide>();
            _save.Enabled = false;
            _asked++;
            Fill(Enumerable.Empty<Control>());
            _result.Show("Nothing to make", Tone.Muted);
            Say(_part == null ? $"{_name} isn't open in SolidWorks. Open it, then click Read again." : $"{_name} shows no solid body. A surface has no thickness to machine.");
            return;
        }
        await PlanAsync();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _tips.Dispose();
        }
        base.Dispose(disposing);
    }

    private async Task PlanAsync()
    {
        var asked = ++_asked;
        if (_part is not { Bodies.Count: > 0 } part)
        {
            return;
        }
        if ((_shop.Machines & Machines.All) == Machines.None)
        {
            _guides = Array.Empty<MachiningGuide>();
            _save.Enabled = false;
            Fill(Enumerable.Empty<Control>());
            _result.Show("No machines", Tone.Muted);
            Say("Tick the machines you have.");
            return;
        }
        _result.Show("Working out how to make it...", Tone.Info);
        Say("");
        var (shapes, shop) = (part.Bodies.Select(body => body.Shape).ToList(), _shop.Copy());
        var guides = await Task.Run(() => shapes.Select(shape => MachiningPlanner.Plan(shape, shop)).ToList());
        if (asked != _asked || IsDisposed)
        {
            return;
        }
        _guides = guides;
        _save.Enabled = true;
        ShowGuides(part);
    }

    // --- what it says ------------------------------------------------------------------------------

    private void ShowGuides(MachinablePart part)
    {
        var problems = _guides.Sum(guide => guide.Problems.Count);
        var steps = _guides.Sum(guide => guide.Steps.Count);
        _about.Text = _guides.Count == 1
            ? _guides[0].Size + (_guides[0].Material.Length > 0 ? ", " + _guides[0].Material : "")
            : $"{_guides.Count} bodies, each with a guide of its own";
        _result.Show(problems > 0 ? $"Can't be made: {Count(problems, "problem")} to fix" : $"Can be made, in {Count(steps, "step")}", problems > 0 ? Tone.Problem : Tone.Good);
        Say(problems > 0 ? "These machines can't make the part as it's drawn. Click a problem to see it in the model." : "");
        var cards = new List<Control>();
        for (var i = 0; i < _guides.Count; i++)
        {
            var (guide, faces) = (_guides[i], part.Bodies[i].Faces);
            if (_guides.Count > 1)
            {
                cards.Add(Words(guide.Part + ": " + guide.Size, Theme.Heading, Theme.Text));
            }
            cards.AddRange(guide.Problems.Select(problem => ProblemCard(problem, faces)));
            if (guide.CanBeMade)
            {
                cards.Add(CardOf(Words("Start from", Theme.Bold, Theme.Text), Words(guide.Stock, Theme.Base, Theme.Text)));
            }
            cards.AddRange(guide.Steps.Select((step, number) => StepCard(number + 1, step, faces)));
            cards.AddRange(guide.Notes.Select(note => Words(note, Theme.Base, Theme.Muted)));
        }
        Fill(cards);
    }

    private Card StepCard(int number, GuideStep step, IReadOnlyList<Face2> faces)
    {
        var rows = new List<Control> { Words($"{number}. {step.Title} ({step.Machine.ToLowerInvariant()})", Theme.Bold, Theme.Text) };
        if (step.Hold.Length > 0)
        {
            rows.Add(Words(step.Hold, Theme.Base, Theme.Muted));
        }
        rows.AddRange(step.Operations.Select(cut => Line("•  " + cut.Text, cut.Faces, faces)));
        return CardOf(rows.ToArray());
    }

    private Card ProblemCard(MachiningProblem problem, IReadOnlyList<Face2> faces) => CardOf(
        Words(problem.Title, Theme.Bold, Theme.Ink(Tone.Problem)),
        Line(problem.Why, problem.Faces, faces),
        Words("To fix it: " + problem.Fix, Theme.Base, Theme.Text));

    // A line that shows its faces in the model when it's clicked; a plain one, when it's about none.
    private Label Line(string text, IReadOnlyList<int> about, IReadOnlyList<Face2> faces)
    {
        var line = Words(text, Theme.Base, Theme.Text);
        line.Padding = Pad(4, 2, 4, 2);
        if (about.Count == 0)
        {
            return line;
        }
        line.Cursor = Cursors.Hand;
        line.AccessibleRole = AccessibleRole.Link;
        _tips.SetToolTip(line, about.Count == 1 ? "Click to see its face in the model" : $"Click to see its {about.Count} faces in the model");
        line.MouseEnter += (_, _) => line.BackColor = line == _chosen ? Theme.Tint(Tone.Info) : Theme.Hover;
        line.MouseLeave += (_, _) => line.BackColor = line == _chosen ? Theme.Tint(Tone.Info) : Color.Empty;
        line.Click += (_, _) => Guarded(() =>
        {
            if (_chosen != null)
            {
                _chosen.BackColor = Color.Empty;
            }
            _chosen = line;
            line.BackColor = Theme.Tint(Tone.Info);
            Say(_showFaces(about.Select(face => faces[face])) ? "" : "The part has changed since it was read, or was closed. Click Read again.");
        });
        return line;
    }

    // Put these in the scrolling part, in place of what's there.
    private void Fill(IEnumerable<Control> rows)
    {
        _chosen = null;
        var column = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 1 };
        column.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        column.SuspendLayout();
        foreach (var row in rows)
        {
            column.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            column.Controls.Add(row, 0, column.RowStyles.Count - 1);
        }
        column.RowCount = column.RowStyles.Count;
        _scroll.SuspendLayout();
        var before = _scroll.Controls.Cast<Control>().ToList();
        _scroll.Controls.Clear();
        _scroll.AutoScrollPosition = Point.Empty;
        _scroll.Controls.Add(column);
        column.ResumeLayout();
        _scroll.ResumeLayout();
        before.ForEach(old => old.Dispose());
    }

    private Card CardOf(params Control[] rows)
    {
        // Made after the window was scaled for the display, so it's scaled here.
        var card = new Card { Padding = Pad(10, 8, 10, 8), Margin = Pad(0, 0, 0, 8) };
        foreach (var row in rows)
        {
            card.Add(row);
        }
        return card;
    }

    private Label Words(string text, Font font, Color color)
    {
        var words = Dialogs.Words(text, font, color);
        words.Margin = Pad(0, 0, 0, 4);
        words.UseMnemonic = false; // an & in a name is an &
        return words;
    }

    private Padding Pad(int left, int top, int right, int bottom) =>
        new Padding(LogicalToDeviceUnits(left), LogicalToDeviceUnits(top), LogicalToDeviceUnits(right), LogicalToDeviceUnits(bottom));

    private void Say(string text)
    {
        _message.Text = text;
        _message.Visible = text.Length > 0;
    }

    private static string Count(int count, string one) => count == 1 ? "1 " + one : $"{count} {one}s";

    // --- the machines ------------------------------------------------------------------------------

    private CheckBox Machine(string text, Machines machine) =>
        Tick(text, () => _shop.Has(machine), on => _shop.Machines = on ? _shop.Machines | machine : _shop.Machines & ~machine);

    private CheckBox Tick(string text, Func<bool> on, Action<bool> changed, string? tip = null)
    {
        var box = new CheckBox { Text = text, AutoSize = true, UseCompatibleTextRendering = false, Margin = new Padding(0, 0, 12, 2) };
        _ticks.Add((box, on));
        box.CheckedChanged += (_, _) => Run(() =>
        {
            if (_ticking)
            {
                return Task.CompletedTask;
            }
            changed(box.Checked);
            ShowShop();
            return ShopChangedAsync();
        });
        if (tip != null)
        {
            _tips.SetToolTip(box, tip);
        }
        return box;
    }

    // The boxes as the shop is: every part's window is about the same one, so another's may have changed it.
    private void ShowShop()
    {
        _ticking = true;
        _ticks.ForEach(tick => tick.Box.Checked = tick.On());
        _ticking = false;
        _cnc.Enabled = _shop.Has(Machines.Mill);
    }

    private void Limits()
    {
        using var limits = new MachineLimitsDialog(_shop);
        if (limits.ShowDialog(this) == DialogResult.OK)
        {
            Run(ShopChangedAsync);
        }
    }

    private async Task ShopChangedAsync()
    {
        try
        {
            _settings.Save();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Log.Error("Couldn't keep the machines that were picked", e); // the guide goes by them all the same
        }
        await PlanAsync();
    }

    // --- saving ------------------------------------------------------------------------------------

    private void Save()
    {
        var name = Path.GetFileNameWithoutExtension(_name);
        using var save = new SaveFileDialog
        {
            Title = "Save the machining guide",
            FileName = name + " machining guide.html",
            Filter = "Web page (*.html)|*.html",
            InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
        };
        if (save.ShowDialog(this) == DialogResult.OK)
        {
            File.WriteAllText(save.FileName, GuidePage.Html(name, _guides));
            Process.Start(new ProcessStartInfo(save.FileName) { UseShellExecute = true })?.Dispose();
        }
    }

    // --- handlers, which nothing may escape from into SolidWorks -----------------------------------

    private FlatButton Action(string text, Action click, string tip)
    {
        var button = new FlatButton(text);
        button.Click += (_, _) => Guarded(click);
        _tips.SetToolTip(button, tip);
        return button;
    }

    private void Guarded(Action action)
    {
        try
        {
            action();
        }
        catch (Exception e)
        {
            Failed(e);
        }
    }

    private async void Run(Func<Task> action)
    {
        try
        {
            await action();
        }
        catch (Exception e)
        {
            Failed(e);
        }
    }

    private void Failed(Exception e)
    {
        Log.Error("The machining guide failed", e);
        if (!IsDisposed)
        {
            _result.Show("Something went wrong", Tone.Problem);
            Say(e is IOException or UnauthorizedAccessException or ArgumentException ? e.Message : $"Details are in {Log.FilePath}");
        }
    }

    private static FlowLayoutPanel Row() => new FlowLayoutPanel
    {
        Dock = DockStyle.Fill,
        AutoSize = true,
        AutoSizeMode = AutoSizeMode.GrowAndShrink,
        Margin = new Padding(0, 6, 0, 0),
    };
}
