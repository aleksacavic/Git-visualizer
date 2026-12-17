import { db } from "./db.server";

// Invoice numbers come from the database, so two servers never hand out the same one.
export async function nextInvoiceNumber(): Promise<string> {
  const { data, error } = await db.rpc("next_invoice_number");
  if (error) throw error;
  return data as string;
}
