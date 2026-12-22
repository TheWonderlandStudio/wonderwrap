import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { WonderWrapError } from '../errors.js';

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

/**
 * Minimal, dependency-free ZIP extractor. Supports stored and deflated entries,
 * which covers Android cmdline-tools, Gradle distributions and JDK archives.
 * Rejects path traversal and absolute paths.
 */
export async function extractZip(zipPath, destDir, { maxTotalBytes = 4 * 1024 * 1024 * 1024 } = {}) {
  const buffer = await fsp.readFile(zipPath);
  const files = [];
  const root = path.resolve(destDir);
  await fsp.mkdir(root, { recursive: true });

  const minEocd = Math.max(0, buffer.length - 65557);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= minEocd; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new WonderWrapError(`Not a valid ZIP archive: ${zipPath}`, { code: 'ZIP_INVALID' });

  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    throw new WonderWrapError('ZIP64 archives are not supported.', { code: 'ZIP_UNSUPPORTED' });
  }
  if (centralOffset + centralSize > buffer.length) {
    throw new WonderWrapError(`Corrupt ZIP archive (central directory out of range): ${zipPath}`, {
      code: 'ZIP_INVALID',
    });
  }

  let cursor = centralOffset;
  let totalBytes = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CENTRAL_SIG) {
      throw new WonderWrapError(`Corrupt ZIP archive (bad central directory at entry ${index}): ${zipPath}`, {
        code: 'ZIP_INVALID',
      });
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const externalAttrs = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLength);
    cursor += 46 + nameLength + extraLength + commentLength;

    if (flags & 0x1) {
      throw new WonderWrapError('Encrypted ZIP entries are not supported.', { code: 'ZIP_UNSUPPORTED' });
    }

    const name = decodeName(rawName, flags).replace(/\\/g, '/');
    const isDirectory = name.endsWith('/') || (externalAttrs & 0x10) !== 0;
    if (isDirectory) continue;

    if (!name || name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.includes('\0')) {
      throw new WonderWrapError(`Refusing unsafe ZIP entry path: ${name}`, { code: 'ZIP_UNSAFE_PATH' });
    }
    const segments = name.split('/');
    if (segments.some((segment) => segment === '..' || segment === '.' || segment === '')) {
      throw new WonderWrapError(`Refusing unsafe ZIP entry path: ${name}`, { code: 'ZIP_UNSAFE_PATH' });
    }

    const target = path.resolve(root, ...segments);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new WonderWrapError(`Refusing unsafe ZIP entry path: ${name}`, { code: 'ZIP_UNSAFE_PATH' });
    }

    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIG) {
      throw new WonderWrapError(`Corrupt ZIP archive (bad local header for ${name}): ${zipPath}`, {
        code: 'ZIP_INVALID',
      });
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new WonderWrapError(`Corrupt ZIP archive (entry data out of range for ${name}): ${zipPath}`, {
        code: 'ZIP_INVALID',
      });
    }
    const compressed = buffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = compressed;
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressed);
      } catch (error) {
        throw new WonderWrapError(`Could not inflate ZIP entry ${name}: ${error.message}`, {
          code: 'ZIP_INVALID',
          cause: error,
        });
      }
    } else {
      throw new WonderWrapError(`Unsupported ZIP compression method ${method} for ${name}.`, {
        code: 'ZIP_UNSUPPORTED',
      });
    }

    if (data.length > uncompressedSize) {
      throw new WonderWrapError(`Corrupt ZIP entry (size mismatch for ${name}): ${zipPath}`, {
        code: 'ZIP_INVALID',
      });
    }
    totalBytes += data.length;
    if (totalBytes > maxTotalBytes) {
      throw new WonderWrapError('ZIP archive expands beyond the allowed size limit.', { code: 'ZIP_TOO_LARGE' });
    }

    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, data);

    const unixMode = (externalAttrs >>> 16) & 0o777;
    if (process.platform !== 'win32' && unixMode) {
      await fsp.chmod(target, unixMode).catch(() => {});
    }
    files.push(segments.join('/'));
  }

  return files;
}

function decodeName(raw, flags) {
  if (flags & 0x800) return raw.toString('utf8');
  // Most archives are ASCII; decode as UTF-8 when valid, otherwise fall back to latin1.
  const utf8 = raw.toString('utf8');
  return utf8.includes('\ufffd') ? raw.toString('latin1') : utf8;
}
