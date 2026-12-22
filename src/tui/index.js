import path from 'node:path';
import { build } from '../build.js';
import { init } from '../commands/init.js';
import { clean, doctor, setup } from '../commands/maintenance.js';
import { loadConfig } from '../config.js';
import { VERSION } from '../constants.js';
import { UsageError } from '../errors.js';
import { createLogger } from '../logger.js';
import { KeyDecoder } from './keys.js';
import { renderLines, truncateAnsi } from './render.js';
import { createInitialState, reduceEvent, reduceKey } from './state.js';

function terminalSize(output, fallbackWidth = 80, fallbackHeight = 24) {
  return {
    width: Math.max(20, Number(output?.columns) || fallbackWidth),
    height: Math.max(8, Number(output?.rows) || fallbackHeight),
  };
}

/** Throw a friendly UsageError when the TUI is started without an interactive terminal. */
export function assertInteractive({ input = process.stdin, output = process.stdout, env = process.env } = {}) {
  if (!input?.isTTY || !output?.isTTY) {
    throw new UsageError('The interactive TUI needs a terminal (stdin and stdout must be TTYs).', {
      hint: 'Use "wonderwrap build [targets]" for scripts and CI, or run "wonderwrap tui" in a terminal.',
    });
  }
  if (env?.TERM === 'dumb') {
    throw new UsageError('The interactive TUI is not available when TERM=dumb.', {
      hint: 'Run in a normal terminal, or use "wonderwrap build [targets]".',
    });
  }
}

function displayName(cwd, target) {
  if (!target) return 'wonderwrap.config.mjs';
  const rel = path.relative(cwd, target);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
  return target;
}

function errorInfo(error) {
  return {
    message: error?.message || String(error),
    hint: error?.hint || null,
  };
}

/**
 * Run the interactive terminal UI. Resolves with the process exit code.
 *
 * Dependencies are injectable for tests (`input`, `output`, `buildFn`,
 * `doctorFn`, `setupFn`, `cleanFn`, `initFn`, `loadConfigFn`, `force`).
 */
export async function runTui(options = {}) {
  const input = options.input || process.stdin;
  const output = options.output || process.stdout;
  const env = options.env || process.env;
  const cwd = options.cwd || process.cwd();
  const configPath = options.configPath;
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
  const tickMs = options.tickMs ?? 100;
  const color = options.color ?? env.NO_COLOR === undefined;
  const ascii = options.ascii ?? env.WONDERWRAP_ASCII === '1';
  const force = Boolean(options.force);

  if (!force) assertInteractive({ input, output, env });

  const buildFn = options.buildFn || build;
  const doctorFn = options.doctorFn || doctor;
  const setupFn = options.setupFn || setup;
  const cleanFn = options.cleanFn || clean;
  const initFn = options.initFn || init;
  const loadConfigFn = options.loadConfigFn || loadConfig;

  const size = terminalSize(output, options.width, options.height);
  let state = createInitialState({
    cwd,
    host: platform,
    width: size.width,
    height: size.height,
    color,
    ascii,
    version: VERSION,
    now: clock(),
  });

  let finished = false;
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  let drawTimer = null;
  let escTimer = null;
  let tickTimer = null;
  let terminalActive = false;
  let rawEnabled = false;
  const decoder = new KeyDecoder();
  const realStdio = input === process.stdin && output === process.stdout;
  const signalHandlers = [];

  const draw = () => {
    if (finished || !terminalActive) return;
    const rows = state.height;
    const cols = state.width;
    const lines = renderLines(state).slice(0, rows);
    const body = lines
      .map((line) => `${truncateAnsi(line, Math.max(1, cols - 1))}\x1b[K`)
      .join('\r\n');
    output.write(`\x1b[H${body}\x1b[J`);
  };

  const scheduleDraw = () => {
    if (drawTimer || finished) return;
    drawTimer = setTimeout(() => {
      drawTimer = null;
      draw();
    }, 16);
  };

  const leaveTerminal = () => {
    if (!terminalActive) return;
    terminalActive = false;
    if (drawTimer) {
      clearTimeout(drawTimer);
      drawTimer = null;
    }
    if (escTimer) {
      clearTimeout(escTimer);
      escTimer = null;
    }
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (typeof input.off === 'function') input.off('data', onData);
    else input.removeListener?.('data', onData);
    if (typeof output.off === 'function') output.off('resize', onResize);
    else output.removeListener?.('resize', onResize);
    for (const [signal, handler] of signalHandlers) process.off(signal, handler);
    signalHandlers.length = 0;
    if (rawEnabled && typeof input.setRawMode === 'function') {
      try {
        input.setRawMode(false);
      } catch {
        // The terminal may already be gone.
      }
      rawEnabled = false;
    }
    input.pause?.();
    output.write('\x1b[0m\x1b[?25h\x1b[?1049l');
  };

  const finish = (code = 0) => {
    if (finished) return;
    finished = true;
    leaveTerminal();
    resolveDone(code);
  };

  const dispatch = (event) => {
    if (finished) return state;
    const next = reduceEvent(state, event, { now: clock() });
    if (next !== state) {
      state = next;
      scheduleDraw();
    }
    return state;
  };

  function createLogSink() {
    let buffer = '';
    const write = (chunk) => {
      buffer += String(chunk ?? '');
      const parts = buffer.split('\n');
      buffer = parts.pop() ?? '';
      const lines = parts.map((line) => line.replace(/\r$/, ''));
      if (lines.length > 0) dispatch({ type: 'log', lines });
      return true;
    };
    const flush = () => {
      if (buffer.length > 0) {
        dispatch({ type: 'log', lines: [buffer.replace(/\r$/, '')] });
        buffer = '';
      }
    };
    const stream = { write };
    const logger = createLogger({ color: false, verbose: false, stdout: stream, stderr: stream });
    return { logger, flush };
  }

  const logError = (error) => {
    const info = errorInfo(error);
    dispatch({ type: 'log', text: `✖ ${info.message}` });
    if (info.hint) {
      for (const line of String(info.hint).split('\n')) dispatch({ type: 'log', text: `  ${line}` });
    }
    return info;
  };

  const reload = async ({ flash = null } = {}) => {
    try {
      const loaded = await loadConfigFn({ cwd, configPath, required: false });
      dispatch({ type: 'config-loaded', loaded, flash });
    } catch (error) {
      const info = errorInfo(error);
      dispatch({ type: 'config-error', ...info, path: error?.path || configPath });
    }
  };

  const runBuild = async (effect) => {
    const sink = createLogSink();
    try {
      const summary = await buildFn({
        cwd,
        configPath,
        targets: effect.targets,
        targetFormats: effect.targetFormats,
        dryRun: effect.dryRun,
        setup: effect.setup,
        logger: sink.logger,
        platform,
        arch,
        env,
        onProgress: (event) => dispatch({ type: 'progress', event }),
      });
      sink.flush();
      dispatch({ type: 'run-done', ok: true, summary });
    } catch (error) {
      sink.flush();
      if (error?.summary) {
        dispatch({
          type: 'run-done',
          ok: false,
          summary: error.summary,
          error: { message: error.message || 'Build failed.', hint: error.hint || null },
        });
      } else {
        const info = logError(error);
        dispatch({ type: 'run-done', ok: false, error: info });
      }
    }
  };

  const runDoctor = async (effect) => {
    const sink = createLogSink();
    try {
      const result = await doctorFn({
        cwd,
        configPath,
        targets: effect.targets,
        logger: sink.logger,
        env,
        platform,
        arch,
      });
      sink.flush();
      const message = result.ok
        ? `Ready · ${result.ready} ready · ${result.missing} missing · ${result.incompatible} incompatible`
        : `${result.missing} missing tool${result.missing === 1 ? '' : 's'} · select targets and press s to install`;
      dispatch({ type: 'run-done', ok: Boolean(result.ok), result: { ok: Boolean(result.ok), message } });
    } catch (error) {
      const info = logError(error);
      dispatch({ type: 'run-done', ok: false, error: info });
    }
  };

  const runSetup = async (effect) => {
    const sink = createLogSink();
    try {
      const result = await setupFn({
        cwd,
        configPath,
        targets: effect.targets,
        logger: sink.logger,
        env,
        platform,
        arch,
      });
      sink.flush();
      const message = result.ok
        ? `Toolchains ready · ${result.installed.length} checked`
        : `Setup finished with ${result.failed.length} problem${result.failed.length === 1 ? '' : 's'}`;
      dispatch({ type: 'run-done', ok: Boolean(result.ok), result: { ok: Boolean(result.ok), message } });
    } catch (error) {
      const info = logError(error);
      dispatch({ type: 'run-done', ok: false, error: info });
    }
  };

  const runClean = async () => {
    const sink = createLogSink();
    try {
      const result = await cleanFn({ cwd, configPath, logger: sink.logger });
      sink.flush();
      const count = result.removed?.length ?? 0;
      const message = count === 0 ? 'Nothing to clean' : `Removed ${count} generated director${count === 1 ? 'y' : 'ies'}`;
      dispatch({ type: 'run-done', ok: result.ok !== false, result: { ok: result.ok !== false, message } });
    } catch (error) {
      const info = logError(error);
      dispatch({ type: 'run-done', ok: false, error: info });
    }
  };

  const runInit = async (effect) => {
    const sink = createLogSink();
    try {
      const result = await initFn({
        cwd,
        name: effect.values.name,
        packageId: effect.values.packageId,
        version: effect.values.version,
        url: effect.values.url,
        yes: true,
        interactive: false,
        logger: sink.logger,
      });
      sink.flush();
      const loaded = await loadConfigFn({ cwd, configPath, required: false });
      const created = displayName(cwd, result?.configPath || loaded?.path || state.project?.configPath);
      dispatch({
        type: 'init-done',
        loaded,
        flash: { text: `Created ${created} — ready to build`, tone: 'success', at: clock() },
      });
    } catch (error) {
      sink.flush();
      dispatch({ type: 'init-error', ...errorInfo(error) });
    }
  };

  const executeEffect = (effect) => {
    if (!effect) return;
    switch (effect.type) {
      case 'quit':
        finish(effect.code ?? 0);
        return;
      case 'reload':
        void reload();
        return;
      case 'build':
        void runBuild(effect);
        return;
      case 'doctor':
        void runDoctor(effect);
        return;
      case 'setup':
        void runSetup(effect);
        return;
      case 'clean':
        void runClean();
        return;
      case 'init':
        void runInit(effect);
        return;
      default:
    }
  };

  const handleKeys = (keys) => {
    for (const key of keys) {
      if (finished) return;
      const result = reduceKey(state, key, { now: clock() });
      if (result.state !== state) {
        state = result.state;
        scheduleDraw();
      }
      if (result.effect) executeEffect(result.effect);
    }
  };

  function onData(chunk) {
    if (finished) return;
    if (escTimer) {
      clearTimeout(escTimer);
      escTimer = null;
    }
    const keys = decoder.push(chunk);
    handleKeys(keys);
    if (!finished && decoder.pending) {
      escTimer = setTimeout(() => {
        escTimer = null;
        if (!finished) handleKeys(decoder.flush());
      }, 40);
    }
  }

  function onResize() {
    if (finished) return;
    const next = terminalSize(output, state.width, state.height);
    state = reduceEvent(state, { type: 'resize', width: next.width, height: next.height }, { now: clock() });
    scheduleDraw();
  }

  try {
    output.write('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H');
    terminalActive = true;
    if (typeof input.setRawMode === 'function') {
      input.setRawMode(true);
      rawEnabled = true;
    }
    input.resume?.();
    input.setEncoding?.('utf8');
    input.on('data', onData);
    output.on?.('resize', onResize);
    if (realStdio) {
      for (const signal of ['SIGINT', 'SIGTERM']) {
        const handler = () => finish(signal === 'SIGINT' ? 130 : 0);
        signalHandlers.push([signal, handler]);
        process.on(signal, handler);
      }
    }
    tickTimer = setInterval(() => {
      if (finished) return;
      if (state.run?.status === 'running') dispatch({ type: 'tick' });
    }, tickMs);
    draw();

    dispatch({ type: 'tick' });
    try {
      const loaded = await loadConfigFn({ cwd, configPath, required: false });
      if (!finished) {
        state = reduceEvent(state, { type: 'config-loaded', loaded }, { now: clock() });
        draw();
      }
    } catch (error) {
      if (!finished) {
        const info = errorInfo(error);
        state = reduceEvent(
          state,
          { type: 'config-error', ...info, path: error?.path || configPath || null },
          { now: clock() },
        );
        draw();
      }
    }
    return await done;
  } finally {
    leaveTerminal();
  }
}
