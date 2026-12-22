import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TOOL_VERSIONS } from './constants.js';
import { SetupRequiredError, ToolchainError, WonderWrapError } from './errors.js';
import { createSilentLogger } from './logger.js';
import { download } from './util/download.js';
import { findExecutable, prependPath, runCommand, tail, withEnv } from './util/exec.js';
import { ensureDir, pathExists, pathExistsSync, readJson, remove, writeFileEnsure, writeJson } from './util/fs.js';
import { extractZip } from './util/zip.js';

const ANDROID_PLATFORM_TOOLS = 'platform-tools';

const LABELS = {
  jdk: 'Java 17+ (JDK)',
  'android-sdk': 'Android SDK',
  gradle: `Gradle ${TOOL_VERSIONS.gradle}`,
  rust: 'Rust toolchain',
  msvc: 'Visual Studio C++ Build Tools',
  'tauri-cli': `Tauri CLI ${TOOL_VERSIONS.tauriCli}`,
  xcode: 'Xcode',
  'linux-deps': 'Linux WebKitGTK build dependencies',
};

export function toolLabel(id) {
  return LABELS[id] || id;
}

/* ------------------------------------------------------------------ */
/* Pure-ish helpers (exported for tests and reuse)                     */
/* ------------------------------------------------------------------ */

export function compareVersions(a, b) {
  const pa = String(a).split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b).split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function parseJavaMajor(text) {
  const match = /version "(\d+)(?:\.(\d+))?/.exec(String(text));
  if (!match) return null;
  const first = Number(match[1]);
  if (first === 1 && match[2] !== undefined) return Number(match[2]);
  return first;
}

export function parseGradleVersion(text) {
  const match = /Gradle\s+(\d+\.\d+(?:\.\d+)?(?:[-.][A-Za-z0-9]+(?:[-.][A-Za-z0-9]+)*)?)/.exec(String(text));
  return match ? match[1] : null;
}

export function parseTauriVersion(text) {
  const match = /tauri-cli\s+(\d+\.\d+\.\d+(?:[-.][A-Za-z0-9]+(?:[-.][A-Za-z0-9]+)*)?)/i.exec(String(text));
  return match ? match[1] : null;
}

function defaultCacheDir(env = process.env) {
  const home = env.WONDERWRAP_HOME ? path.resolve(env.WONDERWRAP_HOME) : path.join(os.homedir(), '.wonderwrap');
  return path.join(home, 'toolchains');
}

function normalizeArch(arch) {
  if (arch === 'x64') return 'x64';
  if (arch === 'arm64') return 'aarch64';
  return null;
}

function androidOsName(platform) {
  if (platform === 'win32') return 'win';
  if (platform === 'darwin') return 'mac';
  return 'linux';
}

function adoptiumOsName(platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'mac';
  return 'linux';
}

function executableName(base, platform) {
  if (platform !== 'win32') return base;
  return /\.(exe|bat|cmd)$/i.test(base) ? base : `${base}.exe`;
}

function isFileSync(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDirectorySync(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

async function readDirSafe(dir) {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function chmodTreeExecutable(dir, platform) {
  if (platform === 'win32') return;
  async function walk(current) {
    for (const entry of await readDirSafe(current)) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) await fsp.chmod(full, 0o755).catch(() => {});
    }
  }
  await walk(dir);
}

async function findHomeContaining(root, relBinary, platform, maxDepth = 4) {
  const binary = executableName(relBinary, platform);
  async function search(dir, depth) {
    if (isFileSync(path.join(dir, 'bin', binary))) return dir;
    if (depth >= maxDepth) return null;
    for (const entry of await readDirSafe(dir)) {
      if (!entry.isDirectory()) continue;
      const found = await search(path.join(dir, entry.name), depth + 1);
      if (found) return found;
    }
    return null;
  }
  return search(root, 0);
}

/** Extract an archive (zip or tar.gz) and move the folder containing `bin/<binary>` to `finalDir`. */
async function extractToolArchive(archive, workDir, finalDir, binaryName, { platform, env, logger }) {
  const temp = `${workDir}.extract`;
  await remove(temp);
  await ensureDir(temp);
  const lower = archive.toLowerCase();
  if (lower.endsWith('.zip')) {
    await extractZip(archive, temp);
  } else if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
    const result = await runCommand('tar', ['-xzf', archive, '-C', temp], { env, logger });
    if (!result.ok) {
      throw new ToolchainError(`Could not extract ${path.basename(archive)} with tar.`, {
        hint: tail(result.stderr || result.stdout, 10),
      });
    }
  } else {
    throw new ToolchainError(`Unsupported archive format: ${path.basename(archive)}`);
  }

  const home = await findHomeContaining(temp, binaryName, platform);
  if (!home) {
    throw new ToolchainError(`The downloaded archive did not contain bin/${executableName(binaryName, platform)}.`);
  }
  await remove(finalDir);
  await ensureDir(path.dirname(finalDir));
  try {
    await fsp.rename(home, finalDir);
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error;
    await fsp.cp(home, finalDir, { recursive: true, dereference: true });
  }
  await remove(temp);
  await chmodTreeExecutable(path.join(finalDir, 'bin'), platform);
  return finalDir;
}

/* ------------------------------------------------------------------ */
/* Inspectors                                                          */
/* ------------------------------------------------------------------ */

async function inspectJdk(env, cacheDir, runner) {
  const candidates = [];
  if (env.JAVA_HOME) candidates.push({ home: path.resolve(env.JAVA_HOME), source: 'JAVA_HOME' });

  const pathJava = findExecutable('java', { env });
  if (pathJava) {
    const real = await fsp.realpath(pathJava).catch(() => pathJava);
    for (const javaPath of new Set([pathJava, real])) {
      candidates.push({ home: path.resolve(path.dirname(javaPath), '..'), source: 'PATH' });
    }
  }
  for (const entry of await readDirSafe(cacheDir)) {
    if (entry.isDirectory() && /^jdk-?17/i.test(entry.name)) {
      candidates.push({ home: path.join(cacheDir, entry.name), source: 'WonderWrap cache' });
    }
  }

  const seen = new Set();
  let bestFailure = null;
  for (const candidate of candidates) {
    const key = process.platform === 'win32' ? candidate.home.toLowerCase() : candidate.home;
    if (seen.has(key)) continue;
    seen.add(key);
    const java = path.join(candidate.home, 'bin', executableName('java', process.platform));
    const javac = path.join(candidate.home, 'bin', executableName('javac', process.platform));
    // Gradle needs a full JDK (javac), not just a JRE.
    if (!isFileSync(java) || !isFileSync(javac)) continue;
    const result = await runner(java, ['-version'], { env });
    const output = `${result.stderr}\n${result.stdout}`;
    const major = parseJavaMajor(output);
    if (result.ok && major !== null && major >= TOOL_VERSIONS.jdk) {
      return {
        ok: true,
        label: LABELS.jdk,
        id: 'jdk',
        version: String(major),
        major,
        home: candidate.home,
        source: candidate.source,
        env: { JAVA_HOME: candidate.home },
        pathEntries: [path.join(candidate.home, 'bin')],
      };
    }
    bestFailure = { found: major ?? 'unknown', homes: [candidate.home] };
  }

  return {
    ok: false,
    label: LABELS.jdk,
    id: 'jdk',
    ...(bestFailure ? { found: bestFailure.found } : {}),
    hint:
      'Install a JDK 17+ (for example Temurin from https://adoptium.net) and set JAVA_HOME, or re-run without --no-setup to let WonderWrap download it.',
  };
}

async function inspectAndroidSdk(env, cacheDir, options) {
  const { platform, compileSdk, buildToolsVersion } = options;
  const required = [
    ANDROID_PLATFORM_TOOLS,
    `platforms;android-${compileSdk}`,
    `build-tools;${buildToolsVersion}`,
  ];
  const standard =
    platform === 'win32'
      ? [path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Android', 'Sdk')]
      : platform === 'darwin'
        ? [path.join(os.homedir(), 'Library', 'Android', 'sdk')]
        : [path.join(os.homedir(), 'Android', 'Sdk'), path.join(os.homedir(), 'Android', 'sdk')];
  const cacheRoot = path.join(cacheDir, 'android-sdk');

  const explicit = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT].filter(Boolean).map((p) => path.resolve(p));
  const candidates = [];
  const add = (root, source, allowMissing = false) => {
    if (!root) return;
    const resolved = path.resolve(root);
    if (!allowMissing && !isDirectorySync(resolved)) return;
    if (!candidates.some((c) => c.root === resolved)) candidates.push({ root: resolved, source });
  };
  for (const root of explicit) add(root, 'environment', true);
  for (const root of standard) add(root, 'Android Studio default');
  add(cacheRoot, 'WonderWrap cache', true);

  let partial = null;
  for (const candidate of candidates) {
    const sdkmanager = findSdkmanager(candidate.root, platform);
    const missing = required.filter((item) => {
      if (item === ANDROID_PLATFORM_TOOLS) return !isDirectorySync(path.join(candidate.root, 'platform-tools'));
      const [kind, name] = item.split(';');
      return !isDirectorySync(path.join(candidate.root, kind, name));
    });
    const info = {
      ok: missing.length === 0,
      label: LABELS['android-sdk'],
      id: 'android-sdk',
      root: candidate.root,
      sdkmanager,
      missing,
      required,
      compileSdk,
      buildToolsVersion,
      source: candidate.source,
      env: { ANDROID_HOME: candidate.root, ANDROID_SDK_ROOT: candidate.root },
      pathEntries: [path.join(candidate.root, 'platform-tools')],
    };
    if (info.ok) return info;
    if (!partial) {
      // Prefer a root with an existing sdkmanager; otherwise the first explicit/cache root.
      if (sdkmanager) partial = info;
      else if (!partial) partial = info;
    }
    if (!partial.sdkmanager && sdkmanager) partial = info;
  }

  return (
    partial || {
      ok: false,
      label: LABELS['android-sdk'],
      id: 'android-sdk',
      root: cacheRoot,
      sdkmanager: null,
      missing: required,
      required,
      compileSdk,
      buildToolsVersion,
      env: { ANDROID_HOME: cacheRoot, ANDROID_SDK_ROOT: cacheRoot },
    }
  );
}

function findSdkmanager(root, platform) {
  const name = platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager';
  const direct = [
    path.join(root, 'cmdline-tools', 'latest', 'bin', name),
    path.join(root, 'cmdline-tools', 'bin', name),
    path.join(root, 'tools', 'bin', name),
  ];
  for (const candidate of direct) if (isFileSync(candidate)) return candidate;
  try {
    for (const entry of fs.readdirSync(path.join(root, 'cmdline-tools'), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'latest') continue;
      const candidate = path.join(root, 'cmdline-tools', entry.name, 'bin', name);
      if (isFileSync(candidate)) return candidate;
    }
  } catch {
    // No cmdline-tools directory yet.
  }
  return null;
}

async function inspectGradle(env, cacheDir, runner) {
  const candidates = [];
  const cachedHome = path.join(cacheDir, `gradle-${TOOL_VERSIONS.gradle}`);
  const cachedBin = path.join(cachedHome, 'bin', process.platform === 'win32' ? 'gradle.bat' : 'gradle');
  if (isFileSync(cachedBin)) candidates.push({ command: cachedBin, home: cachedHome, source: 'WonderWrap cache' });
  const systemGradle = findExecutable('gradle', { env });
  if (systemGradle) candidates.push({ command: systemGradle, home: path.dirname(path.dirname(systemGradle)), source: 'PATH' });

  for (const candidate of candidates) {
    const result = await runner(candidate.command, ['--version'], {
      env: withEnv(env, { GRADLE_USER_HOME: env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle') }),
      timeout: 60000,
    });
    const version = parseGradleVersion(`${result.stdout}\n${result.stderr}`);
    if (!result.ok || !version) continue;
    const [major, minor] = version.split('.').map((n) => Number.parseInt(n, 10));
    if (major === 8 && minor >= 13) {
      return {
        ok: true,
        label: LABELS.gradle,
        id: 'gradle',
        version,
        command: candidate.command,
        source: candidate.source,
        env: { GRADLE_USER_HOME: env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle') },
      };
    }
  }

  return {
    ok: false,
    label: LABELS.gradle,
    id: 'gradle',
    hint: `Install Gradle ${TOOL_VERSIONS.gradle}, or re-run without --no-setup so WonderWrap can download it.`,
  };
}

async function inspectRust(env, home, cacheDir, runner) {
  const cargoHome = path.resolve(env.CARGO_HOME || path.join(home, '.cargo'));
  const rustupHome = path.resolve(env.RUSTUP_HOME || path.join(home, '.rustup'));
  const pathEnv = prependPath(env, [path.join(cargoHome, 'bin'), path.join(home, '.cargo', 'bin')]);
  const cargo = findExecutable('cargo', { env: pathEnv });
  if (!cargo || !isFileSync(cargo)) {
    return {
      ok: false,
      label: LABELS.rust,
      id: 'rust',
      hint: 'Install Rust from https://rustup.rs, or re-run without --no-setup to let WonderWrap run rustup.',
    };
  }
  const cargoResult = await runner(cargo, ['--version'], { env: pathEnv, timeout: 30000 });
  const rustc = findExecutable('rustc', { env: pathEnv });
  const rustcResult = rustc ? await runner(rustc, ['--version'], { env: pathEnv, timeout: 30000 }) : null;
  if (cargoResult.ok && rustcResult?.ok) {
    const version = (/cargo\s+([^\s]+)/.exec(cargoResult.stdout)?.[1] || 'unknown').trim();
    return {
      ok: true,
      label: LABELS.rust,
      id: 'rust',
      version,
      cargo,
      rustc,
      cargoHome,
      rustupHome,
      source: 'local toolchain',
      env: { CARGO_HOME: cargoHome, RUSTUP_HOME: rustupHome },
      pathEntries: [path.join(cargoHome, 'bin')],
    };
  }
  return {
    ok: false,
    label: LABELS.rust,
    id: 'rust',
    hint: 'The Rust installation looks incomplete. Run "rustup default stable" or reinstall from https://rustup.rs.',
  };
}

async function inspectMsvc(env, runner) {
  const vswhere = path.join(
    env['ProgramFiles(x86)'] || env['ProgramFiles'] || 'C:\\Program Files (x86)',
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe',
  );
  if (isFileSync(vswhere)) {
    const result = await runner(
      vswhere,
      ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'],
      { env, timeout: 30000 },
    );
    const installPath = result.stdout.trim().split(/\r?\n/)[0];
    if (result.ok && installPath) {
      return {
        ok: true,
        label: LABELS.msvc,
        id: 'msvc',
        path: installPath,
        source: 'Visual Studio Installer',
      };
    }
  }
  const cl = findExecutable('cl', { env });
  if (cl) return { ok: true, label: LABELS.msvc, id: 'msvc', path: path.dirname(cl), source: 'PATH' };

  return {
    ok: false,
    label: LABELS.msvc,
    id: 'msvc',
    hint:
      'Install "Visual Studio Build Tools 2022" with the "Desktop development with C++" workload, or re-run without --no-setup to let WonderWrap install it with winget.',
  };
}

async function inspectTauriCli(env, cacheDir, runner) {
  const prefix = path.join(cacheDir, 'tauri-cli');
  const bin = path.join(prefix, 'node_modules', '.bin', process.platform === 'win32' ? 'tauri.cmd' : 'tauri');
  if (!isFileSync(bin)) {
    return {
      ok: false,
      label: LABELS['tauri-cli'],
      id: 'tauri-cli',
      hint: 'Re-run without --no-setup so WonderWrap can install the Tauri CLI automatically.',
    };
  }
  const result = await runner(bin, ['--version'], { env, timeout: 30000 });
  const version = parseTauriVersion(`${result.stdout}\n${result.stderr}`);
  if (result.ok && version && version.startsWith('2.')) {
    return {
      ok: true,
      label: LABELS['tauri-cli'],
      id: 'tauri-cli',
      version,
      command: bin,
      prefix,
      source: 'WonderWrap cache',
    };
  }
  return {
    ok: false,
    label: LABELS['tauri-cli'],
    id: 'tauri-cli',
    hint: 'The cached Tauri CLI is missing or damaged. Re-run without --no-setup to reinstall it.',
  };
}

async function inspectXcode(env, runner) {
  if (process.platform !== 'darwin') {
    return {
      ok: false,
      label: LABELS.xcode,
      id: 'xcode',
      hint: 'Xcode is only available on macOS.',
      unsupported: true,
    };
  }
  const select = await runner('xcode-select', ['-p'], { env, timeout: 15000 }).catch(() => ({ ok: false, stdout: '' }));
  const build = await runner('xcodebuild', ['-version'], { env, timeout: 30000 }).catch(() => ({ ok: false, stdout: '', stderr: '' }));
  const output = `${build.stdout}\n${build.stderr}`;
  const version = /Xcode\s+([\d.]+)/.exec(output)?.[1] || null;
  if (select.ok && build.ok && version) {
    return {
      ok: true,
      label: LABELS.xcode,
      id: 'xcode',
      version,
      developerDir: select.stdout.trim(),
      source: 'App Store / developer directory',
    };
  }
  return {
    ok: false,
    label: LABELS.xcode,
    id: 'xcode',
    hint:
      'Install Xcode from the Mac App Store, then run: sudo xcodebuild -license accept && sudo xcodebuild -runFirstLaunch. Xcode cannot be installed automatically.',
  };
}

function linuxPkgModules(formats = []) {
  const modules = ['webkit2gtk-4.1', 'javascriptcoregtk-4.1', 'gtk+-3.0', 'libsoup-3.0'];
  return modules;
}

export function linuxDependencyCommands(formats = [], distro = 'debian') {
  const needRpm = formats.includes('rpm');
  if (distro === 'fedora') {
    return {
      packages: [
        'webkit2gtk4.1-devel',
        'openssl-devel',
        'curl',
        'wget',
        'file',
        'libappindicator-gtk3-devel',
        'librsvg2-devel',
        'libxdo-devel',
        ...(needRpm ? ['rpm-build'] : []),
      ],
      install: (packages) => `sudo dnf install -y ${packages.join(' ')}`,
    };
  }
  if (distro === 'arch') {
    return {
      packages: [
        'webkit2gtk-4.1',
        'base-devel',
        'curl',
        'wget',
        'file',
        'openssl',
        'libappindicator-gtk3',
        'librsvg',
        'xdotool',
        ...(needRpm ? ['rpm-tools'] : []),
      ],
      install: (packages) => `sudo pacman -S --needed --noconfirm ${packages.join(' ')}`,
    };
  }
  return {
    packages: [
      'libwebkit2gtk-4.1-dev',
      'build-essential',
      'curl',
      'wget',
      'file',
      'libxdo-dev',
      'libssl-dev',
      'libayatana-appindicator3-dev',
      'librsvg2-dev',
      ...(needRpm ? ['rpm'] : []),
    ],
    install: (packages) => `sudo apt-get update && sudo apt-get install -y ${packages.join(' ')}`,
  };
}

function detectLinuxDistro() {
  try {
    const text = fs.readFileSync('/etc/os-release', 'utf8');
    const id = /^ID=(.*)$/m.exec(text)?.[1]?.replace(/"/g, '').toLowerCase() || '';
    const like = /^ID_LIKE=(.*)$/m.exec(text)?.[1]?.replace(/"/g, '').toLowerCase() || '';
    if (/fedora|rhel|centos/.test(`${id} ${like}`)) return 'fedora';
    if (/arch|manjaro/.test(`${id} ${like}`)) return 'arch';
    return 'debian';
  } catch {
    return 'debian';
  }
}

async function inspectLinuxDeps(env, runner, formats = []) {
  const missing = [];
  const pkgConfig = findExecutable('pkg-config', { env });
  if (!pkgConfig) {
    missing.push('pkg-config');
  } else {
    for (const module of linuxPkgModules(formats)) {
      const result = await runner(pkgConfig, ['--exists', module], { env, timeout: 15000 });
      if (!result.ok) missing.push(module);
    }
  }
  const compiler = findExecutable('cc', { env }) || findExecutable('gcc', { env });
  if (!compiler) missing.push('C compiler (cc/gcc)');
  if (!findExecutable('curl', { env }) && !findExecutable('wget', { env })) missing.push('curl or wget');
  if (!findExecutable('file', { env })) missing.push('file');
  if (formats.includes('rpm') && !findExecutable('rpmbuild', { env })) missing.push('rpmbuild');

  const distro = detectLinuxDistro();
  const commands = linuxDependencyCommands(formats, distro);

  if (missing.length === 0) {
    return {
      ok: true,
      label: LABELS['linux-deps'],
      id: 'linux-deps',
      version: 'WebKitGTK 4.1',
      distro,
      packages: commands.packages,
      source: 'system packages',
    };
  }
  return {
    ok: false,
    label: LABELS['linux-deps'],
    id: 'linux-deps',
    missing,
    distro,
    packages: commands.packages,
    installCommand: commands.install(commands.packages),
    hint: `Missing Linux build dependencies (${missing.join(', ')}). Run:\n  ${commands.install(commands.packages)}`,
  };
}

/* ------------------------------------------------------------------ */
/* Service                                                             */
/* ------------------------------------------------------------------ */

export class ToolchainService {
  constructor({
    platform = process.platform,
    arch = process.arch,
    env = process.env,
    home = os.homedir(),
    cacheDir,
    logger = createSilentLogger(),
    autoSetup = true,
    dryRun = false,
    runner = runCommand,
  } = {}) {
    this.platform = platform;
    this.arch = arch;
    this.baseEnv = { ...env };
    this.extraEnv = {};
    this.home = home;
    this.cacheDir = cacheDir || defaultCacheDir(env);
    this.logger = logger;
    this.autoSetup = autoSetup;
    this.dryRun = dryRun;
    // Never let a missing/broken executable crash an inspection: convert spawn
    // errors and timeouts into a regular unsuccessful result.
    this.runner = async (...args) => {
      try {
        return await runner(...args);
      } catch (error) {
        return { ok: false, code: null, stdout: '', stderr: error?.message || String(error), error };
      }
    };
  }

  get env() {
    return withEnv(this.baseEnv, this.extraEnv);
  }

  applyInfo(info) {
    let env = this.env;
    if (info.env) env = withEnv(env, info.env);
    if (info.pathEntries?.length) env = prependPath(env, info.pathEntries, this.platform);
    this.extraEnv = env;
  }

  /** Inspect a tool without changing the machine. */
  async check(id, options = {}) {
    const env = this.env;
    switch (id) {
      case 'jdk':
        return inspectJdk(env, this.cacheDir, this.runner);
      case 'android-sdk':
        return inspectAndroidSdk(env, this.cacheDir, {
          platform: this.platform,
          compileSdk: options.compileSdk ?? TOOL_VERSIONS.androidCompileSdk,
          buildToolsVersion: options.buildToolsVersion ?? TOOL_VERSIONS.androidBuildTools,
        });
      case 'gradle':
        return inspectGradle(env, this.cacheDir, this.runner);
      case 'rust':
        return inspectRust(env, this.home, this.cacheDir, this.runner);
      case 'msvc':
        if (this.platform !== 'win32') return { ok: true, id, label: LABELS.msvc, skipped: true };
        return inspectMsvc(env, this.runner);
      case 'tauri-cli':
        return inspectTauriCli(env, this.cacheDir, this.runner);
      case 'xcode':
        return inspectXcode(env, this.runner);
      case 'linux-deps':
        if (this.platform !== 'linux') return { ok: true, id, label: LABELS['linux-deps'], skipped: true };
        return inspectLinuxDeps(env, this.runner, options.formats || []);
      default:
        throw new ToolchainError(`Unknown toolchain "${id}".`);
    }
  }

  /**
   * Ensure a tool is available. When missing, installs it automatically if
   * autoSetup is enabled; otherwise throws SetupRequiredError with instructions.
   */
  async ensure(id, options = {}) {
    const before = await this.check(id, options);
    if (before.ok) {
      this.applyInfo(before);
      this.logger.debug(`${toolLabel(id)}: ${before.version || 'ready'} (${before.source || 'available'})`);
      return before;
    }
    if (before.unsupported) throw new SetupRequiredError(before.hint || `${toolLabel(id)} is not supported on this host.`, { hint: before.hint });
    if (!this.autoSetup) {
      throw new SetupRequiredError(`${toolLabel(id)} is required for this build but was not found.`, {
        hint: before.hint,
      });
    }
    if (this.dryRun) {
      return { ...before, wouldInstall: true };
    }

    this.logger.step(`Setting up ${toolLabel(id)}...`);
    await this.install(id, options, before);
    const after = await this.check(id, options);
    if (!after.ok) {
      throw new SetupRequiredError(`${toolLabel(id)} was installed but is still not usable.`, {
        hint: after.hint || before.hint,
      });
    }
    this.applyInfo(after);
    this.logger.success(`${toolLabel(id)} ready${after.version ? ` (${after.version})` : ''}`);
    return after;
  }

  async install(id, options = {}, before = {}) {
    switch (id) {
      case 'jdk':
        return this.installJdk();
      case 'android-sdk':
        return this.installAndroidSdk(options, before);
      case 'gradle':
        return this.installGradle();
      case 'rust':
        return this.installRust();
      case 'msvc':
        return this.installMsvc();
      case 'tauri-cli':
        return this.installTauriCli();
      case 'xcode':
        throw new SetupRequiredError('Xcode must be installed manually from the Mac App Store.', { hint: before.hint });
      case 'linux-deps':
        return this.installLinuxDeps(options, before);
      default:
        throw new ToolchainError(`Unknown toolchain "${id}".`);
    }
  }

  async installJdk() {
    const arch = normalizeArch(this.arch);
    if (!arch || !['win32', 'darwin', 'linux'].includes(this.platform)) {
      throw new SetupRequiredError(`No automatic JDK download is available for ${this.platform}/${this.arch}.`, {
        hint: 'Install JDK 17+ from https://adoptium.net and set JAVA_HOME.',
      });
    }
    const osName = adoptiumOsName(this.platform);
    const extension = this.platform === 'win32' ? 'zip' : 'tar.gz';
    const url = `https://api.adoptium.net/v3/binary/latest/${TOOL_VERSIONS.jdk}/ga/${osName}/${arch}/jdk/hotspot/normal/eclipse`;
    const archive = path.join(this.cacheDir, `jdk-${TOOL_VERSIONS.jdk}-${osName}-${arch}.${extension}`);
    const finalDir = path.join(this.cacheDir, `jdk-${TOOL_VERSIONS.jdk}`);
    this.logger.info(`  Downloading Eclipse Temurin JDK ${TOOL_VERSIONS.jdk} (${osName}/${arch})...`);
    await download(url, archive, { logger: this.logger, label: `Temurin JDK ${TOOL_VERSIONS.jdk}` });
    await extractToolArchive(archive, finalDir, finalDir, 'java', {
      platform: this.platform,
      env: this.env,
      logger: this.logger,
    });
    await remove(archive);
  }

  async installGradle() {
    const archive = path.join(this.cacheDir, `gradle-${TOOL_VERSIONS.gradle}-bin.zip`);
    const finalDir = path.join(this.cacheDir, `gradle-${TOOL_VERSIONS.gradle}`);
    const url = `https://services.gradle.org/distributions/gradle-${TOOL_VERSIONS.gradle}-bin.zip`;
    this.logger.info(`  Downloading Gradle ${TOOL_VERSIONS.gradle}...`);
    await download(url, archive, {
      logger: this.logger,
      label: `Gradle ${TOOL_VERSIONS.gradle}`,
      sha256: TOOL_VERSIONS.gradleSha256,
    });
    await extractToolArchive(archive, finalDir, finalDir, this.platform === 'win32' ? 'gradle.bat' : 'gradle', {
      platform: this.platform,
      env: this.env,
      logger: this.logger,
    });
    await remove(archive);
  }

  async installAndroidSdk(options, before) {
    const jdk = await this.ensure('jdk', options);
    void jdk;
    const compileSdk = options.compileSdk ?? TOOL_VERSIONS.androidCompileSdk;
    const buildToolsVersion = options.buildToolsVersion ?? TOOL_VERSIONS.androidBuildTools;
    const target = `android-${compileSdk}`;

    // Inspect again now that JAVA_HOME is in the environment.
    let info = await this.check('android-sdk', { compileSdk, buildToolsVersion });
    const explicitRoot = this.env.ANDROID_HOME || this.env.ANDROID_SDK_ROOT;
    const root = path.resolve(explicitRoot || info.root || path.join(this.cacheDir, 'android-sdk'));
    await ensureDir(root);

    if (!info.sdkmanager || autoRootDiffers(info.root, root)) {
      info = { ...info, root, sdkmanager: findSdkmanager(root, this.platform), env: { ANDROID_HOME: root, ANDROID_SDK_ROOT: root } };
    }

    if (!info.sdkmanager) {
      const osName = androidOsName(this.platform);
      const url = `https://dl.google.com/android/repository/commandlinetools-${osName}-${TOOL_VERSIONS.androidCmdlineTools}_latest.zip`;
      const archive = path.join(this.cacheDir, `commandlinetools-${TOOL_VERSIONS.androidCmdlineTools}.zip`);
      this.logger.info('  Downloading Android command-line tools...');
      await download(url, archive, { logger: this.logger, label: 'Android command-line tools' });
      const temp = path.join(this.cacheDir, '.cmdline-tools-extract');
      await remove(temp);
      await ensureDir(temp);
      await extractZip(archive, temp);
      const sdkmanagerInZip = (await findFile(temp, this.platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager', 5)) || null;
      if (!sdkmanagerInZip) throw new ToolchainError('Android command-line tools archive did not contain sdkmanager.');
      const packageRoot = path.dirname(path.dirname(sdkmanagerInZip));
      const latest = path.join(root, 'cmdline-tools', 'latest');
      await remove(latest);
      await ensureDir(path.dirname(latest));
      await fsp.cp(packageRoot, latest, { recursive: true, dereference: true });
      await remove(temp);
      await remove(archive);
      await chmodTreeExecutable(path.join(latest, 'bin'), this.platform);
      info.sdkmanager = path.join(latest, 'bin', this.platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager');
    }

    const env = withEnv(this.env, { ANDROID_HOME: root, ANDROID_SDK_ROOT: root });
    const sdkOptions = { env, logger: this.logger };
    this.logger.info(`  Accepting Android SDK licenses and installing ${target}, build-tools ${buildToolsVersion}...`);
    await this.runner(info.sdkmanager, [`--sdk_root=${root}`, '--licenses'], {
      ...sdkOptions,
      input: 'y\n'.repeat(120),
    });
    const packages = [ANDROID_PLATFORM_TOOLS, `platforms;${target}`, `build-tools;${buildToolsVersion}`];
    const result = await this.runner(info.sdkmanager, [`--sdk_root=${root}`, '--install', ...packages], {
      ...sdkOptions,
      input: 'y\n'.repeat(20),
    });
    if (!result.ok) {
      throw new ToolchainError('Could not install Android SDK packages.', {
        hint: tail(`${result.stderr}\n${result.stdout}`, 20) || 'Check your network connection and try again.',
      });
    }
    await chmodTreeExecutable(path.join(root, 'cmdline-tools', 'latest', 'bin'), this.platform);
  }

  async installRust() {
    const env = withEnv(this.env, {
      CARGO_HOME: path.resolve(this.env.CARGO_HOME || path.join(this.home, '.cargo')),
      RUSTUP_HOME: path.resolve(this.env.RUSTUP_HOME || path.join(this.home, '.rustup')),
    });
    if (this.platform === 'win32') {
      const url = this.arch === 'arm64' ? 'https://win.rustup.rs/aarch64' : 'https://win.rustup.rs/x86_64';
      const installer = path.join(this.cacheDir, 'rustup-init.exe');
      this.logger.info('  Downloading rustup...');
      await download(url, installer, { logger: this.logger, label: 'rustup' });
      const result = await this.runner(
        installer,
        ['-y', '--profile', 'minimal', '--default-toolchain', TOOL_VERSIONS.rust, '--no-modify-path'],
        { env, logger: this.logger },
      );
      if (!result.ok) {
        throw new ToolchainError('rustup could not install Rust.', {
          hint: tail(`${result.stderr}\n${result.stdout}`, 15) || 'Install Rust manually from https://rustup.rs.',
        });
      }
      await remove(installer);
    } else {
      const script = path.join(this.cacheDir, 'rustup-init.sh');
      this.logger.info('  Downloading rustup...');
      await download('https://sh.rustup.rs', script, { logger: this.logger, label: 'rustup' });
      const result = await this.runner(
        'sh',
        [script, '-y', '--profile', 'minimal', '--default-toolchain', TOOL_VERSIONS.rust, '--no-modify-path'],
        { env, logger: this.logger },
      );
      if (!result.ok) {
        throw new ToolchainError('rustup could not install Rust.', {
          hint: tail(`${result.stderr}\n${result.stdout}`, 15) || 'Install Rust manually from https://rustup.rs.',
        });
      }
      await remove(script);
    }
    this.applyInfo({ env, pathEntries: [path.join(env.CARGO_HOME, 'bin')] });
  }

  async installMsvc() {
    if (this.platform !== 'win32') return;
    const winget = findExecutable('winget', { env: this.env });
    if (!winget) {
      throw new SetupRequiredError('Visual Studio C++ Build Tools are required, and winget is not available to install them.', {
        hint: 'Install Visual Studio Build Tools 2022 with the "Desktop development with C++" workload: https://visualstudio.microsoft.com/visual-cpp-build-tools/',
      });
    }
    this.logger.info('  Installing Visual Studio Build Tools (C++ workload) via winget. This is a large download...');
    const result = await this.runner(
      winget,
      [
        'install',
        '--id',
        'Microsoft.VisualStudio.2022.BuildTools',
        '--exact',
        '--source',
        'winget',
        '--accept-package-agreements',
        '--accept-source-agreements',
        '--override',
        '--wait --quiet --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended',
      ],
      { env: this.env, logger: this.logger },
    );
    if (!result.ok) {
      throw new ToolchainError('winget could not install Visual Studio Build Tools.', {
        hint: tail(`${result.stderr}\n${result.stdout}`, 15) || 'Install them manually from https://visualstudio.microsoft.com/visual-cpp-build-tools/',
      });
    }
  }

  async installTauriCli() {
    const prefix = path.join(this.cacheDir, 'tauri-cli');
    await ensureDir(prefix);
    await writeJson(path.join(prefix, 'package.json'), {
      name: 'wonderwrap-tauri-cli-cache',
      private: true,
      description: 'Local cache for the Tauri CLI used by WonderWrap.',
    });
    const npm = this.platform === 'win32' ? 'npm.cmd' : 'npm';
    const env = withEnv(this.env, { npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' });
    this.logger.info(`  Installing @tauri-apps/cli@${TOOL_VERSIONS.tauriCli}...`);
    const result = await this.runner(
      npm,
      ['install', '--prefix', prefix, '--no-save', '--no-package-lock', '--no-audit', '--no-fund', `@tauri-apps/cli@${TOOL_VERSIONS.tauriCli}`],
      { cwd: prefix, env, logger: this.logger },
    );
    if (!result.ok) {
      throw new ToolchainError('Could not install the Tauri CLI.', {
        hint: tail(`${result.stderr}\n${result.stdout}`, 15) || 'Check your npm registry connection and try again.',
      });
    }
  }

  async installLinuxDeps(options, before) {
    if (this.platform !== 'linux') return;
    const distro = before.distro || detectLinuxDistro();
    const commands = linuxDependencyCommands(options.formats || [], distro);
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    if (!isRoot) {
      throw new SetupRequiredError(
        `Missing Linux build dependencies: ${(before.missing || []).join(', ') || 'system packages'}.`,
        { hint: `Install them with:\n  ${commands.install(commands.packages)}` },
      );
    }
    const runAsRoot = async (command, args) => {
      const result = await this.runner(command, args, { env: this.env, logger: this.logger });
      if (!result.ok) {
        throw new ToolchainError(`Could not install Linux build dependencies with ${command}.`, {
          hint: tail(`${result.stderr}\n${result.stdout}`, 20) || `Run manually: ${commands.install(commands.packages)}`,
        });
      }
    };
    if (distro === 'debian') {
      await runAsRoot('apt-get', ['update']);
      await runAsRoot('apt-get', ['install', '-y', ...commands.packages]);
    } else if (distro === 'fedora') {
      await runAsRoot('dnf', ['install', '-y', ...commands.packages]);
    } else if (distro === 'arch') {
      await runAsRoot('pacman', ['-S', '--needed', '--noconfirm', ...commands.packages]);
    }
  }
}

function autoRootDiffers(infoRoot, targetRoot) {
  if (!infoRoot) return true;
  const a = path.resolve(infoRoot);
  const b = path.resolve(targetRoot);
  return process.platform === 'win32' ? a.toLowerCase() !== b.toLowerCase() : a !== b;
}

async function findFile(root, name, maxDepth, depth = 0) {
  for (const entry of await readDirSafe(root)) {
    const full = path.join(root, entry.name);
    if (entry.isFile() && entry.name === name) return full;
    if (entry.isDirectory() && depth < maxDepth) {
      const found = await findFile(full, name, maxDepth, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** Simple cache key helper for tests and diagnostics. */
export function cacheFingerprint(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
}

export { defaultCacheDir, normalizeArch };
