import { adminClient } from "../lib/admin-server";
import { formatPrice } from "../lib/format";
import { listInvoiceIds } from "../lib/shared-data";
import ClientWidget from "./client-widget";

export default async function Page() {
  const { data } = await adminClient.from("invoices").select("*");
  await listInvoiceIds();
  return <main>{formatPrice(data?.length ?? 0)}<ClientWidget /></main>;
}
