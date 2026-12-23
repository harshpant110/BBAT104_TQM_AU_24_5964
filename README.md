# RestroFlow

A system for running one restaurant: staff, menu, tables, orders, kitchen, billing and the restaurant's own website.

This branch is a new program written from an empty folder. It shares no code or history with the other branches of this repository, and it must never be merged with them. Read [how it was made](docs/how-it-was-made.md) before you work on it.

**Ready now:** staff accounts, roles and audit log ([stage 0](docs/stage-0.md)); menu, tables, orders, kitchen and the QR menu ([stage 1](docs/stage-1.md)); GST bills, payments, discounts, refunds, till, day closing, reports and backups ([stage 2](docs/stage-2.md)). **Next:** the restaurant's website, bookings, takeaway and online payment. The rules behind it all are in [docs/rules.md](docs/rules.md).

## Run it

You need Docker. Use a new folder, so nothing mixes with the older system:

```sh
git clone --single-branch --branch restroflow https://github.com/harshpant110/BBAT104_TQM_AU_24_5964.git restroflow-new
cd restroflow-new
cp .env.example .env        # then fill in SECRET_KEY and POSTGRES_PASSWORD
docker compose up --build --detach --wait
docker compose logs app     # shows the setup code
```

Open <http://localhost:8000/staff/>, enter the setup code and create the Owner. Then, in this order:

1. The Owner fills in **Restaurant** (address, GST registration, opening hours) and adds a Manager under **Team**.
2. The Manager adds the staff, the **Menu** and, under **Tables**, the tables.
3. The Owner sets each cashier's discount limit and the refund limit under **Money rules**. Until then every discount and refund needs approval.
4. The Manager and the Owner choose an approval PIN under **My account**, so they can approve on a cashier's screen.

Guests see the menu at <http://localhost:8000/menu>. The QR code to print is in the staff app. The containers and database have their own name (`restroflow-scratch`), so the older system can keep running beside it.

To update: `git pull`, then the same `docker compose up` command. The database updates itself.

If the Owner forgets their password and no mail server is set, choose a new one on the server:

```sh
docker compose exec app python manage.py changepassword THE_USERNAME
```

### On a real server

Point your domain at the server, set `PUBLIC_URL=https://your-domain` in `.env` and uncomment the two lines below it. The certificate is fetched and renewed for you.

### Backup

Every day a copy of the database is put in the folder `backups`, restored into a spare database and compared with the original. The Owner sees the last good one under **Restaurant**. Copy that folder to another computer or drive as well, and keep `.env` somewhere safe too.

```sh
docker compose exec backup bash /backup.sh once      # make a copy now
```

To put a copy back. Everything after that copy is lost from the running system, but the database it replaces is kept under another name:

```sh
ls backups
docker compose stop app backup
docker compose run --rm --no-deps --entrypoint bash backup /backup.sh restore THE_FILE.dump
docker compose up --detach --wait
```

Never run `docker compose down --volumes`: it deletes the database.

## Work on it

| Folder | What is in it |
| --- | --- |
| `server/people` | Accounts, roles, permissions, audit log |
| `server/restaurant` | Restaurant details, settings, public pages |
| `server/service` | Menu, tables, orders, kitchen |
| `server/money` | Bills, GST, payments, approvals, till, days, reports, PDFs |
| `web/src` | The staff app (React) |
| `deploy` | Backup and restore |
| `docs` | Rules, stages, how it was made |

You need Python 3.13, Node 22 and PostgreSQL 18. `SECRET_KEY` and `POSTGRES_PASSWORD` must be set in the environment.

```sh
cd server && pip install -r requirements.txt && python manage.py migrate && python manage.py runserver
cd web && npm ci && npm run dev               # http://localhost:5173/staff/
```

Every push runs these checks:

```sh
cd server && python manage.py test            # rules, permissions, security
cd web && npm run build && npm run e2e        # setup, and a full service with five people, in a real browser
python scripts/check_licences.py              # refuses GPL, AGPL and unknown licences
```

A new API call must be added to the lists in `server/people/tests/test_gates.py`. The tests fail until someone has written down who may use it.
