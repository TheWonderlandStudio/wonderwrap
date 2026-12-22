const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
};

function supportsColor(stream) {
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream?.isTTY);
}

/**
 * Small dependency-free logger with consistent symbols and optional colour.
 */
export function createLogger({
  verbose = false,
  quiet = false,
  color,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const useColor = color ?? supportsColor(stdout);
  const paint = (code, text) => (useColor ? `${code}${text}${ANSI.reset}` : String(text));

  const write = (stream, line = '') => stream.write(`${line}\n`);

  return {
    verbose,
    quiet,
    useColor,
    paint,
    info(message = '') {
      if (!quiet) write(stdout, message);
    },
    raw(message = '') {
      write(stdout, message);
    },
    step(message) {
      if (!quiet) write(stdout, `${paint(ANSI.cyan, '›')} ${paint(ANSI.bold, message)}`);
    },
    success(message) {
      if (!quiet) write(stdout, `${paint(ANSI.green, '✔')} ${message}`);
    },
    warn(message) {
      write(stderr, `${paint(ANSI.yellow, '▲')} ${message}`);
    },
    error(message) {
      write(stderr, `${paint(ANSI.red, '✖')} ${message}`);
    },
    detail(message) {
      if (!quiet) write(stdout, `${paint(ANSI.dim, `  ${message}`)}`);
    },
    debug(message) {
      if (verbose && !quiet) write(stderr, `${paint(ANSI.gray, `[debug] ${message}`)}`);
    },
    blank() {
      if (!quiet) write(stdout, '');
    },
    banner(subtitle = '') {
      if (quiet) return;
      const title = paint(`${ANSI.bold}${ANSI.magenta}`, 'WonderWrap');
      write(stdout, `${title}${subtitle ? ` ${paint(ANSI.dim, subtitle)}` : ''}`);
    },
  };
}

/** Create a logger that discards all output. Useful in tests and library use. */
export function createSilentLogger() {
  const noop = () => {};
  return {
    verbose: false,
    quiet: true,
    useColor: false,
    paint: (_code, text) => String(text),
    info: noop,
    raw: noop,
    step: noop,
    success: noop,
    warn: noop,
    error: noop,
    detail: noop,
    debug: noop,
    blank: noop,
    banner: noop,
  };
}
