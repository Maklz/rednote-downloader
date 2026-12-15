import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, mkdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export class MediaThumbnailService {
  constructor({ directory, ffmpegPath = 'ffmpeg', execFileImpl = execFileAsync } = {}) {
    if (!directory) throw new Error('A media thumbnail cache directory is required.');
    this.directory = path.resolve(directory);
    this.ffmpegPath = ffmpegPath;
    this.execFileImpl = execFileImpl;
  }

  getCacheKey({ sourcePath, size, modifiedAt }) {
    return createHash('sha256')
      .update(`${path.resolve(sourcePath)}\0${size}\0${modifiedAt}`)
      .digest('hex');
  }

  async getVideoThumbnail({ sourcePath, size, modifiedAt }) {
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
        '-ss', '00:00:00.5',
        '-i', path.resolve(sourcePath),
        '-frames:v', '1',
        '-vf', 'scale=640:640:force_original_aspect_ratio=decrease',
        '-q:v', '5',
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
}
