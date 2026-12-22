import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { extractZip } from '../src/util/zip.js';
import { tempDir } from './helpers.js';

/** Build a small ZIP archive in memory (stored + deflated entries). */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const method = entry.method ?? 8;
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(entry.externalAttrs ?? (entry.name.endsWith('/') ? 0x10 : 0), 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuffer, eocd]);
}

test('extractZip extracts stored, deflated and nested entries', async (t) => {
  const dir = await tempDir(t);
  const zipPath = path.join(dir, 'sample.zip');
  const out = path.join(dir, 'out');
  const big = 'wonderwrap '.repeat(500);
  await fs.writeFile(
    zipPath,
    buildZip([
      { name: 'hello.txt', data: 'hello world', method: 0 },
      { name: 'nested/deep.txt', data: big, method: 8 },
      { name: 'empty/', data: '', method: 0 },
      { name: 'bin/data.bin', data: Buffer.from([0, 1, 2, 255]), method: 8 },
    ]),
  );
  const files = await extractZip(zipPath, out);
  assert.deepEqual(files.sort(), ['bin/data.bin', 'hello.txt', 'nested/deep.txt']);
  assert.equal(await fs.readFile(path.join(out, 'hello.txt'), 'utf8'), 'hello world');
  assert.equal(await fs.readFile(path.join(out, 'nested', 'deep.txt'), 'utf8'), big);
  assert.deepEqual([...await fs.readFile(path.join(out, 'bin', 'data.bin'))], [0, 1, 2, 255]);
});

test('extractZip rejects path traversal and absolute entry names', async (t) => {
  const dir = await tempDir(t);
  for (const name of ['../escape.txt', 'a/../../escape.txt', '/absolute.txt', 'C:/windows/evil.txt']) {
    const zipPath = path.join(dir, `${Math.random().toString(36).slice(2)}.zip`);
    await fs.writeFile(zipPath, buildZip([{ name, data: 'evil' }]));
    await assert.rejects(() => extractZip(zipPath, path.join(dir, 'out')), (error) => {
      return error.code === 'ZIP_UNSAFE_PATH';
    });
    await assert.rejects(() => fs.access(path.join(dir, 'escape.txt')));
  }
});

test('extractZip rejects invalid archives and oversize expansion', async (t) => {
  const dir = await tempDir(t);
  const notZip = path.join(dir, 'not.zip');
  await fs.writeFile(notZip, 'definitely not a zip file');
  await assert.rejects(() => extractZip(notZip, path.join(dir, 'out')), (error) => error.code === 'ZIP_INVALID');

  const zipPath = path.join(dir, 'big.zip');
  await fs.writeFile(zipPath, buildZip([{ name: 'big.txt', data: 'x'.repeat(5000) }]));
  await assert.rejects(
    () => extractZip(zipPath, path.join(dir, 'out2'), { maxTotalBytes: 1000 }),
    (error) => error.code === 'ZIP_TOO_LARGE',
  );
});

test('extractZip handles empty archives', async (t) => {
  const dir = await tempDir(t);
  const zipPath = path.join(dir, 'empty.zip');
  await fs.writeFile(zipPath, buildZip([{ name: 'folder/', data: '' }]));
  const files = await extractZip(zipPath, path.join(dir, 'out'));
  assert.deepEqual(files, []);
  assert.equal((await fs.stat(path.join(dir, 'out'))).isDirectory(), true);
  assert.ok(os.tmpdir().length > 0);
});
