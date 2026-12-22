import readline from 'node:readline/promises';
import { CancelledError } from '../errors.js';

/**
 * Thin wrapper around node:readline/promises with defaults, validation and
 * abort handling. Only use when stdin/stdout are interactive TTYs.
 */
export function createPrompter({ input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input, output, terminal: true });
  let closed = false;

  const close = () => {
    if (!closed) {
      closed = true;
      rl.close();
    }
  };

  rl.on('SIGINT', () => {
    close();
    output.write('\n');
  });

  async function ask(question, { defaultValue = '', validate, transform } = {}) {
    const suffix = defaultValue !== '' && defaultValue !== undefined ? ` (${defaultValue})` : '';
    for (;;) {
      let answer;
      try {
        answer = await rl.question(`${question}${suffix}: `);
      } catch (error) {
        close();
        throw new CancelledError(error?.code === 'ABORT_ERR' ? 'Cancelled.' : undefined);
      }
      let value = answer.trim();
      if (value === '') value = defaultValue ?? '';
      if (transform) value = transform(value);
      if (validate) {
        const problem = validate(value);
        if (problem) {
          output.write(`  ${problem}\n`);
          continue;
        }
      }
      return value;
    }
  }

  async function confirm(question, { defaultValue = true } = {}) {
    const hint = defaultValue ? 'Y/n' : 'y/N';
    for (;;) {
      let answer;
      try {
        answer = await rl.question(`${question} (${hint}): `);
      } catch (error) {
        close();
        throw new CancelledError(error?.code === 'ABORT_ERR' ? 'Cancelled.' : undefined);
      }
      const value = answer.trim().toLowerCase();
      if (value === '') return defaultValue;
      if (['y', 'yes'].includes(value)) return true;
      if (['n', 'no'].includes(value)) return false;
      output.write('  Please answer yes or no.\n');
    }
  }

  return { ask, confirm, close };
}

export function isInteractive({ input = process.stdin, output = process.stdout } = {}) {
  return Boolean(input.isTTY && output.isTTY);
}
