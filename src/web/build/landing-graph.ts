// The landing page's graph (D-34), drawn when the site is built: the sample's boxes and lines (landing-sample.ts) laid
// out twice (landing-layout.ts), as five columns for a wide screen and as rows with arcs for a phone, each an SVG
// with its own ids. The sizes are the design tokens' (design-system/web.css, `--hero-graph-*` and `--hero-phone-*`),
// read here as the report's map reads its own (D-9); colours, type and every state are the site's stylesheet's
// (site/site-hero.css). Every text goes through the `html` template, so it is escaped as in every report. The page
// is complete without a script: the drawing is finished, its finding shown; site/hero.ts only lights and moves it.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readAsset, resolveTokens, tokenPx } from "../../node/assets.ts";
import { html, join as joinHtml, type Html } from "../../report/html.ts";
import { RULE_TEXT, STATUS_WORD, num, plural } from "../../report/labels.ts";
import { TIERS } from "../../report/draw-map.ts";
import { arcs, layered, type ArcGeometry, type Box, type Laid, type LayeredGeometry } from "./landing-layout.ts";
import { KIND_WORDS, SAMPLE_NAME, kindCount, type Showcase } from "./landing-sample.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const KINDS = ["imports", "data", "invokes"] as const;

/** The design tokens with the website's layer, resolved to raw text, for the sizes the drawing is laid out in. */
function tokens(): Map<string, string> {
  const web = readFileSync(join(ROOT, "design-system", "web.css"), "utf8");
  return resolveTokens((name) => readAsset(name) + (name === "component.css" ? `\n${web}` : ""));
}

type Sizes = { wide: LayeredGeometry; phone: ArcGeometry; inset: number; icon: number; line: number; radius: number; arrow: number; grid: number; focus: number };

export function graphSizes(t: Map<string, string> = tokens()): Sizes {
  const px = (name: string) => tokenPx(t, `--hero-${name}`);
  return {
    wide: {
      pad: px("graph-pad"), head: px("graph-head"), column: px("graph-column"), gapX: px("graph-gap-x"), node: px("graph-node"),
      gapY: px("graph-gap-y"), lane: px("graph-lane"), port: px("graph-port"), callout: px("graph-callout"), calloutGap: px("graph-callout-gap"),
    },
    phone: {
      pad: px("phone-pad"), head: px("phone-head"), row: px("phone-row"), gapY: px("phone-gap-y"), tierGap: px("phone-tier-gap"),
      width: px("phone-width"), lane: px("phone-lane"), arcPad: px("phone-arc-pad"), port: px("phone-port"), radius: px("phone-radius"),
      callout: px("graph-callout"), calloutGap: px("phone-gap-y"),
    },
    inset: px("graph-inset"), icon: px("graph-icon"), line: px("graph-line"), radius: px("graph-radius"), arrow: px("graph-arrow"), grid: px("graph-grid"),
    focus: px("graph-focus-gap"),
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** A small line drawing for each tier, and for a table, a bucket and an RPC function, in a 16-unit square. */
const ICONS: Record<string, string> = {
  browser: "M2 3.5h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM1 6.5h14M3.5 5h.01M5.5 5h.01",
  shared: "M5.5 2.5c-1.5 0-2 .7-2 2v1.6c0 1-.6 1.6-1.5 1.9.9.3 1.5.9 1.5 1.9v1.6c0 1.3.5 2 2 2M10.5 2.5c1.5 0 2 .7 2 2v1.6c0 1 .6 1.6 1.5 1.9-.9.3-1.5.9-1.5 1.9v1.6c0 1.3-.5 2-2 2",
  server: "M2.5 2.5h11v4.5h-11zM2.5 9h11v4.5h-11zM5 4.75h.01M5 11.25h.01",
  edge: "M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z",
  table: "M2.5 4c0-1.1 2.5-2 5.5-2s5.5.9 5.5 2v8c0 1.1-2.5 2-5.5 2s-5.5-.9-5.5-2zM2.5 4c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2M2.5 8c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2",
  bucket: "M2 4.5h12l-1.4 8.6a1 1 0 0 1-1 .9H4.4a1 1 0 0 1-1-.9zM1.5 4.5h13M6 2h4",
  rpc: "M6 2.5C4 4 3.5 6 3.5 8s.5 4 2.5 5.5M10 2.5c2 1.5 2.5 3.5 2.5 5.5s-.5 4-2.5 5.5M6.5 8h3",
  warn: "M8 2 14.5 13.5h-13zM8 6.5v3.2M8 11.6h.01",
};
const iconOf = (s: Showcase, i: number) => {
  const n = s.nodes[i]!;
  if (n.tier < 4) return TIERS[n.tier]!.key;
  return n.detail === "Storage bucket" ? "bucket" : n.detail === "RPC function" ? "rpc" : "table";
};

/**
 * One box: the keyboard's focus ring round it (drawn only on focus, Codex BR-25), its icon, its name in the code's type,
 * its detail; a table's RLS state as a dot in its tone. The box with the finding names the finding too (BR-24).
 */
function box(s: Showcase, i: number, b: Box, z: Sizes, id: string): Html {
  const n = s.nodes[i]!;
  const mid = b.y + b.h / 2;
  const tx = b.x + z.inset + z.icon + z.inset * 0.75;
  const warn = s.finding?.node === i;
  const said = `${n.label}, ${TIERS[n.tier]!.name}: ${n.files.length ? plural(n.files.length, "file") : n.detail}${warn ? `. ${findingWords(s)}` : ""}`;
  return html`<g class="g-node g-tier-${n.tier}${warn ? " g-warn" : ""}" data-node="${i}" data-tier="${n.tier}" tabindex="0" role="button" aria-pressed="false" aria-label="${said}" aria-describedby="${id}-readout">
<rect class="g-focus" x="${r1(b.x - z.focus)}" y="${r1(b.y - z.focus)}" width="${r1(b.w + 2 * z.focus)}" height="${r1(b.h + 2 * z.focus)}" rx="${r1(z.radius + z.focus)}"/>
<rect class="g-box" x="${r1(b.x)}" y="${r1(b.y)}" width="${b.w}" height="${b.h}" rx="${z.radius}"/>
<path class="g-icon" transform="translate(${r1(b.x + z.inset)} ${r1(mid - z.icon / 2)})" d="${ICONS[iconOf(s, i)]!}"/>
<text class="g-label" x="${r1(tx)}" y="${r1(mid - z.line / 4)}">${n.label}</text>
<text class="g-detail" x="${r1(tx)}" y="${r1(mid + z.line - z.line / 4)}">${n.detail}</text>
${n.tone ? html`<circle class="g-state g-state-${n.tone}" cx="${r1(b.x + b.w - z.inset)}" cy="${r1(mid)}" r="${z.arrow / 2}"/>` : ""}
</g>`;
}

/** The App UI boxes that read the finding's box: the callout's last line. */
const readers = (s: Showcase) => s.edges.filter((e) => e.to === s.finding!.node && s.nodes[e.from]!.tier === 0).map((e) => s.nodes[e.from]!.label);

/** The finding in words, as the callout shows it, for the box's name and the table (Codex BR-24). */
const findingWords = (s: Showcase) => {
  const f = s.finding!, from = readers(s);
  return `${STATUS_WORD[f.status]}: ${RULE_TEXT[f.ruleId]?.name ?? f.ruleId}. ${f.title}${from.length ? ` (read by ${from.join(", ")})` : ""}.`;
};

/** The finding the graph ends on, under its box: the snapshot's own status and rule, and the boxes that read it. */
function callout(s: Showcase, b: Box, z: Sizes): Html {
  const f = s.finding!;
  const from = readers(s);
  const words = (RULE_TEXT[f.ruleId]?.name ?? f.ruleId).split(" ");
  const cut = Math.ceil(words.length / 2);
  const x = b.x + z.inset, row = (k: number) => r1(b.y + z.inset + z.line * k + z.line / 4);
  const top = s.nodes[f.node]!;
  return html`<g class="g-callout" data-node="${f.node}" aria-hidden="true">
<path class="g-callout-tick" d="M${r1(b.x + b.w / 2)} ${r1(b.y - z.wide.calloutGap)}V${r1(b.y)}"/>
<rect class="g-callout-box" x="${r1(b.x)}" y="${r1(b.y)}" width="${b.w}" height="${b.h}" rx="${z.radius}"/>
<path class="g-callout-icon" transform="translate(${r1(x)} ${r1(b.y + z.inset - z.line / 4)}) scale(0.75)" d="${ICONS.warn!}"/>
<text class="g-callout-word" x="${r1(x + z.icon)}" y="${row(0.45)}">${STATUS_WORD[f.status]} · ${top.label}</text>
<text class="g-callout-title" x="${r1(x)}" y="${row(1.5)}">${words.slice(0, cut).join(" ")}</text>
<text class="g-callout-title" x="${r1(x)}" y="${row(2.65)}">${words.slice(cut).join(" ")}</text>
${from.length ? html`<text class="g-callout-from" x="${r1(x)}" y="${row(3.75)}">read by ${from.join(", ")}</text>` : ""}
</g>`;
}

/** The arrow heads, one per kind, and the scan's beam, under ids of this drawing's own. */
function defs(id: string, z: Sizes, vertical: boolean): Html {
  const a = z.arrow;
  return html`<defs>
${KINDS.map((k) => html`<marker id="${id}-arrow-${k}" viewBox="0 0 ${a} ${a}" refX="${a}" refY="${a / 2}" markerWidth="${a}" markerHeight="${a}" markerUnits="userSpaceOnUse" orient="auto"><path class="g-arrow g-k-${k}" d="M0 0L${a} ${a / 2}L0 ${a}z"/></marker>`)}
<linearGradient id="${id}-beam" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}"><stop class="g-beam-stop" offset="0" stop-opacity="0"/><stop class="g-beam-stop" offset="0.85" stop-opacity="0.16"/><stop class="g-beam-stop" offset="1" stop-opacity="0.32"/></linearGradient>
${[1, 2, 3].map((n) => html`<radialGradient id="${id}-wash-${n}"><stop class="g-wash-${n}" offset="0"/><stop class="g-wash-${n}" offset="1" stop-opacity="0"/></radialGradient>`)}
<pattern id="${id}-dots" width="${z.grid}" height="${z.grid}" patternUnits="userSpaceOnUse"><circle class="g-dot" cx="${z.grid / 2}" cy="${z.grid / 2}" r="${z.grid / 20}"/></pattern>
<filter id="${id}-glow" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="${z.arrow / 2}"/></filter>
</defs>`;
}

/** The quiet ground under a drawing: a faint wash in the lines' colours, a grid of dots, fading out at the edges. */
function ground(laid: Laid, id: string, wide: boolean): Html {
  const { width: w, height: h } = laid;
  const washes: [number, number, number, number][] = wide ? [[0.12, 0.4, 0.45, 0.7], [0.9, 0.65, 0.4, 0.65], [0.55, 1, 0.35, 0.45]] : [[0.85, 0.08, 0.9, 0.12], [0.15, 0.5, 0.9, 0.15], [0.75, 0.92, 0.9, 0.12]];
  // The ground fades into the page at every edge: an ellipse touching the drawing's four sides, clear in the middle,
  // the page's own colour at its rim and past it, so nothing frames the graph.
  const r = Math.max(w, h) / 2, k = w >= h ? `1 ${r1(h / w)}` : `${r1(w / h)} 1`;
  const all = html`x="${r1(-w)}" y="${r1(-h)}" width="${r1(3 * w)}" height="${r1(3 * h)}"`;
  return html`<g class="g-ground" aria-hidden="true">
<radialGradient id="${id}-fade" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="${r1(r)}" gradientTransform="translate(${r1(w / 2)} ${r1(h / 2)}) scale(${k})"><stop class="g-fade" offset="0.55" stop-opacity="0"/><stop class="g-fade" offset="0.98"/></radialGradient>
<g class="g-wash">${washes.map(([x, y, rx, ry], n) => html`<ellipse cx="${r1(x * w)}" cy="${r1(y * h)}" rx="${r1(rx * w)}" ry="${r1(ry * h)}" fill="url(#${id}-wash-${n + 1})"/>`)}</g>
<rect ${all} fill="url(#${id}-dots)"/>
<rect ${all} fill="url(#${id}-fade)"/>
</g>`;
}

/** One drawing: bands and tier names, glows, lines, boxes, the callout, the beam. `wide` picks the layout. */
function drawing(s: Showcase, laid: Laid, z: Sizes, id: string, wide: boolean): Html {
  const bands = laid.bands.map((b, r) => {
    const t = TIERS[r]!;
    const head = wide
      ? html`<text class="g-tier-n" x="${r1(b.x)}" y="${r1(b.y + z.line)}">${String(r + 1).padStart(2, "0")}</text><text class="g-tier-name" x="${r1(b.x + z.icon * 1.5)}" y="${r1(b.y + z.line)}">${t.name}</text><text class="g-tier-note" x="${r1(b.x)}" y="${r1(b.y + z.line * 2.2)}">${t.note}</text>`
      : html`<text class="g-tier-n" x="${r1(b.x)}" y="${r1(b.y + z.line * 1.4)}">${String(r + 1).padStart(2, "0")}</text><text class="g-tier-name" x="${r1(b.x + z.icon * 1.5)}" y="${r1(b.y + z.line * 1.4)}">${t.name}</text>`;
    const band = wide
      ? html`<rect class="g-band" x="${r1(b.x - z.inset)}" y="${r1(b.y - z.inset / 2)}" width="${r1(b.w + 2 * z.inset)}" height="${r1(b.h + z.inset)}" rx="${z.radius * 1.5}"/>`
      : html`<rect class="g-band" x="${r1(b.x - z.inset / 2)}" y="${r1(b.y)}" width="${r1(laid.width - b.x - z.phone.pad + z.inset)}" height="${r1(b.h)}" rx="${z.radius}"/>`;
    return html`<g class="g-tier" data-tier="${r}">${band}${head}</g>`;
  });
  const lines = s.edges.map((e, k) => {
    const attrs = html`data-line="${k}" data-from="${e.from}" data-to="${e.to}" data-kind="${e.kind}"`;
    return html`<g class="g-edge g-k-${e.kind}" ${attrs}><path class="g-hit" d="${laid.paths[k]!}"/><path class="g-line" d="${laid.paths[k]!}" marker-end="url(#${id}-arrow-${e.kind})"/></g>`;
  });
  const halos = s.edges.map((e, k) => html`<path class="g-halo g-k-${e.kind}" data-line="${k}" d="${laid.paths[k]!}"/>`);
  const beam = wide
    ? html`<rect class="g-beam-glow" x="${-z.wide.gapX}" y="0" width="${z.wide.gapX}" height="${r1(laid.height)}" fill="url(#${id}-beam)"/><path class="g-beam-edge" d="M0 0V${r1(laid.height)}"/>`
    : html`<rect class="g-beam-glow" x="0" y="${-z.wide.gapX}" width="${r1(laid.width)}" height="${z.wide.gapX}" fill="url(#${id}-beam)"/><path class="g-beam-edge" d="M0 0H${r1(laid.width)}"/>`;
  return html`<svg class="site-graph-svg site-graph-${wide ? "wide" : "phone"}" id="${id}" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 ${r1(laid.width)} ${r1(laid.height)}" role="group" aria-label="The graph of ${SAMPLE_NAME}, a made-up app, from its screens to its database: ${num(s.nodes.length)} boxes in ${num(TIERS.length)} tiers and ${plural(s.edges.length, "line")}. Each box is a button that traces its lines; the same lines are in the table under it." data-length="${r1(wide ? laid.width : laid.height)}">
${defs(id, z, !wide)}
${ground(laid, id, wide)}
<g class="g-bands">${bands}</g>
<g class="g-halos" filter="url(#${id}-glow)" aria-hidden="true">${halos}</g>
<g class="g-lines" aria-hidden="true">${lines}</g>
<g class="g-nodes">${s.nodes.map((_, i) => box(s, i, laid.nodes[i]!, z, id))}</g>
${laid.callout ? callout(s, laid.callout, z) : ""}
<g class="g-beam" aria-hidden="true">${beam}</g>
</svg>`;
}

/**
 * The text alternative: every line, its two ends with their tiers, its kind, its links, and the places they are made,
 * each with what the code does there; then the finding the graph ends on (Codex BR-24: what a pointer can trace).
 */
function table(s: Showcase): Html {
  const row = (e: Showcase["edges"][number]) => {
    const a = s.nodes[e.from]!, b = s.nodes[e.to]!;
    const places = html`<ul class="site-graph-evidence">${e.evidence.map((x) => html`<li>${x.what} at <code>${x.at}</code></li>`)}</ul>`;
    return html`<tr><td><code>${a.label}</code> <small>${TIERS[a.tier]!.name}</small></td><td><code>${b.label}</code> <small>${TIERS[b.tier]!.name}</small></td><td>${KIND_WORDS[e.kind]}</td><td>${num(e.count)}</td><td>${places}</td></tr>`;
  };
  const left = s.left.length ? html` Folders whose lines all stay inside their own tier (${joinHtml(s.left.map((l) => html`<code>${l}</code>`), ", ")}) are left out.` : "";
  const found = s.finding ? html`<tfoot><tr><td colspan="5">The finding on <code>${s.nodes[s.finding.node]!.label}</code>: ${findingWords(s)}</td></tr></tfoot>` : "";
  return html`<table class="site-graph-rows"><caption>Every line of the graph of <code>${SAMPLE_NAME}</code>, a small invoicing app written for this page and read by the same analysis your scans use: from, to, kind, links, and where each link is made.${left}</caption>
<thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Kind</th><th scope="col">Links</th><th scope="col">Evidence</th></tr></thead>
<tbody>${s.edges.map(row)}</tbody>${found}</table>`;
}

export type HeroGraph = { figure: Html; wide: Laid; phone: Laid };

/** The hero's figure: what it is, the legend (each kind a switch), the two drawings, the readout, the caption, the table. */
export function heroGraph(s: Showcase, z: Sizes = graphSizes()): HeroGraph {
  const wide = layered(s.nodes, s.edges, s.finding?.node ?? null, z.wide);
  const phone = arcs(s.nodes, s.edges, s.finding?.node ?? null, wide.order, z.phone);
  const legend = KINDS.map((k) =>
    html`<button type="button" class="site-legend-item" data-kind="${k}" aria-pressed="true" title="Show or hide the ${KIND_WORDS[k]}"><span class="swatch swatch-${k}" aria-hidden="true"></span>${KIND_WORDS[k]}<b>${plural(kindCount(s.edges, k), "line")}</b></button>`);
  const figure = html`<figure class="site-graph" id="hero-map" aria-labelledby="hero-graph-caption">
<div class="site-legend" role="group" aria-label="Kinds of line: press one to show or hide it">${legend}</div>
<div class="site-graph-stage">
${drawing(s, wide, z, "hg", true)}
${drawing(s, phone, z, "hp", false)}
<p class="site-graph-readout" id="hg-readout" aria-live="polite"></p>
</div>
<p class="site-graph-readout site-graph-readout-phone" id="hp-readout" aria-live="polite"></p>
<div class="site-graph-foot">
<figcaption class="site-graph-caption" id="hero-graph-caption"><code>${SAMPLE_NAME}</code>, a made-up app, as UnderGit reads it</figcaption>
<details class="site-graph-table"><summary>as a table</summary>${table(s)}</details>
</div>
</figure>`;
  return { figure, wide, phone };
}
