-- How menu prices were read when the order was priced, so a later change of the branch's tax mode never
-- re-reads an old bill. Additive: existing orders stay NULL and keep the figures and layout they had.
ALTER TABLE "orders" ADD COLUMN "taxModeSnapshot" "TaxMode";
