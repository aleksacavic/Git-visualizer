"use client";
import { formatPrice } from "../lib/format";
import { leakyAdmin } from "../lib/leaky-admin";
import { listInvoiceIds } from "../lib/shared-data";
import { browserClient } from "../lib/browser";
import { archive } from "./actions";

export default function ClientWidget() {
  const load = async () => {
    await browserClient.from("profiles").select("*");
    await leakyAdmin.from("invoices").delete().eq("id", 1);
    await listInvoiceIds();
    await archive(1);
  };
  return <button onClick={load}>{formatPrice(1)}</button>;
}
