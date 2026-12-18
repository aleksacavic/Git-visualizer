// What the build hands the landing page's graph script (D-34): src/web/build/landing-sample.ts makes it from the
// sample's scan, and site/hero.ts reads it as __HERO__. Types only; the script sets every text in it as text.

/**
 * What the readout under the graph says: one sentence per box (by its data-node index) and per line (by its
 * data-line index), from the scan: a box's tier, files and lines; a line's links with their files and line numbers.
 */
export type HeroData = { nodes: string[]; lines: string[] };
