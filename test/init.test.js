import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { init, renderConfigSource } from '../src/commands/init.js';
import { ConfigError, UsageError, WonderWrapError } from '../src/errors.js';
import { PNG_1X1, exists, silentLogger, tempDir, writeFile } from './helpers.js';

test('init detects an existing JS project and writes a ready-to-use config', async (t) => {
  const dir = await tempDir(t);
  await writeFile(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: '@acme/my-web-app', version: '2.1.0', scripts: { build: 'vite build' } }),
  );
  await writeFile(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  await writeFile(path.join(dir, 'dist', 'index.html'), '<!doctype html>');

  const result = await init({ cwd: dir, yes: true, interactive: false, logger: silentLogger });
  assert.equal(result.configPath, path.join(dir, 'wonderwrap.config.mjs'));
  assert.equal(result.config.name, 'My Web App');
  assert.equal(result.config.packageId, 'com.acme.mywebapp');
  assert.equal(result.config.version, '2.1.0');
  assert.equal(result.config.web.mode, 'dist');
  assert.equal(result.config.web.dist, path.join(dir, 'dist'));
  assert.equal(result.config.web.buildCommand, 'pnpm run build');
  assert.equal(result.gitignoreUpdated, true);

  const source = await fs.readFile(result.configPath, 'utf8');
  assert.match(source, /^\/\*\* @type \{import\('wonderwrap'\)\.WonderWrapConfig\} \*\//);
  assert.match(source, /name: 'My Web App'/);
  assert.match(source, /packageId: 'com\.acme\.mywebapp'/);
  assert.match(source, /version: '2\.1\.0'/);
  assert.match(source, /dist: '\.\/dist'/);
  assert.match(source, /buildCommand: 'pnpm run build'/);

  const gitignore = await fs.readFile(path.join(dir, '.gitignore'), 'utf8');
  assert.match(gitignore, /\.wonderwrap\//);
  assert.match(gitignore, /wonderwrap-dist\//);
});

test('init does not duplicate existing .gitignore entries', async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, '.gitignore'), 'node_modules/\n.wonderwrap/\n');
  const result = await init({
    cwd: dir,
    yes: true,
    interactive: false,
    logger: silentLogger,
    url: 'https://app.example.com',
    name: 'Git App',
    packageId: 'com.example.gitapp',
  });
  assert.equal(result.gitignoreUpdated, true);
  const gitignore = await fs.readFile(path.join(dir, '.gitignore'), 'utf8');
  assert.equal((gitignore.match(/^\.wonderwrap\/$/gm) || []).length, 1);
  assert.match(gitignore, /^wonderwrap-dist\/$/m);
  assert.match(gitignore, /^node_modules\/$/m);

  // A second run with --force must not append duplicate lines.
  const again = await init({ cwd: dir, yes: true, force: true, interactive: false, logger: silentLogger, url: 'https://app.example.com', name: 'Git App', packageId: 'com.example.gitapp' });
  assert.equal(again.gitignoreUpdated, false);
  const after = await fs.readFile(path.join(dir, '.gitignore'), 'utf8');
  assert.equal((after.match(/^wonderwrap-dist\/$/gm) || []).length, 1);
});

test('init refuses to overwrite an existing config unless force is set', async (t) => {
  const dir = await tempDir(t);
  const options = { cwd: dir, yes: true, interactive: false, logger: silentLogger, url: 'https://one.example', name: 'One', packageId: 'com.example.one' };
  await init(options);
  await assert.rejects(
    () => init({ ...options, url: 'https://two.example', name: 'Two', packageId: 'com.example.two' }),
    (error) => error instanceof WonderWrapError && error.code === 'CONFIG_EXISTS' && /--force/.test(error.hint),
  );
  const source = await fs.readFile(path.join(dir, 'wonderwrap.config.mjs'), 'utf8');
  assert.match(source, /name: 'One'/);

  // force rewrites the existing config file (including non-.mjs formats).
  await init({ ...options, url: 'https://two.example', name: 'Two', packageId: 'com.example.two', force: true });
  assert.match(await fs.readFile(path.join(dir, 'wonderwrap.config.mjs'), 'utf8'), /name: 'Two'/);

  const jsonDir = await tempDir(t);
  await writeFile(path.join(jsonDir, 'wonderwrap.json'), '{"name":"Old","packageId":"com.example.old","web":{"url":"https://old.example"}}\n');
  const forced = await init({ ...options, cwd: jsonDir, name: 'New Json', packageId: 'com.example.newjson', url: 'https://new.example', force: true });
  assert.equal(forced.configPath, path.join(jsonDir, 'wonderwrap.json'));
  const parsed = JSON.parse(await fs.readFile(forced.configPath, 'utf8'));
  assert.equal(parsed.name, 'New Json');
  assert.equal(await exists(path.join(jsonDir, 'wonderwrap.config.mjs')), false);
});

test('init supports branding flags and validation failures', async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, 'icon.png'), PNG_1X1);
  await writeFile(path.join(dir, 'assets', 'splash.png'), PNG_1X1);
  const result = await init({
    cwd: dir,
    yes: true,
    interactive: false,
    logger: silentLogger,
    url: 'https://brand.example',
    name: 'Brand App',
    packageId: 'com.example.brand',
    version: '3.0.1',
    icon: './icon.png',
    splash: './assets/splash.png',
    splashBackground: '#101820',
    themePrimary: '#22c55e',
  });
  assert.equal(result.raw.icon, './icon.png');
  assert.equal(result.raw.splash.image, './assets/splash.png');
  assert.equal(result.raw.splash.backgroundColor, '#101820');
  assert.equal(result.raw.theme.background, '#101820');
  assert.equal(result.raw.theme.primary, '#22c55e');
  assert.equal(result.config.icon, path.join(dir, 'icon.png'));
  assert.equal(result.config.splash.image, path.join(dir, 'assets', 'splash.png'));
  assert.equal(result.config.theme.primary, '#22c55e');
  const source = await fs.readFile(result.configPath, 'utf8');
  assert.match(source, /icon: '\.\/icon\.png'/);
  assert.match(source, /splash: \{ image: '\.\/assets\/splash\.png', backgroundColor: '#101820' \}/);

  await assert.rejects(
    () => init({ cwd: dir, yes: true, interactive: false, logger: silentLogger, force: true, url: 'https://x.example', name: 'Bad', packageId: 'not valid' }),
    (error) => error instanceof ConfigError && /packageId/.test(error.message),
  );
  await assert.rejects(
    () => init({ cwd: dir, yes: true, interactive: false, logger: silentLogger, force: true, url: 'https://x.example', name: 'Bad', packageId: 'com.example.bad', icon: './missing.png' }),
    (error) => error instanceof ConfigError && /icon/.test(error.message),
  );
  // Validation failures must not leave a config behind.
  const untouched = await tempDir(t);
  await assert.rejects(
    () => init({ cwd: untouched, yes: true, interactive: false, logger: silentLogger, url: 'https://x.example', name: 'Bad Name/', packageId: 'com.example.bad' }),
    ConfigError,
  );
  assert.equal(await exists(path.join(untouched, 'wonderwrap.config.mjs')), false);
});

test('init rejects conflicting options', async (t) => {
  const dir = await tempDir(t);
  await assert.rejects(() => init({ cwd: dir, url: 'https://a.example', dist: './dist', logger: silentLogger }), UsageError);
  await assert.rejects(() => init({ cwd: dir, url: 'https://a.example', buildCommand: 'npm run build', logger: silentLogger }), UsageError);
});

test('interactive init asks questions, applies defaults and validates answers', async (t) => {
  const dir = await tempDir(t);
  const scripted = [
    'Cool App', // name
    '', // packageId -> default
    '1.4.0', // version
    'url', // web mode
    'https://cool.example', // url
    '', // icon
    '', // splash
  ];
  const asked = [];
  const prompter = {
    async ask(question, { defaultValue = '', validate, transform } = {}) {
      asked.push(question);
      let value = scripted.shift();
      if (value === '') value = defaultValue ?? '';
      if (transform) value = transform(value);
      if (validate) assert.equal(validate(value), null, `answer "${value}" should be valid for "${question}"`);
      return value;
    },
    async confirm() {
      return true;
    },
    close() {},
  };
  const result = await init({ cwd: dir, interactive: true, logger: silentLogger, prompter });
  assert.equal(asked.length, 7);
  assert.match(asked[0], /App name/);
  assert.match(asked[3], /Web source type/);
  assert.equal(scripted.length, 0);
  const base = path.basename(dir).toLowerCase().replace(/[^a-z0-9]/g, '');
  assert.equal(result.config.name, 'Cool App');
  assert.equal(result.config.packageId, `com.example.${base}`);
  assert.equal(result.config.version, '1.4.0');
  assert.equal(result.config.web.mode, 'url');
  assert.equal(result.config.web.url, 'https://cool.example/');
  assert.equal(result.raw.icon, undefined);
  assert.equal(result.raw.splash, undefined);
});

test('interactive init defaults to the dist mode when a build folder exists', async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'vite-site', scripts: { build: 'vite build' } }));
  await writeFile(path.join(dir, 'dist', 'index.html'), '<html></html>');
  // name, packageId, version, mode, dist, buildCommand, entry, icon, splash
  const scripted = ['', '', '', '', '', '', '', '', '']; // accept every default
  const prompter = {
    async ask(question, { defaultValue = '', validate, transform } = {}) {
      let value = scripted.shift();
      assert.notEqual(value, undefined, `unexpected prompt: ${question}`);
      if (value === '') value = defaultValue ?? '';
      if (transform) value = transform(value);
      if (validate) assert.equal(validate(value), null, `default "${value}" should be valid for "${question}"`);
      return value;
    },
    close() {},
  };
  const result = await init({ cwd: dir, interactive: true, logger: silentLogger, prompter });
  assert.equal(scripted.length, 0);
  assert.equal(result.config.web.mode, 'dist');
  assert.equal(result.config.web.dist, path.join(dir, 'dist'));
  assert.equal(result.config.web.buildCommand, 'npm run build');
  assert.equal(result.config.name, 'Vite Site');
});

test('renderConfigSource emits valid ESM, CJS and JSON', () => {
  const raw = { name: "O'Brien App", packageId: 'com.example.obrien', version: '1.0.0', web: { url: 'https://example.com' } };
  const esm = renderConfigSource(raw, { format: 'esm' });
  assert.match(esm, /^\/\*\* @type/);
  assert.match(esm, /^export default \{/m);
  assert.match(esm, /name: 'O\\'Brien App'/);
  assert.match(esm, /\/\/ icon: '\.\/assets\/icon\.png'/);
  // Optional-option hints stay inside the exported object.
  assert.match(esm, /\n  \/\/ icon: '\.\/assets\/icon\.png',\n  \/\/ splash: .*\n  \/\/ theme: .*\n\};\n$/);
  const cjs = renderConfigSource(raw, { format: 'cjs' });
  assert.match(cjs, /^\/\*\* @type/);
  assert.match(cjs, /module\.exports = \{/);
  const json = renderConfigSource(raw, { format: 'json' });
  assert.deepEqual(JSON.parse(json), raw);
});
