import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  MAX_LOG_LINES,
  createInitialState,
  formatPresets,
  formatsOf,
  reduceEvent,
  reduceKey,
  selectedTargets,
  suggestProject,
  validateWizard,
} from '../src/tui/state.js';
import { makeConfig } from './helpers.js';

const PROJECT = path.join(process.cwd(), 'demo-project');

function makeLoaded(overrides = {}, dir = PROJECT) {
  return { config: makeConfig(overrides, dir), path: path.join(dir, 'wonderwrap.config.mjs'), dir };
}

function dashboard({ loaded = makeLoaded(), host = 'win32', now = 1000, ...rest } = {}) {
  const initial = createInitialState({ cwd: PROJECT, host, width: 100, height: 30, color: false, version: '0.1.0', now, ...rest });
  return reduceEvent(initial, { type: 'config-loaded', loaded }, { now });
}

function target(state, id) {
  return state.targets.find((entry) => entry.id === id);
}

function press(state, key, now = 2000) {
  return reduceKey(state, key, { now });
}

test('formatPresets lists every combination with singles first', () => {
  assert.deepEqual(formatPresets('android'), [['apk'], ['aab'], ['apk', 'aab']]);
  assert.deepEqual(formatPresets('windows'), [['exe'], ['msi'], ['exe', 'msi']]);
  assert.deepEqual(formatPresets('ios'), [['ipa']]);
  assert.deepEqual(formatPresets('macos'), [['dmg']]);
  const linux = formatPresets('linux');
  assert.deepEqual(linux.slice(0, 3), [['appimage'], ['deb'], ['rpm']]);
  assert.ok(linux.some((preset) => preset.join(',') === 'appimage,deb'));
  assert.ok(linux.some((preset) => preset.join(',') === 'appimage,deb,rpm'));

  // Configured formats are normalised into the target's order and selectable as presets.
  const custom = formatPresets('linux', ['rpm', 'deb']);
  assert.ok(custom.some((preset) => preset.join(',') === 'deb,rpm'));
  assert.deepEqual(custom[0], ['appimage']);
  assert.deepEqual(formatPresets('android', ['apk', 'apk']), [['apk'], ['aab'], ['apk', 'aab']]);
});

test('config-loaded builds dashboard targets from config and host support', () => {
  const loaded = makeLoaded({ android: { formats: ['apk', 'aab'] }, linux: { formats: ['rpm'] }, autoSetup: false });
  const state = dashboard({ loaded });

  assert.equal(state.screen, 'dashboard');
  assert.equal(state.project.name, 'Demo App');
  assert.equal(state.project.packageId, 'com.example.demo');
  assert.equal(state.project.webMode, 'url');
  assert.equal(state.project.webUrl, 'https://example.com/');
  assert.equal(state.project.outputDir, path.join(PROJECT, 'wonderwrap-dist'));
  assert.equal(state.autoSetup, false);
  assert.equal(state.dryRun, false);

  assert.equal(target(state, 'android').supported, true);
  assert.equal(target(state, 'android').selected, true);
  assert.deepEqual(formatsOf(target(state, 'android')), ['apk', 'aab']);
  assert.equal(target(state, 'windows').supported, true);
  assert.equal(target(state, 'windows').selected, true);
  assert.deepEqual(formatsOf(target(state, 'windows')), ['exe']);

  for (const id of ['ios', 'macos', 'linux']) {
    assert.equal(target(state, id).supported, false, id);
    assert.equal(target(state, id).selected, false, id);
    assert.match(target(state, id).reason, /Current host/);
  }
  assert.deepEqual(formatsOf(target(state, 'linux')), ['rpm']);
  assert.equal(state.cursor, 0);
  assert.deepEqual(selectedTargets(state).map((entry) => entry.id), ['android', 'windows']);

  const mac = dashboard({ host: 'darwin' });
  assert.deepEqual(mac.targets.filter((entry) => entry.supported).map((entry) => entry.id), ['android', 'ios', 'macos']);
  const linux = dashboard({ host: 'linux' });
  assert.deepEqual(linux.targets.filter((entry) => entry.supported).map((entry) => entry.id), ['android', 'linux']);
});

test('dashboard navigation toggles targets, cycles formats and handles unsupported rows', () => {
  let state = dashboard();
  assert.equal(state.cursor, 0);

  // Toggle the highlighted target with space, and again with enter.
  state = press(state, ' ').state;
  assert.equal(target(state, 'android').selected, false);
  state = press(state, 'enter').state;
  assert.equal(target(state, 'android').selected, true);

  // Cycle android formats: apk -> aab -> apk+aab -> apk.
  state = press(state, 'right').state;
  assert.deepEqual(formatsOf(target(state, 'android')), ['aab']);
  state = press(state, 'right').state;
  assert.deepEqual(formatsOf(target(state, 'android')), ['apk', 'aab']);
  state = press(state, 'l').state;
  assert.deepEqual(formatsOf(target(state, 'android')), ['apk']);
  state = press(state, 'left').state;
  assert.deepEqual(formatsOf(target(state, 'android')), ['apk', 'aab']);
  state = press(state, 'h').state;
  assert.deepEqual(formatsOf(target(state, 'android')), ['aab']);

  // Cursor moves in TARGETS order (android, ios, windows, macos, linux) and cannot leave the list.
  state = press(state, 'up').state;
  assert.equal(state.cursor, 0);
  state = press(state, 'down').state;
  assert.equal(state.cursor, 1);
  assert.equal(state.targets[1].id, 'ios');
  assert.equal(target(state, 'ios').supported, false);

  // Unsupported targets cannot be toggled or have formats cycled.
  const iosFormats = [...formatsOf(target(state, 'ios'))];
  state = press(state, ' ').state;
  assert.equal(target(state, 'ios').selected, false);
  assert.match(state.flash.text, /iOS can't be built on this host/);
  state = press(state, 'right').state;
  assert.deepEqual(formatsOf(target(state, 'ios')), iosFormats);
  assert.match(state.flash.text, /can't be built on this host/);

  // Moving clears the flash message; windows is the next row.
  state = press(state, 'down').state;
  assert.equal(state.flash, null);
  assert.equal(state.targets[state.cursor].id, 'windows');
  state = press(state, 'k').state;
  assert.equal(state.targets[state.cursor].id, 'ios');
  state = press(state, 'j').state;
  assert.equal(state.targets[state.cursor].id, 'windows');

  // "a" selects or clears every supported target.
  state = press(state, 'a').state;
  assert.deepEqual(selectedTargets(state), []);
  state = press(state, 'a').state;
  assert.deepEqual(selectedTargets(state).map((entry) => entry.id), ['android', 'windows']);
  assert.equal(target(state, 'ios').selected, false);
});

test('build effect carries selected targets, formats, dry run and auto-setup', () => {
  let state = dashboard();

  // Deselect windows (three rows down), give android both formats, enable dry run and disable auto-setup.
  state = press(state, 'down').state;
  state = press(state, 'down').state;
  assert.equal(state.targets[state.cursor].id, 'windows');
  state = press(state, ' ').state;
  state = press(state, 'up').state;
  state = press(state, 'up').state;
  assert.equal(state.targets[state.cursor].id, 'android');
  state = press(state, 'left').state; // apk -> apk+aab (presets: apk, aab, apk+aab)
  assert.deepEqual(formatsOf(target(state, 'android')), ['apk', 'aab']);
  state = press(state, 't').state;
  state = press(state, 'u').state;
  assert.equal(state.dryRun, true);
  assert.equal(state.autoSetup, false);

  const { state: running, effect } = press(state, 'b', 5000);
  assert.equal(running.screen, 'running');
  assert.equal(running.run.kind, 'build');
  assert.equal(running.run.title, 'Previewing build plan');
  assert.equal(running.run.startedAt, 5000);
  assert.deepEqual(effect, {
    type: 'build',
    targets: ['android'],
    targetFormats: { android: ['apk', 'aab'] },
    dryRun: true,
    setup: false,
  });
  assert.deepEqual(running.run.targets.map((entry) => [entry.id, entry.status, entry.formats]), [['android', 'pending', ['apk', 'aab']]]);

  // Building with nothing selected only flashes a warning.
  const none = press(dashboard(), 'a').state;
  assert.deepEqual(selectedTargets(none), []);
  const blocked = press(none, 'b');
  assert.equal(blocked.state.screen, 'dashboard');
  assert.equal(blocked.effect, null);
  assert.match(blocked.state.flash.text, /No targets selected/);

  // Real build titles and auto-setup passthrough.
  const real = press(dashboard(), 'b');
  assert.equal(real.state.run.title, 'Building');
  assert.equal(real.effect.dryRun, false);
  assert.equal(real.effect.setup, undefined);
  assert.deepEqual(real.effect.targets, ['android', 'windows']);
  assert.deepEqual(real.effect.targetFormats, { android: ['apk'], windows: ['exe'] });
  assert.deepEqual(real.state.run.targets.map((entry) => entry.formats), [['apk'], ['exe']]);
});

test('doctor, setup, clean and help flows emit the right effects', () => {
  let state = dashboard();

  const doctor = press(state, 'd');
  assert.equal(doctor.effect.type, 'doctor');
  assert.deepEqual(doctor.effect.targets, ['android', 'windows']);
  assert.equal(doctor.state.run.kind, 'doctor');

  const setup = press(state, 's');
  assert.equal(setup.effect.type, 'setup');
  assert.equal(setup.state.run.kind, 'setup');

  // Help overlay closes on Esc / ? / Enter / q and returns to the dashboard.
  for (const closer of ['escape', '?', 'enter', 'q']) {
    const help = press(state, '?');
    assert.equal(help.state.screen, 'help');
    const closed = press(help.state, closer);
    assert.equal(closed.state.screen, 'dashboard');
    assert.equal(closed.effect, null);
    assert.equal(closed.state.shouldQuit, false);
  }

  // Clean asks first; n / Esc cancels, y / Enter proceeds.
  let confirm = press(state, 'x');
  assert.equal(confirm.state.screen, 'confirm');
  assert.equal(confirm.effect, null);
  assert.equal(press(confirm.state, 'n').state.screen, 'dashboard');
  assert.equal(press(confirm.state, 'escape').state.screen, 'dashboard');
  assert.equal(press(confirm.state, 'z').state.screen, 'confirm');
  const accepted = press(confirm.state, 'y', 4000);
  assert.equal(accepted.state.screen, 'running');
  assert.equal(accepted.state.run.kind, 'clean');
  assert.deepEqual(accepted.effect, { type: 'clean' });
  confirm = press(state, 'x');
  assert.deepEqual(press(confirm.state, 'enter').effect, { type: 'clean' });

  // Quit and reload effects.
  const quit = press(state, 'q');
  assert.equal(quit.state.shouldQuit, true);
  assert.deepEqual(quit.effect, { type: 'quit', code: 0 });
  assert.deepEqual(press(state, 'r').effect, { type: 'reload' });

  // Ctrl+C quits from any screen with exit code 130.
  const cancel = reduceKey(doctor.state, 'ctrl-c');
  assert.equal(cancel.state.quitCode, 130);
  assert.deepEqual(cancel.effect, { type: 'quit', code: 130 });
});

test('no-config dashboard, project wizard validation and init lifecycle', () => {
  const initial = createInitialState({ cwd: PROJECT, host: 'win32', color: false, version: '0.1.0', now: 100 });
  let state = reduceEvent(initial, { type: 'config-loaded', loaded: null }, { now: 100 });
  assert.equal(state.screen, 'dashboard');
  assert.equal(state.project, null);
  assert.deepEqual(state.targets, []);

  const hint = press(state, 'b');
  assert.equal(hint.state.screen, 'dashboard');
  assert.match(hint.state.flash.text, /press n/i);
  assert.equal(press(state, 'n').state.screen, 'wizard');

  let wizard = press(state, 'n').state;
  const suggested = suggestProject(PROJECT);
  assert.deepEqual(wizard.wizard.values, suggested);
  assert.equal(wizard.wizard.field, 0);

  // Typing, backspace and field navigation.
  wizard = press(wizard, '!').state;
  assert.equal(wizard.wizard.values.name, `${suggested.name}!`);
  wizard = press(wizard, 'backspace').state;
  assert.equal(wizard.wizard.values.name, suggested.name);
  wizard = press(wizard, 'tab').state;
  assert.equal(wizard.wizard.field, 1);
  wizard = press(wizard, 'down').state;
  assert.equal(wizard.wizard.field, 2);
  wizard = press(wizard, 'shift-tab').state;
  assert.equal(wizard.wizard.field, 1);
  wizard = press(wizard, 'up').state;
  assert.equal(wizard.wizard.field, 0);

  // Invalid values stay on the wizard with an error and no effect.
  wizard = press(wizard, 'tab').state; // packageId
  while (wizard.wizard.values.packageId.length > 0) wizard = press(wizard, 'backspace').state;
  wizard = press(wizard, 'x').state;
  const invalid = press(wizard, 'enter');
  assert.equal(invalid.effect, null);
  assert.equal(invalid.state.screen, 'wizard');
  assert.match(invalid.state.wizard.error, /package ID/i);

  // Esc cancels, reopening starts fresh.
  assert.equal(press(invalid.state, 'escape').state.screen, 'dashboard');

  // Valid values start init.
  let ready = press(press(state, 'n').state, 'enter', 3000);
  assert.equal(ready.state.screen, 'running');
  assert.equal(ready.state.run.kind, 'init');
  assert.deepEqual(ready.effect, {
    type: 'init',
    values: { name: suggested.name, packageId: suggested.packageId, version: '1.0.0', url: 'https://example.com' },
  });

  // Init errors return to the wizard with the message.
  const failed = reduceEvent(ready.state, { type: 'init-error', message: 'Config is invalid', hint: 'Fix the name' }, { now: 3200 });
  assert.equal(failed.screen, 'wizard');
  assert.equal(failed.run, null);
  assert.equal(failed.wizard.error, 'Config is invalid');
  assert.equal(failed.wizard.hint, 'Fix the name');
  assert.equal(failed.wizard.values.packageId, suggested.packageId);

  // Init success loads the new project into the dashboard.
  const loaded = makeLoaded({ name: 'Wizard App', packageId: 'com.example.wizard' });
  const done = reduceEvent(ready.state, { type: 'init-done', loaded, flash: { text: 'Created wonderwrap.config.mjs', tone: 'success' } }, { now: 3500 });
  assert.equal(done.screen, 'dashboard');
  assert.equal(done.project.name, 'Wizard App');
  assert.equal(done.wizard, null);
  assert.equal(done.run, null);
  assert.equal(done.flash.tone, 'success');
  assert.equal(done.targets.length, 5);

  // On a configured dashboard, "n" only explains how to replace the config.
  const existing = press(dashboard(), 'n');
  assert.equal(existing.state.screen, 'dashboard');
  assert.match(existing.state.flash.text, /already exists/);
});

test('suggestProject and validateWizard handle common inputs', () => {
  const suggestion = suggestProject(path.join('C:', 'work', 'my-cool_app'));
  assert.equal(suggestion.name, 'My Cool App');
  assert.equal(suggestion.packageId, 'com.example.mycoolapp');
  assert.equal(suggestion.version, '1.0.0');
  assert.equal(suggestProject(path.join('C:', 'work', '123 boxes')).packageId, 'com.example.app123boxes');
  assert.equal(suggestProject(path.join('C:', 'work', '***')).packageId, 'com.example.app');

  assert.equal(validateWizard({ name: 'Good App', packageId: 'com.example.good', version: '1.2.3', url: 'https://example.com/app' }), null);
  assert.match(validateWizard({ name: '', packageId: 'com.example.a', version: '1.0.0', url: 'https://a.example' }), /App name is required/);
  assert.match(validateWizard({ name: 'Bad/Name', packageId: 'com.example.a', version: '1.0.0', url: 'https://a.example' }), /Avoid/);
  assert.match(validateWizard({ name: 'App', packageId: 'nope', version: '1.0.0', url: 'https://a.example' }), /package ID/i);
  assert.match(validateWizard({ name: 'App', packageId: 'com.example.a', version: '1.0', url: 'https://a.example' }), /numeric version/);
  assert.match(validateWizard({ name: 'App', packageId: 'com.example.a', version: '1.0.0', url: 'not a url' }), /valid URL/i);
  assert.match(validateWizard({ name: 'App', packageId: 'com.example.a', version: '1.0.0', url: 'ftp://example.com' }), /http/);
  assert.match(validateWizard({ name: 'App', packageId: 'com.example.a', version: '1.0.0', url: 'https://user:pass@example.com' }), /username or password/);
});

test('progress events drive per-target status until run-done', () => {
  let state = press(dashboard(), 'b', 5000).state;
  state = reduceEvent(state, { type: 'progress', event: { type: 'start', targets: [] } }, { now: 5010 });
  assert.equal(state.run.targets.every((entry) => entry.status === 'pending'), true);

  state = reduceEvent(state, { type: 'progress', event: { type: 'phase', phase: 'web', message: 'Preparing local web build' } }, { now: 5020 });
  assert.equal(state.run.stage, 'Preparing local web build');

  state = reduceEvent(state, { type: 'progress', event: { type: 'target-start', target: 'android', label: 'Android', formats: ['apk'] } }, { now: 6000 });
  assert.equal(state.run.targets[0].status, 'running');
  assert.equal(state.run.targets[0].startedAt, 6000);
  assert.equal(state.run.stage, 'Android');

  const artifact = { target: 'android', format: 'apk', name: 'demo-app-1.0.0.apk', path: path.join(PROJECT, 'wonderwrap-dist', 'demo-app-1.0.0.apk'), size: 51692 };
  state = reduceEvent(
    state,
    { type: 'progress', event: { type: 'target-done', target: 'android', label: 'Android', formats: ['apk'], status: 'built', artifacts: [artifact], durationMs: 4300 } },
    { now: 10300 },
  );
  assert.equal(state.run.targets[0].status, 'built');
  assert.deepEqual(state.run.targets[0].artifacts, [artifact]);
  assert.equal(state.run.targets[0].durationMs, 4300);

  state = reduceEvent(state, { type: 'progress', event: { type: 'target-start', target: 'windows', label: 'Windows', formats: ['exe'] } }, { now: 10400 });
  state = reduceEvent(
    state,
    { type: 'progress', event: { type: 'target-failed', target: 'windows', label: 'Windows', error: { message: 'cargo exploded', code: 'BUILD_ERROR', hint: 'check rust' }, durationMs: 900 } },
    { now: 11300 },
  );
  assert.equal(state.run.targets[1].status, 'failed');
  assert.equal(state.run.targets[1].error.message, 'cargo exploded');

  const summary = {
    ok: false,
    durationMs: 6500,
    outputDir: path.join(PROJECT, 'wonderwrap-dist'),
    targets: [
      { target: 'android', label: 'Android', formats: ['apk'], status: 'built', artifacts: [artifact], durationMs: 4300 },
      { target: 'windows', label: 'Windows', formats: ['exe'], status: 'failed', error: { message: 'cargo exploded', code: 'BUILD_ERROR', hint: 'check rust' }, durationMs: 900 },
    ],
  };
  state = reduceEvent(state, { type: 'run-done', ok: false, summary, error: { message: 'Build failed for: windows', hint: 'See the output above.' } }, { now: 11500 });
  assert.equal(state.run.status, 'failed');
  assert.equal(state.run.summary, summary);
  assert.equal(state.run.error.message, 'Build failed for: windows');
  assert.equal(state.run.targets[0].status, 'built');
  assert.equal(state.run.targets[1].status, 'failed');
});

test('dry-run planned events, skipped targets and run-done summaries', () => {
  let state = press(dashboard({ host: 'darwin' }), 'b', 1000).state;
  state = reduceEvent(state, {
    type: 'progress',
    event: {
      type: 'start',
      targets: [
        { target: 'android', label: 'Android', formats: ['apk'], supported: true, reason: null },
        { target: 'ios', label: 'iOS', formats: ['ipa'], supported: true, reason: null },
        { target: 'macos', label: 'macOS', formats: ['dmg'], supported: true, reason: null },
      ],
    },
  }, { now: 1010 });
  // Targets already existed from the reducer, so the start event does not replace them.
  assert.deepEqual(state.run.targets.map((entry) => entry.id), ['android', 'ios', 'macos']);

  // A start event fills in targets when the run has none (for example a custom caller).
  let fresh = createInitialState({ cwd: PROJECT, host: 'darwin', color: false, now: 1000 });
  fresh = reduceEvent(fresh, { type: 'progress', event: { type: 'start', targets: [{ target: 'windows', label: 'Windows', formats: ['exe'], supported: false, reason: 'Needs Windows' }] } }, { now: 1000 });
  assert.equal(fresh.run, null, 'progress events without a run are ignored');
  fresh = { ...fresh, run: { kind: 'build', title: 'Building', startedAt: 1000, status: 'running', stage: null, targets: [], logs: [], scroll: 0, summary: null, result: null, error: null } };
  fresh = reduceEvent(fresh, { type: 'progress', event: { type: 'start', targets: [{ target: 'windows', label: 'Windows', formats: ['exe'], supported: false, reason: 'Needs Windows' }] } }, { now: 1000 });
  assert.deepEqual(fresh.run.targets.map((entry) => [entry.id, entry.status, entry.reason]), [['windows', 'skipped', 'Needs Windows']]);

  // Build a run state with a skipped target through a normal build then add a second target.
  let all = press(dashboard({ host: 'darwin' }), 'b', 1000).state;
  all.run.targets.push({ id: 'windows', label: 'Windows', formats: ['exe'], status: 'pending', durationMs: null, artifacts: [], error: null });
  all = reduceEvent(all, { type: 'progress', event: { type: 'target-skipped', target: 'windows', reason: 'Windows builds must run on Windows.' } }, { now: 1100 });
  assert.equal(all.run.targets.find((entry) => entry.id === 'windows').status, 'skipped');
  assert.equal(all.run.targets.find((entry) => entry.id === 'windows').reason, 'Windows builds must run on Windows.');

  const tools = [{ id: 'jdk', ok: true, version: '17' }, { id: 'android-sdk', ok: false, version: null }];
  all = reduceEvent(all, { type: 'progress', event: { type: 'target-done', target: 'android', label: 'Android', formats: ['apk'], status: 'planned', tools, outputs: ['apk'], durationMs: 0 } }, { now: 1200 });
  assert.equal(all.run.targets.find((entry) => entry.id === 'android').status, 'planned');
  assert.deepEqual(all.run.targets.find((entry) => entry.id === 'android').tools, tools);
  assert.deepEqual(all.run.targets.find((entry) => entry.id === 'android').outputs, ['apk']);

  const summary = { ok: true, dryRun: true, durationMs: 120, outputDir: path.join(PROJECT, 'wonderwrap-dist'), targets: [{ target: 'android', status: 'planned', formats: ['apk'], tools, outputs: ['apk'] }] };
  const done = reduceEvent(all, { type: 'run-done', ok: true, summary }, { now: 1300 });
  assert.equal(done.run.status, 'done');
  assert.equal(done.run.summary.dryRun, true);

  // Simple result payloads (doctor/setup/clean).
  const result = reduceEvent(all, { type: 'run-done', ok: false, error: { message: 'boom', hint: null } }, { now: 1300 });
  assert.equal(result.run.status, 'failed');
  assert.equal(result.run.error.message, 'boom');
});

test('log events append, cap and scroll; finished runs navigate back or quit', () => {
  let state = press(dashboard(), 'b', 1000).state;
  const lines = Array.from({ length: MAX_LOG_LINES + 20 }, (_, index) => `line ${index}`);
  state = reduceEvent(state, { type: 'log', lines }, { now: 1010 });
  assert.equal(state.run.logs.length, MAX_LOG_LINES);
  assert.equal(state.run.logs[0], 'line 20');
  assert.equal(state.run.logs.at(-1), `line ${MAX_LOG_LINES + 19}`);

  // Scrolling is clamped to the available history.
  state = press(state, 'up').state;
  assert.equal(state.run.scroll, 1);
  state = press(state, 'k').state;
  assert.equal(state.run.scroll, 2);
  state = press(state, 'down').state;
  assert.equal(state.run.scroll, 1);
  state = press(state, 'pageup').state;
  assert.equal(state.run.scroll, 9);
  state = press(state, 'pagedown').state;
  assert.equal(state.run.scroll, 1);
  state = press(state, 'home').state;
  assert.equal(state.run.scroll, MAX_LOG_LINES - 1);
  state = press(state, 'end').state;
  assert.equal(state.run.scroll, 0);
  state = press(state, 'j').state;
  assert.equal(state.run.scroll, 0);

  // While running, back/quit keys are ignored.
  assert.equal(press(state, 'enter').state.screen, 'running');
  assert.equal(press(state, 'escape').state.screen, 'running');
  assert.equal(press(state, 'q').state.screen, 'running');

  // Once done, Enter/Esc/b go back; q quits.
  const done = reduceEvent(state, { type: 'run-done', ok: true, summary: { ok: true, dryRun: false, targets: [], durationMs: 5, outputDir: PROJECT } }, { now: 3000 });
  for (const key of ['enter', 'escape', 'b']) {
    const back = press(done, key, 4000);
    assert.equal(back.state.screen, 'dashboard');
    assert.equal(back.state.run, null);
    assert.equal(back.effect, null);
  }
  const quit = press(done, 'q', 4000);
  assert.equal(quit.state.shouldQuit, true);
  assert.deepEqual(quit.effect, { type: 'quit', code: 0 });
});

test('config errors, resize, tick and reload events', () => {
  let state = dashboard();
  const errored = reduceEvent(state, { type: 'config-error', message: 'Bad config', hint: 'Fix it', path: state.project.configPath }, { now: 5000 });
  assert.equal(errored.screen, 'dashboard');
  assert.equal(errored.configError.message, 'Bad config');
  assert.equal(errored.configError.hint, 'Fix it');
  assert.equal(errored.configError.path, state.project.configPath);

  // Only reload/help/quit work while the config is broken.
  assert.equal(press(errored, 'b').effect, null);
  assert.deepEqual(press(errored, 'r').effect, { type: 'reload' });
  assert.equal(press(errored, '?').state.screen, 'help');
  assert.equal(press(press(errored, '?').state, 'escape').state.screen, 'dashboard');
  assert.equal(press(press(errored, '?').state, 'escape').state.configError.message, 'Bad config');
  assert.deepEqual(press(errored, 'q').effect, { type: 'quit', code: 0 });

  // Successful reload restores a working dashboard.
  const reloaded = reduceEvent(errored, { type: 'config-loaded', loaded: makeLoaded() }, { now: 5200 });
  assert.equal(reloaded.configError, null);
  assert.equal(reloaded.project.name, 'Demo App');

  // Resize updates dimensions.
  const resized = reduceEvent(reloaded, { type: 'resize', width: 120, height: 40 }, { now: 5300 });
  assert.equal(resized.width, 120);
  assert.equal(resized.height, 40);
  assert.equal(reduceEvent(resized, { type: 'resize', width: 120, height: 40 }).width, 120);

  // Tick only advances while a run is active.
  const idleTick = reduceEvent(reloaded, { type: 'tick' }, { now: 9000 });
  assert.equal(idleTick, reloaded);
  const running = press(reloaded, 'd', 5400).state;
  const ticked = reduceEvent(running, { type: 'tick' }, { now: 5600 });
  assert.equal(ticked.now, 5600);
  assert.equal(ticked.tick, running.tick + 1);

  // Unknown events and unknown keys leave the state untouched.
  assert.equal(reduceEvent(reloaded, { type: 'nope' }, { now: 10 }), reloaded);
  assert.equal(press(reloaded, 'z', reloaded.now).state, reloaded);
});
