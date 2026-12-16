import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, mkdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export class MediaThumbnailService {
  constructor({ directory, ffmpegPath = 'ffmpeg', execFileImpl = execFileAsync, concurrency = 2 } = {}) {
    if (!directory) throw new Error('A media thumbnail cache directory is required.');
    this.directory = path.resolve(directory);
    this.ffmpegPath = ffmpegPath;
    this.execFileImpl = execFileImpl;
    this.concurrency = Math.max(1, Math.min(4, Number.parseInt(concurrency, 10) || 2));
    this.active = 0;
    this.waiters = [];
    this.inFlight = new Map();
  }

  getCacheKey({ sourcePath, size, modifiedAt }) {
    return createHash('sha256')
      .update(`${path.resolve(sourcePath)}\0${size}\0${modifiedAt}`)
      .digest('hex');
  }

  async withLimit(operation) {
    if (this.active >= this.concurrency) {
      // A queued caller inherits the slot released by the previous operation;
      // keeping the slot counted avoids a wake-up race that could oversubscribe.
      await new Promise((resolve) => this.waiters.push(resolve));
    } else {
      this.active += 1;
    }
    try {
      return await operation();
    } finally {
      const next = this.waiters.shift();
      if (next) next();
      else this.active -= 1;
    }
  }

  async generateVideoThumbnail({ sourcePath, size, modifiedAt }) {
    const key = this.getCacheKey({ sourcePath, size, modifiedAt });
    const targetPath = path.join(this.directory, `${key}.jpg`);
    try {
      const cached = await stat(targetPath);
      if (cached.isFile() && cached.size > 0) return targetPath;
    } catch {
      // Generate the cache entry below.
    }

    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') await chmod(this.directory, 0o700);
    const temporaryPath = path.join(this.directory, `.${key}.${randomUUID()}.tmp.jpg`);
    try {
      await this.execFileImpl(this.ffmpegPath, [
        '-hide_banner',
        '-loglevel', 'error',
        '-threads', '1',
        '-max_alloc', '134217728',
        '-ss', '00:00:00',
        '-i', path.resolve(sourcePath),
        '-frames:v', '1',
        '-threads', '1',
        '-vf', 'scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2',
        '-q:v', '5',
        '-fs', '8388608',
        '-y',
        temporaryPath,
      ], {
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      });
      const generated = await stat(temporaryPath);
      if (!generated.isFile() || generated.size === 0) {
        throw new Error('FFmpeg produced an empty thumbnail.');
      }
      await rename(temporaryPath, targetPath);
      if (process.platform !== 'win32') await chmod(targetPath, 0o600);
      return targetPath;
    } catch (error) {
      await unlink(temporaryPath).catch(() => {});
      throw error;
    }
  }

  async getVideoThumbnail(input) {
    const key = this.getCacheKey(input);
    const targetPath = path.join(this.directory, `${key}.jpg`);
    if (this.inFlight.has(targetPath)) return this.inFlight.get(targetPath);
    const pending = this.withLimit(() => this.generateVideoThumbnail(input));
    this.inFlight.set(targetPath, pending);
    try {
      return await pending;
    } finally {
      this.inFlight.delete(targetPath);
    }
  }
}
