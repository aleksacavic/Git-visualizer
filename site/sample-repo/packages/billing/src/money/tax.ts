export const VAT_RATE = 0.21;

export function withTax(cents: number, rate = VAT_RATE): number {
  return Math.round(cents * (1 + rate));
}
