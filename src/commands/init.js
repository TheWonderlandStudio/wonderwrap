import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { CONFIG_FILENAMES, PACKAGE_ID_RE, VERSION_RE } from '../constants.js';
import { normalizeConfig } from '../config.js';
import { ConfigError, UsageError, WonderWrapError } from '../errors.js';
import { createLogger } from '../logger.js';
import { isInteractive, createPrompter } from '../util/prompt.js';
import { ensureDir } from '../util/fs.js';

function toPackageSegment(value) {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!cleaned) return 'app';
  return /^[a-z]/.test(cleaned) ? cleaned : `app${cleaned}`;
}

function titleCase(value) {
  return String(value || '')
    .replace(/[-_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

async function detectProject(targetDir) {
  const info = {
    hasPackageJson: false,
    defaultName: titleCase(path.basename(targetDir)) || 'My App',
    defaultPackageId: `com.example.${toPackageSegment(path.basename(targetDir))}`,
    defaultVersion: '1.0.0',
    buildCommand: null,
    hasDist: false,
  };

  try {
    const pkg = JSON.parse(await fsp.readFile(path.join(targetDir, 'package.json'), 'utf8'));
    info.hasPackageJson = true;
    const rawName = typeof pkg.name === 'string' ? pkg.name.replace(/^@[^/]+\//, '') : '';
    if (rawName) {
      info.defaultName = titleCase(rawName).slice(0, 80) || info.defaultName;
      const scope = /^@([^/]+)\//.exec(pkg.name)?.[1];
      if (scope) info.defaultPackageId = `com.${toPackageSegment(scope)}.${toPackageSegment(rawName)}`;
      else info.defaultPackageId = `com.example.${toPackageSegment(rawName)}`;
    }
    if (typeof pkg.version === 'string' && VERSION_RE.test(pkg.version)) info.defaultVersion = pkg.version;
    if (pkg.scripts && typeof pkg.scripts.build === 'string' && pkg.scripts.build.trim()) {
      let pm = 'npm';
      if (fs.existsSync(path.join(targetDir, 'pnpm-lock.yaml'))) pm = 'pnpm';
      else if (fs.existsSync(path.join(targetDir, 'yarn.lock'))) pm = 'yarn';
      else if (fs.existsSync(path.join(targetDir, 'bun.lock')) || fs.existsSync(path.join(targetDir, 'bun.lockb'))) pm = 'bun';
      info.buildCommand = pm === 'npm' ? 'npm run build' : `${pm} run build`;
    }
  } catch {
    // No package.json (or unreadable): defaults from the directory name stand.
  }

  for (const candidate of ['dist', 'build', 'out']) {
    if (fs.existsSync(path.join(targetDir, candidate, 'index.html'))) {
      info.hasDist = true;
      info.detectedDist = `./${candidate}`;
      break;
    }
  }
  return info;
}

function jsString(value) {
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`;
}

function formatJs(value, indent = 0) {
  const pad = '  '.repeat(indent);
  const inner = '  '.repeat(indent + 1);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every((item) => typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')) {
      return `[${value.map((item) => formatJs(item)).join(', ')}]`;
    }
    return `[\n${value.map((item) => `${inner}${formatJs(item, indent + 1)},`).join('\n')}\n${pad}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    const inline = entries.every(([, v]) => v === null || typeof v !== 'object');
    if (inline && entries.length <= 3 && entries.reduce((n, [k, v]) => n + k.length + String(v).length + 4, 0) <= 60) {
      return `{ ${entries.map(([k, v]) => `${k}: ${formatJs(v)}`).join(', ')} }`;
    }
    return `{\n${entries
      .map(([k, v]) => `${inner}${/^[A-Za-z_$][\w$]*$/.test(k) ? k : jsString(k)}: ${formatJs(v, indent + 1)},`)
      .join('\n')}\n${pad}}`;
  }
  if (typeof value === 'string') return jsString(value);
  return JSON.stringify(value);
}

/** Render a compact, commented config file. */
export function renderConfigSource(raw, { format = 'esm' } = {}) {
  const ordered = {
    name: raw.name,
    packageId: raw.packageId,
    version: raw.version,
    web: raw.web,
  };
  if (raw.icon) ordered.icon = raw.icon;
  if (raw.splash) ordered.splash = raw.splash;
  if (raw.theme) ordered.theme = raw.theme;

  if (format === 'json') return `${JSON.stringify(ordered, null, 2)}\n`;

  const body = formatJs(ordered, 0);
  const indent = '  ';
  const comments = [];
  if (!raw.icon) comments.push(`${indent}// icon: './assets/icon.png',`);
  if (!raw.splash) comments.push(`${indent}// splash: { image: './assets/splash.png', backgroundColor: '#0f172a' },`);
  comments.push(`${indent}// theme: { background: '#0f172a', primary: '#6366f1' },`);
  const header = `/** @type {import('wonderwrap').WonderWrapConfig} */\n// All options: https://github.com/TheWonderlandStudio/wonderwrap#configuration\n`;

  if (format === 'cjs') return `${header}module.exports = ${body};\n`;
  if (format === 'esm') {
    // Keep the optional-option hints inside the exported object so the file stays tidy.
    const bodyLines = body.split('\n');
    const closing = bodyLines.pop();
    const documented = comments.length ? `${bodyLines.join('\n')}\n${comments.join('\n')}\n${closing}` : body;
    return `${header}export default ${documented};\n`;
  }
  return `${body}\n`;
}

function configFormatFor(file) {
  const base = path.basename(file);
  if (base === 'wonderwrap.config.cjs') return 'cjs';
  if (base.endsWith('.json')) return 'json';
  return 'esm';
}

async function updateGitignore(targetDir) {
  const file = path.join(targetDir, '.gitignore');
  let current = '';
  try {
    current = await fsp.readFile(file, 'utf8');
  } catch {
    current = '';
  }
  const existingLines = new Set(current.split(/\r?\n/).map((line) => line.trim()));
  const needed = ['.wonderwrap/', 'wonderwrap-dist/'].filter((entry) => !existingLines.has(entry));
  if (needed.length === 0) return false;
  const block = `${needed.join('\n')}\n`;
  const separator = current.length === 0 ? '' : current.endsWith('\n') ? '\n' : '\n\n';
  const prefix = current.length === 0 ? '# WonderWrap\n' : '';
  await fsp.writeFile(file, `${current}${separator}${prefix}${block}`);
  return true;
}

function fail(message, hint) {
  throw new ConfigError(message, { hint });
}

/**
 * Create a WonderWrap config. Interactive on a TTY; fully driven by flags
 * (or defaults) with --yes / non-interactive environments.
 */
export async function init(options = {}) {
  const {
    cwd = process.cwd(),
    directory,
    name,
    packageId,
    version,
    url,
    dist,
    buildCommand,
    entry,
    index,
    icon,
    splash,
    splashBackground,
    themeBackground,
    themePrimary,
    force = false,
    yes = false,
    logger = createLogger(),
    interactive = isInteractive(),
    prompter,
  } = options;

  if (url && dist) throw new UsageError('Pass either --url or --dist, not both.');
  if (buildCommand && url) throw new UsageError('--build-command can only be used with a local --dist folder.');

  const targetDir = path.resolve(cwd, directory || '.');
  await ensureDir(targetDir);
  const detected = await detectProject(targetDir);

  const existing = CONFIG_FILENAMES.map((file) => path.join(targetDir, file)).filter((file) => fs.existsSync(file));
  let targetFile = path.join(targetDir, 'wonderwrap.config.mjs');
  if (existing.length > 0) {
    if (!force) {
      throw new WonderWrapError(`A WonderWrap config already exists: ${existing[0]}`, {
        code: 'CONFIG_EXISTS',
        hint: 'Edit it directly, or re-run with --force to overwrite it.',
      });
    }
    targetFile = existing[0];
  }

  const interactiveMode = Boolean(interactive && !yes);
  const answers = {
    name: name ?? detected.defaultName,
    packageId: packageId ?? detected.defaultPackageId,
    version: version ?? detected.defaultVersion,
    mode: url ? 'url' : dist || buildCommand || icon || splash ? 'dist' : null,
    url: url ?? null,
    dist: dist ?? null,
    buildCommand: buildCommand ?? undefined,
    entry: entry ?? index ?? null,
    icon: icon ?? null,
    splash: splash ?? null,
    splashBackground: splashBackground ?? null,
    themeBackground: themeBackground ?? null,
    themePrimary: themePrimary ?? null,
  };

  if (interactiveMode) {
    const p = prompter || createPrompter();
    const ownsPrompter = !prompter;
    try {
      answers.name = await p.ask('App name', {
        defaultValue: answers.name,
        validate: (value) => {
          if (!value) return 'App name is required.';
          if (value.length > 80) return 'Use 80 characters or fewer.';
          if (/[<>:"/\\|?*\u0000-\u001f]/.test(value)) return 'Avoid < > : " / \\ | ? * in the app name.';
          return null;
        },
      });
      answers.packageId = await p.ask('Package ID (reverse-DNS, used by Android/iOS/desktop)', {
        defaultValue: answers.packageId,
        validate: (value) => (PACKAGE_ID_RE.test(value) ? null : 'Use a package ID like com.example.myapp.'),
      });
      answers.version = await p.ask('Version', {
        defaultValue: answers.version,
        validate: (value) => (VERSION_RE.test(value) ? null : 'Use a numeric version like 1.0.0.'),
      });

      if (!answers.mode) {
        const defaultMode = detected.hasDist || detected.buildCommand ? 'dist' : 'url';
        answers.mode = await p.ask('Web source type ("url" for a hosted site, "dist" for a local production build)', {
          defaultValue: defaultMode,
          validate: (value) => (['url', 'dist'].includes(value.toLowerCase()) ? null : 'Type "url" or "dist".'),
          transform: (value) => value.toLowerCase(),
        });
      }

      if (answers.mode === 'url') {
        answers.url = answers.url || (await p.ask('Web app URL', {
          defaultValue: 'https://example.com',
          validate: (value) => {
            try {
              const parsed = new URL(value);
              return ['http:', 'https:'].includes(parsed.protocol) ? null : 'Use an http:// or https:// URL.';
            } catch {
              return 'Enter a valid URL, for example https://app.example.com.';
            }
          },
        }));
      } else {
        answers.dist =
          answers.dist ||
          (await p.ask('Production build folder (relative to the project)', {
            defaultValue: detected.detectedDist || './dist',
          }));
        const defaultBuild = answers.buildCommand === undefined ? detected.buildCommand || '' : answers.buildCommand;
        answers.buildCommand = await p.ask('Build command to run before packaging (leave empty to skip)', {
          defaultValue: defaultBuild,
        });
        if (!answers.buildCommand) answers.buildCommand = null;
        if (answers.entry === null || answers.entry === undefined) {
          answers.entry = await p.ask('Entry HTML file in the build folder (optional, press Enter for index.html)', {
            defaultValue: '',
          });
          if (!answers.entry) answers.entry = null;
        }
      }

      answers.icon =
        answers.icon ||
        (await p.ask('App icon path (optional, press Enter for the WonderWrap default)', { defaultValue: '' })) ||
        null;
      answers.splash =
        answers.splash ||
        (await p.ask('Splash image path (optional, press Enter for a generated splash)', {
          defaultValue: '',
        })) ||
        null;
    } finally {
      if (ownsPrompter) p.close();
    }
  }

  // Non-interactive defaults.
  if (!answers.mode) answers.mode = 'dist';
  if (answers.mode === 'url' && !answers.url) {
    throw new UsageError('A web URL is required when using URL mode.', { hint: 'Pass --url https://your-app.example.' });
  }
  if (answers.mode === 'dist') {
    if (!answers.dist) answers.dist = detected.detectedDist || './dist';
    if (answers.buildCommand === undefined) answers.buildCommand = detected.buildCommand || null;
  }

  const raw = {
    name: answers.name,
    packageId: answers.packageId,
    version: answers.version,
    web:
      answers.mode === 'url'
        ? { url: answers.url }
        : {
            dist: answers.dist,
            ...(answers.buildCommand ? { buildCommand: answers.buildCommand } : {}),
            ...(answers.entry ? { entry: answers.entry } : {}),
          },
  };
  if (answers.icon) raw.icon = answers.icon;
  if (answers.splash) {
    raw.splash = { image: answers.splash };
    if (answers.splashBackground) raw.splash.backgroundColor = answers.splashBackground;
    if (answers.splashBackground && !answers.themeBackground) raw.theme = { background: answers.splashBackground };
  }
  if (answers.themeBackground || answers.themePrimary) {
    raw.theme = { ...(raw.theme || {}), ...(answers.themeBackground ? { background: answers.themeBackground } : {}), ...(answers.themePrimary ? { primary: answers.themePrimary } : {}) };
  }

  // Validate using the same rules as build before writing anything.
  let normalized;
  try {
    normalized = normalizeConfig(raw, { baseDir: targetDir });
  } catch (error) {
    fail(error.message, error.hint);
  }

  const format = configFormatFor(targetFile);
  await fsp.writeFile(targetFile, renderConfigSource(raw, { format }));
  const gitignoreUpdated = await updateGitignore(targetDir);

  const relativeConfig = path.relative(cwd, targetFile) || path.basename(targetFile);
  const iconNote = raw.icon ? 'custom icon' : 'generated icon';
  logger.blank();
  logger.success(`Created ${relativeConfig}`);
  logger.detail(`App:     ${raw.name} (${raw.packageId}) v${raw.version}`);
  logger.detail(
    `Web:     ${
      normalized.web.mode === 'url'
        ? normalized.web.url
        : `${answers.dist}${normalized.web.buildCommand ? ` (build: ${normalized.web.buildCommand})` : ''}`
    }`,
  );
  logger.detail(`Branding: ${iconNote}, ${raw.splash ? 'custom splash' : 'generated splash'}`);
  if (gitignoreUpdated) logger.detail('Updated .gitignore for .wonderwrap/ and wonderwrap-dist/');
  logger.blank();
  logger.info('Next steps:');
  const prefix = directory && path.resolve(cwd, directory) !== path.resolve(cwd) ? `cd ${directory} && ` : '';
  logger.info(`  ${prefix}npx wonderwrap build android`);
  logger.info(`  ${prefix}npx wonderwrap build all`);
  logger.info(`  ${prefix}npx wonderwrap doctor`);
  logger.blank();

  return { configPath: targetFile, config: normalized, raw, directory: targetDir, gitignoreUpdated };
}

