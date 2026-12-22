import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../src/config.js';
import { createSilentLogger } from '../src/logger.js';

/** Create a temporary directory and register cleanup on the test context. */
export async function tempDir(t, prefix = 'wonderwrap-test-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  });
  return dir;
}

export async function writeFile(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
}

export async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

export function makeConfig(overrides = {}, baseDir = process.cwd()) {
  return normalizeConfig(
    {
      name: 'Demo App',
      packageId: 'com.example.demo',
      web: { url: 'https://example.com' },
      ...overrides,
    },
    { baseDir },
  );
}

export const silentLogger = createSilentLogger();

/** Fake Web dist folder with an index.html and one asset. */
export async function makeDist(dir) {
  await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>Demo</title><div id="app">Hello</div>');
  await writeFile(path.join(dir, 'assets', 'app.js'), 'console.log("demo");');
  return dir;
}

/** Valid-looking 1x1 PNG buffer. */
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
