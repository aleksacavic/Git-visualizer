# Turns the kit's few lines of text into SVG paths, so no file of the kit depends on a font being installed: the
# wordmark and the social card's title in the kit's own face (branding/fonts, Bricolage Grotesque Bold), the rest in
# the design system's fonts (design-system/fonts). Run once when a line changes; the result is type.json.
# Not a dependency of the project: needs fontTools 4.55.3, brotli and uharfbuzz (pip), as design-system/fonts/README.md.
#   python3 branding/tools/outline.py   (from the repository root)
import json, os, tempfile, uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
FONTS = os.path.join(ROOT, "design-system", "fonts")
BRAND = os.path.join(ROOT, "branding", "fonts")
LINES = {  # key: (folder, font file, text)
    "name": (BRAND, "BricolageGrotesque-Bold.woff2", "UnderGit"),
    "title1": (BRAND, "BricolageGrotesque-Bold.woff2", "See what is inside"),
    "title2": (BRAND, "BricolageGrotesque-Bold.woff2", "your app\u2019s code"),
    "line": (FONTS, "Figtree-Regular.woff2", "TypeScript and JavaScript apps with Supabase"),
    "url": (FONTS, "JetBrainsMono-Medium.woff2", "undergit.pages.dev"),
}
num = lambda v: ("%.1f" % v).rstrip("0").rstrip(".")

def outline(folder, file, text):
    tt = TTFont(os.path.join(folder, file)); tt.flavor = None
    with tempfile.NamedTemporaryFile(suffix=".ttf", delete=False) as f: tt.save(f.name); ttf = f.name
    font = hb.Font(hb.Face(hb.Blob.from_file_path(ttf)))
    buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True, "liga": True})
    gs, order = tt.getGlyphSet(), tt.getGlyphOrder()
    x, d, bounds = 0, [], BoundsPen(gs)
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        g = gs[order[info.codepoint]]
        m = (1, 0, 0, -1, x + pos.x_offset, -pos.y_offset)  # font units, y down, baseline at 0
        pen = SVGPathPen(gs, ntos=num); g.draw(TransformPen(pen, m)); d.append(pen.getCommands())
        g.draw(TransformPen(bounds, m))
        x += pos.x_advance
    os.unlink(ttf)
    x0, y0, x1, y1 = bounds.bounds
    return {"font": file, "text": text, "upm": tt["head"].unitsPerEm, "cap": tt["OS/2"].sCapHeight,
            "advance": x, "box": [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)], "d": "".join(d)}

out = {k: outline(*v) for k, v in LINES.items()}
with open(os.path.join(os.path.dirname(__file__), "type.json"), "w") as f: json.dump(out, f, indent=1); f.write("\n")
print({k: (v["box"], v["advance"]) for k, v in out.items()})
