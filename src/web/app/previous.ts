// Which saved scan "since the last scan" compares with (docs/architecture.md §6, §7; audit P6-9), and the order of
// every comparison the visitor asks for (Codex CR-5). Platform-free, so
// Node's tests can check it; the saved scans themselves are in ui/saved.ts (IndexedDB).

/** What the choice reads of a saved scan (ui/saved.ts SavedMeta has these and more). */
export type SavedLike = { id: number; githubRepoId: number | null; repoId: string | null; commitSha: string | null; commitDate?: string | null; scannedAt: string };

type Dated = { commitDate?: string | null; scannedAt: string };
/**
 * When a scan's state is from: its commit's date if known, else when it was scanned; two commits of the same second
 * go by when they were scanned. ISO times compare as text.
 */
const dateOf = (x: Dated): string => `${x.commitDate ?? x.scannedAt} ${x.scannedAt}`;

/**
 * The scan to show as "since the last scan" (audit P6-9): of the other saved scans of the same repository (by GitHub's
 * id, or else by the snapshot's repoId) at a different commit, the newest one from before the shown one, by commit
 * date (or scan time where the commit date isn't known). None when every other is from later.
 */
export function previousOf<T extends SavedLike>(list: T[], m: Dated & { id?: number; githubRepoId: number | null; repoId: string | null; commitSha: string | null }): T | null {
  const at = dateOf(m);
  let best: T | null = null;
  for (const x of list) {
    if (x.id === m.id || x.commitSha === m.commitSha || !((m.githubRepoId !== null && x.githubRepoId === m.githubRepoId) || (m.repoId !== null && x.repoId === m.repoId))) continue;
    if (dateOf(x) < at && (best === null || dateOf(x) > dateOf(best))) best = x; // ties keep the list's order: newest saved
  }
  return best;
}

/** A report as a comparison sees it: its commit's date, if known, and when it was scanned. */
export type Comparable = { commitDate?: string | null; snapshot: { source: { scannedAt: string } } };

/**
 * Two scans of the same repository in the order their states are from, the older first (Codex CR-5): by the same
 * date as "since the last scan" (the commit's date, else the scan time; then the scan time). Every comparison the
 * visitor asks for (two saved scans ticked, or "compare with") goes through this.
 */
export function oldestFirst<T extends Comparable>(x: T, y: T): [T, T] {
  const at = (v: T) => dateOf({ commitDate: v.commitDate ?? null, scannedAt: v.snapshot.source.scannedAt });
  return at(x) <= at(y) ? [x, y] : [y, x];
}

/** The other saved scans of the same repository (by GitHub's id, or else by the snapshot's repoId) at another commit: what "Compare with" offers. */
export function othersOf<T extends SavedLike>(list: T[], s: { id?: number | undefined; githubRepoId: number | null; commitSha: string | null; snapshot: { source: { repoId: string | null } } }): T[] {
  const repoId = s.snapshot.source.repoId;
  return list.filter((m) => m.id !== s.id && m.commitSha !== s.commitSha && ((s.githubRepoId !== null && m.githubRepoId === s.githubRepoId) || (repoId !== null && m.repoId === repoId)));
}
