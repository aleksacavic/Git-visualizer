-- The bucket for rendered invoices: private, read through signed links.
insert into storage.buckets (id, name, public) values ('invoice-pdfs', 'invoice-pdfs', false);
