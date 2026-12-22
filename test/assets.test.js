import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
  createIcns,
  createIco,
  generateAndroidIcons,
  generateDesktopIcons,
  generateIosAssets,
} from '../src/assets.js';
import { exists, makeConfig, tempDir } from './helpers.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngOfSize(size) {
  return Buffer.concat([PNG_SIGNATURE, Buffer.from(`fake-${size}`)]);
}

test('createIco writes a valid ICONDIR with PNG entries', () => {
  const ico = createIco([
    { size: 32, data: pngOfSize(32) },
    { size: 16, data: pngOfSize(16) },
    { size: 256, data: pngOfSize(256) },
  ]);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 3);
  // Entries are sorted by size ascending; 256 is encoded as 0.
  const entries = [0, 1, 2].map((index) => {
    const base = 6 + index * 16;
    return {
      width: ico.readUInt8(base),
      height: ico.readUInt8(base + 1),
      planes: ico.readUInt16LE(base + 4),
      bpp: ico.readUInt16LE(base + 6),
      bytes: ico.readUInt32LE(base + 8),
      offset: ico.readUInt32LE(base + 12),
    };
  });
  assert.deepEqual(entries.map((entry) => entry.width), [16, 32, 0]);
  assert.deepEqual(entries.map((entry) => entry.bytes), [pngOfSize(16).length, pngOfSize(32).length, pngOfSize(256).length]);
  for (const entry of entries) {
    assert.equal(entry.planes, 1);
    assert.equal(entry.bpp, 32);
    assert.ok(ico.subarray(entry.offset, entry.offset + 8).equals(PNG_SIGNATURE));
  }
  assert.equal(entries[2].offset + entries[2].bytes, ico.length);
});

test('createIcns writes a valid ICNS container with typed chunks', () => {
  const sizes = [16, 32, 64, 128, 256, 512, 1024];
  const icns = createIcns(sizes.map((size) => ({ size, data: pngOfSize(size) })));
  assert.equal(icns.subarray(0, 4).toString('ascii'), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
  let cursor = 8;
  const types = [];
  for (const size of sizes) {
    const type = icns.subarray(cursor, cursor + 4).toString('ascii');
    const length = icns.readUInt32BE(cursor + 4);
    assert.equal(length, 8 + pngOfSize(size).length);
    assert.ok(icns.subarray(cursor + 8, cursor + 16).equals(PNG_SIGNATURE));
    types.push(type);
    cursor += length;
  }
  assert.equal(cursor, icns.length);
  assert.deepEqual(types, ['icp4', 'icp5', 'icp6', 'ic07', 'ic08', 'ic09', 'ic10']);
  assert.throws(() => createIcns([{ size: 100, data: pngOfSize(100) }]), /Unsupported ICNS icon size/);
});

test('generateAndroidIcons produces legacy, adaptive and splash assets', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig();
  const resDir = path.join(dir, 'res');
  const files = await generateAndroidIcons(config, resDir);
  assert.ok(files.length >= 12);
  for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    for (const name of ['ic_launcher.png', 'ic_launcher_foreground.png']) {
      const file = path.join(resDir, `mipmap-${density}`, name);
      assert.ok(await exists(file), `${file} should exist`);
      const data = await fs.readFile(file);
      assert.ok(data.subarray(0, 8).equals(PNG_SIGNATURE));
    }
  }
  const legacy = await fs.readFile(path.join(resDir, 'mipmap-xxxhdpi', 'ic_launcher.png'));
  const foreground = await fs.readFile(path.join(resDir, 'mipmap-xxxhdpi', 'ic_launcher_foreground.png'));
  assert.equal(legacy.readUInt32BE(16), 192);
  assert.equal(legacy.readUInt32BE(20), 192);
  assert.equal(foreground.readUInt32BE(16), 432);
  const splash = await fs.readFile(path.join(resDir, 'drawable-nodpi', 'splash_logo.png'));
  assert.equal(splash.readUInt32BE(16), 288);
  const adaptive = await fs.readFile(path.join(resDir, 'mipmap-anydpi-v26', 'ic_launcher.xml'), 'utf8');
  assert.match(adaptive, /<adaptive-icon/);
  assert.match(adaptive, /@color\/ic_launcher_background/);
  assert.match(adaptive, /@mipmap\/ic_launcher_foreground/);
});

test('generateDesktopIcons produces PNGs, ICO and ICNS at the expected dimensions', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({ theme: { primary: '#10b981' } });
  const iconsDir = path.join(dir, 'icons');
  const result = await generateDesktopIcons(config, iconsDir);
  for (const key of ['png32', 'png128', 'png256', 'png512', 'ico', 'icns']) {
    assert.ok(await exists(result[key]), `${key} should exist`);
  }
  const png32 = await fs.readFile(path.join(iconsDir, '32x32.png'));
  assert.equal(png32.readUInt32BE(16), 32);
  assert.equal(png32.readUInt32BE(20), 32);
  const png256 = await fs.readFile(path.join(iconsDir, '128x128@2x.png'));
  assert.equal(png256.readUInt32BE(16), 256);
  const ico = await fs.readFile(path.join(iconsDir, 'icon.ico'));
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 7);
  const icns = await fs.readFile(path.join(iconsDir, 'icon.icns'));
  assert.equal(icns.subarray(0, 4).toString('ascii'), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
  // The ICNS must embed a 1024px PNG (App Store / Retina quality).
  assert.ok(icns.includes(Buffer.from([0x69, 0x63, 0x31, 0x30])), 'expected an ic10 chunk');
});

test('generateIosAssets produces the AppIcon, LaunchLogo and LaunchBackground catalog', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({ splash: null, theme: { background: '#0f172a' } });
  const assetsDir = path.join(dir, 'Assets.xcassets');
  const result = await generateIosAssets(config, assetsDir);
  const icon = await fs.readFile(result.appIcon);
  assert.equal(icon.readUInt32BE(16), 1024);
  assert.equal(icon.readUInt32BE(20), 1024);
  assert.equal(result.launchImages.length, 3);
  const iconContents = JSON.parse(await fs.readFile(path.join(assetsDir, 'AppIcon.appiconset', 'Contents.json'), 'utf8'));
  assert.equal(iconContents.images[0].filename, 'AppIcon-1024.png');
  assert.equal(iconContents.images[0].size, '1024x1024');
  const colorContents = JSON.parse(await fs.readFile(path.join(assetsDir, 'LaunchBackground.colorset', 'Contents.json'), 'utf8'));
  assert.equal(colorContents.colors[0].color['color-space'], 'srgb');
});
