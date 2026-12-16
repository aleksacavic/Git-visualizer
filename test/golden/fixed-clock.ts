// Loaded with `node --import` before the command line, for the golden baseline (docs/architecture.md §4, AR-3) only:
// the CLI has no option for the scan time, so the clock itself is fixed. `new Date()` and `Date.now()` give
// GOLDEN_NOW; a Date built from a value is untouched.
export const GOLDEN_NOW = Date.UTC(2026, 0, 2, 3, 4, 5);

const RealDate = Date;
globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [GOLDEN_NOW] : args, newTarget),
  apply: () => new RealDate(GOLDEN_NOW).toString(),
  get: (target, prop, receiver) => (prop === "now" ? () => GOLDEN_NOW : Reflect.get(target, prop, receiver)),
});
