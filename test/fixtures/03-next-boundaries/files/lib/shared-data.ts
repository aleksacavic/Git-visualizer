import { sharedClient } from "./shared-secret";

// Imported by the server page and by the client component: shared code.
export const listInvoiceIds = () => sharedClient.from("invoices").select("id");
