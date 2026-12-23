# RestroFlow GST management (2026-12-19)

RestroFlow records a restaurant's GST registration and applies it to bills
and reports. It **does not** register a business, file returns, generate
e-invoices (IRN) or talk to the GST portal. GST reports are working papers
for the restaurant's accountant.

## Where it lives

| What | Where | Who |
|---|---|---|
| Registration profile | Settings → Finance → **Tax & GST** (`/settings/tax`), API `GET/PUT /api/v1/settings/gst` | Owner (`settings.manage`) |
| Registration certificate | Same page; PDF/PNG/JPEG ≤ 5 MB, stored privately as a Document, `POST/GET /api/v1/settings/gst/certificate` | Owner |
| Item HSN/SAC and treatment | Menu → add/edit item (HSN/SAC, GST treatment, tax rate) | Menu editors |
| Buyer GSTIN / place of supply | POS checkout panel, only on a tax invoice; `PATCH /api/v1/orders/:id/gst-details` | `payments.collect` (Cashier, Manager) |
| Reports | Reports → **GST** tab: summary cards, “GST summary” (rate-wise CGST/SGST/IGST), “GST invoice register”, “HSN/SAC summary”, all exportable | `reports.financial.view` for the tables; tab summary needs `dashboard.sales.view` |

Code: `packages/types/src/gst.ts` (validation, state codes),
`apps/backend/src/modules/gst/` (calculation, receipts, settings, reports),
migration `20261219100000_restroflow_gst` (additive columns only).

## Registration profile

Status (Registered / Unregistered), registration type (Regular / Composition),
GSTIN, legal name, trade name, address, state of registration, GST effective
date, default SAC. A registered profile must have a GSTIN, legal name, state,
type and effective date. The GSTIN is checked for shape
(`99AAAAA9999A9Z9`), a valid state code, the check character (GSTN mod-36
algorithm) and that its first two digits match the chosen state. A
check-character pass only means the number is well-formed: RestroFlow cannot
confirm it is genuinely issued.

## What a bill does

| Branch GST status | New bills | Tax charged |
|---|---|---|
| Not set (installs before this change) | Previous behaviour: each item's tax rate | As before |
| Unregistered | Plain bill, “Supplier not registered under GST. No GST charged on this bill.” | None (an unregistered person may not collect tax, CGST Act s.32) |
| Registered, before the effective date | Plain bill | None |
| Registered, Composition | **Bill of supply**, “Composition taxable person, not eligible to collect tax on supplies” | None |
| Registered, Regular | **Tax invoice** | Item rate, split CGST + SGST (intra-state) or IGST (inter-state) |

Prices stay as entered: in tax-inclusive mode GST is backed out of the menu
price, in exclusive mode it is added. Each bill keeps a snapshot of the
supplier GSTIN and state, place of supply, supply type, invoice type and each
line's HSN/SAC and treatment, so later settings changes never rewrite old
bills. Exempt, nil-rated and non-GST lines carry no tax and are shown
separately. CGST takes the lower half-paisa and SGST the remainder so the two
always add up to the line tax.

## Prices guests see

Every customer screen (website, takeaway, table QR, kiosk) shows prices **before GST** and adds the tax on the bill.
The menu price itself never changes; how it is read depends on the branch:

| Branch | Entered ₹100 at 5 % | Guest sees | Guest pays |
|---|---|---|---|
| Registered, prices exclusive | 100 before tax | ₹100.00 | ₹105.00 |
| Registered, prices inclusive | 100 with tax | ₹95.24 | ₹100.00 |
| Unregistered or composition | 100, no tax | ₹100.00, no GST lines | ₹100.00 |
| VAT country, prices inclusive | 100 with VAT | ₹100.00 with VAT inside | ₹100.00 |

- One calculation for all of it: `packages/types/src/pricing.ts`. The server prices the order with it, the browser
  previews the basket with it, and `gst/guest-bill.ts` builds the bill a guest sees from the stored order lines.
- `Order.taxModeSnapshot` (nullable, new orders only) records how the prices were entered when the order was placed.
  Older orders keep their stored amounts and are shown as they were.
- `test/online-gst.e2e-spec.ts` compares website, table QR and POS orders with their checkout, invoice, payment and
  GST report; `src/modules/gst/guest-bill.spec.ts` covers rates, IGST, discounts and rounding.

Tax-invoice particulars printed (CGST Rules, Rule 46): supplier legal/trade
name, address, GSTIN and state; consecutive invoice number unique per branch
(the bill number) and date; buyer name and GSTIN when given; HSN/SAC per line;
description, quantity, value; taxable value after discounts; rate-wise CGST,
SGST or IGST; place of supply with state name for inter-state supplies; the
reverse-charge statement; “Authorised signatory”.

## Rates

RestroFlow does not hard-code a GST rate. Each item has its own rate. The demo
menu uses SAC **996331** (food and beverage services by restaurants) at **5 %**,
the rate generally described for standalone restaurants without input tax
credit; restaurants in hotels with room tariffs above ₹7,500 are generally
described at 18 % with ITC. Rates and notifications change: **confirm every
item's rate and treatment with a chartered accountant** before relying on the
bills.

## Known limits

- No GSTR-1/3B JSON, e-invoice (IRN/QR) or e-way bill. Exports are CSV/Excel/PDF.
- Service charge is outside the GST calculation (as in the upstream design).
- Unregistered recipient details above ₹50,000 (Rule 46(p)) are not enforced;
  a cashier can add the buyer name and GSTIN on a tax invoice.
- Invoice serial numbers are the existing per-branch daily bill numbers
  (`YYYYMMDD-NNNN`, ≤ 16 characters, unique). Their date prefix is the restaurant's calendar day.
- Credit notes for refunds are not issued as separate GST documents; GST
  reports reduce the period's values by refunds in the same period.

## The demo restaurant

The Saffron Table is configured as **Unregistered** with legal name “The
Saffron Table (demo)” and no GSTIN: its 15 days of history carry no GST, and
the GST tab shows “Not registered” with zero tax. No GSTIN or certificate was
invented. To see a tax invoice, an Owner can enter a real registration on the
Tax & GST page; GST calculation is covered by unit tests
(`src/modules/gst/*.spec.ts`) and the e2e suite `test/restroflow-gst.e2e-spec.ts`
using a test-only, well-formed GSTIN.

## Sources (checked 2026-12-19)

- CBIC, CGST Rules 2017, Rule 46 (tax invoice particulars):
  https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html
- CBIC, GST invoice rules overview: https://cbic-gst.gov.in/gst-invoice-rules.html
- CGST Act 2017, section 32 (prohibition of unauthorised collection of tax).
- Restaurant SAC 996331 and rate descriptions (secondary source, confirm with
  a CA): https://busy.in/gst-rates/restaurant/ , https://busy.in/sac-code-996331/
