// Draws the Pick screen's recent commits (docs/architecture.md §6): a box for each, at most two ticked (one to scan,
// two to compare), with its subject, short id, author and date, set only as text (`el`); and Scan and Compare, each on
// only when that many are ticked.
import type { CommitItem } from "../commits.ts";
import { $, el, short, when } from "./dom.ts";

/** Draws the list with `picked` ticked; `onPick` gets the new choice (the last two ticked) after each change. */
export function drawCommits(commits: readonly CommitItem[], picked: readonly string[], onPick: (picked: string[]) => void): void {
  $("commits").replaceChildren(...commits.map((c) => {
    const box = el("input", { type: "checkbox", value: c.sha }) as HTMLInputElement;
    box.checked = picked.includes(c.sha);
    box.addEventListener("change", () => {
      const next = picked.filter((s) => s !== c.sha);
      if (box.checked) next.push(c.sha);
      onPick(next.slice(-2));
    });
    return el("li", { class: "app-item" }, el("label", { class: "app-tick" }, box),
      el("span", { class: "app-item-main" }, el("strong", { class: "app-item-title" }, c.subject || "(no message)"),
        el("span", { class: "app-item-sub" }, el("code", {}, short(c.sha)), c.author ? ` · ${c.author}` : "", c.date ? ` · ${when(c.date)}` : "")));
  }));
  $<HTMLButtonElement>("scan").disabled = picked.length !== 1;
  $<HTMLButtonElement>("compare").disabled = picked.length !== 2;
}
