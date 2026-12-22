import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WonderWrapError } from '../errors.js';

export class ExecError extends WonderWrapError {
  constructor(message, { command, args = [], code = null, stdout = '', stderr = '', cause } = {}) {
    super(message, { code: 'EXEC_ERROR', cause });
    this.command = command;
    this.args = args;
    this.exitCode = code;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

const CMD_SPECIAL = /[\s"&|<>^()%!,;=]/;

export function quoteCmdArg(value) {
  const arg = String(value);
  if (arg === '') return '""';
  if (!CMD_SPECIAL.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

/**
 * Resolve a command into an argv array. `.cmd`/`.bat` shims (npm, sdkmanager,
 * Gradle on Windows) cannot be spawned directly without a shell, so we route
 * them through cmd.exe with careful quoting.
 */
export function spawnSpec(command, args = [], { platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
    const comspec = env.ComSpec || env.COMSPEC || 'cmd.exe';
    const line = [quoteCmdArg(command), ...args.map(quoteCmdArg)].join(' ');
    // `windowsVerbatimArguments` is required: Node's default quoting escapes
    // embedded quotes with backslashes, which cmd.exe does not understand.
    // With /s, cmd strips the outer pair of quotes and runs the rest verbatim.
    return { command: comspec, args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { command, args: args.map(String) };
}

function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // Best effort only.
  }
}

/**
 * Run a command and capture its output.
 *
 * Resolves with `{ code, stdout, stderr, ok }` for any exit code. Rejects only
 * when the process could not be started (or was aborted by timeout).
 */
export function runCommand(command, args = [], options = {}) {
  const {
    cwd,
    env = process.env,
    input,
    timeout,
    platform = process.platform,
    windowsHide = true,
    logger,
    label,
    maxBuffer = 64 * 1024 * 1024,
  } = options;

  const spec = spawnSpec(command, args, { platform, env });
  if (logger) logger.debug(`$ ${command} ${args.map((a) => JSON.stringify(String(a))).join(' ')}`.trim());

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(spec.command, spec.args, {
        cwd,
        env,
        windowsHide,
        windowsVerbatimArguments: Boolean(spec.verbatim),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(
        new ExecError(`Could not start ${command}: ${error.message}`, {
          command,
          args,
          cause: error,
        }),
      );
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let size = 0;

    const timer = timeout
      ? setTimeout(() => {
          timedOut = true;
          killTree(child);
        }, timeout)
      : null;

    const append = (chunk, which) => {
      const text = chunk.toString('utf8');
      size += text.length;
      if (size > maxBuffer) {
        // Keep memory bounded on very chatty builds while preserving the tail.
        if (which === 'stdout') stdout = stdout.slice(-Math.floor(maxBuffer / 2)) + text;
        else stderr = stderr.slice(-Math.floor(maxBuffer / 2)) + text;
        size = stdout.length + stderr.length;
        return;
      }
      if (which === 'stdout') stdout += text;
      else stderr += text;
    };

    child.stdout?.on('data', (chunk) => append(chunk, 'stdout'));
    child.stderr?.on('data', (chunk) => append(chunk, 'stderr'));

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(
        new ExecError(`Could not start ${label || command}: ${error.message}`, {
          command,
          args,
          cause: error,
        }),
      );
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const result = {
        code: code ?? (signal ? 1 : 0),
        signal,
        stdout,
        stderr,
        ok: code === 0 && !timedOut,
      };
      if (timedOut) {
        const error = new ExecError(`${label || command} timed out after ${timeout}ms`, {
          command,
          args,
          code: result.code,
          stdout,
          stderr,
        });
        error.result = result;
        reject(error);
        return;
      }
      resolve(result);
    });

    if (input !== undefined && input !== null) {
      child.stdin.end(input);
    } else {
      child.stdin.end();
    }
  });
}

/** Run a shell command line through cmd.exe (Windows) or /bin/sh (POSIX). */
export function runShell(command, options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  if (platform === 'win32') {
    const comspec = env.ComSpec || env.COMSPEC || 'cmd.exe';
    const args = ['/d', '/s', '/c', `"${command}"`];
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(comspec, args, {
          cwd: options.cwd,
          env,
          windowsHide: true,
          windowsVerbatimArguments: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        reject(new ExecError(`Could not run shell command: ${error.message}`, { command, cause: error }));
        return;
      }
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => (stdout += c));
      child.stderr.on('data', (c) => (stderr += c));
      child.on('error', (error) => reject(new ExecError(error.message, { command, cause: error })));
      child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr, ok: code === 0 }));
    });
  }
  return runCommand('/bin/sh', ['-c', command], options);
}

/** Return the last lines of captured output for readable error reports. */
export function tail(text, lines = 24) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return '';
  return clean.split('\n').slice(-lines).join('\n');
}

/** Locate an executable on PATH without invoking a shell. */
export function findExecutable(command, { env = process.env, platform = process.platform } = {}) {
  if (!command) return null;
  if (path.isAbsolute(command) || command.includes('/') || command.includes('\\')) {
    return isExecutableFile(command, platform) ? command : null;
  }
  const pathVar = env.PATH || env.Path || env.path || '';
  const dirs = pathVar.split(path.delimiter).filter(Boolean);
  const extensions =
    platform === 'win32'
      ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
          .split(';')
          .filter(Boolean)
          .map((ext) => ext.toLowerCase())
      : [''];

  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, platform === 'win32' && ext ? `${command}${ext}` : command);
      if (isExecutableFile(candidate, platform)) return candidate;
    }
  }
  return null;
}

export function isExecutableFile(file, platform = process.platform) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return false;
    if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Build a copy of the environment with extra PATH entries prepended. */
export function withEnv(baseEnv, patch = {}) {
  const env = { ...baseEnv };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === null) continue;
    // Windows environment variables are case-insensitive; overwrite any casing.
    if (process.platform === 'win32') {
      for (const existing of Object.keys(env)) {
        if (existing.toLowerCase() === key.toLowerCase()) delete env[existing];
      }
    }
    env[key] = value;
  }
  return env;
}

export function prependPath(env, entries = [], platform = process.platform) {
  const key = platform === 'win32' ? (Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'Path') : 'PATH';
  const sep = platform === 'win32' ? ';' : ':';
  const current = env[key] || '';
  const merged = [...entries.filter(Boolean), ...current.split(sep).filter(Boolean)];
  const seen = new Set();
  const unique = merged.filter((entry) => {
    const normalized = platform === 'win32' ? entry.toLowerCase() : entry;
    if (seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
  return { ...env, [key]: unique.join(sep) };
}
