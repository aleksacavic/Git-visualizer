// The website's theme button (D-34, round 2): one small icon button in the top bar of the public site, the app and the
// owner portal, that cycles Auto (as the device), Light and Dark. Its icon is the choice in force, shown by the
// stylesheet from the page's own `data-theme` (src/web/controls.css), so it is right before any script runs; the
// script (src/web/app/ui/theme-cycle.ts) names it and moves it on. The report and the viewer keep their Light / Dark
// / Auto switch (spec §5), which the website hides where it shows them.
const icon = (name: string, body: string) =>
  `<svg class="theme-icon" data-icon="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

/** The button, as every page writes it; it starts named for Auto, the choice when none is kept. */
export const THEME_BUTTON = `<button type="button" class="theme-cycle" aria-label="Theme: Auto, as your device. Change to Light" title="Theme: Auto, as your device. Change to Light">${[
  icon("system", '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'),
  icon("light", '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>'),
  icon("dark", '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
].join("")}</button>`;

/** A page with the button where its top bar has the marker `<!--theme-button-->` (the app's and the portal's). */
export function withThemeButton(html: string): string {
  if (html.split("<!--theme-button-->").length !== 2) throw new Error("A page's top bar should hold one <!--theme-button--> marker.");
  return html.replace("<!--theme-button-->", () => THEME_BUTTON); // a callback: no replacement pattern is read (BR-26)
}
