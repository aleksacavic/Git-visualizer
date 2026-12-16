import { adminClient } from "../lib/admin-server";
import { formatPrice } from "../lib/format";
import { sharedClient } from "../lib/shared-secret";
import ClientWidget from "./client-widget";

export default async function Page() {
  const { data } = await adminClient.from("invoices").select("*");
  await sharedClient.from("invoices").select("id");
  return <main>{formatPrice(data?.length ?? 0)}<ClientWidget /></main>;
}
