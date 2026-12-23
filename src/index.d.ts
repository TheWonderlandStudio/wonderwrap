/**
 * Type definitions for the WonderWrap programmatic API and config file.
 */

export type Target = 'android' | 'ios' | 'windows' | 'macos' | 'linux';
export type TargetInput = Target | 'all' | 'win' | 'mac' | 'osx' | (string & {});
export type AndroidFormat = 'apk' | 'aab';
export type IosFormat = 'ipa';
export type WindowsFormat = 'exe' | 'msi' | 'nsis' | 'setup';
export type MacosFormat = 'dmg';
export type LinuxFormat = 'appimage' | 'deb' | 'rpm';
export type AnyFormat =
  | AndroidFormat
  | IosFormat
  | WindowsFormat
  | MacosFormat
  | LinuxFormat;

export interface WebUrlConfig {
  /** Remote web app URL (http or https). */
  url: string;
}

export interface WebDistConfig {
  /** Local production build directory, relative to the config file. */
  dist: string;
  /** Optional shell command run before packaging (for example "npm run build"). */
  buildCommand?: string;
  /** Optional entry HTML file inside the build folder (defaults to index.html). */
  entry?: string;
  index?: string;
}

export interface ThemeConfig {
  /** App/window background colour (hex). Default "#0f172a". */
  background?: string;
  /** Primary/accent colour (hex). Default "#6366f1". */
  primary?: string;
}

export interface SplashConfig {
  /** Splash image path, relative to the config file. Omit for a generated splash. */
  image?: string | null;
  /** Splash background colour (hex). Defaults to theme.background. */
  backgroundColor?: string;
}

export interface AndroidSigningConfig {
  /** Path to an existing keystore (.jks/.keystore). */
  keystore: string;
  /** Key alias inside the keystore. */
  keyAlias: string;
  /** Keystore password. Prefer the environment variable instead of committing it. */
  storePassword?: string;
  /** Environment variable holding the keystore password. Required when storePassword is omitted. */
  storePasswordEnv?: string;
  /** Key password (defaults to storePassword, or to keyPasswordEnv when set). */
  keyPassword?: string;
  /** Environment variable holding the key password. */
  keyPasswordEnv?: string;
}

export interface AndroidConfig {
  formats?: AndroidFormat[];
  minSdk?: number;
  /** Target SDK; also used as compile SDK (default 36). */
  targetSdk?: number;
  versionCode?: number;
  buildToolsVersion?: string;
  permissions?: string[];
  signing?: AndroidSigningConfig;
}

export interface IosConfig {
  formats?: IosFormat[];
  deploymentTarget?: string;
  /** Apple Developer Team ID. When omitted an unsigned IPA is produced. */
  teamId?: string;
  exportMethod?: 'app-store-connect' | 'ad-hoc' | 'development' | 'enterprise';
  buildNumber?: number | string;
}

export interface SimplePlatformConfig<F extends string> {
  formats?: F[];
}

export interface HooksConfig {
  beforeBuild?: string | string[];
  afterBuild?: string | string[];
}

export interface WonderWrapConfig {
  /** Application display name (required). */
  name: string;
  /** Reverse-DNS identifier such as "com.example.myapp" (required). */
  packageId: string;
  /** Semantic version, default "1.0.0". */
  version?: string;
  description?: string;
  author?: string;
  homepage?: string;
  /** Remote URL or local production build (required). */
  web: WebUrlConfig | WebDistConfig;
  /** Icon path (PNG, JPG, WebP, SVG). A default icon is generated when omitted. */
  icon?: string | null;
  splash?: SplashConfig | string | null;
  theme?: ThemeConfig;
  orientation?: 'any' | 'portrait' | 'landscape';
  outputDir?: string;
  workDir?: string;
  /** Install missing toolchains automatically. Default true. */
  autoSetup?: boolean;
  hooks?: HooksConfig;
  android?: AndroidConfig;
  ios?: IosConfig;
  windows?: SimplePlatformConfig<WindowsFormat>;
  macos?: SimplePlatformConfig<MacosFormat>;
  linux?: SimplePlatformConfig<LinuxFormat>;
}

/** Resolved configuration returned by loadConfig/normalizeConfig. */
export interface ResolvedConfig {
  name: string;
  packageId: string;
  version: string;
  description: string;
  author: string;
  homepage: string | null;
  web:
    | { mode: 'url'; url: string; dist: null; buildCommand: null }
    | { mode: 'dist'; url: null; dist: string; buildCommand: string | null };
  icon: string | null;
  splash: { image: string | null; backgroundColor: string };
  theme: { background: string; primary: string };
  orientation: 'any' | 'portrait' | 'landscape';
  outputDir: string;
  workDir: string;
  autoSetup: boolean;
  hooks: { beforeBuild: string[]; afterBuild: string[] };
  android: Omit<Required<AndroidConfig>, 'signing'> & {
    compileSdk: number;
    signing: (AndroidSigningConfig & { storePasswordEnv: string | null; keyPasswordEnv: string | null }) | null;
  };
  ios: {
    formats: IosFormat[];
    deploymentTarget: string;
    teamId: string | null;
    exportMethod: 'app-store-connect' | 'ad-hoc' | 'development' | 'enterprise';
    buildNumber: string;
  };
  windows: { formats: Exclude<WindowsFormat, 'nsis' | 'setup'>[] };
  macos: { formats: MacosFormat[] };
  linux: { formats: LinuxFormat[] };
  configDir: string;
}

/** Identity helper that gives editors type checking for wonderwrap.config.mjs. */
export function defineConfig(config: WonderWrapConfig): WonderWrapConfig;

export interface ResolveConfigOptions {
  /** Config file path; when omitted WonderWrap searches upward from cwd. */
  configPath?: string;
  /** Whether a missing config is an error (default true). */
  required?: boolean;
}

export interface LoadedConfig {
  config: ResolvedConfig;
  /** Absolute config file path. */
  path: string;
  /** Directory containing the config file. */
  dir: string;
}

export function loadConfig(options?: { cwd?: string } & ResolveConfigOptions): Promise<LoadedConfig | null>;
export function normalizeConfig(raw: WonderWrapConfig, options?: { baseDir?: string }): ResolvedConfig;
export function resolveConfigPath(options?: { cwd?: string; configPath?: string }): string | null;
export function expandTargets(input: string | string[]): Target[];
export function normalizeFormats(target: Target, value: string | string[] | undefined, field?: string): string[];
export function resolveTargetFormats(config: ResolvedConfig, target: Target, override?: string | string[]): string[];
export function hostDefaultTarget(platform?: string): Target;
export function hostName(platform?: string): string;

export interface Artifact {
  target: Target;
  format: string;
  /** File name inside the output directory. */
  name: string;
  /** Absolute path of the published artifact. */
  path: string;
  /** Size in bytes. */
  size: number;
}

export interface TargetResult {
  target: Target;
  label: string;
  formats: string[];
  status: 'planned' | 'built' | 'skipped' | 'failed';
  artifacts?: Artifact[];
  reason?: string;
  durationMs?: number;
  error?: { message: string; code: string; hint: string | null };
  /** Dry-run only: tool check results for the target. */
  tools?: Array<{ id: string; ok: boolean; version: string | null }>;
  /** Dry-run only: formats that would be produced. */
  outputs?: string[];
}

export interface BuildSummary {
  ok: boolean;
  dryRun: boolean;
  configPath: string;
  configDir: string;
  outputDir: string;
  targets: TargetResult[];
  artifacts: Artifact[];
  skipped: Array<{ target: string; reason: string }>;
  failed: Array<{ target: string; error: { message: string; code: string; hint: string | null } }>;
  durationMs: number;
}

export interface Logger {
  verbose: boolean;
  quiet: boolean;
  useColor: boolean;
  paint(code: string, text: string): string;
  info(message?: string): void;
  raw(message?: string): void;
  step(message: string): void;
  success(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  detail(message: string): void;
  debug(message: string): void;
  blank(): void;
  banner(subtitle?: string): void;
}

export interface BuildOptions {
  cwd?: string;
  configPath?: string;
  /** Targets to build; defaults to this host's desktop target. */
  targets?: string | string[];
  /** Format override; only valid with a single target. */
  formats?: string | string[];
  /** Per-target format overrides, for example `{ android: ['apk', 'aab'], windows: ['msi'] }`. */
  targetFormats?: Record<string, string | string[]>;
  /** Override the output directory. */
  outputDir?: string;
  /** Set false to disable automatic toolchain installation. */
  setup?: boolean;
  /** Plan only; do not modify files or install tools. */
  dryRun?: boolean;
  skipWebBuild?: boolean;
  hooks?: boolean;
  logger?: Logger;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: Record<string, string | undefined>;
  registry?: DriverRegistry;
  toolchainFactory?: (options: Record<string, unknown>) => ToolchainServiceLike;
  shellRunner?: (command: string, options?: Record<string, unknown>) => Promise<CommandResult>;
  /** Optional progress callback used by the TUI; errors thrown here are ignored. */
  onProgress?: (event: BuildProgressEvent) => void;
}

export type BuildProgressEvent =
  | {
      type: 'start';
      dryRun: boolean;
      configPath: string;
      configDir: string;
      outputDir: string;
      targets: Array<{ target: Target; label: string; formats: string[]; supported: boolean; reason: string | null }>;
    }
  | { type: 'phase'; phase: string; message?: string }
  | { type: 'target-start'; target: Target; label: string; formats: string[] }
  | {
      type: 'target-done';
      target: Target;
      label: string;
      formats: string[];
      status: 'built' | 'planned';
      artifacts?: Artifact[];
      durationMs?: number;
      tools?: Array<{ id: string; ok: boolean; version: string | null }>;
      outputs?: string[];
    }
  | { type: 'target-skipped'; target: Target; label?: string; reason: string | null }
  | {
      type: 'target-failed';
      target: Target;
      label?: string;
      formats?: string[];
      error: { message: string; code: string; hint: string | null };
      durationMs?: number;
    }
  | { type: 'done'; ok: boolean; dryRun: boolean; summary: BuildSummary };

export function build(options?: BuildOptions): Promise<BuildSummary>;

export interface InitOptions {
  cwd?: string;
  directory?: string;
  name?: string;
  packageId?: string;
  version?: string;
  url?: string;
  dist?: string;
  buildCommand?: string;
  entry?: string;
  index?: string;
  icon?: string;
  splash?: string;
  splashBackground?: string;
  themeBackground?: string;
  themePrimary?: string;
  force?: boolean;
  yes?: boolean;
  logger?: Logger;
  interactive?: boolean;
}

export interface InitResult {
  configPath: string;
  config: ResolvedConfig;
  raw: WonderWrapConfig;
  directory: string;
  gitignoreUpdated: boolean;
}

export function init(options?: InitOptions): Promise<InitResult>;
export function renderConfigSource(raw: WonderWrapConfig, options?: { format?: 'esm' | 'cjs' | 'json' }): string;

export interface CleanOptions {
  cwd?: string;
  configPath?: string;
  output?: boolean;
  all?: boolean;
  logger?: Logger;
}

export function clean(options?: CleanOptions): Promise<{ ok: boolean; removed: string[]; workDir: string }>;

export interface DoctorResult {
  ok: boolean;
  ready: number;
  missing: number;
  incompatible: number;
  compatible: number;
  results: Array<{ target: string; status: string; reason?: string; tools: Array<{ id: string; ok: boolean; version: string | null; hint?: string | null }> }>;
}

export interface MaintenanceOptions {
  cwd?: string;
  configPath?: string;
  targets?: string[];
  logger?: Logger;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: Record<string, string | undefined>;
  registry?: DriverRegistry;
  serviceFactory?: (options: Record<string, unknown>) => ToolchainServiceLike;
}

export function doctor(options?: MaintenanceOptions): Promise<DoctorResult>;
export function setup(options?: MaintenanceOptions): Promise<{ ok: boolean; installed: Array<{ id: string; version: string | null }>; failed: Array<{ id: string; message: string; hint: string | null }>; skippedTargets: Array<{ target: string; reason: string }> }>;

export interface CommandResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

export interface ToolInfo {
  ok: boolean;
  id: string;
  label?: string;
  version?: string | null;
  source?: string;
  hint?: string;
  home?: string;
  command?: string;
  wouldInstall?: boolean;
  skipped?: boolean;
}

export interface ToolchainServiceLike {
  env: Record<string, string | undefined>;
  check(id: string, options?: Record<string, unknown>): Promise<ToolInfo>;
  ensure(id: string, options?: Record<string, unknown>): Promise<ToolInfo>;
}

export class ToolchainService implements ToolchainServiceLike {
  constructor(options?: Record<string, unknown>);
  readonly env: Record<string, string | undefined>;
  check(id: string, options?: Record<string, unknown>): Promise<ToolInfo>;
  ensure(id: string, options?: Record<string, unknown>): Promise<ToolInfo>;
}

export function toolLabel(id: string): string;

export interface DriverSupport {
  supported: boolean;
  reason?: string;
}

export interface BuildContext {
  config: ResolvedConfig;
  target: Target;
  formats: string[];
  web: { mode: 'url' | 'dist'; url?: string | null; dir: string | null; bytes?: number };
  toolchains: ToolchainServiceLike;
  logger: Logger;
  platform: NodeJS.Platform;
  arch: string;
  env: Record<string, string | undefined>;
}

export interface Driver {
  id: string;
  label?: string;
  support(platform: NodeJS.Platform): DriverSupport;
  tools(context: { config: ResolvedConfig; target: string; formats: string[] }): Array<{ id: string; options?: Record<string, unknown> }>;
  build(context: BuildContext): Promise<Artifact[]>;
}

export interface DriverRegistry {
  get(id: string): Driver | null;
  has(id: string): boolean;
  list(): Driver[];
  register(driver: Driver): DriverRegistry;
}

export function createDriverRegistry(extra?: Driver[]): DriverRegistry;
export const defaultRegistry: DriverRegistry;
export const BUILTIN_DRIVERS: Record<Target, Driver>;

export const PACKAGE_NAME: string;
export const VERSION: string;
export const TARGETS: Target[];
export const TARGET_LABELS: Record<Target, string>;
export const TARGET_FORMATS: Record<Target, string[]>;
export const DEFAULT_FORMATS: Record<Target, string[]>;
export const FORMAT_ALIASES: Record<Target, Record<string, string>>;
export const FORMAT_EXTENSIONS: Record<string, string>;
export const CONFIG_FILENAMES: string[];
export const TOOL_VERSIONS: Record<string, string | number>;

export function createLogger(options?: Partial<Pick<Logger, 'verbose' | 'quiet' | 'useColor'>> & { color?: boolean; stdout?: NodeJS.WritableStream; stderr?: NodeJS.WritableStream }): Logger;
export function createSilentLogger(): Logger;

export class WonderWrapError extends Error {
  code: string;
  hint?: string;
}
export class ConfigError extends WonderWrapError {}
export class UsageError extends WonderWrapError {}
export class ToolchainError extends WonderWrapError {}
export class SetupRequiredError extends ToolchainError {}
export class BuildError extends WonderWrapError {
  summary?: BuildSummary;
}
export class UnsupportedHostError extends WonderWrapError {}
export class CancelledError extends WonderWrapError {}

export function commandHelp(command: string): string | null;
export function generalHelp(): string;
export function runCli(argv: string[], io?: { stdout?: NodeJS.WritableStream; stderr?: NodeJS.WritableStream }): Promise<number>;
export function parseCommandArgs(command: string, tokens: string[]): { flags: Record<string, unknown>; positionals: string[] };

export interface TuiStream {
  isTTY?: boolean;
  columns?: number;
  rows?: number;
  write(chunk: string): unknown;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown;
  setRawMode?(mode: boolean): unknown;
  resume?(): unknown;
  pause?(): unknown;
  setEncoding?(encoding: string): unknown;
}

export interface TuiOptions {
  cwd?: string;
  configPath?: string;
  color?: boolean;
  /** Force the TUI without checking TTYs (mainly for tests). */
  force?: boolean;
  ascii?: boolean;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: Record<string, string | undefined>;
  input?: TuiStream;
  output?: TuiStream;
  width?: number;
  height?: number;
  tickMs?: number;
  clock?: () => number;
  buildFn?: typeof build;
  doctorFn?: typeof doctor;
  setupFn?: typeof setup;
  cleanFn?: typeof clean;
  initFn?: typeof init;
  loadConfigFn?: typeof loadConfig;
}

/** Run the interactive terminal UI and resolve with the process exit code. */
export function runTui(options?: TuiOptions): Promise<number>;

/** Throw a UsageError when stdin/stdout are not interactive terminals. */
export function assertInteractive(options?: {
  input?: { isTTY?: boolean };
  output?: { isTTY?: boolean };
  env?: Record<string, string | undefined>;
}): void;
