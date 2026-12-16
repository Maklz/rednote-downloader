# RedNote Downloader — Container Registry Deployment

RedNote Downloader is a self-hosted media downloader for RedNote / Xiaohongshu, X / Twitter, and Douyin single-video links. It provides a web UI, browser preview, local proxy downloads, server-side saving, and optional Telegram delivery.

The project publishes multi-platform images to GitHub Container Registry (GHCR) from the `main` branch and version tags:

```text
ghcr.io/maklz/rednote-downloader:latest
```

The image bundles the REST mode of `jiji262/douyin-downloader`; no separate Python downloader container is required.

## Before first use

1. Copy `.env.example` to `.env`.
2. Set a long, unique `REDNOTE_ADMIN_TOKEN`. The protected management API fails closed when it is missing.
3. Keep the real `.env` file private; do not commit it.
4. After the first image publish, open the package under the repository's GitHub Packages page and set visibility to **Public** if deployments should pull without GitHub authentication.

## Quick Start

```bash
cp .env.example .env
docker compose -f compose.hub.yaml pull
docker compose -f compose.hub.yaml up -d
```

Open `http://127.0.0.1:3000/` and enter the admin token when prompted.

## Unraid

Set `REDNOTE_DATA_DIR` to the persistent appdata directory, then run:

```bash
REDNOTE_DATA_DIR=/mnt/user/appdata/rednote docker compose -f compose.unraid.yaml pull
REDNOTE_DATA_DIR=/mnt/user/appdata/rednote docker compose -f compose.unraid.yaml up -d
```

The container stores configuration and downloaded media under `/data`.

## Important environment variables

- `REDNOTE_ADMIN_TOKEN`: required for protected management endpoints.
- `DOWNLOAD_DIR`: download directory, default `/data/downloads`.
- `APP_CONFIG_PATH`: config path, default `/data/config/.rednote-config.json`.
- `APP_STATE_PATH`: Telegram polling state path, default `/data/config/.rednote-state.json`.
- `XHS_COOKIE`: optional Cookie header for protected RedNote posts.
- `DOUYIN_COOKIE`: optional Cookie header for protected Douyin posts/downloads.
- `DOUYIN_INTERNAL_DOWNLOADER_ENABLED`: defaults to `true`.
- `DOUYIN_INTERNAL_DOWNLOADER_PORT`: bundled REST port, default `8000`.
- `DOUYIN_DOWNLOADER_BASE_URL`: optional external Douyin downloader REST URL.
- `DOUYIN_DOWNLOADER_OUTPUT_DIR`: optional external downloader output directory.
- `TELEGRAM_BOT_TOKEN`: optional Telegram bot token.
- `TELEGRAM_ALLOWED_CHAT_IDS`: required to start Telegram; the bot remains disabled while the allowlist is empty.
- `TELEGRAM_DELIVERY_MODE`: `document` or `preview`.

## Notes

- Douyin support is currently single-video only.
- "No watermark" means the service prefers sources returned by the platform without a visible watermark; it does not edit pixels to remove watermarks.
- Cookies are passed at runtime and are never baked into the image.
- A Telegram bot token can only be long-polled by one running instance at a time.
