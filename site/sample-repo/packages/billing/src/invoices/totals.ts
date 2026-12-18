import { withTax } from "../money/tax";

export type Line = { description: string; quantity: number; unitCents: number };
export type Invoice = { id: number; number: string; lines: Line[]; status: "draft" | "sent" | "paid" };

export function invoiceTotal(invoice: Pick<Invoice, "lines">): number {
  return withTax(invoice.lines.reduce((sum, l) => sum + l.quantity * l.unitCents, 0));
}
