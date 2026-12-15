# Security and safe deployment

This service is intended for personal, self-hosted use. Do not expose its HTTP port directly to the public internet.

## Required protections

- Set a long, unique `REDNOTE_ADMIN_TOKEN` before starting the service. Administrative endpoints fail closed when it is missing. Send the value in the `X-Admin-Token` header.
- Configure `TELEGRAM_ALLOWED_CHAT_IDS` with the numeric Telegram user or group chat IDs that are allowed to control the bot. The Telegram runtime stays disabled when the allowlist is empty.
- Keep the persistent `/data` volume private. The application writes configuration, state, and the persistent job store with restrictive POSIX permissions where supported.
- All `/api/jobs` and `/api/library` endpoints require the admin token. Job payloads and results are stored under the configured job-store path (default `/data/config/jobs.json`); do not put credentials or cookies in job input.
- The media library scans only the configured download and Douyin output roots, skips hidden entries and symlinks, and bounds recursive scanning. Deletion accepts a root ID plus a relative path, then resolves and validates the target before unlinking; it never accepts arbitrary absolute paths.
- The persistent media index, favorites, and collection metadata are stored separately under the config directory (default `/data/config/media-library.json`) with POSIX mode `0600`. The index stores relative paths rather than absolute host paths. SHA-256 hashes are computed only for files up to 256 MiB; larger files are not read for duplicate detection.
- Video thumbnails are generated from already-indexed media paths only, using FFmpeg arguments (not a shell command), and cached under `/data/config/media-thumbnails` by default. Keep the thumbnail cache directory private along with the rest of `/data`.
- Bulk media operations accept at most 100 indexed IDs. Bulk deletion validates every selected target against its canonical configured root and the indexed size/mtime before unlinking; arbitrary client-supplied filesystem paths are not accepted.
- Do not commit `.env`, Telegram bot tokens, cookies, or configuration files containing credentials.
- Put the service behind an authenticated VPN or a reverse proxy with TLS and access control if remote access is required. Restrict inbound access to the application port at the firewall.

## Suggested environment

```dotenv
REDNOTE_ADMIN_TOKEN=replace-with-a-long-random-secret
TELEGRAM_ENABLED=true
TELEGRAM_BOT_TOKEN=replace-with-your-bot-token
TELEGRAM_ALLOWED_CHAT_IDS=your-numeric-chat-id
```

Generate the admin token locally with a cryptographically secure password generator. Do not send tokens or cookies in support requests.

## Operational note

The POSIX file mode restrictions are enforced on Linux containers. Windows filesystems may not provide equivalent Unix permission semantics; protect the data directory using the host operating system's ACLs.
