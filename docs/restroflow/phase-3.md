# Phase 3: Restaurant Profile, branding and the restaurant website

Status: done on `feature/restroflow-development` (2026-12-16). Not merged into `main`.

Scope approved by Harsh on 2026-12-16: restaurant name and logo, address and contact
details, phone, opening hours, story/about, food photos and gallery, menu presentation,
a restaurant website landing page, and RestroFlow branding throughout the app.
RestroFlow stays a single-restaurant system: no registration, onboarding or pricing pages.

## What changed for users

- **Public website (`/`)**: once the restaurant is set up, the home page is the
  restaurant's own website, built entirely from the Restaurant Profile. Sections: header
  with logo, name and Staff login; hero with an "Open now / Closed now" badge; about;
  menu with photos, vegetarian marker and tax-inclusive prices; food photos; gallery;
  opening hours with upcoming special dates; address, directions and a map link;
  reservations and takeaway (phone call to action until online booking and checkout
  arrive in phase 6); contact and social links; footer with Staff login and the
  AGPL credit. Every section has an empty state, so nothing is invented before the
  Owner fills it in. Before the restaurant exists, `/` shows a short "not set up yet" page.
- **Website screen (`/website`)** in the staff app, under the admin group:
  - Identity (name, logo, tagline, hero image, address, phone, email, map
    coordinates, directions, social links): editable by the Owner only.
  - Story, reservations note, takeaway note, weekly opening hours (several periods per
    day, past-midnight periods allowed), holidays and special hours, food photos and
    gallery (caption, alt text, order, publish/hide, delete): Owner and Manager.
- **Branding**: the app, browser tab, PWA manifest, login and signup screens, sidebar,
  favicon and icons are RestroFlow, with a new logo (`public/restroflow-logo.svg`
  rendered to the PNG and ICO icons). The API docs title is "RestroFlow API".

## Data model (additive migration `20261216100000_restroflow_restaurant_profile`)

| Table | Purpose |
| --- | --- |
| `restaurant_profiles` | One row per restaurant: tagline, about, hero image, address fields, phone, email, latitude/longitude, directions, social links (JSON), reservations and takeaway notes. |
| `restaurant_opening_hours` | Weekly periods: day of week, opens at, closes at ("HH:MM"). |
| `restaurant_special_hours` | Dated overrides: closed all day or special hours, with a note. Unique per date. |
| `restaurant_photos` | FOOD or GALLERY photos with caption, alt text, order and a published flag. |

Name and logo stay on the existing `restaurants` table, so everything that already reads
them (receipts, POS header, QR pages) keeps working. The migration only creates tables,
indexes and foreign keys; it was checked with `prisma migrate deploy` on an empty
database and `prisma migrate diff` against the schema.

## Permissions

| Permission | Owner | Manager | Cashier | Waiter | Kitchen |
| --- | :-: | :-: | :-: | :-: | :-: |
| `settings.manage` (identity, logo, hero) | ✓ |  |  |  |  |
| `website.manage` (new: story, hours, special hours, photos) | ✓ | ✓ |  |  |  |

`website.manage` is granted to existing Owner and Manager roles on upgrade (once, when
the key is created) and is in the defaults for new restaurants. The permission matrix in
[phase-2.md](phase-2.md) includes it.

## API

Management (`/api/v1/restaurant-profile`, signed in):

| Route | Permission |
| --- | --- |
| `GET /` | `website.manage` |
| `PATCH /identity` | `settings.manage` |
| `POST /images/logo`, `POST /images/hero` | `settings.manage` |
| `PATCH /content` | `website.manage` |
| `PUT /hours` | `website.manage` |
| `POST /special-hours`, `DELETE /special-hours/:id` | `website.manage` |
| `POST /photos?kind=FOOD\|GALLERY`, `PATCH /photos/:id`, `DELETE /photos/:id` | `website.manage` |

Public (`/api/v1/public/restaurant`, no sign-in, throttled to 60 requests a minute):

- `GET /`: an allow-listed view (name, logo, tagline, about, hero, address, phone,
  email, coordinates, directions, social links, notes, weekly hours, special hours for
  the next 60 days, open-now flag, published photos, currency and time zone). Nothing
  else from the restaurant, branch or settings rows is exposed.
- `GET /menu`: active categories marked "show on website" with their active, unpaused
  items: name, description, photo, tax-inclusive price and vegetarian flag.

## Security notes

- All input goes through strict zod schemas: unknown fields are rejected, social links
  must be `https://`, image URLs must be RestroFlow uploads (`/api/uploads/<id>.<ext>`),
  latitude and longitude must come together, times must be `HH:MM`, overlapping periods
  and impossible dates (such as 30 February) are rejected.
- Image uploads reuse the existing upload limits and also check the file signature, so a
  renamed SVG or script is rejected even with an image extension.
- Replacing the logo or hero and deleting a photo removes the old file, but only when no
  other record (menu item, other photo, logo, hero, waste entry, display ad) still uses it.
- Every change is written to the audit log with before and after values:
  `restaurant_profile.identity_updated`, `content_updated`, `hours_updated`,
  `special_hours_set`, `special_hours_removed`, `photo_added`, `photo_updated`,
  `photo_removed`.
- Search engines may index `/` (it is the restaurant's website); every other page keeps
  the `noindex` header from upstream.
- Hidden (unpublished) photos never appear in the public API.

## Branding decisions

Changed to RestroFlow: app title and metadata, manifest, icons, logo, login/signup
headers, sidebar, customer display text, AI assistant and settings strings (15 translated
UI strings), API docs title and startup log.

Kept on purpose (renaming would break compatibility or misstate the licence):

- `X-OrderRestro-*` HTTP headers and the `OrderRestroNative` bridge used by the mobile app.
- Strings about the upstream "OrderRestro app" for phones, which is still that product.
- The AGPL notice text, the Verifactu note, the demo banner and the `/docs` pages.
- The upstream marketing components are no longer shown but are not deleted; deleting
  them waits for Harsh's approval.

The sidebar and website footers now read "RestroFlow, based on OrderRestro (AGPL-3.0)"
and link to the upstream repository, which keeps the licence attribution. The upstream
"Contact support" and "Made by Raktim Ranjit" links were removed from the sidebar footer
because they point restaurant staff to the upstream author for support.

## Tests and results

| Check | Result |
| --- | --- |
| Backend typecheck | Clean |
| Backend unit tests | 129 suites, 1,068 passed (13 skipped, as before); 11 new opening-hours tests |
| Backend e2e (real Postgres 16) | 75 suites, 687 passed, plus 5 first-run tests; new `restaurant-profile.e2e-spec.ts` has 9 tests |
| Backend build (`nest build`) | OK |
| Web typecheck | Clean |
| Web unit tests | 151 passed, including the translation-coverage test |
| Web lint | 0 errors (2 warnings that were already there) |
| Web production build | OK |
| Browser walkthrough on a fresh database | Owner set identity and hero; Manager saw identity read-only, saved story and hours, uploaded photos and built a menu; Cashier opening `/website` was sent to the POS; the public site showed all sections, the open/closed badge, special closures and the Staff login link; mobile layout checked. |

The new e2e suite covers: who can call each route, validation errors, audit entries,
open-now with a special closure, disguised SVG uploads, hidden photos, file cleanup on
replace and delete, the public allow-list, and menu filtering with tax-inclusive prices.

Translations: 59 new staff strings in es, fr, it and pt, and 39 website strings in all
20 guest languages.

## Known limitations

- Uploaded images are stored as uploaded (within the existing size limit). The website
  uses the Next.js image optimizer, which serves resized copies; server-side resizing
  would add a native dependency, so it is left for later.
- Waste-entry photos share the public uploads folder with menu and website images.
  Their filenames are random, but moving private uploads behind authentication is on the
  security backlog.
- Reservations and takeaway on the website are call-to-action only. Online booking and
  guest takeaway checkout are phase 6.
- The page title and description for search engines come from the backend at request
  time; if it is unreachable, the page falls back to the title "RestroFlow".
- The mobile app is still the upstream OrderRestro app.
- Accounts on the retired Delivery role stay on it (no successor role); they can sign in
  but hold no permissions until a manager moves them.
- The public website shows the menu of the first branch only, which matches the
  single-restaurant setup.

## Next

Phase 4: financial integrity and billing controls (void instead of delete, refunds,
partial payments, cashier settlement with `payments.collect` replacing waiter settlement,
and the GST split agreed on 2026-12-16).
