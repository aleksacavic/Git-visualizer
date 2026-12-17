// What the build hands the landing page's map script (D-33): src/web/build/landing-sample.ts makes it from the
// sample's snapshot, and site/hero.ts reads it as __HERO__. Types only; the script sets every text in it as text.

/** A line as the map draws it: its two boxes (their data-node indexes), its kind, and its links. */
export type HeroLine = {
  from: number;
  to: number;
  kind: "imports" | "data" | "invokes";
  count: number;
  /** Browser code calls Supabase directly on this line. */
  direct: boolean;
  /** The snapshot's own findings on these links, most urgent first. */
  flags: { tone: string; word: string; name: string; title: string }[];
  /** The links, under the file that makes each. */
  groups: { file: string; rows: { word: string; target: string; where: string[] }[] }[];
};
/** A box: its tier, its words, and its files (none for the database's). */
export type HeroNode = { tier: string; label: string; detail: string; title: string; files: string[] };
export type HeroData = { nodes: HeroNode[]; lines: HeroLine[] };
