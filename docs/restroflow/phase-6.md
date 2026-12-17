# Phase 6: Customer ordering and dine-in guest experience

Status: done (2026-12-17). The baseline and plan come first; the implementation report follows in sections 7 to 13.

Dependency paths were traced with targeted `grep` and reading. Graphify is not installed in this environment (no CLI, no plugin).

## 1. Baseline: what already exists (upstream OrderRestro, verified in code)

| Area | Where | What it does |
|---|---|---|
| Table QR menu | `GET v1/public/menu/:qrToken`, `public-menu.service.ts` | Resolves the table by its opaque `qrToken` (rotatable by staff). Returns only public menu data: active categories and items shown on the website, photos, prices, tax rate, veg/vegan/spice, allergens, modifiers, combos, pause state, currency, tax mode, service charge. No cost, staff or admin data. |
| Guest table session | `table-sessions.service.ts`, `TableSession` + `TableSessionGrant` | `requireTableSession` defaults to **true**. Staff open a session when seating (1 to 12 h expiry). The first phone that scans gets a device-bound grant (hashed IP, user-agent, device id). Other phones join with the staff code or the rotating join QR. The grant is stored only as a hash and dies when the session closes, expires, or the bill is settled. Failed attempts lock out. |
| Dine-in ordering | `POST v1/public/menu/:qrToken/order` | Throttled at 10 per minute, idempotency key (`publicOrderKey`). Prices, tax and modifier limits are computed on the server by `OrdersService`. Only available items are accepted. Orders are created as `QR_ORDER` on the table and merged into the open table order for the same guest. They go through the normal KOT/KDS path. An optional acceptance gate (waiter confirmation) exists. |
| Order tracking | `GET v1/public/menu/:qrToken/status` | Shows a guest line (SENT, NEW, PREPARING, READY, SERVED), items and total. A phone without a session grant sees only the status, not the bill. No KOT internals. |
| Waiter call / bill request | `POST v1/public/menu/:qrToken/request` | Throttled at 6 per minute. One open request per type per table. Emits a realtime event and notifies `tables.manage` holders. |
| Online pay | `pay-online`, gateway webhooks | Payment is marked only by a signature-checked gateway webhook, never by the client. It works only when a gateway is configured. |
| Bill link, delivery tracking | `v1/public/bill/:token`, `v1/public/track/:token` | Signed, expiring tokens. Tracking covers **delivery orders only**. |
| Kiosk | `v1/public/kiosk/:token` | Anonymous counter ordering, but only from a staff-provisioned kiosk device token. |
| Reservations | `ReservationsService.create(…, {fromWebsite})`; `v1/public/reservations/:token` (+cancel) | Online booking with capacity check, auto-confirm option, idempotency key and an emailed manage/cancel link. **Creation is reachable only through the API-key Integration API**, not from our own website. |
| Takeaway (external sites) | `POST v1/integrations/locations/:branchId/orders` | Server-priced online order with `requireAcceptance` and an idempotency key. **Needs a server-side API key**, so it is not usable from the browser. |
| Public website | `/` (`components/website`) | Built in phase 3. The Reservations and Takeaway cards only show a phone number. |

## 2. Missing

1. **Guest takeaway from our own website.** There is no anonymous takeaway page or public endpoint, and no takeaway status page (tracking covers delivery only). (DIN-017 to DIN-020, CUS-025 to CUS-030)
2. **Booking from our own website.** No public create endpoint and no booking form; slot availability is not exposed. (CUS-015 to CUS-021)
3. **Registered customer accounts do not exist.** `Customer` has no login, so booking history, own orders and profile have nothing to hang on. (CUS-023, CUS-032, CUS-044 to CUS-046) This needs a decision; see section 5.
4. **Guest request routing.** QR waiter calls and bill requests notify only `tables.manage` (managers), not the waiter assigned to the table. (DIN-012, DIN-013)
5. Menu search and veg filter on the public menu. (CUS-007)
6. Evidence: the tracker rows are still Not Started although most of the QR flow works. The rows need e2e proof before they are marked Done.

## 3. Relevant tracker IDs

- Dine-in Guest: DIN-001 to DIN-026.
- Customer: CUS-007, CUS-009 to CUS-039, CUS-044 to CUS-054.
- Common: ALL-009, ALL-012 and ALL-013 (partial evidence).

## 4. Security notes from the baseline

- The static printed QR alone can place orders only if an Owner turns `requireTableSession` off. The default (on) needs a live staff-opened session plus a device-bound grant. This stays as it is; the setting is documented as a risk.
- QR and external orders are attributed (`createdById`) to the table's assigned waiter, or else to the first branch user. This is upstream behaviour; the audit shows the channel. Not changed.
- Guest takeaway is a new anonymous write path. It must be throttled, idempotent, server-priced, honour `customerOrderingPaused`, go through acceptance (staff confirm), and return only a signed status token.

## 5. Decision needed: customer accounts

There is no customer login today, so registered-customer features (booking history, own orders, profile) need a new, separate customer sign-in. Recommended: **email one-time code** (no customer passwords to store). It uses the existing SMTP email service, issues a customer-only token that can never satisfy a staff permission check, and is unavailable until SMTP is configured. Guest checkout and booking never require it.

## 6. Sequence

1. **QR foundation**: e2e proof of valid, invalid, expired, closed and cross-table tokens and two guests on one session. Route guest requests to the assigned waiter.
2. **Dine-in ordering**: e2e proof of availability, modifiers, instructions, duplicates, KOT, the acceptance gate and status. Fix gaps only.
3. **Guest service**: waiter call and bill request routing, running-bill maths, isolation.
4. **Takeaway**: public takeaway endpoint and page, signed status page, website card links to it.
5. **Customers**: public booking (availability, create, cancel), then customer accounts per the decision in section 5.

Decision (Harsh, 2026-12-17): **no customer accounts for now.** Booking history, order history and the profile are deferred. Guests reach their own booking or order only through signed links.

## 7. What was built

| Step | Result | Commit |
|---|---|---|
| 1 to 3 | Phones on the same live table session share one tab and one bill. The guest status shows the table's **running bill** (subtotal, discount, service charge, tax, total, paid so far, still to pay), but only to session holders and as totals only. Waiter calls and bill requests notify the **table's assigned waiter** and managers; the waiter then hands the bill to the cashier queue built in phase 5. Joins by code and by join-QR are now audited (`table_session.joined`). New optional branch setting **"Waiter confirms table QR orders"**: a new QR tab waits for Accept before the kitchen sees it. | 57ee9f4 |
| 4 | **Guest takeaway from the website** (`/takeaway`). It reuses the kiosk menu, option picker and basket, and adds search and a veg-only filter. Orders are ordinary `TAKEAWAY` orders on the primary branch: priced on the server, idempotent, waiting for staff acceptance unless online orders auto-confirm, kitchen through KOT/KDS, paid at pickup. Guests follow the order on a **signed status link** (`/takeaway/status/<token>`, 12 h) that shows waiting for confirmation, received, preparing, ready for pickup and collected. Off until the restaurant enables it in Settings. | 1386d50 |
| 5 | **Table booking from the website** (`/book`). Half-hour slots come from the Restaurant Profile opening hours, honouring special hours and closures, last seating an hour before closing, an hour's notice and a 60-day horizon. Each slot gets a seat check against active bookings, and the existing online party-size rule applies. The server checks again that the time is an offered slot, then books through `ReservationsService` (auto-confirm, staff notification, email, manage/cancel link). The confirmation page links to the existing manage/cancel page. Off until enabled. | 1f2f41f |

The website's Reservations and Takeaway cards link to `/book` and `/takeaway` only when each one is switched on.

## 8. APIs, database and frontend

**New public APIs** (no sign-in):
- `GET v1/public/takeaway/menu` (60/min)
- `POST v1/public/takeaway/order` (5/min)
- `GET v1/public/takeaway/status/:token` (60/min)
- `GET v1/public/booking/availability?date&guests` (30/min)
- `POST v1/public/booking` (5/min)

**Changed responses:**
- `GET v1/public/menu/:qrToken/status` gains `bill` for session holders.
- `GET v1/public/restaurant` gains `onlineTakeaway` and `onlineBooking`.

**Settings** (`PATCH v1/settings/branch`, `settings.manage`): `confirmQrOrders`, `websiteTakeawayEnabled`, `websiteBookingEnabled`.

**Migrations** (additive, all default `false`):
- `20261217200000_restroflow_qr_order_confirmation`
- `20261217210000_restroflow_website_takeaway`
- `20261217220000_restroflow_website_booking`

**Backend:**
- `public/public-takeaway.*`
- `public/public-booking.*`
- `public/public-menu.service.ts` (shared tab, running bill, waiter routing)
- `tables/table-sessions.service.ts` (join audit)
- `orders/orders.service.ts` (`requireAcceptance: 'ALWAYS'`)
- `restaurant-profile` (online flags)
- `packages/types` (`publicTakeawayOrderSchema`, `publicBookingSchema`, settings)

**Web:**
- `app/takeaway`, `app/takeaway/status/[token]`, `app/book`
- `components/takeaway/*`, `components/booking/booking-app.tsx`
- QR page running bill
- Settings switches
- Website card links
- Public dictionaries: 61 new keys in all 20 languages. Staff dictionaries (es/fr/it/pt): 3 settings strings.

## 9. Order lifecycle

| Mode | Lifecycle |
|---|---|
| Dine-in | A waiter seats the table and opens a session. Phones scan or join with the code. `QR_ORDER` rounds go on the table tab. With the confirmation setting on, a waiter accepts first. Then KOT/KDS (preparing, ready). The waiter serves. A guest's bill request goes to the waiter, who hands it to the cashier queue. The cashier settles, which closes the session. |
| Takeaway | The guest orders on the website as an online `TAKEAWAY` order. Staff accept it (Incoming). Then KOT/KDS until ready. The guest collects, and the cashier settles at the till. |
| Booking | The guest books a slot online. The reservation is RESERVED, or CONFIRMED with auto-confirm. Staff see it with a notification. The guest can cancel through the link while it is RESERVED or CONFIRMED. |

## 10. Session and token security

- **Table:** the opaque, rotatable QR token only identifies the table. Ordering also needs a session grant. Grants are random bearers stored as hashes; scan grants are bound to the phone. A grant dies with the session (close, clear, settle or expiry) and works on one table only.
- **Takeaway link:** a JWT signed with the bill-share key (not the session key), expiring after 12 h. It is accepted only for website takeaway orders, so it can never be swapped with a delivery link or a QR order link (tested).
- **Booking link:** the existing random `publicToken`. Contact details are never echoed back.
- **Money:** nothing monetary or stateful from the client is read. Prices, tax, totals, acceptance and payment all come from the server.

## 11. Tests

| Check | Result |
|---|---|
| New e2e `restroflow-guest` | 29/29 |
| Backend unit | 131 suites passed, 1 skipped; 1,088 tests passed, 13 skipped |
| Backend e2e (full, all `*_E2E` flags) | 81 suites, 771 passed and 1 failed: the website allow-list test expected the old key list. It was updated for `onlineTakeaway`/`onlineBooking` and re-run: 14/14. First-run suite 5/5. |
| Web unit | 162/162 |
| Typecheck (backend, web) | clean |
| Lint | backend clean; web 0 errors, 2 upstream warnings |
| Web production build | OK |
| Migration diff | only the known upstream `branch_courses.updatedAt` default |
| Live throttle check | 429 after 5 takeaway orders, 5 bookings and 10 QR orders per minute |
| Browser (iPhone 13 size) | Website takeaway: menu, basket, invalid phone, order, status, forged link. Website booking: slots, form, confirmation in the restaurant's time zone, manage page. No horizontal overflow, no page errors. Screenshots: `/mnt/project-files/restroflow/phase6/screenshots/`. |

## 12. Deferred

- Customer accounts, booking and order history, profile and data deletion (Harsh's decision).
- Online payment with a real gateway: the flow exists upstream but is not verified with a provider, so cashier settlement stays.
- Digital receipts for guests.
- Guest cancellation of a pending order.
- Per-item notes on the QR page (the API accepts them).
- Re-confirming added rounds on an accepted QR tab.

## 13. Limitations and risks

- Guest pages poll (15 s) instead of using sockets.
- Slot seating is a seat count, not table-shape fitting; staff assign tables when confirming.
- A late period (for example 22:00 to 02:00) offers booking slots only until midnight.
- The upstream manage/cancel page is English-only and shows times in the browser's time zone.
- QR orders are attributed to the table's waiter, or else to the first staff member (upstream).
- With `requireTableSession` switched off (default on), a printed QR alone can order.
- Takeaway has no burst alert like the kiosk; it relies on the throttle and staff acceptance.
