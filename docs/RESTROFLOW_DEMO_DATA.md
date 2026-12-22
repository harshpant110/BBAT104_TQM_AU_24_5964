# RestroFlow demo data: The Saffron Table (2026-12-19)

A repeatable command fills an existing RestroFlow install with a fictional
North Indian fine-dining restaurant, five staff accounts and 15 days of
trading history. Everything shown is **DEMO DATA**: invented names, figures
and an illustrative menu. Allergen lists are the demo kitchen's declared
ingredients, **not certified food-safety advice**.

## Running it

Requires a finished first-run setup (one restaurant, one Owner). On the
Docker install, after pulling this branch:

```sh
docker compose up -d --build          # new code + migrations; data volumes are kept
docker compose exec -e DEMO_STAFF_PASSWORD='<temporary password>' backend \
  node dist/src/restroflow-demo/seed-demo.js --confirm
```

Outside Docker: `pnpm --filter @nodedr-restaurant/backend build`, then the same
`node dist/src/restroflow-demo/seed-demo.js --confirm` (or `pnpm seed:demo -- --confirm`)
from `apps/backend` with `DATABASE_URL` set.

- Without `--confirm` it only explains itself and exits.
- `DEMO_STAFF_PASSWORD` (8+ characters) is read from the environment only. It
  is hashed with bcrypt and never printed, logged or stored in the repository.
  Without it, staff accounts and history are skipped.
- A run takes about a minute. It prints what it created.

## Safety and idempotency

- Never deletes or resets anything, never touches the Owner account, and
  refuses to run on a database with more than one restaurant.
- Every record is looked up first (by email, name, phone or marker) and only
  created when missing. A second run prints “Created: nothing”.
- Existing staff accounts keep their password, name and role, so a re-run never
  resets a password someone already changed; they are only given access to the
  restaurant's branch if they lack it.
- Settings are only filled where empty: logo, website profile fields, opening
  hours, GST status (set to Unregistered only when it was never set). Website
  booking and takeaway are switched on.
- Each history day is recorded with an audit entry `demo.seed_day`; a finished
  day is skipped on the next run.

### Recovering from an interrupted run

If a run stops part-way through a day (power cut, database restart), the next
run refuses to continue with “Demo history for <day> is incomplete”. The demo
orders of that day are identifiable by `clientRequestId LIKE 'demo-seed:<day>:%'`.
Bills, payments, till counts and audit entries are permanent by design
(database triggers), so there is no automatic clean-up: either keep the
partial day and continue on a fresh database restored from a backup taken
before the run (Settings → Backup), or ask for a targeted fix. Take a backup
before the first run.

## What it creates

| Area | Content |
|---|---|
| Staff | Manager Ananya Rao `manager@gmail.com`, Cashier Rohit Verma `cashier@gmail.com`, Waiter Imran Qureshi `waiter@gmail.com`, Chef Meera Iyer `chef@gmail.com`, Kitchen staff Karan Joshi `kitchenstaff@gmail.com`. Standard role presets, no Owner rights, **must change the password at first sign-in** (the server withholds every permission until they do). |
| Restaurant | Logo (ST monogram, burgundy and gold), tagline, about text that says it is a demo, lunch and dinner hours every day, reservation and takeaway notes, hero image, 5 food photos and 3 gallery photos. No address, phone, email or social links are invented: the website says contact details will be published. |
| GST | Unregistered, legal name “The Saffron Table (demo)”, default SAC 996331. No GSTIN. See [RESTROFLOW_GST.md](RESTROFLOW_GST.md). |
| Menu | 10 categories, 54 items (soups, veg and non-veg starters and mains, dal and curries, rice and biryani, breads, desserts, beverages), INR prices, descriptions, veg flag, spice level, declared allergens, prep times, SAC 996331 at 5 % (not charged while unregistered), 23 items with photos, modifier groups “Spice preference” and “Extras”, 3 kitchen stations (Tandoor, Main Kitchen, Desserts & Beverages). |
| Inventory | 36 stock items with costs, reorder and par levels, opening stock, recipes for every item (stock is deducted at checkout), deliveries every Monday and Thursday from 3 demo suppliers, about 7 waste entries. |
| Floor | Main Dining tables 1–10 (assigned to the Waiter) and Terrace tables 11–14. |
| Guests | 24 fictional customers (98765 43xxx numbers, example.com addresses), reservations from 15 days ago to 7 days ahead (completed, no-show, cancelled, confirmed). |
| History | Each of the last 15 days: 16–22 orders (26–32 on Friday to Sunday), about 70 % dine-in and 30 % takeaway, lunch and dinner times, kitchen tickets cooked and served, payments by UPI, card, cash and split, some 10 % “Regular guest” discounts, a few cancellations, three part-paid bills left outstanding, occasional partial refunds, staff attendance, one till shift per day counted and approved by the Manager (some evenings ₹50 short), one expense a day. |
| Live | Three dine-in orders in progress today (new, cooking, ready) so the Waiter, Chef and Kitchen screens have work. |

## How history is made

Orders go through the application's own services: `OrdersService.createOrder`
(kitchen tickets, stock plan), `updateKotStatus`, `checkout` (payments,
discounts, stock consumption, loyalty), `cancelOrder` and `refund`. Each order
and the rows it produced (tickets, payments, refunds, stock movements,
notifications) are then moved to their business day and time, and the bill
number is renumbered into that day's sequence (`YYYYMMDD-NNNN`). Till counts
are written with that day's times using the till's own cash calculation
(`CashierShiftsService.figures`), because counts are immutable once written.
**Audit log entries are append-only and keep the time the seed ran.**

## Demo allergen reviews (2026-12-21, DEMO ONLY)

After the allergen declarations exist (`scripts/restroflow/record-allergen-review.mjs --apply`),
one command records the demo Manager's review, with demo coverage confirmation, of every active declaration:

```sh
docker compose up -d --build      # needs the web and backend images from this branch
docker compose exec backend node dist/src/restroflow-demo/review-demo-allergens.js            # dry run
docker compose exec backend node dist/src/restroflow-demo/review-demo-allergens.js --confirm  # record
```

- **Demo designation.** The reviewer is the demo Manager (`manager@gmail.com`), shown as
  “<name> (DEMO review)”. Every `allergens.review` audit entry carries `demo: true`,
  `demoBackfill: "review-demo-allergens"` and a note that this is synthetic data, not a
  real-world inspection; one `demo.allergen_review_backfill` entry summarises each run.
- **Restricted.** Refuses unless the database has exactly one restaurant, was filled by the
  demo seed (`demo.seed_day` entries), has one branch with allergen declarations enabled and the
  demo Manager is active and holds `allergens.review`.
- **Non-destructive.** It only adds reviews through the normal review service. Declarations,
  sources and allergen results are never changed (all tables are append-only anyway).
- **Idempotent.** Only subjects still “Pending review” are reviewed, so a second run records
  nothing. Ingredients and modifiers are reviewed before the dishes that use them, because a
  component's new review invalidates an earlier review of the dish.
- **Demo coverage confirmation (added later on 2026-12-21).** Each review the script records
  sets `allergen_reviews.demoCoverage = true` (migration `20261221190000`). For this synthetic
  data it confirms that allergens a declaration leaves *Unknown* were not declared. Results
  stay `UNKNOWN` in the database (nothing becomes `DECLARED_ABSENT`). The resolver drops the
  “Source declaration has unknown results” warning for that item and counts it complete only
  when it **and every component** carry a current demo-coverage review. The server then records
  **REVIEWED**. Only the script can set the flag, because the review API does not accept it.
  Audit entries carry `demo: true`, `demoCoverage: true` and the demo note, and the review history
  shows “DEMO coverage confirmation”.
- **Result on the rebuilt demo database:** 95 active, 95 reviews completed (all REVIEWED),
  0 pending, 0 verification pending, 0 unresolved warnings, 55 contain declared allergens,
  40 have none declared. 95 revisions and 95 sources are unchanged, with 0 `DECLARED_ABSENT`
  values. A second run records nothing. Takeaway cards read “Allergen declarations reviewed
  (demo data). Allergens not listed were not declared.” and list the declared allergens.
  In the staff view, unknown rows read “Not declared (demo)”.
- A normal Manager review recorded later (without demo coverage) supersedes the demo one, and the
  item goes back to REVIEWED — VERIFICATION REQUIRED. Run the script again to restore it.
- Legacy tags now match the catalog ignoring a plural “s” (“Egg” = “Eggs”).
- **Completion check (fix, 2026-12-21).** An item counts as done only when its current review is
  demo-covered **and** recorded as REVIEWED. A demo-covered review stuck at
  REVIEWED — VERIFICATION REQUIRED gets a new corrective review (old reviews stay in the history),
  components before dishes. An item that a new review still could not move to REVIEWED is skipped
  and the reasons are printed, so re-runs record nothing. Verified locally: 95 stuck reviews were
  corrected to REVIEWED in one run, and the next run recorded 0.
- **Earlier allergen list (fix, 2026-12-21).** Every save of Settings → Allergens gives the
  branch list a new random version (`allergens.settings` audit entry, before → after), even when
  nothing changed. Declarations keep the version they were recorded against
  (`demo-template-v1` from `extend-demo-dec23.sql`), so after a save the resolver flags them
  with “Declaration uses an earlier allergen list” and blocks REVIEWED. That's by design for a
  real list change. For the demo, the script first gives each such declaration a **new revision**
  through `saveRevision`: same sources (reference, date, supplier, results) and the same scope,
  recorded against the current list. The parent is the old revision, which stays in the history.
  The author is “<Manager> (DEMO revalidation)”, and the audit entry carries `demo: true` and the reason.
  It is refused when the list's allergen codes changed, or when a source lacks a result for an
  allergen. Nothing is added or changed in any result. A dry run prints the list saves found in
  the audit log and what would be revalidated.

## Verified on a test database (2026-12-19)

Fresh first-run install → seed → seed again:

- First run: 347 orders (333 paid, 11 cancelled, 3 part-paid), 2 refunds,
  15 till shifts, 70 attendance shifts, 39 reservations, 54 items, 36 stock
  items. Second run: “Created: nothing (already seeded)”.
- Integrity queries (all 0): paid orders without payments; payments not equal
  to the bill total; bill subtotal not equal to its lines; orders without a
  kitchen ticket; payment before order; refund on an unpaid order or above
  the amount paid; duplicate bill numbers; bill number date not equal to its
  day; negative stock; stock on hand not equal to its movement ledger.
- Reports matched the database: revenue ₹4,34,183 = sum of paid bills;
  collected ₹4,36,913 = paid bills + ₹2,730 part payments; GST tab sales
  ₹4,33,739 = revenue − ₹444 refunds, GST ₹0 (unregistered).
