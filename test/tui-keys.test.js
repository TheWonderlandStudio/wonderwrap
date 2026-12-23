import assert from 'node:assert/strict';
import test from 'node:test';
import { KeyDecoder } from '../src/tui/keys.js';

test('decodes printable characters, space, unicode and simple control keys', () => {
  const decoder = new KeyDecoder();
  assert.deepEqual(decoder.push('a b→😀'), ['a', ' ', 'b', '→', '😀']);
  assert.equal(decoder.pending, false);
  assert.deepEqual(ab('\r'), ['enter']);
  assert.deepEqual(ab('\n'), ['enter']);
  assert.deepEqual(ab('\t'), ['tab']);
  assert.deepEqual(ab('\x7f'), ['backspace']);
  assert.deepEqual(ab('\b'), ['backspace']);
  assert.deepEqual(ab('\x03'), ['ctrl-c']);
  assert.deepEqual(ab('\x01\x07\x00'), [], 'other control characters are ignored');
});

function ab(input) {
  return new KeyDecoder().push(input);
}

test('decodes CSI arrow, navigation and tilde keys', () => {
  const sequences = {
    '\x1b[A': 'up',
    '\x1b[B': 'down',
    '\x1b[C': 'right',
    '\x1b[D': 'left',
    '\x1b[H': 'home',
    '\x1b[F': 'end',
    '\x1b[Z': 'shift-tab',
    '\x1b[1~': 'home',
    '\x1b[3~': 'delete',
    '\x1b[4~': 'end',
    '\x1b[5~': 'pageup',
    '\x1b[6~': 'pagedown',
    '\x1b[7~': 'home',
    '\x1b[8~': 'end',
    '\x1b[1;5A': 'up',
    '\x1b[5;2~': 'pageup',
    '\x1b[1;2B': 'down',
  };
  for (const [sequence, expected] of Object.entries(sequences)) {
    const decoder = new KeyDecoder();
    assert.deepEqual(decoder.push(sequence), [expected], `sequence ${JSON.stringify(sequence)}`);
    assert.equal(decoder.pending, false);
  }
});

test('decodes SS3 application-mode keys', () => {
  const keys = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end' };
  for (const [letter, expected] of Object.entries(keys)) {
    assert.deepEqual(ab(`\x1bO${letter}`), [expected]);
  }
  assert.deepEqual(ab('\x1bOx'), [], 'unknown SS3 keys are ignored');
});

test('sequences split across chunks are buffered until complete', () => {
  const decoder = new KeyDecoder();
  assert.deepEqual(decoder.push('\x1b'), []);
  assert.equal(decoder.pending, true);
  assert.deepEqual(decoder.push('['), []);
  assert.equal(decoder.pending, true);
  assert.deepEqual(decoder.push('A'), ['up']);
  assert.equal(decoder.pending, false);

  assert.deepEqual(decoder.push('\x1b[5'), []);
  assert.equal(decoder.pending, true);
  assert.deepEqual(decoder.push('~'), ['pageup']);
  assert.equal(decoder.pending, false);

  assert.deepEqual(decoder.push('\x1b'), []);
  assert.deepEqual(decoder.push('O'), []);
  assert.deepEqual(decoder.push('D'), ['left']);
  assert.equal(decoder.pending, false);

  assert.deepEqual(decoder.push('x\x1b[1;2'), ['x']);
  assert.equal(decoder.pending, true);
  assert.deepEqual(decoder.push('B\x1b[A'), ['down', 'up']);
  assert.equal(decoder.pending, false);
});

test('a lone Escape is emitted on flush after the timeout', () => {
  const decoder = new KeyDecoder();
  assert.deepEqual(decoder.push('\x1b'), []);
  assert.equal(decoder.pending, true);
  assert.deepEqual(decoder.flush(), ['escape']);
  assert.equal(decoder.pending, false);
  assert.deepEqual(decoder.flush(), [], 'flush with an empty buffer is a no-op');

  // Escape followed by a regular character in the same chunk is not a sequence.
  assert.deepEqual(decoder.push('\x1ba'), ['escape', 'a']);
  assert.equal(decoder.pending, false);
  assert.deepEqual(decoder.flush(), []);
});

test('unknown and bracketed sequences are swallowed without leaking characters', () => {
  const decoder = new KeyDecoder();
  assert.deepEqual(decoder.push('\x1b[200~'), [], 'bracketed paste start');
  assert.deepEqual(decoder.push('\x1b[201~'), [], 'bracketed paste end');
  assert.deepEqual(decoder.push('\x1b[99X'), [], 'unknown CSI final');
  assert.deepEqual(decoder.push('\x1b[<0;10;20M'), [], 'SGR mouse report');
  assert.deepEqual(decoder.push('\x1b[?25h'), [], 'private mode sequence');
  assert.equal(decoder.pending, false);
  assert.deepEqual(decoder.push('ab\x1b[99Xc'), ['a', 'b', 'c']);
});

test('multiple keys in one chunk keep their order', () => {
  const decoder = new KeyDecoder();
  assert.deepEqual(decoder.push('j\x1b[B k\x03'), ['j', 'down', ' ', 'k', 'ctrl-c']);
  assert.equal(decoder.pending, false);

  const shorter = new KeyDecoder();
  assert.deepEqual(shorter.push('j'), ['j'], 'duplicate helper check');
  assert.deepEqual(shorter.push('k'), ['k']);
});
