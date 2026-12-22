import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
  defineConfig,
  expandTargets,
  loadConfig,
  normalizeConfig,
  normalizeFormats,
  resolveTargetFormats,
} from '../src/config.js';
import { ConfigError, UsageError } from '../src/errors.js';
import { makeConfig, tempDir, writeFile } from './helpers.js';

test('normalizeConfig fills sensible defaults', () => {
  const dir = path.resolve('/tmp/project');
  const config = normalizeConfig({ name: 'Demo', packageId: 'com.example.demo', web: { url: 'https://example.com' } }, { baseDir: dir });
  assert.equal(config.version, '1.0.0');
  assert.equal(config.author, 'TheWonderlandStudio');
  assert.deepEqual(config.theme, { background: '#0f172a', primary: '#6366f1' });
  assert.deepEqual(config.web, { mode: 'url', url: 'https://example.com/', dist: null, buildCommand: null });
  assert.deepEqual(config.android.formats, ['apk']);
  assert.equal(config.android.minSdk, 24);
  assert.equal(config.android.targetSdk, 36);
  assert.equal(config.android.compileSdk, 36);
  assert.equal(config.android.versionCode, 10000);
  assert.deepEqual(config.ios.formats, ['ipa']);
  assert.equal(config.ios.teamId, null);
  assert.deepEqual(config.windows.formats, ['exe']);
  assert.deepEqual(config.macos.formats, ['dmg']);
  assert.deepEqual(config.linux.formats, ['appimage', 'deb']);
  assert.equal(config.outputDir, path.join(dir, 'wonderwrap-dist'));
  assert.equal(config.workDir, path.join(dir, '.wonderwrap'));
  assert.equal(config.autoSetup, true);
  assert.deepEqual(config.hooks, { beforeBuild: [], afterBuild: [] });
  assert.equal(config.splash.image, null);
  assert.equal(config.splash.backgroundColor, '#0f172a');
});

test('defineConfig is an identity helper', () => {
  const input = { name: 'X', packageId: 'com.x.y', web: { url: 'https://x.test' } };
  assert.equal(defineConfig(input), input);
});

test('normalizeConfig resolves local dist, buildCommand and colours', async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  await writeFile(path.join(dir, 'assets', 'splash.png'), 'not-really-a-png');
  const config = normalizeConfig(
    {
      name: 'Local',
      packageId: 'com.example.local',
      version: '2.3.4',
      web: { dist: './dist', buildCommand: 'npm run build' },
      splash: { image: 'assets/splash.png', backgroundColor: '#112233' },
      icon: 'icon.svg',
      theme: { primary: '#ff0000' },
      orientation: 'portrait',
      hooks: { beforeBuild: 'echo one', afterBuild: ['echo two', 'echo three'] },
      android: { formats: ['apk', 'aab'], minSdk: 26, permissions: ['android.permission.CAMERA'] },
      windows: { formats: ['exe', 'msi'] },
      linux: { formats: ['rpm', 'nsis'].slice(0, 1) },
      ios: { teamId: 'ABC1234567', exportMethod: 'ad-hoc', buildNumber: 7 },
    },
    { baseDir: dir },
  );
  assert.equal(config.web.mode, 'dist');
  assert.equal(config.web.dist, path.join(dir, 'dist'));
  assert.equal(config.web.buildCommand, 'npm run build');
  assert.equal(config.splash.image, path.join(dir, 'assets', 'splash.png'));
  assert.equal(config.splash.backgroundColor, '#112233');
  assert.equal(config.icon, path.join(dir, 'icon.svg'));
  assert.deepEqual(config.theme, { background: '#0f172a', primary: '#ff0000' });
  assert.deepEqual(config.hooks.beforeBuild, ['echo one']);
  assert.deepEqual(config.hooks.afterBuild, ['echo two', 'echo three']);
  assert.deepEqual(config.android.formats, ['apk', 'aab']);
  assert.equal(config.android.minSdk, 26);
  assert.equal(config.android.targetSdk, 36);
  assert.equal(config.android.versionCode, 20304);
  // 2.3.4 -> 2 * 10000 + 3 * 100 + 4
  assert.deepEqual(config.android.permissions, ['android.permission.INTERNET', 'android.permission.CAMERA']);
  assert.deepEqual(config.windows.formats, ['exe', 'msi']);
  assert.deepEqual(config.linux.formats, ['rpm']);
  assert.equal(config.ios.teamId, 'ABC1234567');
  assert.equal(config.ios.exportMethod, 'ad-hoc');
  assert.equal(config.ios.buildNumber, '7');
  assert.equal(config.orientation, 'portrait');
});

test('minSdk cannot exceed targetSdk', () => {
  assert.throws(
    () => makeConfig({ android: { minSdk: 40 } }),
    (error) => error instanceof ConfigError && /minSdk/.test(error.message),
  );
});

test('version derives Android versionCode', () => {
  const config = makeConfig({ version: '10.20.30' });
  assert.equal(config.android.versionCode, 10 * 10000 + 20 * 100 + 30);
  assert.throws(() => makeConfig({ version: '1.0' }), /version/);
  assert.throws(() => makeConfig({ version: '1.0.0-beta.1' }), /version/);
});

test('packageId validation rejects malformed identifiers', () => {
  for (const bad of ['demo', 'com..demo', '1com.example', 'com.example-app', 'com.1example.app', 'com.example.app.']) {
    assert.throws(() => makeConfig({ packageId: bad }), ConfigError, `expected ${bad} to be rejected`);
  }
  assert.equal(makeConfig({ packageId: 'io.TheWonderlandStudio.app2' }).packageId, 'io.TheWonderlandStudio.app2');
});

test('name validation rejects unsafe characters and empty names', () => {
  assert.throws(() => makeConfig({ name: '' }), /name/);
  assert.throws(() => makeConfig({ name: 'Bad/Name' }), /name/);
  assert.throws(() => makeConfig({ name: 'x'.repeat(81) }), /name/);
  assert.equal(makeConfig({ name: '  Trimmed  ' }).name, 'Trimmed');
});

test('web source validation', () => {
  assert.throws(() => makeConfig({ web: {} }), /exactly one/);
  assert.throws(() => makeConfig({ web: { url: 'https://a.test', dist: './dist' } }), /exactly one/);
  assert.throws(() => makeConfig({ web: { url: 'ftp://a.test' } }), /http or https/);
  assert.throws(() => makeConfig({ web: { url: 'https://user:pass@a.test' } }), /credentials/);
  assert.throws(() => makeConfig({ web: { url: 'https://a.test', buildCommand: 'npm run build' } }), /buildCommand/);
  assert.throws(() => makeConfig({ web: { dist: '.' } }), /web\.dist/);
  assert.throws(() => makeConfig({ web: { dist: '..' } }), /web\.dist/);
  assert.throws(() => makeConfig({ web: { dist: '.wonderwrap/site' } }), /workDir/);
  assert.equal(makeConfig({ web: 'https://a.test/path?q=1' }).web.url, 'https://a.test/path?q=1');
});

test('unknown keys and invalid colours are reported with their path', () => {
  assert.throws(() => makeConfig({ unknownOption: true }), (error) => /unknownOption/.test(error.message));
  assert.throws(() => makeConfig({ theme: { primary: 'purple' } }), (error) => /theme\.primary/.test(error.message));
  assert.throws(() => makeConfig({ android: { formats: ['exe'] } }), (error) => /android\.formats/.test(error.message));
  assert.throws(() => makeConfig({ windows: { formats: ['dmg'] } }), (error) => /windows\.formats/.test(error.message));
  assert.throws(() => makeConfig({ splash: { backgroundColor: 'nope' } }), (error) => /splash\.backgroundColor/.test(error.message));
  assert.throws(() => makeConfig({ autoSetup: 'yes' }), /autoSetup/);
});

test('workDir, outputDir and web.dist must not overlap', () => {
  assert.throws(() => makeConfig({ outputDir: '.wonderwrap/out' }), /overlap|contain/);
  assert.throws(() => makeConfig({ outputDir: 'dist', web: { dist: './dist' } }), /overlap/);
  assert.throws(() => makeConfig({ outputDir: 'dist', web: { dist: './dist/sub' } }), /overlap/);
});

test('normalizeFormats accepts comma strings, aliases and rejects unknown formats', () => {
  assert.deepEqual(normalizeFormats('android', 'apk, aab'), ['apk', 'aab']);
  assert.deepEqual(normalizeFormats('windows', ['nsis', 'setup', 'msi', 'exe']), ['exe', 'msi']);
  assert.deepEqual(normalizeFormats('macos', 'DMG'), ['dmg']);
  assert.deepEqual(normalizeFormats('ios', undefined), ['ipa']);
  assert.deepEqual(normalizeFormats('android', 'apk,apk,AAB'), ['apk', 'aab']);
  assert.throws(() => normalizeFormats('ios', ['apk']), /ios\.formats/);
  assert.throws(() => normalizeFormats('linux', 'exe'), /linux\.formats/);
  assert.throws(() => normalizeFormats('linux', ''), (error) => error instanceof ConfigError && /linux\.formats/.test(error.message));
  assert.throws(() => normalizeFormats('android', 'apk,ipa'), /android\.formats/);
});

test('expandTargets handles aliases, commas, duplicates and "all"', () => {
  assert.deepEqual(expandTargets('all'), ['android', 'ios', 'windows', 'macos', 'linux']);
  assert.deepEqual(expandTargets(['win', 'windows', 'mac']), ['windows', 'macos']);
  assert.deepEqual(expandTargets(['android,windows', 'all']), ['android', 'windows', 'ios', 'macos', 'linux']);
  assert.deepEqual(expandTargets([]), []);
  assert.throws(() => expandTargets(['amiga']), (error) => error instanceof UsageError && /amiga/.test(error.message));
  assert.throws(() => expandTargets(['']), UsageError);
});

test('resolveTargetFormats applies overrides and otherwise uses config', () => {
  const config = makeConfig({ android: { formats: ['apk', 'aab'] } });
  assert.deepEqual(resolveTargetFormats(config, 'android'), ['apk', 'aab']);
  assert.deepEqual(resolveTargetFormats(config, 'android', 'apk'), ['apk']);
  assert.deepEqual(resolveTargetFormats(config, 'android', 'aab,apk'), ['aab', 'apk']);
});

test('loadConfig reads .mjs configs and resolves relative paths from the config directory', async (t) => {
  const dir = await tempDir(t);
  await writeFile(
    path.join(dir, 'wonderwrap.config.mjs'),
    `export default { name: 'Loaded', packageId: 'com.example.loaded', web: { dist: './dist' }, outputDir: 'out' };\n`,
  );
  const loaded = await loadConfig({ cwd: dir });
  assert.equal(loaded.path, path.join(dir, 'wonderwrap.config.mjs'));
  assert.equal(loaded.dir, dir);
  assert.equal(loaded.config.web.dist, path.join(dir, 'dist'));
  assert.equal(loaded.config.outputDir, path.join(dir, 'out'));

  const nested = path.join(dir, 'packages', 'inside');
  await fs.mkdir(nested, { recursive: true });
  const fromNested = await loadConfig({ cwd: nested });
  assert.equal(fromNested.path, path.join(dir, 'wonderwrap.config.mjs'));
});

test('loadConfig reads json and cjs configs', async (t) => {
  const jsonDir = await tempDir(t);
  await writeFile(
    path.join(jsonDir, 'wonderwrap.json'),
    JSON.stringify({ name: 'Json App', packageId: 'com.example.jsonapp', web: { url: 'https://json.example' } }),
  );
  const json = await loadConfig({ cwd: jsonDir });
  assert.equal(json.config.name, 'Json App');

  const cjsDir = await tempDir(t);
  await writeFile(
    path.join(cjsDir, 'wonderwrap.config.cjs'),
    `module.exports = { name: 'Cjs App', packageId: 'com.example.cjsapp', web: { url: 'https://cjs.example' } };\n`,
  );
  const cjs = await loadConfig({ cwd: cjsDir });
  assert.equal(cjs.config.name, 'Cjs App');
});

test('loadConfig reports missing and invalid configs clearly', async (t) => {
  const empty = await tempDir(t);
  // Use an explicit nonexistent file so the test does not depend on parent folders.
  await assert.rejects(() => loadConfig({ cwd: empty, configPath: 'missing.config.mjs' }), (error) => {
    return error instanceof ConfigError && /Config file not found/.test(error.message);
  });
  assert.equal(await loadConfig({ cwd: empty, required: false }), null);

  const dir = await tempDir(t);
  await writeFile(path.join(dir, 'wonderwrap.config.mjs'), 'export default { name: "Broken" };\n');
  await assert.rejects(() => loadConfig({ cwd: dir }), (error) => {
    return error instanceof ConfigError && /wonderwrap\.config\.mjs/.test(error.message) && /packageId/.test(error.message);
  });

  await writeFile(path.join(dir, 'wonderwrap.config.mjs'), 'export default {;\n');
  await assert.rejects(() => loadConfig({ cwd: dir }), (error) => error instanceof ConfigError && /Could not load/.test(error.message));
});
