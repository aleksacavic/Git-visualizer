import { createRoot } from "react-dom/client";
import { InvoiceList } from "./invoices/InvoiceList";
import { CustomerList } from "./customers/CustomerList";
import { PayButton } from "./checkout/PayButton";

createRoot(document.getElementById("root")!).render(
  <main>
    <InvoiceList />
    <CustomerList />
    <PayButton invoiceId={1} />
  </main>,
);
