import http from 'node:http';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { access, lstat, mkdir, readFile, readdir, realpath, stat, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import packageMeta from '../package.json' with { type: 'json' };
import { mapWithConcurrency, normalizePositiveInt } from './async-utils.js';
import {
  downloadDouyinViaExternalService,
  downloadMedia,
  extractAllUrls,
  fetchMediaResponse,
  resolveNote,
  sanitizeFileName,
} from './xhs.js';
import { buildExternalDouyinConfig, isExternalDouyinConfigured } from './douyin-external.js';
import { TelegramBotRunner, parseAllowedChatIds } from './telegram.js';
import { PersistentJobQueue } from './job-queue.js';
import { PersistentMediaLibraryStore } from './media-library-store.js';
import { MediaThumbnailService } from './media-thumbnails.js';
import { MediaLibraryBackupService } from './backup-service.js';
import { detectPlatform, normalizeSourceMetadata } from './platform-registry.js';
import { MaintenanceService } from './maintenance-service.js';
import {
  getAppConfigPath,
  getAppStatePath,
  getPublicConfig,
  loadAppState,
  loadAppConfig,
  mergeAppConfig,
  migrateLegacyAppFiles,
  migrateLegacyDownloadEntries,
  normalizeDeliveryMode,
  normalizeEnvBoolean,
  saveAppConfig,
  saveAppState,
} from './config.js';

const DEFAULT_ADMIN_HEADER_NAME = 'X-Admin-Token';
const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
const DEFAULT_RESOLVE_REQUEST_CONCURRENCY = 4;
const ADMIN_PATHS = new Set([
  '/api/config',
  '/api/telegram/status',
  '/api/diagnostics',
  '/api/jobs',
  '/api/library',
]);

const DEFAULT_STATIC_ROUTES = new Map([
  ['/', 'index.html'],
  ['/app.js', 'app.js'],
  ['/cookie-utils.js', 'cookie-utils.js'],
  ['/icon.svg', 'icon.svg'],
  ['/media-filenames.js', path.join(process.cwd(), 'src', 'shared', 'media-filenames.js')],
  ['/styles.css', 'styles.css'],
]);

function normalizeOrigin(value) {
  try {
    const url = new URL(value);
    url.pathname = '';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function normalizeUiLanguage(value) {
  return String(value || '').trim().toLowerCase() === 'en' ? 'en' : 'zh';
}

function contentTypeFromFileName(fileName) {
  if (fileName.endsWith('.html')) return 'text/html; charset=utf-8';
  if (fileName.endsWith('.css')) return 'text/css; charset=utf-8';
  if (fileName.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (fileName.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

function inferFileNameFromUrl(input, fallback = 'media') {
  try {
    const pathname = new URL(input).pathname;
    const candidate = pathname.split('/').pop();
    if (candidate) {
      return sanitizeFileName(decodeURIComponent(candidate), fallback);
    }
  } catch {
    return fallback;
  }

  return fallback;
}

function toAsciiHeaderFileName(fileName) {
  const ascii = sanitizeFileName(fileName, 'media')
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  return ascii || 'media';
}

function buildDisposition(fileName, inline) {
  const safe = sanitizeFileName(fileName, 'media');
  const asciiFallback = toAsciiHeaderFileName(safe);
  const encoded = encodeURIComponent(safe);
  return `${inline ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function contentTypeFromMediaFileName(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'application/octet-stream';
}

const TRANSPORT_INTERRUPTION_CODES = new Set([
  'ERR_STREAM_PREMATURE_CLOSE',
  'ECONNRESET',
  'EPIPE',
  'ERR_STREAM_DESTROYED',
]);

export function isTransportInterruption(error) {
  if (!error || typeof error !== 'object') {
    return false;
  }

  return TRANSPORT_INTERRUPTION_CODES.has(error.code)
    || (error instanceof Error && error.name === 'AbortError');
}

function normalizePathForComparison(value) {
  if (process.platform !== 'win32') {
    return path.resolve(value);
  }

  // fs.realpath can return extended-length paths (\\?\\C:\\...) on Windows,
  // while configured paths and paths reconstructed with path.resolve may not
  // carry that prefix. Normalize both forms before containment checks.
  let normalized = path.win32.resolve(String(value));
  if (/^\\\\\\?\\UNC\\/i.test(normalized)) {
    normalized = `\\\\${normalized.slice(8)}`;
  } else {
    normalized = normalized.replace(/^\\\\\\?\\/, '');
  }
  return normalized.toLowerCase();
}

function isPathInside(candidate, root) {
  if (!candidate || !root) {
    return false;
  }

  if (process.platform === 'win32') {
    const normalizedRoot = normalizePathForComparison(root);
    const normalizedCandidate = normalizePathForComparison(candidate);
    const relative = path.win32.relative(normalizedRoot, normalizedCandidate);
    return relative === '' || (relative && relative !== '..'
      && !relative.startsWith(`..\\`) && !path.win32.isAbsolute(relative));
  }

  const relative = path.relative(root, candidate);
  return relative === '' || (relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const declaredLength = Number(request.headers['content-length'] || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BODY_BYTES) {
      const error = new Error('Request body too large');
      error.statusCode = 413;
      request.resume();
      reject(error);
      return;
    }

    // Buffered as bytes, not appended as strings: a multi-byte character split
    // across two chunks would otherwise decode into replacement characters.
    const chunks = [];
    let size = 0;
    let settled = false;

    request.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_REQUEST_BODY_BYTES) {
        settled = true;
        chunks.length = 0;
        const error = new Error('Request body too large');
        error.statusCode = 413;
        reject(error);
        // Drain the remainder so the server can return a proper 413 response
        // instead of resetting the connection while parsing the request.
        request.resume();
        return;
      }

      chunks.push(chunk);
    });

    request.on('end', () => {
      if (settled) return;
      settled = true;
      if (!size) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Request body must be valid JSON'));
      }
    });

    request.on('error', (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

function getRequestOrigin(request, fallbackPort) {
  const protocol = request.headers['x-forwarded-proto']
    || (request.socket.encrypted ? 'https' : 'http');
  const host = request.headers['x-forwarded-host'] || request.headers.host || `127.0.0.1:${fallbackPort}`;
  return `${protocol}://${host}`.replace(/\/$/, '');
}

// Deliberately ignores X-Forwarded-*: on a directly reachable port those are
// attacker-controlled, and letting them define "same origin" hands out
// Access-Control-Allow-Origin to any site that asks for it. Deployments behind
// a TLS-terminating proxy list their public origin in CORS_ALLOWED_ORIGINS.
function getObservedOrigin(request, fallbackPort) {
  const protocol = request.socket.encrypted ? 'https' : 'http';
  const host = request.headers.host || `127.0.0.1:${fallbackPort}`;
  return `${protocol}://${host}`.replace(/\/$/, '');
}

async function probeJsonEndpoint(url) {
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(1500),
    });
    const text = await response.text();

    return {
      ok: response.ok,
      status: response.status,
      detail: text.slice(0, 160),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      detail: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

function buildDiagnosticsHints(context, language = 'zh') {
  const hints = [];
  const isEnglish = language === 'en';

  if (context.telegram.enabled && !context.telegram.runtimeEnabled) {
    hints.push(
      isEnglish
        ? 'Telegram is enabled in config, but the runtime is not running. This is usually caused by a missing bot token or a config change that has not been applied yet.'
        : 'Telegram 在配置里已启用，但运行态没有拉起。通常是 Bot Token 缺失或保存后尚未生效。',
    );
  }

  if (!context.telegram.botTokenSet) {
    hints.push(
      isEnglish
        ? 'No Telegram bot token is currently saved. Finish the setup in the Telegram tab before testing the bot workflow.'
        : '当前没有保存 Telegram Bot Token，Telegram 标签页里的“图形化 Bot 配置”还需要补全。',
    );
  }

  if (!context.telegram.allowedChatIdsConfigured) {
    hints.push(
      isEnglish
        ? 'Telegram has no Chat ID allowlist. The bot is disabled until at least one trusted Chat ID is configured.'
        : 'Telegram 尚未配置 Chat ID 白名单。至少添加一个可信 Chat ID 后，机器人才能启动。',
    );
  }

  if (!context.douyin.externalConfigured) {
    hints.push(
      isEnglish
        ? 'Douyin server-side downloads can use the bundled or external jiji262/douyin-downloader REST service. In Docker, keep DOUYIN_INTERNAL_DOWNLOADER_ENABLED=true or set DOUYIN_DOWNLOADER_BASE_URL manually.'
        : '抖音服务端下载可以复用镜像内置或外部 jiji262/douyin-downloader REST 服务。Docker 中保持 DOUYIN_INTERNAL_DOWNLOADER_ENABLED=true，或手动设置 DOUYIN_DOWNLOADER_BASE_URL。',
    );
  } else if (!context.checks.douyinDownloaderHealth.ok) {
    hints.push(
      isEnglish
        ? 'The Douyin downloader REST health check failed. If using Docker bundled mode, check container logs for the internal downloader; if using external mode, start it with `python run.py --serve --serve-port 8000`.'
        : '抖音下载器 REST 健康检查失败。如果使用 Docker 内置模式，请查看容器日志；如果使用外部模式，请用 `python run.py --serve --serve-port 8000` 启动外部服务。',
    );
  }

  return hints;
}

function buildTelegramRuntimeConfig(config, env) {
  const saved = config?.telegram || {};
  const hasSavedToken = Boolean(saved.botToken);
  const token = hasSavedToken ? saved.botToken : (env.TELEGRAM_BOT_TOKEN || '').trim();
  const envEnabled = normalizeEnvBoolean(env.TELEGRAM_ENABLED, true);

  if (!envEnabled || !token) {
    return null;
  }

  const deliveryMode = hasSavedToken
    ? normalizeDeliveryMode(saved.deliveryMode)
    : normalizeDeliveryMode(env.TELEGRAM_DELIVERY_MODE);
  const allowedChatIds = hasSavedToken
    ? parseAllowedChatIds(saved.allowedChatIds)
    : parseAllowedChatIds(env.TELEGRAM_ALLOWED_CHAT_IDS);
  const targetChatId = String(
    (hasSavedToken ? saved.targetChatId : env.TELEGRAM_TARGET_CHAT_ID) || '',
  ).trim();
  const enabled = hasSavedToken ? saved.enabled : true;

  // A bot without an explicit allowlist is effectively public. Keep it stopped
  // until the owner configures at least one trusted Telegram chat ID.
  if (!enabled || allowedChatIds.size === 0) {
    return null;
  }

  return {
    token,
    allowedChatIds,
    deliveryMode,
    targetChatId,
  };
}

export function buildServerOptions(options = {}) {
  const env = options.env || process.env;
  const downloadDir = path.resolve(options.downloadDir || env.DOWNLOAD_DIR || path.join(process.cwd(), 'data'));
  const appConfigPath = path.resolve(options.appConfigPath || getAppConfigPath(env, downloadDir));
  const appStatePath = path.resolve(options.appStatePath || getAppStatePath(env, downloadDir, appConfigPath));
  const adminToken = typeof options.adminToken === 'string'
    ? options.adminToken.trim()
    : String(env.REDNOTE_ADMIN_TOKEN || '').trim();
  const corsAllowedOrigins = Array.isArray(options.corsAllowedOrigins)
    ? options.corsAllowedOrigins
    : String(env.CORS_ALLOWED_ORIGINS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);

  return {
    env,
    port: options.port ?? Number.parseInt(env.PORT || '3000', 10),
    host: options.host || env.HOST || '127.0.0.1',
    appVersion: options.appVersion || packageMeta.version,
    downloadDir,
    appConfigPath,
    appStatePath,
    publicDir: path.resolve(options.publicDir || path.join(process.cwd(), 'public')),
    adminToken,
    adminHeaderName: options.adminHeaderName || DEFAULT_ADMIN_HEADER_NAME,
    corsAllowedOrigins: new Set(corsAllowedOrigins.map(normalizeOrigin).filter(Boolean)),
    batchResolveConcurrency: normalizePositiveInt(options.batchResolveConcurrency ?? env.BATCH_RESOLVE_CONCURRENCY, 3),
    mediaDownloadConcurrency: normalizePositiveInt(options.mediaDownloadConcurrency ?? env.MEDIA_DOWNLOAD_CONCURRENCY, 3),
    resolveRequestConcurrency: normalizePositiveInt(options.resolveRequestConcurrency ?? env.RESOLVE_REQUEST_CONCURRENCY, DEFAULT_RESOLVE_REQUEST_CONCURRENCY),
    jobStorePath: path.resolve(options.jobStorePath || env.JOB_STORE_PATH || path.join(path.dirname(appConfigPath), 'jobs.json')),
    mediaLibraryStorePath: path.resolve(options.mediaLibraryStorePath || env.MEDIA_LIBRARY_STORE_PATH || path.join(path.dirname(appConfigPath), 'media-library.json')),
    mediaThumbnailDir: path.resolve(options.mediaThumbnailDir || env.MEDIA_THUMBNAIL_DIR || path.join(path.dirname(appConfigPath), 'media-thumbnails')),
    backupDir: path.resolve(options.backupDir || env.BACKUP_DIR || path.join(path.dirname(appConfigPath), 'backups')),
    maintenanceIntervalMs: normalizePositiveInt(options.maintenanceIntervalMs ?? env.MAINTENANCE_INTERVAL_MS, 24 * 60 * 60 * 1000),
    thumbnailCacheTtlMs: normalizePositiveInt(options.thumbnailCacheTtlMs ?? env.THUMBNAIL_CACHE_TTL_MS, 30 * 24 * 60 * 60 * 1000),
    temporaryFileTtlMs: normalizePositiveInt(options.temporaryFileTtlMs ?? env.TEMPORARY_FILE_TTL_MS, 60 * 60 * 1000),
    ffmpegPath: options.ffmpegPath || env.FFMPEG_PATH || 'ffmpeg',
    jobQueueConcurrency: normalizePositiveInt(options.jobQueueConcurrency ?? env.JOB_QUEUE_CONCURRENCY, 2),
    jobHistoryLimit: normalizePositiveInt(options.jobHistoryLimit ?? env.JOB_HISTORY_LIMIT, 500),
    maxMediaFileBytes: normalizePositiveInt(options.maxMediaFileBytes ?? env.MAX_MEDIA_FILE_BYTES, 1024 * 1024 * 1024),
    douyinDownloaderOutputDir: buildExternalDouyinConfig(env).outputDir,
    staticRoutes: options.staticRoutes || DEFAULT_STATIC_ROUTES,
    log: options.log || console,
    skipMigrations: Boolean(options.skipMigrations),
    dependencies: {
      downloadMedia,
      downloadDouyinViaExternalService,
      extractAllUrls,
      fetchMediaResponse,
      resolveNote,
      TelegramBotRunner,
      ...options.dependencies,
    },
  };
}

export async function createRednoteApp(options = {}) {
  const settings = buildServerOptions(options);
  const {
    downloadMedia: downloadMediaImpl,
    downloadDouyinViaExternalService: downloadDouyinViaExternalServiceImpl,
    extractAllUrls: extractAllUrlsImpl,
    fetchMediaResponse: fetchMediaResponseImpl,
    resolveNote: resolveNoteImpl,
    TelegramBotRunner: TelegramBotRunnerImpl,
  } = settings.dependencies;
  const legacyMigration = settings.skipMigrations
    ? { config: false, state: false }
    : await migrateLegacyAppFiles({
      downloadDir: settings.downloadDir,
      configPath: settings.appConfigPath,
      statePath: settings.appStatePath,
    });
  const migratedLegacyDownloads = settings.skipMigrations
    ? []
    : await migrateLegacyDownloadEntries(settings.downloadDir);

  let appConfig = await loadAppConfig(settings.appConfigPath);
  let appState = await loadAppState(settings.appStatePath);
  let telegramBot = null;
  let telegramRuntimeConfig = null;
  let activeResolveRequests = 0;

  function buildCorsHeaders(request) {
    const origin = normalizeOrigin(request?.headers.origin || '');
    if (!origin) {
      return {};
    }

    const requestOrigin = normalizeOrigin(getObservedOrigin(request, settings.port));
    if (origin !== requestOrigin && !settings.corsAllowedOrigins.has(origin)) {
      return {};
    }

    return {
      'Access-Control-Allow-Headers': `Content-Type, ${settings.adminHeaderName}`,
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
    };
  }

  function sendJson(...args) {
    let request = null;
    let response;
    let statusCode;
    let payload;
    let extraHeaders = {};

    if (args.length >= 4) {
      [request, response, statusCode, payload, extraHeaders = {}] = args;
    } else {
      [response, statusCode, payload, extraHeaders = {}] = args;
    }

    response.writeHead(statusCode, {
      ...buildCorsHeaders(request),
      ...extraHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    });
    response.end(JSON.stringify(payload, null, 2));
  }

  function isAdminPath(pathname) {
    return ADMIN_PATHS.has(pathname) || pathname.startsWith('/api/jobs/') || pathname.startsWith('/api/library/') || pathname === '/api/backups' || pathname.startsWith('/api/backups/') || pathname === '/api/maintenance/run';
  }

  function isAdminAuthorized(request) {
    // Fail closed: an unset admin token must never disable authentication.
    if (!settings.adminToken) {
      return false;
    }

    const headerName = String(settings.adminHeaderName || DEFAULT_ADMIN_HEADER_NAME).toLowerCase();
    const provided = request.headers[headerName];

    if (Array.isArray(provided)) {
      return provided.some((value) => matchesAdminToken(value));
    }

    return matchesAdminToken(provided);
  }

  function matchesAdminToken(value) {
    if (typeof value !== 'string') {
      return false;
    }

    // Compare in constant time so a wrong token leaks nothing about how much of it matched.
    const provided = Buffer.from(value);
    const expected = Buffer.from(settings.adminToken);
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  }

  function sendAdminUnauthorized(request, response) {
    sendJson(request, response, 401, {
      ok: false,
      error: settings.adminToken
        ? `Admin token required. Send it in the ${settings.adminHeaderName} header.`
        : 'Admin access is not configured. Set REDNOTE_ADMIN_TOKEN in the server environment.',
    }, {
      'Cache-Control': 'no-store',
    });
  }

  async function persistTelegramOffset(offset) {
    if (!Number.isInteger(offset) || offset < 0 || offset === appState.telegram.updateOffset) {
      return;
    }

    appState = await saveAppState(settings.appStatePath, {
      ...appState,
      telegram: {
        ...appState.telegram,
        updateOffset: offset,
      },
    });
  }

  async function persistLastPublication(record) {
    appState = await saveAppState(settings.appStatePath, {
      ...appState,
      telegram: {
        ...appState.telegram,
        lastPublication: record,
      },
    });
  }

  async function persistPublishedNoteIds(noteIds) {
    appState = await saveAppState(settings.appStatePath, {
      ...appState,
      telegram: {
        ...appState.telegram,
        publishedNoteIds: noteIds,
      },
    });
  }

  async function applyTelegramRuntime() {
    const nextRuntime = buildTelegramRuntimeConfig(appConfig, settings.env);

    if (telegramBot) {
      await telegramBot.stop();
      telegramBot = null;
    }

    telegramRuntimeConfig = nextRuntime;

    if (nextRuntime) {
      telegramBot = new TelegramBotRunnerImpl({
        ...nextRuntime,
        initialOffset: appState.telegram.updateOffset,
        onOffsetChange: persistTelegramOffset,
        initialPublishedNoteIds: appState.telegram.publishedNoteIds,
        onPublishedNoteIdsChange: persistPublishedNoteIds,
        initialLastPublication: appState.telegram.lastPublication,
        onLastPublicationChange: persistLastPublication,
      });
      void telegramBot.start();
    }
  }

  function isDouyinInput(input) {
    try {
      return detectPlatform(extractAllUrlsImpl(input)[0]) === 'douyin';
    } catch {
      return false;
    }
  }

  function normalizeCookieValue(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function selectRequestCookie(input, body) {
    const legacyCookie = normalizeCookieValue(body.cookie);
    if (isDouyinInput(input)) {
      return normalizeCookieValue(body.douyinCookie)
        || legacyCookie
        || normalizeCookieValue(settings.env.DOUYIN_COOKIE);
    }

    return normalizeCookieValue(body.xhsCookie)
      || legacyCookie
      || normalizeCookieValue(settings.env.XHS_COOKIE);
  }

  function buildExternalDouyinDownloadNote(input, downloaded) {
    return downloaded.note || {
      resolvedUrl: input,
      noteId: downloaded.external?.jobId || 'douyin',
      title: 'Douyin external download',
      description: '',
      type: 'video',
      author: {
        nickname: '',
        userId: '',
      },
      media: downloaded.files || [],
      warnings: [
        'Douyin media was downloaded by the external downloader; preview URLs are not returned by its REST API.',
      ],
    };
  }

  function getAllowedLocalMediaRoots() {
    return [
      settings.downloadDir,
      settings.douyinDownloaderOutputDir,
    ].filter(Boolean).map((value) => path.resolve(value));
  }

  async function resolveAllowedLocalMediaPath(inputPath) {
    const requestedPath = path.resolve(String(inputPath || ''));
    const canonicalTargetPath = await realpath(requestedPath);
    const canonicalRoots = await Promise.all(
      getAllowedLocalMediaRoots().map(async (root) => {
        try {
          return await realpath(root);
        } catch {
          return null;
        }
      }),
    );
    const allowed = canonicalRoots.some((root) => root && isPathInside(canonicalTargetPath, root));

    if (!allowed) {
      throw new Error(`Unsupported local media path: ${requestedPath}`);
    }

    const fileStat = await stat(canonicalTargetPath);
    if (!fileStat.isFile()) {
      throw new Error(`Local media path is not a file: ${requestedPath}`);
    }

    return {
      // Stream the canonical path that was checked, not the user-supplied
      // symlink path, so a later symlink swap cannot escape the allowed roots.
      targetPath: canonicalTargetPath,
      fileStat,
    };
  }

  async function resolveInputResult(resolvedInput, body, download) {
    const externalDouyinConfig = buildExternalDouyinConfig(settings.env);
    const useExternalDouyinDownload = isDouyinInput(resolvedInput)
      && isExternalDouyinConfigured(externalDouyinConfig);
    const cookie = selectRequestCookie(resolvedInput, body);

    if (useExternalDouyinDownload && download) {
      const downloaded = await downloadDouyinViaExternalServiceImpl({
        input: resolvedInput,
        config: externalDouyinConfig,
        cookie,
      });

      return {
        input: resolvedInput,
        ok: true,
        note: buildExternalDouyinDownloadNote(resolvedInput, downloaded),
        download: {
          outputDir: downloaded.outputDir,
          external: downloaded.external,
        },
      };
    }

    const note = await resolveNoteImpl(resolvedInput, {
      cookie,
    });

    if (!download) {
      return {
        input: resolvedInput,
        ok: true,
        note,
      };
    }

    const downloaded = await downloadMediaImpl(
      note.media,
      note.title,
      note.noteId,
      settings.downloadDir,
      {
        cookie,
        noteDescription: note.description,
        concurrency: settings.mediaDownloadConcurrency,
        maxBytes: settings.maxMediaFileBytes,
      },
    );

    return {
      input: resolvedInput,
      ok: true,
      note: {
        ...note,
        media: downloaded.files,
      },
      download: {
        outputDir: downloaded.outputDir,
        external: downloaded.external,
      },
    };
  }

  const mediaLibraryStore = new PersistentMediaLibraryStore(settings.mediaLibraryStorePath);
  const backupService = options.backupService || new MediaLibraryBackupService({
    directory: settings.backupDir,
    store: mediaLibraryStore,
    appVersion: settings.appVersion,
    maxBackups: settings.env.BACKUP_MAX_COUNT || 20,
  });
  const mediaThumbnailService = options.mediaThumbnailService || new MediaThumbnailService({
    directory: settings.mediaThumbnailDir,
    ffmpegPath: settings.ffmpegPath,
  });

  const maintenanceService = options.maintenanceService || new MaintenanceService({
    thumbnailDirectory: settings.mediaThumbnailDir,
    intervalMs: settings.maintenanceIntervalMs,
    cacheTtlMs: settings.thumbnailCacheTtlMs,
    tempTtlMs: settings.temporaryFileTtlMs,
    integrityCheck: checkMediaLibraryIntegrity,
    onError(error) { settings.log.error('[maintenance] scheduled maintenance failed', error); },
  });

  const jobQueue = new PersistentJobQueue({
    filePath: settings.jobStorePath,
    concurrency: settings.jobQueueConcurrency,
    maxJobs: settings.jobHistoryLimit,
    processor: async (payload) => {
      const inputs = extractAllUrlsImpl(payload.input);
      if (inputs.length !== 1) {
        throw new Error('Each queued job must contain exactly one supported media URL.');
      }
      return resolveInputResult(inputs[0], {}, payload.download !== false);
    },
    onError(error, job) {
      settings.log.error(`[jobs] job ${job.id} failed`, error);
    },
  });

  async function handleJobCreate(request, response) {
    const body = await readJsonBody(request);
    const input = typeof body?.input === 'string' ? body.input.trim() : '';
    if (!input) {
      sendJson(request, response, 400, {
        ok: false,
        error: 'Missing required `input` string.',
      });
      return;
    }
    if (input.length > 10000) {
      sendJson(request, response, 413, {
        ok: false,
        error: 'Job input exceeds the 10000 character limit.',
      });
      return;
    }
    if (extractAllUrlsImpl(input).length !== 1) {
      sendJson(request, response, 400, {
        ok: false,
        error: 'Each job must contain exactly one supported media URL.',
      });
      return;
    }

    const job = await jobQueue.enqueue({
      input,
      download: body?.download !== false,
    });
    sendJson(request, response, 202, {
      ok: true,
      job,
    }, {
      Location: `/api/jobs/${job.id}`,
      'Cache-Control': 'no-store',
    });
  }

  const MEDIA_LIBRARY_EXTENSIONS = new Set([
    '.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi',
    '.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.heic',
  ]);

  function getMediaLibraryRoots() {
    return [
      { id: 'downloads', label: 'Downloads', path: settings.downloadDir },
      { id: 'douyin', label: 'Douyin', path: settings.douyinDownloaderOutputDir },
    ].filter((root, index, roots) => root.path
      && roots.findIndex((entry) => path.resolve(entry.path) === path.resolve(root.path)) === index);
  }

  async function checkMediaLibraryIntegrity() {
    const snapshot = mediaLibraryStore.snapshot();
    const roots = new Map(getMediaLibraryRoots().map((root) => [root.id, root]));
    const canonicalRoots = new Map();
    for (const [id, root] of roots) {
      try { canonicalRoots.set(id, await realpath(root.path)); } catch { /* unavailable roots are not treated as deleted files */ }
    }
    let checked = 0;
    let stale = 0;
    for (const indexed of snapshot.files) {
      const root = canonicalRoots.get(indexed.root);
      if (!root || !indexed.relativePath || path.isAbsolute(indexed.relativePath)) continue;
      checked += 1;
      try {
        const candidate = path.resolve(root, indexed.relativePath);
        if (!isPathInside(candidate, root)) { stale += 1; continue; }
        const [canonicalTarget, fileInfo] = await Promise.all([realpath(candidate), lstat(candidate)]);
        if (!isPathInside(canonicalTarget, root) || !fileInfo.isFile() || fileInfo.isSymbolicLink()
          || fileInfo.size !== indexed.size || fileInfo.mtime.toISOString() !== indexed.modifiedAt) stale += 1;
      } catch {
        stale += 1;
      }
    }
    if (stale > 0) {
      await mediaLibraryStore.invalidateIndex();
      settings.log.warn(`[maintenance] media library integrity check found ${stale} stale entries; index marked for refresh`);
    }
    return { checked, stale, indexInvalidated: stale > 0, unavailableRoots: [...roots.keys()].filter((id) => !canonicalRoots.has(id)) };
  }

  async function hashMediaFile(filePath) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
    return hash.digest('hex');
  }

  async function scanMediaLibrary() {
    const roots = getMediaLibraryRoots();
    const jobs = jobQueue.list({ limit: settings.jobHistoryLimit });
    // Resolve persisted job output roots once. On Windows, fs.realpath may
    // canonicalize drive/path casing differently from the configured path;
    // comparing the canonical scanned path to the raw configured path can
    // otherwise lose source attribution for every file in that job.
    const jobOutputRoots = (await Promise.all(jobs.map(async (job) => {
      const outputDir = job.result?.download?.outputDir;
      if (!outputDir) return null;
      try {
        return { job, path: await realpath(outputDir) };
      } catch {
        return null;
      }
    }))).filter(Boolean);
    const previousFiles = new Map(mediaLibraryStore.snapshot().files.map((file) => [file.id, file]));
    const files = [];
    const seenPaths = new Set();
    const skippedRoots = [];
    let scannedFiles = 0;

    for (const root of roots) {
      let canonicalRoot;
      try {
        canonicalRoot = await realpath(root.path);
      } catch {
        skippedRoots.push(root.id);
        continue;
      }

      const pending = [{ directory: canonicalRoot, relative: '', depth: 0 }];
      while (pending.length && files.length < 5000 && scannedFiles < 20000) {
        const current = pending.pop();
        let entries;
        try {
          entries = await readdir(current.directory, { withFileTypes: true });
        } catch {
          continue;
        }

        for (const entry of entries) {
          if (!entry.name || entry.name.startsWith('.')) continue;
          // Persist paths with POSIX separators so IDs and API paths are
          // stable across Windows, Linux, and Docker deployments.
          const relativePath = path.join(current.relative, entry.name).split(path.sep).join('/');
          const absolutePath = path.join(current.directory, entry.name);
          if (entry.isDirectory()) {
            if (current.depth < 6) pending.push({
              directory: absolutePath,
              relative: relativePath,
              depth: current.depth + 1,
            });
            continue;
          }
          if (!entry.isFile()) continue;
          scannedFiles += 1;
          const extension = path.extname(entry.name).toLowerCase();
          if (!MEDIA_LIBRARY_EXTENSIONS.has(extension) || seenPaths.has(absolutePath)) continue;
          seenPaths.add(absolutePath);
          const mediaType = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.heic'].includes(extension)
            ? 'image'
            : 'video';
          try {
            const fileStat = await lstat(absolutePath);
            if (!fileStat.isFile() || fileStat.isSymbolicLink()) continue;
            const modifiedAt = fileStat.mtime.toISOString();
            const id = `${root.id}:${relativePath}`;
            const previous = previousFiles.get(id);
            let sha256 = null;
            if (fileStat.size <= 256 * 1024 * 1024) {
              sha256 = previous && previous.size === fileStat.size && previous.modifiedAt === modifiedAt
                ? previous.sha256 || null
                : await hashMediaFile(absolutePath);
            }
            const matchingJob = jobOutputRoots.find((entry) => (
              isPathInside(absolutePath, entry.path)
            ))?.job;
            const sourceUrl = matchingJob?.payload?.input || null;
            const sourceMetadata = normalizeSourceMetadata({
              input: sourceUrl || '',
              note: matchingJob?.result?.note,
              fallbackPlatform: root.id === 'douyin' ? 'douyin' : 'unknown',
            });
            const author = sourceMetadata.author.nickname || sourceMetadata.author.name;
            const platform = sourceMetadata.platform;
            files.push({
              id,
              root: root.id,
              rootLabel: root.label,
              relativePath,
              name: entry.name,
              extension,
              type: mediaType,
              platform,
              author,
              size: fileStat.size,
              modifiedAt,
              sha256,
              jobId: matchingJob?.id || null,
              sourceUrl,
            });
          } catch {
            // A file can disappear between directory enumeration and stat.
          }
        }
      }
    }

    const duplicateGroups = new Map();
    for (const file of files) {
      if (!file.sha256) continue;
      const group = duplicateGroups.get(file.sha256) || [];
      group.push(file);
      duplicateGroups.set(file.sha256, group);
    }
    for (const group of duplicateGroups.values()) {
      if (group.length < 2) continue;
      for (const file of group) {
        file.duplicateCount = group.length;
        file.duplicateGroup = file.sha256.slice(0, 12);
      }
    }

    files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    return {
      files,
      stats: {
        total: files.length,
        duplicateGroups: [...duplicateGroups.values()].filter((group) => group.length > 1).length,
        duplicateFiles: files.filter((file) => file.duplicateCount > 1).length,
        images: files.filter((file) => file.type === 'image').length,
        videos: files.filter((file) => file.type === 'video').length,
        scannedRoots: roots.length - skippedRoots.length,
        skippedRoots,
        truncated: files.length >= 5000 || scannedFiles >= 20000,
      },
    };
  }

  async function listMediaLibrary(url) {
    await mediaLibraryStore.load();
    let snapshot = mediaLibraryStore.snapshot();
    const forceRefresh = url.searchParams.get('refresh') === '1';
    if (!snapshot.indexedAt || forceRefresh) {
      const scanned = await scanMediaLibrary();
      await mediaLibraryStore.replaceIndex(scanned.files, scanned.stats);
      snapshot = mediaLibraryStore.snapshot();
    }

    const roots = new Map(getMediaLibraryRoots().map((root) => [root.id, root]));
    const files = [];
    for (const indexed of snapshot.files) {
      const root = roots.get(indexed.root);
      if (!root || !indexed.relativePath || path.isAbsolute(indexed.relativePath)) continue;
      try {
        const canonicalRoot = await realpath(root.path);
        const candidate = path.resolve(canonicalRoot, indexed.relativePath);
        if (!isPathInside(candidate, canonicalRoot)) continue;
        const [canonicalTarget, fileStat] = await Promise.all([realpath(candidate), lstat(candidate)]);
        if (!isPathInside(canonicalTarget, canonicalRoot) || !fileStat.isFile() || fileStat.isSymbolicLink()) continue;
        if (fileStat.size !== indexed.size || fileStat.mtime.toISOString() !== indexed.modifiedAt) continue;
        const metadata = mediaLibraryStore.getItem(indexed.id);
        files.push({
          ...indexed,
          favorite: Boolean(metadata.favorite),
          collectionIds: metadata.collectionIds || [],
          url: `/api/media?${new URLSearchParams({ path: canonicalTarget, filename: indexed.name, inline: '1' })}`,
          downloadUrl: `/api/media?${new URLSearchParams({ path: canonicalTarget, filename: indexed.name })}`,
        });
      } catch {
        // Remove stale/unavailable entries from the response; refresh will rebuild the index.
      }
    }

    const query = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 200);
    const type = url.searchParams.get('type') || '';
    const platform = url.searchParams.get('platform') || '';
    const after = url.searchParams.get('after') || '';
    const before = url.searchParams.get('before') || '';
    const afterTime = after ? Date.parse(`${after}T00:00:00.000Z`) : null;
    const beforeTime = before ? Date.parse(`${before}T23:59:59.999Z`) : null;
    const collection = url.searchParams.get('collection') || '';
    const favoritesOnly = url.searchParams.get('favorites') === '1';
    const duplicatesOnly = url.searchParams.get('duplicates') === '1';
    const filtered = files.filter((file) => {
      const modifiedTime = Date.parse(file.modifiedAt);
      if (type && file.type !== type) return false;
      if (platform && file.platform !== platform) return false;
      if (afterTime !== null && Number.isFinite(afterTime) && modifiedTime < afterTime) return false;
      if (beforeTime !== null && Number.isFinite(beforeTime) && modifiedTime > beforeTime) return false;
      if (favoritesOnly && !file.favorite) return false;
      if (duplicatesOnly && !(file.duplicateCount > 1)) return false;
      if (collection && !file.collectionIds.includes(collection)) return false;
      if (query && ![file.relativePath, file.author, file.sourceUrl, file.platform].some((value) => String(value || '').toLowerCase().includes(query))) return false;
      return true;
    });
    const sort = ['modifiedAt', 'name', 'size'].includes(url.searchParams.get('sort'))
      ? url.searchParams.get('sort')
      : 'modifiedAt';
    const order = url.searchParams.get('order') === 'asc' ? 'asc' : 'desc';
    filtered.sort((left, right) => {
      const a = sort === 'name' ? left.name.toLocaleLowerCase() : sort === 'size' ? left.size : left.modifiedAt;
      const b = sort === 'name' ? right.name.toLocaleLowerCase() : sort === 'size' ? right.size : right.modifiedAt;
      const comparison = typeof a === 'number' ? a - b : String(a).localeCompare(String(b));
      return order === 'asc' ? comparison : -comparison;
    });
    const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '48', 10) || 48));
    const offset = Math.max(0, Math.min(1000000, Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0));
    return {
      ok: true,
      files: filtered.slice(offset, offset + limit).map((file) => ({
        ...file,
        thumbnailUrl: file.type === 'video'
          ? `/api/library/thumbnail?${new URLSearchParams({ id: file.id, v: file.modifiedAt })}`
          : null,
      })),
      pagination: {
        limit,
        offset,
        total: filtered.length,
        hasMore: offset + limit < filtered.length,
      },
      stats: {
        total: filtered.length,
        images: filtered.filter((file) => file.type === 'image').length,
        videos: filtered.filter((file) => file.type === 'video').length,
        indexedTotal: snapshot.files.length,
        duplicateGroups: snapshot.scanStats?.duplicateGroups || 0,
        duplicateFiles: snapshot.scanStats?.duplicateFiles || 0,
        indexedAt: snapshot.indexedAt,
        scannedRoots: snapshot.scanStats?.scannedRoots || 0,
        skippedRoots: snapshot.scanStats?.skippedRoots || [],
        truncated: Boolean(snapshot.scanStats?.truncated),
      },
      collections: snapshot.collections,
    };
  }

  async function handleMediaLibraryThumbnail(request, response, url) {
    const itemId = url.searchParams.get('id') || '';
    if (!itemId || itemId.length > 2000) {
      sendJson(request, response, 400, { ok: false, error: 'A valid media item ID is required.' });
      return;
    }
    const indexed = mediaLibraryStore.snapshot().files.find((file) => file.id === itemId);
    if (!indexed || indexed.type !== 'video') {
      sendJson(request, response, 404, { ok: false, error: 'Video not found in the media library.' });
      return;
    }
    const root = getMediaLibraryRoots().find((entry) => entry.id === indexed.root);
    if (!root || !indexed.relativePath || path.isAbsolute(indexed.relativePath)) {
      sendJson(request, response, 404, { ok: false, error: 'Media source is unavailable.' });
      return;
    }
    const canonicalRoot = await realpath(root.path);
    const candidate = path.resolve(canonicalRoot, indexed.relativePath);
    if (!isPathInside(candidate, canonicalRoot)) {
      sendJson(request, response, 400, { ok: false, error: 'Media path is outside the configured root.' });
      return;
    }
    const [canonicalTarget, fileStat] = await Promise.all([realpath(candidate), lstat(candidate)]);
    if (!isPathInside(canonicalTarget, canonicalRoot)
      || !fileStat.isFile()
      || fileStat.isSymbolicLink()
      || fileStat.size !== indexed.size
      || fileStat.mtime.toISOString() !== indexed.modifiedAt) {
      sendJson(request, response, 404, { ok: false, error: 'Media source changed. Refresh the library.' });
      return;
    }
    let thumbnailPath;
    try {
      thumbnailPath = await mediaThumbnailService.getVideoThumbnail({
        sourcePath: canonicalTarget,
        size: fileStat.size,
        modifiedAt: fileStat.mtime.toISOString(),
      });
    } catch (error) {
      settings.log.warn(`[media-library] thumbnail generation failed for ${itemId}: ${error.message}`);
      sendJson(request, response, 503, { ok: false, error: 'Video thumbnail is unavailable. Check that FFmpeg is installed and the file is supported.' });
      return;
    }
    const thumbnailStat = await stat(thumbnailPath);
    response.writeHead(200, {
      'Cache-Control': 'private, max-age=86400, immutable',
      'Content-Length': String(thumbnailStat.size),
      'Content-Type': 'image/jpeg',
      'X-Content-Type-Options': 'nosniff',
    });
    await pipeline(createReadStream(thumbnailPath), response);
  }

  async function handleMediaLibraryBulkAction(request, response) {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || !Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 100
      || body.ids.some((id) => typeof id !== 'string')) {
      sendJson(request, response, 400, { ok: false, error: 'Provide between 1 and 100 media item IDs.' });
      return;
    }
    const ids = [...new Set(body.ids)];
    if (ids.length !== body.ids.length) {
      sendJson(request, response, 400, { ok: false, error: 'Duplicate media item IDs are not allowed.' });
      return;
    }
    const snapshot = mediaLibraryStore.snapshot();
    const indexed = ids.map((id) => snapshot.files.find((file) => file.id === id));
    if (indexed.some((file) => !file)) {
      sendJson(request, response, 404, { ok: false, error: 'One or more media items are no longer indexed. Refresh the library.' });
      return;
    }

    if (body.action === 'favorite') {
      if (typeof body.favorite !== 'boolean') {
        sendJson(request, response, 400, { ok: false, error: 'favorite must be a boolean.' });
        return;
      }
      for (const id of ids) await mediaLibraryStore.setItem(id, { favorite: body.favorite });
      sendJson(request, response, 200, { ok: true, updated: ids.length });
      return;
    }

    if (body.action === 'collection') {
      if (typeof body.collectionId !== 'string'
        || !mediaLibraryStore.listCollections().some((collection) => collection.id === body.collectionId)) {
        sendJson(request, response, 400, { ok: false, error: 'A valid collection ID is required.' });
        return;
      }
      for (const id of ids) {
        const current = mediaLibraryStore.getItem(id);
        await mediaLibraryStore.setItem(id, {
          collectionIds: [...new Set([...(current.collectionIds || []), body.collectionId])],
        });
      }
      sendJson(request, response, 200, { ok: true, updated: ids.length });
      return;
    }

    if (body.action === 'delete') {
      const targets = [];
      for (const file of indexed) {
        const root = getMediaLibraryRoots().find((entry) => entry.id === file.root);
        if (!root || !file.relativePath || path.isAbsolute(file.relativePath)) {
          sendJson(request, response, 400, { ok: false, error: 'A selected media path is invalid.' });
          return;
        }
        const canonicalRoot = await realpath(root.path);
        const candidate = path.resolve(canonicalRoot, file.relativePath);
        if (!isPathInside(candidate, canonicalRoot) || candidate === canonicalRoot) {
          sendJson(request, response, 400, { ok: false, error: 'A selected media path is outside its configured root.' });
          return;
        }
        const [canonicalTarget, fileStat] = await Promise.all([realpath(candidate), lstat(candidate)]);
        if (!isPathInside(canonicalTarget, canonicalRoot)
          || !fileStat.isFile()
          || fileStat.isSymbolicLink()
          || fileStat.size !== file.size
          || fileStat.mtime.toISOString() !== file.modifiedAt) {
          sendJson(request, response, 409, { ok: false, error: 'A selected media file changed. Refresh the library before deleting.' });
          return;
        }
        targets.push(candidate);
      }
      for (const target of targets) await unlink(target);
      await mediaLibraryStore.invalidateIndex();
      sendJson(request, response, 200, { ok: true, deleted: targets.length });
      return;
    }

    sendJson(request, response, 400, { ok: false, error: 'Unsupported bulk action.' });
  }

  async function handleMediaLibraryItemUpdate(request, response, itemId) {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(request, response, 400, { ok: false, error: 'A JSON object is required.' });
      return;
    }
    if (!itemId || itemId.length > 2000) {
      sendJson(request, response, 400, { ok: false, error: 'A valid media item ID is required.' });
      return;
    }
    const snapshot = mediaLibraryStore.snapshot();
    if (!snapshot.files.some((file) => file.id === itemId)) {
      sendJson(request, response, 404, { ok: false, error: 'Media item not found. Refresh the library index.' });
      return;
    }
    if (body?.favorite !== undefined && typeof body.favorite !== 'boolean') {
      sendJson(request, response, 400, { ok: false, error: 'favorite must be a boolean.' });
      return;
    }
    if (body?.collectionIds !== undefined && (!Array.isArray(body.collectionIds)
      || body.collectionIds.some((value) => typeof value !== 'string'))) {
      sendJson(request, response, 400, { ok: false, error: 'collectionIds must be an array of collection IDs.' });
      return;
    }
    const metadata = await mediaLibraryStore.setItem(itemId, body);
    sendJson(request, response, 200, { ok: true, metadata });
  }

  async function handleMediaLibraryCollectionCreate(request, response) {
    const body = await readJsonBody(request);
    try {
      const collection = await mediaLibraryStore.createCollection(body?.name);
      sendJson(request, response, 201, { ok: true, collection });
    } catch (error) {
      sendJson(request, response, 400, { ok: false, error: error.message });
    }
  }

  async function handleMediaLibraryCollectionDelete(request, response, collectionId) {
    if (!collectionId || collectionId.length > 100) {
      sendJson(request, response, 400, { ok: false, error: 'A valid collection ID is required.' });
      return;
    }
    await mediaLibraryStore.deleteCollection(collectionId);
    sendJson(request, response, 200, { ok: true });
  }

  async function deleteMediaLibraryFile(request, response) {
    const body = await readJsonBody(request);
    const rootId = typeof body?.root === 'string' ? body.root : '';
    const requestedPath = typeof body?.path === 'string' ? body.path : '';
    const relativePath = requestedPath.replace(/[\\/]+/g, path.sep);
    const portableRelativePath = relativePath.split(path.sep).join('/');
    const root = getMediaLibraryRoots().find((entry) => entry.id === rootId);
    if (!root || !requestedPath || requestedPath.length > 4096 || path.isAbsolute(relativePath)) {
      sendJson(request, response, 400, { ok: false, error: 'A valid library root and relative file path are required.' });
      return;
    }

    await mediaLibraryStore.load();
    const indexed = mediaLibraryStore.snapshot().files.find((file) => (
      file.root === rootId && file.relativePath === portableRelativePath
    ));
    if (!indexed) {
      sendJson(request, response, 404, { ok: false, error: 'Only files currently indexed in the media library can be deleted.' });
      return;
    }

    const canonicalRoot = await realpath(root.path);
    const candidate = path.resolve(canonicalRoot, relativePath);
    if (!isPathInside(candidate, canonicalRoot) || candidate === canonicalRoot) {
      sendJson(request, response, 400, { ok: false, error: 'The requested path is outside the media library.' });
      return;
    }

    const [canonicalTarget, targetStat] = await Promise.all([realpath(candidate), lstat(candidate)]);
    if (!isPathInside(canonicalTarget, canonicalRoot)
      || !targetStat.isFile()
      || targetStat.isSymbolicLink()
      || targetStat.size !== indexed.size
      || targetStat.mtime.toISOString() !== indexed.modifiedAt) {
      sendJson(request, response, 409, { ok: false, error: 'The selected media file changed. Refresh the library before deleting.' });
      return;
    }

    // Delete the canonical path that was validated, not the user-supplied path.
    await unlink(canonicalTarget);
    await mediaLibraryStore.invalidateIndex();
    sendJson(request, response, 200, { ok: true, deleted: portableRelativePath });
  }

  async function handleJobsList(request, response, url) {
    const status = url.searchParams.get('status') || undefined;
    const validStatuses = new Set(['queued', 'running', 'completed', 'failed', 'cancelled']);
    if (status && !validStatuses.has(status)) {
      sendJson(request, response, 400, {
        ok: false,
        error: 'Unsupported job status filter.',
      });
      return;
    }
    const limit = Number.parseInt(url.searchParams.get('limit') || '100', 10);
    sendJson(request, response, 200, {
      ok: true,
      jobs: jobQueue.list({ status, limit }),
      stats: jobQueue.getStats(),
    }, {
      'Cache-Control': 'no-store',
    });
  }

  async function handleJobItem(request, response, url) {
    const retryRequest = request.method === 'POST' && url.pathname.endsWith('/retry');
    const jobId = url.pathname.slice('/api/jobs/'.length, retryRequest ? -'/retry'.length : undefined);
    if (!jobId || jobId.includes('/')) {
      sendJson(request, response, 404, { ok: false, error: 'Job not found.' });
      return;
    }

    if (retryRequest) {
      const original = jobQueue.get(jobId);
      if (!original) {
        sendJson(request, response, 404, { ok: false, error: 'Job not found.' });
        return;
      }
      if (!['failed', 'cancelled'].includes(original.status)) {
        sendJson(request, response, 409, {
          ok: false,
          error: `Only failed or cancelled jobs can be retried (current status: ${original.status}).`,
        });
        return;
      }
      const job = await jobQueue.enqueue(original.payload);
      sendJson(request, response, 202, { ok: true, job }, {
        Location: `/api/jobs/${job.id}`,
        'Cache-Control': 'no-store',
      });
      return;
    }

    if (request.method === 'GET') {
      const job = jobQueue.get(jobId);
      sendJson(request, response, job ? 200 : 404, job
        ? { ok: true, job }
        : { ok: false, error: 'Job not found.' }, {
        'Cache-Control': 'no-store',
      });
      return;
    }

    if (request.method === 'DELETE') {
      const cancelled = await jobQueue.cancel(jobId);
      if (cancelled) {
        sendJson(request, response, 200, { ok: true, job: cancelled });
        return;
      }
      const existing = jobQueue.get(jobId);
      sendJson(request, response, existing ? 409 : 404, {
        ok: false,
        error: existing
          ? `Job cannot be cancelled while it is ${existing.status}.`
          : 'Job not found.',
        job: existing,
      });
    }
  }

  async function handleResolve(request, response, url) {
    if (activeResolveRequests >= settings.resolveRequestConcurrency) {
      sendJson(request, response, 429, {
        ok: false,
        error: 'Too many resolve requests are already running. Retry shortly.',
      }, {
        'Retry-After': '2',
      });
      return;
    }

    activeResolveRequests += 1;
    try {
      const queryInput = url.searchParams.get('input');
      const queryDownload = url.searchParams.get('download');
      const body = request.method === 'POST' ? await readJsonBody(request) : {};
      const input = body.input || queryInput;
      const download = body.download ?? queryDownload === 'true';

      if (!input || typeof input !== 'string') {
        sendJson(request, response, 400, {
          ok: false,
          error: 'Missing required `input` string. You can send a Xiaohongshu share text, an x.com/twitter.com URL, or the full share text.',
        });
        return;
      }

      const inputs = extractAllUrlsImpl(input);

      if (inputs.length > 1) {
        const results = await mapWithConcurrency(
          inputs,
          settings.batchResolveConcurrency,
          async (resolvedInput) => {
            try {
              return await resolveInputResult(resolvedInput, body, download);
            } catch (error) {
              return {
                input: resolvedInput,
                ok: false,
                error: error instanceof Error ? error.message : 'Unknown error',
              };
            }
          },
        );

        sendJson(request, response, 200, {
          ok: true,
          batch: true,
          results,
        });
        return;
      }

      const result = await resolveInputResult(input, body, download);
      sendJson(request, response, 200, {
        ok: true,
        note: result.note,
        download: result.download,
      });

    } finally {
      activeResolveRequests -= 1;
    }
  }

  async function handleStatic(response, pathname) {
    const fileRef = settings.staticRoutes.get(pathname);
    if (!fileRef) {
      return false;
    }

    const absolutePath = path.isAbsolute(fileRef)
      ? fileRef
      : path.join(settings.publicDir, fileRef);
    const content = await readFile(absolutePath);

    response.writeHead(200, {
      'Content-Type': contentTypeFromFileName(path.basename(absolutePath)),
    });
    response.end(content);
    return true;
  }

  async function handleMediaProxy(request, response, url) {
    const target = url.searchParams.get('url');
    const localPath = url.searchParams.get('path');
    const fallbackTargets = url.searchParams.getAll('fallback').filter(Boolean);
    const inline = url.searchParams.get('inline') === '1';
    const requestedName = url.searchParams.get('filename');

    if (localPath) {
      const { targetPath, fileStat } = await resolveAllowedLocalMediaPath(localPath);
      const fileName = requestedName || path.basename(targetPath);
      const range = request.headers.range;
      let start = 0;
      let end = Math.max(0, fileStat.size - 1);
      let statusCode = 200;

      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
        if (!match || (!match[1] && !match[2]) || fileStat.size === 0) {
          response.writeHead(416, { 'Content-Range': `bytes */${fileStat.size}` });
          response.end();
          return;
        }
        if (!match[1]) {
          const suffixLength = Number.parseInt(match[2], 10);
          if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
            response.writeHead(416, { 'Content-Range': `bytes */${fileStat.size}` });
            response.end();
            return;
          }
          start = Math.max(0, fileStat.size - suffixLength);
        } else {
          start = Number.parseInt(match[1], 10);
          if (match[2]) end = Number.parseInt(match[2], 10);
        }
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)
          || start < 0 || start >= fileStat.size || end < start) {
          response.writeHead(416, { 'Content-Range': `bytes */${fileStat.size}` });
          response.end();
          return;
        }
        end = Math.min(end, fileStat.size - 1);
        statusCode = 206;
      }

      const contentLength = fileStat.size === 0 ? 0 : Math.max(0, end - start + 1);
      const headers = {
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': 'bytes',
        'Content-Disposition': buildDisposition(fileName, inline),
        'Content-Length': String(contentLength),
        'Content-Type': contentTypeFromMediaFileName(fileName),
      };
      if (statusCode === 206) headers['Content-Range'] = `bytes ${start}-${end}/${fileStat.size}`;
      response.writeHead(statusCode, headers);
      await pipeline(createReadStream(targetPath, { start, end }), response);
      return;
    }

    if (!target) {
      sendJson(request, response, 400, {
        ok: false,
        error: 'Missing required `url` or `path` query parameter.',
      });
      return;
    }

    const rangeHeader = request.headers.range ? { Range: request.headers.range } : undefined;
    const candidates = [...new Set([target, ...fallbackTargets])];
    const errors = [];
    let proxied = null;

    for (const candidate of candidates) {
      try {
        proxied = await fetchMediaResponseImpl(candidate, {
          headers: rangeHeader,
        });
        break;
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }

    if (!proxied) {
      throw new Error(errors[0] || 'Failed to proxy media');
    }

    const fileName = requestedName || inferFileNameFromUrl(proxied.url.toString());
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Content-Disposition': buildDisposition(fileName, inline),
    };

    const passthroughHeaders = [
      'accept-ranges',
      'cache-control',
      'content-length',
      'content-range',
      'content-type',
      'etag',
      'last-modified',
    ];

    for (const headerName of passthroughHeaders) {
      const headerValue = proxied.response.headers.get(headerName);
      if (headerValue) {
        headers[headerName] = headerValue;
      }
    }

    response.writeHead(proxied.response.status, headers);
    await pipeline(Readable.fromWeb(proxied.response.body), response);
  }

  async function handleConfigRead(request, response) {
    sendJson(request, response, 200, {
      ok: true,
      config: getPublicConfig(appConfig),
      configPath: settings.appConfigPath,
    });
  }

  async function handleConfigWrite(request, response) {
    const body = await readJsonBody(request);
    appConfig = mergeAppConfig(appConfig, body);
    appConfig = await saveAppConfig(settings.appConfigPath, appConfig);
    await applyTelegramRuntime();

    sendJson(request, response, 200, {
      ok: true,
      config: getPublicConfig(appConfig),
      configPath: settings.appConfigPath,
    });
  }

  async function handleTelegramStatus(request, response) {
    const config = getPublicConfig(appConfig);
    sendJson(request, response, 200, {
      ok: true,
      telegram: {
        ...config.telegram,
        runtimeEnabled: Boolean(telegramRuntimeConfig),
        allowedChatIdsConfigured: Boolean(telegramRuntimeConfig?.allowedChatIds?.size),
        deliveryMode: telegramRuntimeConfig?.deliveryMode || config.telegram.deliveryMode,
      },
    });
  }

  async function handleDiagnostics(request, response) {
    const config = getPublicConfig(appConfig);
    const origin = getRequestOrigin(request, settings.port);
    const url = new URL(request.url, origin);
    const language = normalizeUiLanguage(url.searchParams.get('lang'));
    const douyinDownloader = buildExternalDouyinConfig(settings.env);
    const douyinDownloaderConfigured = isExternalDouyinConfigured(douyinDownloader);

    const serviceHealthUrl = `http://127.0.0.1:${settings.port}/healthz`;
    const [serviceHealth, douyinDownloaderHealth] = await Promise.all([
      probeJsonEndpoint(serviceHealthUrl),
      douyinDownloaderConfigured
        ? probeJsonEndpoint(`${douyinDownloader.baseUrl}/api/v1/health`)
        : Promise.resolve({
          ok: false,
          status: 0,
          detail: 'DOUYIN_DOWNLOADER_BASE_URL is not configured',
        }),
    ]);

    const diagnostics = {
      generatedAt: new Date().toISOString(),
      service: {
        origin,
        host: settings.host,
        port: settings.port,
        downloadDir: settings.downloadDir,
        configPath: settings.appConfigPath,
        statePath: settings.appStatePath,
        jobStorePath: settings.jobStorePath,
        mediaLibraryStorePath: settings.mediaLibraryStorePath,
        mediaThumbnailDir: settings.mediaThumbnailDir,
      },
      jobs: {
        concurrency: settings.jobQueueConcurrency,
        ...jobQueue.getStats(),
      },
      telegram: {
        ...config.telegram,
        runtimeEnabled: Boolean(telegramRuntimeConfig),
        allowedChatIdsConfigured: Boolean(telegramRuntimeConfig?.allowedChatIds?.size),
        allowedChatIdsCount: telegramRuntimeConfig?.allowedChatIds?.size || 0,
        deliveryMode: telegramRuntimeConfig?.deliveryMode || config.telegram.deliveryMode,
      },
      douyin: {
        externalConfigured: douyinDownloaderConfigured,
        cookieConfigured: Boolean(normalizeCookieValue(settings.env.DOUYIN_COOKIE)),
        baseUrl: douyinDownloader.baseUrl,
        provider: 'jiji262/douyin-downloader',
      },
      checks: {
        serviceHealth,
        douyinDownloaderHealth,
      },
    };

    diagnostics.hints = buildDiagnosticsHints(diagnostics, language);

    sendJson(request, response, 200, {
      ok: true,
      diagnostics,
    });
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

    if (request.method === 'OPTIONS') {
      response.writeHead(204, buildCorsHeaders(request));
      response.end();
      return;
    }

    try {
      if (isAdminPath(url.pathname) && !isAdminAuthorized(request)) {
        sendAdminUnauthorized(request, response);
        return;
      }

      if (request.method === 'GET' && await handleStatic(response, url.pathname)) {
        return;
      }

      if (request.method === 'GET' && url.pathname === '/healthz') {
        sendJson(request, response, 200, {
          ok: true,
          service: 'rednote-downloader',
          version: settings.appVersion,
          adminTokenRequired: Boolean(settings.adminToken),
        });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/media') {
        await handleMediaProxy(request, response, url);
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/telegram/status') {
        await handleTelegramStatus(request, response);
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/diagnostics') {
        await handleDiagnostics(request, response);
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/config') {
        await handleConfigRead(request, response);
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/config') {
        await handleConfigWrite(request, response);
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/maintenance/run') {
        const report = await maintenanceService.runNow();
        sendJson(request, response, 200, { ok: true, report });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/backups') {
        sendJson(request, response, 200, { ok: true, backups: await backupService.list() }, { 'Cache-Control': 'no-store' });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/backups') {
        const backup = await backupService.create();
        sendJson(request, response, 201, { ok: true, backup });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/backups/verify') {
        const body = await readJsonBody(request);
        sendJson(request, response, 200, { ok: true, backup: await backupService.verify(body.fileName) });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/backups/restore') {
        const body = await readJsonBody(request);
        if (body.confirm !== true) {
          sendJson(request, response, 400, { ok: false, error: 'Set confirm=true to restore a backup.' });
          return;
        }
        sendJson(request, response, 200, { ok: true, backup: await backupService.restore(body.fileName) });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/library/thumbnail') {
        await handleMediaLibraryThumbnail(request, response, url);
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/library/bulk') {
        await handleMediaLibraryBulkAction(request, response);
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/library') {
        sendJson(request, response, 200, await listMediaLibrary(url), {
          'Cache-Control': 'no-store',
        });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/library/collections') {
        await mediaLibraryStore.load();
        sendJson(request, response, 200, { ok: true, collections: mediaLibraryStore.listCollections() });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/library/collections') {
        await handleMediaLibraryCollectionCreate(request, response);
        return;
      }

      if (request.method === 'DELETE' && url.pathname.startsWith('/api/library/collections/')) {
        await handleMediaLibraryCollectionDelete(request, response, decodeURIComponent(url.pathname.slice('/api/library/collections/'.length)));
        return;
      }

      if (request.method === 'PATCH' && url.pathname.startsWith('/api/library/items/')) {
        await handleMediaLibraryItemUpdate(request, response, decodeURIComponent(url.pathname.slice('/api/library/items/'.length)));
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/library/delete') {
        await deleteMediaLibraryFile(request, response);
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/jobs') {
        await handleJobCreate(request, response);
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/jobs') {
        await handleJobsList(request, response, url);
        return;
      }

      if (url.pathname.startsWith('/api/jobs/')) {
        if (request.method === 'GET' || request.method === 'DELETE' || request.method === 'POST') {
          await handleJobItem(request, response, url);
          return;
        }
      }

      if ((request.method === 'GET' || request.method === 'POST') && url.pathname === '/api/resolve') {
        await handleResolve(request, response, url);
        return;
      }

      sendJson(request, response, 404, {
        ok: false,
        error: 'Not found',
      });
    } catch (error) {
      if (response.headersSent || response.writableEnded) {
        // The reply was already going out, so this is a transport interruption
        // -- almost always the viewer cancelling a download or closing the tab.
        // Nothing is broken and nothing can be reported to them any more, so
        // log one line without the stack instead of a full error report.
        if (isTransportInterruption(error)) {
          settings.log.warn(
            `[http] ${request.method} ${url.pathname} interrupted: ${error instanceof Error ? error.message : error}`,
          );
        } else {
          settings.log.error('[http] request failed', request.method, url.pathname, error);
        }

        response.destroy();
        return;
      }

      settings.log.error('[http] request failed', request.method, url.pathname, error);

      const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 502;
      sendJson(request, response, statusCode, {
        ok: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  });

  async function ensureDirectories() {
    for (const targetDir of new Set([
      settings.downloadDir,
      path.dirname(settings.appConfigPath),
      path.dirname(settings.appStatePath),
      path.dirname(settings.jobStorePath),
      path.dirname(settings.mediaLibraryStorePath),
      settings.backupDir,
    ])) {
      await mkdir(targetDir, { recursive: true });
    }
  }

  function logStartup() {
    settings.log.log(`rednote-downloader listening on http://${settings.host}:${settings.port}`);
    settings.log.log(`version: ${settings.appVersion}`);
    settings.log.log(`download dir: ${settings.downloadDir}`);
    settings.log.log(`config file: ${settings.appConfigPath}`);
    settings.log.log(`state file: ${settings.appStatePath}`);
    settings.log.log(`job store: ${settings.jobStorePath}`);
    settings.log.log(`[jobs] queue concurrency: ${settings.jobQueueConcurrency}`);
    if (legacyMigration.config || legacyMigration.state) {
      settings.log.log('[config] migrated legacy app files into the dedicated config directory');
    }
    if (migratedLegacyDownloads.length) {
      settings.log.log(`[downloads] moved ${migratedLegacyDownloads.length} legacy entries into ${settings.downloadDir}`);
    }

    if (settings.adminToken) {
      settings.log.log('[security] admin token protection enabled');
    } else if (settings.host !== '127.0.0.1') {
      settings.log.warn('[security] REDNOTE_ADMIN_TOKEN is not set; avoid exposing admin endpoints to untrusted networks.');
    }

    if (telegramRuntimeConfig) {
      settings.log.log('[telegram] bot mode enabled');
      settings.log.log(`[telegram] delivery mode: ${telegramRuntimeConfig.deliveryMode}`);
      settings.log.log(`[telegram] update offset: ${appState.telegram.updateOffset}`);
      if (telegramRuntimeConfig.allowedChatIds.size) {
        settings.log.log(`[telegram] restricted chats: ${[...telegramRuntimeConfig.allowedChatIds].join(', ')}`);
      }
    }
  }

  async function start() {
    if (server.listening) {
      return server;
    }

    await ensureDirectories();
    await mediaLibraryStore.load();
    await jobQueue.initialize();
    await applyTelegramRuntime();

    await new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(settings.port, settings.host);
    });

    await jobQueue.start();
    maintenanceService.start();

    if (options.logStartup !== false) {
      logStartup();
    }

    return server;
  }

  async function stop() {
    await maintenanceService.stop();
    if (telegramBot) {
      await telegramBot.stop();
      telegramBot = null;
    }
    telegramRuntimeConfig = null;

    if (server.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    }

    await jobQueue.stop();
  }

  function getOrigin() {
    const address = server.address();
    if (!address || typeof address === 'string') {
      return `http://${settings.host}:${settings.port}`;
    }

    const host = address.family === 'IPv6' ? '127.0.0.1' : address.address;
    return `http://${host}:${address.port}`;
  }

  return {
    server,
    start,
    stop,
    getOrigin,
    getState() {
      return {
        appConfig,
        appState,
        telegramRuntimeConfig,
        jobs: jobQueue.getStats(),
        legacyMigration,
        migratedLegacyDownloads,
      };
    },
    settings,
  };
}
