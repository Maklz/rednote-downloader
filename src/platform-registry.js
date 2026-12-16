const PLATFORM_DEFINITIONS = [
  {
    id: 'xhs',
    name: 'RedNote',
    hosts: ['xiaohongshu.com', 'xhslink.com', 'xhslink.cn'],
    capabilities: { resolve: true, download: true, metadata: true },
  },
  {
    id: 'x',
    name: 'X',
    hosts: ['x.com', 'twitter.com'],
    capabilities: { resolve: true, download: true, metadata: true },
  },
  {
    id: 'douyin',
    name: 'Douyin',
    hosts: ['douyin.com', 'iesdouyin.com'],
    capabilities: { resolve: true, download: true, metadata: true },
  },
];

const DEFINITIONS_BY_ID = new Map(PLATFORM_DEFINITIONS.map((platform) => [platform.id, platform]));

function normalizeHostname(value) {
  return String(value || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
}

export function listPlatforms() {
  return PLATFORM_DEFINITIONS.map((platform) => ({
    ...platform,
    hosts: [...platform.hosts],
    capabilities: { ...platform.capabilities },
  }));
}

export function getPlatformDefinition(id) {
  const platform = DEFINITIONS_BY_ID.get(String(id || '').trim().toLowerCase());
  return platform ? {
    ...platform,
    hosts: [...platform.hosts],
    capabilities: { ...platform.capabilities },
  } : null;
}

export function detectPlatform(value) {
  let hostname;
  try {
    const url = value instanceof URL ? value : new URL(String(value || ''));
    if (!['http:', 'https:'].includes(url.protocol)) return 'unknown';
    hostname = normalizeHostname(url.hostname);
  } catch {
    return 'unknown';
  }

  for (const platform of PLATFORM_DEFINITIONS) {
    if (platform.hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`))) {
      return platform.id;
    }
  }
  return 'unknown';
}

export function normalizeSourceMetadata({ input = '', note = null, fallbackPlatform = 'unknown' } = {}) {
  const platform = detectPlatform(input);
  const author = note?.author && typeof note.author === 'object' ? note.author : {};
  const resolvedPlatform = platform === 'unknown' ? fallbackPlatform : platform;
  return {
    platform: DEFINITIONS_BY_ID.has(resolvedPlatform) ? resolvedPlatform : 'unknown',
    sourceUrl: typeof note?.resolvedUrl === 'string' && note.resolvedUrl.trim()
      ? note.resolvedUrl.trim()
      : String(input || '').trim() || null,
    title: typeof note?.title === 'string' ? note.title.trim() : '',
    description: typeof note?.description === 'string' ? note.description.trim() : '',
    noteId: typeof note?.noteId === 'string' || typeof note?.noteId === 'number'
      ? String(note.noteId)
      : '',
    type: typeof note?.type === 'string' ? note.type.trim().toLowerCase() : 'unknown',
    author: {
      name: typeof author.name === 'string' ? author.name.trim() : '',
      nickname: typeof author.nickname === 'string' ? author.nickname.trim() : '',
      userId: typeof author.userId === 'string' || typeof author.userId === 'number'
        ? String(author.userId)
        : '',
    },
  };
}
