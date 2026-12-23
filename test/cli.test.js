import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { parseCommandArgs, runCli } from '../src/cli.js';
import { VERSION } from '../src/constants.js';
import { exists, tempDir, writeFile } from './helpers.js';

function makeIo() {
  const out = [];
  const err = [];
  const stream = (bucket) => ({
    isTTY: false,
    write(chunk) {
      bucket.push(String(chunk));
      return true;
    },
  });
  return { stdout: stream(out), stderr: stream(err), out, err, stdoutText: () => out.join(''), stderrText: () => err.join('') };
}

test('parseCommandArgs handles long, short, inline and repeated options', () => {
  const build = parseCommandArgs('build', [
    'android',
    '--format',
    'apk,aab',
    '-f',
    'apk',
    '--output=out',
    '--dry-run',
    '--no-setup',
    '-y',
    '--verbose',
  ]);
  assert.deepEqual(build.positionals, ['android']);
  assert.deepEqual(build.flags.format, ['apk,aab', 'apk']);
  assert.equal(build.flags.output, 'out');
  assert.equal(build.flags['dry-run'], true);
  assert.equal(build.flags['no-setup'], true);
  assert.equal(build.flags.yes, true);
  assert.equal(build.flags.verbose, true);

  const init = parseCommandArgs('init', ['my-app', '--name', 'My App', '-fy', '--url', 'https://x.example', '--no-color']);
  assert.deepEqual(init.positionals, ['my-app']);
  assert.equal(init.flags.name, 'My App');
  assert.equal(init.flags.force, true);
  assert.equal(init.flags.yes, true);
  assert.equal(init.flags.url, 'https://x.example');
  assert.equal(init.flags.color, false);

  const literal = parseCommandArgs('build', ['--', '--not-a-flag']);
  assert.deepEqual(literal.positionals, ['--not-a-flag']);

  const clean = parseCommandArgs('clean', ['--output', '--all']);
  assert.equal(clean.flags.output, true);
  assert.equal(clean.flags.all, true);

  assert.throws(() => parseCommandArgs('build', ['--nope']), /Unknown option "--nope"/);
  assert.throws(() => parseCommandArgs('build', ['--format']), /needs a value/);
  assert.throws(() => parseCommandArgs('build', ['-z']), /Unknown option "-z"/);
  assert.throws(() => parseCommandArgs('init', ['--yes=maybe']), /expects true or false/);
  assert.throws(() => parseCommandArgs('nope', []), /Unknown command/);
});

test('CLI help and version output', async () => {
  let io = makeIo();
  assert.equal(await runCli(['--version'], io), 0);
  assert.equal(io.stdoutText().trim(), VERSION);

  io = makeIo();
  assert.equal(await runCli(['--help'], io), 0);
  assert.match(io.stdoutText(), /Usage/);
  assert.match(io.stdoutText(), /wonderwrap build \[targets\.\.\.\]/);

  io = makeIo();
  assert.equal(await runCli(['help', 'init'], io), 0);
  assert.match(io.stdoutText(), /--package-id/);
  assert.match(io.stdoutText(), /--url/);

  io = makeIo();
  assert.equal(await runCli(['build', '--help'], io), 0);
  assert.match(io.stdoutText(), /--dry-run/);

  io = makeIo();
  assert.equal(await runCli(['--verbose'], io), 2);
  assert.match(io.stderrText(), /Expected a command/);

  io = makeIo();
  assert.equal(await runCli(['explode'], io), 2);
  assert.match(io.stderrText(), /Unknown command "explode"/);

  io = makeIo();
  assert.equal(await runCli(['help', 'explode'], io), 2);
  assert.match(io.stderrText(), /Unknown command/);
});

test('CLI tui command: alias, help and the non-TTY guard', async () => {
  const parsed = parseCommandArgs('tui', ['--no-color', '--cwd', 'somewhere', '--config', 'wonderwrap.config.mjs']);
  assert.equal(parsed.flags.color, false);
  assert.equal(parsed.flags.cwd, 'somewhere');
  assert.equal(parsed.flags.config, 'wonderwrap.config.mjs');
  assert.deepEqual(parsed.positionals, []);
  assert.throws(() => parseCommandArgs('tui', ['--format', 'apk']), /Unknown option "--format"/);

  let io = makeIo();
  assert.equal(await runCli(['help', 'tui'], io), 0);
  const help = io.stdoutText();
  assert.match(help, /wonderwrap tui/);
  assert.match(help, /Dashboard keys/);
  assert.match(help, /Toggle the highlighted target/);
  assert.match(help, /Run screen/);
  assert.match(help, /Enter \/ Esc\s+Back to dashboard when finished/);
  assert.match(help, /WONDERWRAP_ASCII=1/);

  io = makeIo();
  assert.equal(await runCli(['ui', '--help'], io), 0);
  assert.equal(io.stdoutText(), help, 'the "ui" alias shows the same help');

  io = makeIo();
  assert.equal(await runCli(['help', 'ui'], io), 0);
  assert.match(io.stdoutText(), /Dashboard keys/);

  io = makeIo();
  assert.equal(await runCli(['--help'], io), 0);
  assert.match(io.stdoutText(), /wonderwrap tui/);
  assert.match(io.stdoutText(), /tui\s+Interactive terminal UI/);

  io = makeIo();
  assert.equal(await runCli(['tui'], io), 2);
  assert.equal(io.stdoutText(), '', 'nothing is printed to stdout when the TTY check fails');
  assert.match(io.stderrText(), /needs a terminal/);
  assert.match(io.stderrText(), /wonderwrap build/);
  assert.match(io.stderrText(), /Run "wonderwrap --help" for usage/);

  io = makeIo();
  assert.equal(await runCli(['ui'], io), 2);
  assert.match(io.stderrText(), /needs a terminal/);
});

test('CLI init + build --dry-run + clean flow', async (t) => {
  const dir = await tempDir(t);
  const io = makeIo();
  const code = await runCli(
    ['init', dir, '--yes', '--name', 'Cli App', '--package-id', 'com.example.cliapp', '--url', 'https://cli.example', '--no-color'],
    io,
  );
  assert.equal(code, 0, io.stderrText());
  assert.ok(await exists(path.join(dir, 'wonderwrap.config.mjs')));
  assert.match(io.stdoutText(), /Created/);
  assert.match(io.stdoutText(), /Next steps/);

  const buildIo = makeIo();
  const buildCode = await runCli(['build', 'all', '--dry-run', '--cwd', dir, '--no-color'], buildIo);
  assert.equal(buildCode, 0, buildIo.stderrText());
  const output = buildIo.stdoutText();
  assert.match(output, /Dry run — no files were built and no tools were installed\./);
  assert.match(output, /Android/);
  assert.match(output, /Output directory:/);
  assert.equal(await exists(path.join(dir, 'wonderwrap-dist')), false);

  const cleanIo = makeIo();
  assert.equal(await runCli(['clean', '--cwd', dir, '--no-color'], cleanIo), 0);
  assert.match(cleanIo.stdoutText(), /Nothing to clean\./);
});

test('CLI surfaces config errors and usage errors with useful exit codes', async (t) => {
  const dir = await tempDir(t);
  let io = makeIo();
  assert.equal(await runCli(['build', '--cwd', dir, '--no-color'], io), 1);
  assert.match(io.stderrText(), /No WonderWrap config found/);
  assert.match(io.stderrText(), /wonderwrap init/);

  await writeFile(path.join(dir, 'wonderwrap.config.mjs'), `export default { name: 'X', packageId: 'nope', web: { url: 'https://x.example' } };\n`);
  io = makeIo();
  assert.equal(await runCli(['build', '--cwd', dir], io), 1);
  assert.match(io.stderrText(), /wonderwrap\.config\.mjs/);

  await writeFile(path.join(dir, 'wonderwrap.config.mjs'), `export default { name: 'X', packageId: 'com.x.y', web: { url: 'https://x.example' } };\n`);
  io = makeIo();
  assert.equal(await runCli(['build', 'amiga', '--cwd', dir], io), 2);
  assert.match(io.stderrText(), /Unknown target "amiga"/);
  assert.match(io.stderrText(), /Run "wonderwrap --help" for usage\./);

  io = makeIo();
  assert.equal(await runCli(['build', 'android', 'all', '--format', 'apk', '--cwd', dir], io), 2);
  assert.match(io.stderrText(), /single build target/);

  io = makeIo();
  assert.equal(await runCli(['init', dir, '--yes', '--no-color'], io), 1);
  assert.match(io.stderrText(), /already exists/);

  io = makeIo();
  assert.equal(await runCli(['init', '--yes', '--url', 'https://a.example', '--dist', './dist'], io), 2);
  assert.match(io.stderrText(), /not both/);
});

test('CLI clean removes generated projects but keeps signing keys and output', async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, 'wonderwrap.config.mjs'), `export default { name: 'Clean App', packageId: 'com.example.clean', web: { url: 'https://clean.example' } };\n`);
  const generated = [
    '.wonderwrap/android/app',
    '.wonderwrap/ios/App',
    '.wonderwrap/desktop/src-tauri',
    '.wonderwrap/web/index.html',
    '.wonderwrap/logs/android.log',
  ];
  for (const relative of generated) await writeFile(path.join(dir, relative), 'x');
  await writeFile(path.join(dir, '.wonderwrap', 'keys', 'android-release.jks'), 'secret');
  await writeFile(path.join(dir, 'wonderwrap-dist', 'clean-app-1.0.0.apk'), 'apk');

  let io = makeIo();
  assert.equal(await runCli(['clean', '--cwd', dir, '--no-color'], io), 0);
  for (const relative of ['android', 'ios', 'desktop', 'web', 'logs']) {
    assert.equal(await exists(path.join(dir, '.wonderwrap', relative)), false, `${relative} should be removed`);
  }
  assert.ok(await exists(path.join(dir, '.wonderwrap', 'keys', 'android-release.jks')));
  assert.ok(await exists(path.join(dir, 'wonderwrap-dist', 'clean-app-1.0.0.apk')));
  assert.match(io.stdoutText(), /preserved/);

  io = makeIo();
  assert.equal(await runCli(['clean', '--output', '--cwd', dir, '--no-color'], io), 0);
  assert.equal(await exists(path.join(dir, 'wonderwrap-dist')), false);
  assert.ok(await exists(path.join(dir, '.wonderwrap', 'keys', 'android-release.jks')));

  io = makeIo();
  assert.equal(await runCli(['clean', '--all', '--cwd', dir, '--no-color'], io), 0);
  assert.equal(await exists(path.join(dir, '.wonderwrap')), false);
  assert.ok(await exists(path.join(dir, 'wonderwrap.config.mjs')));

  io = makeIo();
  assert.equal(await runCli(['clean', 'extra', '--cwd', dir], io), 2);
  assert.match(io.stderrText(), /does not accept positional arguments/);
});

test('CLI doctor reports a summary and exit code', async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, 'wonderwrap.config.mjs'), `export default { name: 'Doc App', packageId: 'com.example.docapp', web: { url: 'https://doc.example' } };\n`);
  const io = makeIo();
  const code = await runCli(['doctor', '--cwd', dir, '--no-color'], io);
  assert.ok(code === 0 || code === 1, `unexpected exit code ${code}`);
  const output = io.stdoutText();
  assert.match(output, /WonderWrap doctor/);
  assert.match(output, /Summary: \d+ ready/);
  assert.match(output, /Config: /);
});

test('CLI init reads --config-independent global flags in any position', async (t) => {
  const dir = await tempDir(t);
  const io = makeIo();
  const code = await runCli(['init', dir, '--no-color', '--yes', '--name', 'Pos App', '--package-id', 'com.example.posapp', '--url', 'https://pos.example'], io);
  assert.equal(code, 0, io.stderrText());
  const source = await fs.readFile(path.join(dir, 'wonderwrap.config.mjs'), 'utf8');
  assert.match(source, /name: 'Pos App'/);
  assert.match(source, /url: 'https:\/\/pos\.example'/);
});
