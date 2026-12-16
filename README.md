# RedNote Downloader Service

[中文](README.md) | [English](README.en.md)

一个面向 Docker / Unraid 部署的自托管多平台媒体下载器，支持 RedNote / 小红书、`x.com` / `twitter.com`，以及抖音单视频链接或分享文案。它提供 Web UI、浏览器预览、本地代理下载、服务端保存和 Telegram 回传。

从 `v0.2.23` 开始，Docker 镜像内置 `jiji262/douyin-downloader` REST 服务。抖音单视频可以在同一个容器内完成解析与服务端下载，不需要再额外部署 Python 下载器。

## 主要功能

- 小红书 / RedNote：支持分享文案、`xhslink.com` / `xhslink.cn` 短链和页面链接解析下载。
- X / Twitter：支持帖子图片、视频媒体解析和代理下载。
- 抖音：支持单视频分享文案、短链和 `douyin.com/video/{aweme_id}`，Docker 镜像内置下载器，默认单容器可用。
- Web UI：输入链接即可预览图片/视频，支持浏览器代理下载和服务端保存。
- Telegram：可选配置 bot，把解析到的媒体回传到指定聊天。
- Unraid / Docker：使用 `/data` 挂载保存配置和下载结果，`XHS_COOKIE` 与 `DOUYIN_COOKIE` 分平台保存，Cookie 不写入镜像。

## 能力边界

- 抖音第一版只支持单视频，不支持图文、主页、合集、音乐、收藏、直播或批量主页下载。
- “去水印”定义为优先选择平台返回的无水印或低水印视频源；如果只能拿到疑似带水印候选，会返回 warning 并仍允许下载。
- 服务不会对媒体做转码、压缩、裁剪或 OpenCV/ffmpeg 水印擦除。
- 如果目标站点返回验证码、风控页，或者没有暴露可用媒体地址，服务会直接报错。
- Docker 镜像默认内置 `jiji262/douyin-downloader` REST 服务，用于抖音服务端下载；Cookie 只在运行时通过 Web UI 或环境变量传入，不会写入镜像。

## API

### `GET /healthz`

健康检查。

### `POST /api/resolve`

请求体：

```json
{
  "input": "小红书、X/Twitter、抖音单视频链接或分享文案",
  "download": true,
  "xhsCookie": "可选，小红书 Cookie header",
  "douyinCookie": "可选，抖音 Cookie header",
  "cookie": "可选，旧版兼容字段"
}
```

返回：

- `download: false` 时返回解析出的媒体信息。
- `download: true` 时把文件保存到 `DOWNLOAD_DIR`，并返回保存路径。
- 批量输入支持一行一个链接，返回 `batch: true` 和 `results`。
- JSON 请求体上限为 1 MiB，超出返回 HTTP `413`。
- 单个媒体文件默认最大 1 GiB（`MAX_MEDIA_FILE_BYTES`），同时检查响应头和实际流量，超限会删除未完成文件。
- `/api/resolve` 默认最多同时处理 4 个请求，超出返回 HTTP `429` 和 `Retry-After: 2`。

### Persistent Media Jobs

所有 `/api/jobs` 接口都需要 `X-Admin-Token`。

- `POST /api/jobs`: 创建持久化任务，JSON 请求体为 `{ "input": "单个媒体链接或分享文案", "download": true }`，每个任务只接受一个受支持的链接，成功返回 HTTP `202` 和任务 ID。
- `GET /api/jobs`: 获取任务历史和队列统计；支持 `status=queued|running|completed|failed|cancelled` 与 `limit` 参数。
- `GET /api/jobs/{id}`: 查询单个任务。
- `DELETE /api/jobs/{id}`: 取消尚未开始的任务；运行中或已结束的任务不会被强制中断。
- `POST /api/jobs/{id}/retry`: 根据失败或已取消任务的原始参数创建一个新任务。

网页新增 Queue / 任务队列标签，提供自动状态刷新、历史筛选、统计、取消和重试操作。

任务状态：`queued`、`running`、`completed`、`failed`、`cancelled`。队列默认最多并行执行 2 个任务；任务记录保存在 `/data/config/jobs.json`，容器重启后未完成任务会重新排队。历史记录默认最多保留 500 条。

## 平台注册表与来源元数据

平台识别已集中到 `src/platform-registry.js`，避免在服务端多个位置重复维护域名判断。当前注册 RedNote（`xhs`）、X（`x`）和 Douyin（`douyin`）；识别同时支持注册域名及其子域名，并对未知平台返回 `unknown`。统一元数据规范化器输出平台 ID、来源 URL、标题、描述、作品 ID、媒体类型和作者字段。该注册表是扩展基础，不代表尚未接入的平台已经具备下载能力。

## Автоматическое обслуживание

При запуске сервис выполняет ограниченную процедуру обслуживания, затем повторяет её раз в сутки (по умолчанию). Удаляются только созданные сервисом JPEG-миниатюры старше заданного срока хранения и распознанные временные файлы FFmpeg старше одного часа. Загруженные фото, видео и пользовательские файлы не удаляются.

Проверка целостности сверяет записи медиатеки с доступными корневыми каталогами, реальными путями, типом файла, размером и временем изменения. Если найдены устаревшие записи, индекс помечается для перестроения при следующем открытии медиатеки. Файлы при этом не удаляются. Временно недоступные корневые каталоги учитываются отдельно.

- `POST /api/maintenance/run` — немедленно запустить обслуживание (требуется `X-Admin-Token`).
- `MAINTENANCE_INTERVAL_MS` — интервал в миллисекундах (по умолчанию 86400000 / 24 часа).
- `THUMBNAIL_CACHE_TTL_MS` — срок хранения миниатюр (по умолчанию 30 дней).
- `TEMPORARY_FILE_TTL_MS` — срок хранения временных файлов (по умолчанию 1 час).

## Media Library Backups

The authenticated backup API protects the media-library index and its user metadata (collections, favorites, and item-to-collection assignments). It does not copy downloaded media binaries, application configuration, Telegram credentials, cookies, or queued job payloads. Keep the persistent `/data` volume backed up separately if you need the original media files.

- `GET /api/backups` — list retained backup files.
- `POST /api/backups` — create an integrity-checked backup.
- `POST /api/backups/verify` with `{"fileName":"..."}` — verify the SHA-256 checksum and schema.
- `POST /api/backups/restore` with `{"fileName":"...","confirm":true}` — restore the media-library snapshot after verification.

Backups are stored under `/data/config/backups` by default, with POSIX directory/file permissions restricted to the service account. `BACKUP_DIR` changes the location and `BACKUP_MAX_COUNT` controls retention (default 20, maximum 100). Restore replaces the current library index and its metadata; it does not delete or move media files.

В разделе **Media Library → Обслуживание и резервные копии** веб-интерфейса можно создать резервную копию, проверить её контрольную сумму, восстановить выбранный снимок (с отдельным подтверждением) и вручную запустить обслуживание. Все операции требуют административной авторизации.

## Personal Media Library

网页新增 Library / 媒体库标签，用于浏览服务器已经保存的媒体文件。索引范围是配置的下载目录和外部 Douyin 输出目录，不会移动或复制原文件。

媒体索引和用户元数据默认持久化到 `/data/config/media-library.json`（可通过 `MEDIA_LIBRARY_STORE_PATH` 修改）。打开媒体库时会复用已保存的索引；点击“刷新媒体库”才会重新扫描配置目录。展示文件前会核对缓存文件是否仍存在且元数据未变化。

以下管理接口需要 `X-Admin-Token`：
- `GET /api/library`: 获取媒体文件列表；添加 `refresh=1` 可重建文件系统索引；添加 `favorites=1`、`duplicates=1` 或 `collection=<id>` 可按收藏元数据和重复文件筛选。支持 `q`（文件名/路径/作者/来源搜索）、`type=image|video`、`platform=xhs|x|douyin|unknown`、日期范围 `after=YYYY-MM-DD` / `before=YYYY-MM-DD`，以及 `limit`、`offset`、`sort=modifiedAt|name|size`、`order=asc|desc`（网页每页加载 48 条；API 的 limit 最大为 100）。最多索引 5,000 个媒体文件、检查 20,000 个普通文件。
- `GET /api/library/collections`、`POST /api/library/collections`、`DELETE /api/library/collections/{id}`：查看、创建和删除收藏集。
- `PATCH /api/library/items/{id}`：更新媒体项目的 `favorite` 和 `collectionIds`。
- `GET /api/library/thumbnail?id=<media-id>`：为已索引视频生成或返回缓存的 JPEG 缩略图。需要 FFmpeg；Docker 镜像已包含。
- `POST /api/library/bulk`：对 1–100 个媒体 ID 执行 `favorite`、`collection` 或 `delete` 批量操作。批量删除会先验证所有文件，再执行删除。
- `POST /api/library/delete`: 根据媒体根目录 ID（`downloads` 或 `douyin`）和相对路径删除普通文件。服务端会校验真实路径必须位于所选媒体目录内，并拒绝目录穿越和符号链接。

当前索引常见图片、视频格式，展示预览、文件大小、修改时间、作者和来源平台（可获取时）；如果任务记录中包含对应输出目录，还会关联原始任务。收藏和收藏集独立于媒体文件保存，服务重启后仍然保留。刷新时会为不超过 256 MiB 的文件计算 SHA-256，识别内容完全相同的文件；更大的文件仍会索引，但不参与哈希。未变化的文件会复用已保存的哈希。媒体库界面支持图片/视频全屏查看、服务端生成视频缩略图、排序、分页、多选（每次批量操作最多 100 项）、批量收藏、批量加入收藏集和批量删除。视频缩略图默认缓存到 `/data/config/media-thumbnails`（可用 `MEDIA_THUMBNAIL_DIR` 修改），源文件大小或修改时间变化后会重新生成。Docker 镜像已安装 FFmpeg；本地运行需要将 FFmpeg 放入 PATH，或配置 `FFMPEG_PATH`。服务器本地视频预览支持 HTTP Range，便于拖动播放进度。

### `GET /api/media`

代理下载远端媒体或允许目录内的本地媒体。

常见参数：

- `url`: 远端媒体 URL。
- `fallback`: 可重复传入的备用媒体 URL。
- `path`: 本地媒体绝对路径，必须位于允许目录内。
- `filename`: 下载文件名。
- `inline=1`: 浏览器内预览。

### `GET /api/telegram/status`

返回当前 Telegram bot 运行状态。

### `GET /api/config`

返回网页控制台使用的公开配置快照。

### `POST /api/config`

保存 Telegram 配置，并在保存后热更新 Telegram 运行态。

### `GET /api/diagnostics`

返回服务、Telegram 和抖音下载器的诊断信息。

## 本地运行（Windows 11 / PowerShell）

原生 Windows 运行需要 Node.js 20 或 22。安装 Node.js LTS 后，在 PowerShell 中进入项目目录：

```powershell
node --version
npm --version
```

管理 API（包括 Queue、Library、备份和维护操作）必须设置独立的 `REDNOTE_ADMIN_TOKEN`。建议将下载文件、配置和索引放在项目目录之外，避免误提交：

```powershell
$env:REDNOTE_ADMIN_TOKEN = "替替换为长随机字符串"
$env:DOWNLOAD_DIR = "$env:USERPROFILE\RedNoteMedia\downloads"
$env:APP_CONFIG_PATH = "$env:USERPROFILE\RedNoteMedia\config\app-config.json"
$env:APP_STATE_PATH = "$env:USERPROFILE\RedNoteMedia\config\app-state.json"
$env:JOB_STORE_PATH = "$env:USERPROFILE\RedNoteMedia\config\jobs.json"
$env:MEDIA_LIBRARY_STORE_PATH = "$env:USERPROFILE\RedNoteMedia\config\media-library.json"
$env:MEDIA_THUMBNAIL_DIR = "$env:USERPROFILE\RedNoteMedia\config\thumbnails"
$env:BACKUP_DIR = "$env:USERPROFILE\RedNoteMedia\config\backups"
New-Item -ItemType Directory -Force -Path $env:DOWNLOAD_DIR, (Split-Path $env:APP_CONFIG_PATH), $env:MEDIA_THUMBNAIL_DIR, $env:BACKUP_DIR | Out-Null
npm test
npm start
```

Откройте `http://127.0.0.1:3000/`. Для повторного запуска в новом окне PowerShell переменные окружения нужно задать снова. Чтобы не хранить секрет в файле проекта, задавайте токен в пользовательском окружении Windows или используйте локальный менеджер секретов.

### Ограничения нативного Windows-режима

- Основные Node.js-функции, очередь, медиатека, API, резервные копии и обслуживание запускаются непосредственно на Windows.
- Встроенный Douyin downloader запускается Docker entrypoint-скриптами и Python-окружением контейнера. В нативном Windows-режиме он автоматически не стартует. Для Douyin укажите `DOUYIN_DOWNLOADER_BASE_URL` и `DOUYIN_DOWNLOADER_OUTPUT_DIR` для отдельно запущенного совместимого REST-сервиса либо используйте Docker Desktop.
- Для видео-миниатюр установите FFmpeg для Windows и добавьте `ffmpeg.exe` в PATH либо задайте `FFMPEG_PATH` полным путём к исполняемому файлу.
- POSIX-права файлов в Windows заменяются ACL Windows; ограничьте доступ к каталогу данных средствами учётной записи Windows.

### Полный набор функций через Docker Desktop

Если нужен встроенный Douyin downloader и одинаковое окружение с серверной сборкой, установите Docker Desktop с WSL 2 backend. В PowerShell из каталога проекта выполните:

```powershell
Copy-Item .env.example .env
notepad .env
docker compose -f compose.yaml up -d --build
docker compose -f compose.yaml logs -f rednote-downloader
```

В `.env` задайте уникальный `REDNOTE_ADMIN_TOKEN` и при необходимости cookies. Данные по умолчанию сохраняются в каталоге `data` рядом с compose-файлом. Не публикуйте этот каталог и не добавляйте реальные секреты в Git.

Перед запуском проверьте состояние:

```powershell
docker compose -f compose.yaml ps
Invoke-WebRequest http://127.0.0.1:3000/healthz
```

Остановка без удаления данных:

```powershell
docker compose -f compose.yaml down
```

Не используйте `docker compose down -v` для обычной остановки: удаление томов может привести к потере данных.

启用 Telegram bot 时，还需设置 `TELEGRAM_ALLOWED_CHAT_IDS`，填写允许控制机器人的 Telegram Chat ID。

默认监听：

```text
http://127.0.0.1:3000/
```

## Docker

构建：

```bash
docker build -t rednote-downloader .
```

运行：

```bash
docker run -d \
  --name rednote-downloader \
  --restart unless-stopped \
  --env-file .env \
  -p 3000:3000 \
  -e PUID="$(id -u)" \
  -e PGID="$(id -g)" \
  -e XHS_COOKIE='小红书 cookie，可选' \
  -e DOUYIN_COOKIE='抖音 cookie，可选' \
  -v "$(pwd)/data:/data" \
  rednote-downloader
```

GitHub Container Registry（GHCR）：合并到 `main` 或推送版本标签后，GitHub Actions 会构建并发布 `ghcr.io/maklz/rednote-downloader`。首次发布后，如需免登录拉取，请在 GitHub Packages 中将该 package 的可见性设为 **Public**。然后执行：

```bash
docker compose -f compose.hub.yaml pull
docker compose -f compose.hub.yaml up -d
```

Unraid 示例：

```bash
REDNOTE_DATA_DIR=/mnt/user/appdata/rednote docker compose -f compose.unraid.yaml up -d
```

## Обновление и сохранность данных

Все пользовательские данные контейнера должны находиться в постоянном каталоге, смонтированном в `/data`. В compose-файлах по умолчанию используется `./data`, а для Unraid — `/mnt/user/appdata/rednote`. Не меняйте этот путь между обновлениями, если не переносите данные отдельно.

Перед обновлением:
1. В **Media Library → Обслуживание и резервные копии** создайте резервную копию индекса медиатеки.
2. Остановите запись новых загрузок на время обновления.
3. Сделайте внешнюю резервную копию всего каталога хоста, смонтированного в `/data` (включая `downloads`, `config` и `config/backups`). Резервные копии из API защищают только индекс и метаданные медиатеки и хранятся на том же томе; они не заменяют внешнюю копию.

Обновление compose-развёртывания из GHCR:

```bash
docker compose -f compose.hub.yaml pull
docker compose -f compose.hub.yaml up -d
docker compose -f compose.hub.yaml ps
docker compose -f compose.hub.yaml logs --tail=100 rednote-downloader
```

Для Unraid замените имя compose-файла на `compose.unraid.yaml`. Не используйте `docker compose down -v`, не удаляйте volume и не очищайте каталог appdata при обычном обновлении. После запуска проверьте `http://127.0.0.1:3000/healthz`, откройте медиатеку и убедитесь, что старые файлы и записи доступны. Docker HEALTHCHECK выполняет такую проверку автоматически внутри контейнера.

**Важно:** встроенные резервные копии медиатеки не содержат оригинальные фото/видео, cookies, Telegram credentials, настройки приложения или очередь задач. Для полноценного восстановления после потери диска нужен внешний backup всего постоянного каталога `/data`.

## 抖音内置下载器

Docker 镜像默认把 `jiji262/douyin-downloader` 打包在同一个容器里，并在容器内监听 `127.0.0.1:8000`。服务端下载抖音时会优先走这个内置 REST 下载器，输出目录默认是：

```text
/data/downloads/douyin
```

如果在 Unraid 部署，宿主机默认对应：

```text
/mnt/user/appdata/rednote/downloads/douyin
```

Cookie 有两种写入方式：

- 在 Web UI 的“抖音 Cookie”输入框填写，只对当前请求生效。
- 在 Unraid Docker 模板或 compose `.env` 里设置 `DOUYIN_COOKIE=...`，长期保存并作为默认抖音 Cookie。

不要把抖音 Cookie 写进镜像，也不要和 `XHS_COOKIE` 混用；`XHS_COOKIE` 只用于小红书，`DOUYIN_COOKIE` 只用于抖音。

如果不想启动内置下载器，可以设置：

```bash
DOUYIN_INTERNAL_DOWNLOADER_ENABLED=false
```

如果希望改用一个独立的外部 `jiji262/douyin-downloader` REST 服务，设置：

```bash
DOUYIN_INTERNAL_DOWNLOADER_ENABLED=false
DOUYIN_DOWNLOADER_BASE_URL=http://host.docker.internal:8000
DOUYIN_DOWNLOADER_OUTPUT_DIR=/path/to/douyin-downloader/Downloaded
```

对应环境变量：

- `DOUYIN_INTERNAL_DOWNLOADER_ENABLED`: 是否启动镜像内置抖音下载器，默认 `true`。
- `DOUYIN_INTERNAL_DOWNLOADER_PORT`: 内置抖音下载器监听端口，默认 `8000`，只绑定容器内 `127.0.0.1`。
- `DOUYIN_DOWNLOADER_BASE_URL`: 外部抖音下载器 REST 地址；不设置时，内置模式默认使用 `http://127.0.0.1:8000`。
- `DOUYIN_DOWNLOADER_OUTPUT_DIR`: 抖音下载器输出目录，用于代理本地下载结果；内置模式默认 `/data/downloads/douyin`。
- `DOUYIN_DOWNLOADER_TIMEOUT_MS`: 可选，等待外部下载任务超时，默认 10 分钟。
- `DOUYIN_DOWNLOADER_POLL_INTERVAL_MS`: 可选，轮询外部任务间隔，默认 1500ms。

## Telegram Bot Mode

环境变量：

- `TELEGRAM_BOT_TOKEN`: Telegram bot token。
- `TELEGRAM_ENABLED`: 可选，设为 `false` / `0` 时禁用轮询器。
- `TELEGRAM_ALLOWED_CHAT_IDS`: 启用 Telegram bot 时必填，允许使用 bot 的 chat id，逗号分隔；未配置时 bot 保持关闭。
- `TELEGRAM_DELIVERY_MODE`: `document` 或 `preview`。

也可以在网页的 Telegram 标签页保存配置。Docker 默认配置路径：

```text
/data/config/.rednote-config.json
```

Telegram 轮询状态路径：

```text
/data/config/.rednote-state.json
```

## 环境变量

- `PORT`: 服务端口，默认 `3000`。
- `HOST`: 监听地址，本机默认 `127.0.0.1`，Docker 默认 `0.0.0.0`。
- `DOWNLOAD_DIR`: 下载目录，Docker 默认 `/data/downloads`。
- `APP_CONFIG_PATH`: 配置保存路径，Docker 默认 `/data/config/.rednote-config.json`。
- `APP_STATE_PATH`: Telegram 状态路径，Docker 默认 `/data/config/.rednote-state.json`。
- `REDNOTE_DATA_DIR`: 仅 compose 示例使用，宿主机映射到容器 `/data` 的根目录。
- `PUID` / `PGID`: 仅 compose 示例使用，控制容器写入挂载目录的 uid/gid。
- `XHS_COOKIE`: 可选，受限小红书页面可尝试带 Cookie。
- `DOUYIN_COOKIE`: 可选，受限抖音单视频解析或内置/外部下载器可尝试带 Cookie。Unraid 模板里建议单独填写，不要和小红书 Cookie 混在一起。
- `DOUYIN_INTERNAL_DOWNLOADER_ENABLED`: 可选，Docker 默认 `true`，设为 `false` / `0` / `no` / `off` 可关闭镜像内置抖音下载器。
- `DOUYIN_INTERNAL_DOWNLOADER_PORT`: 可选，内置抖音下载器容器内端口，默认 `8000`。
- `DOUYIN_DOWNLOADER_BASE_URL`: 可选，外部抖音下载器 REST 地址；留空时内置模式自动使用 `http://127.0.0.1:8000`。
- `DOUYIN_DOWNLOADER_OUTPUT_DIR`: 可选，抖音下载器输出目录；留空时内置模式自动使用 `/data/downloads/douyin`。
- `XHS_USER_AGENT`: 可选，覆盖默认浏览器 UA。
- `REQUEST_TIMEOUT_MS`: 可选，普通请求超时，默认 `15000`。
- `RESOLVE_REQUEST_CONCURRENCY`: 可选，`/api/resolve` 同时处理的请求数上限，默认 `4`；超出返回 HTTP `429`。
- `MAX_MEDIA_FILE_BYTES`: 可选，单个媒体文件最大字节数，默认 `1073741824`（1 GiB）。未知长度的响应也会在下载过程中实时限制。
- `JOB_QUEUE_CONCURRENCY`: 可选，持久化任务队列最大并行任务数，默认 `2`。
- `JOB_HISTORY_LIMIT`: 可选，任务历史最大记录数，默认 `500`。
- `JOB_STORE_PATH`: 可选，任务存储 JSON 文件路径，默认 `/data/config/jobs.json`。
- `MEDIA_LIBRARY_STORE_PATH`: 可选，媒体索引和收藏元数据 JSON 文件路径，默认 `/data/config/media-library.json`。
- `BATCH_RESOLVE_CONCURRENCY`: 可选，单个批量请求内部的解析并发数，默认 `3`。
- `MEDIA_DOWNLOAD_CONCURRENCY`: 可选，服务端下载同一帖子多媒体时的并发数，默认 `3`。
- `MEDIA_DOWNLOAD_RETRY_COUNT`: 可选，同一候选直链重试次数，默认 `1`。
- `MEDIA_REQUEST_TIMEOUT_MS`: 可选，媒体请求及响应体读取的总超时，默认 `30000`。
- `TELEGRAM_TARGET_CHAT_ID`: 可选，发布目标频道或会话。设置后只把图片和视频发到该频道，
  不带原帖标题、正文和链接，发送者只收到确认消息。想给频道帖子写说明，在链接后面加一个
  `*` 再写文字：`https://www.xiaohongshu.com/... * 你的说明`。不加 `*` 就没有说明。
  同一条帖子默认只发一次，想再发一次（比如补上说明）就在消息前面加 `/again`。
  多图帖子会拆成多条消息逐张发到频道，不发合并相册，说明只放在第一条上。
  `/list` 查看已发布的帖子，`/undo` 撤回上一次发布：删掉频道里的消息，并让那条帖子可以重新发。
  一条消息里可以放多个链接，逐条发布，说明放在第一条上，回复里会说明每条链接的结果。
  `/caption 新的说明` 直接改上一次发布的说明，不重新上传媒体。
  机器人需要是该频道的管理员。
- `REDNOTE_ADMIN_TOKEN`: 管理接口必需的随机令牌；未配置时 `/api/config`、`/api/telegram/status`、`/api/diagnostics`、`/api/jobs` 和 `/api/library` 均拒绝访问。网页会提示输入令牌，并仅在当前浏览器会话保存。
- `CORS_ALLOWED_ORIGINS`: 可选，额外允许跨域访问管理接口的 Origin，逗号分隔。
  反向代理部署需要在此列出对外 Origin：判断同源时会忽略 `X-Forwarded-Host` 与
  `X-Forwarded-Proto`，因为端口可直连时任何人都能伪造这两个头。

## GitHub Actions Auto Publish

仓库包含：

- `.github/workflows/test.yml`: push / PR 时运行语法检查和测试。
- `.github/workflows/docker-publish.yml`: push 到 `main` 发布 `latest`，推送 `v*` tag 发布版本标签到 GitHub Container Registry（GHCR）。
- Docker 构建平台：`linux/amd64` 和 `linux/arm64`。
- 发布使用 GitHub Actions 内置的 `GITHUB_TOKEN`，不需要 Docker Hub secrets。
