# RestroFlow improvement backlog (2026-12-19)

From [RESTROFLOW_SYSTEM_AUDIT.md](RESTROFLOW_SYSTEM_AUDIT.md). Status is kept
up to date as items are delivered; evidence is in
[RESTROFLOW_VERIFICATION.md](RESTROFLOW_VERIFICATION.md).

| ID | Item | Audit ref | Priority | Status |
|---|---|---|---|---|
| B1 | GST registration profile on the branch (status, GSTIN with format/check-digit/state validation, legal and trade name, address, state, registration type, effective date, certificate upload) under Settings → Finance → Tax & GST, Owner only | O4 | Critical | Planned |
| B2 | Do not collect GST when the restaurant is unregistered, under composition, or before the GST effective date; keep the old behaviour when the status was never set | X3 | High | Planned |
| B3 | Item-level HSN/SAC code and GST treatment (taxable, exempt, nil-rated, non-GST), snapshotted on each bill line | X5 | High | Planned |
| B4 | CGST/SGST for intra-state and IGST for inter-state supplies (place of supply on the bill, customer GSTIN for B2B) | X4 | Medium | Planned |
| B5 | Invoice: title by registration (Tax invoice / Bill of supply / Bill), supplier legal and trade name, GSTIN, address, state, HSN/SAC per line, rate-wise taxable value and CGST/SGST/IGST summary, place of supply, customer GSTIN | C4 | High | Planned |
| B6 | GST reports: rate-wise summary with CGST/SGST/IGST, invoice-level GST register, HSN/SAC summary, export | X6 | High | Planned |
| B7 | Reports redesigned into Overview, Sales, Payments, Orders, Inventory, Staff, GST with summary cards, charts, presets incl. Last 15 days, search, sort, pagination, export; no report removed | O5, X7 | High | Planned |
| B8 | New report data: attendance, till shifts, stock levels / low stock, stock movements, outstanding payments, orders by type and status | X7 | High | Planned |
| B9 | Forced password change on first sign-in for provisioned accounts, enforced by the server | O9 | High | Planned |
| B10 | Repeatable, idempotent demo provisioning: five staff accounts, restaurant profile, menu with images, inventory, suppliers, customers, tables, reservations, GST demo configuration | X1, X2, O8, P2, P3 | Critical | Planned |
| B11 | 15 days of history created through the application's own services (orders → KOT → bill → payment → refunds → reports), clearly marked DEMO | X1 | Critical | Planned |
| B12 | Website restyled: burgundy, gold and warm amber, serif display type, real photography from the repository, gallery, hours, contact, reservations and takeaway | P1 | High | Planned |
| B13 | Order number date prefix in the restaurant's time zone instead of UTC | X8 | Low | Open (numbers are unique and correct; only the prefix date differs between 00:00 and 05:29 IST) |
| B14 | Forced password change also for accounts created or reset by a Manager/Owner in the Staff screen | O9 | Medium | Open (would change the existing staff-creation workflow; needs Harsh's decision) |
| B15 | GSTR-1 JSON export / e-invoice (IRN) integration | X6 | Low | Not planned: no government integration is built or claimed |
| B16 | Docker build, health and restart persistence on the target machine | X10 | Medium | Open: operator step (cannot build images in the cloud environment) |
