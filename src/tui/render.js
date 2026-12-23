import path from 'node:path';
import { VERSION } from '../constants.js';
import { formatBytes } from '../util/fs.js';
import { WIZARD_FIELDS, buildableTargetCount, formatsOf, selectedTargets } from './state.js';

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

const HOST_LABELS = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

const SPINNER = {
  unicode: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  ascii: ['|', '/', '-', '\\'],
};

const GLYPHS = {
  unicode: {
    ok: '✔',
    fail: '✖',
    warn: '▲',
    dot: '●',
    ring: '○',
    cursor: '❯',
    bullet: '•',
    left: '←',
    right: '→',
    up: '↑',
    down: '↓',
    hline: '─',
    inputCursor: '▌',
    ellipsis: '…',
    range: '–',
    dash: '—',
  },
  ascii: {
    ok: '+',
    fail: 'x',
    warn: '!',
    dot: '*',
    ring: 'o',
    cursor: '>',
    bullet: '-',
    left: '<',
    right: '>',
    up: '^',
    down: 'v',
    hline: '-',
    inputCursor: '_',
    ellipsis: '...',
    range: '-',
    dash: '--',
  },
};

export function stripAnsi(text) {
  return String(text ?? '').replace(ANSI_RE, '');
}

export function visibleLength(text) {
  return [...stripAnsi(text)].length;
}

/** Truncate a (possibly styled) string to a visible width, adding an ellipsis when cut. */
export function truncateAnsi(text, width, ellipsis = '…') {
  const source = String(text ?? '');
  if (width <= 0) return '';
  if (visibleLength(source) <= width) return source;
  if (width <= ellipsis.length) return [...ellipsis].slice(0, width).join('');
  const limit = width - [...ellipsis].length;
  let out = '';
  let count = 0;
  let index = 0;
  while (index < source.length) {
    if (source[index] === '\x1b') {
      const match = /^\x1b\[[0-9;?]*[ -/]*[@-~]/.exec(source.slice(index));
      if (match) {
        out += match[0];
        index += match[0].length;
        continue;
      }
    }
    const codePoint = source.codePointAt(index);
    const char = String.fromCodePoint(codePoint);
    if (count + 1 > limit) break;
    out += char;
    count += 1;
    index += char.length;
  }
  const reset = /\x1b\[/.test(source) ? '\x1b[0m' : '';
  return `${out}${reset}${ellipsis}`;
}

function padRight(text, width) {
  const length = visibleLength(text);
  return length >= width ? text : text + ' '.repeat(width - length);
}

function wrapPlain(text, width) {
  const max = Math.max(8, Number(width) || 8);
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) current = word;
    else if (current.length + 1 + word.length <= max) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

/**
 * Monochrome palette inspired by The Wonderland Studio site: pure black and
 * white, no hues. Emphasis comes from bold, underline and inverse "pills"
 * (white background, black text) instead of rainbow colours.
 */
function styler(color) {
  const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : String(text));
  return {
    bold: (text) => paint('1', text),
    dim: (text) => paint('2', text),
    underline: (text) => paint('4', text),
    inverse: (text) => paint('7', text),
    red: (text) => paint('1;7', text),
    green: (text) => paint('1', text),
    yellow: (text) => paint('4', text),
    blue: (text) => paint('4', text),
    magenta: (text) => paint('1', text),
    cyan: (text) => paint('1', text),
    gray: (text) => paint('2', text),
    brand: (text) => paint('1;7', text),
  };
}

function hostLabel(host) {
  return HOST_LABELS[host] || host;
}

export function formatDuration(ms) {
  const value = Math.max(0, Number(ms) || 0);
  if (value < 1000) return `${Math.round(value)}ms`;
  if (value < 60000) return `${(value / 1000).toFixed(1)}s`;
  const minutes = Math.floor(value / 60000);
  const seconds = Math.round((value % 60000) / 1000);
  return `${minutes}m ${seconds}s`;
}

function displayPath(cwd, target) {
  if (!target) return '';
  const resolved = path.resolve(cwd || '.', target);
  const rel = path.relative(cwd || '.', resolved);
  if (rel === '') return '.';
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
  return target;
}

function shortReason(reason) {
  if (!reason) return 'not available on this host';
  const match = /must run on ([^.]+)\./.exec(reason);
  return match ? `needs ${match[1]}` : reason;
}

/** Key caps and primary actions render as white pills, like the studio's buttons. */
function hot(st, text) {
  return st.brand(text);
}

function header(state, st, g, title, right = '') {
  const left = `${st.brand(' WONDERWRAP ')} ${st.dim(`v${state.version || VERSION}`)}  ${st.dim(g.bullet)}  ${title}`;
  // Keep one spare column so the runtime never truncates the right-hand status.
  const gap = Math.max(1, state.width - 1 - visibleLength(left) - visibleLength(right) - 1);
  const separator = st.dim(g.hline.repeat(Math.max(0, state.width - 1)));
  return [`${left}${' '.repeat(gap)}${right} `, separator];
}

function flashLine(flash, st, g) {
  const tone = flash.tone || 'info';
  if (tone === 'warn') return `  ${st.yellow(`${g.warn} ${flash.text}`)}`;
  if (tone === 'error') return `  ${st.red(`${g.fail} ${flash.text}`)}`;
  if (tone === 'success') return `  ${st.brand(`${g.ok} ${flash.text}`)}`;
  return `  ${st.dim(`${g.bullet} ${flash.text}`)}`;
}

/** Place body above the footer, push the footer to the bottom and keep the frame within the terminal. */
function compose(body, footer, state, st, g) {
  const height = Math.max(1, state.height);
  const flash = state.flash ? [flashLine(state.flash, st, g)] : [];
  const reserved = footer.length + flash.length;
  const maxBody = Math.max(0, height - reserved);
  let lines = body.slice(0, maxBody);
  while (lines.length + reserved < height) lines.push('');
  lines = [...lines, ...flash, ...footer];
  return lines.length > height ? lines.slice(0, height) : lines;
}

function footerBar(state, st, g, hints) {
  return [st.dim(g.hline.repeat(Math.max(0, state.width - 1))), ...hints];
}

function loadingScreen(state, st, g) {
  return [
    ...header(state, st, g, st.bold('Loading'), st.dim(hostLabel(state.host))),
    '',
    `  ${st.brand(SPINNER[state.ascii ? 'ascii' : 'unicode'][state.tick % 6])} ${st.dim('Loading project…')}`,
  ];
}

function renderDashboard(state, st, g) {
  const lines = header(state, st, g, st.bold('Dashboard'), st.dim(`${hostLabel(state.host)} ${g.bullet} Node ${state.nodeVersion}`));
  lines.push('');

  if (state.configError) {
    const error = state.configError;
    lines.push(`  ${st.red(`${g.fail} Could not load the project config`)}${error.path ? st.dim(` ${g.bullet} ${displayPath(state.cwd, error.path)}`) : ''}`);
    lines.push('');
    for (const line of wrapPlain(error.message, state.width - 6)) lines.push(`  ${st.red(line)}`);
    if (error.hint) {
      lines.push('');
      for (const line of String(error.hint).split('\n')) lines.push(`  ${st.dim(line)}`);
    }
    lines.push('');
    lines.push(`  ${st.dim('Fix the file, then press')} ${hot(st, 'r')} ${st.dim('to reload, or')} ${hot(st, 'q')} ${st.dim('to quit.')}`);
    const footer = footerBar(state, st, g, [`  ${hot(st, 'r')} Reload   ${hot(st, '?')} Help   ${hot(st, 'q')} Quit`]);
    return compose(lines, footer, state, st, g);
  }

  if (!state.project) {
    lines.push(`  ${st.bold('No WonderWrap project here yet')} ${st.dim(`${g.bullet} ${state.cwd}`)}`);
    lines.push('');
    lines.push(`  ${st.dim('Create a wonderwrap.config.mjs to wrap this web app as a native app for')}`);
    lines.push(`  ${st.dim('Android, iOS, Windows, macOS and Linux. Nothing leaves your machine.')}`);
    lines.push('');
    lines.push(`  ${st.bold('Press')} ${st.brand('n')} ${st.bold('to create a project')} ${st.dim(`${g.bullet} name, package ID, version and web URL.`)}`);
    lines.push('');
    lines.push(`  ${st.dim('Prefer flags? Run')} ${st.cyan('wonderwrap init')} ${st.dim('in your shell.')}`);
    const footer = footerBar(state, st, g, [
      `  ${hot(st, 'n')} New project   ${hot(st, 'r')} Reload   ${hot(st, '?')} Help   ${hot(st, 'q')} Quit`,
    ]);
    return compose(lines, footer, state, st, g);
  }

  const project = state.project;
  lines.push(`  ${st.bold(project.name)}  ${st.dim(g.bullet)}  ${st.dim(project.packageId)}  ${st.dim(g.bullet)}  ${st.inverse(` v${project.version} `)}`);
  const web = project.webMode === 'url'
    ? `${st.cyan(project.webUrl)} ${st.dim('(remote URL)')}`
    : `${st.cyan(displayPath(state.cwd, project.webDist))} ${st.dim(`(local dist${project.buildCommand ? ` ${g.bullet} build: ${project.buildCommand}` : ''})`)}`;
  lines.push(`  ${st.bold('Web     ')} ${web}`);
  lines.push(`  ${st.bold('Output  ')} ${displayPath(state.cwd, project.outputDir)}`);
  lines.push(`  ${st.bold('Config  ')} ${displayPath(state.cwd, project.configPath)}`);
  lines.push('');

  const targetRowsBudget = Math.max(1, state.height - lines.length - 4);
  const targets = state.targets;
  const windowStart = targets.length > targetRowsBudget
    ? Math.min(Math.max(0, state.cursor - Math.floor(targetRowsBudget / 2)), targets.length - targetRowsBudget)
    : 0;
  const visibleTargets = targets.slice(windowStart, windowStart + targetRowsBudget);
  const range = targets.length > targetRowsBudget
    ? ` ${st.dim(`(${windowStart + 1}${g.bullet}${windowStart + visibleTargets.length} of ${targets.length})`)}`
    : '';
  lines.push(`  ${st.bold('TARGETS')}${range}   ${st.dim(`${g.up}${g.down} move ${g.bullet} space toggle ${g.bullet} ${g.left}${g.right} formats`)}`);

  visibleTargets.forEach((target, offset) => {
    const index = windowStart + offset;
    const active = index === state.cursor;
    const cursor = active ? st.brand(g.cursor) : ' ';
    const box = !target.supported ? st.dim('[-]') : target.selected ? st.bold('[x]') : st.dim('[ ]');
    const label = padRight(target.label, 9);
    const formats = padRight(formatsOf(target).join(', '), 18);
    let detail;
    if (!target.supported) detail = st.dim(`[ unavailable ${g.bullet} ${shortReason(target.reason)} ]`);
    else if (target.selected) detail = st.brand(state.dryRun ? ' selected (dry run) ' : ' selected ');
    else detail = st.dim('[ not selected ]');
    const styledLabel = !target.supported ? st.dim(label) : active ? st.bold(label) : label;
    const styledFormats = !target.supported ? st.dim(formats) : active ? st.underline(formats) : formats;
    lines.push(`  ${cursor} ${box} ${styledLabel} ${styledFormats} ${detail}`);
  });

  lines.push('');
  const chosen = selectedTargets(state).length;
  const buildable = buildableTargetCount(state);
  const selectedText = chosen === 0 ? st.underline(`${chosen} of ${buildable}`) : `${chosen} of ${buildable}`;
  lines.push(
    `  ${st.dim('Selected')} ${selectedText} ${st.dim('buildable')}  ${st.dim(g.bullet)}  ${st.dim('Dry run')} ${state.dryRun ? st.brand('on') : 'off'}  ${st.dim(g.bullet)}  ${st.dim('Auto-setup')} ${state.autoSetup ? st.brand('on') : st.underline('off')}`,
  );
  if (state.dryRun) {
    lines.push(`  ${st.bold('Dry run is on')} ${st.dim('— builds only show the plan and tool status; nothing is built or installed.')}`);
  }

  const footer = footerBar(state, st, g, [
    `  ${st.brand('b Build')}   ${hot(st, 'd')} Doctor   ${hot(st, 's')} Setup   ${hot(st, 'x')} Clean   ${hot(st, '?')} Help   ${hot(st, 'q')} Quit`,
    `  ${st.dim('space/enter')} Toggle  ${st.dim(g.bullet)}  ${st.dim(`${g.left}/${g.right}`)} Formats  ${st.dim(g.bullet)}  ${st.dim('a')} All/none  ${st.dim(g.bullet)}  ${st.dim('t')} Dry run  ${st.dim(g.bullet)}  ${st.dim('u')} Auto-setup  ${st.dim(g.bullet)}  ${st.dim('r')} Reload  ${st.dim(g.bullet)}  ${st.dim('n')} New`,
  ]);
  return compose(lines, footer, state, st, g);
}

function buildTargetRow(target, state, st, g) {
  const formats = target.formats.join(', ');
  const icon = (symbol, color) => st[color](symbol);
  switch (target.status) {
    case 'running': {
      const frames = SPINNER[state.ascii ? 'ascii' : 'unicode'];
      const elapsed = target.startedAt ? state.now - target.startedAt : 0;
      const time = elapsed > 0 ? st.dim(` ${formatDuration(elapsed)}`) : '';
      return [`  ${st.brand(frames[state.tick % frames.length])} ${st.bold(padRight(target.label, 9))} ${st.brand(padRight(formats, 14))} ${st.bold('building…')}${time}`];
    }
    case 'built': {
      const total = target.artifacts.reduce((sum, artifact) => sum + (artifact.size || 0), 0);
      const count = `${target.artifacts.length} artifact${target.artifacts.length === 1 ? '' : 's'}`;
      const meta = [count, total > 0 ? formatBytes(total) : null, target.durationMs != null ? formatDuration(target.durationMs) : null].filter(Boolean).join(` ${g.bullet} `);
      const rows = [`  ${icon(g.ok, 'green')} ${st.bold(padRight(target.label, 9))} ${padRight(formats, 14)} ${st.brand('built')} ${st.dim(`${g.bullet} ${meta}`)}`];
      for (const artifact of target.artifacts) {
        rows.push(`      ${st.dim(`${g.bullet} ${artifact.name} (${formatBytes(artifact.size || 0)})`)}`);
      }
      return rows;
    }
    case 'planned': {
      const tools = target.tools || [];
      const ready = tools.filter((tool) => tool.ok).length;
      const missing = tools.length - ready;
      const toolText = tools.length === 0
        ? 'no tools required'
        : missing === 0
          ? `all ${tools.length} tools ready`
          : `${ready}/${tools.length} tools ready ${g.bullet} ${missing} would be installed`;
      const outputs = target.outputs && target.outputs.length > 0 ? ` ${g.bullet} outputs: ${target.outputs.join(', ')}` : '';
      return [`  ${icon(g.dot, 'cyan')} ${st.bold(padRight(target.label, 9))} ${padRight(formats, 14)} ${st.brand('plan ready')} ${st.dim(`${g.bullet} ${toolText}${outputs}`)}`];
    }
    case 'failed': {
      const rows = [`  ${icon(g.fail, 'red')} ${st.bold(padRight(target.label, 9))} ${padRight(formats, 14)} ${st.red('failed')}${target.durationMs != null ? st.dim(` ${g.bullet} ${formatDuration(target.durationMs)}`) : ''}`];
      const message = target.error?.message || 'Unknown error';
      for (const line of wrapPlain(message, Math.max(20, state.width - 8))) rows.push(`      ${st.red(line)}`);
      if (target.error?.hint) {
        for (const line of String(target.error.hint).split('\n')) rows.push(`      ${st.dim(line)}`);
      }
      return rows;
    }
    case 'skipped':
      return [`  ${icon(g.warn, 'yellow')} ${st.dim(padRight(target.label, 9))} ${st.dim(padRight(formats, 14))} ${st.yellow('skipped')} ${st.dim(`${g.bullet} ${target.reason || 'not supported on this host'}`)}`];
    default: {
      if (state.run.status === 'failed') {
        return [`  ${st.dim(`${g.ring} ${padRight(target.label, 9)} ${padRight(formats, 14)} not built`)}`];
      }
      return [`  ${st.dim(`${g.ring} ${padRight(target.label, 9)} ${padRight(formats, 14)} waiting`)}`];
    }
  }
}

function colorizeLog(line, st) {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('✖')) return st.red(line);
  if (trimmed.startsWith('▲')) return st.yellow(line);
  if (trimmed.startsWith('✔')) return st.green(line);
  if (trimmed.startsWith('›')) return st.cyan(line);
  if (trimmed.startsWith('[debug]')) return st.dim(line);
  return line;
}

function renderRunning(state, st, g) {
  const run = state.run;
  const height = Math.max(1, state.height);
  const frames = SPINNER[state.ascii ? 'ascii' : 'unicode'];
  const spinner = frames[state.tick % frames.length];
  const running = run.status === 'running';
  const elapsed = Math.max(0, state.now - run.startedAt);
  const status = running
    ? st.brand(`${spinner} running`)
    : run.status === 'done'
      ? st.brand(`${g.ok} done`)
      : st.red(`${g.fail} failed`);
  const title = running && run.kind === 'build' && run.stage
    ? `${st.bold(run.title)} ${st.dim(g.bullet)} ${st.brand(run.stage)}`
    : st.bold(run.title);
  const lines = header(state, st, g, title, `${st.dim(formatDuration(elapsed))} ${g.bullet} ${status}`);
  lines.push('');

  if (run.kind === 'build') {
    if (run.targets.length === 0) lines.push(`  ${st.dim('No build targets.')}`);
    for (const target of run.targets) lines.push(...buildTargetRow(target, state, st, g));
    if (run.error) {
      lines.push('');
      for (const line of wrapPlain(run.error.message || 'Build failed.', Math.max(20, state.width - 6))) {
        lines.push(`  ${st.red(`${g.fail} ${line}`)}`);
      }
      if (run.error.hint) {
        for (const line of String(run.error.hint).split('\n')) lines.push(`    ${st.dim(line)}`);
      }
    } else if (run.status === 'done' && run.summary) {
      lines.push('');
      if (run.summary.dryRun) {
        lines.push(`  ${st.brand('Dry run')} ${st.dim('— no files were built and no tools were installed.')}`);
      } else {
        const built = run.summary.targets.filter((entry) => entry.status === 'built').length;
        const failed = run.summary.targets.filter((entry) => entry.status === 'failed').length;
        const skipped = run.summary.targets.filter((entry) => entry.status === 'skipped').length;
        const parts = [`${built} built`];
        if (failed) parts.push(`${failed} failed`);
        if (skipped) parts.push(`${skipped} skipped`);
        lines.push(`  ${st.brand(`${g.ok} ${parts.join(` ${g.bullet} `)}`)} ${st.dim(`${g.bullet} ${formatDuration(run.summary.durationMs)} ${g.bullet} ${displayPath(state.cwd, run.summary.outputDir)}`)}`);
      }
    }
  } else {
    if (run.result?.message) {
      lines.push(`  ${run.result.ok ? st.brand(`${g.ok} ${run.result.message}`) : st.underline(`${g.warn} ${run.result.message}`)}`);
    }
    if (run.error) {
      for (const line of wrapPlain(run.error.message || 'Something went wrong.', Math.max(20, state.width - 6))) {
        lines.push(`  ${st.red(`${g.fail} ${line}`)}`);
      }
      if (run.error.hint) {
        for (const line of String(run.error.hint).split('\n')) lines.push(`    ${st.dim(line)}`);
      }
    }
    if (run.status === 'running' && lines.length > 2) {
      // Keep a single live status line above the logs for non-build actions.
      lines.splice(2, 0, `  ${st.brand(`${spinner} Working…`)}`);
    }
  }

  const footer = running
    ? footerBar(state, st, g, [
        `  ${hot(st, `${g.up}${g.down}`)} Scroll logs   ${hot(st, 'PgUp/PgDn')} Page   ${hot(st, 'End')} Follow   ${hot(st, 'Ctrl+C')} Quit TUI`,
      ])
    : footerBar(state, st, g, [
        `  ${hot(st, `${g.up}${g.down}`)} Scroll logs   ${hot(st, 'PgUp/PgDn')} Page   ${hot(st, 'End')} Follow   ${st.dim(g.bullet)}   ${st.brand('Enter/Esc Back to dashboard')}   ${st.dim(g.bullet)}   ${hot(st, 'q')} Quit`,
      ]);

  // Logs panel: fill whatever vertical space remains above the footer.
  const logs = run.logs;
  const panelSpace = height - lines.length - 1 - footer.length;
  if (panelSpace > 0) {
    const total = logs.length;
    const end = Math.max(0, total - run.scroll);
    const start = Math.max(0, end - panelSpace);
    if (total === 0) {
      lines.push(`  ${st.bold('Logs')}`);
      lines.push(`  ${st.dim('Waiting for output…')}`);
    } else {
      const range = `lines ${start + 1}${g.range}${end} of ${total}`;
      const info = run.scroll === 0 ? `${range} ${g.bullet} following` : `${range} ${g.bullet} scrolled up ${run.scroll} ${g.bullet} End to follow`;
      lines.push(`  ${st.bold('Logs')} ${st.dim(`${g.bullet} ${info}`)}`);
      for (const entry of logs.slice(start, end)) {
        lines.push(entry === '' ? '' : `  ${colorizeLog(entry, st)}`);
      }
    }
  }
  return [...lines, ...footer].slice(0, height);
}

function renderConfirm(state, st, g) {
  const confirm = state.confirm || {};
  const lines = header(state, st, g, st.bold(confirm.title || 'Confirm'), st.dim(hostLabel(state.host)));
  lines.push('');
  for (const line of wrapPlain(confirm.text || '', Math.max(20, state.width - 6))) lines.push(`  ${line}`);
  const footer = footerBar(state, st, g, [
    `  ${st.brand('y / Enter Yes, clean')}   ${st.dim(g.bullet)}   ${hot(st, 'n')} / ${hot(st, 'Esc')} No, go back`,
  ]);
  return compose(lines, footer, state, st, g);
}

function renderWizard(state, st, g) {
  const wizard = state.wizard || { field: 0, values: {}, error: null, hint: null };
  const lines = header(state, st, g, st.bold('New project'), st.dim(`${hostLabel(state.host)} ${g.bullet} creates wonderwrap.config.mjs`));
  lines.push('');
  lines.push(`  ${st.dim('Name the app and point WonderWrap at the web app to wrap. Nothing is uploaded.')}`);
  lines.push('');
  WIZARD_FIELDS.forEach((field, index) => {
    const active = index === wizard.field;
    const value = String(wizard.values[field.key] ?? '');
    const cursor = active ? st.brand(g.cursor) : ' ';
    const label = padRight(field.label, 13);
    const shown = value.length > 0 ? value : st.dim('(empty)');
    const input = active ? `${shown}${st.brand(g.inputCursor)}` : shown;
    lines.push(`  ${cursor} ${active ? st.brand(label) : st.dim(label)} ${input}`);
  });
  lines.push('');
  lines.push(`  ${st.dim('Enter a hosted URL (https://…). For a local build, edit web.dist in the config later.')}`);
  if (wizard.error) {
    lines.push('');
    for (const line of wrapPlain(`${g.fail} ${wizard.error}`, Math.max(20, state.width - 4))) lines.push(`  ${st.red(line)}`);
    if (wizard.hint) lines.push(`  ${st.dim(wizard.hint)}`);
  }
  const footer = footerBar(state, st, g, [
    `  ${hot(st, 'Tab')} / ${hot(st, `${g.up}${g.down}`)} Field   ${st.brand('Enter Create project')}   ${hot(st, 'Esc')} Cancel   ${st.dim(g.bullet)}   ${hot(st, 'Ctrl+C')} Quit`,
  ]);
  return compose(lines, footer, state, st, g);
}

function renderHelp(state, st, g) {
  const row = (key1, desc1, key2, desc2) => `    ${padRight(hot(st, key1), 15)}${padRight(desc1, 21)}${padRight(hot(st, key2), 11)}${desc2}`;
  const lines = header(state, st, g, st.bold('Help'), st.dim(`${hostLabel(state.host)} ${g.bullet} v${state.version || VERSION}`));
  lines.push('');
  lines.push(`  ${st.bold('DASHBOARD')}`);
  lines.push(row(`${g.up}${g.down} / j k`, 'Move target', 'a', 'Select all / none'));
  lines.push(row('Space / Enter', 'Toggle target', 't', 'Toggle dry run'));
  lines.push(row(`${g.left}${g.right} / h l`, 'Cycle formats', 'u', 'Toggle auto-setup'));
  lines.push(row('b', 'Build selected', 'x', 'Clean (asks first)'));
  lines.push(row('d', 'Doctor', 'r', 'Reload config'));
  lines.push(row('s', 'Setup toolchains', 'n', 'New project (no config)'));
  lines.push(row('?', 'Help', 'q', 'Quit'));
  lines.push('');
  lines.push(`  ${st.bold('RUN SCREEN')}`);
  lines.push(row(`${g.up}${g.down} / PgUp PgDn`, 'Scroll logs', 'End', 'Follow logs'));
  lines.push(row('Enter / Esc', 'Back when done', 'Ctrl+C', 'Quit immediately'));
  lines.push('');
  lines.push(`  ${st.bold('TIPS')}`);
  lines.push(`    ${st.dim(`${g.left}/${g.right} cycles formats: apk ${g.right} aab ${g.right} apk+aab, exe ${g.right} msi ${g.right} exe+msi.`)}`);
  lines.push(`    ${st.dim('Dry run shows what would be built and which tools are missing.')}`);
  lines.push(`    ${st.dim('Auto-setup installs missing tools into ~/.wonderwrap/toolchains.')}`);
  lines.push(`    ${st.dim('Nothing is uploaded; all output stays on this machine.')}`);
  lines.push(`    ${st.dim('A TheWonderlandStudio project')} ${st.dim(g.bullet)} ${st.underline('thewonderlandstudio.pages.dev')}`);
  const footer = footerBar(state, st, g, [
    `  ${hot(st, 'Esc')} / ${hot(st, '?')} / ${hot(st, 'Enter')} Close help`,
  ]);
  return compose(lines, footer, state, st, g);
}

/** Render the whole TUI frame as an array of (possibly ANSI-styled) lines. */
export function renderLines(state) {
  const st = styler(state.color !== false);
  const g = GLYPHS[state.ascii ? 'ascii' : 'unicode'];
  switch (state.screen) {
    case 'dashboard':
      return renderDashboard(state, st, g);
    case 'running':
      return state.run ? renderRunning(state, st, g) : renderDashboard(state, st, g);
    case 'wizard':
      return renderWizard(state, st, g);
    case 'confirm':
      return renderConfirm(state, st, g);
    case 'help':
      return renderHelp(state, st, g);
    default:
      return loadingScreen(state, st, g);
  }
}

export function renderText(state) {
  return renderLines(state).map(stripAnsi).join('\n');
}

export { wrapPlain };
