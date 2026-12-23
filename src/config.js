import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  CONFIG_FILENAMES,
  DEFAULT_FORMATS,
  FORMAT_ALIASES,
  PACKAGE_ID_RE,
  TARGET_ALIASES,
  TARGET_FORMATS,
  TARGETS,
  TOOL_VERSIONS,
  VERSION_RE,
} from './constants.js';
import { ConfigError, UsageError } from './errors.js';
import { normalizeHex } from './util/color.js';
import { versionCodeFrom } from './util/fs.js';

const TOP_LEVEL_KEYS = new Set([
  'name',
  'packageId',
  'version',
  'description',
  'author',
  'homepage',
  'web',
  'icon',
  'splash',
  'theme',
  'orientation',
  'outputDir',
  'workDir',
  'autoSetup',
  'hooks',
  'android',
  'ios',
  'windows',
  'macos',
  'linux',
]);

const ICON_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.avif', '.tif', '.tiff']);
const ORIENTATIONS = ['any', 'portrait', 'landscape'];
const IOS_EXPORT_METHODS = ['development', 'ad-hoc', 'app-store-connect', 'enterprise'];

/** Identity helper that gives editors type checking inside JS config files. */
export function defineConfig(config) {
  return config;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(field, message) {
  throw new ConfigError(`"${field}" ${message}`);
}

function assertObject(value, field) {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) fail(field, 'must be an object.');
  return value;
}

function assertKnownKeys(object, allowed, field) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      const suggestion = closest(key, allowed);
      fail(
        `${field}.${key}`,
        `is not a supported option.${suggestion ? ` Did you mean "${suggestion}"?` : ''} Supported: ${allowed.join(', ')}.`,
      );
    }
  }
}

function closest(input, options) {
  let best = null;
  let bestScore = Infinity;
  for (const option of options) {
    const score = levenshtein(input.toLowerCase(), option.toLowerCase());
    if (score < bestScore) {
      bestScore = score;
      best = option;
    }
  }
  return bestScore <= Math.max(1, Math.floor(input.length / 3)) ? best : null;
}

function levenshtein(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return rows[a.length][b.length];
}

function normalizeColor(value, field, fallback) {
  if (value === undefined || value === null) return fallback;
  try {
    return normalizeHex(value, { field });
  } catch (error) {
    throw new ConfigError(error.message);
  }
}

function normalizeHooks(value) {
  const hooks = assertObject(value, 'hooks');
  assertKnownKeys(hooks, ['beforeBuild', 'afterBuild'], 'hooks');
  const normalize = (entry, field) => {
    if (entry === undefined || entry === null) return [];
    const list = Array.isArray(entry) ? entry : [entry];
    for (const command of list) {
      if (typeof command !== 'string' || !command.trim()) fail(field, 'must be a non-empty string or an array of them.');
    }
    return list.map((command) => command.trim());
  };
  return {
    beforeBuild: normalize(hooks.beforeBuild, 'hooks.beforeBuild'),
    afterBuild: normalize(hooks.afterBuild, 'hooks.afterBuild'),
  };
}

function isSameOrInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  if (rel === '') return true;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function assertFile(file, field) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    fail(field, `was not found at "${file}".`);
  }
  if (!stat.isFile()) fail(field, `must point to a file (received "${file}").`);
}

function normalizeAssetPath(value, field, baseDir) {
  if (typeof value !== 'string' || !value.trim()) fail(field, 'must be a path to an image file.');
  const resolved = path.resolve(baseDir, value.trim());
  const ext = path.extname(resolved).toLowerCase();
  if (!ICON_EXTENSIONS.has(ext)) {
    fail(field, `uses an unsupported image type "${ext || '(none)'}". Use PNG, JPG, WebP, SVG, GIF, AVIF or TIFF.`);
  }
  assertFile(resolved, field);
  return resolved;
}

export function normalizeFormats(target, value, field = `${target}.formats`) {
  if (!TARGET_FORMATS[target]) throw new ConfigError(`Unknown target "${target}".`);
  let input = value;
  if (input === undefined || input === null) input = DEFAULT_FORMATS[target];
  if (typeof input === 'string') input = input.split(',');
  if (!Array.isArray(input) || input.length === 0) {
    fail(field, `must be a non-empty array. Supported: ${TARGET_FORMATS[target].join(', ')}.`);
  }
  const aliases = FORMAT_ALIASES[target];
  const result = [];
  for (const item of input) {
    if (typeof item !== 'string') fail(field, 'must contain only strings.');
    const normalized = aliases[item.trim().toLowerCase()];
    if (!normalized) {
      fail(
        field,
        `contains unsupported format "${item}" for ${target}. Supported: ${TARGET_FORMATS[target].join(', ')}.`,
      );
    }
    if (!result.includes(normalized)) result.push(normalized);
  }
  return result;
}

function normalizePermissions(value) {
  if (value === undefined || value === null) return ['android.permission.INTERNET'];
  if (!Array.isArray(value)) fail('android.permissions', 'must be an array of Android permission names.');
  const permissions = ['android.permission.INTERNET'];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) {
      fail('android.permissions', 'must contain non-empty permission names such as "CAMERA".');
    }
    let permission = item.trim();
    if (!permission.includes('.')) permission = `android.permission.${permission.toUpperCase()}`;
    if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(permission)) {
      fail('android.permissions', `contains invalid permission "${item}".`);
    }
    if (!permissions.includes(permission)) permissions.push(permission);
  }
  return permissions;
}

function normalizeAndroid(raw, version, baseDir) {
  const android = assertObject(raw, 'android');
  assertKnownKeys(
    android,
    ['formats', 'minSdk', 'targetSdk', 'versionCode', 'permissions', 'signing', 'buildToolsVersion'],
    'android',
  );

  const targetSdk = android.targetSdk ?? TOOL_VERSIONS.androidCompileSdk;
  if (!Number.isInteger(targetSdk) || targetSdk < 24 || targetSdk > TOOL_VERSIONS.androidCompileSdk) {
    fail('android.targetSdk', `must be an integer between 24 and ${TOOL_VERSIONS.androidCompileSdk}.`);
  }
  const minSdk = android.minSdk ?? 24;
  if (!Number.isInteger(minSdk) || minSdk < 21 || minSdk > targetSdk) {
    fail('android.minSdk', `must be an integer between 21 and targetSdk (${targetSdk}).`);
  }
  const defaultVersionCode = versionCodeFrom(version);
  const versionCode = android.versionCode ?? defaultVersionCode;
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2100000000) {
    fail('android.versionCode', 'must be an integer between 1 and 2100000000.');
  }
  const buildToolsVersion = android.buildToolsVersion ?? TOOL_VERSIONS.androidBuildTools;
  if (typeof buildToolsVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(buildToolsVersion)) {
    fail('android.buildToolsVersion', 'must look like "36.0.0".');
  }

  let signing = null;
  if (android.signing !== undefined && android.signing !== null) {
    const s = assertObject(android.signing, 'android.signing');
    assertKnownKeys(
      s,
      ['keystore', 'storePassword', 'keyPassword', 'keyAlias', 'storePasswordEnv', 'keyPasswordEnv'],
      'android.signing',
    );
    if (typeof s.keystore !== 'string' || !s.keystore.trim()) {
      fail('android.signing.keystore', 'is required when android.signing is set.');
    }
    if (typeof s.keyAlias !== 'string' || !s.keyAlias.trim()) {
      fail('android.signing.keyAlias', 'is required when android.signing is set.');
    }
    for (const envField of ['storePasswordEnv', 'keyPasswordEnv']) {
      if (s[envField] !== undefined && (typeof s[envField] !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(s[envField]))) {
        fail(`android.signing.${envField}`, 'must be an environment variable name.');
      }
    }
    for (const passField of ['storePassword', 'keyPassword']) {
      if (s[passField] !== undefined && typeof s[passField] !== 'string') {
        fail(`android.signing.${passField}`, 'must be a string.');
      }
    }
    if (!s.storePassword && !s.storePasswordEnv) {
      fail('android.signing.storePassword', 'or "storePasswordEnv" is required when android.signing is set.');
    }
    const keystorePath = path.resolve(baseDir, s.keystore);
    signing = {
      keystore: keystorePath,
      keyAlias: s.keyAlias.trim(),
      storePassword: s.storePassword ?? null,
      storePasswordEnv: s.storePasswordEnv ?? null,
      keyPassword: s.keyPassword ?? null,
      keyPasswordEnv: s.keyPasswordEnv ?? null,
    };
  }

  return {
    formats: normalizeFormats('android', android.formats, 'android.formats'),
    minSdk,
    targetSdk,
    compileSdk: targetSdk,
    versionCode,
    permissions: normalizePermissions(android.permissions),
    signing,
    buildToolsVersion,
  };
}

function normalizeIos(raw) {
  const ios = assertObject(raw, 'ios');
  assertKnownKeys(ios, ['formats', 'deploymentTarget', 'teamId', 'exportMethod', 'buildNumber'], 'ios');
  const deploymentTarget = String(ios.deploymentTarget ?? '15.0');
  const targetMatch = /^(\d+)(?:\.(\d+))?$/.exec(deploymentTarget);
  const targetMajor = targetMatch ? Number(targetMatch[1]) : NaN;
  if (!targetMatch || targetMajor < 13 || targetMajor > 30) {
    fail('ios.deploymentTarget', 'must be a version between 13.0 and 30.0, for example "15.0".');
  }
  let teamId = ios.teamId ?? null;
  if (teamId !== null) {
    if (typeof teamId !== 'string' || !/^[A-Za-z0-9]{10}$/.test(teamId)) {
      fail('ios.teamId', 'must be a 10-character Apple Developer Team ID, or omitted for an unsigned IPA.');
    }
  }
  const exportMethod = ios.exportMethod ?? 'development';
  if (!IOS_EXPORT_METHODS.includes(exportMethod)) {
    fail('ios.exportMethod', `must be one of: ${IOS_EXPORT_METHODS.join(', ')}.`);
  }
  const buildNumber = String(ios.buildNumber ?? '1');
  if (!/^\d+(\.\d+){0,2}$/.test(buildNumber)) {
    fail('ios.buildNumber', 'must contain one to three dot-separated numbers, for example "1" or "1.0.0".');
  }
  return {
    formats: normalizeFormats('ios', ios.formats, 'ios.formats'),
    deploymentTarget: targetMatch[2] !== undefined ? deploymentTarget : `${targetMatch[1]}.0`,
    teamId,
    exportMethod,
    buildNumber,
  };
}

function normalizeSimplePlatform(raw, target, allowedKeys) {
  const section = assertObject(raw, target);
  assertKnownKeys(section, ['formats', ...allowedKeys], target);
  return { ...section, formats: normalizeFormats(target, section.formats, `${target}.formats`) };
}

/**
 * Validate and fill defaults for a raw config object. All relative paths are
 * resolved against `baseDir` (the config file's directory).
 */
export function normalizeConfig(rawInput, { baseDir = process.cwd() } = {}) {
  if (!isPlainObject(rawInput)) throw new ConfigError('The WonderWrap config must export an object.');

  const raw = { ...rawInput };
  assertKnownKeys(raw, [...TOP_LEVEL_KEYS], 'config');

  if (typeof raw.name !== 'string' || !raw.name.trim()) fail('name', 'is required and must be a non-empty string.');
  const name = raw.name.trim();
  if (name.length > 80) fail('name', 'must be 80 characters or fewer.');
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name) || name === '.' || name === '..') {
    fail('name', 'contains characters that are not allowed in application names (< > : " / \\ | ? *).');
  }

  if (typeof raw.packageId !== 'string' || !raw.packageId.trim()) {
    fail('packageId', 'is required, for example "com.example.myapp".');
  }
  const packageId = raw.packageId.trim();
  if (!PACKAGE_ID_RE.test(packageId)) {
    fail(
      'packageId',
      'must be a reverse-DNS identifier with at least two segments, each starting with a letter and using only letters and digits (for example "com.example.myapp").',
    );
  }
  if (packageId.length > 150) fail('packageId', 'must be 150 characters or fewer.');

  const version = raw.version === undefined ? '1.0.0' : String(raw.version);
  if (!VERSION_RE.test(version)) {
    fail('version', 'must use three numeric parts such as "1.0.0" (pre-release suffixes are not supported by all stores).');
  }
  const [, minorPart, patchPart] = version.split('.').map((part) => Number.parseInt(part, 10));
  if (minorPart > 99 || patchPart > 99) {
    fail('version', 'must keep minor and patch numbers between 0 and 99 so the Android versionCode stays unique.');
  }
  if (versionCodeFrom(version) > 2100000000) fail('version', 'is too large for Android versionCode.');

  const description =
    raw.description === undefined ? `${name}, packaged with WonderWrap` : String(raw.description).trim();
  if (description.length > 400) fail('description', 'must be 400 characters or fewer.');
  const author = raw.author === undefined ? 'TheWonderlandStudio' : String(raw.author).trim();
  if (typeof author !== 'string' || author.length > 150) fail('author', 'must be a string of 150 characters or fewer.');

  let homepage = null;
  if (raw.homepage !== undefined && raw.homepage !== null) {
    if (typeof raw.homepage !== 'string') fail('homepage', 'must be an https URL.');
    try {
      const parsed = new URL(raw.homepage);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
      homepage = parsed.href;
    } catch {
      fail('homepage', 'must be a valid http(s) URL.');
    }
  }

  const themeRaw = assertObject(raw.theme, 'theme');
  assertKnownKeys(themeRaw, ['background', 'primary'], 'theme');
  const theme = {
    background: normalizeColor(themeRaw.background, 'theme.background', '#0f172a'),
    primary: normalizeColor(themeRaw.primary, 'theme.primary', '#6366f1'),
  };

  const orientation = raw.orientation ?? 'any';
  if (!ORIENTATIONS.includes(orientation)) {
    fail('orientation', `must be one of: ${ORIENTATIONS.join(', ')}.`);
  }

  if (raw.outputDir !== undefined && (typeof raw.outputDir !== 'string' || !raw.outputDir.trim())) {
    fail('outputDir', 'must be a non-empty directory path.');
  }
  if (raw.workDir !== undefined && (typeof raw.workDir !== 'string' || !raw.workDir.trim())) {
    fail('workDir', 'must be a non-empty directory path.');
  }
  const outputDir = path.resolve(baseDir, raw.outputDir ?? 'wonderwrap-dist');
  const workDir = path.resolve(baseDir, raw.workDir ?? '.wonderwrap');
  if (isSameOrInside(baseDir, outputDir)) {
    fail('outputDir', 'must be a subdirectory of the project, not the project directory or one of its parents (for example "wonderwrap-dist").');
  }
  if (isSameOrInside(baseDir, workDir)) {
    fail('workDir', 'must be a subdirectory of the project, not the project directory or one of its parents (for example ".wonderwrap").');
  }
  if (isSameOrInside(outputDir, workDir) || isSameOrInside(workDir, outputDir)) {
    fail('outputDir', 'and "workDir" must not overlap or contain each other.');
  }

  let icon = null;
  if (raw.icon !== undefined && raw.icon !== null) {
    icon = normalizeAssetPath(raw.icon, 'icon', baseDir);
  }

  let splash = { image: null, backgroundColor: theme.background };
  if (raw.splash !== undefined && raw.splash !== null) {
    if (typeof raw.splash === 'string') {
      splash = {
        image: normalizeAssetPath(raw.splash, 'splash', baseDir),
        backgroundColor: theme.background,
      };
    } else {
      const s = assertObject(raw.splash, 'splash');
      assertKnownKeys(s, ['image', 'backgroundColor'], 'splash');
      splash = {
        image: s.image === undefined || s.image === null ? null : normalizeAssetPath(s.image, 'splash.image', baseDir),
        backgroundColor: normalizeColor(s.backgroundColor, 'splash.backgroundColor', theme.background),
      };
    }
  }

  if (raw.autoSetup !== undefined && typeof raw.autoSetup !== 'boolean') {
    fail('autoSetup', 'must be true or false.');
  }
  const autoSetup = raw.autoSetup ?? true;
  const hooks = normalizeHooks(raw.hooks);

  if (raw.web === undefined || raw.web === null) {
    fail('web', 'is required. Provide { url: "https://..." } or { dist: "./dist" }.');
  }
  const webRaw = typeof raw.web === 'string' ? (/^https?:\/\//i.test(raw.web) ? { url: raw.web } : { dist: raw.web }) : raw.web;
  if (!isPlainObject(webRaw)) fail('web', 'must be an object like { url: "https://..." } or { dist: "./dist" }.');
  assertKnownKeys(webRaw, ['url', 'dist', 'buildCommand', 'entry', 'index', 'entryFile', 'indexFile', 'entryPath', 'indexPath', 'main'], 'web');
  const hasUrl = webRaw.url !== undefined && webRaw.url !== null;
  const hasDist = webRaw.dist !== undefined && webRaw.dist !== null;
  if (hasUrl === hasDist) fail('web', 'must define exactly one of "url" (remote web app) or "dist" (local production build).');

  let web;
  if (hasUrl) {
    if (typeof webRaw.url !== 'string' || !webRaw.url.trim()) fail('web.url', 'must be an http(s) URL.');
    let parsed;
    try {
      parsed = new URL(webRaw.url.trim());
    } catch {
      fail('web.url', 'must be a valid URL, for example "https://app.example.com".');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) fail('web.url', 'must use http or https.');
    if (parsed.username || parsed.password) fail('web.url', 'must not contain embedded credentials.');
    if (webRaw.buildCommand !== undefined) fail('web.buildCommand', 'is only supported when "web.dist" is used.');
    const entryKeys = ['entry', 'index', 'entryFile', 'indexFile', 'entryPath', 'indexPath', 'main'];
    for (const key of entryKeys) {
      if (webRaw[key] !== undefined) fail(`web.${key}`, 'is only supported when "web.dist" is used.');
    }
    web = { mode: 'url', url: parsed.href, dist: null, buildCommand: null };
  } else {
    if (typeof webRaw.dist !== 'string' || !webRaw.dist.trim()) fail('web.dist', 'must be a directory path.');
    const dist = path.resolve(baseDir, webRaw.dist.trim());
    if (isSameOrInside(baseDir, dist)) {
      fail('web.dist', 'must not be the project root or one of its parents. Point it at your production build folder, such as "dist".');
    }
    if (isSameOrInside(dist, workDir)) {
      fail('web.dist', 'must not be inside "workDir" (.wonderwrap), because that directory is managed by WonderWrap.');
    }
    if (isSameOrInside(dist, outputDir) || isSameOrInside(outputDir, dist)) {
      fail('web.dist', 'must not overlap with "outputDir".');
    }
    if (isSameOrInside(workDir, dist)) {
      fail('web.dist', 'must not contain "workDir". Choose the built site folder itself.');
    }
    let buildCommand = null;
    if (webRaw.buildCommand !== undefined && webRaw.buildCommand !== null) {
      if (typeof webRaw.buildCommand !== 'string' || !webRaw.buildCommand.trim()) {
        fail('web.buildCommand', 'must be a non-empty shell command.');
      }
      buildCommand = webRaw.buildCommand.trim();
    }
    const entryKeys = ['entry', 'index', 'entryFile', 'indexFile', 'entryPath', 'indexPath', 'main'];
    let entryKey = null;
    let entryRaw = null;
    for (const key of entryKeys) {
      if (webRaw[key] !== undefined && webRaw[key] !== null) {
        entryKey = key;
        entryRaw = webRaw[key];
        break;
      }
    }
    let entry = null;
    if (entryRaw !== null) {
      if (typeof entryRaw !== 'string' || !entryRaw.trim()) {
        fail(`web.${entryKey}`, 'must be a path to an HTML file, for example "index.html".');
      }
      entry = path.resolve(dist, entryRaw.trim());
    }
    web = { mode: 'dist', url: null, dist, buildCommand };
    if (entry) {
      web.entry = entry;
      web.index = entry;
      if (entryKey && entryKey !== 'entry' && entryKey !== 'index') web[entryKey] = entry;
    }
  }

  const android = normalizeAndroid(raw.android, version, baseDir);
  const ios = normalizeIos(raw.ios);
  const windows = normalizeSimplePlatform(raw.windows, 'windows', []);
  const macos = normalizeSimplePlatform(raw.macos, 'macos', []);
  const linux = normalizeSimplePlatform(raw.linux, 'linux', []);

  return {
    name,
    packageId,
    version,
    description,
    author,
    homepage,
    web,
    icon,
    splash,
    theme,
    orientation,
    outputDir,
    workDir,
    autoSetup,
    hooks,
    android,
    ios,
    windows,
    macos,
    linux,
    configDir: path.resolve(baseDir),
  };
}

/** Resolve the path to a config file, optionally walking up parent directories. */
export function resolveConfigPath({ cwd = process.cwd(), configPath } = {}) {
  if (configPath) {
    const candidate = path.resolve(cwd, configPath);
    if (!fs.existsSync(candidate)) throw new ConfigError(`Config file not found: ${candidate}`);
    if (!fs.statSync(candidate).isFile()) throw new ConfigError(`Config path is not a file: ${candidate}`);
    return candidate;
  }
  let dir = path.resolve(cwd);
  for (;;) {
    for (const name of CONFIG_FILENAMES) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

async function loadRawConfig(file) {
  const ext = path.extname(file).toLowerCase();
  try {
    if (ext === '.json') {
      return JSON.parse(await fs.promises.readFile(file, 'utf8'));
    }
    if (ext === '.cjs') {
      const require = createRequire(import.meta.url);
      const resolved = require.resolve(file);
      delete require.cache[resolved];
      return require(resolved);
    }
    const url = `${pathToFileURL(file).href}?wonderwrap=${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      const mod = await import(url);
      return mod.default ?? mod;
    } catch (error) {
      // A `.js` file in a project without "type": "module" might be CommonJS.
      if (ext === '.js' && error?.code !== 'ERR_MODULE_NOT_FOUND') {
        try {
          const require = createRequire(import.meta.url);
          const resolved = require.resolve(file);
          delete require.cache[resolved];
          return require(resolved);
        } catch {
          throw error;
        }
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`Could not load ${path.basename(file)}: ${error.message}`, { cause: error });
  }
}

/**
 * Find, load and validate a WonderWrap config.
 * Returns `{ config, path, dir }`, or `null` when no config exists and
 * `required` is false.
 */
export async function loadConfig({ cwd = process.cwd(), configPath, required = true } = {}) {
  const file = resolveConfigPath({ cwd, configPath });
  if (!file) {
    if (!required) return null;
    throw new ConfigError('No WonderWrap config found.', {
      hint: 'Run "wonderwrap init" to create wonderwrap.config.mjs, or pass --config <file>.',
    });
  }
  const raw = await loadRawConfig(file);
  try {
    const config = normalizeConfig(raw, { baseDir: path.dirname(file) });
    return { config, path: file, dir: path.dirname(file) };
  } catch (error) {
    if (error instanceof ConfigError) {
      throw new ConfigError(`${path.basename(file)}: ${error.message}`, { hint: error.hint, cause: error });
    }
    throw error;
  }
}

/** Expand CLI target names ("all", aliases) into a deduplicated target list. */
export function expandTargets(input) {
  const list = Array.isArray(input) ? input : input === undefined || input === null ? [] : [input];
  if (list.length === 0) return [];
  const result = [];
  for (const raw of list) {
    if (typeof raw !== 'string' || !raw.trim()) throw new UsageError('Target names must be non-empty strings.');
    for (const part of raw.split(',')) {
      const key = part.trim().toLowerCase();
      if (!key) continue;
      const target = TARGET_ALIASES[key];
      if (!target) {
        throw new UsageError(`Unknown target "${part.trim()}".`, {
          hint: `Supported targets: ${TARGETS.join(', ')}, all.`,
        });
      }
      const expanded = target === 'all' ? TARGETS : [target];
      for (const item of expanded) {
        if (!result.includes(item)) result.push(item);
      }
    }
  }
  return result;
}

/** Resolve formats for one target, applying a CLI override when provided. */
export function resolveTargetFormats(config, target, override) {
  if (override !== undefined && override !== null && override !== '') {
    return normalizeFormats(target, typeof override === 'string' ? override.split(',') : override, `--format (${target})`);
  }
  return [...config[target].formats];
}
