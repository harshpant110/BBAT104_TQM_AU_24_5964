# Phase 3: Restaurant Profile, branding and the restaurant website

Status: done on `feature/restroflow-development` (2026-12-16). Not merged into `main`.

Scope approved by Harsh on 2026-12-16: restaurant name and logo, address and contact
details, phone, opening hours, story/about, food photos and gallery, menu presentation,
a restaurant website landing page, and RestroFlow branding throughout the app.
RestroFlow stays a single-restaurant system: no registration, onboarding or pricing pages.

Follow-up requirements from Harsh (19:03 the same day) added: separation of public and
internal images with authenticated access, image validation and optimization, temporary
closures and boundary-safe open/closed status, stricter public API rules, and website
rendering tests. They are covered in "Follow-up requirements" below.

## Architectural conflicts found and how they were resolved

| Requirement | Conflict in the existing code | Resolution |
| --- | --- | --- |
| Exactly one restaurant | The upstream schema is multi-tenant (a restaurant id on every table) and supports several branches. | Kept the schema (rewriting 140 tables is out of scope); the app behaves as one restaurant: sign-up closes after the first owner, there is one profile, no switching or registration UI. Branches are locations of the same restaurant; the website shows the first one's menu. |
| Internal images need authentication | Every upload was written to one folder served publicly at `/api/uploads/`. | Internal files go to `UPLOADS_DIR/.private`, which the public file server never serves, and are read through an authenticated endpoint. Existing waste photos are moved automatically. |
| Optimized images without heavy dependencies | No image library in the backend. | `sharp` (already in the monorepo lockfile through Next.js and already copied into the backend image, because the image installs the whole workspace) is now a declared backend dependency: no new package and no measurable image growth. |
| Temporary closures | Only single special dates existed. | New additive table `restaurant_closures` (date ranges). |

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
| `restaurant_closures` | Temporary closures over whole days (inclusive start and end date, note). Migration `20261216200000_restroflow_restaurant_closures`. |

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
| `POST /closures`, `DELETE /closures/:id` | `website.manage` |

Internal files (`/api/v1/internal-files/:name`, signed in): served only to a user holding the
owning record's permission (`production.record` for waste photos) for a record in their own
restaurant and a branch they can access. Responses are `Cache-Control: private, no-store`.

Public (`/api/v1/public/restaurant`, no sign-in, throttled to 60 requests a minute):

- `GET /`: an allow-listed view (name, logo, tagline, about, hero, address, phone,
  email, coordinates, directions, social links, notes, weekly hours, special hours and
  temporary closures for the next 60 days, open-now flag, published photos with
  thumbnails, currency and time zone). Image fields only ever carry public upload paths
  (or an https address); anything else is dropped. Nothing
  else from the restaurant, branch or settings rows is exposed.
- `GET /menu`: active categories marked "show on website" with their active, unpaused,
  in-season items: name, description, photo and thumbnail, tax-inclusive price,
  vegetarian flag and daily availability window. No costs, SKUs, stock or notes.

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

## Follow-up requirements (Harsh, 19:03)

**Image security.**
- Public pictures (logo, hero, website photos, menu photos, customer-screen adverts) stay
  under `/api/uploads/`. Internal files (today: waste evidence photos) are stored in
  `UPLOADS_DIR/.private` and are never reachable by link: the static server refuses dot
  paths after normalizing `..`, and a guard refuses any request mentioning the folder
  (tested with encoded and traversal paths).
- Internal files are served only by `/api/v1/internal-files/:name` to signed-in staff with
  the owning record's permission, for a record they can see. A file name alone opens
  nothing, and a file not yet attached to a record is not served.
- Waste entries accept only internal photo paths.
- At start-up, waste photos stored before this change are moved to the private folder and
  their entries updated (copied instead of moved if a public record also uses the file).
  Idempotent and tested. Backups include the private folder.
- Public APIs drop any image path that is not a public upload.

**Image optimization and validation.** Every uploaded picture (logo, hero, website photos,
menu photos, waste photos) is checked by signature, fully decoded, size-checked (5 MB),
and dimension-checked (minimum 200 px for website photos, 100 px for menu photos, 32 px for
logos, 64 px for internal photos; maximum 10,000 px a side and 40 megapixels, which also
blocks decompression bombs). It is turned upright, resized (website photos 1920 px, menu
photos 1200 px, internal 1600 px, logos 1024 px), re-encoded as WebP quality 82 (logos as
PNG to keep transparency), and stripped of all metadata including GPS location. Website and
menu photos also get a thumbnail (480 px and 400 px) used in grids. The original upload is
always deleted. Existing images are left untouched. Customer-screen adverts (which can be
videos) keep the upstream checks.

**Opening hours.** Several periods per day, weekly days off (a weekday with no periods),
single-date special hours and multi-day temporary closures. Open/closed is computed in the
restaurant's timezone: periods open at the opening minute and close at the closing minute;
periods past midnight continue into the next day; a closure closes its whole days,
including the early hours of a late period from the night before; daylight-saving changes
follow the timezone. 9 new boundary tests (20 in total).

**Website.** Shows a closure banner while a closure runs and lists upcoming closures with
the hours. Rendering is covered by `lib/restaurant-website.test.ts` (7 unit tests) and the
browser test `apps/web/e2e/restaurant-website.mjs` (empty states, every section with data,
desktop and phone widths, banner, thumbnails, no internal paths, no marketing or sign-up
text, Staff login link, API failure state).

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
| Backend unit tests | 129 suites, 1,077 passed (13 skipped, as before); 20 opening-hours tests |
| Backend e2e (real Postgres 16) | 75 suites, 692 passed, plus 5 first-run tests; `restaurant-profile.e2e-spec.ts` has 14 tests |
| Backend build (`nest build`) | OK |
| Web typecheck | Clean |
| Web unit tests | 158 passed, including the translation-coverage test and 7 website tests |
| Website browser test (`e2e/restaurant-website.mjs`) | Passed against the production build |
| Web lint | 0 errors (2 warnings that were already there) |
| Web production build | OK |
| Browser walkthrough on a fresh database | Owner set identity and hero; Manager saw identity read-only, saved story and hours, uploaded photos and built a menu; Cashier opening `/website` was sent to the POS; the public site showed all sections, the open/closed badge, special closures and the Staff login link; mobile layout checked. |

The new e2e suite covers: who can call each route, validation errors, audit entries,
open-now with a special closure, disguised SVG uploads, hidden photos, file cleanup on
replace and delete, the public allow-list, and menu filtering with tax-inclusive prices.
The follow-up tests add: too small, too large and corrupted images refused; resizing,
WebP output, metadata removal and thumbnails; temporary closures (permissions, validation,
audit, open-now); internal files unreachable through the public path (four spellings),
401 for guests, 403 without permission, 404 until a record owns the file, served to the
right staff; internal paths never in the public menu; the start-up move of old waste
photos; seasonal and availability filtering. The upstream waste-photo test now expects the
internal path.

A smoke run through the web proxy on a fresh database confirmed the same: public photo
served as a 1920 px WebP, waste photo 404 on every public spelling, 401 for guests and 200
for the manager once attached to an entry.

Translations: 59 new staff strings in es, fr, it and pt, and 39 website strings in all
20 guest languages.

## Known limitations

- Images uploaded before this phase are not re-processed (no thumbnails, original
  format); re-uploading one gives it the new treatment.
- Animated GIFs are stored as their first frame.
- Customer-screen adverts keep the upstream checks (signature and size) without resizing.
- Reservations and takeaway on the website are call-to-action only. Online booking and
  guest takeaway checkout are phase 6.
- The page title and description for search engines come from the backend at request
  time; if it is unreachable, the page falls back to the title "RestroFlow".
- The mobile app is still the upstream OrderRestro app.
- Accounts on the retired Delivery role stay on it (no successor role); they can sign in
  but hold no permissions until a manager moves them.
- The public website shows the menu of the primary branch (see Final verification).

## Remaining tasks

- Dependency and route audit before deleting the unused marketing components and `/docs`.
- Phase 6: online reservations, guest takeaway checkout and customer accounts on the website.

## Final verification (Harsh, 2026-12-17)

Commits f28646f, 62acb63, 56fa6a0, 0494fb5 on `feature/restroflow-development`.

**Decisions recorded.** The upstream marketing components and `/docs` pages stay in the
repository, unused by `/` and not linked from the website or customer navigation (`/docs`
is only linked from the staff API-keys settings page). Removal waits for a dependency and
route audit. Removing the upstream "Contact support" and author links from the staff
sidebar is approved; the AGPL-3.0 attribution and licence notices stay.

**Single restaurant, enforced by the database.** Migration
`20261217090000_restroflow_single_restaurant` adds BEFORE INSERT triggers that refuse a
second restaurant or a second branch (`check_violation`, serialized with an advisory lock
so two concurrent inserts cannot both pass). Existing rows are untouched. There is no API
for creating branches or restaurants (both routes answer 404, tested), the public
multi-restaurant sign-up switch is ignored outside the test environment (tested with
`NODE_ENV=production` and `ALLOW_PUBLIC_SIGNUP=true`: sign-up stays closed and register
answers 403), and the branch switcher shows a plain label when there is one branch. Test
databases opt out with `ALTER DATABASE ... SET restroflow.allow_multiple_restaurants = 'on'`
because the inherited OrderRestro suites create their own restaurants; the CI workflow
does the same. Production never sets it.

**Primary branch.** `Branch.isPrimary` (partial unique index: at most one per restaurant)
marks the branch the public website shows. The migration marks the oldest branch of each
restaurant; first-time setup and the seed mark theirs. The public menu reads only the
primary branch; there is no "first branch" fallback any more.

**Private images.** Re-verified in the full e2e run: internal files unreachable on every
public spelling, 401 for guests, 403 without the record's permission, 404 until a record
owns the file; old waste photos move to the private folder at start-up.

**Sharp in the real production image.** GitHub Actions workflow
`.github/workflows/restroflow-backend-image.yml` builds the actual backend Dockerfile
(Alpine, not pushed anywhere) and runs the image pipeline inside it. Run 49975004083
passed: sharp 0.35.5 with libvips 8.18.7 loads, a 3000 × 2000 upload becomes a 1920 px WebP
with a thumbnail and no metadata, and an internal photo lands in the private folder.

**Image size, measured.** Same run: current image 375 MB, baseline (e373d4f) 375 MB,
difference 22 kB. The sharp and libvips packages take 19.9 MB, but they were already in
the image before (Next.js depends on sharp and the Dockerfile installs the whole
workspace). The earlier "about 20 MB" figure was the size of sharp itself and would only
apply if it had not been there already; the actual growth is 22 kB.

**Backups.** New e2e test with the real backup service (pg_dump, tar, pg_restore) and an
in-memory storage bucket: the archive contains `.private/`, and a restore brings both the
public and the private file back, the private one still private.

**Tests.** Full backend e2e 77 suites, 698 tests passed after one fix (the new backup test
left backup rows behind, which made `backup-schedule` refuse to start; it now cleans up),
first-run 5/5, backend unit 1,077, web 158, lint and typecheck clean, backend and web
production builds OK.

**Still not verified here.** No Docker daemon in the development container, so the image
checks run only in GitHub Actions. A legacy install that already has several branches keeps
them (the dropdown stays for that case) and must mark its primary branch.

## Next

Phase 4: financial integrity and billing controls (void instead of delete, refunds,
partial payments, cashier settlement with `payments.collect` replacing waiter settlement,
and the GST split agreed on 2026-12-16).
