// UnderGit's marks: the one source of every concept's shapes (branding/README.md). Pure: no page, no file, no colour.
//
// Each mark is drawn on a 32-unit grid. Two weights, by size, as Spadework's kit has them:
//   small    lines of 4 units, for 16 to 48 px: at 16 px a line is 2 whole pixels, so the favicon stays crisp;
//   regular  lines of 3 units, for 64 px and up, where 4 would look heavy: at 64 px a line is 6 whole pixels.
// Straight lines are centred on even units, so their edges fall on whole pixels at the sizes each weight is for.
//
// Colours are passed in by the caller (make-brand.mjs reads them from design-system/primitives.css):
//   ink     every line and shape;
//   accent  the found thing (amber, --bb-brand-you); equal to ink for the one-colour mark.

export const GRID = 32;
export const WEIGHTS = { small: 4, regular: 3 };

/** The weight for a size in px: small below 64 px, regular from 64 px. */
export const weightFor = (px) => (px < 64 ? "small" : "regular");

const n = (v) => +v.toFixed(2);
const stroke = (d, p, w) =>
  `<path d="${d}" fill="none" stroke="${p.ink}" stroke-width="${n(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;
const dot = (cx, cy, r, fill) => `<circle cx="${cx}" cy="${cy}" r="${n(r)}" fill="${fill}"/>`;

/**
 * A found thing out in the open: amber inside a thin ring of ink, so it holds on paper, where amber alone is faint
 * (1.7:1 on --bb-page). Where ink already surrounds it (Hollow, Lens) it needs no ring. One colour: a solid ink dot.
 */
const foundOpen = (cx, cy, r, p, w) =>
  p.accent === p.ink
    ? dot(cx, cy, r, p.ink)
    : `<circle cx="${cx}" cy="${cy}" r="${n(r - w / 4)}" fill="${p.accent}" stroke="${p.ink}" stroke-width="${n(w / 2)}"/>`;

/**
 * The concepts. `draw(paint, w)` gives the inside of a 32 x 32 <svg> at line width `w`. `name`, `idea` and `parts`
 * are what branding/README.md says of each.
 */
export const CONCEPTS = {
  hollow: {
    name: "Hollow",
    idea: "A u hanging under a surface line, holding one found thing.",
    // The surface: y 8, x 3 to 29. The u: arms at x 8 and 24 from the surface down to y 16, then a half circle of
    // radius 8 round (16, 16), so the mark runs from y 6 to 26 at the small weight, centred on the grid. The found
    // thing: a dot at (16, 16), the centre of the bowl, 2 units clear of the u's inside at either weight.
    draw: (p, w) =>
      stroke("M3 8H29", p, w) + stroke("M8 8V16A8 8 0 0 0 24 16V8", p, w) + dot(16, 16, 6 - w / 2, p.accent),
  },
  soundings: {
    name: "Soundings",
    idea: "A surface line with three probes dropped to different depths, like soundings on a chart; the deepest finds something.",
    draw: (p, w) =>
      stroke("M4 8H28", p, w) +
      stroke("M8 8V14", p, w) + dot(8, 16, 3, p.ink) +
      stroke("M24 8V18", p, w) + dot(24, 20, 3, p.ink) +
      stroke("M16 8V20", p, w) + foundOpen(16, 24, 4.5, p, w),
  },
  lens: {
    name: "Lens",
    idea: "A lens held just under the surface line, seeing the one thing that was hidden there.",
    draw: (p, w) =>
      stroke("M3 6H29", p, w) +
      `<circle cx="14" cy="18" r="${n(7.5 - w / 2)}" fill="none" stroke="${p.ink}" stroke-width="${w}"/>` +
      dot(14, 18, 3, p.accent) + stroke("M19.5 23.5L26 30", p, w),
  },
  underline: {
    name: "Underline",
    idea: "Two parts wired to a third, underlined: a piece of the map UnderGit draws, set on the line that names it.",
    draw: (p, w) =>
      `<rect x="4" y="4" width="8" height="7" rx="2" fill="${p.ink}"/><rect x="20" y="4" width="8" height="7" rx="2" fill="${p.ink}"/>` +
      stroke("M8 11V14H24V11M16 14V15", p, w * 0.75) + foundOpen(16, 19, 4.5, p, w) + stroke("M4 28H28", p, w),
  },
};

export const ORDER = ["hollow", "soundings", "lens", "underline"];
export const RECOMMENDED = "hollow";

/** The mark's art at a weight, for callers that place it themselves (lockups, the social card). */
export const markArt = (key, paint, weight = "small") => CONCEPTS[key].draw(paint, WEIGHTS[weight]);

/**
 * One SVG string, viewBox 0 0 32 32. `weight` small or regular (default: by `size`, else regular); `size` sets width
 * and height; `title` names it for a reader (else aria-hidden); `ground` sets it on a rounded tile of that colour, at
 * 22 of 32 units (the tile's own margin is the clear space); `css` adds a <style> (the favicon's dark tab).
 */
export function markSvg(key, paint, { size, title, ground, weight, css } = {}) {
  const art = markArt(key, paint, weight ?? (size ? weightFor(size) : "regular"));
  const dims = size ? ` width="${size}" height="${size}"` : "";
  const label = title ? ` role="img" aria-label="${title}"` : ` aria-hidden="true"`;
  const style = css ? `<style>${css}</style>` : "";
  const body = ground
    ? `<rect width="32" height="32" rx="7" fill="${ground}"/><g transform="translate(5 5) scale(0.6875)">${art}</g>`
    : art;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"${dims}${label}>${style}${body}</svg>`;
}
