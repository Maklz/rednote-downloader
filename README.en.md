# RedNote Downloader Service

[中文](README.md) | [English](README.en.md)

A Docker / Unraid friendly self-hosted media downloader for RedNote/Xiaohongshu, `x.com` / `twitter.com`, and Douyin single-video links or share text. It provides a web UI, browser preview, local proxy downloads, server-side saving, and optional Telegram delivery.

Starting with `v0.2.23`, the Docker image bundles the REST mode of `jiji262/douyin-downloader`. Douyin single-video resolving and server-side downloading work inside one container, without running a separate Python downloader.

## Highlights

- RedNote / Xiaohongshu: resolve share text, `xhslink.com` / `xhslink.cn` short links, and page URLs.
- X / Twitter: resolve post images and videos, then download through the local proxy.
- Douyin: resolve single-video share text, short links, and `douyin.com/video/{aweme_id}` URLs; Docker images include a bundled downloader by default.
- Web UI: paste a link, preview images/videos, download through the browser proxy, or save server-side.
- Telegram: optionally deliver resolved media to chats through a bot.
- Unraid / Docker: persist config and downloads under `/data`; keep `XHS_COOKIE` and `DOUYIN_COOKIE` separate at runtime, never baked into the image.

## Boundaries

- Douyin support is single-video only. Gallery posts, profiles, collections, music pages, favorites, live streams, and profile batch downloads are not included.
- "No watermark" means the service prefers no-watermark or low-watermark sources returned by the platform. If only a suspicious candidate is available, the service returns a warning and still allows download.
- The service does not transcode, recompress, crop, or remove watermarks with ffmpeg/OpenCV.
- If a target site returns an anti-bot page, captcha, or no usable media URL, the service fails fast.
- Docker images bundle the REST mode of `jiji262/douyin-downloader` for server-side Douyin downloads. Cookies are only passed at runtime through the web UI or environment variables, never baked into the image.

## Quick Start

For Docker deployments, copy `.env.example` to `.env` and set a unique `REDNOTE_ADMIN_TOKEN` before starting. Administrative endpoints, including `/api/jobs`, fail closed when the token is missing; the web UI prompts for it when protected settings are opened. Telegram requires `TELEGRAM_ALLOWED_CHAT_IDS` and stays disabled until an allowlist is configured. Never commit your real `.env` file.

```bash
cp .env.example .env
docker compose up -d
```

For local Node.js development, set `REDNOTE_ADMIN_TOKEN` in the process environment before running `npm start`.

Open:

```text
http://127.0.0.1:3000/
```

GitHub Container Registry (GHCR): the publish workflow builds `ghcr.io/maklz/rednote-downloader` from `main` and version tags. After the first publish, set the package visibility to **Public** in GitHub Packages if you want to pull without authenticating. Then run:

```bash
docker compose -f compose.hub.yaml pull
docker compose -f compose.hub.yaml up -d
```

## Safe Updates and Data Persistence

All container state must live under the host directory mounted at `/data`. The Compose examples use `./data` by default; the Unraid example uses `/mnt/user/appdata/rednote`. Keep this mapping unchanged between updates unless you deliberately migrate the data.

Before an update:
1. Create a media-library index backup in **Media Library → Maintenance & backups**.
2. Pause new downloads while replacing the container.
3. Back up the entire host directory mounted at `/data` to a separate location, including `downloads`, `config`, and `config/backups`. API backups cover only the media-library index and metadata and live on the same volume; they are not an off-host backup.

Update a GHCR Compose deployment:

```bash
docker compose -f compose.hub.yaml pull
docker compose -f compose.hub.yaml up -d
docker compose -f compose.hub.yaml ps
docker compose -f compose.hub.yaml logs --tail=100 rednote-downloader
```

For Unraid, use `compose.unraid.yaml` instead. Do not run `docker compose down -v`, remove the named/bind volume, or clear the appdata directory during a routine update. After startup, check `http://127.0.0.1:3000/healthz`, open the Library, and confirm that existing files and metadata are still present. Docker HEALTHCHECK performs the endpoint probe automatically inside the container.

**Important:** built-in media-library backups do not include original photos/videos, cookies, Telegram credentials, application settings, or queued jobs. Full recovery after disk or volume loss requires an off-host backup of the complete persistent `/data` directory.

## Bundled Douyin Downloader

Docker images start a bundled `jiji262/douyin-downloader` REST service inside the same container on `127.0.0.1:8000`. Douyin server-side downloads use it by default. Its default output directory is:

```text
/data/downloads/douyin
```

On Unraid with the sample compose file, this maps to:

```text
/mnt/user/appdata/rednote/downloads/douyin
```

Cookie input options:

- Use the web UI "Douyin Cookie" field for the current request.
- Set `DOUYIN_COOKIE=...` in your Unraid Docker template or compose `.env` for a persistent default.

Do not bake cookies into the image. Do not mix `XHS_COOKIE` and `DOUYIN_COOKIE`; they are platform-specific.

To disable the bundled downloader:

```bash
DOUYIN_INTERNAL_DOWNLOADER_ENABLED=false
```

To use a separate external `jiji262/douyin-downloader` REST service instead:

```bash
DOUYIN_INTERNAL_DOWNLOADER_ENABLED=false
DOUYIN_DOWNLOADER_BASE_URL=http://host.docker.internal:8000
DOUYIN_DOWNLOADER_OUTPUT_DIR=/path/to/douyin-downloader/Downloaded
```

## Persistent Media Jobs

All `/api/jobs` endpoints require the `X-Admin-Token` header.

- `POST /api/jobs`: enqueue one supported media URL/share text (exactly one URL per job). JSON body: `{ "input": "https://...", "download": true }`. Returns HTTP `202` and a job ID.
- `GET /api/jobs`: list job history and queue statistics; supports `status=queued|running|completed|failed|cancelled` and `limit` query parameters.
- `GET /api/jobs/{id}`: inspect one job.
- `DELETE /api/jobs/{id}`: cancel a job that has not started. Running jobs are not forcefully interrupted.
- `POST /api/jobs/{id}/retry`: create a new job from a failed or cancelled job's original payload.

The web UI includes a Queue tab with live status polling, history filters, queue counters, cancellation, and retry actions.

Job states are `queued`, `running`, `completed`, `failed`, and `cancelled`. The queue runs up to two jobs concurrently by default. Records are stored at `/data/config/jobs.json`; queued and interrupted jobs are recovered after a container restart. The default history limit is 500 records.

## Platform Registry and Source Metadata

Platform identification is centralized in `src/platform-registry.js` instead of being duplicated across server code. The registry currently includes RedNote (`xhs`), X (`x`) and Douyin (`douyin`); matching supports each registered domain and its subdomains, while unknown hosts remain `unknown`. A shared metadata normalizer provides stable platform ID, source URL, title, description, post ID, media type and author fields. This is an extension foundation, not a claim that unintegrated platforms can already be downloaded.

## Automated Maintenance

The service runs a bounded maintenance pass at startup and then on a daily interval by default. It removes only generated thumbnail-cache JPEGs older than the configured cache TTL and recognized FFmpeg temporary files older than the temporary-file TTL. It never deletes downloaded media or user files.

The same pass checks indexed media paths against their configured roots, canonical paths, file type, size and modification time. If stale entries are found, it invalidates the cached index so the next Library request rebuilds it; it does not delete media files. Roots that are temporarily unavailable are reported separately and are not treated as deleted content.

- `POST /api/maintenance/run` — run an authenticated maintenance pass immediately.
- `MAINTENANCE_INTERVAL_MS` — interval in milliseconds (default 86400000 / 24 hours).
- `THUMBNAIL_CACHE_TTL_MS` — generated thumbnail retention (default 30 days).
- `TEMPORARY_FILE_TTL_MS` — temporary-file retention (default 1 hour).

## Media Library Backups

The authenticated backup API protects the media-library index and user metadata (collections, favorites, and item-to-collection assignments). It does not copy downloaded media binaries, application configuration, Telegram credentials, cookies, or queued job payloads. Back up the persistent `/data` volume separately to preserve original media files.

- `GET /api/backups` — list retained backup files.
- `POST /api/backups` — create an integrity-checked backup.
- `POST /api/backups/verify` with `{"fileName":"..."}` — verify its SHA-256 checksum and schema.
- `POST /api/backups/restore` with `{"fileName":"...","confirm":true}` — restore a verified snapshot.

Backups are stored under `/data/config/backups` by default. Configure `BACKUP_DIR` to change the location and `BACKUP_MAX_COUNT` to change retention (default 20, maximum 100). Restore replaces the library index and metadata; it does not delete or move media files.

In the **Media Library → Maintenance & backups** panel, the web UI can create a backup, verify its checksum, restore a selected snapshot (with explicit confirmation), and run maintenance on demand. All operations require administrator authentication.

## Personal Media Library

The web UI includes a Library tab for browsing media already stored on the server. It scans the configured download directory and the external Douyin output directory without moving or copying files.

The media index and user metadata are persisted in `/data/config/media-library.json` by default (override with `MEDIA_LIBRARY_STORE_PATH`). Opening the Library tab reuses the saved index; use Refresh Library to rescan the configured folders. Changed or missing files are checked against the cached file metadata before being shown.

The authenticated endpoints require `X-Admin-Token`:
- `GET /api/library`: list indexed media. Add `refresh=1` to rebuild the filesystem index. Add `favorites=1`, `duplicates=1`, or `collection=<id>` to filter saved metadata. Supports `q` (filename/path/author/source search), `type=image|video`, `platform=xhs|x|douyin|unknown`, date bounds `after=YYYY-MM-DD` / `before=YYYY-MM-DD`, and `limit`, `offset`, `sort=modifiedAt|name|size`, `order=asc|desc` (the UI loads 48 records per page; API limit is capped at 100). Scans are capped at 5,000 indexed media files / 20,000 inspected files.
- `GET /api/library/collections`, `POST /api/library/collections`, `DELETE /api/library/collections/{id}`: list, create, and delete collections.
- `PATCH /api/library/items/{id}`: update an item's `favorite` boolean and `collectionIds` array.
- `GET /api/library/thumbnail?id=<media-id>`: generate or return a cached JPEG preview for an indexed video. Requires FFmpeg; the Docker image includes it.
- `POST /api/library/bulk`: apply `favorite`, `collection`, or `delete` to 1–100 indexed media IDs. Bulk deletion validates every selected file before deleting any of them.
- `POST /api/library/delete`: delete a regular file by its configured root ID (`downloads` or `douyin`) and relative path. The server resolves and validates the target against the selected root; paths outside the media roots and symbolic links are rejected.

The library indexes common image and video extensions, shows previews, file size, modification time, author and source platform when available, and links files to a source job when that job's output directory is known. Favorites and collections are stored separately from media files and survive restarts. Refresh computes SHA-256 for files up to 256 MiB and detects exact duplicates; larger files remain indexed but are excluded from hashing. Unchanged files reuse their saved hash. The Library UI includes a full-size image/video viewer, server-generated video thumbnails, sorting, pagination, multi-select (up to 100 items per bulk action), bulk favorites, bulk collection assignment and bulk deletion. Video thumbnail JPEGs are cached under `/data/config/media-thumbnails` by default (override with `MEDIA_THUMBNAIL_DIR`) and are regenerated when the source size or modification time changes. Docker installs FFmpeg; local deployments need FFmpeg on `PATH` or can set `FFMPEG_PATH`. Local video previews support HTTP byte ranges for seeking.

## Environment Variables

- `HOST`: bind address, default `0.0.0.0` in Docker.
- `PORT`: service port, default `3000`.
- `DOWNLOAD_DIR`: download directory, default `/data/downloads`.
- `APP_CONFIG_PATH`: app config path, default `/data/config/.rednote-config.json`.
- `APP_STATE_PATH`: Telegram polling state path, default `/data/config/.rednote-state.json`.
- `REDNOTE_DATA_DIR`: compose-only host path mounted to `/data`.
- `PUID` / `PGID`: runtime uid/gid used by the container entrypoint.
- `XHS_COOKIE`: optional manual Cookie header for protected RedNote posts.
- `DOUYIN_COOKIE`: optional manual Cookie header for protected Douyin single-video resolving or bundled/external Douyin downloads.
- `XHS_USER_AGENT`: optional custom request user agent.
- `DOUYIN_INTERNAL_DOWNLOADER_ENABLED`: optional; Docker default is `true`. Set to `false` / `0` / `no` / `off` to disable the bundled Douyin downloader.
- `DOUYIN_INTERNAL_DOWNLOADER_PORT`: optional bundled downloader port inside the container, default `8000`.
- `DOUYIN_DOWNLOADER_BASE_URL`: optional external Douyin downloader REST URL; in bundled mode it defaults to `http://127.0.0.1:8000`.
- `DOUYIN_DOWNLOADER_OUTPUT_DIR`: optional downloader output directory; in bundled mode it defaults to `/data/downloads/douyin`.
- `DOUYIN_DOWNLOADER_TIMEOUT_MS`: optional external job timeout, default 10 minutes.
- `DOUYIN_DOWNLOADER_POLL_INTERVAL_MS`: optional external job poll interval, default 1500ms.
- `TELEGRAM_ENABLED`: optional; set to `false` / `0` to disable the Telegram polling bot.
- `TELEGRAM_BOT_TOKEN`: optional Telegram bot token.
- `TELEGRAM_ALLOWED_CHAT_IDS`: required to enable the Telegram bot; comma-separated allowlisted chat IDs. The bot stays disabled when empty.
- `TELEGRAM_DELIVERY_MODE`: `document` or `preview`.
- `TELEGRAM_TARGET_CHAT_ID`: optional channel or chat to publish to. When set, the
  bot posts only the images and videos there -- no title, no description, no link --
  and replies to the sender with a confirmation instead of the media. To caption a
  channel post, put a `*` after the link and write the caption after it:
  `https://www.xiaohongshu.com/... * your caption`. Without a `*` the post has no
  caption. Each note is published once; prefix the message with `/again` to publish
  it again, which is how you add the caption you forgot. A gallery becomes one
  channel post per picture rather than a single album, and the caption goes on the
  first of them. `/list` shows what the channel already has and `/undo` takes the
  last publication back, deleting its messages and freeing the note to be published
  again. A message may carry several links; each is published in turn, the caption
  goes on the first post, and the reply accounts for every link. `/caption <text>`
  rewrites the caption of the last publication in place, without re-uploading its
  media. The bot must be an
  administrator of the channel.
- `REDNOTE_ADMIN_TOKEN`: required for administrative endpoints. When unset, `/api/config`, `/api/telegram/status`, `/api/diagnostics`, `/api/jobs`, and `/api/library` reject access. The UI prompts for the token and stores it only for the current browser session.
- `RESOLVE_REQUEST_CONCURRENCY`: optional maximum number of simultaneous `/api/resolve` requests, default `4`; excess requests receive HTTP `429` with `Retry-After: 2`.
- `MAX_MEDIA_FILE_BYTES`: optional maximum size of one downloaded media file, default `1073741824` bytes (1 GiB). The limit is enforced both from `Content-Length` and while streaming when the size is unknown.
- `JOB_QUEUE_CONCURRENCY`: optional maximum number of concurrently processed persistent jobs, default `2`.
- `JOB_HISTORY_LIMIT`: optional maximum number of job records to retain, default `500`.
- `JOB_STORE_PATH`: optional path to the persistent job JSON file, default `/data/config/jobs.json`.
- `MEDIA_LIBRARY_STORE_PATH`: optional path to the persistent media index and metadata JSON file, default `/data/config/media-library.json`.
- `MEDIA_THUMBNAIL_DIR`: optional persistent cache directory for generated video thumbnails, default `/data/config/media-thumbnails`.
- `FFMPEG_PATH`: optional FFmpeg executable path, default `ffmpeg`.
- `BATCH_RESOLVE_CONCURRENCY`: optional maximum number of items resolved concurrently inside one batch, default `3`.
- `CORS_ALLOWED_ORIGINS`: optional comma-separated list of extra allowed origins.
  Behind a reverse proxy the public origin must be listed here: `X-Forwarded-Host`
  and `X-Forwarded-Proto` are ignored when deciding whether a request is same-origin,
  because on a directly reachable port anyone can set them.

## Documentation

- Full Chinese documentation: [README.md](README.md)
- Container registry deployment guide: [DOCKER_HUB_README.en.md](DOCKER_HUB_README.en.md)
- Releases: [GitHub Releases](https://github.com/Maklz/rednote-downloader/releases)
