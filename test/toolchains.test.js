import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { SetupRequiredError } from '../src/errors.js';
import {
  ToolchainService,
  cacheFingerprint,
  compareVersions,
  linuxDependencyCommands,
  parseGradleVersion,
  parseJavaMajor,
  parseTauriVersion,
  toolLabel,
} from '../src/toolchains.js';
import { tempDir, writeFile } from './helpers.js';

const isWindows = process.platform === 'win32';
const exe = (base) => (isWindows ? `${base}.exe` : base);

async function executable(file) {
  await writeFile(file, '#!/bin/sh\nexit 0\n');
  if (!isWindows) await fs.chmod(file, 0o755);
}

const noopRunner = async () => ({ ok: false, code: 1, stdout: '', stderr: '' });

test('version parsers handle common tool output formats', () => {
  assert.equal(parseJavaMajor('openjdk version "17.0.21" 2025-10-21'), 17);
  assert.equal(parseJavaMajor('java version "1.8.0_392"'), 8);
  assert.equal(parseJavaMajor('openjdk version "21" 2023-09-19'), 21);
  assert.equal(parseJavaMajor('garbage'), null);

  assert.equal(parseGradleVersion('\nWelcome to Gradle 8.13!\n\nGradle 8.13\n'), '8.13');
  assert.equal(parseGradleVersion('Gradle 9.0.0-milestone-1'), '9.0.0-milestone-1');
  assert.equal(parseGradleVersion('nothing'), null);

  assert.equal(parseTauriVersion('tauri-cli 2.13.1'), '2.13.1');
  assert.equal(parseTauriVersion('  tauri-cli 2.8.0-beta.1\n'), '2.8.0-beta.1');
  assert.equal(parseTauriVersion('2.13.1'), null);

  assert.equal(compareVersions('8.13', '8.13.0'), 0);
  assert.equal(compareVersions('8.13.1', '8.13'), 1);
  assert.equal(compareVersions('8.5', '8.13'), -1);
  assert.equal(compareVersions('17', '11'), 1);
  assert.equal(toolLabel('jdk'), 'Java 17+ (JDK)');
  assert.equal(toolLabel('unknown-tool'), 'unknown-tool');
  assert.equal(cacheFingerprint({ a: 1 }).length, 12);
  assert.notEqual(cacheFingerprint({ a: 1 }), cacheFingerprint({ a: 2 }));
});

test('linuxDependencyCommands maps distros and formats', () => {
  const debian = linuxDependencyCommands(['appimage', 'deb'], 'debian');
  assert.ok(debian.packages.includes('libwebkit2gtk-4.1-dev'));
  assert.ok(debian.packages.includes('libxdo-dev'));
  assert.ok(!debian.packages.includes('rpm'));
  assert.match(debian.install(debian.packages), /^sudo apt-get update && sudo apt-get install -y /);

  const debianRpm = linuxDependencyCommands(['rpm'], 'debian');
  assert.ok(debianRpm.packages.includes('rpm'));

  const fedora = linuxDependencyCommands(['deb'], 'fedora');
  assert.ok(fedora.packages.includes('webkit2gtk4.1-devel'));
  assert.ok(!fedora.packages.includes('rpm-build'));
  assert.ok(linuxDependencyCommands(['rpm'], 'fedora').packages.includes('rpm-build'));
  assert.match(fedora.install(fedora.packages), /^sudo dnf install -y /);

  const arch = linuxDependencyCommands(['rpm'], 'arch');
  assert.ok(arch.packages.includes('webkit2gtk-4.1'));
  assert.ok(arch.packages.includes('rpm-tools'));
  assert.match(arch.install(arch.packages), /^sudo pacman -S --needed --noconfirm /);
});

test('JDK inspection accepts JDK 17+ with javac and rejects old or JRE-only installs', async (t) => {
  const dir = await tempDir(t);
  const jdkHome = path.join(dir, 'jdk');
  await writeFile(path.join(jdkHome, 'bin', exe('java')), '');
  await writeFile(path.join(jdkHome, 'bin', exe('javac')), '');
  const runner = async (command, args) => {
    assert.equal(path.basename(command), exe('java'));
    assert.deepEqual(args, ['-version']);
    return { ok: true, code: 0, stdout: '', stderr: 'openjdk version "17.0.21" 2025-10-21' };
  };
  const service = new ToolchainService({
    env: { JAVA_HOME: jdkHome },
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    runner,
  });
  const info = await service.check('jdk');
  assert.equal(info.ok, true);
  assert.equal(info.version, '17');
  assert.equal(info.major, 17);
  assert.equal(info.home, jdkHome);
  assert.equal(info.source, 'JAVA_HOME');
  assert.deepEqual(info.env, { JAVA_HOME: jdkHome });

  // JDK 11 is too old.
  const oldService = new ToolchainService({
    env: { JAVA_HOME: jdkHome },
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    runner: async () => ({ ok: true, code: 0, stdout: '', stderr: 'openjdk version "11.0.22" 2024-01-16' }),
  });
  const old = await oldService.check('jdk');
  assert.equal(old.ok, false);
  assert.equal(old.found, 11);
  assert.match(old.hint, /JDK 17\+/);

  // A JDK directory without javac (a JRE) is not usable for Gradle.
  await fs.rm(path.join(jdkHome, 'bin', exe('javac')));
  const jre = await service.check('jdk');
  assert.equal(jre.ok, false);
});

test('Gradle inspection accepts a cached Gradle 8.13+ installation', async (t) => {
  const dir = await tempDir(t);
  const cacheDir = path.join(dir, 'cache');
  const gradleHome = path.join(cacheDir, 'gradle-8.13');
  const gradleBin = path.join(gradleHome, 'bin', isWindows ? 'gradle.bat' : 'gradle');
  await executable(gradleBin);
  const calls = [];
  const runner = async (command, args, options) => {
    calls.push({ command, args, options });
    return { ok: true, code: 0, stdout: '\nWelcome to Gradle 8.13!\n\nGradle 8.13\n', stderr: '' };
  };
  const service = new ToolchainService({ env: {}, cacheDir, home: path.join(dir, 'home'), runner });
  const info = await service.check('gradle');
  assert.equal(info.ok, true);
  assert.equal(info.version, '8.13');
  assert.equal(info.command, gradleBin);
  assert.equal(info.source, 'WonderWrap cache');
  assert.deepEqual(calls[0].args, ['--version']);
  assert.ok(calls[0].options.env.GRADLE_USER_HOME);

  const oldService = new ToolchainService({
    env: {},
    cacheDir,
    home: path.join(dir, 'home'),
    runner: async () => ({ ok: true, code: 0, stdout: '\nGradle 8.5\n', stderr: '' }),
  });
  const old = await oldService.check('gradle');
  assert.equal(old.ok, false);
  assert.match(old.hint, /Gradle 8\.13/);

  const empty = new ToolchainService({ env: {}, cacheDir: path.join(dir, 'empty'), home: path.join(dir, 'home'), runner: noopRunner });
  assert.equal((await empty.check('gradle')).ok, false);
});

test('Tauri CLI and Android SDK inspection locate cached installs', async (t) => {
  const dir = await tempDir(t);
  const cacheDir = path.join(dir, 'cache');
  const tauriBin = path.join(cacheDir, 'tauri-cli', 'node_modules', '.bin', isWindows ? 'tauri.cmd' : 'tauri');
  await executable(tauriBin);
  const service = new ToolchainService({
    env: {},
    cacheDir,
    home: path.join(dir, 'home'),
    runner: async (command, args) => {
      assert.equal(command, tauriBin);
      assert.deepEqual(args, ['--version']);
      return { ok: true, code: 0, stdout: 'tauri-cli 2.13.1\n', stderr: '' };
    },
  });
  const tauri = await service.check('tauri-cli');
  assert.equal(tauri.ok, true);
  assert.equal(tauri.version, '2.13.1');
  assert.equal(tauri.command, tauriBin);

  const sdkRoot = path.join(dir, 'AndroidSdk');
  await writeFile(path.join(sdkRoot, 'cmdline-tools', 'latest', 'bin', isWindows ? 'sdkmanager.bat' : 'sdkmanager'), '');
  await fs.mkdir(path.join(sdkRoot, 'platform-tools'), { recursive: true });
  await fs.mkdir(path.join(sdkRoot, 'platforms', 'android-36'), { recursive: true });
  await fs.mkdir(path.join(sdkRoot, 'build-tools', '36.0.0'), { recursive: true });
  const sdkService = new ToolchainService({
    // Point the "Android Studio default" probe at an empty directory so the
    // test behaves the same on machines with a real SDK installed.
    env: { ANDROID_HOME: sdkRoot, LOCALAPPDATA: path.join(dir, 'no-local-app-data') },
    cacheDir: path.join(dir, 'cache2'),
    home: path.join(dir, 'home'),
    runner: noopRunner,
  });
  const sdk = await sdkService.check('android-sdk', { compileSdk: 36, buildToolsVersion: '36.0.0' });
  assert.equal(sdk.ok, true);
  assert.equal(sdk.root, sdkRoot);
  assert.equal(sdk.source, 'environment');
  assert.ok(sdk.sdkmanager.endsWith(isWindows ? 'sdkmanager.bat' : 'sdkmanager'));
  assert.deepEqual(sdk.env, { ANDROID_HOME: sdkRoot, ANDROID_SDK_ROOT: sdkRoot });

  await fs.rm(path.join(sdkRoot, 'build-tools', '36.0.0'), { recursive: true });
  const partial = await sdkService.check('android-sdk', { compileSdk: 36, buildToolsVersion: '36.0.0' });
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.missing, ['build-tools;36.0.0']);
  assert.equal(partial.root, sdkRoot);
});

test('Rust inspection detects cargo and rustc in the cargo home', async (t) => {
  const dir = await tempDir(t);
  const home = path.join(dir, 'home');
  const cargoHome = path.join(home, '.cargo');
  await executable(path.join(cargoHome, 'bin', exe('cargo')));
  await executable(path.join(cargoHome, 'bin', exe('rustc')));
  const runner = async (command) => {
    const name = path.basename(command).toLowerCase();
    if (name.startsWith('cargo')) return { ok: true, code: 0, stdout: 'cargo 1.88.0 (873a06493 2025-05-01)\n', stderr: '' };
    return { ok: true, code: 0, stdout: 'rustc 1.88.0 (6b00bc388 2025-06-23)\n', stderr: '' };
  };
  const service = new ToolchainService({ env: {}, cacheDir: path.join(dir, 'cache'), home, runner });
  const info = await service.check('rust');
  assert.equal(info.ok, true);
  assert.equal(info.version, '1.88.0');
  assert.equal(info.cargo, path.join(cargoHome, 'bin', exe('cargo')));
  assert.equal(info.rustc, path.join(cargoHome, 'bin', exe('rustc')));
  assert.deepEqual(info.pathEntries, [path.join(cargoHome, 'bin')]);

  await fs.rm(path.join(cargoHome, 'bin', exe('rustc')));
  const incomplete = await service.check('rust');
  assert.equal(incomplete.ok, false);
  assert.match(incomplete.hint, /rustup default stable/);
});

test('ensure() does not install when autoSetup is disabled or during dry runs', async (t) => {
  const dir = await tempDir(t);
  const service = new ToolchainService({
    env: {},
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    autoSetup: false,
    runner: noopRunner,
  });
  await assert.rejects(
    () => service.ensure('gradle'),
    (error) => error instanceof SetupRequiredError && /Gradle 8\.13.*not found/.test(error.message) && Boolean(error.hint),
  );

  const dry = new ToolchainService({
    env: {},
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    autoSetup: true,
    dryRun: true,
    runner: async () => {
      throw new Error('installer must not run during dry-run ensure');
    },
  });
  const result = await dry.ensure('gradle');
  assert.equal(result.ok, false);
  assert.equal(result.wouldInstall, true);
});

test('platform-specific tools report unsupported or skipped states', async (t) => {
  const dir = await tempDir(t);
  const service = new ToolchainService({
    env: {},
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    runner: noopRunner,
  });
  const linuxDepsOnWindows = await new ToolchainService({
    platform: 'win32',
    env: {},
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    runner: noopRunner,
  }).check('linux-deps');
  assert.equal(linuxDepsOnWindows.ok, true);
  assert.equal(linuxDepsOnWindows.skipped, true);

  const msvcOnLinux = await new ToolchainService({
    platform: 'linux',
    env: {},
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    runner: noopRunner,
  }).check('msvc');
  assert.equal(msvcOnLinux.ok, true);
  assert.equal(msvcOnLinux.skipped, true);

  const linuxService = new ToolchainService({
    platform: 'linux',
    env: {},
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    runner: noopRunner,
  });
  const linuxDeps = await new ToolchainService({
    platform: 'linux',
    env: {},
    cacheDir: path.join(dir, 'cache'),
    home: path.join(dir, 'home'),
    runner: noopRunner,
  }).check('linux-deps', { formats: ['deb'] });
  assert.equal(linuxDeps.ok, false);
  assert.ok(linuxDeps.missing.length > 0);
  assert.match(linuxDeps.hint, /Missing Linux build dependencies/);
  assert.ok(linuxDeps.installCommand.includes('apt-get') || linuxDeps.installCommand.includes('dnf') || linuxDeps.installCommand.includes('pacman'));

  const xcode = await service.check('xcode');
  if (process.platform !== 'darwin') {
    assert.equal(xcode.ok, false);
    assert.equal(xcode.unsupported, true);
    assert.match(xcode.hint, /only available on macOS/);
  }
});
