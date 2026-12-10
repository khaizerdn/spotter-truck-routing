# One container: Django serves the API and the built React app.

# 1) Build the frontend.
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build \
 # Pre-compressed copies: WhiteNoise serves file.js.gz when the browser accepts gzip.
 && find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.svg' \) -exec gzip -k -9 {} \;

# 2) Python runtime.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    FRONTEND_DIST=/app/web \
    DJANGO_DEBUG=false \
    PORT=8000
COPY --from=ghcr.io/astral-sh/uv:0.9.17 /uv /usr/local/bin/uv
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/ ./
COPY --from=web /web/dist ./web
# collectstatic only copies files; a throwaway key satisfies the settings check at build time.
RUN DJANGO_SECRET_KEY=build-only uv run --no-sync python manage.py collectstatic --noinput

# One process, a few threads: the in-memory cache is shared by all requests.
CMD uv run --no-sync gunicorn config.wsgi:application --bind 0.0.0.0:$PORT --workers 1 --threads 8 --timeout 60
