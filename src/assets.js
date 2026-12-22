import path from 'node:path';
import { WonderWrapError } from './errors.js';
import { xcodeColorComponents } from './util/color.js';
import { ensureDir, writeFileEnsure, writeJson } from './util/fs.js';

let sharpPromise;

async function loadSharp() {
  if (!sharpPromise) {
    sharpPromise = import('sharp')
      .then((mod) => mod.default ?? mod)
      .catch((error) => {
        throw new WonderWrapError('The image engine "sharp" could not be loaded.', {
          code: 'ASSET_ENGINE_MISSING',
          hint: 'Reinstall WonderWrap with its dependencies: npm install wonderwrap',
          cause: error,
        });
      });
  }
  return sharpPromise;
}

const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

/**
 * WonderWrap's default app mark: a rounded gradient tile with a bold "W".
 * Rendered as SVG so it stays crisp at every icon size without shipping binaries.
 */
export function defaultIconSvg(config, { rounded = true, glyphOnly = false } = {}) {
  const { primary, background } = config.theme;
  const top = mixHex(primary, '#ffffff', 0.14);
  const bottom = mixHex(primary, background, 0.62);
  const glyph = `
    <g fill="none" stroke="#ffffff" stroke-width="84" stroke-linecap="round" stroke-linejoin="round">
      <path d="M214 302 L342 724 L512 414 L682 724 L810 302"/>
    </g>
    <rect x="424" y="806" width="176" height="30" rx="15" fill="#ffffff" fill-opacity="0.58"/>
    <circle cx="774" cy="242" r="30" fill="#ffffff" fill-opacity="0.9"/>
    <circle cx="252" cy="242" r="18" fill="#ffffff" fill-opacity="0.62"/>`;

  if (glyphOnly) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${glyph}</svg>`;
  }
  const backdrop = rounded
    ? `<rect width="1024" height="1024" rx="228" fill="url(#g)"/>`
    : `<rect width="1024" height="1024" fill="url(#g)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${top}"/>
        <stop offset="1" stop-color="${bottom}"/>
      </linearGradient>
    </defs>
    ${backdrop}${glyph}
  </svg>`;
}

function mixHex(a, b, amount) {
  const parse = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  const ch = (x, y) => Math.round(x + (y - x) * amount).toString(16).padStart(2, '0');
  return `#${ch(ar, br)}${ch(ag, bg)}${ch(ab, bb)}`;
}

function pngOptions() {
  return { compressionLevel: 9, adaptiveFiltering: true, palette: false };
}

async function createCustomIconBase(config, sharp) {
  try {
    // rotate() honours EXIF orientation; density gives SVG sources a high-res raster.
    return sharp(config.icon, { density: 600, animated: false }).rotate();
  } catch (error) {
    throw new WonderWrapError(`Could not read icon "${config.icon}": ${error.message}`, {
      code: 'ICON_INVALID',
      hint: 'Use a valid PNG, JPG, WebP or SVG file.',
      cause: error,
    });
  }
}

/**
 * Render the app icon as a PNG buffer.
 * - app: rounded default tile (or custom art as supplied), transparent allowed
 * - square: opaque full-bleed art for iOS
 * - glyph: transparent, padded foreground for Android adaptive icons
 */
export async function renderIcon(config, size, variant = 'app', { sharp, customBase } = {}) {
  const engine = sharp || (await loadSharp());
  const base = customBase || (config.icon ? await createCustomIconBase(config, engine) : null);

  if (!base) {
    if (variant === 'glyph') {
      return engine(Buffer.from(defaultIconSvg(config, { glyphOnly: true }))).resize(size, size).png(pngOptions()).toBuffer();
    }
    const rounded = variant !== 'square';
    return engine(Buffer.from(defaultIconSvg(config, { rounded }))).resize(size, size).png(pngOptions()).toBuffer();
  }

  if (variant === 'glyph') {
    const innerSize = Math.max(1, Math.round(size * 0.62));
    const inner = await base
      .clone()
      .resize(innerSize, innerSize, { fit: 'contain', background: TRANSPARENT })
      .png(pngOptions())
      .toBuffer();
    return engine({ create: { width: size, height: size, channels: 4, background: TRANSPARENT } })
      .composite([{ input: inner, gravity: 'center' }])
      .png(pngOptions())
      .toBuffer();
  }

  let pipeline = base.clone().resize(size, size, { fit: 'cover', position: 'centre' });
  if (variant === 'square') pipeline = pipeline.flatten({ background: config.theme.background });
  return pipeline.png(pngOptions()).toBuffer();
}

/** Render the launch/splash logo (transparent canvas) for mobile splash screens. */
export async function renderSplashLogo(config, size, { sharp, customBase } = {}) {
  const engine = sharp || (await loadSharp());

  if (config.splash.image) {
    try {
      return await engine(config.splash.image, { density: 384 })
        .rotate()
        .resize(size, size, { fit: 'contain', background: TRANSPARENT })
        .png(pngOptions())
        .toBuffer();
    } catch (error) {
      throw new WonderWrapError(`Could not read splash image "${config.splash.image}": ${error.message}`, {
        code: 'SPLASH_INVALID',
        hint: 'Use a valid PNG, JPG, WebP or SVG file.',
        cause: error,
      });
    }
  }

  if (config.icon) {
    const base = customBase || (await createCustomIconBase(config, engine));
    const innerSize = Math.max(1, Math.round(size * 0.86));
    const inner = await base
      .clone()
      .resize(innerSize, innerSize, { fit: 'contain', background: TRANSPARENT })
      .png(pngOptions())
      .toBuffer();
    return engine({ create: { width: size, height: size, channels: 4, background: TRANSPARENT } })
      .composite([{ input: inner, gravity: 'center' }])
      .png(pngOptions())
      .toBuffer();
  }

  return engine(Buffer.from(defaultIconSvg(config, { rounded: true })))
    .resize(size, size)
    .png(pngOptions())
    .toBuffer();
}

/** Build a Windows .ico containing PNG-compressed images (Vista+ format). */
export function createIco(entries) {
  const images = [...entries].sort((a, b) => a.size - b.size);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const directory = Buffer.alloc(16 * images.length);
  let offset = 6 + directory.length;
  images.forEach((image, index) => {
    if (image.data.length > 0xffffffff) throw new Error('ICO image too large.');
    const base = index * 16;
    directory.writeUInt8(image.size >= 256 ? 0 : image.size, base);
    directory.writeUInt8(image.size >= 256 ? 0 : image.size, base + 1);
    directory.writeUInt8(0, base + 2);
    directory.writeUInt8(0, base + 3);
    directory.writeUInt16LE(1, base + 4);
    directory.writeUInt16LE(32, base + 6);
    directory.writeUInt32LE(image.data.length, base + 8);
    directory.writeUInt32LE(offset, base + 12);
    offset += image.data.length;
  });

  return Buffer.concat([header, directory, ...images.map((image) => image.data)]);
}

/** Build a macOS .icns containing PNG-compressed representations. */
export function createIcns(entries) {
  const chunkTypes = new Map([
    [16, 'icp4'],
    [32, 'icp5'],
    [64, 'icp6'],
    [128, 'ic07'],
    [256, 'ic08'],
    [512, 'ic09'],
    [1024, 'ic10'],
  ]);
  const chunks = [];
  const sorted = [...entries].sort((a, b) => a.size - b.size);
  for (const image of sorted) {
    const type = chunkTypes.get(image.size);
    if (!type) throw new Error(`Unsupported ICNS icon size: ${image.size}`);
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(8 + image.data.length, 4);
    chunks.push(header, image.data);
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

/** Generate Android launcher icons, adaptive foregrounds and splash logo. */
export async function generateAndroidIcons(config, resDir) {
  const sharp = await loadSharp();
  const customBase = config.icon ? await createCustomIconBase(config, sharp) : null;
  const ctx = { sharp, customBase };
  const jobs = [];
  const files = [];
  const densities = [
    ['mdpi', 48, 108],
    ['hdpi', 72, 162],
    ['xhdpi', 96, 216],
    ['xxhdpi', 144, 324],
    ['xxxhdpi', 192, 432],
  ];

  for (const [density, legacySize, foregroundSize] of densities) {
    const legacyDir = path.join(resDir, `mipmap-${density}`);
    const legacy = await renderIcon(config, legacySize, 'app', ctx);
    const foreground = await renderIcon(config, foregroundSize, 'glyph', ctx);
    jobs.push(writeFileEnsure(path.join(legacyDir, 'ic_launcher.png'), legacy));
    jobs.push(writeFileEnsure(path.join(legacyDir, 'ic_launcher_foreground.png'), foreground));
    files.push(path.join(legacyDir, 'ic_launcher.png'), path.join(legacyDir, 'ic_launcher_foreground.png'));
  }

  const adaptiveDir = path.join(resDir, 'mipmap-anydpi-v26');
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
  jobs.push(writeFileEnsure(path.join(adaptiveDir, 'ic_launcher.xml'), adaptiveXml));
  files.push(path.join(adaptiveDir, 'ic_launcher.xml'));

  const splashLogo = await renderSplashLogo(config, 288, ctx);
  const splashPath = path.join(resDir, 'drawable-nodpi', 'splash_logo.png');
  jobs.push(writeFileEnsure(splashPath, splashLogo));
  files.push(splashPath);

  await Promise.all(jobs);
  return files;
}

/** Generate iOS AppIcon, LaunchLogo imageset and LaunchBackground colorset. */
export async function generateIosAssets(config, assetsDir) {
  const sharp = await loadSharp();
  const customBase = config.icon ? await createCustomIconBase(config, sharp) : null;
  const ctx = { sharp, customBase };

  const appIconDir = path.join(assetsDir, 'AppIcon.appiconset');
  const launchDir = path.join(assetsDir, 'LaunchLogo.imageset');
  const colorDir = path.join(assetsDir, 'LaunchBackground.colorset');

  const [icon1024, launch1x, launch2x, launch3x] = await Promise.all([
    renderIcon(config, 1024, 'square', ctx),
    renderSplashLogo(config, 160, ctx),
    renderSplashLogo(config, 320, ctx),
    renderSplashLogo(config, 480, ctx),
  ]);

  const { red, green, blue, alpha } = xcodeColorComponents(config.splash.backgroundColor);

  await Promise.all([
    writeFileEnsure(path.join(appIconDir, 'AppIcon-1024.png'), icon1024),
    writeJson(path.join(appIconDir, 'Contents.json'), {
      images: [{ filename: 'AppIcon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
      info: { author: 'xcode', version: 1 },
    }),
    writeFileEnsure(path.join(launchDir, 'LaunchLogo.png'), launch1x),
    writeFileEnsure(path.join(launchDir, 'LaunchLogo@2x.png'), launch2x),
    writeFileEnsure(path.join(launchDir, 'LaunchLogo@3x.png'), launch3x),
    writeJson(path.join(launchDir, 'Contents.json'), {
      images: [
        { filename: 'LaunchLogo.png', idiom: 'universal', scale: '1x' },
        { filename: 'LaunchLogo@2x.png', idiom: 'universal', scale: '2x' },
        { filename: 'LaunchLogo@3x.png', idiom: 'universal', scale: '3x' },
      ],
      info: { author: 'xcode', version: 1 },
    }),
    writeJson(path.join(colorDir, 'Contents.json'), {
      colors: [
        {
          idiom: 'universal',
          color: {
            'color-space': 'srgb',
            components: { alpha, red, green, blue },
          },
        },
      ],
      info: { author: 'xcode', version: 1 },
    }),
  ]);

  return {
    appIcon: path.join(appIconDir, 'AppIcon-1024.png'),
    launchImages: [
      path.join(launchDir, 'LaunchLogo.png'),
      path.join(launchDir, 'LaunchLogo@2x.png'),
      path.join(launchDir, 'LaunchLogo@3x.png'),
    ],
  };
}

/**
 * Generate the icon set expected by Tauri: PNGs, a multi-size Windows .ico and
 * a macOS .icns. All containers embed PNG data, so no platform tools are needed.
 */
export async function generateDesktopIcons(config, iconsDir) {
  const sharp = await loadSharp();
  const customBase = config.icon ? await createCustomIconBase(config, sharp) : null;
  const ctx = { sharp, customBase };
  await ensureDir(iconsDir);

  const rasterSizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
  const buffers = new Map();
  const rendered = await Promise.all(rasterSizes.map((size) => renderIcon(config, size, 'app', ctx)));
  rasterSizes.forEach((size, index) => buffers.set(size, rendered[index]));

  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const ico = createIco(icoSizes.map((size) => ({ size, data: buffers.get(size) })));
  const icnsSizes = [16, 32, 64, 128, 256, 512, 1024];
  const icns = createIcns(icnsSizes.map((size) => ({ size, data: buffers.get(size) })));

  await Promise.all([
    writeFileEnsure(path.join(iconsDir, '32x32.png'), buffers.get(32)),
    writeFileEnsure(path.join(iconsDir, '128x128.png'), buffers.get(128)),
    writeFileEnsure(path.join(iconsDir, '128x128@2x.png'), buffers.get(256)),
    writeFileEnsure(path.join(iconsDir, 'icon.png'), buffers.get(512)),
    writeFileEnsure(path.join(iconsDir, 'icon.ico'), ico),
    writeFileEnsure(path.join(iconsDir, 'icon.icns'), icns),
  ]);

  return {
    png32: path.join(iconsDir, '32x32.png'),
    png128: path.join(iconsDir, '128x128.png'),
    png256: path.join(iconsDir, '128x128@2x.png'),
    png512: path.join(iconsDir, 'icon.png'),
    ico: path.join(iconsDir, 'icon.ico'),
    icns: path.join(iconsDir, 'icon.icns'),
  };
}
