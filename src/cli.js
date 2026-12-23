import path from 'node:path';
import { build } from './build.js';
import { init } from './commands/init.js';
import { clean, doctor, setup } from './commands/maintenance.js';
import { VERSION } from './constants.js';
import { CancelledError, UsageError, WonderWrapError } from './errors.js';
import { commandHelp, generalHelp } from './help.js';
import { createLogger } from './logger.js';
import { runTui } from './tui/index.js';
import { isInteractive } from './util/prompt.js';

const COMMANDS = ['init', 'build', 'setup', 'doctor', 'clean', 'tui', 'help'];

const COMMAND_ALIASES = { ui: 'tui' };

const COMMON_VALUE = { config: 'string', cwd: 'string', color: 'boolean', 'no-color': 'boolean', verbose: 'boolean', help: 'boolean', h: 'boolean' };

const SCHEMAS = {
  init: {
    ...COMMON_VALUE,
    yes: 'boolean',
    y: 'boolean',
    force: 'boolean',
    f: 'boolean',
    name: 'string',
    'package-id': 'string',
    'app-version': 'string',
    url: 'string',
    dist: 'string',
    'build-command': 'string',
    entry: 'string',
    index: 'string',
    'entry-file': 'string',
    'index-file': 'string',
    icon: 'string',
    splash: 'string',
    'splash-background': 'string',
    'theme-background': 'string',
    'theme-color': 'string',
  },
  build: {
    ...COMMON_VALUE,
    format: 'multi',
    f: 'multi',
    output: 'string',
    o: 'string',
    'dry-run': 'boolean',
    'no-setup': 'boolean',
    yes: 'boolean',
    y: 'boolean',
    'no-web-build': 'boolean',
    'no-hooks': 'boolean',
  },
  doctor: { ...COMMON_VALUE },
  setup: { ...COMMON_VALUE },
  clean: { ...COMMON_VALUE, output: 'boolean', all: 'boolean' },
  tui: { ...COMMON_VALUE },
  help: { ...COMMON_VALUE },
};

const SHORT_ALIASES = {
  init: { y: 'yes', f: 'force', c: 'config', h: 'help' },
  build: { f: 'format', o: 'output', y: 'yes', c: 'config', h: 'help' },
  help: { c: 'config', h: 'help' },
  doctor: { c: 'config', h: 'help' },
  setup: { c: 'config', h: 'help' },
  clean: { c: 'config', h: 'help' },
  tui: { c: 'config', h: 'help' },
};

const BOOLEAN_LONG = new Set(['color', 'no-color', 'verbose', 'help', 'yes', 'force', 'dry-run', 'no-setup', 'no-web-build', 'no-hooks', 'output', 'all']);

/** Parse command arguments (everything after the command name). */
export function parseCommandArgs(command, tokens) {
  const schema = SCHEMAS[command];
  if (!schema) throw new UsageError(`Unknown command "${command}".`);
  const flags = {};
  const positionals = [];
  let literal = false;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (literal) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      literal = true;
      continue;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      const rawName = eq === -1 ? token.slice(2) : token.slice(2, eq);
      const inline = eq === -1 ? undefined : token.slice(eq + 1);
      const type = schema[rawName];
      if (!type) {
        throw new UsageError(`Unknown option "--${rawName}" for "wonderwrap ${command}".`, {
          hint: 'Run "wonderwrap help" for available options.',
        });
      }
      if (type === 'boolean') {
        if (inline !== undefined) {
          if (!['true', 'false'].includes(inline.toLowerCase())) {
            throw new UsageError(`Option "--${rawName}" expects true or false when using "=".`);
          }
          flags[rawName] = inline.toLowerCase() === 'true';
        } else {
          flags[rawName] = true;
        }
      } else if (type === 'multi') {
        let value = inline;
        if (value === undefined) {
          value = tokens[i + 1];
          if (value === undefined || value.startsWith('-')) {
            throw new UsageError(`Option "--${rawName}" needs a value.`);
          }
          i += 1;
        }
        if (!flags[rawName]) flags[rawName] = [];
        flags[rawName].push(value);
      } else {
        let value = inline;
        if (value === undefined) {
          value = tokens[i + 1];
          if (value === undefined) throw new UsageError(`Option "--${rawName}" needs a value.`);
          i += 1;
        }
        flags[rawName] = value;
      }
      continue;
    }
    if (token.startsWith('-') && token.length > 1) {
      const short = token.slice(1);
      // Boolean short flags may be grouped (-yf); value flags take the rest or next token.
      for (let j = 0; j < short.length; j += 1) {
        const ch = short[j];
        const mapped = SHORT_ALIASES[command]?.[ch];
        if (!mapped) {
          throw new UsageError(`Unknown option "-${ch}" for "wonderwrap ${command}".`);
        }
        const type = schema[mapped];
        if (type === 'boolean') {
          flags[mapped] = true;
          if (mapped === 'help') flags.help = true;
          continue;
        }
        let value = short.slice(j + 1);
        if (!value) {
          value = tokens[i + 1];
          if (value === undefined) throw new UsageError(`Option "-${ch}" needs a value.`);
          i += 1;
        }
        if (type === 'multi') {
          if (!flags[mapped]) flags[mapped] = [];
          flags[mapped].push(value);
        } else {
          flags[mapped] = value;
        }
        break;
      }
      continue;
    }
    positionals.push(token);
  }

  if (flags.h) flags.help = true;
  if (flags['no-color']) flags.color = false;
  return { flags, positionals };
}

function validateFlags(command, flags, positionals) {
  if (command === 'init' && positionals.length > 1) {
    throw new UsageError('"wonderwrap init" accepts at most one directory argument.');
  }
  if (command === 'clean' && positionals.length > 0) {
    throw new UsageError('"wonderwrap clean" does not accept positional arguments.');
  }
}

/**
 * CLI entry point. Returns the process exit code; `bin/wonderwrap.js` applies it.
 */
export async function runCli(argv, io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const raw = Array.isArray(argv) ? [...argv] : [];
  let logger = createLogger({ stdout, stderr });
  let command = null;

  try {
    if (raw.length === 0) {
      logger.raw(generalHelp());
      return 0;
    }
    const first = raw[0];
    if (first === '--version' || first === '-V') {
      logger.raw(VERSION);
      return 0;
    }
    if (first === '--help' || first === '-h') {
      logger.raw(generalHelp());
      return 0;
    }
    if (first.startsWith('-')) {
      throw new UsageError(`Expected a command before "${first}".`, {
        hint: 'Run "wonderwrap --help" for usage.',
      });
    }
    command = COMMAND_ALIASES[first] || first;
    if (!COMMANDS.includes(command)) {
      throw new UsageError(`Unknown command "${command}".`, {
        hint: `Available commands: ${COMMANDS.join(', ')}. Run "wonderwrap --help" for usage.`,
      });
    }

    const tokens = raw.slice(1);
    if (command === 'help') {
      const name = tokens.find((token) => !token.startsWith('-')) || null;
      if (name) {
        const text = commandHelp(COMMAND_ALIASES[name] || name);
        if (!text) {
          throw new UsageError(`Unknown command "${name}".`, { hint: `Available commands: ${COMMANDS.join(', ')}.` });
        }
        logger.raw(text);
      } else {
        logger.raw(generalHelp());
      }
      return 0;
    }

    const { flags, positionals } = parseCommandArgs(command, tokens);
    if (flags.help) {
      logger.raw(commandHelp(command));
      return 0;
    }
    validateFlags(command, flags, positionals);
    logger = createLogger({
      stdout,
      stderr,
      verbose: Boolean(flags.verbose),
      color: flags.color === false ? false : undefined,
    });

    const cwd = flags.cwd ? path.resolve(process.cwd(), flags.cwd) : process.cwd();
    const common = { cwd, configPath: flags.config, logger };

    if (command === 'init') {
      logger.blank();
      logger.banner(`v${VERSION}`);
      await init({
        cwd,
        directory: positionals[0],
        name: flags.name,
        packageId: flags['package-id'],
        version: flags['app-version'],
        url: flags.url,
        dist: flags.dist,
        buildCommand: flags['build-command'],
        entry: flags.entry || flags['entry-file'] || flags.index || flags['index-file'],
        icon: flags.icon,
        splash: flags.splash,
        splashBackground: flags['splash-background'],
        themeBackground: flags['theme-background'],
        themePrimary: flags['theme-color'],
        force: Boolean(flags.force),
        yes: Boolean(flags.yes),
        logger,
        interactive: isInteractive(),
      });
      return 0;
    }

    if (command === 'build') {
      logger.blank();
      logger.banner(`v${VERSION}`);
      const formats = flags.format && flags.format.length ? flags.format.flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean) : undefined;
      const summary = await build({
        ...common,
        targets: positionals,
        formats,
        outputDir: flags.output,
        setup: flags['no-setup'] ? false : undefined,
        dryRun: Boolean(flags['dry-run']),
        skipWebBuild: Boolean(flags['no-web-build']),
        hooks: !flags['no-hooks'],
        env: process.env,
      });
      return summary.ok ? 0 : 1;
    }

    if (command === 'doctor') {
      const result = await doctor({ ...common, targets: positionals, env: process.env });
      return result.ok ? 0 : 1;
    }

    if (command === 'setup') {
      logger.blank();
      logger.banner(`v${VERSION}`);
      const result = await setup({ ...common, targets: positionals, env: process.env });
      return result.ok ? 0 : 1;
    }

    if (command === 'tui') {
      return await runTui({
        cwd,
        configPath: flags.config,
        input: io.stdin || process.stdin,
        output: stdout,
        env: io.env || process.env,
        color: flags.color === false ? false : undefined,
      });
    }

    if (command === 'clean') {
      await clean({ ...common, output: Boolean(flags.output), all: Boolean(flags.all) });
      return 0;
    }

    throw new UsageError(`Unknown command "${command}".`);
  } catch (error) {
    if (error instanceof CancelledError) {
      logger.info('Cancelled.');
      return 130;
    }
    if (error?.reported) return 1;
    logger.error(error?.message || String(error));
    if (error?.hint) {
      // Hints belong to the error report, so keep them on stderr.
      for (const line of String(error.hint).split('\n')) {
        stderr.write(`${logger.paint('\x1b[2m', `  ${line}`)}\n`);
      }
    }
    if (error instanceof UsageError) {
      stderr.write(`${logger.paint('\x1b[2m', '  Run "wonderwrap --help" for usage.')}\n`);
      return 2;
    }
    if (!(error instanceof WonderWrapError) && logger.verbose && error?.stack) logger.debug(error.stack);
    return 1;
  }
}
