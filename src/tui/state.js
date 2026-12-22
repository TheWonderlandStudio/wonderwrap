import path from 'node:path';
import { DEFAULT_FORMATS, TARGETS, TARGET_FORMATS, TARGET_LABELS } from '../constants.js';
import { defaultRegistry } from '../drivers/index.js';

export const MAX_LOG_LINES = 800;

export const WIZARD_FIELDS = [
  { key: 'name', label: 'App name', max: 80 },
  { key: 'packageId', label: 'Package ID', max: 120 },
  { key: 'version', label: 'Version', max: 32 },
  { key: 'url', label: 'Web URL', max: 300 },
];

const PACKAGE_ID_RE = /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/;
const VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

export function sameFormats(a = [], b = []) {
  return a.length === b.length && a.every((format) => b.includes(format));
}

function choose(items, size, start = 0, prefix = [], out = []) {
  if (prefix.length === size) {
    out.push([...prefix]);
    return out;
  }
  for (let i = start; i <= items.length - (size - prefix.length); i += 1) {
    prefix.push(items[i]);
    choose(items, size, i + 1, prefix, out);
    prefix.pop();
  }
  return out;
}

/** Every non-empty combination of a target's formats, singles first. */
export function formatPresets(targetId, configuredFormats = []) {
  const available = TARGET_FORMATS[targetId] || [];
  const presets = [];
  for (let size = 1; size <= available.length; size += 1) {
    presets.push(...choose(available, size));
  }
  const configured = available.filter((format) => (configuredFormats || []).includes(format));
  if (configured.length > 0 && !presets.some((preset) => sameFormats(preset, configured))) {
    presets.unshift(configured);
  }
  return presets;
}

export function hostSupport(targetId, host) {
  const driver = defaultRegistry.get(targetId);
  if (!driver || typeof driver.support !== 'function') return { supported: false, reason: 'No driver is available for this target.' };
  return driver.support(host);
}

function toSegment(value) {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!cleaned) return 'app';
  return /^[a-z]/.test(cleaned) ? cleaned : `app${cleaned}`;
}

/** Sensible starting values for the new-project wizard based on the folder name. */
export function suggestProject(cwd) {
  const base = path.basename(path.resolve(cwd || '.')) || 'my-app';
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  const name = (cleaned || 'My App').replace(/\b\w/g, (char) => char.toUpperCase()).slice(0, 80);
  return {
    name,
    packageId: `com.example.${toSegment(base)}`,
    version: '1.0.0',
    url: 'https://example.com',
  };
}

export function validateWizard(values = {}) {
  const name = String(values.name ?? '').trim();
  if (!name) return 'App name is required.';
  if (name.length > 80) return 'Use 80 characters or fewer for the app name.';
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return 'Avoid < > : " / \\ | ? * in the app name.';
  const packageId = String(values.packageId ?? '').trim();
  if (!PACKAGE_ID_RE.test(packageId)) return 'Use a package ID like com.example.myapp.';
  const version = String(values.version ?? '').trim();
  if (!VERSION_RE.test(version)) return 'Use a numeric version like 1.0.0.';
  const url = String(values.url ?? '').trim();
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return 'Enter a valid URL, for example https://app.example.com.';
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return 'Use an http:// or https:// URL.';
  if (parsed.username || parsed.password) return 'The URL must not include a username or password.';
  return null;
}

export function createInitialState(options = {}) {
  const {
    cwd = process.cwd(),
    host = process.platform,
    width = 80,
    height = 24,
    color = true,
    ascii = false,
    version = '',
    nodeVersion = process.version,
    now = Date.now(),
  } = options;
  return {
    screen: 'loading',
    cwd,
    host,
    width,
    height,
    color,
    ascii,
    version,
    nodeVersion,
    now,
    project: null,
    configError: null,
    targets: [],
    cursor: 0,
    dryRun: false,
    autoSetup: true,
    run: null,
    confirm: null,
    wizard: null,
    helpReturn: 'dashboard',
    flash: null,
    shouldQuit: false,
    quitCode: 0,
    tick: 0,
  };
}

export function projectFromLoaded(loaded) {
  const { config, path: configPath, dir } = loaded;
  return {
    configPath,
    configDir: dir,
    name: config.name,
    packageId: config.packageId,
    version: config.version,
    webMode: config.web.mode,
    webUrl: config.web.url || null,
    webDist: config.web.dist || null,
    buildCommand: config.web.buildCommand || null,
    outputDir: config.outputDir,
    autoSetup: config.autoSetup,
    hasCustomIcon: Boolean(config.icon),
    hasCustomSplash: Boolean(config.splash?.image),
  };
}

export function formatsOf(target) {
  return [...(target.presets[target.formatIndex] || [])];
}

export function selectedTargets(state) {
  return (state.targets || [])
    .filter((target) => target.supported && target.selected)
    .map((target) => ({ id: target.id, label: target.label, formats: formatsOf(target) }));
}

export function buildableTargetCount(state) {
  return (state.targets || []).filter((target) => target.supported).length;
}

function dashboardFromLoaded(state, loaded, flash = null) {
  const base = {
    ...state,
    screen: 'dashboard',
    run: null,
    confirm: null,
    wizard: null,
    helpReturn: 'dashboard',
    configError: null,
    flash,
    shouldQuit: false,
  };
  if (!loaded) {
    return { ...base, project: null, targets: [], cursor: 0, autoSetup: true, dryRun: false };
  }
  const project = projectFromLoaded(loaded);
  const targets = TARGETS.map((id) => {
    const configured = Array.isArray(loaded.config[id]?.formats) && loaded.config[id].formats.length > 0
      ? loaded.config[id].formats
      : DEFAULT_FORMATS[id];
    const presets = formatPresets(id, configured);
    let formatIndex = presets.findIndex((preset) => sameFormats(preset, configured));
    if (formatIndex === -1) formatIndex = 0;
    const support = hostSupport(id, state.host);
    return {
      id,
      label: TARGET_LABELS[id] || id,
      supported: Boolean(support.supported),
      reason: support.reason || null,
      selected: Boolean(support.supported),
      presets,
      formatIndex,
    };
  });
  const firstSupported = targets.findIndex((target) => target.supported);
  return {
    ...base,
    project,
    targets,
    cursor: firstSupported === -1 ? 0 : firstSupported,
    autoSetup: project.autoSetup,
    dryRun: false,
  };
}

function makeRun(kind, title, now, targets = []) {
  return {
    kind,
    title,
    startedAt: now,
    status: 'running',
    stage: null,
    targets,
    logs: [],
    scroll: 0,
    summary: null,
    result: null,
    error: null,
  };
}

function openWizard(state) {
  return {
    ...state,
    screen: 'wizard',
    flash: null,
    wizard: { field: 0, values: suggestProject(state.cwd), error: null, hint: null },
  };
}

function handleWizardKey(state, key, now) {
  const wizard = state.wizard;
  if (!wizard) return { state: { ...state, screen: 'dashboard' } };
  if (key === 'escape') return { state: { ...state, screen: 'dashboard', wizard: null } };
  const field = WIZARD_FIELDS[wizard.field];
  if (key === 'tab' || key === 'down') {
    return { state: { ...state, wizard: { ...wizard, field: (wizard.field + 1) % WIZARD_FIELDS.length, error: null, hint: null } } };
  }
  if (key === 'shift-tab' || key === 'up') {
    return { state: { ...state, wizard: { ...wizard, field: (wizard.field - 1 + WIZARD_FIELDS.length) % WIZARD_FIELDS.length, error: null, hint: null } } };
  }
  if (key === 'backspace') {
    const value = String(wizard.values[field.key] ?? '');
    if (!value) return { state };
    return { state: { ...state, wizard: { ...wizard, values: { ...wizard.values, [field.key]: value.slice(0, -1) }, error: null, hint: null } } };
  }
  if (key === 'enter') {
    const values = Object.fromEntries(Object.entries(wizard.values).map(([name, value]) => [name, String(value ?? '').trim()]));
    const error = validateWizard(values);
    if (error) return { state: { ...state, wizard: { ...wizard, error, hint: null } } };
    const run = makeRun('init', 'Creating project', now);
    return {
      state: { ...state, screen: 'running', run, wizard: { ...wizard, values, error: null, hint: null } },
      effect: { type: 'init', values },
    };
  }
  if (key.length === 1) {
    const value = String(wizard.values[field.key] ?? '');
    if (value.length >= (field.max || 200)) return { state };
    return { state: { ...state, wizard: { ...wizard, values: { ...wizard.values, [field.key]: value + key }, error: null, hint: null } } };
  }
  return { state };
}

function handleRunningKey(state, key, now) {
  const run = state.run;
  if (!run) return { state: { ...state, screen: 'dashboard' } };
  const scrollBy = (delta) => {
    if (!run.logs.length) return state;
    const max = Math.max(0, run.logs.length - 1);
    const scroll = Number.isFinite(delta) ? Math.min(max, Math.max(0, run.scroll + delta)) : max;
    if (scroll === run.scroll) return state;
    return { ...state, now, run: { ...run, scroll } };
  };
  if (key === 'up' || key === 'k') return { state: scrollBy(1) };
  if (key === 'down' || key === 'j') return { state: scrollBy(-1) };
  if (key === 'pageup') return { state: scrollBy(8) };
  if (key === 'pagedown') return { state: scrollBy(-8) };
  if (key === 'end') return { state: run.scroll === 0 ? state : { ...state, run: { ...run, scroll: 0 } } };
  if (key === 'home') return { state: scrollBy(Infinity) };
  if (run.status === 'running') return { state };
  if (key === 'q') {
    return { state: { ...state, shouldQuit: true, quitCode: 0 }, effect: { type: 'quit', code: 0 } };
  }
  if (['escape', 'enter', 'b'].includes(key)) {
    return { state: { ...state, screen: 'dashboard', run: null, now } };
  }
  return { state };
}

function handleDashboardKey(state, key, now) {
  const withFlash = (text, tone = 'warn') => ({ state: { ...state, flash: { text, tone, at: now } } });
  if (key === 'q') {
    return { state: { ...state, shouldQuit: true, quitCode: 0 }, effect: { type: 'quit', code: 0 } };
  }
  if (key === '?') {
    return { state: { ...state, screen: 'help', helpReturn: 'dashboard', flash: null } };
  }
  if (key === 'r') {
    return { state: { ...state, flash: null }, effect: { type: 'reload' } };
  }
  if (state.configError) return { state };
  if (!state.project) {
    if (key === 'n') return { state: openWizard(state) };
    if (['b', 'd', 's', 'x', 't', 'u'].includes(key)) {
      return withFlash('No project here yet — press n to create one.', 'info');
    }
    return { state };
  }

  const targets = state.targets;
  const current = targets[state.cursor];
  const base = state.flash ? { ...state, flash: null } : state;
  const moveCursor = (delta) => {
    if (!targets.length) return base;
    const cursor = Math.min(targets.length - 1, Math.max(0, state.cursor + delta));
    if (cursor === state.cursor) return base;
    return { ...base, cursor };
  };
  const selected = () => targets.filter((target) => target.supported && target.selected);

  switch (key) {
    case 'up':
    case 'k':
      return { state: moveCursor(-1) };
    case 'down':
    case 'j':
      return { state: moveCursor(1) };
    case ' ':
    case 'enter': {
      if (!current) return { state: base };
      if (!current.supported) {
        return withFlash(`${current.label} can't be built on this host — ${current.reason || 'unsupported platform'}`, 'warn');
      }
      const next = targets.map((target, index) => (index === state.cursor ? { ...target, selected: !target.selected } : target));
      return { state: { ...base, targets: next } };
    }
    case 'left':
    case 'h':
    case 'right':
    case 'l': {
      if (!current) return { state: base };
      if (!current.supported) return withFlash(`${current.label} can't be built on this host.`, 'warn');
      if (current.presets.length <= 1) return { state: base };
      const delta = key === 'left' || key === 'h' ? -1 : 1;
      const formatIndex = (current.formatIndex + delta + current.presets.length) % current.presets.length;
      const next = targets.map((target, index) => (index === state.cursor ? { ...target, formatIndex } : target));
      return { state: { ...base, targets: next } };
    }
    case 'a': {
      const supported = targets.filter((target) => target.supported);
      if (supported.length === 0) return { state: base };
      const allSelected = supported.every((target) => target.selected);
      const next = targets.map((target) => (target.supported ? { ...target, selected: !allSelected } : target));
      return { state: { ...base, targets: next } };
    }
    case 't':
      return { state: { ...base, dryRun: !base.dryRun } };
    case 'u':
      return { state: { ...base, autoSetup: !base.autoSetup } };
    case 'n':
      return withFlash('A project already exists here. Edit wonderwrap.config.mjs, or run "wonderwrap init --force" to replace it.', 'info');
    case 'x':
      return {
        state: {
          ...base,
          screen: 'confirm',
          confirm: {
            action: 'clean',
            title: 'Clean generated files?',
            text: 'Removes the .wonderwrap work directory (generated native projects, staged assets and logs). Signing keys in .wonderwrap/keys/ are kept.',
          },
        },
      };
    case 'b': {
      const chosen = selected();
      if (chosen.length === 0) return withFlash('No targets selected — highlight a target and press space.', 'warn');
      const runTargets = chosen.map((target) => ({
        id: target.id,
        label: target.label,
        formats: formatsOf(target),
        status: 'pending',
        durationMs: null,
        artifacts: [],
        error: null,
      }));
      const run = makeRun('build', state.dryRun ? 'Previewing build plan' : 'Building', now, runTargets);
      return {
        state: { ...base, screen: 'running', run },
        effect: {
          type: 'build',
          targets: chosen.map((target) => target.id),
          targetFormats: Object.fromEntries(chosen.map((target) => [target.id, formatsOf(target)])),
          dryRun: state.dryRun,
          setup: state.autoSetup ? undefined : false,
        },
      };
    }
    case 'd': {
      const ids = selected().map((target) => target.id);
      return {
        state: { ...base, screen: 'running', run: makeRun('doctor', 'Checking toolchains', now) },
        effect: { type: 'doctor', targets: ids },
      };
    }
    case 's': {
      const ids = selected().map((target) => target.id);
      return {
        state: { ...base, screen: 'running', run: makeRun('setup', 'Installing missing toolchains', now) },
        effect: { type: 'setup', targets: ids },
      };
    }
    default:
      return { state };
  }
}

export function reduceKey(state, key, meta = {}) {
  const now = meta.now ?? state.now;
  const base = now === state.now ? state : { ...state, now };
  if (key === 'ctrl-c') {
    return {
      state: { ...base, shouldQuit: true, quitCode: 130 },
      effect: { type: 'quit', code: 130 },
    };
  }
  if (state.screen === 'help') {
    if (['escape', '?', 'enter', 'q'].includes(key)) {
      return { state: { ...base, screen: state.helpReturn || 'dashboard', helpReturn: 'dashboard' }, effect: null };
    }
    return { state: base, effect: null };
  }
  if (state.screen === 'confirm') {
    if (key === 'y' || key === 'Y' || key === 'enter') {
      if (state.confirm?.action === 'clean') {
        const run = makeRun('clean', 'Cleaning generated files', now);
        return { state: { ...base, screen: 'running', confirm: null, run }, effect: { type: 'clean' } };
      }
    }
    if (['n', 'N', 'escape', 'q'].includes(key)) {
      return { state: { ...base, screen: 'dashboard', confirm: null }, effect: null };
    }
    return { state: base, effect: null };
  }
  let result = { state: base, effect: null };
  if (state.screen === 'wizard') result = handleWizardKey(base, key, now);
  else if (state.screen === 'running') result = handleRunningKey(base, key, now);
  else if (state.screen === 'dashboard') result = handleDashboardKey(base, key, now);
  return { state: result.state, effect: result.effect || null };
}

function applyProgress(state, event, now) {
  const run = state.run;
  if (!run) return state;
  const currentTarget = run.targets.find((target) => target.id === event.target);
  const updateTarget = (id, patch) => run.targets.map((target) => (target.id === id ? { ...target, ...patch } : target));
  switch (event.type) {
    case 'start': {
      if (run.targets.length === 0 && Array.isArray(event.targets)) {
        const targets = event.targets.map((target) => ({
          id: target.target,
          label: target.label,
          formats: target.formats || [],
          status: target.supported === false ? 'skipped' : 'pending',
          reason: target.supported === false ? target.reason || null : null,
          durationMs: null,
          artifacts: [],
          error: null,
        }));
        return { ...state, now, run: { ...run, targets } };
      }
      return { ...state, now };
    }
    case 'phase':
      return { ...state, now, run: { ...run, stage: event.message || run.stage } };
    case 'target-start':
      return {
        ...state,
        now,
        run: {
          ...run,
          stage: event.label || event.target,
          targets: updateTarget(event.target, {
            status: 'running',
            formats: event.formats || currentTarget?.formats || [],
            startedAt: now,
          }),
        },
      };
    case 'target-done': {
      const status = event.status === 'planned' ? 'planned' : 'built';
      return {
        ...state,
        now,
        run: {
          ...run,
          targets: updateTarget(event.target, {
            status,
            formats: event.formats || currentTarget?.formats || [],
            artifacts: event.artifacts || [],
            tools: event.tools || null,
            outputs: event.outputs || null,
            durationMs: event.durationMs ?? null,
          }),
        },
      };
    }
    case 'target-skipped':
      return {
        ...state,
        now,
        run: { ...run, targets: updateTarget(event.target, { status: 'skipped', reason: event.reason || null }) },
      };
    case 'target-failed':
      return {
        ...state,
        now,
        run: {
          ...run,
          targets: updateTarget(event.target, {
            status: 'failed',
            error: event.error || null,
            durationMs: event.durationMs ?? null,
          }),
        },
      };
    default:
      return { ...state, now };
  }
}

export function reduceEvent(state, event, meta = {}) {
  const now = meta.now ?? event?.now ?? state.now;
  switch (event?.type) {
    case 'config-loaded':
      return dashboardFromLoaded({ ...state, now }, event.loaded || null, event.flash || null);
    case 'config-error':
      return {
        ...state,
        now,
        screen: 'dashboard',
        run: null,
        confirm: null,
        wizard: null,
        configError: {
          message: event.message || 'Could not load the WonderWrap config.',
          hint: event.hint || null,
          path: event.path || null,
        },
        flash: event.flash || null,
      };
    case 'tick':
      if (!state.run || state.run.status !== 'running') return state;
      return { ...state, now, tick: state.tick + 1 };
    case 'resize': {
      const width = Math.max(1, Number(event.width) || state.width);
      const height = Math.max(1, Number(event.height) || state.height);
      if (width === state.width && height === state.height) return state;
      return { ...state, width, height };
    }
    case 'flash':
      return { ...state, flash: event.text ? { text: event.text, tone: event.tone || 'info', at: now } : null };
    case 'log': {
      if (!state.run) return state;
      const incoming = Array.isArray(event.lines) ? event.lines : [event.text ?? ''];
      const logs = [...state.run.logs, ...incoming.map((line) => String(line))];
      const capped = logs.length > MAX_LOG_LINES ? logs.slice(logs.length - MAX_LOG_LINES) : logs;
      return { ...state, now, run: { ...state.run, logs: capped } };
    }
    case 'progress':
      return applyProgress(state, event.event || {}, now);
    case 'run-done': {
      const run = state.run;
      if (!run) return state;
      let targets = run.targets;
      if (Array.isArray(event.summary?.targets)) {
        targets = run.targets.map((target) => {
          const final = event.summary.targets.find((entry) => entry.target === target.id);
          if (!final) return target;
          if (final.status === 'built') {
            return {
              ...target,
              status: 'built',
              formats: final.formats || target.formats,
              artifacts: final.artifacts || target.artifacts,
              durationMs: final.durationMs ?? target.durationMs,
            };
          }
          if (final.status === 'failed') {
            return {
              ...target,
              status: 'failed',
              error: final.error || target.error,
              durationMs: final.durationMs ?? target.durationMs,
            };
          }
          if (final.status === 'skipped') return { ...target, status: 'skipped', reason: final.reason || target.reason };
          if (final.status === 'planned') {
            return {
              ...target,
              status: 'planned',
              tools: final.tools || target.tools || null,
              outputs: final.outputs || target.outputs || null,
            };
          }
          return target;
        });
      }
      return {
        ...state,
        now,
        tick: state.tick + 1,
        run: {
          ...run,
          status: event.ok ? 'done' : 'failed',
          targets,
          summary: event.summary ?? null,
          result: event.result ?? null,
          error: event.error ?? run.error ?? null,
        },
      };
    }
    case 'init-done':
      return dashboardFromLoaded({ ...state, now }, event.loaded || null, event.flash || null);
    case 'init-error':
      return {
        ...state,
        now,
        screen: state.wizard ? 'wizard' : 'dashboard',
        run: null,
        wizard: state.wizard ? { ...state.wizard, error: event.message || 'Could not create the config.', hint: event.hint || null } : null,
        flash: state.wizard ? null : { text: event.message || 'Could not create the config.', tone: 'error', at: now },
      };
    default:
      return state;
  }
}

/** Label shown for a run (also reused in tests). */
export function runTitle(run) {
  if (!run) return '';
  return run.title || run.kind;
}
