# Category menu (2026-12-22)

One shared menu browser serves every ordering screen:

| Screen | Uses it through | Scrolls |
|---|---|---|
| POS (Manager, Cashier, Waiter) | `components/pos/product-grid.tsx` | inside the menu card |
| Website takeaway and kiosk | `components/kiosk/menu-screen.tsx` | inside the menu pane |
| Table QR ordering | `app/order/[qrToken]/page.tsx` | with the page |

- `components/menu/category-menu.tsx`: search field, sticky category bar, sections, scroll sync.
- `components/menu/menu-item-card.tsx`: the dish card (whole-card button on the POS, own action for guests).
- `lib/category-menu.ts`: grouping, search filter and "which category is active", without DOM. Unit tested.

## Decisions

- Categories, names and order come from the existing API responses (`sortOrder`). Nothing is hardcoded and no
  request was added. Categories without dishes get no heading, and guests also do not see one while every dish in it
  is paused. The Menu page always lists all of them. A dish whose category is not loaded yet keeps its own heading.
- The active category is the last heading that reached the bar. Closing categories too short to get there share the
  remaining scroll distance, so each is highlighted. A tapped category stays highlighted until the reader scrolls again.
- Only the bar re-renders while scrolling, never the dishes.
- Pictures are fitted whole (`object-fit: contain`) in a square box on a neutral background.
- Searching keeps headings only for categories with a match and returns to the start of the results.

## Category order

A Manager (`menu.manage`) sets it under Menu > Change category order. `PUT /v1/menu/categories/order` takes every
category id of the branch, first to last (`categoryIds`), and the order the Manager started from
(`expectedCategoryIds`). All screens read the result from `sortOrder`.

- `modules/menu/category-order.ts` is the only place that defines how categories are sorted and which position a new
  one gets (last). Every reader and every writer (app, CSV import, MCP tools, demo seed) uses it.
- Two Managers cannot overwrite each other: a save is refused (409) and nothing changes when the menu no longer has the
  order it started from, because a category was moved, added or deleted meanwhile. The dialog then offers "Load latest
  order". Comparing the order itself needs no version column. Another branch's ids are refused the same way.
- Writers in one branch take turns through a transaction-level advisory lock, so positions stay unique without a
  unique constraint, which would reject the rows older versions saved as 0.
- Creating or editing a category ignores `sortOrder`, so an edit cannot move it.
- Migration `20261222180000_menu_category_order_backfill` numbers existing categories 0, 1, 2, ... per branch in their
  current order. It changes `sortOrder` only.
- Open staff screens refresh through the `menu.updated` event. Open guest pages reload the menu
  themselves (table QR and kiosk every 15 seconds, takeaway every 60).

## Checking it

`pnpm --filter ./apps/web test`, and `apps/web/e2e/category-menu.mjs` in a browser against a built app (synthetic menu).
Order API: `CATEGORY_ORDER_E2E=1` with `apps/backend/test/category-order.e2e-spec.ts`.
Menu data: `scripts/restroflow/menu-audit.sql` lists categories, dishes and anything that looks misplaced. It is read-only.
