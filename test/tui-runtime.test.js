import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { UsageError } from '../src/errors.js';
import { assertInteractive, runTui } from '../src/tui/index.js';
import { stripAnsi } from '../src/tui/render.js';
import { exists, makeConfig, tempDir } from './helpers.js';

const ENTER_SCREEN = '\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H';
const LEAVE_SCREEN = '\x1b[0m\x1b[?25h\x1b[?1049l';

class FakeInput extends EventEmitter {
  constructor({ isTTY = true } = {}) {
    super();
    this.isTTY = isTTY;
    this.rawModes = [];
    this.paused = false;
    this.resumed = false;
    this.encoding = null;
  }

  setRawMode(value) {
    this.rawModes.push(Boolean(value));
    return this;
  }

  resume() {
    this.resumed = true;
    return this;
  }

  pause() {
    this.paused = true;
    return this;
  }

  setEncoding(encoding) {
    this.encoding = encoding;
    return this;
  }
}

class FakeOutput extends EventEmitter {
  constructor(columns = 100, rows = 34, { isTTY = true } = {}) {
    super();
    this.isTTY = isTTY;
    this.columns = columns;
    this.rows = rows;
    this.chunks = [];
  }

  write(chunk) {
    this.chunks.push(String(chunk));
    return true;
  }

  get text() {
    return this.chunks.join('');
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Text of the most recent frame drawn by the TUI (ANSI stripped). */
function frame(output) {
  const text = output.text;
  const start = text.lastIndexOf('\x1b[H');
  const body = start === -1 ? text : text.slice(start + 3);
  return stripAnsi(body.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, ''));
}

async function waitFor(predicate, label, output, timeout = 4000) {
  const started = Date.now();
  for (;;) {
    let value = false;
    try {
      value = predicate();
    } catch {
      value = false;
    }
    if (value) return value;
    if (Date.now() - started > timeout) {
      const last = output ? frame(output) : '';
      throw new Error(`Timed out waiting for ${label}\n--- last frame ---\n${last}\n--- output tail ---\n${output ? output.text.slice(-600) : ''}`);
    }
    await sleep(5);
  }
}

function waitFrame(output, needle, timeout = 4000) {
  return waitFor(() => frame(output).includes(needle), JSON.stringify(needle), output, timeout);
}

function makeLoaded(dir, overrides = {}) {
  return { config: makeConfig(overrides, dir), path: path.join(dir, 'wonderwrap.config.mjs'), dir };
}

/** Start the TUI against fake TTY streams and make sure it is torn down after the test. */
async function startTui(t, options = {}) {
  const input = new FakeInput({ isTTY: options.inputTTY ?? true });
  const output = new FakeOutput(options.columns ?? 140, options.rows ?? 40, { isTTY: options.outputTTY ?? true });
  let settled = false;
  const promise = runTui({
    input,
    output,
    env: options.env ?? {},
    color: options.color ?? false,
    tickMs: 5,
    // Pin the simulated host so the expectations below hold on Linux, macOS and Windows CI.
    platform: 'win32',
    arch: 'x64',
    ...options,
  });
  const tracked = promise.then(
    (code) => {
      settled = true;
      return code;
    },
    (error) => {
      settled = true;
      throw error;
    },
  );
  // Avoid unhandled rejections if a test fails before awaiting the promise.
  tracked.catch(() => {});
  t.after(async () => {
    if (settled) return;
    input.emit('data', '\x03');
    await Promise.race([tracked.catch(() => {}), sleep(300)]);
  });
  return { input, output, promise: tracked };
}

test('assertInteractive rejects non-TTY streams and TERM=dumb', async () => {
  const ttyIn = { isTTY: true };
  const ttyOut = { isTTY: true };
  assert.doesNotThrow(() => assertInteractive({ input: ttyIn, output: ttyOut, env: { TERM: 'xterm-256color' } }));

  for (const [input, output, env, pattern] of [
    [{ isTTY: false }, ttyOut, {}, /needs a terminal/],
    [ttyIn, { isTTY: false }, {}, /needs a terminal/],
    [{}, {}, {}, /needs a terminal/],
    [ttyIn, ttyOut, { TERM: 'dumb' }, /TERM=dumb/],
  ]) {
    assert.throws(
      () => assertInteractive({ input, output, env }),
      (error) => error instanceof UsageError && pattern.test(error.message) && /wonderwrap build/.test(String(error.hint)),
    );
  }

  const input = new FakeInput({ isTTY: false });
  const output = new FakeOutput(100, 34, { isTTY: false });
  await assert.rejects(
    runTui({ cwd: process.cwd(), input, output, env: {}, loadConfigFn: async () => null }),
    (error) => error instanceof UsageError && /needs a terminal/.test(error.message),
  );
  assert.equal(output.text, '', 'nothing is written before the TTY check passes');
  assert.deepEqual(input.rawModes, []);
});

test('TUI enters the alternate screen, renders the dashboard and exits cleanly on q and Ctrl+C', async (t) => {
  const dir = await tempDir(t);
  const loaded = makeLoaded(dir);
  const loadConfigFn = async () => loaded;

  const first = await startTui(t, { cwd: dir, loadConfigFn });
  await waitFrame(first.output, 'Demo App');
  const text = first.output.text;
  assert.ok(text.startsWith(ENTER_SCREEN));
  assert.deepEqual(first.input.rawModes, [true]);
  assert.equal(first.input.encoding, 'utf8');
  assert.equal(first.input.resumed, true);
  assert.match(frame(first.output), /Selected 2 of 2 buildable/);

  first.input.emit('data', 'q');
  assert.equal(await first.promise, 0);
  assert.deepEqual(first.input.rawModes, [true, false]);
  assert.equal(first.input.paused, true);
  assert.equal(first.input.listenerCount('data'), 0);
  assert.equal(first.output.listenerCount('resize'), 0);
  assert.ok(first.output.text.endsWith(LEAVE_SCREEN));

  const second = await startTui(t, { cwd: dir, loadConfigFn });
  await waitFrame(second.output, 'Demo App');
  second.input.emit('data', '\x03');
  assert.equal(await second.promise, 130);
  assert.deepEqual(second.input.rawModes, [true, false]);
  assert.ok(second.output.text.endsWith(LEAVE_SCREEN));
});

test('build flow streams logs and progress into the running screen', async (t) => {
  const dir = await tempDir(t);
  const loaded = makeLoaded(dir);
  const calls = [];
  let finishBuild;
  const buildFn = (options) => {
    calls.push(options);
    return new Promise((resolve, reject) => {
      finishBuild = { resolve, reject };
    });
  };
  const { input, output, promise } = await startTui(t, { cwd: dir, loadConfigFn: async () => loaded, buildFn });
  await waitFrame(output, 'Demo App');
  input.emit('data', 'b');
  await waitFor(() => calls.length === 1, 'build to start', output);

  const options = calls[0];
  assert.deepEqual(options.targets, ['android', 'windows']);
  assert.deepEqual(options.targetFormats, { android: ['apk'], windows: ['exe'] });
  assert.equal(options.dryRun, false);
  assert.equal(options.setup, undefined);
  assert.equal(options.cwd, dir);
  assert.equal(options.platform, 'win32');
  assert.equal(options.arch, 'x64');
  assert.equal(typeof options.onProgress, 'function');
  assert.equal(typeof options.logger.info, 'function');
  await waitFrame(output, 'Building');

  options.logger.step('Preparing local web build');
  options.logger.info('Compiling Android project (assembleRelease)');
  options.onProgress({ type: 'start', targets: [] });
  options.onProgress({ type: 'phase', phase: 'web', message: 'Preparing local web build' });
  options.onProgress({ type: 'target-start', target: 'android', label: 'Android', formats: ['apk'] });
  await waitFrame(output, 'Compiling Android project (assembleRelease)');
  let current = frame(output);
  assert.match(current, /Building • Android/);
  assert.match(current, /Logs • lines 1–2 of 2 • following/);
  assert.match(current, /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Android\s+apk\s+building…/);
  assert.match(current, /○ Windows\s+exe\s+waiting/);

  options.onProgress({
    type: 'target-done',
    target: 'android',
    label: 'Android',
    formats: ['apk'],
    status: 'built',
    durationMs: 4300,
    artifacts: [{ name: 'local-smoke-app-2.4.1.apk', size: 51692 }],
  });
  await waitFrame(output, 'local-smoke-app-2.4.1.apk (50.5 KB)');
  current = frame(output);
  assert.match(current, /✔ Android\s+apk\s+built • 1 artifact • 50\.5 KB • 4\.3s/);

  finishBuild.resolve({
    ok: true,
    dryRun: false,
    durationMs: 5100,
    outputDir: path.join(dir, 'wonderwrap-dist'),
    targets: [
      { target: 'android', status: 'built', formats: ['apk'], artifacts: [{ name: 'local-smoke-app-2.4.1.apk', size: 51692 }], durationMs: 4300 },
      { target: 'windows', status: 'skipped', reason: 'Needs Windows.' },
    ],
  });
  await waitFrame(output, '✔ done');
  current = frame(output);
  assert.match(current, /1 built • 1 skipped • 5\.1s • wonderwrap-dist/);
  assert.match(current, /Enter\/Esc Back to dashboard/);

  input.emit('data', '\r');
  await waitFrame(output, 'Dashboard');
  assert.match(frame(output), /Selected 2 of 2 buildable/);
  input.emit('data', 'q');
  assert.equal(await promise, 0);
});

test('dry run and auto-setup off are forwarded to the build', async (t) => {
  const dir = await tempDir(t);
  const loaded = makeLoaded(dir);
  const calls = [];
  const buildFn = async (options) => {
    calls.push(options);
    options.onProgress({ type: 'start', targets: [] });
    options.onProgress({
      type: 'target-done',
      target: 'android',
      label: 'Android',
      formats: ['apk'],
      status: 'planned',
      tools: [{ id: 'jdk', ok: true }, { id: 'android-sdk', ok: false }],
      outputs: ['apk'],
      durationMs: 0,
    });
    options.onProgress({
      type: 'target-done',
      target: 'windows',
      label: 'Windows',
      formats: ['exe'],
      status: 'planned',
      tools: [],
      outputs: ['exe'],
      durationMs: 0,
    });
    return {
      ok: true,
      dryRun: true,
      durationMs: 120,
      outputDir: path.join(dir, 'wonderwrap-dist'),
      targets: [
        { target: 'android', status: 'planned', tools: [{ id: 'jdk', ok: true }, { id: 'android-sdk', ok: false }], outputs: ['apk'] },
        { target: 'windows', status: 'planned', tools: [], outputs: ['exe'] },
      ],
    };
  };
  const { input, output, promise } = await startTui(t, { cwd: dir, loadConfigFn: async () => loaded, buildFn });
  await waitFrame(output, 'Demo App');
  input.emit('data', 't');
  await waitFrame(output, 'Dry run is on');
  input.emit('data', 'u');
  await waitFor(() => /Dry run on\s+•\s+Auto-setup off/.test(frame(output)), 'auto-setup off', output);
  input.emit('data', 'b');
  await waitFor(() => calls.length === 1, 'build to start', output);

  assert.equal(calls[0].dryRun, true);
  assert.equal(calls[0].setup, false);
  await waitFrame(output, 'Dry run — no files were built and no tools were installed.');
  const current = frame(output);
  assert.match(current, /Previewing build plan/);
  assert.match(current, /● Android\s+apk\s+plan ready • 1\/2 tools ready • 1 would be installed • outputs: apk/);
  assert.match(current, /● Windows\s+exe\s+plan ready • no tools required • outputs: exe/);

  input.emit('data', 'q');
  assert.equal(await promise, 0);
});

test('build failures with and without a summary are reported in the UI', async (t) => {
  const dir = await tempDir(t);
  const loaded = makeLoaded(dir);
  const failures = [
    Object.assign(new Error('Build failed for: android'), {
      hint: 'See the output above for details.',
      summary: {
        ok: false,
        dryRun: false,
        outputDir: path.join(dir, 'wonderwrap-dist'),
        targets: [
          {
            target: 'android',
            status: 'failed',
            error: { message: 'Gradle failed with exit code 1', hint: 'See .wonderwrap/logs/build-android.log' },
            durationMs: 3200,
          },
        ],
      },
    }),
    Object.assign(new Error('Something exploded'), { hint: 'Try again with --verbose.' }),
  ];
  const buildFn = async () => {
    throw failures.shift();
  };
  const { input, output, promise } = await startTui(t, { cwd: dir, loadConfigFn: async () => loaded, buildFn });
  await waitFrame(output, 'Demo App');

  input.emit('data', 'b');
  await waitFrame(output, '✖ failed');
  let current = frame(output);
  assert.match(current, /✖ Android\s+apk\s+failed • 3\.2s/);
  assert.match(current, /Gradle failed with exit code 1/);
  assert.match(current, /See \.wonderwrap\/logs\/build-android\.log/);
  assert.match(current, /Build failed for: android/);
  assert.match(current, /See the output above for details\./);
  assert.match(current, /○ Windows\s+exe\s+not built/);

  input.emit('data', '\x1b');
  await waitFrame(output, 'Dashboard');
  assert.match(frame(output), /Selected 2 of 2 buildable/);

  input.emit('data', 'b');
  await waitFor(() => frame(output).includes('Something exploded') && frame(output).includes('Try again'), 'error in logs', output);
  current = frame(output);
  assert.match(current, /✖ Something exploded/);
  assert.match(current, /Try again with --verbose\./);
  assert.match(current, /✖ failed/);

  input.emit('data', 'b');
  await waitFrame(output, 'Dashboard');
  input.emit('data', 'q');
  assert.equal(await promise, 0);
});

test('doctor, setup and clean actions run through the runtime', async (t) => {
  const dir = await tempDir(t);
  const loaded = makeLoaded(dir);
  const seen = { doctor: [], setup: [], clean: [] };
  const doctorFn = async (options) => {
    seen.doctor.push(options);
    options.logger.info('Java 17 found');
    options.logger.success('Android SDK ready');
    return { ok: true, ready: 2, missing: 0, incompatible: 3 };
  };
  const setupFn = async (options) => {
    seen.setup.push(options);
    options.logger.warn('JDK download failed');
    return { ok: false, installed: [], failed: [{ id: 'jdk' }] };
  };
  const cleanFn = async (options) => {
    seen.clean.push(options);
    options.logger.step('Removing .wonderwrap');
    return { ok: true, removed: ['.wonderwrap', 'wonderwrap-dist'] };
  };
  const { input, output, promise } = await startTui(t, {
    cwd: dir,
    loadConfigFn: async () => loaded,
    doctorFn,
    setupFn,
    cleanFn,
  });
  await waitFrame(output, 'Demo App');

  // Doctor
  input.emit('data', 'd');
  await waitFrame(output, 'Ready · 2 ready · 0 missing · 3 incompatible');
  assert.equal(seen.doctor.length, 1);
  assert.deepEqual(seen.doctor[0].targets, ['android', 'windows']);
  let current = frame(output);
  assert.match(current, /Checking toolchains/);
  assert.match(current, /✔ done/);
  assert.match(current, /Java 17 found/);
  assert.match(current, /✔ Android SDK ready/);
  input.emit('data', '\r');
  await waitFrame(output, 'Dashboard');

  // Setup (failure result)
  input.emit('data', 's');
  await waitFrame(output, 'Setup finished with 1 problem');
  assert.equal(seen.setup.length, 1);
  assert.deepEqual(seen.setup[0].targets, ['android', 'windows']);
  current = frame(output);
  assert.match(current, /Installing missing toolchains/);
  assert.match(current, /▲ Setup finished with 1 problem/);
  assert.match(current, /JDK download failed/);
  input.emit('data', '\x1b');
  await waitFrame(output, 'Dashboard');

  // Clean asks first and "n" cancels.
  input.emit('data', 'x');
  await waitFrame(output, 'Clean generated files?');
  assert.equal(seen.clean.length, 0);
  input.emit('data', 'n');
  await waitFor(() => frame(output).includes('Dashboard') && !frame(output).includes('Clean generated files?'), 'confirm to close', output);
  assert.equal(seen.clean.length, 0);

  // Clean confirmed with "y".
  input.emit('data', 'x');
  await waitFrame(output, 'Clean generated files?');
  input.emit('data', 'y');
  await waitFrame(output, 'Removed 2 generated directories');
  assert.equal(seen.clean.length, 1);
  current = frame(output);
  assert.match(current, /Cleaning generated files/);
  assert.match(current, /Removing \.wonderwrap/);
  assert.match(current, /✔ done/);
  input.emit('data', '\r');
  await waitFrame(output, 'Dashboard');
  input.emit('data', 'q');
  assert.equal(await promise, 0);
});

test('wizard creates a real config file and reloads the dashboard', async (t) => {
  const dir = await tempDir(t, 'wonderwrap-tui-');
  const { input, output, promise } = await startTui(t, { cwd: dir });
  await waitFrame(output, 'No WonderWrap project here yet');
  assert.match(frame(output), /n New project/);

  input.emit('data', 'n');
  await waitFrame(output, 'App name');
  assert.match(frame(output), /New project/);

  // Clear the suggested name and try to submit: validation keeps us in the wizard.
  input.emit('data', '\x7f'.repeat(80));
  await waitFrame(output, '(empty)');
  input.emit('data', '\r');
  await waitFrame(output, 'App name is required.');
  assert.match(frame(output), /Tab \/ ↑↓ Field/);

  // Type a real name and submit the prefilled values.
  input.emit('data', 'My App');
  await waitFrame(output, 'My App▌');
  input.emit('data', '\r');
  await waitFrame(output, 'Created wonderwrap.config.mjs — ready to build');
  const current = frame(output);
  assert.match(current, /My App\s+•\s+com\.example\.\w+\s+•\s+v1\.0\.0/);
  assert.match(current, /Web\s+https:\/\/example\.com\/ \(remote URL\)/);
  assert.match(current, /Config\s+wonderwrap\.config\.mjs/);

  assert.equal(await exists(path.join(dir, 'wonderwrap.config.mjs')), true);
  const config = await fs.readFile(path.join(dir, 'wonderwrap.config.mjs'), 'utf8');
  assert.match(config, /name: 'My App'/);
  assert.match(config, /url: 'https:\/\/example\.com'/);
  const gitignore = await fs.readFile(path.join(dir, '.gitignore'), 'utf8');
  assert.match(gitignore, /\.wonderwrap\//);
  assert.match(gitignore, /wonderwrap-dist\//);

  // The created project is immediately selected for building on this host.
  assert.match(current, /Selected 2 of 2 buildable/);
  input.emit('data', 'q');
  assert.equal(await promise, 0);
});

test('wizard shows init errors with hints and Escape returns to the dashboard', async (t) => {
  const dir = await tempDir(t);
  const initFn = async () => {
    const error = new Error('A WonderWrap config already exists.');
    error.hint = 'Edit it directly, or re-run with --force.';
    throw error;
  };
  const { input, output, promise } = await startTui(t, {
    cwd: dir,
    loadConfigFn: async () => null,
    initFn,
  });
  await waitFrame(output, 'No WonderWrap project here yet');
  input.emit('data', 'n');
  await waitFrame(output, 'App name');
  input.emit('data', '\r');
  await waitFrame(output, 'A WonderWrap config already exists.');
  const current = frame(output);
  assert.match(current, /Edit it directly, or re-run with --force\./);
  assert.match(current, /New project/);

  input.emit('data', '\x1b');
  await waitFor(
    () => frame(output).includes('No WonderWrap project here yet') && !frame(output).includes('creates wonderwrap.config.mjs'),
    'wizard to close',
    output,
  );
  input.emit('data', 'q');
  assert.equal(await promise, 0);
});

test('config errors render a card and r reloads after the file is fixed', async (t) => {
  const dir = await tempDir(t);
  const loaded = makeLoaded(dir);
  let attempts = 0;
  const loadConfigFn = async () => {
    attempts += 1;
    if (attempts === 1) {
      const error = new Error('name must be a non-empty string.');
      error.hint = 'Check name in wonderwrap.config.mjs.';
      error.path = path.join(dir, 'wonderwrap.config.mjs');
      throw error;
    }
    return loaded;
  };
  const { input, output, promise } = await startTui(t, { cwd: dir, loadConfigFn });
  await waitFrame(output, 'Could not load the project config');
  let current = frame(output);
  assert.match(current, /name must be a non-empty string\./);
  assert.match(current, /Check name in wonderwrap\.config\.mjs\./);
  assert.match(current, /Fix the file, then press r to reload/);
  assert.match(current, /r Reload\s+\? Help\s+q Quit/);

  input.emit('data', 'r');
  await waitFrame(output, 'Demo App');
  assert.equal(attempts, 2);
  current = frame(output);
  assert.match(current, /Selected 2 of 2 buildable/);
  input.emit('data', 'q');
  assert.equal(await promise, 0);
});

test('help, no-project hints, Escape key timeout and resize work in a live session', async (t) => {
  const { input, output, promise } = await startTui(t, { cwd: process.cwd(), loadConfigFn: async () => null, columns: 90, rows: 30 });
  await waitFrame(output, 'No WonderWrap project here yet');

  // With no project, build keys flash a hint instead of starting a run.
  input.emit('data', 'b');
  await waitFrame(output, 'No project here yet — press n to create one.');
  assert.doesNotMatch(frame(output), /Building/);

  // Help opens with "?" and a lone Escape (no sequence) closes it after the short timeout.
  input.emit('data', '?');
  await waitFrame(output, 'Move target');
  assert.match(frame(output), /DASHBOARD/);
  assert.match(frame(output), /TheWonderlandStudio/);
  input.emit('data', '\x1b');
  await waitFor(() => frame(output).includes('No WonderWrap project here yet') && !frame(output).includes('Move target'), 'help to close on Escape', output);

  // Resizing redraws at the new size, clipping lines to the new width.
  output.columns = 70;
  output.rows = 20;
  output.emit('resize');
  await waitFor(() => {
    const lines = frame(output).split('\r\n');
    return lines.length <= 20 && lines.length > 8 && lines.every((line) => [...line].length <= 69) && frame(output).includes('No WonderWrap project here yet');
  }, 'resized frame', output);

  output.columns = 30;
  output.rows = 10;
  output.emit('resize');
  await waitFor(() => {
    const lines = frame(output).split('\r\n');
    return lines.length <= 10 && lines.every((line) => [...line].length <= 30);
  }, 'small resized frame', output);

  input.emit('data', 'q');
  assert.equal(await promise, 0);
});

test('WONDERWRAP_ASCII switches glyphs while color defaults on for TTY output', async (t) => {
  const dir = await tempDir(t);
  const loaded = makeLoaded(dir);
  const ascii = await startTui(t, {
    cwd: dir,
    loadConfigFn: async () => loaded,
    env: { WONDERWRAP_ASCII: '1' },
  });
  await waitFrame(ascii.output, '> [x] Android');
  assert.ok(!frame(ascii.output).includes('❯'));
  assert.ok(!frame(ascii.output).includes('•'));
  assert.ok(!ascii.output.text.includes('\x1b[1;7m'), 'ASCII session had no color configured');
  assert.ok(!ascii.output.text.includes('\x1b[7m'), 'no inverse pills without colour');
  ascii.input.emit('data', 'q');
  assert.equal(await ascii.promise, 0);

  const colored = await startTui(t, { cwd: dir, loadConfigFn: async () => loaded, env: {}, color: undefined });
  await waitFrame(colored.output, 'Demo App');
  assert.ok(colored.output.text.includes('\x1b[1;7m'), 'white brand pills are used by default on a TTY');
  assert.doesNotMatch(colored.output.text, /\x1b\[[0-9;]*(3[0-7]|9[0-7])m/, 'the palette stays monochrome');
  assert.ok(stripAnsi(colored.output.text).includes('❯ [x] Android'));
  colored.input.emit('data', '\x03');
  assert.equal(await colored.promise, 130);
});
