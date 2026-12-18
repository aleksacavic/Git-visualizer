import { Hono } from "hono";
import { db } from "../lib/db.server";
import { nextInvoiceNumber } from "../lib/numbering.server";
import { invoiceTotal } from "@acme/billing/invoices/totals";
import { formatMoney } from "@acme/billing/money/format";

export const invoices = new Hono();

invoices.post("/", async (c) => {
  const body = await c.req.json();
  const number = await nextInvoiceNumber();
  const { data } = await db.from("invoices").insert({ ...body, number, status: "draft" }).select().single();
  return c.json({ ...data, total: formatMoney(invoiceTotal(body)) });
});

invoices.post("/:id/send", async (c) => {
  await db.functions.invoke("send-invoice", { body: { id: Number(c.req.param("id")) } });
  await db.from("invoices").update({ status: "sent" }).eq("id", Number(c.req.param("id")));
  return c.body(null, 204);
});
