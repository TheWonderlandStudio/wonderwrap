import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export async function pathExists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

export function pathExistsSync(target) {
  try {
    fs.accessSync(target);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

export async function writeFileEnsure(file, data) {
  await ensureDir(path.dirname(file));
  await fsp.writeFile(file, data);
  return file;
}

export async function readJson(file) {
  return JSON.parse(await fsp.readFile(file, 'utf8'));
}

export async function writeJson(file, value) {
  return writeFileEnsure(file, `${JSON.stringify(value, null, 2)}\n`);
}

export async function remove(target) {
  await fsp.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

export async function emptyDir(dir) {
  await remove(dir);
  await ensureDir(dir);
  return dir;
}

/** Replace `dest` with a fresh copy of `src`. */
export async function copyDir(src, dest) {
  await emptyDir(dest);
  await fsp.cp(src, dest, { recursive: true, force: true, dereference: true });
  return dest;
}

export async function walkFiles(dir, { filter } = {}) {
  const results = [];
  async function walk(current) {
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && (!filter || filter(full, entry))) results.push(full);
    }
  }
  await walk(dir);
  return results;
}

export async function dirSize(dir) {
  let total = 0;
  async function walk(current) {
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        try {
          total += (await fsp.stat(full)).size;
        } catch {
          // Ignore files that disappear mid-scan.
        }
      }
    }
  }
  await walk(dir);
  return total;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 100 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}

export function slugify(value, fallback = 'app') {
  const slug = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  return slug || fallback;
}

/** CamelCase identifier from arbitrary app names (Android resource/project names). */
export function identifierFromName(value, fallback = 'WonderWrapApp') {
  const parts = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  let id = parts.map((part) => part[0].toUpperCase() + part.slice(1)).join('');
  if (!id || /^[0-9]/.test(id)) id = `${fallback}${id}`;
  return id;
}

export function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Escape a value for a Java string literal (without surrounding quotes). */
export function escapeJava(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

/** Serialize a value for a Gradle single-quoted string literal. */
export function escapeGradle(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n');
}

/** Escape a Java .properties value. */
export function escapeProperties(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .replace(/([=:#! ])/g, '\\$1');
}

export function toPosix(value) {
  return String(value).replace(/\\/g, '/');
}

/** Normalise a version string into a positive Android versionCode. */
export function versionCodeFrom(version) {
  const [major, minor, patch] = String(version).split('.').map((part) => Number.parseInt(part, 10));
  return major * 10000 + minor * 100 + patch;
}

export function stamp(date = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function truncate(value, length) {
  const text = String(value ?? '');
  return text.length <= length ? text : `${text.slice(0, Math.max(0, length - 1))}…`;
}

export function safeFileName(value, fallback = 'app') {
  const name = String(value ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  return name || fallback;
}
