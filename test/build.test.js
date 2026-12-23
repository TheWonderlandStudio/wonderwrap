import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { build, hostDefaultTarget, hostName } from '../src/build.js';
import { TARGETS } from '../src/constants.js';
import { BuildError, UnsupportedHostError, UsageError } from '../src/errors.js';
import { exists, silentLogger, tempDir, writeFile } from './helpers.js';

const ALL_TARGETS = TARGETS;

function makeRegistry({ support = {}, fail = [] } = {}) {
  const calls = [];
  const map = new Map(
    ALL_TARGETS.map((id) => {
      const label = id[0].toUpperCase() + id.slice(1);
      return [
        id,
        {
          id,
          label,
          support(platform) {
            if (support[id]) return support[id](platform);
            return { supported: true };
          },
          tools: () => [{ id: 'fake-tool' }],
          async build(ctx) {
            calls.push({ target: id, formats: [...ctx.formats], web: ctx.web, optionKeys: Object.keys(ctx.options || {}) });
            if (fail.includes(id)) throw new BuildError(`${label} exploded`, { hint: 'fix the build' });
            return ctx.formats.map((format) => ({
              target: id,
              format,
              name: `demo-app-1.0.0.${format}`,
              path: `/out/demo-app-1.0.0.${format}`,
              size: 100,
            }));
          },
        },
      ];
    }),
  );
  return {
    calls,
    registry: {
      get: (id) => map.get(id) || null,
      has: (id) => map.has(id),
      list: () => [...map.values()],
      register() {
        return this;
      },
    },
  };
}

function fakeToolchainFactory(record = []) {
  return ({ dryRun }) => ({
    env: {},
    dryRun,
    async check(id) {
      record.push({ op: 'check', id });
      return { ok: id !== 'fake-tool', id, label: id, version: '1.0', source: 'fake' };
    },
    async ensure(id) {
      record.push({ op: 'ensure', id });
      return { ok: true, id, version: '1.0' };
    },
  });
}

async function makeProject(t, extra = {}) {
  const dir = await tempDir(t);
  const config = {
    name: 'Demo App',
    packageId: 'com.example.demo',
    web: { url: 'https://example.com' },
    ...extra,
  };
  await writeFile(path.join(dir, 'wonderwrap.config.mjs'), `export default ${JSON.stringify(config, null, 2)};\n`);
  return dir;
}

const baseOptions = (dir, registry, extra = {}) => ({
  cwd: dir,
  logger: silentLogger,
  registry,
  platform: 'win32',
  toolchainFactory: fakeToolchainFactory(),
  ...extra,
});

test('host helpers map platforms to default targets', () => {
  assert.equal(hostDefaultTarget('win32'), 'windows');
  assert.equal(hostDefaultTarget('darwin'), 'macos');
  assert.equal(hostDefaultTarget('linux'), 'linux');
  assert.throws(() => hostDefaultTarget('aix'), UsageError);
  assert.equal(hostName('win32'), 'Windows');
  assert.equal(hostName('darwin'), 'macOS');
  assert.equal(hostName('linux'), 'Linux');
  assert.equal(hostName('aix'), 'aix');
});

test('build targets one platform and returns a structured summary', async (t) => {
  const dir = await makeProject(t);
  const { registry, calls } = makeRegistry();
  const summary = await build(baseOptions(dir, registry, { targets: ['android'] }));
  assert.equal(summary.ok, true);
  assert.equal(summary.dryRun, false);
  assert.equal(summary.configPath, path.join(dir, 'wonderwrap.config.mjs'));
  assert.equal(summary.outputDir, path.join(dir, 'wonderwrap-dist'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, 'android');
  assert.deepEqual(calls[0].formats, ['apk']);
  assert.equal(calls[0].web.mode, 'url');
  assert.equal(calls[0].web.url, 'https://example.com/');
  assert.equal(summary.targets.length, 1);
  assert.equal(summary.targets[0].status, 'built');
  assert.equal(summary.targets[0].artifacts.length, 1);
  assert.equal(summary.artifacts.length, 1);
  assert.equal(summary.failed.length, 0);
  assert.ok(summary.durationMs >= 0);
});

test('build defaults to the host desktop target and supports aliases and format overrides', async (t) => {
  const dir = await makeProject(t, { windows: { formats: ['exe', 'msi'] } });
  const { registry, calls } = makeRegistry();
  const summary = await build(baseOptions(dir, registry));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, 'windows');
  assert.deepEqual(calls[0].formats, ['exe', 'msi']);
  assert.deepEqual(summary.targets[0].formats, ['exe', 'msi']);

  const second = makeRegistry();
  await build(baseOptions(dir, second.registry, { targets: ['win'], formats: 'exe' }));
  assert.deepEqual(second.calls[0].formats, ['exe']);

  const third = makeRegistry();
  await build(baseOptions(dir, third.registry, { targets: ['android'], platform: 'linux', formats: ['aab'] }));
  assert.deepEqual(third.calls[0].formats, ['aab']);

  assert.throws(() => hostDefaultTarget('sunos'), UsageError);
});

test('format overrides are rejected for multiple targets', async (t) => {
  const dir = await makeProject(t);
  const { registry, calls } = makeRegistry();
  await assert.rejects(
    () => build(baseOptions(dir, registry, { targets: ['android', 'windows'], formats: ['apk'] })),
    (error) => error instanceof UsageError && /single build target/.test(error.message),
  );
  assert.equal(calls.length, 0);
});

test('build all skips targets that cannot run on this host', async (t) => {
  const dir = await makeProject(t);
  const { registry, calls } = makeRegistry({
    support: {
      ios: () => ({ supported: false, reason: 'iOS needs macOS.' }),
      macos: () => ({ supported: false, reason: 'macOS needs macOS.' }),
      linux: () => ({ supported: false, reason: 'Linux needs Linux.' }),
    },
  });
  const summary = await build(baseOptions(dir, registry, { targets: ['all'] }));
  assert.equal(summary.ok, true);
  assert.deepEqual(calls.map((call) => call.target), ['android', 'windows']);
  assert.deepEqual(summary.targets.map((entry) => entry.status), ['built', 'skipped', 'built', 'skipped', 'skipped']);
  assert.deepEqual(summary.skipped.map((entry) => entry.target), ['ios', 'macos', 'linux']);
  assert.equal(summary.artifacts.length, 2);
  assert.equal(summary.targets[0].artifacts[0].format, 'apk');
  assert.equal(summary.targets[2].artifacts[0].format, 'exe');
});

test('a single unsupported target throws UnsupportedHostError', async (t) => {
  const dir = await makeProject(t);
  const { registry, calls } = makeRegistry({
    support: { ios: (platform) => (platform === 'darwin' ? { supported: true } : { supported: false, reason: 'iOS builds must run on macOS.' }) },
  });
  await assert.rejects(
    () => build(baseOptions(dir, registry, { targets: ['ios'], platform: 'win32' })),
    (error) => error instanceof UnsupportedHostError && /iOS builds must run on macOS/.test(error.message),
  );
  assert.equal(calls.length, 0);

  const ok = await build(baseOptions(dir, registry, { targets: ['ios'], platform: 'darwin' }));
  assert.equal(ok.ok, true);
  assert.deepEqual(calls.map((call) => call.target), ['ios']);
});

test('build all continues after a failure and reports every target in the error summary', async (t) => {
  const dir = await makeProject(t);
  const { registry, calls } = makeRegistry({
    fail: ['android'],
    support: {
      ios: () => ({ supported: false, reason: 'nope' }),
      macos: () => ({ supported: false, reason: 'nope' }),
      linux: () => ({ supported: false, reason: 'nope' }),
    },
  });
  await assert.rejects(
    () => build(baseOptions(dir, registry, { targets: ['all'] })),
    (error) => {
      assert.ok(error instanceof BuildError);
      assert.match(error.message, /Build failed for: android/);
      assert.equal(error.reported, true);
      const { summary } = error;
      assert.equal(summary.ok, false);
      assert.equal(summary.targets.find((entry) => entry.target === 'android').status, 'failed');
      assert.equal(summary.targets.find((entry) => entry.target === 'android').error.message, 'Android exploded');
      assert.equal(summary.targets.find((entry) => entry.target === 'windows').status, 'built');
      assert.equal(summary.targets.find((entry) => entry.target === 'windows').artifacts.length, 1);
      assert.deepEqual(summary.failed.map((entry) => entry.target), ['android']);
      return true;
    },
  );
  assert.deepEqual(calls.map((call) => call.target), ['android', 'windows']);
});

test('build fails when every selected target is skipped', async (t) => {
  const dir = await makeProject(t);
  const { registry } = makeRegistry({
    support: Object.fromEntries(ALL_TARGETS.map((id) => [id, () => ({ supported: false, reason: `${id} unavailable` })])),
  });
  await assert.rejects(
    () => build(baseOptions(dir, registry, { targets: ['all'] })),
    (error) => {
      assert.ok(error instanceof BuildError);
      assert.equal(error.summary.failed[0].target, 'host');
      return true;
    },
  );
});

test('afterBuild hooks only run for successful builds unless everything failed', async (t) => {
  const dir = await makeProject(t, { hooks: { beforeBuild: ['echo before'], afterBuild: ['echo after'] } });
  const shellCalls = [];
  const shellRunner = async (command, options) => {
    shellCalls.push({ command, cwd: options.cwd });
    return { ok: true, code: 0, stdout: '', stderr: '' };
  };
  const { registry } = makeRegistry();
  const summary = await build(baseOptions(dir, registry, { targets: ['android'], shellRunner }));
  assert.equal(summary.ok, true);
  assert.deepEqual(shellCalls.map((call) => call.command), ['echo before', 'echo after']);
  assert.equal(shellCalls[0].cwd, dir);

  const skippedShell = [];
  await build(
    baseOptions(dir, makeRegistry().registry, {
      targets: ['android'],
      hooks: false,
      shellRunner: async (command) => {
        skippedShell.push(command);
        return { ok: true, code: 0, stdout: '', stderr: '' };
      },
    }),
  );
  assert.deepEqual(skippedShell, []);

  // A failing afterBuild hook marks the summary as failed.
  const failing = makeRegistry();
  await assert.rejects(
    () =>
      build(
        baseOptions(dir, failing.registry, {
          targets: ['android'],
          shellRunner: async (command) => {
            if (command === 'echo after') return { ok: false, code: 2, stdout: '', stderr: 'after hook failed' };
            return { ok: true, code: 0, stdout: '', stderr: '' };
          },
        }),
      ),
    (error) => error instanceof BuildError && error.summary.failed.some((entry) => entry.target === 'afterBuild'),
  );
});

test('a failing beforeBuild hook stops the build before any driver runs', async (t) => {
  const dir = await makeProject(t, { hooks: { beforeBuild: ['exit 7'] } });
  const { registry, calls } = makeRegistry();
  await assert.rejects(
    () =>
      build(
        baseOptions(dir, registry, {
          targets: ['android'],
          shellRunner: async () => ({ ok: false, code: 7, stdout: '', stderr: 'boom' }),
        }),
      ),
    (error) => error instanceof BuildError && /before-build hook failed with exit code 7/.test(error.message) && /Full log:/.test(error.hint),
  );
  assert.equal(calls.length, 0);
});

test('dry runs report a plan without invoking drivers or changing files', async (t) => {
  const dir = await makeProject(t);
  const { registry, calls } = makeRegistry({
    support: { ios: () => ({ supported: false, reason: 'iOS needs macOS.' }) },
  });
  const toolCalls = [];
  const summary = await build(
    baseOptions(dir, registry, {
      targets: ['all'],
      dryRun: true,
      toolchainFactory: fakeToolchainFactory(toolCalls),
    }),
  );
  assert.equal(summary.ok, true);
  assert.equal(summary.dryRun, true);
  assert.equal(calls.length, 0);
  assert.deepEqual(toolCalls.map((call) => call.op), ['check', 'check', 'check', 'check']);
  const planned = summary.targets.filter((entry) => entry.status === 'planned');
  assert.deepEqual(planned.map((entry) => entry.target), ['android', 'windows', 'macos', 'linux']);
  assert.deepEqual(summary.targets.filter((entry) => entry.status === 'skipped').map((entry) => entry.target), ['ios']);
  assert.ok(planned.every((entry) => entry.tools.every((tool) => tool.ok === false)));
  assert.equal(await exists(path.join(dir, 'wonderwrap-dist')), false);
  assert.equal(await exists(path.join(dir, '.wonderwrap')), false);
});

test('local dist builds run web.buildCommand once and stage the output', async (t) => {
  const dir = await tempDir(t);
  await writeFile(
    path.join(dir, 'wonderwrap.config.mjs'),
    `export default { name: 'Local App', packageId: 'com.example.localapp', web: { dist: './dist', buildCommand: 'npm run build' } };\n`,
  );
  const { registry, calls } = makeRegistry();
  const shellCalls = [];
  const shellRunner = async (command, options) => {
    shellCalls.push({ command, cwd: options.cwd });
    await writeFile(path.join(dir, 'dist', 'index.html'), '<html>built</html>');
    await writeFile(path.join(dir, 'dist', 'assets', 'main.js'), 'console.log(1)');
    return { ok: true, code: 0, stdout: 'built', stderr: '' };
  };
  const summary = await build(baseOptions(dir, registry, { targets: ['android', 'windows'], shellRunner }));
  assert.equal(summary.ok, true);
  assert.deepEqual(shellCalls, [{ command: 'npm run build', cwd: dir }]);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.web.mode, 'dist');
    assert.equal(call.web.dir, path.join(dir, '.wonderwrap', 'web'));
  }
  assert.equal(await fs.readFile(path.join(dir, '.wonderwrap', 'web', 'index.html'), 'utf8'), '<html>built</html>');

  // skipWebBuild must not run the command.
  const skippedShellCalls = [];
  const again = await build(
    baseOptions(dir, makeRegistry().registry, {
      targets: ['android'],
      skipWebBuild: true,
      shellRunner: async (command) => {
        skippedShellCalls.push(command);
        return { ok: true, code: 0, stdout: '', stderr: '' };
      },
    }),
  );
  assert.equal(again.ok, true);
  assert.deepEqual(skippedShellCalls, []);
});

test('missing web dist and failed web builds surface clear errors', async (t) => {
  const dir = await tempDir(t);
  await writeFile(
    path.join(dir, 'wonderwrap.config.mjs'),
    `export default { name: 'Local App', packageId: 'com.example.localapp', web: { dist: './dist' } };\n`,
  );
  const { registry, calls } = makeRegistry();
  await assert.rejects(
    () => build(baseOptions(dir, registry, { targets: ['android'] })),
    (error) => error instanceof BuildError && /web build directory does not exist/.test(error.message),
  );
  assert.equal(calls.length, 0);

  // A failing web.buildCommand stops the build with the captured output.
  const second = await tempDir(t);
  await writeFile(
    path.join(second, 'wonderwrap.config.mjs'),
    `export default { name: 'Command App', packageId: 'com.example.commandapp', web: { dist: './dist', buildCommand: 'npm run build' } };\n`,
  );
  await assert.rejects(
    () =>
      build(
        baseOptions(second, makeRegistry().registry, {
          targets: ['android'],
          shellRunner: async () => ({ ok: false, code: 1, stdout: '', stderr: 'sh: vite: not found' }),
        }),
      ),
    (error) => {
      assert.ok(error instanceof BuildError);
      assert.match(error.message, /web build command failed with exit code 1/);
      assert.match(error.hint, /vite: not found/);
      assert.match(error.hint, /web-build\.log/);
      return true;
    },
  );
  assert.ok(await exists(path.join(second, '.wonderwrap', 'logs', 'web-build.log')));
});

test('build accepts an output directory override and validates unknown targets', async (t) => {
  const dir = await makeProject(t);
  const custom = path.join(dir, 'artifacts');
  const { registry } = makeRegistry();
  const summary = await build(baseOptions(dir, registry, { targets: ['android'], outputDir: 'artifacts' }));
  assert.equal(summary.outputDir, custom);
  assert.equal(summary.artifacts[0].target, 'android');

  await assert.rejects(() => build(baseOptions(dir, registry, { targets: ['blackberry'] })), (error) => error instanceof UsageError);
});

test('targetFormats overrides formats per target and rejects bad shapes', async (t) => {
  const dir = await makeProject(t);
  const { registry, calls } = makeRegistry();
  const summary = await build(
    baseOptions(dir, registry, {
      targets: ['android', 'windows'],
      targetFormats: { android: ['aab'], win: 'exe,msi' },
    }),
  );
  assert.equal(summary.ok, true);
  assert.deepEqual(calls.map((call) => [call.target, call.formats]), [
    ['android', ['aab']],
    ['windows', ['exe', 'msi']],
  ]);
  assert.deepEqual(summary.targets.map((entry) => entry.formats), [['aab'], ['exe', 'msi']]);
  assert.deepEqual(summary.artifacts.map((artifact) => artifact.name), ['demo-app-1.0.0.aab', 'demo-app-1.0.0.exe', 'demo-app-1.0.0.msi']);

  // targetFormats wins over the single-target "formats" option for that target.
  const single = makeRegistry();
  await build(baseOptions(dir, single.registry, { targets: ['android'], formats: ['apk'], targetFormats: { android: ['apk', 'aab'] } }));
  assert.deepEqual(single.calls[0].formats, ['apk', 'aab']);

  // Targets missing from targetFormats keep their configured formats.
  const partial = makeRegistry();
  await build(baseOptions(dir, partial.registry, { targets: ['android', 'windows'], targetFormats: { android: ['apk', 'aab'] } }));
  assert.deepEqual(partial.calls.map((call) => call.formats), [['apk', 'aab'], ['exe']]);

  const invalid = [
    [[], /"targetFormats" must be an object/],
    ['android', /"targetFormats" must be an object/],
    [{ all: ['apk'] }, /must map single targets/],
    [{ 'android,ios': ['apk'] }, /must map single targets/],
    [{ blackberry: ['apk'] }, /Unknown target "blackberry"/],
    [{ android: [] }, /must be a non-empty array/],
    [{ android: ['zip'] }, /contains unsupported format "zip" for android/],
  ];
  for (const [targetFormats, pattern] of invalid) {
    const guard = makeRegistry();
    await assert.rejects(
      () => build(baseOptions(dir, guard.registry, { targets: ['android'], targetFormats })),
      (error) => pattern.test(error.message),
      `targetFormats=${JSON.stringify(targetFormats)}`,
    );
    assert.equal(guard.calls.length, 0, 'validation fails before any driver runs');
  }
});

test('onProgress reports build lifecycle events and ignores listener failures', async (t) => {
  const dir = await makeProject(t);
  const { registry } = makeRegistry({
    support: { ios: () => ({ supported: false, reason: 'iOS needs macOS.' }) },
    fail: ['windows'],
  });
  const events = [];
  let failureError;
  await assert.rejects(
    () =>
      build(
        baseOptions(dir, registry, {
          targets: ['android', 'windows', 'ios'],
          onProgress: (event) => events.push(event),
        }),
      ),
    (failure) => {
      failureError = failure;
      return failure instanceof BuildError && /Build failed for: windows/.test(failure.message);
    },
  );
  assert.ok(failureError.summary);

  assert.deepEqual(events.map((event) => event.type), [
    'start',
    'phase',
    'target-start',
    'target-done',
    'target-start',
    'target-failed',
    'target-skipped',
    'done',
  ]);
  const [start, phase, androidStart, androidDone, windowsStart, windowsFailed, iosSkipped, done] = events;
  assert.equal(start.dryRun, false);
  assert.equal(start.configPath, path.join(dir, 'wonderwrap.config.mjs'));
  assert.equal(start.outputDir, path.join(dir, 'wonderwrap-dist'));
  assert.deepEqual(start.targets, [
    { target: 'android', label: 'Android', formats: ['apk'], supported: true, reason: null },
    { target: 'windows', label: 'Windows', formats: ['exe'], supported: true, reason: null },
    { target: 'ios', label: 'Ios', formats: ['ipa'], supported: false, reason: 'iOS needs macOS.' },
  ]);
  assert.deepEqual(phase, { type: 'phase', phase: 'web', message: 'Using remote web app: https://example.com/' });
  assert.deepEqual(androidStart, { type: 'target-start', target: 'android', label: 'Android', formats: ['apk'] });
  assert.equal(androidDone.target, 'android');
  assert.equal(androidDone.status, 'built');
  assert.equal(androidDone.durationMs >= 0, true);
  assert.deepEqual(androidDone.artifacts.map((artifact) => artifact.name), ['demo-app-1.0.0.apk']);
  assert.deepEqual(windowsStart, { type: 'target-start', target: 'windows', label: 'Windows', formats: ['exe'] });
  assert.equal(windowsFailed.target, 'windows');
  assert.deepEqual(windowsFailed.formats, ['exe']);
  assert.equal(windowsFailed.error.message, 'Windows exploded');
  assert.equal(windowsFailed.error.code, 'BUILD_ERROR');
  assert.equal(windowsFailed.error.hint, 'fix the build');
  assert.equal(typeof windowsFailed.durationMs, 'number');
  assert.deepEqual(iosSkipped, { type: 'target-skipped', target: 'ios', label: 'Ios', reason: 'iOS needs macOS.' });
  assert.equal(done.ok, false);
  assert.equal(done.dryRun, false);
  assert.equal(done.summary.ok, false);
  assert.equal(done.summary.failed[0].target, 'windows');

  // Dry-run events describe the plan without invoking any driver.
  const dry = makeRegistry({ support: { ios: () => ({ supported: false, reason: 'iOS needs macOS.' }) } });
  const dryEvents = [];
  const plan = await build(
    baseOptions(dir, dry.registry, { targets: ['android', 'ios'], dryRun: true, onProgress: (event) => dryEvents.push(event) }),
  );
  assert.equal(dry.calls.length, 0);
  assert.equal(plan.ok, true);
  assert.deepEqual(dryEvents.map((event) => event.type), ['start', 'target-start', 'target-done', 'target-skipped', 'done']);
  assert.equal(dryEvents[0].dryRun, true);
  assert.equal(dryEvents[0].targets[1].supported, false);
  assert.deepEqual(dryEvents[2], {
    type: 'target-done',
    target: 'android',
    label: 'Android',
    formats: ['apk'],
    status: 'planned',
    tools: [{ id: 'fake-tool', ok: false, version: null }],
    outputs: ['apk'],
    durationMs: 0,
  });
  assert.equal(dryEvents[3].reason, 'iOS needs macOS.');
  assert.equal(dryEvents[4].ok, true);
  assert.equal(dryEvents[4].dryRun, true);
  assert.equal(dryEvents[4].summary, plan);

  // A throwing progress callback never breaks a build.
  const throwing = makeRegistry();
  const ok = await build(
    baseOptions(dir, throwing.registry, {
      targets: ['android'],
      onProgress: () => {
        throw new Error('listener exploded');
      },
    }),
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.targets[0].status, 'built');
});
