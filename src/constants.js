export const PACKAGE_NAME = 'wonderwrap';
export const VERSION = '0.1.1';

export const PACKAGE_ID_RE = /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/;
export const VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

export const TARGETS = ['android', 'ios', 'windows', 'macos', 'linux'];

export const TARGET_LABELS = {
  android: 'Android',
  ios: 'iOS',
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
};

export const TARGET_FORMATS = {
  android: ['apk', 'aab'],
  ios: ['ipa'],
  windows: ['exe', 'msi'],
  macos: ['dmg'],
  linux: ['appimage', 'deb', 'rpm'],
};

export const DEFAULT_FORMATS = {
  android: ['apk'],
  ios: ['ipa'],
  windows: ['exe'],
  macos: ['dmg'],
  linux: ['appimage', 'deb'],
};

export const FORMAT_ALIASES = {
  android: { apk: 'apk', aab: 'aab' },
  ios: { ipa: 'ipa' },
  windows: { exe: 'exe', nsis: 'exe', setup: 'exe', msi: 'msi' },
  macos: { dmg: 'dmg' },
  linux: { appimage: 'appimage', deb: 'deb', rpm: 'rpm' },
};

export const TARGET_ALIASES = {
  android: 'android',
  ios: 'ios',
  windows: 'windows',
  win: 'windows',
  macos: 'macos',
  mac: 'macos',
  osx: 'macos',
  linux: 'linux',
  all: 'all',
};

export const FORMAT_EXTENSIONS = {
  apk: '.apk',
  aab: '.aab',
  ipa: '.ipa',
  exe: '.exe',
  msi: '.msi',
  dmg: '.dmg',
  appimage: '.AppImage',
  deb: '.deb',
  rpm: '.rpm',
};

/** Versions are pinned for reproducible generated projects. */
export const TOOL_VERSIONS = {
  jdk: 17,
  gradle: '8.13',
  gradleSha256: '20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78',
  agp: '8.13.2',
  androidCompileSdk: 36,
  androidBuildTools: '36.0.0',
  androidCmdlineTools: '13114758',
  tauriCli: '2.13.1',
  rust: 'stable',
};

export const CONFIG_FILENAMES = [
  'wonderwrap.config.mjs',
  'wonderwrap.config.js',
  'wonderwrap.config.cjs',
  'wonderwrap.config.json',
  'wonderwrap.json',
];
