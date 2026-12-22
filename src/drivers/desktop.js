import fsp from 'node:fs/promises';
import path from 'node:path';
import { generateDesktopIcons } from '../assets.js';
import { BuildError } from '../errors.js';
import { createSilentLogger } from '../logger.js';
import { copyDir, emptyDir, ensureDir, remove, truncate, writeFileEnsure, writeJson } from '../util/fs.js';
import { runCommand } from '../util/exec.js';
import {
  findArtifactsByExtension,
  publishArtifact,
  runHint,
  supportFor,
  writeBuildLog,
} from './shared.js';

const BUNDLE_NAMES = {
  windows: { exe: 'nsis', msi: 'msi' },
  macos: { dmg: 'dmg' },
  linux: { appimage: 'appimage', deb: 'deb', rpm: 'rpm' },
};

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function escapeToml(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ')
    .replace(/\t/g, ' ');
}

export function desktopBundleTargets(target, formats) {
  return formats.map((format) => BUNDLE_NAMES[target][format]).filter(Boolean);
}

function createDesktopDriver(id, label, hosts) {
  return {
    id,
    label,
    support(platform) {
      return supportFor(hosts, platform, label);
    },
    tools({ config, formats }) {
      if (id === 'windows') {
        return [{ id: 'msvc' }, { id: 'rust' }, { id: 'tauri-cli' }];
      }
      if (id === 'linux') {
        return [{ id: 'linux-deps', options: { formats } }, { id: 'rust' }, { id: 'tauri-cli' }];
      }
      return [{ id: 'rust' }, { id: 'tauri-cli' }];
    },
    async build(ctx) {
      return buildDesktop(ctx);
    },
  };
}

export const windowsDriver = createDesktopDriver('windows', 'Windows', ['win32']);
export const macosDriver = createDesktopDriver('macos', 'macOS', ['darwin']);
export const linuxDriver = createDesktopDriver('linux', 'Linux', ['linux']);

/** Build the Tauri v2 configuration object for the current target. */
export function createTauriConfig(config, target, formats) {
  const remote = config.web.mode === 'url';
  const description = oneLine(config.description);
  const windows = {
    title: config.name,
    width: 1280,
    height: 800,
    minWidth: 360,
    minHeight: 480,
    resizable: true,
    center: true,
    backgroundColor: config.theme.background,
    url: remote ? config.web.url : 'index.html',
  };

  const bundle = {
    active: true,
    targets: desktopBundleTargets(target, formats),
    icon: [
      'icons/32x32.png',
      'icons/128x128.png',
      'icons/128x128@2x.png',
      'icons/icon.icns',
      'icons/icon.ico',
    ],
    category: 'Utility',
    publisher: truncate(config.author || 'TheWonderlandStudio', 80),
    shortDescription: truncate(description, 80),
    longDescription: truncate(description, 400),
    copyright: `Copyright © ${new Date().getFullYear()} ${config.author || config.name}`,
  };
  if (config.homepage) bundle.homepage = config.homepage;
  if (target === 'windows') {
    bundle.windows = {
      // A tiny bootstrapper keeps installers small; WebView2 is preinstalled on
      // Windows 11 and most Windows 10 machines and is fetched otherwise.
      webviewInstallMode: { type: 'downloadBootstrapper', silent: true },
      nsis: { compression: 'lzma', installMode: 'currentUser' },
    };
  }

  return {
    $schema: 'https://schema.tauri.app/config/2',
    productName: config.name,
    version: config.version,
    identifier: config.packageId,
    build: {
      frontendDist: '../web',
    },
    app: {
      windows: [windows],
      security: { csp: null },
    },
    bundle,
  };
}

/** Generate the compact Tauri desktop project (Rust shell + web assets + icons). */
export async function generateDesktopProject({ config, target, formats, web, logger = createSilentLogger() }) {
  void logger;
  const projectDir = path.join(config.workDir, 'desktop');
  const tauriDir = path.join(projectDir, 'src-tauri');
  const webDir = path.join(projectDir, 'web');
  const iconsDir = path.join(tauriDir, 'icons');
  const srcDir = path.join(tauriDir, 'src');

  await ensureDir(tauriDir);
  await emptyDir(srcDir);
  await emptyDir(webDir);
  await emptyDir(iconsDir);

  const local = web.mode === 'dist';
  if (local) {
    await copyDir(web.dir, webDir);
  } else {
    // Tauri still embeds frontendDist; the window itself is pointed at the remote URL.
    await writeFileEnsure(
      path.join(webDir, 'index.html'),
      '<!doctype html><html><head><meta charset="utf-8"><title>WonderWrap</title></head><body></body></html>\n',
    );
  }

  const description = oneLine(config.description);
  const authors = [oneLine(config.author || 'TheWonderlandStudio')];
  const cargoToml = `[package]
name = "wonderwrap-app"
version = "${escapeToml(config.version)}"
description = "${escapeToml(description)}"
authors = [${authors.map((author) => `"${escapeToml(author)}"`).join(', ')}]
edition = "2021"

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = [] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"

# Compact, fast release binaries.
[profile.release]
panic = "abort"
codegen-units = 1
lto = true
opt-level = "s"
strip = true
`;

  const mainRs = `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running WonderWrap application");
}
`;

  const capabilities = {
    $schema: '../gen/schemas/desktop-schema.json',
    identifier: 'default',
    description: 'Default capability for the main window',
    windows: ['main'],
    permissions: ['core:default'],
  };

  const tauriConfig = createTauriConfig(config, target, formats);

  await Promise.all([
    generateDesktopIcons(config, iconsDir),
    writeFileEnsure(path.join(tauriDir, 'Cargo.toml'), cargoToml),
    writeFileEnsure(path.join(tauriDir, 'build.rs'), 'fn main() {\n    tauri_build::build()\n}\n'),
    writeFileEnsure(path.join(srcDir, 'main.rs'), mainRs),
    writeFileEnsure(path.join(tauriDir, 'tauri.conf.json'), `${JSON.stringify(tauriConfig, null, 2)}\n`),
    writeJson(path.join(tauriDir, 'capabilities', 'default.json'), capabilities),
  ]);

  return { projectDir, tauriDir, webDir, iconsDir, config: tauriConfig };
}

/** Ensure host toolchains, run `tauri build`, and publish installers. */
export async function buildDesktop(ctx) {
  const { config, formats, logger, toolchains, target } = ctx;
  const runner = ctx.runner || runCommand;
  const web = ctx.web || { mode: config.web.mode, url: config.web.url, dir: path.join(config.workDir, 'web') };

  if (target === 'windows') await toolchains.ensure('msvc');
  if (target === 'linux') await toolchains.ensure('linux-deps', { formats });
  await toolchains.ensure('rust');
  const tauri = await toolchains.ensure('tauri-cli');

  const project = await generateDesktopProject({ config, target, formats, web, logger });
  const bundleRoot = path.join(project.tauriDir, 'target', 'release', 'bundle');
  const bundles = desktopBundleTargets(target, formats);
  for (const bundle of bundles) {
    await remove(path.join(bundleRoot, bundle));
  }

  logger.info(`  Compiling Tauri desktop shell (${bundles.join(', ')})...`);
  logger.detail('The first Rust build compiles dependencies and can take a few minutes.');
  const result = await runner(tauri.command, ['build'], {
    cwd: project.projectDir,
    env: toolchains.env,
    logger,
  });
  const logFile = await writeBuildLog(config, `desktop-${target}`, result);
  if (!result.ok) {
    throw new BuildError(`Desktop build failed (Tauri exited with code ${result.code}).`, {
      hint: runHint(result, logFile),
    });
  }

  const artifacts = [];
  for (const format of formats) {
    const bundle = BUNDLE_NAMES[target][format];
    const dir = path.join(bundleRoot, bundle);
    const candidates = await findArtifactsByExtension(dir, [`.${format}`]);
    const source = candidates[0];
    if (!source) {
      throw new BuildError(`Tauri finished, but no ${format} installer was found in ${dir}.`, {
        hint: `Inspect the build output in ${logFile}.`,
      });
    }
    artifacts.push(await publishArtifact(source, config, target, format, logger));
  }
  return artifacts;
}

/** Read built desktop artifacts from disk (used by tests/diagnostics). */
export async function listBundleFiles(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}
