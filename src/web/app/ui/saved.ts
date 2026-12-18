// Saved scans (docs/architecture.md §6): IndexedDB, one database per signed-in email, in the visitor's browser only.
// Each holds the snapshot, the repository's full name and GitHub's repository id, the commit and the date, and the
// reason a snapshot's repoId is null when the history was too long to check (§5), and the folders the scan left out
// (§24.6: the snapshot doesn't carry the list itself). Repository names are kept here and
// nowhere else. At most SAVED_MAX: past it, saving asks which to delete (the page's question); nothing is evicted
// silently. The limit and the replacement are decided in the transaction that writes, so two tabs can't overrun them
// (Codex CR-9). Two stores, so the list can be shown without reading every snapshot.
import type { Snapshot } from "../../../core/schema.ts";

export const SAVED_MAX = 50;

export type SavedMeta = {
  id: number;
  savedAt: string;
  /** owner/name from GitHub, or the snapshot's own repoName for a loaded file. */
  fullName: string;
  githubRepoId: number | null;
  commitSha: string | null;
  /** The commit's date, for a GitHub scan; absent from scans saved before it was kept, null for a loaded file. */
  commitDate?: string | null;
  scannedAt: string;
  repoIdReason: "history-too-long" | null;
  /** The folders a GitHub scan left out (D-24); null for a loaded file, absent from scans saved before it was kept. */
  leftOut?: string[] | null;
  from: "github" | "file";
  repoId: string | null;
  configHash: string;
  scope: string;
};

export type NewScan = Omit<SavedMeta, "id" | "savedAt" | "scannedAt" | "repoId" | "configHash" | "scope"> & { snapshot: Snapshot };

const req = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const done = (t: IDBTransaction) => new Promise<void>((resolve, reject) => {
  t.oncomplete = () => resolve();
  t.onerror = () => reject(t.error);
  t.onabort = () => reject(t.error);
});

export class SavedScans {
  readonly #db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.#db = db;
  }

  static async open(email: string): Promise<SavedScans> {
    const r = indexedDB.open(`undergit-scans:${email}`, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("meta", { keyPath: "id", autoIncrement: true });
      r.result.createObjectStore("snapshots");
    };
    return new SavedScans(await req(r));
  }

  /** Every saved scan's details, newest first. */
  async list(): Promise<SavedMeta[]> {
    const all = await req(this.#db.transaction("meta").objectStore("meta").getAll() as IDBRequest<SavedMeta[]>);
    return all.sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : b.id - a.id));
  }

  async snapshot(id: number): Promise<Snapshot | null> {
    return (await req(this.#db.transaction("snapshots").objectStore("snapshots").get(id))) ?? null;
  }

  /** The saved scan of the same repository, commit, scope and settings, which a new one replaces. */
  same(list: SavedMeta[], s: NewScan): SavedMeta | undefined {
    const src = s.snapshot.source;
    return list.find((m) => m.commitSha !== null && m.commitSha === src.commitSha && m.scope === src.scope && m.configHash === src.configHash &&
      ((m.githubRepoId !== null && m.githubRepoId === s.githubRepoId) || (m.githubRepoId === null && s.githubRepoId === null && m.repoId === src.repoId && m.fullName === s.fullName)));
  }

  /**
   * Saves a scan and returns its details, or "full" when nothing was saved because a saved scan must be deleted first
   * (the page then asks which, and calls again with `drop`). Everything is decided inside the one transaction that
   * writes (Codex CR-9), so two tabs saving at once can't both pass the limit, or both add the same scan: the saved
   * scan of the same repository, commit, scope and settings is replaced; else `drop` is deleted, if it is still there;
   * then the limit is checked against the scans as they are now.
   */
  async add(s: NewScan, drop?: number): Promise<SavedMeta | "full"> {
    const t = this.#db.transaction(["meta", "snapshots"], "readwrite");
    const src = s.snapshot.source;
    const meta: Omit<SavedMeta, "id"> = {
      savedAt: new Date().toISOString(), fullName: s.fullName, githubRepoId: s.githubRepoId, commitSha: s.commitSha, commitDate: s.commitDate ?? null, scannedAt: src.scannedAt,
      repoIdReason: s.repoIdReason, leftOut: s.leftOut ?? null, from: s.from, repoId: src.repoId, configHash: src.configHash, scope: src.scope,
    };
    const list = (await req(t.objectStore("meta").getAll() as IDBRequest<SavedMeta[]>));
    const gone = this.same(list, s)?.id ?? (drop !== undefined && list.some((m) => m.id === drop) ? drop : undefined);
    if (gone === undefined && list.length >= SAVED_MAX) {
      t.abort();
      await done(t).catch(() => {});
      return "full";
    }
    if (gone !== undefined) {
      t.objectStore("meta").delete(gone);
      t.objectStore("snapshots").delete(gone);
    }
    const id = (await req(t.objectStore("meta").add(meta))) as number;
    t.objectStore("snapshots").put(s.snapshot, id);
    await done(t);
    return { ...meta, id };
  }

  async delete(id: number): Promise<void> {
    const t = this.#db.transaction(["meta", "snapshots"], "readwrite");
    t.objectStore("meta").delete(id);
    t.objectStore("snapshots").delete(id);
    await done(t);
  }
}
