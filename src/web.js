import fsp from 'node:fs/promises';
import path from 'node:path';
import { BuildError } from './errors.js';
import { createSilentLogger } from './logger.js';
import { runShell, tail } from './util/exec.js';
import { copyDir, dirSize, formatBytes, pathExists, writeFileEnsure } from './util/fs.js';

/**
 * Prepare web content once per build:
 * - URL mode: nothing to copy, the native shell loads the remote URL.
 * - dist mode: optionally run `web.buildCommand`, verify the build, then stage
 *   it in the work directory so drivers copy from one stable location.
 */
export async function prepareWeb({
  config,
  logger = createSilentLogger(),
  runBuild = true,
  shellRunner = runShell,
  env = process.env,
}) {
  if (config.web.mode === 'url') {
    return { mode: 'url', url: config.web.url, dir: null, bytes: 0 };
  }

  const dist = config.web.dist;
  if (config.web.buildCommand && runBuild) {
    logger.step(`Building web app (${config.web.buildCommand})`);
    let result;
    try {
      result = await shellRunner(config.web.buildCommand, { cwd: config.configDir, env });
    } catch (error) {
      throw new BuildError(`The web build command could not be started: ${error.message}`, {
        hint: 'Check "web.buildCommand" in your WonderWrap config.',
        cause: error,
      });
    }
    const logFile = path.join(config.workDir, 'logs', 'web-build.log');
    await writeFileEnsure(
      logFile,
      `# web.buildCommand: ${config.web.buildCommand}\n--- stdout ---\n${result.stdout || ''}\n--- stderr ---\n${result.stderr || ''}\n`,
    );
    if (!result.ok) {
      throw new BuildError(`The web build command failed with exit code ${result.code}.`, {
        hint: `${tail(`${result.stderr}\n${result.stdout}`, 20)}\n\nFull log: ${logFile}`.trim(),
      });
    }
  }

  let stat;
  try {
    stat = await fsp.stat(dist);
  } catch {
    throw new BuildError(`The web build directory does not exist: ${dist}`, {
      hint:
        'Build your web app first, check "web.dist" in your WonderWrap config, or add "web.buildCommand" so WonderWrap runs the build for you.',
    });
  }
  if (!stat.isDirectory()) {
    throw new BuildError(`"web.dist" must be a directory, but it points to a file: ${dist}`);
  }
  const entry =
    config.web.entry || config.web.index || config.web.entryFile || config.web.indexFile || config.web.entryPath || config.web.indexPath || config.web.main || 'index.html';
  const entryPath = path.isAbsolute(entry) ? entry : path.join(dist, entry);
  if (!(await pathExists(entryPath))) {
    throw new BuildError(`No entry HTML file was found: ${entryPath}`, {
      hint: 'Point "web.dist" at your production build output (for example Vite\'s "dist" or Next.js\'s "out"), or set "web.entry" to the HTML file to use.',
    });
  }

  const stagedDir = path.join(config.workDir, 'web');
  await copyDir(dist, stagedDir);
  const bytes = await dirSize(stagedDir);
  if (bytes > 250 * 1024 * 1024) {
    logger.warn(`The web build is large (${formatBytes(bytes)}). Installers will include all of it.`);
  }
  logger.debug(`Staged web build: ${formatBytes(bytes)} -> ${stagedDir}`);
  return { mode: 'dist', dist, dir: stagedDir, bytes };
}
