// The website's theme button (D-34, round 2; markup in src/web/build/theme-button.ts), on the public site, the app and
// the owner portal: one press moves the choice on, Auto (as the device) → Light → Dark → Auto, through theme.js's
// gvTheme, which keeps it (localStorage "gv-theme") and sets the scheme before the first paint on the next page. The
// icon follows `data-theme` in the stylesheet; this names the button for the choice in force and the next one.

export type ThemeChoice = "system" | "light" | "dark";
const ORDER: ThemeChoice[] = ["system", "light", "dark"];
const WORD: Record<ThemeChoice, string> = { system: "Auto, as your device", light: "Light", dark: "Dark" };
const SHORT: Record<ThemeChoice, string> = { system: "Auto", light: "Light", dark: "Dark" };

type GvTheme = { set(choice: string): void };

/** The choice in force: Light or Dark if one was picked, else Auto. */
export function themeChoice(): ThemeChoice {
  const t = document.documentElement.getAttribute("data-theme");
  return t === "light" || t === "dark" ? t : "system";
}

/** Names every theme button for the choice in force and what a press changes it to. */
export function markThemeButtons(): void {
  const t = themeChoice();
  const next = ORDER[(ORDER.indexOf(t) + 1) % ORDER.length]!;
  const name = `Theme: ${WORD[t]}. Change to ${SHORT[next]}`;
  for (const b of document.querySelectorAll(".theme-cycle")) {
    b.setAttribute("aria-label", name);
    b.setAttribute("title", name);
  }
}

/** Wires every theme button on the page; `onPick` hears each new choice (the app passes it on to its viewer). */
export function themeButtons(onPick: (t: ThemeChoice) => void = () => {}): void {
  const api = (window as Window & { gvTheme?: GvTheme }).gvTheme;
  for (const b of document.querySelectorAll<HTMLButtonElement>(".theme-cycle"))
    b.addEventListener("click", () => {
      const next = ORDER[(ORDER.indexOf(themeChoice()) + 1) % ORDER.length]!;
      api?.set(next);
      markThemeButtons();
      onPick(next);
    });
  markThemeButtons();
}
