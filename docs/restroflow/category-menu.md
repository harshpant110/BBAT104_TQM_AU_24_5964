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
  request was added. Categories without dishes get no heading. A dish whose category is not loaded yet keeps its own heading.
- The active category is the last heading that reached the bar. Closing categories too short to get there share the
  remaining scroll distance, so each is highlighted. A tapped category stays highlighted until the reader scrolls again.
- Only the bar re-renders while scrolling, never the dishes.
- Pictures are fitted whole (`object-fit: contain`) in a square box on a neutral background.
- Searching keeps headings only for categories with a match and returns to the start of the results.

## Checking it

`pnpm --filter ./apps/web test`, and `apps/web/e2e/category-menu.mjs` in a browser against a built app (synthetic menu).
