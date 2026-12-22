import { VERSION } from './constants.js';

export function generalHelp() {
  return `WonderWrap v${VERSION} — turn any web app into native installers

Usage
  wonderwrap init [directory] [options]
  wonderwrap build [targets...] [options]
  wonderwrap setup [targets...]
  wonderwrap doctor [targets...]
  wonderwrap clean [options]
  wonderwrap tui
  wonderwrap help [command]

Targets and formats
  android   apk, aab                 any host with JDK + Android SDK
  ios       ipa                      macOS + Xcode only
  windows   exe (installer), msi     Windows only
  macos     dmg                      macOS only
  linux     appimage, deb, rpm       Linux only
  all       every target; targets unsupported on this host are skipped

Commands
  init      Create a WonderWrap config (interactive on a terminal)
  build     Package the web app. Defaults to this host's desktop target.
  setup     Install missing build toolchains
  doctor    Check toolchains without changing your machine
  clean     Remove generated projects, staged assets and logs
  tui       Interactive terminal UI: pick targets and formats, build, doctor, setup

Global options
  -c, --config <file>   Config file (default: wonderwrap.config.mjs)
  --cwd <dir>           Run as if started in <dir>
  --verbose             Show debug output
  --no-color            Disable coloured output
  -h, --help            Show help
  -V, --version         Show version

Examples
  wonderwrap init
  wonderwrap init my-app --yes --url https://app.example.com
  wonderwrap build android --format apk,aab
  wonderwrap build windows --format exe,msi
  wonderwrap build all --yes
  wonderwrap build --dry-run
  wonderwrap doctor
  wonderwrap tui
  wonderwrap clean --output

Docs: https://github.com/TheWonderlandStudio/wonderwrap#readme`;
}

export function commandHelp(command) {
  switch (command) {
    case 'init':
      return `wonderwrap init [directory] [options]

Create a config file. On a terminal WonderWrap asks for the app name, package
ID, version, web source (URL or local production build) and optional branding.
Pass --yes (or run non-interactively) to accept flags and detected defaults.

Options
  -y, --yes                    Skip all prompts
  -f, --force                  Overwrite an existing config
  --name <name>                Application name
  --package-id <id>            Reverse-DNS ID, e.g. com.example.myapp
  --app-version <x.y.z>        Application version (default: 1.0.0)
  --url <https://...>          Remote web app URL
  --dist <dir>                 Local production build folder (default: ./dist)
  --build-command <cmd>        Command run before packaging local builds
  --icon <file>                PNG, JPG, WebP, SVG icon
  --splash <file>              PNG, JPG, WebP, SVG splash image
  --splash-background <hex>    Splash background colour
  --theme-background <hex>     App background colour
  --theme-color <hex>          Primary/accent colour
  --config, --cwd, --verbose, --no-color, -h/--help

Examples
  wonderwrap init
  wonderwrap init my-app --name "My App" --package-id com.example.myapp --dist ./dist
  wonderwrap init --yes --url https://app.example.com

Paths such as --dist, --icon and --splash are relative to [directory].`;
    case 'build':
      return `wonderwrap build [targets...] [options]

Package the web app for one or more targets. With no target, the current
host's desktop target is built (windows, macos or linux). "all" builds every
target and skips platforms that cannot be built on this host.

Options
  -f, --format <list>          Override formats for a single target
                               (android: apk,aab · ios: ipa · windows: exe,msi
                                macos: dmg · linux: appimage,deb,rpm)
  -o, --output <dir>           Output directory (default: wonderwrap-dist)
  --dry-run                    Show the plan and tool status; change nothing
  --no-setup                   Never install missing toolchains automatically
  -y, --yes                    Accepted for non-interactive scripts (setup never prompts)
  --no-web-build               Skip web.buildCommand; use web.dist as-is
  --no-hooks                   Skip beforeBuild/afterBuild hooks
  --config, --cwd, --verbose, --no-color, -h/--help

Examples
  wonderwrap build
  wonderwrap build android
  wonderwrap build android --format apk,aab
  wonderwrap build windows --format exe,msi
  wonderwrap build linux --format appimage,deb,rpm
  wonderwrap build all --yes

Automatic setup: missing JDK, Android SDK, Gradle, Rust, Tauri CLI, MSVC
(Windows) and Linux packages (when running as root) are installed on demand.
Xcode must be installed manually from the Mac App Store.`;
    case 'doctor':
      return `wonderwrap doctor [targets...]

Check every toolchain needed for the given targets (default: all) without
installing or changing anything. Exits with code 1 when a required tool for a
host-compatible target is missing.

Examples
  wonderwrap doctor
  wonderwrap doctor android
  wonderwrap doctor windows linux`;
    case 'setup':
      return `wonderwrap setup [targets...]

Install all missing toolchains for the given targets (default: all targets
compatible with this host). Equivalent to letting "wonderwrap build" set up
tools automatically, but without building anything.

Examples
  wonderwrap setup
  wonderwrap setup android
  wonderwrap setup windows`;
    case 'clean':
      return `wonderwrap clean [options]

Remove generated native projects, staged web assets and build logs. Signing
keys in .wonderwrap/keys/ are preserved unless --all is used.

Options
  --output       Also remove the configured output directory
  --all          Remove the entire work directory (.wonderwrap), including keys
  --config, --cwd, --verbose, --no-color, -h/--help`;
    case 'tui':
      return `wonderwrap tui

Open the interactive terminal dashboard (also available as "wonderwrap ui").
It needs a real terminal; use "wonderwrap build" in scripts and CI.

Dashboard keys
  ↑/↓ or k/j        Move between targets
  Space / Enter     Toggle the highlighted target
  ←/→ or h/l        Cycle output formats (apk → aab → apk+aab, exe → msi → exe+msi, …)
  a                 Select all buildable targets, or none
  b                 Build the selected targets with live progress and logs
  d                 Run doctor for the selected targets
  s                 Install missing toolchains for the selected targets
  x                 Clean generated files (asks first)
  t                 Toggle dry run (plan and tool status only; changes nothing)
  u                 Toggle automatic toolchain setup
  n                 New project wizard (when no config exists yet)
  r                 Reload the config from disk
  ?                 Show in-app help
  q                 Quit

Run screen
  ↑/↓ / PgUp PgDn   Scroll logs        End   Follow logs
  Enter / Esc       Back to dashboard when finished
  Ctrl+C            Quit (exit code 130)

Options
  --config <file>   Config file to load (default: discovered from --cwd)
  --cwd <dir>       Project directory
  --no-color        Disable colour (forced with NO_COLOR)
  -h, --help        Show this help

Set WONDERWRAP_ASCII=1 for plain ASCII symbols instead of Unicode glyphs.`;
    case 'help':
      return generalHelp();
    default:
      return null;
  }
}
