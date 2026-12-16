import {
  COOKIE_STORAGE_KEY,
  DOUYIN_COOKIE_STORAGE_KEY,
  XHS_COOKIE_STORAGE_KEY,
  parseCookieText,
} from './cookie-utils.js';
import { inferMediaFileName } from '/media-filenames.js';

const form = document.querySelector('#resolve-form');
const input = document.querySelector('#input');
const serverDownload = document.querySelector('#server-download');
const xhsCookieInput = document.querySelector('#xhs-cookie-input');
const douyinCookieInput = document.querySelector('#douyin-cookie-input');
const cookieImportTarget = document.querySelector('#cookie-import-target');
const cookieDropzone = document.querySelector('#cookie-dropzone');
const cookieFileInput = document.querySelector('#cookie-file');
const cookieStatusEl = document.querySelector('#cookie-status');
const saveCookieButton = document.querySelector('#save-cookie-button');
const clearCookieButton = document.querySelector('#clear-cookie-button');
const statusEl = document.querySelector('#status');
const resultEl = document.querySelector('#result');
const resultTitleEl = document.querySelector('#result-title');
const resultSummaryEl = document.querySelector('#result-summary');
const resultErrorsEl = document.querySelector('#result-errors');
const resultListEl = document.querySelector('#result-list');
const downloadAllButton = document.querySelector('#download-all-button');
const submitButton = document.querySelector('#submit-button');

const telegramEnabled = document.querySelector('#telegram-enabled');
const telegramBotToken = document.querySelector('#telegram-bot-token');
const telegramClearToken = document.querySelector('#telegram-clear-token');
const telegramAllowedChatIds = document.querySelector('#telegram-allowed-chat-ids');
const telegramDeliveryMode = document.querySelector('#telegram-delivery-mode');
const telegramTokenHint = document.querySelector('#telegram-token-hint');
const telegramConfigStatus = document.querySelector('#telegram-config-status');
const saveTelegramConfigButton = document.querySelector('#save-telegram-config-button');
const refreshRuntimeButton = document.querySelector('#refresh-runtime-button');

const refreshDiagnosticsButton = document.querySelector('#refresh-diagnostics-button');
const jobCreateForm = document.querySelector('#job-create-form');
const jobInput = document.querySelector('#job-input');
const jobDownload = document.querySelector('#job-download');
const jobSubmitButton = document.querySelector('#job-submit-button');
const refreshJobsButton = document.querySelector('#refresh-jobs-button');
const jobsStatusEl = document.querySelector('#jobs-status');
const jobsStatsEl = document.querySelector('#jobs-stats');
const jobsListEl = document.querySelector('#jobs-list');
const jobsStatusFilter = document.querySelector('#jobs-status-filter');
const refreshLibraryButton = document.querySelector('#refresh-library-button');
const librarySearch = document.querySelector('#library-search');
const libraryType = document.querySelector('#library-type');
const libraryPlatform = document.querySelector('#library-platform');
const libraryAfter = document.querySelector('#library-after');
const libraryBefore = document.querySelector('#library-before');
const libraryCollectionName = document.querySelector('#library-collection-name');
const createLibraryCollectionButton = document.querySelector('#create-library-collection');
const libraryCollectionFilter = document.querySelector('#library-collection-filter');
const libraryFavoritesOnly = document.querySelector('#library-favorites-only');
const libraryDuplicatesOnly = document.querySelector('#library-duplicates-only');
const deleteLibraryCollectionButton = document.querySelector('#delete-library-collection');
const libraryStatusEl = document.querySelector('#library-status');
const libraryStatsEl = document.querySelector('#library-stats');
const libraryGridEl = document.querySelector('#library-grid');
const librarySort = document.querySelector('#library-sort');
const librarySelectPageButton = document.querySelector('#library-select-page');
const librarySelectionCount = document.querySelector('#library-selection-count');
const libraryBulkFavoriteButton = document.querySelector('#library-bulk-favorite');
const libraryBulkCollection = document.querySelector('#library-bulk-collection');
const libraryBulkAddCollectionButton = document.querySelector('#library-bulk-add-collection');
const libraryBulkDeleteButton = document.querySelector('#library-bulk-delete');
const libraryPagePreviousButton = document.querySelector('#library-page-previous');
const libraryPageNextButton = document.querySelector('#library-page-next');
const libraryPageLabel = document.querySelector('#library-page-label');
const libraryViewer = document.querySelector('#library-viewer');
const libraryViewerTitle = document.querySelector('#library-viewer-title');
const libraryViewerContent = document.querySelector('#library-viewer-content');
const libraryViewerCloseButton = document.querySelector('#library-viewer-close');
const refreshOpsButton = document.querySelector('#refresh-ops-button');
const createBackupButton = document.querySelector('#create-backup-button');
const runMaintenanceButton = document.querySelector('#run-maintenance-button');
const opsStatusEl = document.querySelector('#ops-status');
const backupListEl = document.querySelector('#backup-list');
const backupCountEl = document.querySelector('#backup-count');
const diagnosticsCardsEl = document.querySelector('#diagnostics-cards');
const diagnosticsChecksEl = document.querySelector('#diagnostics-checks');
const diagnosticsHintsEl = document.querySelector('#diagnostics-hints');
const diagnosticsJsonEl = document.querySelector('#diagnostics-json');
const footerVersionEl = document.querySelector('#footer-version');

const tabButtons = Array.from(document.querySelectorAll('.tab-button'));
const tabPanels = Array.from(document.querySelectorAll('.tab-panel'));
const copyButtons = Array.from(document.querySelectorAll('[data-copy-target]'));
const langButtons = Array.from(document.querySelectorAll('.lang-button'));

let latestEntries = [];
let latestNote = null;
let latestDownload = null;
let latestDiagnostics = null;
let latestResults = [];
let libraryOffset = 0;
let libraryTotal = 0;
let libraryThumbnailObserver = null;
const libraryThumbnailObjectUrls = new Set();
const LIBRARY_PAGE_SIZE = 48;
const librarySelectedIds = new Set();

const UI_LANGUAGE_STORAGE_KEY = 'rednote-ui-language';
const TRANSLATIONS = {
  zh: {
    'meta.title': 'RedNote Downloader',
    'tabs.aria': '主功能标签',
    'tabs.resolve': '解析下载',
    'tabs.jobs': '任务队列',
    'tabs.library': '媒体库',
    'ops.title': 'Обслуживание и резервные копии',
    'ops.note': 'Управление резервными копиями медиатеки и проверкой целостности.',
    'ops.refresh': 'Обновить',
    'ops.createBackup': 'Создать резервную копию',
    'ops.runMaintenance': 'Запустить проверку и очистку',
    'ops.backups': 'Резервные копии медиатеки',
    'ops.scope': 'Копии включают индекс, коллекции и избранное, но не сами медиафайлы и секреты. Восстановление заменяет текущие метаданные.',
    'ops.empty': 'Резервных копий пока нет.',
    'ops.created': 'Резервная копия создана.',
    'ops.verified': 'Контрольная сумма и структура копии корректны.',
    'ops.restored': 'Резервная копия восстановлена. Обновите медиатеку.',
    'ops.maintenanceDone': 'Обслуживание завершено.',
    'ops.verify': 'Проверить',
    'ops.restore': 'Восстановить',
    'ops.restoreConfirm': 'Восстановить эту копию? Текущий индекс, коллекции и избранное будут заменены.',
    'ops.bytes': 'Размер',
    'ops.modified': 'Создана',
    'library.title': '媒体库',
    'library.note': '浏览服务器已下载的图片和视频。文件保留在原有下载目录。',
    'library.refresh': '刷新媒体库',
    'library.search': '搜索文件名或路径',
    'library.type': '类型',
    'library.platform': '平台',
    'library.allPlatforms': '全部平台',
    'library.unknown': '未知',
    'library.from': '开始日期',
    'library.to': '结束日期',
    'library.all': '全部文件',
    'library.images': '图片',
    'library.videos': '视频',
    'library.empty': '没有找到媒体文件。先下载一些内容。',
    'library.sort': '排序方式',
    'library.sortNewest': '最新优先',
    'library.sortOldest': '最早优先',
    'library.sortName': '名称 A–Z',
    'library.sortNameDesc': '名称 Z–A',
    'library.sortLargest': '文件最大优先',
    'library.sortSmallest': '文件最小优先',
    'library.selectPage': '选择本页',
    'library.selected': '已选择',
    'library.selectionLimit': '批量操作最多选择 100 个项目。',
    'library.bulkFavorite': '加入收藏',
    'library.bulkCollectionPlaceholder': '为所选项目选择收藏集',
    'library.bulkAddCollection': '加入收藏集',
    'library.bulkDelete': '删除所选项目',
    'library.bulkDeleteConfirm': '从服务器永久删除所选媒体文件？此操作无法撤销。',
    'library.bulkUpdated': '所选媒体项目已更新。',
    'library.bulkDeleted': '所选文件已删除。',
    'library.previous': '上一页',
    'library.next': '下一页',
    'library.pageOf': '第 {page} 页，共 {pages} 页 · {total} 个项目',
    'library.closeViewer': '关闭',
    'library.openViewer': '打开预览',
    'library.thumbnailUnavailable': '预览不可用',
    'library.loading': '正在扫描媒体目录...',
    'library.failed': '加载媒体库失败',
    'library.total': '文件总数',
    'library.imageCount': '图片',
    'library.videoCount': '视频',
    'library.location': '目录',
    'library.source': '来源任务',
    'library.delete': '删除文件',
    'library.download': '下载',
    'library.newCollection': '新建收藏集',
    'library.createCollection': '创建收藏集',
    'library.collection': '收藏集',
    'library.allCollections': '全部收藏集',
    'library.favoritesOnly': '仅显示收藏',
    'library.favorite': '加入收藏',
    'library.unfavorite': '取消收藏',
    'library.addToCollection': '加入收藏集',
    'library.collectionCreated': '收藏集已创建。',
    'library.collectionDeleted': '收藏集已删除。',
    'library.collectionNameRequired': '请输入收藏集名称。',
    'library.collectionDeleteConfirm': '删除当前收藏集？媒体文件不会被删除。',
    'library.deleteCollection': '删除收藏集',
    'library.duplicatesOnly': '仅显示重复文件',
    'library.duplicate': '重复文件',
    'library.duplicateGroups': '重复组',
    'library.deleteConfirm': '确定从服务器删除这个文件吗？此操作无法撤销。',
    'library.deleted': '文件已删除。',
    'library.deleteFailed': '删除文件失败',
    'library.size': '大小',
    'library.modified': '修改时间',
    'jobs.title': '任务队列',
    'jobs.note': '创建、监控和重试媒体处理任务。状态会自动刷新。',
    'jobs.refresh': '刷新',
    'jobs.input': '媒体链接',
    'jobs.download': '下载媒体到服务器',
    'jobs.enqueue': '加入队列',
    'jobs.history': '任务历史',
    'jobs.filter': '状态筛选',
    'jobs.filterAll': '全部',
    'jobs.empty': '还没有任务。提交一个媒体链接以开始。',
    'jobs.created': '任务已加入队列。',
    'jobs.createFailed': '创建任务失败',
    'jobs.refreshFailed': '加载任务失败',
    'jobs.cancel': '取消',
    'jobs.retry': '重试',
    'jobs.createdAt': '创建时间',
    'jobs.attempts': '尝试次数',
    'jobs.error': '错误',
    'jobs.stats.queued': '等待中',
    'jobs.stats.running': '运行中',
    'jobs.stats.completed': '已完成',
    'jobs.stats.failed': '失败',
    'jobs.stats.cancelled': '已取消',
    'tabs.diagnostics': '诊断',
    'resolve.title': '帖子解析与下载',
    'resolve.input.label': '分享链接或文案',
    'resolve.input.placeholder': '把小红书分享文案、x.com/twitter.com 链接，或抖音单视频链接贴在这里\n支持批量输入：一行一条链接。',
    'resolve.openPost': '查看原帖',
    'actions.title': '执行选项',
    'actions.serverDownload': '同时下载到服务端目录',
    'actions.serverDownloadNote': '公开视频通常直接可下。只有碰到受限帖、解析失败或风控页时，再展开下面的 Cookie 选项。',
    'actions.preview': '解析并预览',
    'actions.downloadAll': '全部浏览器下载',
    'actions.proxyDownload': '代理下载',
    'actions.openOriginal': '打开原始地址',
    'actions.downloading': '下载中...',
    'cookie.summary.title': '可选 Cookie',
    'cookie.summary.hint': '仅在受限帖子时再填写',
    'cookie.title': '解析鉴权',
    'cookie.note': 'Cookie 只保存在当前浏览器。小红书和抖音分开填写，批量混合链接时会按平台自动选择。',
    'cookie.xhsHeader': '小红书 Cookie Header',
    'cookie.xhsPlaceholder': '粘贴小红书 Cookie header，或用 XHS_COOKIE 环境变量长期保存',
    'cookie.douyinHeader': '抖音 Cookie Header',
    'cookie.douyinPlaceholder': '粘贴抖音 Cookie header，或用 DOUYIN_COOKIE 环境变量长期保存',
    'cookie.importTarget': '导入到',
    'cookie.importTarget.xhs': '小红书 Cookie',
    'cookie.importTarget.douyin': '抖音 Cookie',
    'cookie.dropzone.aria': '拖拽导入 Cookie 文件',
    'cookie.dropzone.title': '拖拽 cookies.txt、JSON，或纯文本 Cookie 到这里',
    'cookie.dropzone.sub': '也可以点击这里选择文件',
    'cookie.save': '保存到本地浏览器',
    'cookie.clear': '清空 Cookie',
    'telegram.title': '图形化 Bot 配置',
    'telegram.note': '保存后立即热更新。适合本地自己调，不用再回容器里改环境变量。',
    'telegram.runtime.title': '基础设置',
    'telegram.runtime.enable': '启用 Telegram Bot',
    'telegram.runtime.token': 'Bot Token',
    'telegram.runtime.tokenPlaceholder': '留空表示保持当前已保存 Token',
    'telegram.runtime.clearToken': '保存时清空已保存 Token',
    'telegram.delivery.title': '发送策略',
    'telegram.delivery.mode': 'Delivery Mode',
    'telegram.delivery.chatIds': 'Allowed Chat IDs',
    'telegram.delivery.chatIdsPlaceholder': '多个 chat id 用逗号分隔',
    'telegram.save': '保存 Telegram 配置',
    'telegram.refresh': '刷新状态',
    'telegram.tip': '提示：document 更适合保留原始文件质量，preview 更适合直接在 Telegram 内预览。',
    'diagnostics.title': '联调状态面板',
    'diagnostics.note': '把 rednote 服务、Telegram 运行态和抖音下载器状态放到一页里，排障时不用来回翻。',
    'diagnostics.refresh': '刷新诊断',
    'diagnostics.checks.title': '健康检查',
    'diagnostics.checks.note': '快速确认服务 base URL 和本地运行态是不是都通的。',
    'diagnostics.hints.title': '建议动作',
    'diagnostics.hints.note': '根据当前配置自动给出下一步检查建议。',
    'diagnostics.raw': 'Raw Diagnostics JSON',
    'diagnostics.copy': '复制诊断 JSON',
    'results.title': '解析结果',
    'results.summary.single': '成功解析 1 条帖子，共找到 {mediaCount} 个媒体文件。',
    'results.summary.batch': '已完成 {successCount}/{totalCount} 条帖子，累计找到 {mediaCount} 个媒体文件。',
    'results.summary.batchDownload': '已完成 {successCount}/{totalCount} 条帖子，并保存到服务端目录；累计处理 {mediaCount} 个媒体文件。',
    'results.errors.title': '以下链接处理失败：',
    'footer.aria': '项目元信息',
    'footer.openSource': '开源',
    'error.adminTokenRequired': '请输入服务器配置的管理令牌。令牌仅保存在当前浏览器会话中。',
    'error.requestFailed': '请求失败',
    'error.proxyDownloadFailed': '代理下载失败',
    'error.proxyDownloadFailedStatus': '代理下载失败 ({status})',
    'error.cookieImportFailed': '导入 Cookie 失败',
    'error.copyFailed': '复制失败',
    'error.initConfigFailed': '初始化配置失败',
    'status.downloadStarted': '已开始下载 {fileName}。',
    'status.parsing': '正在解析帖子页面或视频链接...',
    'status.serverDownloadDone': '服务端下载完成，已保存到 {path}',
    'status.externalDouyinDownloadDone': '抖音上游下载任务完成：{jobId}',
    'status.resolveDone': '解析完成，共找到 {count} 个媒体文件。',
    'status.resolveBatchDone': '批量解析完成，成功 {successCount}/{totalCount} 条，累计 {mediaCount} 个媒体文件。',
    'status.resolveBatchDownloadDone': '批量服务端下载完成，成功 {successCount}/{totalCount} 条，累计 {mediaCount} 个媒体文件。',
    'status.downloadAllPartial': '已开始下载 {successCount} 个文件，失败 {failureCount} 个：{firstFailure}',
    'status.downloadAllDone': '已开始下载 {successCount} 个文件。',
    'cookie.status.none': '当前没有保存小红书或抖音 Cookie。',
    'cookie.status.restored': '已从本地浏览器恢复保存的 Cookie。',
    'cookie.status.removed': '输入为空，已移除本地保存的 Cookie。',
    'cookie.status.saved': 'Cookie 已保存到当前浏览器。',
    'cookie.status.cleared': '小红书和抖音 Cookie 已清空。',
    'cookie.status.imported': '已导入 {fileName} 到 {target}。',
    'download.summary.title': '服务端下载完成',
    'download.summary.path': '保存路径：',
    'download.summary.external': '外部下载器：',
    'download.summary.externalJob': '任务：',
    'media.video': '视频',
    'media.image': '图片',
    'diagnostics.card.service': '服务',
    'diagnostics.card.telegram': 'Telegram',
    'diagnostics.card.douyin': 'Douyin',
    'diagnostics.line.download': 'download',
    'diagnostics.line.config': 'config',
    'diagnostics.line.enabled': 'enabled',
    'diagnostics.line.runtime': 'runtime',
    'diagnostics.line.delivery': 'delivery',
    'diagnostics.line.allowlist': 'allowlist',
    'diagnostics.line.provider': 'provider',
    'diagnostics.line.cookie': 'cookie',
    'diagnostics.line.baseUrl': 'base URL',
    'diagnostics.value.enabled': 'yes',
    'diagnostics.value.disabled': 'no',
    'diagnostics.value.online': '在线',
    'diagnostics.value.offline': '离线',
    'diagnostics.value.ok': '正常',
    'diagnostics.value.missing': '缺失',
    'diagnostics.check.serviceHealth': '当前页面服务 healthz',
    'diagnostics.check.douyinDownloaderHealth': 'Douyin downloader REST health',
    'diagnostics.check.noDetail': '无详细信息',
    'diagnostics.check.ok': '正常',
    'diagnostics.check.fail': '失败',
    'diagnostics.hints.empty': '当前没发现明显断点，链路看起来是通的。',
    'note.type.video': '视频帖',
    'note.type.normal': '图文帖',
    'note.untitled': '未命名帖子',
    'note.noDescription': '这条帖子没有公开描述文本。',
    'telegram.tokenHint.saved': '已保存 Token：{token}',
    'telegram.tokenHint.none': '当前没有保存 Telegram Token。',
    'telegram.status.saving': '正在保存 Telegram 配置...',
    'telegram.status.saved': 'Telegram 配置已保存并热更新。',
    'telegram.status.saveFailed': '保存 Telegram 配置失败',
    'telegram.status.refreshed': '运行状态已刷新。',
    'telegram.status.refreshFailed': '刷新失败',
    'copy.diagnostics': '已复制诊断 JSON。',
  },
  en: {
    'meta.title': 'RedNote Downloader',
    'tabs.aria': 'Primary tabs',
    'tabs.resolve': 'Resolve',
    'tabs.jobs': 'Queue',
    'tabs.library': 'Library',
    'ops.title': 'Maintenance & backups',
    'ops.note': 'Manage media-library backups and integrity checks.',
    'ops.refresh': 'Refresh',
    'ops.createBackup': 'Create backup',
    'ops.runMaintenance': 'Run integrity check & cleanup',
    'ops.backups': 'Media-library backups',
    'ops.scope': 'Backups include the index, collections and favorites, but not media binaries or secrets. Restore replaces current library metadata.',
    'ops.empty': 'No backups yet.',
    'ops.created': 'Backup created.',
    'ops.verified': 'Backup checksum and schema are valid.',
    'ops.restored': 'Backup restored. Refresh the media library.',
    'ops.maintenanceDone': 'Maintenance completed.',
    'ops.verify': 'Verify',
    'ops.restore': 'Restore',
    'ops.restoreConfirm': 'Restore this backup? The current index, collections and favorites will be replaced.',
    'ops.bytes': 'Size',
    'ops.modified': 'Created',
    'library.title': 'Media Library',
    'library.note': 'Browse images and videos already downloaded to the server. Files stay in their existing folders.',
    'library.refresh': 'Refresh Library',
    'library.search': 'Search filename or path',
    'library.type': 'Type',
    'library.platform': 'Platform',
    'library.allPlatforms': 'All platforms',
    'library.unknown': 'Unknown',
    'library.from': 'From date',
    'library.to': 'To date',
    'library.all': 'All files',
    'library.images': 'Images',
    'library.videos': 'Videos',
    'library.empty': 'No media files found. Download some content first.',
    'library.sort': 'Sort by',
    'library.sortNewest': 'Newest first',
    'library.sortOldest': 'Oldest first',
    'library.sortName': 'Name A–Z',
    'library.sortNameDesc': 'Name Z–A',
    'library.sortLargest': 'Largest first',
    'library.sortSmallest': 'Smallest first',
    'library.selectPage': 'Select this page',
    'library.selected': 'Selected',
    'library.selectionLimit': 'Bulk actions are limited to 100 items. Deselect some items first.',
    'library.bulkFavorite': 'Add favorites',
    'library.bulkCollectionPlaceholder': 'Choose a collection for selected items',
    'library.bulkAddCollection': 'Add to collection',
    'library.bulkDelete': 'Delete selected',
    'library.bulkDeleteConfirm': 'Permanently delete the selected media files from the server? This cannot be undone.',
    'library.bulkUpdated': 'Selected media items updated.',
    'library.bulkDeleted': 'Selected files deleted.',
    'library.previous': 'Previous',
    'library.next': 'Next',
    'library.pageOf': 'Page {page} of {pages} · {total} items',
    'library.closeViewer': 'Close',
    'library.openViewer': 'Open preview',
    'library.thumbnailUnavailable': 'Preview unavailable',
    'library.loading': 'Scanning media folders...',
    'library.failed': 'Failed to load media library',
    'library.total': 'Total files',
    'library.imageCount': 'Images',
    'library.videoCount': 'Videos',
    'library.location': 'Folder',
    'library.source': 'Source job',
    'library.delete': 'Delete file',
    'library.download': 'Download',
    'library.newCollection': 'New collection',
    'library.createCollection': 'Create collection',
    'library.collection': 'Collection',
    'library.allCollections': 'All collections',
    'library.favoritesOnly': 'Favorites only',
    'library.favorite': 'Add favorite',
    'library.unfavorite': 'Remove favorite',
    'library.addToCollection': 'Add to collection',
    'library.collectionCreated': 'Collection created.',
    'library.collectionDeleted': 'Collection deleted.',
    'library.collectionNameRequired': 'Enter a collection name.',
    'library.collectionDeleteConfirm': 'Delete this collection? Media files will not be deleted.',
    'library.deleteCollection': 'Delete collection',
    'library.duplicatesOnly': 'Duplicates only',
    'library.duplicate': 'Duplicate',
    'library.duplicateGroups': 'Duplicate groups',
    'library.deleteConfirm': 'Delete this file from the server? This cannot be undone.',
    'library.deleted': 'File deleted.',
    'library.deleteFailed': 'Failed to delete file',
    'library.size': 'Size',
    'library.modified': 'Modified',
    'jobs.title': 'Media Job Queue',
    'jobs.note': 'Create, monitor, and retry media processing jobs. Status refreshes automatically.',
    'jobs.refresh': 'Refresh',
    'jobs.input': 'Media URL',
    'jobs.download': 'Download media to the server',
    'jobs.enqueue': 'Enqueue Job',
    'jobs.history': 'Job History',
    'jobs.filter': 'Filter by status',
    'jobs.filterAll': 'All',
    'jobs.empty': 'No jobs yet. Submit a media URL to get started.',
    'jobs.created': 'Job added to the queue.',
    'jobs.createFailed': 'Failed to create job',
    'jobs.refreshFailed': 'Failed to load jobs',
    'jobs.cancel': 'Cancel',
    'jobs.retry': 'Retry',
    'jobs.createdAt': 'Created',
    'jobs.attempts': 'Attempts',
    'jobs.error': 'Error',
    'jobs.stats.queued': 'Queued',
    'jobs.stats.running': 'Running',
    'jobs.stats.completed': 'Completed',
    'jobs.stats.failed': 'Failed',
    'jobs.stats.cancelled': 'Cancelled',
    'tabs.diagnostics': 'Diagnostics',
    'resolve.title': 'Resolve And Download',
    'resolve.input.label': 'Share URL or text',
    'resolve.input.placeholder': 'Paste a Xiaohongshu share text, x.com/twitter.com URL, or Douyin single video URL here\nBatch input is supported: one link per line.',
    'resolve.openPost': 'Open Post',
    'actions.title': 'Actions',
    'actions.serverDownload': 'Also save to the server directory',
    'actions.serverDownloadNote': 'Public videos usually work directly. Only expand the Cookie section when a post is restricted, parsing fails, or you hit an anti-bot page.',
    'actions.preview': 'Resolve And Preview',
    'actions.downloadAll': 'Download All In Browser',
    'actions.proxyDownload': 'Proxy Download',
    'actions.openOriginal': 'Open Original URL',
    'actions.downloading': 'Downloading...',
    'cookie.summary.title': 'Optional Cookie',
    'cookie.summary.hint': 'Only fill this for restricted posts',
    'cookie.title': 'Request Auth',
    'cookie.note': 'Cookies are stored only in this browser. Xiaohongshu and Douyin are separate; mixed batches automatically use the matching platform cookie.',
    'cookie.xhsHeader': 'Xiaohongshu Cookie Header',
    'cookie.xhsPlaceholder': 'Paste a Xiaohongshu Cookie header, or persist it with XHS_COOKIE',
    'cookie.douyinHeader': 'Douyin Cookie Header',
    'cookie.douyinPlaceholder': 'Paste a Douyin Cookie header, or persist it with DOUYIN_COOKIE',
    'cookie.importTarget': 'Import Into',
    'cookie.importTarget.xhs': 'Xiaohongshu Cookie',
    'cookie.importTarget.douyin': 'Douyin Cookie',
    'cookie.dropzone.aria': 'Drop a cookie file here',
    'cookie.dropzone.title': 'Drop cookies.txt, JSON, or plain text cookies here',
    'cookie.dropzone.sub': 'Or click here to choose a file',
    'cookie.save': 'Save In Browser',
    'cookie.clear': 'Clear Cookie',
    'telegram.title': 'Bot Control Panel',
    'telegram.note': 'Changes apply immediately after saving. Good for local tuning without going back into the container.',
    'telegram.runtime.title': 'Runtime Settings',
    'telegram.runtime.enable': 'Enable Telegram Bot',
    'telegram.runtime.token': 'Bot Token',
    'telegram.runtime.tokenPlaceholder': 'Leave empty to keep the currently saved token',
    'telegram.runtime.clearToken': 'Clear the saved token on save',
    'telegram.delivery.title': 'Delivery',
    'telegram.delivery.mode': 'Delivery Mode',
    'telegram.delivery.chatIds': 'Allowed Chat IDs',
    'telegram.delivery.chatIdsPlaceholder': 'Separate multiple chat IDs with commas',
    'telegram.save': 'Save Telegram Config',
    'telegram.refresh': 'Refresh Status',
    'telegram.tip': 'Tip: document is better for preserving original file quality, while preview is better for inline Telegram viewing.',
    'diagnostics.title': 'Diagnostics Dashboard',
    'diagnostics.note': 'Put the rednote service, Telegram runtime, and Douyin downloader status on one page so debugging does not require tab hopping.',
    'diagnostics.refresh': 'Refresh Diagnostics',
    'diagnostics.checks.title': 'Health Checks',
    'diagnostics.checks.note': 'Quickly confirm that the service base URL and local runtime are both reachable.',
    'diagnostics.hints.title': 'Suggested Next Steps',
    'diagnostics.hints.note': 'Generate follow-up checks automatically from the current configuration.',
    'diagnostics.raw': 'Raw Diagnostics JSON',
    'diagnostics.copy': 'Copy Diagnostics JSON',
    'results.title': 'Results',
    'results.summary.single': 'Resolved 1 post and found {mediaCount} media file(s).',
    'results.summary.batch': 'Completed {successCount}/{totalCount} posts and found {mediaCount} media file(s) in total.',
    'results.summary.batchDownload': 'Completed {successCount}/{totalCount} posts with server-side saving enabled, processing {mediaCount} media file(s) in total.',
    'results.errors.title': 'The following inputs failed:',
    'footer.aria': 'Project metadata',
    'footer.openSource': 'Open Source',
    'error.adminTokenRequired': 'Enter the admin token configured on the server. It is stored only for this browser session.',
    'error.requestFailed': 'Request failed',
    'error.proxyDownloadFailed': 'Proxy download failed',
    'error.proxyDownloadFailedStatus': 'Proxy download failed ({status})',
    'error.cookieImportFailed': 'Failed to import cookie',
    'error.copyFailed': 'Copy failed',
    'error.initConfigFailed': 'Failed to initialize the dashboard',
    'status.downloadStarted': 'Download started for {fileName}.',
    'status.parsing': 'Resolving the post or video link...',
    'status.serverDownloadDone': 'Server-side download finished. Saved to {path}',
    'status.externalDouyinDownloadDone': 'External Douyin download job finished: {jobId}',
    'status.resolveDone': 'Resolved successfully. Found {count} media file(s).',
    'status.resolveBatchDone': 'Batch resolve finished with {successCount}/{totalCount} posts succeeded and {mediaCount} media file(s) found.',
    'status.resolveBatchDownloadDone': 'Batch server-side download finished with {successCount}/{totalCount} posts succeeded and {mediaCount} media file(s) processed.',
    'status.downloadAllPartial': 'Started {successCount} download(s), with {failureCount} failure(s): {firstFailure}',
    'status.downloadAllDone': 'Started {successCount} download(s).',
    'cookie.status.none': 'No Xiaohongshu or Douyin cookie is stored in this browser.',
    'cookie.status.restored': 'Restored the saved cookie from this browser.',
    'cookie.status.removed': 'The input is empty, so the saved cookie has been removed.',
    'cookie.status.saved': 'Cookie saved in this browser.',
    'cookie.status.cleared': 'Xiaohongshu and Douyin cookies cleared.',
    'cookie.status.imported': 'Imported {fileName} into {target}.',
    'download.summary.title': 'Server-side download completed',
    'download.summary.path': 'Saved path:',
    'download.summary.external': 'External downloader:',
    'download.summary.externalJob': 'Job:',
    'media.video': 'Video',
    'media.image': 'Image',
    'diagnostics.card.service': 'Service',
    'diagnostics.card.telegram': 'Telegram',
    'diagnostics.card.douyin': 'Douyin',
    'diagnostics.line.download': 'download',
    'diagnostics.line.config': 'config',
    'diagnostics.line.enabled': 'enabled',
    'diagnostics.line.runtime': 'runtime',
    'diagnostics.line.delivery': 'delivery',
    'diagnostics.line.allowlist': 'allowlist',
    'diagnostics.line.provider': 'provider',
    'diagnostics.line.cookie': 'cookie',
    'diagnostics.line.baseUrl': 'base URL',
    'diagnostics.value.enabled': 'yes',
    'diagnostics.value.disabled': 'no',
    'diagnostics.value.online': 'online',
    'diagnostics.value.offline': 'offline',
    'diagnostics.value.ok': 'ok',
    'diagnostics.value.missing': 'missing',
    'diagnostics.check.serviceHealth': 'Current page service healthz',
    'diagnostics.check.douyinDownloaderHealth': 'Douyin downloader REST health',
    'diagnostics.check.noDetail': 'No detail',
    'diagnostics.check.ok': 'ok',
    'diagnostics.check.fail': 'fail',
    'diagnostics.hints.empty': 'No obvious breakpoints were found. The pipeline currently looks healthy.',
    'note.type.video': 'Video Post',
    'note.type.normal': 'Image Post',
    'note.untitled': 'Untitled Post',
    'note.noDescription': 'This post does not expose a public description.',
    'telegram.tokenHint.saved': 'Saved token: {token}',
    'telegram.tokenHint.none': 'No Telegram token is currently saved.',
    'telegram.status.saving': 'Saving Telegram config...',
    'telegram.status.saved': 'Telegram config saved and hot-reloaded.',
    'telegram.status.saveFailed': 'Failed to save Telegram config',
    'telegram.status.refreshed': 'Runtime status refreshed.',
    'telegram.status.refreshFailed': 'Failed to refresh status',
    'copy.diagnostics': 'Copied the diagnostics JSON.',
  },
};

let currentLang = resolveInitialLanguage();

function resolveInitialLanguage() {
  const saved = window.localStorage.getItem(UI_LANGUAGE_STORAGE_KEY);
  if (saved === 'zh' || saved === 'en') {
    return saved;
  }

  return navigator.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function t(key, params = {}) {
  const template = TRANSLATIONS[currentLang]?.[key] || TRANSLATIONS.zh[key] || key;

  return template.replace(/\{(\w+)\}/g, (_, name) => {
    const value = params[name];
    return value === undefined || value === null ? '' : String(value);
  });
}

function applyI18n() {
  document.documentElement.lang = currentLang === 'zh' ? 'zh-CN' : 'en';
  document.title = t('meta.title');

  document.querySelectorAll('[data-i18n]').forEach((element) => {
    element.textContent = t(element.dataset.i18n);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
    element.setAttribute('placeholder', t(element.dataset.i18nPlaceholder));
  });

  document.querySelectorAll('[data-i18n-aria-label]').forEach((element) => {
    element.setAttribute('aria-label', t(element.dataset.i18nAriaLabel));
  });

  langButtons.forEach((button) => {
    button.classList.toggle('active', button.dataset.lang === currentLang);
  });
}

function rerenderCurrentView() {
  if (latestResults.length) {
    renderResults(latestResults);
  }

  if (latestDiagnostics) {
    renderDiagnosticsCards(latestDiagnostics);
    renderDiagnosticsChecks(latestDiagnostics.checks);
    renderDiagnosticsHints(latestDiagnostics.hints);
  }
}

function setLanguage(lang, { persist = true, reloadRemote = true } = {}) {
  currentLang = lang === 'en' ? 'en' : 'zh';

  if (persist) {
    window.localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, currentLang);
  }

  applyI18n();
  loadSavedCookie();
  rerenderCurrentView();

  if (reloadRemote) {
    void loadDashboard().catch((error) => {
      setTelegramStatus(error instanceof Error ? error.message : t('error.initConfigFailed'), 'error');
    });
  }
}

function setMessage(element, message, tone = '') {
  element.textContent = message;
  element.classList.remove('error', 'success');
  if (tone) {
    element.classList.add(tone);
  }
}

function switchTab(tabId) {
  tabButtons.forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === tabId);
  });

  tabPanels.forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabId}`);
  });

  if (tabId === 'jobs') loadJobs({ quiet: true }).catch(() => {});
  if (tabId === 'library') {
    loadMediaLibrary({ quiet: true }).catch(() => {});
    loadOperationsPanel({ quiet: true }).catch(() => {});
  }
}

const ADMIN_TOKEN_SESSION_KEY = 'rednote-admin-token';
let adminTokenInMemory = '';

async function fetchJson(url, options) {
  const requestOptions = options ? { ...options } : {};
  requestOptions.headers = new Headers(requestOptions.headers || {});

  let adminToken = adminTokenInMemory;
  try {
    adminToken = window.sessionStorage.getItem(ADMIN_TOKEN_SESSION_KEY) || adminToken;
  } catch {
    // Session storage can be unavailable in hardened browser contexts.
  }
  if (adminToken) {
    requestOptions.headers.set('X-Admin-Token', adminToken);
  }

  let response = await fetch(url, requestOptions);
  let data = await response.json().catch(() => null);

  if (response.status === 401 && !/admin access is not configured/i.test(data?.error || '')) {
    const enteredToken = window.prompt(t('error.adminTokenRequired'));
    if (enteredToken?.trim()) {
      adminToken = enteredToken.trim();
      adminTokenInMemory = adminToken;
      requestOptions.headers.set('X-Admin-Token', adminToken);
      try {
        window.sessionStorage.setItem(ADMIN_TOKEN_SESSION_KEY, adminToken);
      } catch {
        // The in-memory copy keeps the token available for this page session.
      }
      response = await fetch(url, requestOptions);
      data = await response.json().catch(() => null);
    }
  }

  if (response.status === 401) {
    adminTokenInMemory = '';
    try {
      window.sessionStorage.removeItem(ADMIN_TOKEN_SESSION_KEY);
    } catch {
      // Ignore unavailable session storage.
    }
    throw new Error(data?.error || t('error.adminTokenRequired'));
  }

  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || t('error.requestFailed'));
  }

  return data;
}

async function fetchMediaBlob(url) {
  const headers = new Headers();
  let adminToken = adminTokenInMemory;
  try {
    adminToken = window.sessionStorage.getItem(ADMIN_TOKEN_SESSION_KEY) || adminToken;
  } catch {
    // Session storage can be unavailable in hardened browser contexts.
  }
  if (adminToken) headers.set('X-Admin-Token', adminToken);
  let response = await fetch(url, { headers });
  if (response.status === 401 && !/admin access is not configured/i.test((await response.clone().json().catch(() => null))?.error || '')) {
    const enteredToken = window.prompt(t('error.adminTokenRequired'));
    if (enteredToken?.trim()) {
      adminToken = enteredToken.trim();
      adminTokenInMemory = adminToken;
      headers.set('X-Admin-Token', adminToken);
      try {
        window.sessionStorage.setItem(ADMIN_TOKEN_SESSION_KEY, adminToken);
      } catch {
        // Keep the in-memory token for this page session.
      }
      response = await fetch(url, { headers });
    }
  }
  if (!response.ok) throw new Error(t('library.thumbnailUnavailable'));
  return response.blob();
}

function observeLibraryThumbnails() {
  libraryThumbnailObserver?.disconnect();
  libraryThumbnailObserver = null;
  for (const objectUrl of libraryThumbnailObjectUrls) URL.revokeObjectURL(objectUrl);
  libraryThumbnailObjectUrls.clear();
  const images = [...libraryGridEl.querySelectorAll('[data-library-thumbnail]')];
  const load = async (image) => {
    try {
      const blob = await fetchMediaBlob(image.dataset.libraryThumbnail);
      if (!image.isConnected) return;
      const objectUrl = URL.createObjectURL(blob);
      libraryThumbnailObjectUrls.add(objectUrl);
      image.src = objectUrl;
    } catch {
      image.hidden = true;
    }
  };
  if ('IntersectionObserver' in window) {
    libraryThumbnailObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        libraryThumbnailObserver.unobserve(entry.target);
        void load(entry.target);
      }
    }, { rootMargin: '180px' });
    for (const image of images) libraryThumbnailObserver.observe(image);
  } else {
    for (const image of images) void load(image);
  }
}

function setStatus(message, isError = false) {
  setMessage(statusEl, message, isError ? 'error' : '');
}

function setCookieStatus(message, isError = false) {
  setMessage(cookieStatusEl, message, isError ? 'error' : '');
}

function setTelegramStatus(message, tone = '') {
  setMessage(telegramConfigStatus, message, tone);
}

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildEntryFileName(note, item, index, options = {}) {
  return inferMediaFileName(item, note, index, {
    batch: Boolean(options.batch),
    totalItems: Number.isFinite(options.totalItems) ? options.totalItems : 1,
    fallbackBaseName: 'rednote-media',
  });
}

function createMediaEntry(note, item, index, options = {}) {
  return {
    note,
    item,
    index,
    fileName: buildEntryFileName(note, item, index, options),
  };
}

function buildProxyUrl(entry, inline) {
  const params = new URLSearchParams({
    filename: entry.fileName,
  });

  if (entry.item.localPath) {
    params.set('path', entry.item.localPath);
  } else {
    params.set('url', entry.item.url);
  }

  if (Array.isArray(entry.item.fallbackUrls)) {
    entry.item.fallbackUrls
      .filter(Boolean)
      .forEach((fallbackUrl) => params.append('fallback', fallbackUrl));
  }

  if (inline) {
    params.set('inline', '1');
  }

  return `/api/media?${params.toString()}`;
}

function createMediaActionLink(label, href, options = {}) {
  const {
    primary = false,
    download = false,
    target = '',
    rel = '',
    referrerPolicy = '',
  } = options;

  const link = document.createElement('a');
  link.className = `button media-action-button${primary ? ' button-primary' : ''}`;
  link.href = href;
  link.textContent = label;

  if (download) {
    link.setAttribute('download', '');
  }

  if (target) {
    link.target = target;
  }

  if (rel) {
    link.rel = rel;
  }

  if (referrerPolicy) {
    link.referrerPolicy = referrerPolicy;
  }

  return link;
}

function createMediaActionButton(label, onClick, options = {}) {
  const { primary = false } = options;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `button media-action-button${primary ? ' button-primary' : ''}`;
  button.textContent = label;
  button.addEventListener('click', () => {
    void onClick(button);
  });
  return button;
}

function extractFileNameFromDisposition(headerValue, fallback) {
  if (!headerValue) {
    return fallback;
  }

  const utf8Match = headerValue.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return fallback;
    }
  }

  const quotedMatch = headerValue.match(/filename="([^"]+)"/i);
  if (quotedMatch?.[1]) {
    return quotedMatch[1];
  }

  const plainMatch = headerValue.match(/filename=([^;]+)/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }

  return fallback;
}

async function readProxyDownloadError(response) {
  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('application/json')) {
    const payload = await response.json().catch(() => null);
    return payload?.error || t('error.proxyDownloadFailedStatus', { status: response.status });
  }

  const text = await response.text().catch(() => '');
  return text.trim() || t('error.proxyDownloadFailedStatus', { status: response.status });
}

function triggerBlobDownload(blob, fileName) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

async function downloadProxyMedia(entry, options = {}) {
  const {
    button = null,
    silentSuccess = false,
  } = options;
  const fallbackFileName = entry.fileName;
  const idleLabel = button?.dataset.idleLabel || button?.textContent || t('actions.proxyDownload');

  if (button) {
    button.dataset.idleLabel = idleLabel;
    button.disabled = true;
    button.textContent = t('actions.downloading');
  }

  try {
    const response = await fetch(buildProxyUrl(entry, false));
    if (!response.ok) {
      throw new Error(await readProxyDownloadError(response));
    }

    const fileName = extractFileNameFromDisposition(
      response.headers.get('content-disposition'),
      fallbackFileName,
    );
    const blob = await response.blob();
    triggerBlobDownload(blob, fileName);

    if (!silentSuccess) {
      setStatus(t('status.downloadStarted', { fileName }));
    }

    return fileName;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = idleLabel;
    }
  }
}

function loadSavedCookie() {
  const legacyCookie = window.localStorage.getItem(COOKIE_STORAGE_KEY) || '';
  const savedXhsCookie = window.localStorage.getItem(XHS_COOKIE_STORAGE_KEY) || legacyCookie;
  const savedDouyinCookie = window.localStorage.getItem(DOUYIN_COOKIE_STORAGE_KEY) || '';

  if (!savedXhsCookie && !savedDouyinCookie) {
    setCookieStatus(t('cookie.status.none'));
    return;
  }

  xhsCookieInput.value = savedXhsCookie;
  douyinCookieInput.value = savedDouyinCookie;
  setCookieStatus(t('cookie.status.restored'));
}

function saveCookieLocally() {
  const xhsCookie = xhsCookieInput.value.trim();
  const douyinCookie = douyinCookieInput.value.trim();
  if (!xhsCookie && !douyinCookie) {
    window.localStorage.removeItem(XHS_COOKIE_STORAGE_KEY);
    window.localStorage.removeItem(DOUYIN_COOKIE_STORAGE_KEY);
    window.localStorage.removeItem(COOKIE_STORAGE_KEY);
    setCookieStatus(t('cookie.status.removed'));
    return;
  }

  if (xhsCookie) {
    window.localStorage.setItem(XHS_COOKIE_STORAGE_KEY, xhsCookie);
    window.localStorage.setItem(COOKIE_STORAGE_KEY, xhsCookie);
  } else {
    window.localStorage.removeItem(XHS_COOKIE_STORAGE_KEY);
    window.localStorage.removeItem(COOKIE_STORAGE_KEY);
  }

  if (douyinCookie) {
    window.localStorage.setItem(DOUYIN_COOKIE_STORAGE_KEY, douyinCookie);
  } else {
    window.localStorage.removeItem(DOUYIN_COOKIE_STORAGE_KEY);
  }

  setCookieStatus(t('cookie.status.saved'), false);
}

function clearCookieLocally() {
  xhsCookieInput.value = '';
  douyinCookieInput.value = '';
  window.localStorage.removeItem(XHS_COOKIE_STORAGE_KEY);
  window.localStorage.removeItem(DOUYIN_COOKIE_STORAGE_KEY);
  window.localStorage.removeItem(COOKIE_STORAGE_KEY);
  setCookieStatus(t('cookie.status.cleared'));
}

async function importCookieFile(file) {
  const content = await file.text();
  const parsed = parseCookieText(content);
  const targetInput = cookieImportTarget.value === 'douyin' ? douyinCookieInput : xhsCookieInput;
  targetInput.value = parsed;
  saveCookieLocally();
  const targetLabel = cookieImportTarget.selectedOptions?.[0]?.textContent || cookieImportTarget.value;
  setCookieStatus(t('cookie.status.imported', {
    fileName: file.name,
    target: targetLabel,
  }));
}

function renderWarnings(container, warningItems) {
  if (!warningItems?.length) {
    container.classList.add('hidden');
    container.innerHTML = '';
    return;
  }

  container.classList.remove('hidden');
  container.innerHTML = warningItems.map((item) => `<p>${item}</p>`).join('');
}

function renderDownloadSummary(download, container) {
  if (!download?.outputDir) {
    container.classList.add('hidden');
    container.classList.remove('success');
    container.innerHTML = '';
    return;
  }

  container.classList.remove('hidden');
  container.classList.add('success');
  const externalRows = download.external
    ? `
      <p>${escapeHtml(t('download.summary.external'))}<code>${escapeHtml(download.external.provider || 'external')}</code></p>
      <p>${escapeHtml(t('download.summary.externalJob'))}<code>${escapeHtml(download.external.jobId || '')}</code>${download.external.status ? ` · ${escapeHtml(download.external.status)}` : ''}</p>
    `
    : '';
  container.innerHTML = `
    <p><strong>${escapeHtml(t('download.summary.title'))}</strong></p>
    <p>${escapeHtml(t('download.summary.path'))}<code>${escapeHtml(download.outputDir)}</code></p>
    ${externalRows}
  `;
}

function renderMedia(entries, container) {
  clearChildren(container);

  entries.forEach((entry) => {
    if (!entry.item?.url && !entry.item?.localPath) {
      return;
    }

    const card = document.createElement('article');
    card.className = 'media-card';
    const { item, index } = entry;

    const topLine = document.createElement('div');
    topLine.className = 'media-topline';
    topLine.innerHTML = `
      <span>${item.type === 'video' ? t('media.video') : t('media.image')} ${index + 1}</span>
      <span>${entry.fileName}</span>
    `;

    const mediaNode = item.type === 'video'
      ? document.createElement('video')
      : document.createElement('img');

    if (item.type === 'video') {
      mediaNode.controls = true;
      mediaNode.preload = 'metadata';
      mediaNode.src = buildProxyUrl(entry, true);
    } else {
      mediaNode.loading = 'lazy';
      mediaNode.alt = entry.fileName;
      mediaNode.src = buildProxyUrl(entry, true);
    }

    const actions = document.createElement('div');
    actions.className = 'media-actions';
    actions.append(
      createMediaActionButton(t('actions.proxyDownload'), async (button) => {
        try {
          await downloadProxyMedia(entry, { button });
        } catch (error) {
          setStatus(error instanceof Error ? error.message : t('error.proxyDownloadFailed'), true);
        }
      }, {
        primary: true,
      }),
    );

    if (item.url) {
      actions.append(createMediaActionLink(t('actions.openOriginal'), item.url, {
        target: '_blank',
        rel: 'noopener noreferrer',
        referrerPolicy: 'no-referrer',
      }));
    }

    card.append(topLine, actions, mediaNode);
    container.appendChild(card);
  });
}

function normalizeResolveResults(data, submittedInput) {
  if (Array.isArray(data.results)) {
    return data.results;
  }

  if (data.note) {
    return [{
      input: submittedInput,
      ok: true,
      note: data.note,
      download: data.download || null,
    }];
  }

  return [];
}

function renderResultErrors(errorResults) {
  if (!errorResults.length) {
    resultErrorsEl.classList.add('hidden');
    resultErrorsEl.innerHTML = '';
    return;
  }

  resultErrorsEl.classList.remove('hidden');
  resultErrorsEl.innerHTML = `
    <p><strong>${escapeHtml(t('results.errors.title'))}</strong></p>
    ${errorResults.map((item) => `<p>${escapeHtml(item.input)}: ${escapeHtml(item.error || t('error.requestFailed'))}</p>`).join('')}
  `;
}

function buildResultSummary(results) {
  const successResults = results.filter((item) => item.ok && item.note);
  const mediaCount = successResults.reduce((sum, item) => sum + (item.note.media?.length || 0), 0);

  if (!successResults.length) {
    return '';
  }

  if (results.length === 1 && successResults.length === 1) {
    return t('results.summary.single', { mediaCount });
  }

  const params = {
    successCount: successResults.length,
    totalCount: results.length,
    mediaCount,
  };

  if (successResults.some((item) => item.download?.outputDir)) {
    return t('results.summary.batchDownload', params);
  }

  return t('results.summary.batch', params);
}

function renderNoteCard(result, batchMode = false) {
  const note = result.note;
  const totalItems = Array.isArray(note.media) ? note.media.length : 0;
  const entries = (note.media || []).map((item, index) => createMediaEntry(note, item, index, {
    batch: batchMode,
    totalItems,
  }));
  const card = document.createElement('article');
  card.className = 'subcard result-note';

  const head = document.createElement('div');
  head.className = 'section-head compact result-note-head';

  const headText = document.createElement('div');
  const meta = document.createElement('p');
  meta.className = 'note-meta';
  meta.textContent = `${note.type === 'video' ? t('note.type.video') : t('note.type.normal')}${note.author?.nickname ? ` · ${note.author.nickname}` : ''}`;

  const title = document.createElement('h3');
  title.textContent = note.title || t('note.untitled');

  headText.append(meta, title);

  const link = createMediaActionLink(t('resolve.openPost'), note.resolvedUrl || '#', {
    target: '_blank',
    rel: 'noopener noreferrer',
  });
  link.classList.remove('button', 'media-action-button');
  link.classList.add('inline-link');

  head.append(headText, link);

  const desc = document.createElement('p');
  desc.className = 'note-desc';
  desc.textContent = note.description || t('note.noDescription');

  const warnings = document.createElement('div');
  warnings.className = 'notice hidden';
  renderWarnings(warnings, note.warnings);

  const downloadSummary = document.createElement('div');
  downloadSummary.className = 'notice hidden';
  renderDownloadSummary(result.download, downloadSummary);

  const mediaGrid = document.createElement('div');
  mediaGrid.className = 'media-grid';
  renderMedia(entries, mediaGrid);

  card.append(head, desc, warnings, downloadSummary, mediaGrid);
  return { card, entries };
}

function renderResults(results) {
  clearChildren(resultListEl);
  latestEntries = [];
  latestResults = results;
  latestNote = null;
  latestDownload = null;

  const successResults = results.filter((item) => item.ok && item.note);
  const errorResults = results.filter((item) => !item.ok);
  const batchMode = successResults.length > 1;

  const summary = buildResultSummary(results);
  if (summary) {
    resultSummaryEl.classList.remove('hidden');
    resultSummaryEl.textContent = summary;
  } else {
    resultSummaryEl.classList.add('hidden');
    resultSummaryEl.textContent = '';
  }

  renderResultErrors(errorResults);

  successResults.forEach((result) => {
    const rendered = renderNoteCard(result, batchMode);
    latestEntries.push(...rendered.entries);
    resultListEl.appendChild(rendered.card);
  });

  if (successResults.length === 1) {
    latestNote = successResults[0].note;
    latestDownload = successResults[0].download || null;
  }

  downloadAllButton.disabled = latestEntries.length === 0;
}

function renderDiagnosticsCards(diagnostics) {
  clearChildren(diagnosticsCardsEl);

  const cards = [
    {
      label: 'service',
      title: t('diagnostics.card.service'),
      lines: [
        diagnostics.service.origin,
        `${t('diagnostics.line.download')}: ${diagnostics.service.downloadDir}`,
        `${t('diagnostics.line.config')}: ${diagnostics.service.configPath}`,
      ],
    },
    {
      label: 'telegram',
      title: t('diagnostics.card.telegram'),
      lines: [
        `${t('diagnostics.line.enabled')}: ${diagnostics.telegram.enabled ? t('diagnostics.value.enabled') : t('diagnostics.value.disabled')}`,
        `${t('diagnostics.line.runtime')}: ${diagnostics.telegram.runtimeEnabled ? t('diagnostics.value.online') : t('diagnostics.value.offline')}`,
        `${t('diagnostics.line.delivery')}: ${diagnostics.telegram.deliveryMode}`,
        `${t('diagnostics.line.allowlist')}: ${diagnostics.telegram.allowedChatIdsCount || 0} chat(s)`,
      ],
    },
    {
      label: 'douyin',
      title: t('diagnostics.card.douyin'),
      lines: [
        `${t('diagnostics.line.enabled')}: ${diagnostics.douyin?.externalConfigured ? t('diagnostics.value.enabled') : t('diagnostics.value.disabled')}`,
        `${t('diagnostics.line.cookie')}: ${diagnostics.douyin?.cookieConfigured ? t('diagnostics.value.enabled') : t('diagnostics.value.disabled')}`,
        `${t('diagnostics.line.provider')}: ${diagnostics.douyin?.provider || 'jiji262/douyin-downloader'}`,
        `${t('diagnostics.line.baseUrl')}: ${diagnostics.douyin?.baseUrl || t('diagnostics.value.missing')}`,
      ],
    },
  ];

  cards.forEach((cardData) => {
    const card = document.createElement('article');
    card.className = 'diag-card';

    const heading = document.createElement('div');
    heading.className = 'diag-card-head';
    heading.innerHTML = `
      <span class="diag-label">${escapeHtml(cardData.label)}</span>
      <strong>${escapeHtml(cardData.title)}</strong>
    `;

    const list = document.createElement('div');
    list.className = 'diag-lines';
    list.innerHTML = cardData.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('');

    card.append(heading, list);
    diagnosticsCardsEl.appendChild(card);
  });
}

function renderDiagnosticsChecks(checks) {
  clearChildren(diagnosticsChecksEl);

  const entries = [
    { key: 'serviceHealth', label: t('diagnostics.check.serviceHealth') },
    { key: 'douyinDownloaderHealth', label: t('diagnostics.check.douyinDownloaderHealth') },
  ];

  entries.forEach(({ key, label }) => {
    const check = checks[key];
    if (!check) {
      return;
    }
    const row = document.createElement('div');
    row.className = 'check-row';
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(label)}</strong>
        <p>${escapeHtml(check.detail || t('diagnostics.check.noDetail'))}</p>
      </div>
      <span class="check-pill ${check.ok ? 'success' : 'error'}">${check.ok ? t('diagnostics.check.ok') : `${t('diagnostics.check.fail')}${check.status ? ` ${check.status}` : ''}`}</span>
    `;
    diagnosticsChecksEl.appendChild(row);
  });
}

function renderDiagnosticsHints(hints) {
  clearChildren(diagnosticsHintsEl);

  if (!hints?.length) {
    diagnosticsHintsEl.innerHTML = `<p class="hint-empty">${escapeHtml(t('diagnostics.hints.empty'))}</p>`;
    return;
  }

  hints.forEach((hint) => {
    const item = document.createElement('p');
    item.className = 'hint-item';
    item.textContent = hint;
    diagnosticsHintsEl.appendChild(item);
  });
}

async function onSubmit(event) {
  event.preventDefault();

  setStatus(t('status.parsing'));
  submitButton.disabled = true;
  downloadAllButton.disabled = true;

  try {
    const data = await fetchJson('/api/resolve', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        input: input.value,
        download: serverDownload.checked,
        xhsCookie: xhsCookieInput.value.trim() || undefined,
        douyinCookie: douyinCookieInput.value.trim() || undefined,
      }),
    });

    const results = normalizeResolveResults(data, input.value);
    resultEl.classList.remove('hidden');
    renderResults(results);

    const successResults = results.filter((item) => item.ok && item.note);
    const mediaCount = successResults.reduce((sum, item) => sum + (item.note.media?.length || 0), 0);

    if (results.length > 1) {
      const key = successResults.some((item) => item.download?.outputDir)
        ? 'status.resolveBatchDownloadDone'
        : 'status.resolveBatchDone';
      setStatus(t(key, {
        successCount: successResults.length,
        totalCount: results.length,
        mediaCount,
      }), successResults.length === 0);
    } else if (data.download?.external?.jobId) {
      setStatus(t('status.externalDouyinDownloadDone', { jobId: data.download.external.jobId }));
    } else if (data.download?.outputDir) {
      setStatus(t('status.serverDownloadDone', { path: data.download.outputDir }));
    } else {
      setStatus(t('status.resolveDone', { count: data.note.media?.length || 0 }));
    }
    switchTab('resolve');
  } catch (error) {
    resultEl.classList.add('hidden');
    latestResults = [];
    latestEntries = [];
    latestNote = null;
    latestDownload = null;
    setStatus(error instanceof Error ? error.message : t('error.requestFailed'), true);
  } finally {
    submitButton.disabled = false;
  }
}

async function triggerBrowserDownloads() {
  if (!latestEntries.length) {
    return;
  }

  downloadAllButton.disabled = true;
  const failures = [];
  let successCount = 0;

  for (const [index, entry] of latestEntries.entries()) {
    try {
      await downloadProxyMedia(entry, { silentSuccess: true });
      successCount += 1;
    } catch (error) {
      failures.push(`${index + 1}. ${error instanceof Error ? error.message : t('error.proxyDownloadFailed')}`);
    }
  }

  if (failures.length) {
    setStatus(t('status.downloadAllPartial', {
      successCount,
      failureCount: failures.length,
      firstFailure: failures[0],
    }), true);
  } else {
    setStatus(t('status.downloadAllDone', { successCount }));
  }

  downloadAllButton.disabled = latestEntries.length === 0;
}

function onCookieFileChange(event) {
  const [file] = event.target.files || [];
  if (!file) {
    return;
  }

  importCookieFile(file)
    .catch((error) => {
      setCookieStatus(error instanceof Error ? error.message : t('error.cookieImportFailed'), true);
    })
    .finally(() => {
      cookieFileInput.value = '';
    });
}

function openCookiePicker() {
  cookieFileInput.click();
}

function onDrop(event) {
  event.preventDefault();
  cookieDropzone.classList.remove('dragover');

  const [file] = event.dataTransfer?.files || [];
  if (!file) {
    return;
  }

  importCookieFile(file).catch((error) => {
    setCookieStatus(error instanceof Error ? error.message : t('error.cookieImportFailed'), true);
  });
}

function onDragOver(event) {
  event.preventDefault();
  cookieDropzone.classList.add('dragover');
}

function onDragLeave() {
  cookieDropzone.classList.remove('dragover');
}

function applyConfigToForm(config, telegram) {
  telegramEnabled.checked = config.telegram.enabled;
  telegramAllowedChatIds.value = config.telegram.allowedChatIds || '';
  telegramDeliveryMode.value = telegram.deliveryMode || config.telegram.deliveryMode || 'document';
  telegramTokenHint.textContent = config.telegram.botTokenSet
    ? t('telegram.tokenHint.saved', { token: config.telegram.botTokenMasked })
    : t('telegram.tokenHint.none');
  telegramBotToken.value = '';
  telegramClearToken.checked = false;
}

function setJobsStatus(message, tone = '') {
  setMessage(jobsStatusEl, message, tone);
}

function renderJobs(data) {
  const stats = data.stats || {};
  const statKeys = ['queued', 'running', 'completed', 'failed', 'cancelled'];
  jobsStatsEl.innerHTML = statKeys.map((key) => `
    <article class="diag-card job-stat">
      <span class="diag-label">${escapeHtml(t(`jobs.stats.${key}`))}</span>
      <strong>${Number(stats[key] || 0)}</strong>
    </article>
  `).join('');

  const jobs = data.jobs || [];
  if (!jobs.length) {
    jobsListEl.innerHTML = `<p class="hint-empty">${escapeHtml(t('jobs.empty'))}</p>`;
    return;
  }

  jobsListEl.innerHTML = jobs.map((job) => {
    const canCancel = job.status === 'queued';
    const canRetry = job.status === 'failed' || job.status === 'cancelled';
    const title = job.payload?.input || job.id;
    const created = job.createdAt ? new Date(job.createdAt).toLocaleString() : '';
    return `
      <article class="job-item">
        <div class="job-item-main">
          <div class="job-item-heading">
            <strong>${escapeHtml(title)}</strong>
            <span class="job-state job-state-${escapeHtml(job.status)}">${escapeHtml(job.status)}</span>
          </div>
          <div class="job-meta">
            <span>${escapeHtml(t('jobs.createdAt'))}: ${escapeHtml(created)}</span>
            <span>${escapeHtml(t('jobs.attempts'))}: ${Number(job.attempts || 0)}</span>
            <code>${escapeHtml(job.id)}</code>
          </div>
          ${job.error ? `<p class="job-error">${escapeHtml(t('jobs.error'))}: ${escapeHtml(job.error)}</p>` : ''}
        </div>
        <div class="job-actions">
          ${canCancel ? `<button class="button button-small" type="button" data-job-action="cancel" data-job-id="${escapeHtml(job.id)}">${escapeHtml(t('jobs.cancel'))}</button>` : ''}
          ${canRetry ? `<button class="button button-small" type="button" data-job-action="retry" data-job-id="${escapeHtml(job.id)}">${escapeHtml(t('jobs.retry'))}</button>` : ''}
        </div>
      </article>
    `;
  }).join('');
}

async function loadJobs({ quiet = false } = {}) {
  try {
    const status = jobsStatusFilter.value;
    const query = new URLSearchParams({ limit: '100' });
    if (status) query.set('status', status);
    const data = await fetchJson(`/api/jobs?${query.toString()}`);
    renderJobs(data);
    if (!quiet) setJobsStatus('');
  } catch (error) {
    if (!quiet) setJobsStatus(error instanceof Error ? error.message : t('jobs.refreshFailed'), 'error');
    throw error;
  }
}

async function createJob(event) {
  event.preventDefault();
  const value = jobInput.value.trim();
  if (!value) return;
  jobSubmitButton.disabled = true;
  try {
    await fetchJson('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: value, download: jobDownload.checked }),
    });
    jobInput.value = '';
    setJobsStatus(t('jobs.created'), 'success');
    await loadJobs({ quiet: true });
  } catch (error) {
    setJobsStatus(error instanceof Error ? error.message : t('jobs.createFailed'), 'error');
  } finally {
    jobSubmitButton.disabled = false;
  }
}

async function handleJobAction(event) {
  const button = event.target.closest('[data-job-action]');
  if (!button) return;
  const { jobAction, jobId } = button.dataset;
  button.disabled = true;
  try {
    if (jobAction === 'cancel') {
      await fetchJson(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
    } else if (jobAction === 'retry') {
      await fetchJson(`/api/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' });
    }
    await loadJobs({ quiet: true });
  } catch (error) {
    setJobsStatus(error instanceof Error ? error.message : t('jobs.refreshFailed'), 'error');
  } finally {
    button.disabled = false;
  }
}

function formatMediaBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = bytes / 1024;
  let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024;
    unit += 1;
  }
  return `${amount.toFixed(amount >= 100 ? 0 : 1)} ${units[unit]}`;
}

function updateLibrarySelectionControls() {
  const count = librarySelectedIds.size;
  librarySelectionCount.textContent = count ? `${t('library.selected')}: ${count}` : '';
  libraryBulkFavoriteButton.disabled = count === 0;
  libraryBulkAddCollectionButton.disabled = count === 0 || !libraryBulkCollection.value;
  libraryBulkDeleteButton.disabled = count === 0;
}

function renderMediaLibrary(data) {
  const collections = data.collections || [];
  const selectedCollection = libraryCollectionFilter.value;
  libraryCollectionFilter.innerHTML = `<option value="">${escapeHtml(t('library.allCollections'))}</option>` + collections.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  if (collections.some((item) => item.id === selectedCollection)) libraryCollectionFilter.value = selectedCollection;
  libraryBulkCollection.innerHTML = `<option value="">${escapeHtml(t('library.bulkCollectionPlaceholder'))}</option>` + collections.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  const stats = data.stats || {};
  libraryStatsEl.innerHTML = [
    ['total', stats.total || 0],
    ['imageCount', stats.images || 0],
    ['videoCount', stats.videos || 0],
    ['duplicateGroups', stats.duplicateGroups || 0],
  ].map(([key, value]) => `
    <article class="diag-card">
      <span class="diag-label">${escapeHtml(t(`library.${key}`))}</span>
      <strong>${Number(value)}</strong>
    </article>
  `).join('');

  const files = data.files || [];
  libraryTotal = Number(data.pagination?.total ?? stats.total ?? files.length);
  const page = Math.floor(libraryOffset / LIBRARY_PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(libraryTotal / LIBRARY_PAGE_SIZE));
  libraryPageLabel.textContent = t('library.pageOf')
    .replace('{page}', String(page))
    .replace('{pages}', String(pages))
    .replace('{total}', String(libraryTotal));
  libraryPagePreviousButton.disabled = libraryOffset <= 0;
  libraryPageNextButton.disabled = !data.pagination?.hasMore;
  librarySelectPageButton.disabled = files.length === 0;
  if (!files.length) {
    libraryGridEl.innerHTML = `<p class="hint-empty">${escapeHtml(t('library.empty'))}</p>`;
    updateLibrarySelectionControls();
    return;
  }

  libraryGridEl.innerHTML = files.map((file) => {
    const previewData = `data-library-open="1" data-library-id="${escapeHtml(file.id)}" data-library-url="${escapeHtml(file.url)}" data-library-type="${escapeHtml(file.type)}" data-library-name="${escapeHtml(file.name)}"`;
    const preview = file.type === 'image'
      ? `<button class="library-preview-button" type="button" ${previewData} aria-label="${escapeHtml(t('library.openViewer'))}"><img src="${escapeHtml(file.url)}" alt="${escapeHtml(file.name)}" loading="lazy"></button>`
      : `<button class="library-preview-button library-video-thumbnail" type="button" ${previewData} aria-label="${escapeHtml(t('library.openViewer'))}"><img data-library-thumbnail="${escapeHtml(file.thumbnailUrl || '')}" alt="${escapeHtml(file.name)}" loading="lazy" onerror="this.hidden=true"><span aria-hidden="true">▶</span></button>`;
    const source = file.sourceUrl
      ? `<a href="${escapeHtml(file.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('library.source'))}</a>`
      : '';
    return `
      <article class="library-card">
        <label class="library-card-select"><input type="checkbox" data-library-select="1" data-library-id="${escapeHtml(file.id)}" ${librarySelectedIds.has(file.id) ? 'checked' : ''}><span>${escapeHtml(t('library.selected'))}</span></label>
        <div class="library-preview library-preview-${escapeHtml(file.type)}">${preview}</div>
        <div class="library-card-body">
          <strong class="library-file-name" title="${escapeHtml(file.relativePath)}">${escapeHtml(file.name)}</strong>
          ${file.duplicateCount > 1 ? `<span class="library-duplicate-badge">${escapeHtml(t('library.duplicate'))} · ${Number(file.duplicateCount)}</span>` : ''}
          <div class="library-file-meta">
            <span>${escapeHtml(file.rootLabel)} · ${escapeHtml(file.platform || 'unknown')} · ${escapeHtml(formatMediaBytes(file.size))}</span>
            ${file.author ? `<span>${escapeHtml(file.author)}</span>` : ''}
            <span>${escapeHtml(new Date(file.modifiedAt).toLocaleString())}</span>
          </div>
          <div class="library-card-actions">
            <a class="button media-action-button" href="${escapeHtml(file.downloadUrl)}" download>${escapeHtml(t('library.download'))}</a>
            ${source}
            <button class="button button-small" type="button" data-library-favorite="1" data-library-id="${escapeHtml(file.id)}">${escapeHtml(t(file.favorite ? 'library.unfavorite' : 'library.favorite'))}</button>
            <select class="library-card-collection" data-library-collection="1" data-library-id="${escapeHtml(file.id)}" aria-label="${escapeHtml(t('library.addToCollection'))}">
              <option value="">${escapeHtml(t('library.addToCollection'))}</option>
              ${collections.map((item) => `<option value="${escapeHtml(item.id)}" ${file.collectionIds.includes(item.id) ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}
            </select>
            <button class="button button-small library-delete-button" type="button" data-library-delete="1" data-library-root="${escapeHtml(file.root)}" data-library-path="${escapeHtml(file.relativePath)}">${escapeHtml(t('library.delete'))}</button>
          </div>
        </div>
      </article>
    `;
  }).join('');
  observeLibraryThumbnails();
  updateLibrarySelectionControls();
}

async function loadOperationsPanel({ quiet = false } = {}) {
  if (!quiet) setMessage(opsStatusEl, '');
  try {
    const data = await fetchJson('/api/backups');
    const backups = Array.isArray(data.backups) ? data.backups : [];
    backupCountEl.textContent = String(backups.length);
    backupListEl.replaceChildren();
    if (!backups.length) {
      const empty = document.createElement('p');
      empty.className = 'section-note';
      empty.textContent = t('ops.empty');
      backupListEl.append(empty);
      return;
    }
    for (const backup of backups) {
      const row = document.createElement('div');
      row.className = 'backup-row';
      const details = document.createElement('div');
      details.className = 'backup-details';
      const name = document.createElement('strong');
      name.textContent = backup.fileName;
      const meta = document.createElement('span');
      const date = backup.modifiedAt ? new Date(backup.modifiedAt).toLocaleString() : '';
      const size = Number(backup.bytes || 0);
      meta.textContent = `${t('ops.modified')}: ${date} · ${t('ops.bytes')}: ${formatMediaBytes(size)}`;
      details.append(name, meta);
      const actions = document.createElement('div');
      actions.className = 'backup-row-actions';
      const verify = document.createElement('button');
      verify.type = 'button';
      verify.className = 'button button-small';
      verify.textContent = t('ops.verify');
      verify.addEventListener('click', () => verifyBackup(backup.fileName, verify));
      const restore = document.createElement('button');
      restore.type = 'button';
      restore.className = 'button button-small';
      restore.textContent = t('ops.restore');
      restore.addEventListener('click', () => restoreBackup(backup.fileName, restore));
      actions.append(verify, restore);
      row.append(details, actions);
      backupListEl.append(row);
    }
  } catch (error) {
    if (!quiet) setMessage(opsStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  }
}

async function createMediaLibraryBackup() {
  createBackupButton.disabled = true;
  try {
    await fetchJson('/api/backups', { method: 'POST' });
    setMessage(opsStatusEl, t('ops.created'));
    await loadOperationsPanel({ quiet: true });
  } catch (error) {
    setMessage(opsStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  } finally {
    createBackupButton.disabled = false;
  }
}

async function verifyBackup(fileName, button) {
  button.disabled = true;
  try {
    await fetchJson('/api/backups/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName }),
    });
    setMessage(opsStatusEl, t('ops.verified'));
  } catch (error) {
    setMessage(opsStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  } finally {
    button.disabled = false;
  }
}

async function restoreBackup(fileName, button) {
  if (!window.confirm(t('ops.restoreConfirm'))) return;
  button.disabled = true;
  try {
    await fetchJson('/api/backups/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName, confirm: true }),
    });
    libraryOffset = 0;
    librarySelectedIds.clear();
    await loadMediaLibrary({ quiet: true, refresh: true });
    await loadOperationsPanel({ quiet: true });
    setMessage(opsStatusEl, t('ops.restored'));
  } catch (error) {
    setMessage(opsStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  } finally {
    button.disabled = false;
  }
}

async function runMediaMaintenance() {
  runMaintenanceButton.disabled = true;
  try {
    const result = await fetchJson('/api/maintenance/run', { method: 'POST' });
    const report = result.report || {};
    const removed = Number(report.cache?.removed || 0);
    const checked = Number(report.integrity?.checked || 0);
    const stale = Number(report.integrity?.stale || 0);
    setMessage(opsStatusEl, `${t('ops.maintenanceDone')} Cache removed: ${removed}; checked: ${checked}; stale: ${stale}.`);
    await loadMediaLibrary({ quiet: true });
  } catch (error) {
    setMessage(opsStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  } finally {
    runMaintenanceButton.disabled = false;
  }
}

async function loadMediaLibrary({ quiet = false, refresh = false } = {}) {
  if (!quiet) setMessage(libraryStatusEl, t('library.loading'));
  try {
    const [sort, order] = librarySort.value.split(':');
    const params = new URLSearchParams({ limit: String(LIBRARY_PAGE_SIZE), offset: String(libraryOffset), sort, order });
    if (librarySearch.value.trim()) params.set('q', librarySearch.value.trim());
    if (libraryType.value) params.set('type', libraryType.value);
    if (libraryPlatform.value) params.set('platform', libraryPlatform.value);
    if (libraryAfter.value) params.set('after', libraryAfter.value);
    if (libraryBefore.value) params.set('before', libraryBefore.value);
    if (libraryCollectionFilter.value) params.set('collection', libraryCollectionFilter.value);
    if (libraryFavoritesOnly.checked) params.set('favorites', '1');
    if (libraryDuplicatesOnly.checked) params.set('duplicates', '1');
    if (refresh) params.set('refresh', '1');
    const data = await fetchJson(`/api/library?${params.toString()}`);
    const total = Number(data.pagination?.total ?? 0);
    if (libraryOffset > 0 && libraryOffset >= total) {
      libraryOffset = total > 0 ? Math.floor((total - 1) / LIBRARY_PAGE_SIZE) * LIBRARY_PAGE_SIZE : 0;
      return loadMediaLibrary({ quiet, refresh: false });
    }
    renderMediaLibrary(data);
    if (!quiet) setMessage(libraryStatusEl, '');
  } catch (error) {
    if (!quiet) setMessage(libraryStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
    throw error;
  }
}

async function openLibraryViewer(button) {
  const fileName = button.dataset.libraryName || 'Media';
  const fileUrl = button.dataset.libraryUrl;
  const type = button.dataset.libraryType;
  if (!fileUrl) return;
  libraryViewerTitle.textContent = fileName;
  libraryViewerContent.innerHTML = type === 'video'
    ? `<video src="${escapeHtml(fileUrl)}" controls autoplay playsinline></video>`
    : `<img src="${escapeHtml(fileUrl)}" alt="${escapeHtml(fileName)}">`;
  if (!libraryViewer.open) libraryViewer.showModal();
}

async function runLibraryBulkAction(action, extra = {}) {
  const ids = [...librarySelectedIds];
  if (!ids.length) return;
  if (ids.length > 100) {
    setMessage(libraryStatusEl, t('library.selectionLimit'), 'error');
    return;
  }
  if (action === 'delete' && !window.confirm(t('library.bulkDeleteConfirm'))) return;
  libraryBulkFavoriteButton.disabled = true;
  libraryBulkAddCollectionButton.disabled = true;
  libraryBulkDeleteButton.disabled = true;
  try {
    const result = await fetchJson('/api/library/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ids, ...extra }),
    });
    librarySelectedIds.clear();
    setMessage(libraryStatusEl, action === 'delete' ? t('library.bulkDeleted') : t('library.bulkUpdated'), 'success');
    if (action === 'delete') libraryOffset = Math.min(libraryOffset, Math.max(0, Math.floor((libraryTotal - 1) / LIBRARY_PAGE_SIZE) * LIBRARY_PAGE_SIZE));
    await loadMediaLibrary({ quiet: true });
  } catch (error) {
    setMessage(libraryStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  } finally {
    updateLibrarySelectionControls();
  }
}

async function handleLibraryAction(event) {
  const previewButton = event.target.closest('[data-library-open]');
  if (previewButton) {
    await openLibraryViewer(previewButton);
    return;
  }
  const favoriteButton = event.target.closest('[data-library-favorite]');
  if (favoriteButton) {
    favoriteButton.disabled = true;
    try {
      const current = favoriteButton.textContent.trim() === t('library.unfavorite');
      await fetchJson(`/api/library/items/${encodeURIComponent(favoriteButton.dataset.libraryId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorite: !current }),
      });
      await loadMediaLibrary({ quiet: true });
    } catch (error) {
      setMessage(libraryStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
    } finally {
      favoriteButton.disabled = false;
    }
    return;
  }
  const button = event.target.closest('[data-library-delete]');
  if (!button) return;
  if (!window.confirm(t('library.deleteConfirm'))) return;
  button.disabled = true;
  try {
    await fetchJson('/api/library/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        root: button.dataset.libraryRoot,
        path: button.dataset.libraryPath,
      }),
    });
    setMessage(libraryStatusEl, t('library.deleted'), 'success');
    await loadMediaLibrary({ quiet: true });
  } catch (error) {
    setMessage(libraryStatusEl, error instanceof Error ? error.message : t('library.deleteFailed'), 'error');
  } finally {
    button.disabled = false;
  }
}

async function updateLibraryCollection(fileId) {
  const selected = libraryGridEl.querySelector(`[data-library-collection][data-library-id="${CSS.escape(fileId)}"]`);
  const allIds = selected?.value ? [selected.value] : [];
  await fetchJson(`/api/library/items/${encodeURIComponent(fileId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ collectionIds: allIds }),
  });
  await loadMediaLibrary({ quiet: true });
}

async function createMediaLibraryCollection() {
  const name = libraryCollectionName.value.trim();
  if (!name) {
    setMessage(libraryStatusEl, t('library.collectionNameRequired'), 'error');
    return;
  }
  createLibraryCollectionButton.disabled = true;
  try {
    await fetchJson('/api/library/collections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    libraryCollectionName.value = '';
    setMessage(libraryStatusEl, t('library.collectionCreated'), 'success');
    await loadMediaLibrary({ quiet: true });
  } catch (error) {
    setMessage(libraryStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  } finally {
    createLibraryCollectionButton.disabled = false;
  }
}

async function deleteMediaLibraryCollection() {
  const collectionId = libraryCollectionFilter.value;
  if (!collectionId || !window.confirm(t('library.collectionDeleteConfirm'))) return;
  try {
    await fetchJson(`/api/library/collections/${encodeURIComponent(collectionId)}`, { method: 'DELETE' });
    libraryCollectionFilter.value = '';
    setMessage(libraryStatusEl, t('library.collectionDeleted'), 'success');
    await loadMediaLibrary({ quiet: true });
  } catch (error) {
    setMessage(libraryStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  }
}

async function loadDiagnostics() {
  const data = await fetchJson(`/api/diagnostics?lang=${currentLang}`);
  latestDiagnostics = data.diagnostics;
  renderDiagnosticsCards(data.diagnostics);
  renderDiagnosticsChecks(data.diagnostics.checks);
  renderDiagnosticsHints(data.diagnostics.hints);
  diagnosticsJsonEl.value = JSON.stringify(data.diagnostics, null, 2);
}

async function loadDashboard(options = {}) {
  const [configData, telegramData] = await Promise.all([
    fetchJson('/api/config'),
    fetchJson('/api/telegram/status'),
  ]);

  applyConfigToForm(configData.config, telegramData.telegram, options);
  await loadDiagnostics();
}

async function loadFooterMeta() {
  if (!footerVersionEl) {
    return;
  }

  try {
    const data = await fetchJson('/healthz');
    if (data.version) {
      footerVersionEl.textContent = `v${data.version}`;
    }
  } catch {
    footerVersionEl.textContent = footerVersionEl.textContent || 'v0.2.25';
  }
}

async function saveTelegramConfig() {
  setTelegramStatus(t('telegram.status.saving'));
  saveTelegramConfigButton.disabled = true;

  try {
    const patch = {
      telegram: {
        enabled: telegramEnabled.checked,
        allowedChatIds: telegramAllowedChatIds.value.trim(),
        deliveryMode: telegramDeliveryMode.value,
      },
    };

    if (telegramClearToken.checked) {
      patch.telegram.botToken = '';
    } else if (telegramBotToken.value.trim()) {
      patch.telegram.botToken = telegramBotToken.value.trim();
    }

    await fetchJson('/api/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(patch),
    });

    await loadDashboard();
    setTelegramStatus(t('telegram.status.saved'), 'success');
  } catch (error) {
    setTelegramStatus(error instanceof Error ? error.message : t('telegram.status.saveFailed'), 'error');
  } finally {
    saveTelegramConfigButton.disabled = false;
  }
}

async function refreshRuntime() {
  try {
    await loadDashboard();
    setTelegramStatus(t('telegram.status.refreshed'), 'success');
  } catch (error) {
    setTelegramStatus(error instanceof Error ? error.message : t('telegram.status.refreshFailed'), 'error');
  }
}

async function refreshDiagnostics() {
  refreshDiagnosticsButton.disabled = true;

  try {
    await loadDiagnostics();
  } catch (error) {
    setTelegramStatus(error instanceof Error ? error.message : t('telegram.status.refreshFailed'), 'error');
  } finally {
    refreshDiagnosticsButton.disabled = false;
  }
}

async function copyTextFromTarget(event) {
  const targetId = event.currentTarget.dataset.copyTarget;
  const target = document.querySelector(`#${targetId}`);
  if (!target) {
    return;
  }

  try {
    await navigator.clipboard.writeText(target.value || target.textContent || '');
    setTelegramStatus(t('copy.diagnostics'), 'success');
  } catch (error) {
    setTelegramStatus(error instanceof Error ? error.message : t('error.copyFailed'), 'error');
  }
}

form.addEventListener('submit', onSubmit);
downloadAllButton.addEventListener('click', triggerBrowserDownloads);
saveCookieButton.addEventListener('click', saveCookieLocally);
clearCookieButton.addEventListener('click', clearCookieLocally);
cookieFileInput.addEventListener('change', onCookieFileChange);
cookieDropzone.addEventListener('click', openCookiePicker);
cookieDropzone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    openCookiePicker();
  }
});
cookieDropzone.addEventListener('dragover', onDragOver);
cookieDropzone.addEventListener('dragleave', onDragLeave);
cookieDropzone.addEventListener('drop', onDrop);
saveTelegramConfigButton.addEventListener('click', saveTelegramConfig);
refreshRuntimeButton.addEventListener('click', refreshRuntime);
refreshDiagnosticsButton.addEventListener('click', refreshDiagnostics);
jobCreateForm.addEventListener('submit', createJob);
refreshJobsButton.addEventListener('click', () => loadJobs().catch(() => {}));
jobsStatusFilter.addEventListener('change', () => loadJobs().catch(() => {}));
jobsListEl.addEventListener('click', handleJobAction);
refreshOpsButton.addEventListener('click', () => loadOperationsPanel().catch(() => {}));
createBackupButton.addEventListener('click', createMediaLibraryBackup);
runMaintenanceButton.addEventListener('click', runMediaMaintenance);
refreshLibraryButton.addEventListener('click', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary({ refresh: true }).catch(() => {}); });
createLibraryCollectionButton.addEventListener('click', createMediaLibraryCollection);
deleteLibraryCollectionButton.addEventListener('click', deleteMediaLibraryCollection);
libraryCollectionName.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') createMediaLibraryCollection();
});
libraryGridEl.addEventListener('change', (event) => {
  const checkbox = event.target.closest('[data-library-select]');
  if (checkbox) {
    if (checkbox.checked && !librarySelectedIds.has(checkbox.dataset.libraryId) && librarySelectedIds.size >= 100) {
      checkbox.checked = false;
      setMessage(libraryStatusEl, t('library.selectionLimit'), 'error');
      return;
    }
    if (checkbox.checked) librarySelectedIds.add(checkbox.dataset.libraryId);
    else librarySelectedIds.delete(checkbox.dataset.libraryId);
    updateLibrarySelectionControls();
    return;
  }
  const select = event.target.closest('[data-library-collection]');
  if (select) updateLibraryCollection(select.dataset.libraryId).catch((error) => {
    setMessage(libraryStatusEl, error instanceof Error ? error.message : t('library.failed'), 'error');
  });
});
libraryType.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
libraryPlatform.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
libraryAfter.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
libraryBefore.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
libraryCollectionFilter.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
libraryFavoritesOnly.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
libraryDuplicatesOnly.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
librarySearch.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
librarySort.addEventListener('change', () => { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); });
libraryPagePreviousButton.addEventListener('click', () => {
  libraryOffset = Math.max(0, libraryOffset - LIBRARY_PAGE_SIZE);
  loadMediaLibrary().catch(() => {});
});
libraryPageNextButton.addEventListener('click', () => {
  libraryOffset += LIBRARY_PAGE_SIZE;
  loadMediaLibrary().catch(() => {});
});
librarySelectPageButton.addEventListener('click', () => {
  const visible = [...libraryGridEl.querySelectorAll('[data-library-select]')];
  const allSelected = visible.length > 0 && visible.every((checkbox) => librarySelectedIds.has(checkbox.dataset.libraryId));
  if (allSelected) {
    for (const checkbox of visible) {
      librarySelectedIds.delete(checkbox.dataset.libraryId);
      checkbox.checked = false;
    }
  } else {
    let remaining = 100 - librarySelectedIds.size;
    for (const checkbox of visible) {
      if (librarySelectedIds.has(checkbox.dataset.libraryId)) {
        checkbox.checked = true;
        continue;
      }
      if (remaining > 0) {
        librarySelectedIds.add(checkbox.dataset.libraryId);
        checkbox.checked = true;
        remaining -= 1;
      } else {
        checkbox.checked = false;
      }
    }
    if (remaining === 0 && visible.some((checkbox) => !librarySelectedIds.has(checkbox.dataset.libraryId))) {
      setMessage(libraryStatusEl, t('library.selectionLimit'), 'error');
    }
  }
  updateLibrarySelectionControls();
});
libraryBulkFavoriteButton.addEventListener('click', () => runLibraryBulkAction('favorite', { favorite: true }));
libraryBulkAddCollectionButton.addEventListener('click', () => {
  if (libraryBulkCollection.value) runLibraryBulkAction('collection', { collectionId: libraryBulkCollection.value });
});
libraryBulkDeleteButton.addEventListener('click', () => runLibraryBulkAction('delete'));
libraryBulkCollection.addEventListener('change', updateLibrarySelectionControls);
libraryViewerCloseButton.addEventListener('click', () => libraryViewer.close());
libraryViewer.addEventListener('click', (event) => {
  if (event.target === libraryViewer) libraryViewer.close();
});
libraryViewer.addEventListener('close', () => {
  libraryViewerContent.replaceChildren();
});
librarySearch.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { libraryOffset = 0; librarySelectedIds.clear(); updateLibrarySelectionControls(); loadMediaLibrary().catch(() => {}); }
});
libraryGridEl.addEventListener('click', handleLibraryAction);
window.setInterval(() => {
  if (document.querySelector('#tab-jobs')?.classList.contains('active')) {
    loadJobs({ quiet: true }).catch(() => {});
  }
}, 5000);
tabButtons.forEach((button) => {
  button.addEventListener('click', () => switchTab(button.dataset.tab));
});
copyButtons.forEach((button) => {
  button.addEventListener('click', copyTextFromTarget);
});
langButtons.forEach((button) => {
  button.addEventListener('click', () => setLanguage(button.dataset.lang));
});

applyI18n();
loadSavedCookie();
void loadFooterMeta();
loadDashboard().catch((error) => {
  setTelegramStatus(error instanceof Error ? error.message : t('error.initConfigFailed'), 'error');
});
