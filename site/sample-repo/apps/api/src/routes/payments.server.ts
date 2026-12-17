import { Hono } from "hono";
import { db } from "../lib/db.server";

export const payments = new Hono();

// The payment provider's webhook: record the payment, mark the invoice paid.
payments.post("/webhook", async (c) => {
  const event = await c.req.json();
  await db.from("payments").insert({ invoice_id: event.invoiceId, amount_cents: event.amount });
  await db.from("invoices").update({ status: "paid" }).eq("id", event.invoiceId);
  return c.body(null, 204);
});
