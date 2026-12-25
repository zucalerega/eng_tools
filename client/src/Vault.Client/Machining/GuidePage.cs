using System.Net;
using System.Text;

namespace Vault.Client.Machining;

/// <summary>A guide as a web page of its own, to print and take to the machines, with a box to tick for each cut.</summary>
public static class GuidePage
{
    private const string Style = """
        body { font: 11pt/1.45 "Segoe UI", system-ui, sans-serif; color: #1a1a1a; background: #fff; max-width: 48rem; margin: 2rem auto; padding: 0 1rem; }
        h1 { font-size: 1.5rem; margin: 0 0 .25rem; }
        h2 { font-size: 1.1rem; margin: 0 0 .25rem; }
        p { margin: .25rem 0; }
        .about { color: #555; }
        section { border-top: 1px solid #ccc; padding: .75rem 0; break-inside: avoid; }
        .machine { font-weight: 600; color: #555; }
        ul { list-style: none; margin: .5rem 0 0; padding: 0; }
        li { padding-left: 1.6rem; text-indent: -1.6rem; margin: .3rem 0; }
        li::before { content: ""; display: inline-block; width: .8rem; height: .8rem; margin-right: .8rem; border: 1px solid #555; vertical-align: -.1rem; }
        .problem h2 { color: #b00020; }
        .notes { color: #555; font-size: .92em; }
        article + article { break-before: page; margin-top: 3rem; }
        """;

    /// <summary>The page for a part: one guide for each of its bodies.</summary>
    public static string Html(string title, IEnumerable<MachiningGuide> guides)
    {
        var page = new StringBuilder();
        page.Append("<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n")
            .Append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n")
            .Append($"<title>{Text(title)}: machining guide</title>\n<style>\n{Style}\n</style>\n</head>\n<body>\n");
        foreach (var guide in guides)
        {
            page.Append($"<article>\n<h1>{Text(guide.Part)}</h1>\n<p class=\"about\">{Text(About(guide))}</p>\n");
            if (guide.CanBeMade)
            {
                page.Append($"<p><strong>Stock:</strong> {Text(guide.Stock)}</p>\n");
            }
            else
            {
                page.Append($"<p><strong>These machines can't make it as it's drawn ({Text(guide.Machines)}).</strong></p>\n");
            }
            foreach (var problem in guide.Problems)
            {
                page.Append($"<section class=\"problem\">\n<h2>{Text(problem.Title)}</h2>\n<p>{Text(problem.Why)}</p>\n<p><strong>To fix it:</strong> {Text(problem.Fix)}</p>\n</section>\n");
            }
            var number = 0;
            foreach (var step in guide.Steps)
            {
                number++;
                page.Append($"<section>\n<h2>{number}. {Text(step.Title)} <span class=\"machine\">({Text(step.Machine)})</span></h2>\n");
                if (step.Hold.Length > 0)
                {
                    page.Append($"<p>{Text(step.Hold)}</p>\n");
                }
                page.Append("<ul>\n");
                foreach (var cut in step.Operations)
                {
                    page.Append($"<li>{Text(cut.Text)}</li>\n");
                }
                page.Append("</ul>\n</section>\n");
            }
            if (guide.Notes.Count > 0)
            {
                page.Append("<section class=\"notes\">\n");
                foreach (var note in guide.Notes)
                {
                    page.Append($"<p>{Text(note)}</p>\n");
                }
                page.Append("</section>\n");
            }
            page.Append("</article>\n");
        }
        return page.Append("</body>\n</html>\n").ToString();
    }

    /// <summary>A guide's part in a line: "3 × 2 × 0.25 in, 6061 Alloy. Machines: lathe, mill, and bandsaw."</summary>
    public static string About(MachiningGuide guide) =>
        $"{guide.Size}{(guide.Material.Length > 0 ? ", " + guide.Material : "")}. Machines: {guide.Machines}.";

    private static string Text(string text) => WebUtility.HtmlEncode(text);
}
