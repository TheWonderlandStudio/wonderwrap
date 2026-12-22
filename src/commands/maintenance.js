import path from 'node:path';
import { hostName } from '../build.js';
import { expandTargets, loadConfig, normalizeConfig } from '../config.js';
import { defaultRegistry } from '../drivers/index.js';
import { createSilentLogger } from '../logger.js';
import { ToolchainService, toolLabel } from '../toolchains.js';
import { pathExists, remove } from '../util/fs.js';

function fallbackConfig(cwd) {
  return normalizeConfig(
    { name: 'WonderWrap App', packageId: 'com.example.wonderwrap', web: { url: 'https://example.com' } },
    { baseDir: cwd },
  );
}

function toolsFor(driver, config, target) {
  const formats = config[target]?.formats || [];
  return driver.tools({ config, target, formats }) || [];
}

/**
 * Inspect toolchains for every requested target (default: all targets).
 * Never modifies the machine.
 */
export async function doctor({
  cwd = process.cwd(),
  configPath,
  targets = [],
  logger = createSilentLogger(),
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  registry = defaultRegistry,
  serviceFactory,
} = {}) {
  const loaded = await loadConfig({ cwd, configPath, required: false });
  const config = loaded?.config || fallbackConfig(cwd);
  const targetIds = expandTargets(targets.length > 0 ? targets : ['all']);
  const service = serviceFactory
    ? serviceFactory({ platform, arch, env, logger, autoSetup: false })
    : new ToolchainService({ platform, arch, env, logger, autoSetup: false });

  logger.blank();
  logger.info(`WonderWrap doctor · ${hostName(platform)}/${arch} · Node ${process.version}`);
  logger.info(loaded ? `Config: ${loaded.path}` : 'Config: none found (run "wonderwrap init" to create one)');
  logger.blank();

  let missingCount = 0;
  let readyCount = 0;
  let incompatibleCount = 0;
  const results = [];

  for (const target of targetIds) {
    const driver = registry.get(target);
    if (!driver) {
      logger.error(`${target}: no driver registered`);
      continue;
    }
    const label = driver.label || target;
    const support = driver.support(platform);
    const formats = config[target]?.formats || [];
    if (!support.supported) {
      incompatibleCount += 1;
      results.push({ target, status: 'incompatible', reason: support.reason, tools: [] });
      logger.warn(`${label} · ${formats.join(', ')} — not buildable on this host`);
      logger.detail(support.reason);
      continue;
    }
    logger.info(`${label} · ${formats.join(', ')}`);
    const toolResults = [];
    let targetMissing = 0;
    for (const tool of toolsFor(driver, config, target)) {
      const info = await service.check(tool.id, tool.options || {});
      const toolName = info.label || toolLabel(tool.id);
      if (info.ok) {
        readyCount += 1;
        const detail = [info.version, info.source ? `(${info.source})` : info.skipped ? '(not needed on this host)' : '']
          .filter(Boolean)
          .join(' ');
        logger.detail(`✔ ${toolName}${detail ? ` — ${detail}` : ''}`);
        toolResults.push({ id: tool.id, ok: true, version: info.version || null });
      } else {
        missingCount += 1;
        targetMissing += 1;
        logger.detail(`✖ ${toolName}`);
        if (info.hint) logger.detail(`    ${String(info.hint).split('\n').join('\n    ')}`);
        toolResults.push({ id: tool.id, ok: false, version: null, hint: info.hint || null });
      }
    }
    results.push({ target, status: targetMissing > 0 ? 'missing' : 'ready', tools: toolResults });
    logger.blank();
  }

  const compatible = targetIds.length - incompatibleCount;
  logger.info(`Summary: ${readyCount} ready · ${missingCount} missing · ${incompatibleCount} incompatible target${incompatibleCount === 1 ? '' : 's'}`);
  if (missingCount > 0) {
    logger.info('Run "wonderwrap setup" (or simply "wonderwrap build <target>") to install missing tools automatically.');
  }
  logger.blank();
  return { ok: missingCount === 0, ready: readyCount, missing: missingCount, incompatible: incompatibleCount, compatible, results };
}

/**
 * Install every toolchain needed for the requested targets (default: all).
 */
export async function setup({
  cwd = process.cwd(),
  configPath,
  targets = [],
  logger = createSilentLogger(),
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  registry = defaultRegistry,
  serviceFactory,
} = {}) {
  const loaded = await loadConfig({ cwd, configPath, required: false });
  const config = loaded?.config || fallbackConfig(cwd);
  const targetIds = expandTargets(targets.length > 0 ? targets : ['all']);
  const service = serviceFactory
    ? serviceFactory({ platform, arch, env, logger, autoSetup: true })
    : new ToolchainService({ platform, arch, env, logger, autoSetup: true });

  const installed = [];
  const failed = [];
  const skippedTargets = [];
  const seen = new Set();

  for (const target of targetIds) {
    const driver = registry.get(target);
    if (!driver) continue;
    const label = driver.label || target;
    const support = driver.support(platform);
    if (!support.supported) {
      skippedTargets.push({ target, reason: support.reason });
      logger.warn(`${label}: skipped — ${support.reason}`);
      continue;
    }
    logger.blank();
    logger.info(`${label}`);
    for (const tool of toolsFor(driver, config, target)) {
      const key = `${tool.id}:${JSON.stringify(tool.options || {})}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const info = await service.ensure(tool.id, tool.options || {});
        installed.push({ id: tool.id, version: info.version || null });
      } catch (error) {
        failed.push({ id: tool.id, message: error.message, hint: error.hint || null });
        logger.error(`${error.message}`);
        if (error.hint) logger.detail(String(error.hint).split('\n').join('\n  '));
      }
    }
  }

  logger.blank();
  if (failed.length > 0) {
    logger.error(`Setup finished with ${failed.length} problem${failed.length === 1 ? '' : 's'}.`);
  } else {
    logger.success('All required toolchains are ready.');
  }
  return { ok: failed.length === 0, installed, failed, skippedTargets };
}

/**
 * Remove generated projects and staged web assets. Signing keys in
 * .wonderwrap/keys are preserved unless `all` is true.
 */
export async function clean({
  cwd = process.cwd(),
  configPath,
  output = false,
  all = false,
  logger = createSilentLogger(),
} = {}) {
  const loaded = await loadConfig({ cwd, configPath, required: false });
  const config = loaded?.config || null;
  const baseDir = loaded?.dir || path.resolve(cwd);
  const workDir = config?.workDir || path.join(baseDir, '.wonderwrap');

  const targets = all
    ? [workDir]
    : ['android', 'ios', 'desktop', 'web', 'logs'].map((name) => path.join(workDir, name));
  if (output && config) targets.push(config.outputDir);

  const removed = [];
  for (const target of targets) {
    if (await pathExists(target)) {
      await remove(target);
      removed.push(target);
    }
  }

  if (removed.length === 0) {
    logger.info('Nothing to clean.');
  } else {
    for (const target of removed) {
      const shown = path.relative(baseDir, target) || target;
      logger.success(`Removed ${shown}`);
    }
    if (!all) {
      logger.detail('Signing keys in .wonderwrap/keys/ were preserved. Use "wonderwrap clean --all" to remove them too.');
    }
    if (output && config) logger.detail(`Removed output directory: ${config.outputDir}`);
  }
  return { ok: true, removed, workDir };
}
