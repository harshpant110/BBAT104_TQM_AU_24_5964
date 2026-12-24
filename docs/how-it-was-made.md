# How this code was made

RestroFlow on this branch is a new program, started from an empty folder on 23 December 2026. This page records how it is kept separate from the older system in the same repository, which is based on OrderRestro and carries that project's AGPL licence.

## What it was built from

- Harsh's role-wise requirement tracker (372 requirements).
- Harsh's own messages and decisions about how the restaurant should work.
- The build plan Harsh approved on 23 December 2026. Its rules are in [rules.md](rules.md).
- A list of what the older app can do, in plain words and without code, names or wording from it. Another conversation wrote it on 23 December 2026 after Harsh asked for the missing features. Whoever builds here reads that list, never the older code.
- A second list of the same kind from 24 December 2026, screen by screen, and the data of the older example restaurant as plain lists: dishes, prices, stock, orders, times. They hold what the restaurant sells and did, no code and no photos. See [demo.md](demo.md).

## Rules for everyone who works on it, people and AI alike

- Do not open, search, copy or compare the other branches, their history, the original zip file, any OrderRestro copy, or the older system's technical reports while working here.
- Describe behaviour by what a user sees, never by quoting code.
- Never merge this branch with the others in either direction.
- Database design, names, screens, wording, colours and icons are made here, not carried over.
- Add a dependency only if `scripts/check_licences.py` accepts it. The check also runs on every push.
- Before release, a separate review compares the finished code with the older system and reports anything too similar.

## What must be said openly

- The code was written by an AI assistant (Claude) from Harsh's requirements, decisions and approvals.
- The same assistant worked on the older system in other conversations, and this project's automatic notes showed it the names of some old files and classes. Those names are not used here.
- This lowers the licence risk a lot. It is not a legal guarantee. Take advice from a lawyer before selling this as closed source.

## Things made by others

| Part | Licence | Where its text is |
| --- | --- | --- |
| React, React Router, TanStack Query | MIT | `/static/app/licences.md` in the running app |
| Anek Latin and Anek Devanagari typefaces | SIL Open Font Licence 1.1 | `web/public/anek-latin-licence.txt`, `server/money/fonts` |
| Django, WhiteNoise, django-ninja, gunicorn and what they need | BSD, MIT | With each package in the server image |
| ReportLab (PDFs), Segno (QR codes), Pillow (photos), uharfbuzz (joins Hindi letters) | BSD, BSD, MIT-CMU, Apache 2.0 | With each package in the server image |
| Psycopg, the database driver | LGPL 3.0 | With the package in the server image. It is used unchanged and can be replaced |
