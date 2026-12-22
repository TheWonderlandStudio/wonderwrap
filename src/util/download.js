import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fsp from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { Readable } from 'node:stream';
import { WonderWrapError } from '../errors.js';
import { ensureDir, formatBytes } from './fs.js';

const USER_AGENT = 'wonderwrap';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Download a file with redirects, progress reporting, SHA-256 verification and
 * retries. Files are written to a `.part` file first so interrupted downloads
 * never look complete.
 */
export async function download(
  url,
  dest,
  { logger, label, sha256, headers = {}, retries = 2, fetchImpl = globalThis.fetch, timeoutMs = 0 } = {},
) {
  if (typeof fetchImpl !== 'function') {
    throw new WonderWrapError('This Node.js runtime has no fetch implementation.', { code: 'DOWNLOAD_FAILED' });
  }
  await ensureDir(path.dirname(dest));
  const part = `${dest}.part`;
  const name = label || path.basename(dest);
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      // A hung connection should not stall a build forever. The timer is cleared
      // once response headers arrive; body streaming has no fixed cap for large SDKs.
      const controller = new AbortController();
      const timer = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null;
      let response;
      try {
        response = await fetchImpl(url, {
          redirect: 'follow',
          signal: controller.signal,
          headers: { 'user-agent': `${USER_AGENT} (+https://github.com/TheWonderlandStudio/wonderwrap)`, ...headers },
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (!response.ok) {
        throw new WonderWrapError(`Download failed (${response.status} ${response.statusText || 'error'}): ${url}`, {
          code: 'DOWNLOAD_FAILED',
        });
      }
      if (!response.body) throw new WonderWrapError(`Empty response body: ${url}`, { code: 'DOWNLOAD_FAILED' });

      const total = Number(response.headers.get('content-length')) || 0;
      const hash = crypto.createHash('sha256');
      const out = createWriteStream(part);
      let received = 0;
      let lastReported = -1;
      let writeError = null;
      out.on('error', (error) => {
        writeError = error;
      });

      const stream = Readable.fromWeb(response.body);
      try {
        for await (const chunk of stream) {
          if (writeError) throw writeError;
          const buffer = Buffer.from(chunk);
          received += buffer.length;
          hash.update(buffer);
          if (!out.write(buffer)) await once(out, 'drain');
          if (total > 0) {
            const pct = Math.min(100, Math.floor((received / total) * 100));
            if (pct >= lastReported + 25 || (pct === 100 && lastReported < 100)) {
              lastReported = pct;
              logger?.detail(`${name}: ${pct}% (${formatBytes(received)} / ${formatBytes(total)})`);
            }
          } else if (Math.floor(received / (25 * 1024 * 1024)) > lastReported) {
            lastReported = Math.floor(received / (25 * 1024 * 1024));
            logger?.detail(`${name}: ${formatBytes(received)} downloaded`);
          }
        }
      } finally {
        out.end();
        await once(out, 'finish').catch(() => {});
      }
      if (writeError) throw writeError;

      const digest = hash.digest('hex');
      if (sha256 && digest.toLowerCase() !== sha256.toLowerCase()) {
        await fsp.rm(part, { force: true });
        throw new WonderWrapError(
          `Checksum mismatch for ${name}. Expected ${sha256}, received ${digest}.`,
          { code: 'CHECKSUM_MISMATCH' },
        );
      }

      await fsp.rm(dest, { force: true });
      await fsp.rename(part, dest);
      if (!sha256) logger?.detail(`${name}: downloaded ${formatBytes(received)}`);
      return { path: dest, bytes: received, sha256: digest };
    } catch (error) {
      lastError = error;
      try {
        await fsp.rm(part, { force: true });
      } catch {
        // Ignore cleanup failures.
      }
      if (error?.code === 'CHECKSUM_MISMATCH' || attempt === retries) break;
      logger?.debug(`Download attempt ${attempt + 1} failed: ${error.message}; retrying...`);
      await sleep(600 * (attempt + 1));
    }
  }

  if (lastError instanceof WonderWrapError) throw lastError;
  throw new WonderWrapError(`Could not download ${name}: ${lastError?.message || 'unknown error'}`, {
    code: 'DOWNLOAD_FAILED',
    hint: `Check your internet connection and try again. URL: ${url}`,
    cause: lastError,
  });
}
