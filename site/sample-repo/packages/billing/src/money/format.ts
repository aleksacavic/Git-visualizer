// Amounts are kept in cents. Shared by the web app and the API, so both show the same figure.
export function formatMoney(cents: number, currency = "EUR"): string {
  return new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(cents / 100);
}
