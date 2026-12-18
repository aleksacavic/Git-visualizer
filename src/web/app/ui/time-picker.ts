// The time-limit picker on the folder screen (docs/architecture.md §6, D-24, D-28): 5, 10, 20 or 30 minutes, 10 unless
// changed, as a segmented control drawn like the top bar's theme switch. It is a group of real radio buttons (one name,
// inside role="radiogroup", named by its label), so the browser gives it the arrow keys, Tab and the screen reader's
// "1 of 4" without any pop-up of its own; each label is the visible option, its radio hidden beneath it.
import { LIMITS, TIME_CHOICES_MS, timeLimitMs } from "../github/limits.ts";
import { el } from "./dom.ts";

/** Fills the group with the choices, 10 minutes chosen. */
export function drawTimePicker(group: HTMLElement): void {
  group.replaceChildren(...TIME_CHOICES_MS.map((ms) => {
    const radio = el("input", { type: "radio", name: "time-limit", value: String(ms) }) as HTMLInputElement;
    radio.checked = ms === LIMITS.timeMs;
    return el("label", { class: "app-segment" }, radio, `${ms / 60_000} min`);
  }));
}

/** The chosen limit in milliseconds: one of the choices, else the default. */
export function chosenTimeMs(group: HTMLElement): number {
  const chosen = group.querySelector<HTMLInputElement>("input:checked");
  return timeLimitMs(Number(chosen?.value));
}
