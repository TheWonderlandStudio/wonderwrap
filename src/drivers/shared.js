import fsp from 'node:fs/promises';
import path from 'node:path';
import { FORMAT_EXTENSIONS } from '../constants.js';
import { BuildError } from '../errors.js';
import { ensureDir, slugify, writeFileEnsure } from '../util/fs.js';

/** Normalised host guard used by every driver. */
export function supportFor(hosts, platform, label) {
  if (hosts.includes(platform)) return { supported: true };
  const hostNames = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
  const needs = hosts.map((h) => hostNames[h] || h).join(' or ');
  return {
    supported: false,
    reason: `${label} builds must run on ${needs}. Current host: ${hostNames[platform] || platform}.`,
  };
}

const ARTIFACT_SUFFIX = {
  exe: '-setup',
};

/** Final, user-facing artifact name in the output directory. */
export function artifactName(config, format) {
  const ext = FORMAT_EXTENSIONS[format];
  if (!ext) throw new Error(`No artifact extension registered for format "${format}".`);
  const slug = slugify(config.name, 'app');
  const suffix = ARTIFACT_SUFFIX[format] || '';
  return `${slug}-${config.version}${suffix}${ext}`;
}

/** Copy a freshly built file into the configured output directory. */
export async function publishArtifact(source, config, target, format, logger) {
  let stat;
  try {
    stat = await fsp.stat(source);
  } catch {
    throw new BuildError(`The ${format} artifact was not produced at ${source}.`, {
      hint: 'Check the build log above for the native toolchain error.',
    });
  }
  if (!stat.isFile() || stat.size === 0) {
    throw new BuildError(`The ${format} artifact is empty or invalid: ${source}`);
  }
  await ensureDir(config.outputDir);
  const name = artifactName(config, format);
  const destination = path.join(config.outputDir, name);
  await fsp.copyFile(source, destination);
  logger?.debug(`Published ${destination}`);
  return { target, format, name, path: destination, size: stat.size };
}

/** Persist captured native build output for troubleshooting. */
export async function writeBuildLog(config, name, result, extra = '') {
  const logDir = path.join(config.workDir, 'logs');
  const file = path.join(logDir, `${name}.log`);
  const body = [
    `# WonderWrap build log: ${name}`,
    `# ${new Date().toISOString()}`,
    extra,
    '--- stdout ---',
    result?.stdout || '',
    '--- stderr ---',
    result?.stderr || '',
    '',
  ].join('\n');
  await writeFileEnsure(file, body);
  return file;
}

/** Find files with one of the given extensions below a directory. */
export async function findArtifactsByExtension(dir, extensions) {
  const wanted = extensions.map((ext) => ext.toLowerCase());
  const found = [];
  async function walk(current) {
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (wanted.some((ext) => entry.name.toLowerCase().endsWith(ext))) found.push(full);
    }
  }
  await walk(dir);
  return found.sort();
}

export function runHint(result, logFile) {
  const output = `${result?.stderr || ''}\n${result?.stdout || ''}`.trim();
  const lines = output.split(/\r?\n/).slice(-25).join('\n');
  return `${lines ? `${lines}\n\n` : ''}Full log: ${logFile}`;
}
