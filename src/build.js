import path from 'node:path';
import { TARGET_LABELS } from './constants.js';
import { expandTargets, loadConfig, resolveTargetFormats } from './config.js';
import { defaultRegistry } from './drivers/index.js';
import { runHint, writeBuildLog } from './drivers/shared.js';
import { BuildError, UnsupportedHostError, UsageError } from './errors.js';
import { createLogger } from './logger.js';
import { ToolchainService, toolLabel } from './toolchains.js';
import { runShell } from './util/exec.js';
import { formatBytes } from './util/fs.js';
import { prepareWeb } from './web.js';

const HOST_NAMES = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

export function hostName(platform = process.platform) {
  return HOST_NAMES[platform] || platform;
}

/** Default target when `wonderwrap build` is called without arguments. */
export function hostDefaultTarget(platform = process.platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  if (platform === 'linux') return 'linux';
  throw new UsageError(`No default build target for "${platform}". Specify one explicitly.`);
}

async function runHooks(hooks, phase, config, logger, env, shellRunner) {
  for (let index = 0; index < hooks.length; index += 1) {
    const command = hooks[index];
    logger.step(`Running ${phase} hook: ${command}`);
    let result;
    try {
      result = await shellRunner(command, { cwd: config.configDir, env });
    } catch (error) {
      throw new BuildError(`The ${phase} hook could not be started: ${error.message}`, {
        hint: `Hook: ${command}`,
        cause: error,
      });
    }
    const logFile = await writeBuildLog(config, `hook-${phase}-${index + 1}`, result, `# command: ${command}`);
    if (!result.ok) {
      throw new BuildError(`The ${phase} hook failed with exit code ${result.code}: ${command}`, {
        hint: runHint(result, logFile),
      });
    }
  }
}

function sumArtifactSizes(artifacts = []) {
  return artifacts.reduce((total, artifact) => total + (artifact.size || 0), 0);
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function printSummary(summary, config, logger) {
  logger.blank();
  logger.info(logger.paint('\x1b[1m', 'Build summary'));
  for (const entry of summary.targets) {
    if (entry.status === 'built') {
      const formats = entry.formats.join(', ');
      const size = formatBytes(sumArtifactSizes(entry.artifacts));
      const count = `${entry.artifacts.length} artifact${entry.artifacts.length === 1 ? '' : 's'}`;
      logger.info(`  ${logger.paint('\x1b[32m', '✔')} ${entry.label} · ${formats} · ${count} · ${size} · ${seconds(entry.durationMs)}`);
      for (const artifact of entry.artifacts) {
        logger.detail(`• ${artifact.name} (${formatBytes(artifact.size)})`);
      }
    } else if (entry.status === 'skipped') {
      logger.info(`  ${logger.paint('\x1b[33m', '▲')} ${entry.label} · skipped — ${entry.reason}`);
    } else if (entry.status === 'failed') {
      logger.info(`  ${logger.paint('\x1b[31m', '✖')} ${entry.label} · failed — ${entry.error.message}`);
    }
  }
  if (summary.artifacts.length > 0) {
    logger.blank();
    logger.info(`Output: ${config.outputDir}`);
  }
  logger.blank();
  const built = summary.targets.filter((entry) => entry.status === 'built').length;
  const skipped = summary.targets.filter((entry) => entry.status === 'skipped').length;
  const failed = summary.targets.filter((entry) => entry.status === 'failed').length;
  const parts = [`${built} built`];
  if (failed) parts.push(`${failed} failed`);
  if (skipped) parts.push(`${skipped} skipped`);
  logger.info(`Done in ${seconds(summary.durationMs)} · ${parts.join(' · ')}`);
}

/**
 * Build one or more targets. Returns a summary object; throws BuildError when
 * any requested runnable target fails (with `error.summary` attached).
 */
export async function build(options = {}) {
  const {
    cwd = process.cwd(),
    configPath,
    targets = [],
    formats,
    targetFormats,
    outputDir,
    setup,
    dryRun = false,
    skipWebBuild = false,
    hooks = true,
    logger = createLogger(),
    platform = process.platform,
    arch = process.arch,
    env = process.env,
    registry = defaultRegistry,
    toolchainFactory,
    shellRunner = runShell,
    onProgress,
  } = options;

  const notify = (event) => {
    if (typeof onProgress !== 'function') return;
    try {
      onProgress(event);
    } catch {
      // Progress callbacks are informational and must never break a build.
    }
  };

  const startedAt = Date.now();
  const loaded = await loadConfig({ cwd, configPath });
  let config = loaded.config;
  if (outputDir) config = { ...config, outputDir: path.resolve(cwd, outputDir) };

  const targetInputs = Array.isArray(targets) ? targets : targets === undefined || targets === null ? [] : [targets];
  const targetIds = expandTargets(targetInputs.length > 0 ? targetInputs : [hostDefaultTarget(platform)]);
  if (targetIds.length === 0) throw new UsageError('No build targets were specified.');
  if (formats !== undefined && formats !== null && targetIds.length > 1) {
    throw new UsageError('"--format" can only be used with a single build target.', {
      hint: 'Set platform formats in your WonderWrap config instead, for example android.formats: ["apk", "aab"].',
    });
  }
  let perTargetFormats = null;
  if (targetFormats !== undefined && targetFormats !== null) {
    if (typeof targetFormats !== 'object' || Array.isArray(targetFormats)) {
      throw new UsageError('"targetFormats" must be an object mapping target names to format lists, for example { android: ["apk", "aab"] }.');
    }
    perTargetFormats = {};
    for (const [key, value] of Object.entries(targetFormats)) {
      const ids = expandTargets([key]);
      if (ids.length !== 1) throw new UsageError(`"targetFormats" must map single targets to format lists (received "${key}").`);
      perTargetFormats[ids[0]] = value;
    }
  }

  const entries = targetIds.map((id) => {
    const driver = registry.get(id);
    if (!driver) throw new UsageError(`No driver is registered for target "${id}".`);
    const override = perTargetFormats && Object.hasOwn(perTargetFormats, id)
      ? perTargetFormats[id]
      : targetIds.length === 1
        ? formats
        : undefined;
    return {
      target: id,
      label: driver.label || TARGET_LABELS[id] || id,
      driver,
      formats: resolveTargetFormats(config, id, override),
      support: driver.support(platform),
    };
  });

  if (entries.length === 1 && !entries[0].support.supported) {
    throw new UnsupportedHostError(entries[0].support.reason, {
      hint: 'Run "wonderwrap build all" to build every target that this host supports.',
    });
  }

  const effectiveAutoSetup = setup === undefined || setup === null ? config.autoSetup : Boolean(setup);
  const createService = () =>
    toolchainFactory
      ? toolchainFactory({ platform, arch, env, logger, autoSetup: effectiveAutoSetup, dryRun })
      : new ToolchainService({ platform, arch, env, logger, autoSetup: effectiveAutoSetup, dryRun });

  const summary = {
    ok: true,
    dryRun,
    configPath: loaded.path,
    configDir: loaded.dir,
    outputDir: config.outputDir,
    targets: [],
    artifacts: [],
    skipped: [],
    failed: [],
    durationMs: 0,
  };

  notify({
    type: 'start',
    dryRun,
    configPath: loaded.path,
    configDir: loaded.dir,
    outputDir: config.outputDir,
    targets: entries.map((entry) => ({
      target: entry.target,
      label: entry.label,
      formats: entry.formats,
      supported: entry.support.supported,
      reason: entry.support.supported ? null : entry.support.reason,
    })),
  });

  if (dryRun) {
    const toolchains = createService();
    logger.blank();
    for (const entry of entries) {
      if (!entry.support.supported) {
        summary.targets.push({ target: entry.target, label: entry.label, formats: entry.formats, status: 'skipped', reason: entry.support.reason });
        summary.skipped.push({ target: entry.target, reason: entry.support.reason });
        logger.warn(`${entry.label}: skipped — ${entry.support.reason}`);
        notify({ type: 'target-skipped', target: entry.target, label: entry.label, reason: entry.support.reason });
        continue;
      }
      notify({ type: 'target-start', target: entry.target, label: entry.label, formats: entry.formats });
      logger.step(`${entry.label} · ${entry.formats.join(', ')}`);
      const tools = entry.driver.tools({ config, target: entry.target, formats: entry.formats }) || [];
      const toolResults = [];
      for (const tool of tools) {
        const info = await toolchains.check(tool.id, tool.options || {});
        const label = info.label || toolLabel(tool.id);
        if (info.ok) {
          logger.detail(`✔ ${label}${info.version ? ` ${info.version}` : ''} (${info.source || 'available'})`);
          toolResults.push({ id: tool.id, ok: true, version: info.version || null });
        } else {
          const action = effectiveAutoSetup ? 'would be installed automatically' : 'missing (auto-setup disabled)';
          logger.detail(`○ ${label} — ${action}`);
          toolResults.push({ id: tool.id, ok: false, version: null });
        }
      }
      const toolLabels = tools.map((tool) => tool.id);
      const outputs = ['apk', 'aab', 'ipa', 'exe', 'msi', 'dmg', 'appimage', 'deb', 'rpm'].filter((format) => entry.formats.includes(format));
      summary.targets.push({
        target: entry.target,
        label: entry.label,
        formats: entry.formats,
        status: 'planned',
        tools: toolResults,
        outputs,
        toolIds: toolLabels,
      });
      notify({
        type: 'target-done',
        target: entry.target,
        label: entry.label,
        formats: entry.formats,
        status: 'planned',
        tools: toolResults,
        outputs,
        durationMs: 0,
      });
    }
    summary.durationMs = Date.now() - startedAt;
    notify({ type: 'done', ok: true, dryRun: true, summary });
    logger.blank();
    logger.info('Dry run — no files were built and no tools were installed.');
    logger.info(`Output directory: ${config.outputDir}`);
    logger.blank();
    return summary;
  }

  if (hooks && config.hooks.beforeBuild.length > 0) {
    notify({ type: 'phase', phase: 'hooks', message: 'Running beforeBuild hooks' });
    await runHooks(config.hooks.beforeBuild, 'before-build', config, logger, env, shellRunner);
  }

  notify({ type: 'phase', phase: 'web', message: config.web.mode === 'dist' ? 'Preparing local web build' : `Using remote web app: ${config.web.url}` });
  if (config.web.mode === 'dist') {
    logger.step('Preparing local web build');
  } else {
    logger.step(`Using remote web app: ${config.web.url}`);
  }
  const web = await prepareWeb({ config, logger, runBuild: !skipWebBuild, shellRunner, env });
  if (web.mode === 'dist') {
    logger.debug(`Staged ${web.bytes} bytes of web assets`);
  }

  const toolchains = createService();

  for (const entry of entries) {
    if (!entry.support.supported) {
      logger.warn(`${entry.label}: skipped — ${entry.support.reason}`);
      summary.targets.push({ target: entry.target, label: entry.label, formats: entry.formats, status: 'skipped', reason: entry.support.reason });
      summary.skipped.push({ target: entry.target, reason: entry.support.reason });
      notify({ type: 'target-skipped', target: entry.target, label: entry.label, reason: entry.support.reason });
      continue;
    }
    logger.blank();
    logger.step(`Building ${entry.label} (${entry.formats.join(', ')})`);
    notify({ type: 'target-start', target: entry.target, label: entry.label, formats: entry.formats });
    const targetStarted = Date.now();
    try {
      const built = await entry.driver.build({
        config,
        target: entry.target,
        formats: entry.formats,
        web,
        toolchains,
        logger,
        platform,
        arch,
        env,
        options: { skipWebBuild, dryRun },
      });
      const artifacts = Array.isArray(built) ? built : [];
      const durationMs = Date.now() - targetStarted;
      summary.artifacts.push(...artifacts);
      summary.targets.push({
        target: entry.target,
        label: entry.label,
        formats: entry.formats,
        status: 'built',
        artifacts,
        durationMs,
      });
      notify({ type: 'target-done', target: entry.target, label: entry.label, formats: entry.formats, status: 'built', artifacts, durationMs });
      logger.success(`${entry.label}: built ${artifacts.length} artifact${artifacts.length === 1 ? '' : 's'}`);
    } catch (error) {
      summary.ok = false;
      const durationMs = Date.now() - targetStarted;
      const normalized = {
        message: error?.message || String(error),
        code: error?.code || 'BUILD_ERROR',
        hint: error?.hint || null,
      };
      summary.targets.push({
        target: entry.target,
        label: entry.label,
        formats: entry.formats,
        status: 'failed',
        error: normalized,
        durationMs,
      });
      summary.failed.push({ target: entry.target, error: normalized });
      notify({ type: 'target-failed', target: entry.target, label: entry.label, formats: entry.formats, error: normalized, durationMs });
      logger.error(`${entry.label} build failed: ${normalized.message}`);
      if (normalized.hint) {
        logger.detail(normalized.hint.split('\n').join('\n  '));
      }
      if (logger.verbose && error?.stack) logger.debug(error.stack);
    }
  }

  const builtAny = summary.targets.some((entry) => entry.status === 'built');
  if (!builtAny && summary.targets.every((entry) => entry.status === 'skipped')) {
    summary.ok = false;
    summary.targets.push({ target: 'host', label: 'Host', status: 'failed', error: { message: 'No selected target can be built on this host.' } });
    summary.failed.push({ target: 'host', error: { message: 'No selected target can be built on this host.' } });
  }

  if (summary.ok && hooks && config.hooks.afterBuild.length > 0) {
    try {
      await runHooks(config.hooks.afterBuild, 'after-build', config, logger, env, shellRunner);
    } catch (error) {
      summary.ok = false;
      const normalized = { message: error.message, code: error.code || 'HOOK_ERROR', hint: error.hint || null };
      summary.targets.push({ target: 'afterBuild', label: 'afterBuild hook', status: 'failed', error: normalized });
      summary.failed.push({ target: 'afterBuild', error: normalized });
      logger.error(`afterBuild hook failed: ${error.message}`);
      if (error.hint) logger.detail(error.hint.split('\n').join('\n  '));
    }
  }

  summary.durationMs = Date.now() - startedAt;
  if (summary.dryRun) return summary;

  if (summary.targets.some((entry) => entry.status === 'built' || entry.status === 'failed')) {
    printSummary(summary, config, logger);
  }

  notify({ type: 'done', ok: summary.ok, dryRun: false, summary });

  if (!summary.ok) {
    const failedLabels = summary.failed.map((entry) => entry.target).join(', ');
    const error = new BuildError(`Build failed for: ${failedLabels}`, { hint: 'See the output above for details.' });
    error.summary = summary;
    error.reported = true;
    throw error;
  }

  return summary;
}

export { printSummary };
