# Installation

[Documentation](../README.md) / Guides

RestroFlow starts with one command on any computer with Docker.

## 1. What you need

- **Docker** with Docker Compose (Docker Desktop on Windows and macOS)
- **Git**
- A current browser

## 2. Start it

```sh
git clone https://github.com/harshpant110/BBAT104_TQM_AU_24_5964.git restroflow
cd restroflow
cp .env.example .env
```

Open `.env` and fill in the two empty values, each with its own long random text, for example from `openssl rand -hex 32`:

```ini
SECRET_KEY=...
POSTGRES_PASSWORD=...
```

Then start everything and read the setup token:

```sh
docker compose up --build --detach --wait
docker compose logs app
```

| Address | What is there |
| --- | --- |
| <http://localhost:8000/> | The restaurant's website for guests |
| <http://localhost:8000/staff/> | The staff app |

## 3. Set up the restaurant

1. Open the staff app, type the **setup token** and create the Owner.
2. The Owner fills in **Settings** (address, tax and GST, opening hours) and adds a Manager under **Settings, People, Staff**.
3. The Manager writes the **Menu** and sets up the **Tables**. The codes to print are under **Tables, Table cards (QR + NFC)**.
4. The Owner sets the limits under **Settings, Finance, Limits and cash rules**. At first a cashier may take off up to 20 percent, and every refund needs approval.
5. The Owner and the Manager choose an approval PIN under **My account**, so they can approve on a cashier's screen.
6. The Owner decides under **Settings, Restaurant, Customer experience** what guests can do online.

**To look around first**, fill the empty system with the example restaurant instead: [demo guide](demo-guide.md).

## 4. Settings in `.env`

| Name | Meaning | At first |
| --- | --- | --- |
| `SECRET_KEY` | Protects sessions and stored keys. Keep it safe | You choose it |
| `POSTGRES_PASSWORD` | Password of the database | You choose it |
| `PUBLIC_URL` | The address that people type | `http://localhost:8000` |
| `APP_PORT` | Port on this computer | `8000` |
| `SESSION_IDLE_MINUTES` | Quiet minutes until a person is signed out | `30` |
| `TIME_ZONE` | Time zone of the restaurant | `Asia/Kolkata` |
| `EMAIL_...` | Mail server for confirmations, reminders and reports | Empty |

## 5. With an own domain and HTTPS

Point the domain at the server and set in `.env`:

```ini
PUBLIC_URL=https://your-domain
COMPOSE_PROFILES=https
BEHIND_PROXY=yes
```

Start it again with `docker compose up --build --detach --wait`. The certificate is fetched and renewed by itself. HTTPS is needed for the app on phones, messages on phones and printing from a phone.

## 6. Update

```sh
git pull
docker compose up --build --detach --wait
```

The database brings itself up to date.

An installation from before 28 December 2026 has its data under the older project name. Before its first start with the new version, add this line to `.env`, and everything stays where it is:

```
COMPOSE_PROJECT_NAME=restroflow-scratch
```

Never run `docker compose down --volumes`: it deletes the database.

## 7. Work on the code

You need Python 3.13, Node 22 and PostgreSQL 18, with `SECRET_KEY` and `POSTGRES_PASSWORD` set in the environment.

```sh
cd server && pip install -r requirements.txt && python manage.py migrate && python manage.py runserver
cd web && npm ci && npm run dev               # http://localhost:5173/staff/
```

A new call of the server belongs on the lists in `server/people/tests/test_gates.py`; the tests ask for it. The checks are described in the [test report](../testing/test-report.md).
