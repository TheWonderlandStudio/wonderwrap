/**
 * Tiny terminal key decoder (no dependencies).
 *
 * Printable characters are returned as one-character strings (including " ").
 * Special keys are returned as names: up, down, left, right, home, end,
 * pageup, pagedown, delete, enter, escape, tab, shift-tab, backspace, ctrl-c.
 */

const TILDE_KEYS = {
  1: 'home',
  3: 'delete',
  4: 'end',
  5: 'pageup',
  6: 'pagedown',
  7: 'home',
  8: 'end',
};

const LETTER_KEYS = {
  A: 'up',
  B: 'down',
  C: 'right',
  D: 'left',
  H: 'home',
  F: 'end',
  Z: 'shift-tab',
};

function mapCsi(body, final) {
  if (LETTER_KEYS[final]) return LETTER_KEYS[final];
  if (final === '~') {
    const first = body.split(';')[0];
    return TILDE_KEYS[first] || null;
  }
  return null;
}

/** Decode an escape sequence at the start of `buffer`. Returns null when incomplete. */
function decodeEscape(buffer) {
  if (buffer.length === 1) return { pending: true };
  const next = buffer[1];
  if (next === '[') {
    for (let i = 2; i < buffer.length; i += 1) {
      const code = buffer.charCodeAt(i);
      if (code >= 0x40 && code <= 0x7e) {
        const body = buffer.slice(2, i);
        return { key: mapCsi(body, buffer[i]), length: i + 1 };
      }
      if (i > 24) return { key: null, length: i + 1 };
    }
    return { pending: true };
  }
  if (next === 'O') {
    if (buffer.length < 3) return { pending: true };
    return { key: LETTER_KEYS[buffer[2]] || null, length: 3 };
  }
  return { key: 'escape', length: 1 };
}

export class KeyDecoder {
  constructor() {
    this.buffer = '';
  }

  /** True while an escape sequence (or a lone Escape) is waiting for more input. */
  get pending() {
    return this.buffer.length > 0;
  }

  push(chunk) {
    this.buffer += String(chunk ?? '');
    return this.#drain();
  }

  /** Call after a short timeout so a lone Escape key is not lost. */
  flush() {
    if (!this.buffer) return [];
    if (this.buffer === '\x1b') {
      this.buffer = '';
      return ['escape'];
    }
    return this.#drain();
  }

  #drain() {
    const keys = [];
    while (this.buffer.length > 0) {
      const ch = this.buffer[0];
      if (ch === '\x1b') {
        const escape = decodeEscape(this.buffer);
        if (escape.pending) break;
        this.buffer = this.buffer.slice(escape.length);
        if (escape.key) keys.push(escape.key);
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        this.buffer = this.buffer.slice(1);
        keys.push('enter');
        continue;
      }
      if (ch === '\t') {
        this.buffer = this.buffer.slice(1);
        keys.push('tab');
        continue;
      }
      if (ch === '\x7f' || ch === '\b') {
        this.buffer = this.buffer.slice(1);
        keys.push('backspace');
        continue;
      }
      if (ch === '\x03') {
        this.buffer = this.buffer.slice(1);
        keys.push('ctrl-c');
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        // Ignore other control characters (bell, shift-tab variants, …).
        this.buffer = this.buffer.slice(1);
        continue;
      }
      const cp = this.buffer.codePointAt(0);
      const char = String.fromCodePoint(cp);
      this.buffer = this.buffer.slice(char.length);
      keys.push(char);
    }
    return keys;
  }
}
