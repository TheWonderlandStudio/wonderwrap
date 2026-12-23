import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  formatDuration,
  renderLines,
  renderText,
  stripAnsi,
  truncateAnsi,
  visibleLength,
} from '../src/tui/render.js';
import { createInitialState, reduceEvent, reduceKey } from '../src/tui/state.js';
import { makeConfig } from './helpers.js';

const PROJECT = path.join(process.cwd(), 'demo-project');

function makeLoaded(overrides = {}, dir = PROJECT) {
  return { config: makeConfig(overrides, dir), path: path.join(dir, 'wonderwrap.config.mjs'), dir };
}

function dashboard(options = {}) {
  const { loaded = makeLoaded(), host = 'win32', width = 100, height = 34, color = false, ascii = false, now = 1000 } = options;
  const initial = createInitialState({ cwd: PROJECT, host, width, height, color, ascii, version: '0.1.0', nodeVersion: 'v24.0.0', now });
  return reduceEvent(initial, { type: 'config-loaded', loaded }, { now });
}

/** A dashboard target row (header/project lines are ignored). */
function dashRow(state, label) {
  const pattern = new RegExp(`^\\s+(?:\\S )?\\[[x\\- ]\\] ${label}\\b`);
  return lines(state).find((line) => pattern.test(line));
}

function press(state, key, now = 2000) {
  return reduceKey(state, key, { now }).state;
}

function progress(state, event, now) {
  return reduceEvent(state, { type: 'progress', event }, { now });
}

function lines(state) {
  return renderText(state).split('\n');
}

function lineWith(state, needle) {
  return lines(state).find((line) => line.includes(needle));
}

/** A build target row on the running screen (header lines are ignored). */
function targetRow(state, label) {
  const pattern = new RegExp(`^\\s+\\S\\s+${label}\\b`);
  return lines(state).find((line) => pattern.test(line));
}

function buildingState() {
  let state = press(dashboard(), 'b', 5000);
  state = progress(state, { type: 'start', targets: [] }, 5010);
  state = progress(state, { type: 'phase', phase: 'web', message: 'Preparing local web build' }, 5020);
  state = reduceEvent(state, { type: 'log', text: '› Preparing local web build' }, { now: 5030 });
  return state;
}

test('render helpers strip ANSI, measure and truncate styled text', () => {
  const styled = '\x1b[1;35mWonderWrap\x1b[0m \x1b[2mworks\x1b[0m';
  assert.equal(stripAnsi(styled), 'WonderWrap works');
  assert.equal(visibleLength(styled), 16);
  assert.equal(visibleLength('plain'), 5);
  assert.equal(stripAnsi(''), '');
  assert.equal(visibleLength('\x1b[36m→\x1b[0m'), 1);

  assert.equal(truncateAnsi('hello', 10), 'hello');
  assert.equal(truncateAnsi('hello world', 8), 'hello w…');
  assert.equal(visibleLength(truncateAnsi('hello world', 8)), 8);
  assert.equal(truncateAnsi('hello', 0), '');
  assert.equal(truncateAnsi('hello', 1), '…');

  const cut = truncateAnsi(styled, 12);
  assert.equal(visibleLength(cut), 12);
  assert.match(cut, /\x1b\[0m/);
  assert.equal(stripAnsi(cut), 'WonderWrap …');
  assert.equal(truncateAnsi(styled, 40), styled);
  assert.equal(truncateAnsi('plain text that is long', 9), 'plain te…');
  assert.ok(!truncateAnsi('plain text that is long', 9).includes('\x1b'));

  assert.equal(formatDuration(0), '0ms');
  assert.equal(formatDuration(950), '950ms');
  assert.equal(formatDuration(4300), '4.3s');
  assert.equal(formatDuration(60000), '1m 0s');
  assert.equal(formatDuration(185000), '3m 5s');
});

test('dashboard shows project details, host-aware targets and key hints', () => {
  const state = dashboard();
  const text = renderText(state);

  assert.match(text, /WONDERWRAP  v0\.1\.0\s+•\s+Dashboard/);
  assert.match(text, /Windows • Node v24\.0\.0/);
  assert.match(text, /Demo App\s+•\s+com\.example\.demo\s+•\s+v1\.0\.0/);
  assert.match(text, /Web\s+https:\/\/example\.com\/ \(remote URL\)/);
  assert.match(text, /Output\s+wonderwrap-dist/);
  assert.match(text, /Config\s+wonderwrap\.config\.mjs/);

  const rows = lines(state).filter((line) => /^\s+[❯ ] \[[x\- ]\] /.test(line));
  assert.equal(rows.length, 5);
  assert.match(rows[0], /❯ \[x\] Android\s+apk\s+selected/);
  assert.match(rows[1], /\[-\] iOS\s+ipa\s+\[ unavailable • needs macOS \]/);
  assert.match(rows[2], /\[x\] Windows\s+exe\s+selected/);
  assert.match(rows[3], /\[-\] macOS\s+dmg\s+\[ unavailable • needs macOS \]/);
  assert.match(rows[4], /\[-\] Linux\s+appimage, deb\s+\[ unavailable • needs Linux \]/);

  assert.match(text, /Selected 2 of 2 buildable\s+•\s+Dry run off\s+•\s+Auto-setup on/);
  assert.match(text, /b Build\s+d Doctor\s+s Setup\s+x Clean\s+\? Help\s+q Quit/);
  assert.doesNotMatch(text, /Dry run is on/);

  // Footer sits at the bottom of the terminal.
  const rendered = lines(state);
  assert.ok(rendered.length <= state.height);
  assert.match(rendered.at(-1), /Reload\s+•\s+n New/);

  // Moving the cursor changes which row is highlighted.
  const moved = press(press(state, 'down'), 'down');
  assert.match(dashRow(moved, 'Windows'), /❯ \[x\] Windows/);
  assert.match(dashRow(moved, 'Android'), /^\s+\[x\] Android/);

  // Toggling dry run updates the options line and adds an explanation.
  const dry = press(state, 't');
  assert.match(renderText(dry), /Dry run on/);
  assert.match(renderText(dry), /Dry run is on — builds only show the plan and tool status/);
  const dryRows = lines(dry).filter((line) => /^\s+[❯ ] \[[x\- ]\] /.test(line));
  assert.match(dryRows[0], /selected \(dry run\)/);

  // On macOS more targets are buildable.
  const mac = renderText(dashboard({ host: 'darwin', height: 36 }));
  assert.match(mac, /Selected 3 of 3 buildable/);
  const macRows = lines(dashboard({ host: 'darwin', height: 36 })).filter((line) => /^\s+[❯ ] \[[x\- ]\] /.test(line));
  assert.match(macRows[1], /\[x\] iOS\s+ipa\s+selected/);
  assert.match(macRows[2], /\[-\] Windows\s+exe\s+\[ unavailable • needs Windows \]/);
});

test('dashboard renders local dist configs, flash messages, empty and broken states', () => {
  const local = dashboard({
    loaded: {
      config: makeConfig({ web: { dist: './dist', buildCommand: 'npm run build' } }, PROJECT),
      path: path.join(PROJECT, 'wonderwrap.config.mjs'),
      dir: PROJECT,
    },
  });
  assert.match(renderText(local), /Web\s+dist \(local dist • build: npm run build\)/);

  const flashed = press(press(dashboard(), 'a'), 'b');
  const warning = lineWith(flashed, 'No targets selected');
  assert.ok(warning, 'flash message is rendered');
  assert.match(warning, /▲ No targets selected/);

  // Unknown custom config formats still render cleanly.
  const custom = dashboard({ loaded: makeLoaded({ android: { formats: ['apk', 'aab'] } }) });
  assert.match(dashRow(custom, 'Android'), /apk, aab/);

  // No config: onboarding state.
  const empty = dashboard({ loaded: null });
  const emptyText = renderText(empty);
  assert.match(emptyText, /No WonderWrap project here yet/);
  assert.match(emptyText, /Press n to create a project/);
  assert.match(emptyText, /n New project\s+r Reload\s+\? Help\s+q Quit/);
  assert.doesNotMatch(emptyText, /TARGETS/);
  assert.doesNotMatch(emptyText, /Selected/);

  // Broken config: error card with hint and reload hint.
  const broken = reduceEvent(
    dashboard(),
    { type: 'config-error', message: 'name must be a non-empty string.', hint: 'Check name in wonderwrap.config.mjs.', path: path.join(PROJECT, 'wonderwrap.config.mjs') },
    { now: 3000 },
  );
  const brokenText = renderText(broken);
  assert.match(brokenText, /✖ Could not load the project config • wonderwrap\.config\.mjs/);
  assert.match(brokenText, /name must be a non-empty string\./);
  assert.match(brokenText, /Check name in wonderwrap\.config\.mjs\./);
  assert.match(brokenText, /Fix the file, then press r to reload/);
  assert.match(brokenText, /r Reload\s+\? Help\s+q Quit/);
});

test('dashboard keeps the footer visible in short terminals and clips long lists', () => {
  const short = dashboard({ width: 80, height: 12 });
  const rendered = lines(short);
  assert.ok(rendered.length <= 12);
  assert.match(rendered[0], /Dashboard/);
  assert.ok(rendered.some((line) => /b Build.*q Quit/.test(line)), 'primary hotkeys stay visible');
  assert.match(rendered.at(-1), /r Reload/);
  assert.match(renderText(short), /TARGETS/);

  // Medium terminal keeps the whole footer.
  const state = dashboard({ width: 80, height: 16 });
  const rendered16 = lines(state);
  assert.ok(rendered16.length <= 16);
  assert.match(rendered16.at(-1), /r Reload/);
  assert.ok(rendered16.some((line) => /q Quit/.test(line)));

  // Tiny terminal does not throw and stays within bounds.
  const tiny = dashboard({ width: 30, height: 6 });
  const tinyLines = renderLines(tiny);
  assert.ok(tinyLines.length <= 6);
});

test('build run screen shows live targets, logs and progress footer', () => {
  let state = buildingState();
  state = progress(state, { type: 'target-start', target: 'android', label: 'Android', formats: ['apk'] }, 6000);
  state = reduceEvent(state, { type: 'log', text: '› Building Android (apk)' }, { now: 6100 });
  state = reduceEvent(state, { type: 'log', text: '  Compiling Android project (assembleRelease)...' }, { now: 6200 });
  state = reduceEvent(state, { type: 'tick' }, { now: 6500 });

  const text = renderText(state);
  assert.match(text, /WONDERWRAP  v0\.1\.0\s+•\s+Building • Android/);
  assert.match(text, /1\.5s\s+•\s+⠙ running/);
  assert.match(targetRow(state, 'Android'), /⠙ Android\s+apk\s+building…/);
  assert.match(targetRow(state, 'Windows'), /○ Windows\s+exe\s+waiting/);
  assert.match(text, /Logs • lines 1–3 of 3 • following/);
  assert.match(text, /› Preparing local web build/);
  assert.match(text, /› Building Android \(apk\)/);
  assert.match(text, /Compiling Android project/);
  assert.match(text, /Scroll logs\s+PgUp\/PgDn Page\s+End Follow\s+Ctrl\+C Quit TUI/);
  assert.doesNotMatch(text, /Back to dashboard/);
  assert.ok(lines(state).length <= state.height);

  // Logs without a run are ignored; none of the progress events break rendering.
  const noLogs = reduceEvent(state, { type: 'progress', event: { type: 'target-skipped', target: 'windows', reason: 'Needs Windows' } }, { now: 6600 });
  assert.match(targetRow(noLogs, 'Windows'), /▲ Windows\s+exe\s+skipped • Needs Windows/);
});

test('run screen shows artifacts, failures, dry-run plans and scrolling logs', () => {
  let state = buildingState();
  state = progress(state, { type: 'target-start', target: 'android', label: 'Android', formats: ['apk'] }, 6000);
  state = progress(
    state,
    {
      type: 'target-done',
      target: 'android',
      label: 'Android',
      formats: ['apk'],
      status: 'built',
      durationMs: 4300,
      artifacts: [{ name: 'local-smoke-app-2.4.1.apk', size: 51692 }],
    },
    10300,
  );
  state = progress(state, { type: 'target-start', target: 'windows', label: 'Windows', formats: ['exe', 'msi'] }, 10400);
  state = progress(
    state,
    {
      type: 'target-done',
      target: 'windows',
      label: 'Windows',
      formats: ['exe', 'msi'],
      status: 'built',
      durationMs: 18000,
      artifacts: [
        { name: 'local-smoke-app-2.4.1-setup.exe', size: 4123456 },
        { name: 'local-smoke-app-2.4.1.msi', size: 5234567 },
      ],
    },
    28400,
  );
  state = reduceEvent(
    state,
    { type: 'run-done', ok: true, summary: { ok: true, dryRun: false, durationMs: 24000, outputDir: path.join(PROJECT, 'wonderwrap-dist'), targets: [{ target: 'android', status: 'built' }, { target: 'windows', status: 'built' }] } },
    { now: 29000 },
  );

  let text = renderText(state);
  assert.match(text, /24\.0s\s+•\s+✔ done/);
  assert.match(targetRow(state, 'Android'), /✔ Android\s+apk\s+built • 1 artifact • 50\.5 KB • 4\.3s/);
  assert.match(text, /• local-smoke-app-2\.4\.1\.apk \(50\.5 KB\)/);
  assert.match(targetRow(state, 'Windows'), /✔ Windows\s+exe, msi\s+built • 2 artifacts/);
  assert.match(text, /• local-smoke-app-2\.4\.1-setup\.exe/);
  assert.match(text, /✔ 2 built • 24\.0s • wonderwrap-dist/);
  assert.match(text, /Enter\/Esc Back to dashboard/);
  assert.match(text, /q Quit/);

  // Scrolling up shows earlier log lines and a scrolled indicator; End follows again.
  let scrolled = state;
  for (let i = 0; i < 30; i += 1) scrolled = reduceEvent(scrolled, { type: 'log', text: `step ${i}` }, { now: 30000 + i });
  scrolled = reduceEvent(scrolled, { type: 'log', text: 'final line' }, { now: 31000 });
  assert.match(renderText(scrolled), /final line/);
  assert.match(renderText(scrolled), /following/);
  let up = scrolled;
  for (let i = 0; i < 5; i += 1) up = press(up, 'up', 32000);
  text = renderText(up);
  assert.match(text, /scrolled up 5 • End to follow/);
  assert.doesNotMatch(text, /final line/);
  assert.match(text, /step \d+/);
  text = renderText(press(up, 'end', 33000));
  assert.match(text, /following/);
  assert.match(text, /final line/);

  // Failure output.
  let failed = buildingState();
  failed = improveFailure(failed);
  text = renderText(failed);
  assert.match(text, /✖ failed/);
  assert.match(targetRow(failed, 'Android'), /✖ Android\s+apk\s+failed • 3\.2s/);
  assert.match(text, /Gradle failed with exit code 1/);
  assert.match(text, /See \.wonderwrap\/logs\/build-android\.log/);
  assert.match(targetRow(failed, 'Windows'), /○ Windows\s+exe\s+not built/);
  assert.match(text, /✖ Build failed for: android/);
  assert.match(text, /See the output above for details\./);

  // Dry-run plan rows.
  let dry = press(dashboard(), 't', 1000);
  dry = press(dry, 'b', 2000);
  dry = progress(dry, { type: 'start', targets: [] }, 2001);
  dry = progress(
    dry,
    {
      type: 'target-done',
      target: 'android',
      label: 'Android',
      formats: ['apk'],
      status: 'planned',
      tools: [
        { id: 'jdk', ok: true, version: '17' },
        { id: 'android-sdk', ok: false, version: null },
      ],
      outputs: ['apk'],
      durationMs: 0,
    },
    2100,
  );
  dry = progress(
    dry,
    { type: 'target-done', target: 'windows', label: 'Windows', formats: ['exe', 'msi'], status: 'planned', tools: [], outputs: ['exe', 'msi'], durationMs: 0 },
    2200,
  );
  dry = reduceEvent(dry, { type: 'run-done', ok: true, summary: { ok: true, dryRun: true, durationMs: 200, outputDir: path.join(PROJECT, 'wonderwrap-dist'), targets: [] } }, { now: 2300 });
  text = renderText(dry);
  assert.match(text, /WONDERWRAP  v0\.1\.0\s+•\s+Previewing build plan/);
  assert.match(targetRow(dry, 'Android'), /● Android\s+apk\s+plan ready • 1\/2 tools ready • 1 would be installed • outputs: apk/);
  assert.match(targetRow(dry, 'Windows'), /● Windows\s+exe, msi\s+plan ready • no tools required • outputs: exe, msi/);
  assert.match(text, /Dry run — no files were built and no tools were installed\./);
});

function improveFailure(state) {
  let next = progress(state, { type: 'target-start', target: 'android', label: 'Android', formats: ['apk'] }, 6000);
  next = progress(
    next,
    { type: 'target-failed', target: 'android', label: 'Android', formats: ['apk'], error: { message: 'Gradle failed with exit code 1', code: 'BUILD_ERROR', hint: 'See .wonderwrap/logs/build-android.log' }, durationMs: 3200 },
    9200,
  );
  next = reduceEvent(next, { type: 'run-done', ok: false, error: { message: 'Build failed for: android', hint: 'See the output above for details.' } }, { now: 9300 });
  return next;
}

test('doctor, setup and clean runs render results and errors', () => {
  let state = press(dashboard(), 'd', 1000);
  state = reduceEvent(state, { type: 'log', text: '✔ Java 17' }, { now: 1100 });
  state = reduceEvent(state, { type: 'run-done', ok: true, result: { ok: true, message: 'Ready · 2 ready · 0 missing · 3 incompatible' } }, { now: 2000 });
  let text = renderText(state);
  assert.match(text, /Checking toolchains/);
  assert.match(text, /✔ Ready · 2 ready · 0 missing · 3 incompatible/);
  assert.match(text, /✔ Java 17/);
  assert.match(text, /Enter\/Esc Back to dashboard/);

  let bad = press(dashboard(), 's', 1000);
  bad = reduceEvent(bad, { type: 'run-done', ok: false, result: { ok: false, message: 'Setup finished with 1 problem' } }, { now: 3000 });
  text = renderText(bad);
  assert.match(text, /Installing missing toolchains/);
  assert.match(text, /▲ Setup finished with 1 problem/);
  assert.match(text, /✖ failed/);

  let boom = press(dashboard(), 'x', 1000);
  boom = press(boom, 'y', 1100);
  boom = reduceEvent(boom, { type: 'run-done', ok: false, error: { message: 'disk is full', hint: 'Free some space' } }, { now: 1200 });
  text = renderText(boom);
  assert.match(text, /Cleaning generated files/);
  assert.match(text, /✖ disk is full/);
  assert.match(text, /Free some space/);
});

test('help, confirm, wizard and loading screens render within bounds', () => {
  const base = dashboard({ width: 90, height: 30 });

  const help = press(base, '?');
  let text = renderText(help);
  assert.match(text, /Help/);
  assert.match(text, /Move target\s+a\s+Select all \/ none/);
  assert.match(text, /Space \/ Enter\s+Toggle target\s+t\s+Toggle dry run/);
  assert.match(text, /b\s+Build selected\s+x\s+Clean \(asks first\)/);
  assert.match(text, /Scroll logs\s+End\s+Follow logs/);
  assert.match(text, /Esc \/ \? \/ Enter Close help/);
  assert.ok(lines(help).length <= 30);
  assert.match(lines(help).at(-1), /Close help/);

  const confirm = press(base, 'x');
  text = renderText(confirm);
  assert.match(text, /Clean generated files\?/);
  assert.match(text, /Removes the \.wonderwrap work directory/);
  assert.match(text, /Signing keys in \.wonderwrap\/keys\/ are kept\./);
  assert.match(text, /y \/ Enter Yes, clean\s+•\s+n \/ Esc No, go back/);
  assert.ok(lines(confirm).length <= 30);

  const empty = dashboard({ loaded: null, width: 90, height: 30 });
  let wizard = press(empty, 'n');
  text = renderText(wizard);
  assert.match(text, /New project/);
  assert.match(text, /create project|creates wonderwrap\.config\.mjs/);
  for (const label of ['App name', 'Package ID', 'Version', 'Web URL']) assert.match(text, new RegExp(label));
  assert.match(lineWith(wizard, 'App name'), /❯ App name\s+\S.*▌/);
  assert.match(lineWith(wizard, 'Package ID'), /^\s+Package ID\s+com\.example\.demoproject$/);

  wizard = press(wizard, 'tab', 2000);
  assert.match(lineWith(wizard, 'Package ID'), /❯ Package ID/);
  assert.match(lineWith(wizard, 'App name'), /^\s+App name/);

  // Trigger a validation error (clear the package ID and submit).
  while (wizard.wizard.values.packageId.length > 0) wizard = press(wizard, 'backspace', 2000);
  wizard = press(wizard, 'enter', 2000);
  text = renderText(wizard);
  assert.match(text, /✖ Use a package ID like com\.example\.myapp\./);
  assert.match(text, /Tab \/ ↑↓ Field\s+Enter Create project\s+Esc Cancel/);

  const loading = createInitialState({ cwd: PROJECT, host: 'win32', width: 90, height: 24, color: false, version: '0.1.0', nodeVersion: 'v24.0.0' });
  assert.match(renderText(loading), /Loading project…/);
});

test('color mode wraps the same visible text in ANSI and ASCII mode swaps glyphs', () => {
  const plain = dashboard({ color: false, height: 30 });
  const colored = dashboard({ color: true, height: 30 });
  assert.ok(renderLines(colored).some((line) => line.includes('\x1b[')));
  assert.deepEqual(renderLines(colored).map(stripAnsi), renderLines(plain));
  assert.equal(renderText(colored), renderText(plain));

  // The studio look is monochrome: bold/dim/underline/inverse only, no colour hues.
  const coloredAll = renderLines(colored).join('\n');
  assert.ok(coloredAll.includes('\x1b[1;7m'), 'white pills use inverse video');
  assert.doesNotMatch(coloredAll, /\x1b\[[0-9;]*(3[0-7]|9[0-7])m/, 'no hue colours are used');

  let run = press(plain, 'b', 2000);
  run = progress(run, { type: 'target-start', target: 'android', label: 'Android', formats: ['apk'] }, 2100);
  run = progress(run, { type: 'target-done', target: 'android', label: 'Android', formats: ['apk'], status: 'built', durationMs: 1200, artifacts: [{ name: 'app.apk', size: 1000 }] }, 3300);
  const coloredRun = { ...run, color: true };
  assert.equal(renderText(coloredRun), renderText(run));
  assert.deepEqual(renderLines(coloredRun).map(stripAnsi), renderLines(run));

  const ascii = dashboard({ ascii: true, color: false, height: 30 });
  const asciiText = renderText(ascii);
  assert.ok(asciiText.includes('> [x] Android'));
  assert.ok(!asciiText.includes('❯'));
  assert.match(asciiText, /\^v move/);
  const asciiDone = renderText({ ...run, ascii: true });
  assert.ok(asciiDone.includes('+ Android'));
  assert.ok(!asciiDone.includes('✔'));
});
