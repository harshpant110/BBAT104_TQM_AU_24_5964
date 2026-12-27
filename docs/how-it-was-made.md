# How this code was made

RestroFlow, by Harsh Pant. The code on this branch was started from an empty folder on 23 December 2026.

## What it was built from

- Harsh's role-wise requirement tracker (372 requirements), and Harsh's own messages and decisions.
- The build plan Harsh approved on 23 December 2026. Its rules are in [rules.md](rules.md).
- The branch `feature/restroflow-development` in the same repository. Until 24 December 2026 only its functions were known here, from written lists. Since then Harsh wants this app to look and work exactly like it, so its screens and its code are read while working here: layout, order of menus, wording, colours and measures follow it. Where that branch comes from, and its licence, is told in that branch.
- The data of its example restaurant, see [demo.md](demo.md).

## Rules for everyone who works on it, people and AI alike

- Look at the other branch to see what a screen shows and does, then write it here with this project's own parts. Do not copy code from it.
- Before a push, compare what is new here with the code it was modelled on, and rewrite what came out too close.
- On 27 December 2026 Harsh had the history of `feature/restroflow-development` joined to this branch and to `main`. Only its commits came along: none of its files are part of this app, and what is here was not made from them by that merge. The older commits stay under the licence that stands in them (AGPL-3.0), which also counts for whoever gets a copy of this repository with its history.
- Do not merge its files or code, in either direction.
- Add a dependency only if `scripts/check_licences.py` accepts it. The check also runs on every push.

## What must be said openly

- The code was written by an AI assistant (Claude) from Harsh's requirements, decisions and approvals.
- It is not independent of the other branch: the look was taken over on purpose.

## Things made by others

| Part | Licence | Where its text is |
| --- | --- | --- |
| React, React Router, TanStack Query, Lucide icons | MIT, ISC | `/static/app/licences.md` in the running app |
| Geist typeface | SIL Open Font Licence 1.1 | `web/public/geist-licence.txt` |
| Tiro Devanagari Hindi typeface | SIL Open Font Licence 1.1 | `web/public/tiro-licence.txt` |
| Marks of other companies (Simple Icons) | CC0 1.0, no notice needed | `web/src/brand.tsx` |
| Anek Latin and Anek Devanagari typefaces, on paper | SIL Open Font Licence 1.1 | `server/money/fonts` |
| Django, WhiteNoise, django-ninja, gunicorn and what they need | BSD, MIT | With each package in the server image |
| ReportLab (PDFs), Segno (QR codes), Pillow (photos), uharfbuzz (joins Hindi letters) | BSD, BSD, MIT-CMU, Apache 2.0 | With each package in the server image |
| Psycopg, the database driver | LGPL 3.0 | With the package in the server image. It is used unchanged and can be replaced |
