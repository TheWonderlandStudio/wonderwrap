import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
  buildDesktop,
  createTauriConfig,
  desktopBundleTargets,
  generateDesktopProject,
  linuxDriver,
  macosDriver,
  windowsDriver,
} from '../src/drivers/desktop.js';
import { exists, makeConfig, makeDist, silentLogger, tempDir } from './helpers.js';

const REMOTE_WEB = { mode: 'url', url: 'https://example.com/', dir: null };

test('desktop drivers only support their own host platforms', () => {
  assert.equal(windowsDriver.support('win32').supported, true);
  assert.equal(windowsDriver.support('linux').supported, false);
  assert.match(windowsDriver.support('linux').reason, /Windows/);
  assert.equal(macosDriver.support('darwin').supported, true);
  assert.equal(macosDriver.support('win32').supported, false);
  assert.match(macosDriver.support('win32').reason, /macOS/);
  assert.equal(linuxDriver.support('linux').supported, true);
  assert.equal(linuxDriver.support('darwin').supported, false);
  assert.match(linuxDriver.support('darwin').reason, /Linux/);

  assert.deepEqual(desktopBundleTargets('windows', ['exe', 'msi']), ['nsis', 'msi']);
  assert.deepEqual(desktopBundleTargets('linux', ['appimage', 'deb', 'rpm']), ['appimage', 'deb', 'rpm']);
  assert.deepEqual(desktopBundleTargets('macos', ['dmg']), ['dmg']);
});

test('createTauriConfig maps remote and local web sources correctly', () => {
  const dir = process.cwd();
  const remote = createTauriConfig(makeConfig({ name: 'Demo', description: 'A demo app' }, dir), 'windows', ['exe']);
  assert.equal(remote.productName, 'Demo');
  assert.equal(remote.identifier, 'com.example.demo');
  assert.equal(remote.version, '1.0.0');
  assert.equal(remote.build.frontendDist, '../web');
  assert.equal(remote.app.windows[0].url, 'https://example.com/');
  assert.equal(remote.app.windows[0].title, 'Demo');
  assert.equal(remote.app.windows[0].backgroundColor, '#0f172a');
  assert.deepEqual(remote.bundle.targets, ['nsis']);
  assert.equal(remote.bundle.windows.webviewInstallMode.type, 'downloadBootstrapper');
  assert.equal(remote.bundle.windows.nsis.installMode, 'currentUser');
  assert.equal(remote.bundle.publisher, 'TheWonderlandStudio');
  assert.equal(remote.bundle.shortDescription, 'A demo app');
  assert.ok(remote.bundle.icon.includes('icons/icon.ico'));
  assert.ok(remote.bundle.icon.includes('icons/icon.icns'));

  const local = createTauriConfig(
    makeConfig({ web: { dist: './dist' }, homepage: 'https://demo.example', theme: { primary: '#f97316' } }, dir),
    'linux',
    ['appimage', 'deb'],
  );
  assert.equal(local.app.windows[0].url, 'index.html');
  assert.equal(local.app.windows[0].backgroundColor, '#0f172a');
  assert.equal(local.bundle.homepage, 'https://demo.example/');
  assert.deepEqual(local.bundle.targets, ['appimage', 'deb']);
  assert.equal(local.bundle.windows, undefined);

  // Long descriptions are clipped to the limits Tauri accepts.
  const long = createTauriConfig(makeConfig({ description: 'x'.repeat(400) }, dir), 'macos', ['dmg']);
  assert.equal(long.bundle.shortDescription.length, 80);
  assert.equal(long.bundle.longDescription.length, 400);
});

test('generateDesktopProject writes Rust, Tauri config, capabilities and icons', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({ name: 'Demo App', author: 'Example Studio', homepage: 'https://demo.example' }, dir);
  const project = await generateDesktopProject({
    config,
    target: 'windows',
    formats: ['exe', 'msi'],
    web: REMOTE_WEB,
    logger: silentLogger,
  });

  const files = [
    'src-tauri/Cargo.toml',
    'src-tauri/build.rs',
    'src-tauri/src/main.rs',
    'src-tauri/tauri.conf.json',
    'src-tauri/capabilities/default.json',
    'src-tauri/icons/32x32.png',
    'src-tauri/icons/128x128.png',
    'src-tauri/icons/128x128@2x.png',
    'src-tauri/icons/icon.ico',
    'src-tauri/icons/icon.icns',
    'web/index.html',
  ];
  for (const file of files) {
    assert.ok(await exists(path.join(project.projectDir, file)), `${file} should exist`);
  }

  const cargo = await fs.readFile(path.join(project.tauriDir, 'Cargo.toml'), 'utf8');
  assert.match(cargo, /^name = "wonderwrap-app"$/m);
  assert.match(cargo, /^version = "1\.0\.0"$/m);
  assert.match(cargo, /^authors = \["Example Studio"\]$/m);
  assert.match(cargo, /tauri-build = \{ version = "2", features = \[\] \}/);
  assert.match(cargo, /tauri = \{ version = "2", features = \[\] \}/);
  assert.match(cargo, /^panic = "abort"$/m);
  assert.match(cargo, /^codegen-units = 1$/m);
  assert.match(cargo, /^lto = true$/m);
  assert.match(cargo, /^opt-level = "s"$/m);
  assert.match(cargo, /^strip = true$/m);

  const main = await fs.readFile(path.join(project.tauriDir, 'src', 'main.rs'), 'utf8');
  assert.match(main, /windows_subsystem = "windows"/);
  assert.match(main, /tauri::Builder::default\(\)/);
  assert.match(main, /tauri::generate_context!\(\)/);

  const tauriConfig = JSON.parse(await fs.readFile(path.join(project.tauriDir, 'tauri.conf.json'), 'utf8'));
  assert.equal(tauriConfig.$schema, 'https://schema.tauri.app/config/2');
  assert.equal(tauriConfig.productName, 'Demo App');
  assert.equal(tauriConfig.identifier, 'com.example.demo');
  assert.deepEqual(tauriConfig.bundle.targets, ['nsis', 'msi']);
  assert.equal(tauriConfig.bundle.homepage, 'https://demo.example/');
  assert.equal(tauriConfig.app.windows[0].url, 'https://example.com/');

  const capabilities = JSON.parse(await fs.readFile(path.join(project.tauriDir, 'capabilities', 'default.json'), 'utf8'));
  assert.deepEqual(capabilities.windows, ['main']);
  assert.deepEqual(capabilities.permissions, ['core:default']);
});

test('generateDesktopProject copies local web assets', async (t) => {
  const dir = await tempDir(t);
  const dist = await makeDist(path.join(dir, 'dist'));
  const config = makeConfig({ web: { dist: './dist' } }, dir);
  const project = await generateDesktopProject({
    config,
    target: 'linux',
    formats: ['appimage'],
    web: { mode: 'dist', dir: dist },
    logger: silentLogger,
  });
  assert.equal(await fs.readFile(path.join(project.webDir, 'index.html'), 'utf8'), await fs.readFile(path.join(dist, 'index.html'), 'utf8'));
  assert.ok(await exists(path.join(project.webDir, 'assets', 'app.js')));
  assert.equal(JSON.parse(await fs.readFile(path.join(project.tauriDir, 'tauri.conf.json'), 'utf8')).app.windows[0].url, 'index.html');
});

test('buildDesktop runs tauri build and publishes installers', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({}, dir);
  const events = [];
  const runner = async (command, args, options = {}) => {
    events.push({ command, args, cwd: options.cwd });
    const tauriDir = path.join(options.cwd, 'src-tauri');
    const bundleRoot = path.join(tauriDir, 'target', 'release', 'bundle');
    const outputs = [
      ['nsis', 'demo-app_1.0.0_x64-setup.exe', 'fake-nsis'],
      ['msi', 'demo-app_1.0.0_x64_en-US.msi', 'fake-msi'],
    ];
    for (const [bundle, name, content] of outputs) {
      await fs.mkdir(path.join(bundleRoot, bundle), { recursive: true });
      await fs.writeFile(path.join(bundleRoot, bundle, name), content);
    }
    return { ok: true, code: 0, stdout: 'Finished release build', stderr: '' };
  };
  const ensured = [];
  const toolchains = {
    env: { PATH: 'fake-path' },
    ensure: async (id, options) => {
      ensured.push(id);
      return { ok: true, id, command: 'fake-tauri', version: '2.13.1' };
    },
  };

  const artifacts = await buildDesktop({
    config,
    target: 'windows',
    formats: ['exe', 'msi'],
    web: REMOTE_WEB,
    toolchains,
    logger: silentLogger,
    runner,
  });

  assert.deepEqual(ensured, ['msvc', 'rust', 'tauri-cli']);
  assert.equal(events.length, 1);
  assert.equal(events[0].command, 'fake-tauri');
  assert.deepEqual(events[0].args, ['build']);
  assert.deepEqual(artifacts.map((artifact) => artifact.name), ['demo-app-1.0.0-setup.exe', 'demo-app-1.0.0.msi']);
  assert.deepEqual(artifacts.map((artifact) => artifact.target), ['windows', 'windows']);
  assert.equal(await fs.readFile(path.join(config.outputDir, 'demo-app-1.0.0-setup.exe'), 'utf8'), 'fake-nsis');
  assert.equal(await fs.readFile(path.join(config.outputDir, 'demo-app-1.0.0.msi'), 'utf8'), 'fake-msi');
  assert.ok(await exists(path.join(config.workDir, 'logs', 'desktop-windows.log')));
});

test('buildDesktop reports Tauri failures and missing artifacts', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({}, dir);
  const toolchains = {
    env: {},
    ensure: async (id) => ({ ok: true, id, command: 'fake-tauri' }),
  };

  await assert.rejects(
    () =>
      buildDesktop({
        config,
        target: 'windows',
        formats: ['exe'],
        web: REMOTE_WEB,
        toolchains,
        logger: silentLogger,
        runner: async () => ({ ok: false, code: 101, stdout: '', stderr: 'error: linker `link.exe` not found' }),
      }),
    (error) => {
      assert.match(error.message, /Tauri exited with code 101/);
      assert.match(error.hint, /link\.exe/);
      return true;
    },
  );

  await assert.rejects(
    () =>
      buildDesktop({
        config,
        target: 'windows',
        formats: ['exe'],
        web: REMOTE_WEB,
        toolchains,
        logger: silentLogger,
        runner: async () => ({ ok: true, code: 0, stdout: '', stderr: '' }),
      }),
    (error) => {
      assert.match(error.message, /no exe installer was found/);
      return true;
    },
  );
});
