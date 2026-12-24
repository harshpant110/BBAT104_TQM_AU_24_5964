FROM node:22-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /app
# Pillow joins Hindi letters with it when it draws a slip for a printer.
RUN apt-get update && apt-get install --yes --no-install-recommends libfribidi0 && rm -rf /var/lib/apt/lists/*
COPY server/requirements.txt ./
RUN pip install --no-cache-dir --root-user-action=ignore -r requirements.txt
COPY server/ ./
COPY --from=web /src/server/webapp ./webapp
# These two values exist only for this step; the real ones come from .env when the app starts.
RUN SECRET_KEY=only-while-collecting-static-files-0123456789abcdef POSTGRES_PASSWORD=none python manage.py collectstatic --noinput
# The number is the one that deploy/backup.sh gives the copies to.
RUN useradd --system --uid 10001 app
USER app
EXPOSE 8000
HEALTHCHECK --start-period=60s --interval=15s CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:8000/health', timeout=3)"]
CMD ["sh", "-c", "python manage.py migrate --noinput && python manage.py clearsessions && python manage.py setup_code && exec gunicorn restroflow.wsgi --bind 0.0.0.0:8000 --workers 3 --threads 4 --no-control-socket"]
