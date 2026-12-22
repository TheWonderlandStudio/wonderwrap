/**
 * WonderWrap programmatic API.
 *
 *   import { defineConfig, build } from 'wonderwrap';
 *
 *   export default defineConfig({
 *     name: 'My App',
 *     packageId: 'com.example.myapp',
 *     web: { url: 'https://app.example.com' },
 *   });
 */
export { build, hostDefaultTarget, hostName } from './build.js';
export { clean, doctor, setup } from './commands/maintenance.js';
export { init, renderConfigSource } from './commands/init.js';
export {
  CONFIG_FILENAMES,
  DEFAULT_FORMATS,
  FORMAT_ALIASES,
  FORMAT_EXTENSIONS,
  PACKAGE_NAME,
  TARGETS,
  TARGET_ALIASES,
  TARGET_FORMATS,
  TARGET_LABELS,
  TOOL_VERSIONS,
  VERSION,
} from './constants.js';
export {
  defineConfig,
  expandTargets,
  loadConfig,
  normalizeConfig,
  normalizeFormats,
  resolveConfigPath,
  resolveTargetFormats,
} from './config.js';
export { defaultRegistry, createDriverRegistry, BUILTIN_DRIVERS } from './drivers/index.js';
export { androidDriver, generateAndroidProject, prepareAndroidSigning } from './drivers/android.js';
export { iosDriver, generateIosProject, renderInfoPlist, renderPbxproj, exportOptionsPlist } from './drivers/ios.js';
export {
  desktopBundleTargets,
  createTauriConfig,
  generateDesktopProject,
  linuxDriver,
  macosDriver,
  windowsDriver,
} from './drivers/desktop.js';
export { artifactName, publishArtifact, supportFor } from './drivers/shared.js';
export {
  BuildError,
  CancelledError,
  ConfigError,
  SetupRequiredError,
  ToolchainError,
  UnsupportedHostError,
  UsageError,
  WonderWrapError,
} from './errors.js';
export { commandHelp, generalHelp } from './help.js';
export { createLogger, createSilentLogger } from './logger.js';
export { ToolchainService, toolLabel, linuxDependencyCommands } from './toolchains.js';
export { prepareWeb } from './web.js';
export { generateAndroidIcons, generateDesktopIcons, generateIosAssets } from './assets.js';
export { parseCommandArgs, runCli } from './cli.js';
export { assertInteractive, runTui } from './tui/index.js';
