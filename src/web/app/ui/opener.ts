// Which report or comparison may take the screen (docs/architecture.md §6, Codex review 6 rounds 3 and 4: BR-19, BR-20,
// BR-35, BR-36, BR-44).
// Every way of opening one (a scan's own result, a saved scan's Open, comparing two saved scans, loading a file,
// "compare with") holds a ticket; a scan starting takes one too. Only the newest ticket may change the screen, and only
// while no scan runs and nothing has halted the page: an opening whose reads (IndexedDB, a file) finish after a newer
// one began, after a scan started, or after the visitor went Back, shows nothing, so it can never hide a running scan's
// feed and its Stop, nor undo Back.
import type { Snapshot } from "../../../core/schema.ts";
import { previousOf } from "../previous.ts";
import { $, say, show } from "./dom.ts";
import type { Shown } from "./report.ts";
import type { SavedMeta, SavedScans } from "./saved.ts";

export const OPEN_BUSY = "A scan is under way. Stop it, or let it finish, before opening a report or a comparison.";
export const UNREAD = "This browser couldn't read the saved scans, so this report opens without the previous scan to compare with.";

export class Opener {
  #ticket = 0;
  readonly #busy: () => boolean;
  readonly #halted: () => boolean;

  constructor(busy: () => boolean, halted: () => boolean) {
    this.#busy = busy;
    this.#halted = halted;
  }

  /** A scan starts: whatever was being opened before it no longer shows. Its ticket opens its own result. */
  scanStarts(): number {
    return ++this.#ticket;
  }

  /** The visitor asks to open something: its ticket; or null while a scan runs, saying why under the saved scans. */
  ask(): number | null {
    if (this.#halted()) return null;
    if (this.#busy()) {
      say($("saved-message"), OPEN_BUSY);
      return null;
    }
    return ++this.#ticket;
  }

  /** The scan has ended, stopped, failed or finished: what the saved scans said about it goes (Codex BR-44). */
  scanEnds(): void {
    if ($("saved-message").textContent === OPEN_BUSY) say($("saved-message"), "");
  }

  /** The visitor went Back to Home: whatever was still being opened shows nothing now (Codex BR-36). */
  cancel(): void {
    ++this.#ticket;
  }

  /** Whether the opening holding `ticket` may change the screen now. Asked again after every wait. */
  may(ticket: number): boolean {
    return ticket === this.#ticket && !this.#busy() && !this.#halted();
  }

  /** Draws the opening (`draw`) in place of the home screen if `ticket` may; whether it did. */
  open(ticket: number, draw: () => void): boolean {
    if (!this.may(ticket)) return false;
    show($("home"), false);
    draw();
    return true;
  }
}

/**
 * What a report opens with: the saved scans and the previous scan of the same repository. Saved scans that can't be
 * read don't keep a report from opening (BR-20): it opens with what was read, and `unread` says the rest couldn't be.
 */
export async function readAround(saved: SavedScans | null, s: Shown): Promise<{ list: SavedMeta[]; previous: Snapshot | null; unread: boolean }> {
  let list: SavedMeta[] = [];
  try {
    list = (await saved?.list()) ?? [];
    const meta = { id: s.id, githubRepoId: s.githubRepoId, repoId: s.snapshot.source.repoId, commitSha: s.commitSha, commitDate: s.commitDate ?? null, scannedAt: s.snapshot.source.scannedAt };
    const prev = previousOf(list, meta);
    return { list, previous: prev ? ((await saved?.snapshot(prev.id)) ?? null) : null, unread: false };
  } catch {
    return { list, previous: null, unread: true };
  }
}
