# WonderWrap

**Turn any web app into real, installable native apps (Android, iOS, Windows, macOS and Linux) from one command.**

WonderWrap is a proprietary CLI by [TheWonderlandStudio](https://github.com/TheWonderlandStudio) that takes a remote URL or a local production build (`dist/`) and produces store-ready artifacts with sensible defaults, small binaries and no native project boilerplate to maintain.

```bash
npx wonderwrap init        # answer a few questions
npx wonderwrap build       # builds the desktop app for your current OS
npx wonderwrap build all   # builds every platform this machine can build
npx wonderwrap tui         # or drive everything from an interactive terminal dashboard
```

| Target  | Formats                    | Runs on                                  |
| ------- | -------------------------- | ---------------------------------------- |
| Android | `apk`, `aab`               | Windows, macOS, Linux (JDK 17+)          |
| iOS     | `ipa`                      | macOS with Xcode                         |
| Windows | `exe` (installer), `msi`   | Windows                                  |
| macOS   | `dmg`                      | macOS                                    |
| Linux   | `appimage`, `deb`, `rpm`   | Linux                                    |

---

## Highlights

- **One command, real native artifacts.** No Cordova/Capacitor project to sync, no Tauri CLI knowledge required.
- **Tiny, fast outputs.**
  - Android uses plain Android framework APIs (no AndroidX, no third-party runtime libraries), R8 code shrinking, resource shrinking and ProGuard optimisation rules.
  - Desktop apps are Tauri v2 shells with a release profile tuned for size (`opt-level = "s"`, LTO, `panic = "abort"`, symbol stripping, single codegen unit) and LZMA-compressed NSIS installers that fetch the small WebView2 bootstrapper instead of bundling a runtime.
  - First builds reuse a persistent Gradle/Rust cache; subsequent Android builds of the same app complete in seconds.
- **Zero-config toolchains.** Missing JDK, Gradle, Android SDK, Rust, Tauri CLI, MSVC Build Tools and Linux WebKitGTK packages are detected and installed automatically on demand (or up front with `wonderwrap setup`).
- **Remote URL or local `dist/`.** Point WonderWrap at a hosted URL, or let it run your `buildCommand` and embed the production build inside the app. Local apps work offline; remote apps always load the latest deploy.
- **Branding with sensible defaults.** Drop in an `icon` and `splash` image (PNG, JPG, WebP, SVG…) and WonderWrap generates every density, `.ico` and `.icns`. Without one, a polished default icon is generated from your theme colours.
- **Interactive terminal dashboard.** `wonderwrap tui` (alias `wonderwrap ui`) shows every target, which ones this host can build, their formats and live build logs. It builds, runs `doctor`/`setup`/`clean`, or walks you through creating a config, all from the keyboard. It is zero-dependency, works over SSH and wears The Wonderland Studio's monochrome black-and-white look.
- **Validated config with helpful errors.** Typos in option names get "Did you mean…?" suggestions before a single tool runs.
- **Modular driver architecture.** Each target is a self-contained driver behind a small registry, usable from the programmatic API.
- **One runtime dependency:** [`sharp`](https://sharp.pixelplumbing.com) for image processing.

---

## Requirements

- **Node.js 20.11 or newer.**
- Network access on first build (to download toolchains and Maven/crates dependencies).
- Platform specifics:
  - **Android:** works on Windows, macOS and Linux. JDK 17+, Android SDK (platform, build-tools, platform-tools) and Gradle are auto-installed if missing.
  - **Windows:** Windows 10/11. Rust, Tauri CLI and Visual Studio C++ Build Tools are auto-installed (MSVC via `winget`).
  - **macOS:** macOS with Xcode installed (Xcode must be installed manually from the App Store). Rust and the Tauri CLI are auto-installed.
  - **Linux:** Rust, Tauri CLI and the WebKitGTK build dependencies are auto-installed with `apt-get`, `dnf` or `pacman` when WonderWrap runs as root (e.g. in a container); otherwise it prints the exact `sudo` command to run.
  - **iOS:** macOS with Xcode. Nothing can be built for iOS from Windows or Linux.

> Cross-compiling is intentionally not faked: each desktop/iOS artifact must be built on its own OS, which is what code signing and native installers require. `wonderwrap build all` builds everything this host supports and clearly reports what it skipped and why. Use a CI matrix (Windows, macOS, Linux runners) to build every platform.

---

## Installation

```bash
# in your web project (recommended)
npm install --save-dev wonderwrap

# or globally
npm install --global wonderwrap
```

Until the package is published to npm, install it from a checkout of this repository:

```bash
git clone https://github.com/TheWonderlandStudio/wonderwrap.git
cd wonderwrap
npm install
npm link            # makes the `wonderwrap` command available everywhere
```

You can also run it without linking: `node /path/to/wonderwrap/bin/wonderwrap.js <command>`.

---

## Quick start

```bash
cd my-web-app
npx wonderwrap init
```

`init` asks for the app name, package ID, version, web source (URL or local production build) and optional branding, then writes `wonderwrap.config.mjs` and updates `.gitignore` for you.

Prefer flags? Everything works non-interactively:

```bash
# Remote app
npx wonderwrap init --yes --name "My App" --package-id com.example.myapp --url https://app.example.com

# Local production build with custom branding
npx wonderwrap init --yes --name "My App" --package-id com.example.myapp \
  --dist ./dist --build-command "npm run build" \
  --icon ./assets/icon.png --splash ./assets/splash.png --theme-color "#f97316"
```

Then build:

```bash
npx wonderwrap build android            # APK in wonderwrap-dist/
npx wonderwrap build android -f apk,aab # APK + Android App Bundle
npx wonderwrap build windows -f exe,msi # NSIS installer + MSI
npx wonderwrap build                    # desktop app for your current OS
npx wonderwrap build all --yes          # every target supported on this machine
```

First, check what your machine has:

```bash
npx wonderwrap doctor
```

---

## How it works

```
wonderwrap.config.mjs
        │
        ▼
  ┌──────────────┐   optional: run web.buildCommand, stage dist/ to .wonderwrap/web
  │ prepare web  │
  └──────┬───────┘
         ▼
  ┌──────────────┐   check/install jdk, android-sdk, gradle, rust, msvc, tauri-cli, linux-deps
  │  toolchains  │
  └──────┬───────┘
         ▼
  ┌──────────────┐   generate a native project under .wonderwrap/ and compile it with the real toolchain
  │   drivers    │   Android: Gradle + AGP      iOS: Xcode project        Desktop: Tauri v2 (Rust)
  └──────┬───────┘
         ▼
  wonderwrap-dist/   <name>-<version>.<ext>   e.g. demo-app-1.0.0.apk, demo-app-1.0.0-setup.exe
```

- **Generated projects** live in `.wonderwrap/` (configurable via `workDir`) and are rebuilt on each run, so they never drift from your config. They are plain, readable native projects. Open `.wonderwrap/desktop/src-tauri` or `.wonderwrap/android` if you want to inspect or debug them.
- **Native build output** is captured in `.wonderwrap/logs/` (`android.log`, `ios-archive.log`, `desktop-windows.log`, `web-build.log`, …) and error messages include the tail of that output plus the log path.
- **Artifacts** are copied into `wonderwrap-dist/` (configurable via `outputDir`) with predictable names.

### What each driver generates

| Target      | Generated project                                                                                   | Native build                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| **Android** | Minimal Gradle project: `MainActivity.java`, manifest, resources, generated icons/splash. No AndroidX. | `gradle assembleRelease` and/or `bundleRelease` with R8 minify + resource shrinking, signed.       |
| **iOS**     | Swift `WKWebView` app (`AppDelegate.swift`, `WebViewController.swift`), `Info.plist`, asset catalog, `App.xcodeproj`, shared scheme. | `xcodebuild archive` (+ `-exportArchive` when signed, or `ditto` zip for an unsigned IPA).        |
| **Desktop** | Tauri v2 Rust crate (`Cargo.toml`, `main.rs`, `build.rs`, `tauri.conf.json`, capabilities), `web/`, icons (`.ico`, `.icns`, PNGs). | `tauri build` producing NSIS/MSI, DMG, or AppImage/DEB/RPM.                                       |

---

## CLI reference

```
wonderwrap init [directory] [options]     Create a config (interactive on a terminal)
wonderwrap build [targets...] [options]   Package the app; defaults to this host's desktop target
wonderwrap setup [targets...]             Install missing build toolchains
wonderwrap doctor [targets...]            Check toolchains without changing anything
wonderwrap clean [options]                Remove generated projects, staged assets and logs
wonderwrap tui                            Interactive terminal UI (alias: ui)
wonderwrap help [command]                 Show help
```

### Global options

| Option              | Description                                                               |
| ------------------- | ------------------------------------------------------------------------- |
| `-c, --config <file>` | Config file to use (default: search for `wonderwrap.config.mjs` and friends, walking up from the working directory) |
| `--cwd <dir>`       | Run as if started in `<dir>`                                              |
| `--verbose`         | Show debug output                                                         |
| `--no-color`        | Disable coloured output (also honours `NO_COLOR` / `FORCE_COLOR`)         |
| `-h, --help`        | Show help for the command                                                 |
| `-V, --version`     | Show the WonderWrap version                                               |

Options may appear before or after positional arguments, support `--flag=value`, and short boolean flags can be grouped (`-fy`).

### Exit codes

| Code | Meaning                                                    |
| ---- | ---------------------------------------------------------- |
| `0`  | Success                                                    |
| `1`  | Build, config or toolchain error                           |
| `2`  | Usage error (unknown command, option or target)            |
| `130`| Cancelled (Ctrl+C in an interactive prompt)                |

### `wonderwrap init`

Creates `wonderwrap.config.mjs` (or rewrites an existing config with `--force`), validates it, and adds `.wonderwrap/` and `wonderwrap-dist/` to `.gitignore`.

| Option                       | Description                                                        |
| ---------------------------- | ------------------------------------------------------------------ |
| `-y, --yes`                  | Skip all prompts; use flags and detected defaults                  |
| `-f, --force`                | Overwrite an existing config                                       |
| `--name <name>`              | Application name                                                   |
| `--package-id <id>`          | Reverse-DNS ID, e.g. `com.example.myapp`                           |
| `--app-version <x.y.z>`      | Application version (default `1.0.0`)                              |
| `--url <https://...>`        | Remote web app URL                                                 |
| `--dist <dir>`               | Local production build folder (default `./dist`)                   |
| `--build-command <cmd>`      | Command run before packaging local builds (e.g. `npm run build`)   |
| `--icon <file>`              | Icon (PNG, JPG, WebP, SVG, GIF, AVIF, TIFF)                        |
| `--splash <file>`            | Splash image (same formats)                                        |
| `--splash-background <hex>`  | Splash background colour                                           |
| `--theme-background <hex>`   | App background colour                                              |
| `--theme-color <hex>`        | Primary/accent colour                                              |

`--url` and `--dist` are mutually exclusive. Paths are relative to `[directory]`. In interactive mode `init` inspects the project (`package.json`, lockfiles, `dist/`, `build/`, …) and proposes defaults: app name, package ID, version, web mode, build command (npm/pnpm/yarn/bun) and existing `dist` folder.

### `wonderwrap build`

| Option                | Description                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------- |
| `-f, --format <list>` | Override formats for a **single** target (`apk,aab`, `exe,msi`, `appimage,deb,rpm`, …). Repeatable. |
| `-o, --output <dir>`  | Output directory (default: `wonderwrap-dist`)                                                 |
| `--dry-run`           | Show the build plan and tool status without changing files or installing anything             |
| `--no-setup`          | Never install missing toolchains automatically                                                |
| `-y, --yes`           | Accepted for non-interactive scripts; tool setup never prompts                                |
| `--no-web-build`      | Skip `web.buildCommand` and package `web.dist` as-is                                          |
| `--no-hooks`          | Skip `beforeBuild` / `afterBuild` hooks                                                       |

Targets: `android`, `ios`, `windows` (alias `win`), `macos` (`mac`/`osx`), `linux`, `all`. With no target, the build defaults to the current host's desktop target. Targets are de-duplicated, so `wonderwrap build android windows` builds each once.

When `all` (or several targets) is used, targets that cannot run on the current host are listed as skipped, the rest are built, and a failure in one target does not stop the others. The command finishes with a summary table and exits `1` if any target failed. Building a single unsupported target (for example `wonderwrap build ios` on Windows) exits with a clear error explaining which OS is required.

### `wonderwrap setup`

Installs every missing tool for the requested targets (default: all targets compatible with this host). Equivalent to letting `build` auto-install tools, without compiling anything.

### `wonderwrap doctor`

Checks every tool needed for the given targets (default: all) without installing or modifying anything. It reports per-tool status with versions and sources, marks host-incompatible targets separately, and exits `1` if a required tool for a host-compatible target is missing. Works even without a config file.

### `wonderwrap clean`

Removes generated native projects, staged web assets and logs (`.wonderwrap/android`, `ios`, `desktop`, `web`, `logs`). Signing keys in `.wonderwrap/keys/` are preserved.

- `--output`: also remove the configured output directory.
- `--all`: remove the entire work directory (`.wonderwrap`), including keys.

### `wonderwrap tui`

Opens a full-screen interactive dashboard in the terminal. It needs a real TTY for stdin and stdout and exits with code `2` otherwise, so scripts and CI should keep using `wonderwrap build`. Also available as `wonderwrap ui`; accepts `--cwd`, `--config` and `--no-color`.

The dashboard lists every target in a stable order (Android, iOS, Windows, macOS, Linux), marks the ones your current OS can build, and preselects them. Each row shows its formats and status (`selected`, `unavailable • needs macOS`, …). The footer always shows the selected count, dry-run and auto-setup state, so you can see exactly what `b` will do. When no `wonderwrap.config.*` exists, the dashboard turns into a short onboarding screen with an `n` new-project wizard (name, package ID, version, hosted URL).

| Dashboard key | Action |
| ------------- | ------ |
| `↑` / `↓`, `k` / `j` | Move between targets |
| `Space` / `Enter` | Toggle the highlighted target (supported targets only) |
| `←` / `→`, `h` / `l` | Cycle formats: `apk → aab → apk+aab`, `exe → msi → exe+msi`, `appimage → deb → rpm → … → appimage+deb+rpm` |
| `a` | Select all buildable targets, or none |
| `t` | Toggle dry run (shows the plan and tool status, builds and installs nothing) |
| `u` | Toggle auto-setup (install missing toolchains on demand) |
| `b` | Build the selected targets |
| `d` | Run `doctor` for the selected targets |
| `s` | Run `setup` for the selected targets |
| `x` | Clean generated files (asks for `y`/`n` first; signing keys are kept) |
| `n` | New-project wizard (only offered when there is no config) |
| `r` | Reload the config from disk (e.g. after fixing a validation error) |
| `?` | In-app help |
| `q` | Quit |

While a build runs, each target updates in place with a spinner, duration, artifact names and sizes; console output streams into a log panel that follows the tail. Use `↑`/`↓` or `PgUp`/`PgDn` to scroll, `Home`/`End` to jump and follow again, then `Enter`/`Esc` to return to the dashboard when the run finishes. A failure shows the error and hint above the logs; `Ctrl+C` quits immediately with exit code `130`. Long lists are clipped to the terminal size and every line is truncated to the terminal width, so resizing is safe.

The interface follows [The Wonderland Studio](https://thewonderlandstudio.pages.dev/) look: a strict black-and-white palette with no colour hues, bold uppercase section labels, and inverse-video white "pills" for the wordmark, active keys and selected state. On colour terminals the same monochrome styling is emitted as bold, underline and inverse ANSI codes; pass `--no-color` or set `NO_COLOR` for plain text. Set `WONDERWRAP_ASCII=1` to replace Unicode glyphs and line characters with plain ASCII for limited consoles or screen readers.

```text
 WONDERWRAP  v0.1.1  •  Dashboard                            Windows • Node v24.16.0
────────────────────────────────────────────────────────────────────────────────────
  My App  •  com.example.myapp  •  v1.0.0
  TARGETS   ↑↓ move • space toggle • ←→ formats
  ❯ [x] Android   apk, aab           selected
    [-] iOS       ipa                [ unavailable • needs macOS ]
    [x] Windows   exe                selected
  Selected 2 of 2 buildable  •  Dry run off  •  Auto-setup on
────────────────────────────────────────────────────────────────────────────────────
  [b Build]  [d] Doctor  [s] Setup  [x] Clean  [?] Help  [q] Quit
```

The TUI never writes outside the project's normal work/output directories and never uploads anything.

---

## Configuration reference

WonderWrap looks for `wonderwrap.config.mjs`, `wonderwrap.config.js`, `wonderwrap.config.cjs`, `wonderwrap.config.json` or `wonderwrap.json`, walking up from the current directory (override with `--config <file>`). All relative paths in a config are resolved against the config file's directory.

```js
// wonderwrap.config.mjs
/** @type {import('wonderwrap').WonderWrapConfig} */
export default {
  name: 'My App',
  packageId: 'com.example.myapp',
  version: '1.0.0',
  web: { dist: './dist', buildCommand: 'npm run build' },
  icon: './assets/icon.png',
};
```

`defineConfig` is exported as an identity helper for JavaScript configs: `import { defineConfig } from 'wonderwrap'; export default defineConfig({ ... });`.

### Top-level options

| Option        | Type / values                              | Default | Notes |
| ------------- | ------------------------------------------ | ------- | ----- |
| `name`        | string, required, ≤ 80 chars               | none    | Display name. Cannot contain `< > : " / \ \| ? *`. |
| `packageId`   | string, required                           | none    | Reverse-DNS, at least two segments, letters/digits, each segment starts with a letter (e.g. `com.example.myapp`). |
| `version`     | `x.y.z`, required in effect                | `1.0.0` | Minor and patch must be 0 to 99 (keeps Android `versionCode` unique). |
| `web`         | `{ url }` or `{ dist, buildCommand? }`     | none    | Required. See [Web sources](#web-sources-remote-url-vs-local-dist). A plain string is accepted as shorthand for a URL or dist path. |
| `description` | string, ≤ 400 chars                        | `<name>, packaged with WonderWrap` | Used for desktop bundle metadata. |
| `author`      | string, ≤ 150 chars                        | `TheWonderlandStudio` | Publisher / copyright holder. |
| `homepage`    | http(s) URL                                | none    | Desktop bundle homepage. |
| `icon`        | image path                                 | generated | PNG, JPG/JPEG, WebP, SVG, GIF, AVIF, TIFF. |
| `splash`      | path or `{ image?, backgroundColor? }`     | generated | Omit `image` to use the icon on a coloured splash. |
| `theme`       | `{ background?, primary? }`                | `#0f172a`, `#6366f1` | Hex colours (`#rgb`, `#rrggbb`, `#rrggbbaa`). Used for generated icons, splash, Android system bars and desktop window background. |
| `orientation` | `any` \| `portrait` \| `landscape`         | `any`   | Android manifest + iOS `Info.plist`. |
| `outputDir`   | path                                       | `wonderwrap-dist` | Must be a subdirectory of the project and must not overlap `workDir` or `web.dist`. |
| `workDir`     | path                                       | `.wonderwrap`     | Generated projects, staged web assets, logs and local keys. |
| `autoSetup`   | boolean                                    | `true`  | Set `false` to never install tools automatically (same as `--no-setup`). |
| `hooks`       | `{ beforeBuild?, afterBuild? }`            | none    | Shell command or array of commands run in the project directory. |
| `android`     | object                                     | see below | |
| `ios`         | object                                     | see below | |
| `windows`     | `{ formats? }` (`exe`, `msi`; aliases `nsis`, `setup` → `exe`) | `['exe']` | |
| `macos`       | `{ formats? }` (`dmg`)                     | `['dmg']` | |
| `linux`       | `{ formats? }` (`appimage`, `deb`, `rpm`)  | `['appimage', 'deb']` | |

Unknown option names are rejected with a suggestion instead of being silently ignored.

### `android`

| Option              | Default | Notes |
| ------------------- | ------- | ----- |
| `formats`           | `['apk']` | `apk`, `aab`. |
| `minSdk`            | `24`    | Integer, 21 up to `targetSdk`. |
| `targetSdk`         | `36`    | Integer, 24 to 36. Also used as `compileSdk`. |
| `versionCode`       | computed | `major * 10000 + minor * 100 + patch` (e.g. `2.4.1` → `20401`), overridable with any integer from 1 to 2,100,000,000. |
| `buildToolsVersion` | `36.0.0` | Must be present in the SDK (auto-installed if missing). |
| `permissions`       | `['INTERNET']` | Short names (`CAMERA`) or full names (`android.permission.CAMERA`). `INTERNET` is always included. |
| `signing`           | local auto key | See [Android signing](#android-signing). |

### `ios`

| Option             | Default | Notes |
| ------------------ | ------- | ----- |
| `formats`          | `['ipa']` | |
| `deploymentTarget` | `15.0`  | Major version 13 to 30. |
| `teamId`           | none    | 10-character Apple Developer Team ID. When omitted, WonderWrap builds an **unsigned** IPA (requires no Apple account). |
| `exportMethod`     | `development` | Used with `teamId`: `development`, `ad-hoc`, `app-store-connect`, `enterprise`. |
| `buildNumber`      | `1`     | One to three dot-separated numbers (`1`, `1.0.0`, …). Maps to `CURRENT_PROJECT_VERSION`. |

### `hooks`

```js
export default {
  // ...
  hooks: {
    beforeBuild: 'node scripts/check-env.mjs',
    afterBuild: ['echo "Artifacts are in wonderwrap-dist"', 'node scripts/notarize.mjs'],
  },
};
```

- `beforeBuild` runs after config load and before any web build or native build.
- `afterBuild` runs after all targets finish, and only when at least one target succeeded.
- Hooks run through the platform shell (`cmd.exe` on Windows, `/bin/sh` elsewhere) with the project directory as `cwd`. Output goes to `.wonderwrap/logs/hook-*.log`. A failing hook fails the build.

### Images and generated assets

- **Icon**: used as-is (centre-cropped to a square) for legacy Android icons and desktop icons, flattened onto the theme background for the iOS App Store icon (iOS icons must be opaque), and padded into a transparent glyph for Android adaptive icons.
- **Splash**: Android 12+ splash screen (and a legacy `splash_screen` drawable), iOS `UILaunchScreen` with 1x/2x/3x launch images. Without a splash image, the icon is used on the splash background.
- **Generated defaults**: without an `icon`, WonderWrap renders a rounded gradient tile with a bold "W" in your theme colours at every required size (including multi-size `.ico` and `.icns`). SVG sources are rendered at high resolution.
- Android icons cover `mdpi` → `xxxhdpi` plus adaptive icon XML; iOS gets a single 1024×1024 universal icon; desktop gets 32/128/256 PNGs, `.ico` and `.icns`.

---

## Web sources: remote URL vs local dist

### Remote URL

```js
web: { url: 'https://app.example.com' }
```

- Android and iOS load the URL directly in their WebView. The desktop shell opens its window at that URL.
- Remote servers must use HTTPS, with one exception for existing HTTP servers: WonderWrap enables cleartext traffic on Android and adds a scoped ATS exception on iOS when the URL uses `http://`.
- No web assets are bundled (the desktop shell embeds only an empty placeholder page), keeping installers minimal.
- External links (`target="_blank"`, `window.open`, non-web schemes) open in the system browser on Android and iOS.

### Local production build

```js
web: { dist: './dist', buildCommand: 'npm run build' }
```

1. If `buildCommand` is set, it runs once per build in the project directory (skip with `--no-web-build` when `dist/` is already fresh).
2. `dist/` is validated and staged into `.wonderwrap/web`.
3. The staged files are embedded into the app:
   - **Android**: served offline from APK assets through a request interceptor at `https://appassets.androidplatform.net/` with SPA fallback to `index.html` for extension-less routes.
   - **iOS**: served offline through a custom `WKURLSchemeHandler` at `wonderwrap://app/index.html` (with CORS headers, correct MIME types, 404s for missing files and SPA fallback).
   - **Desktop**: Tauri's bundled frontend (`frontendDist: '../web'`, window URL `index.html`).

Apps must be single-page apps (or static sites) whose routes work when served from `index.html`. Relative asset paths (Vite's default `base: '/'` works; `./assets/...` is safest for `file`-like schemes) are recommended.

---

## Android

### Requirements and automatic setup

- **JDK 17+** (javac required; `JAVA_HOME` and PATH are inspected, then the WonderWrap cache).
- **Android SDK** with `platform-tools`, `platforms;android-<targetSdk>` and `build-tools;<buildToolsVersion>`. Located via `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the standard Android Studio location, or the WonderWrap cache. Missing packages are installed with `sdkmanager`; if no command-line tools exist, they are downloaded automatically (licences are accepted non-interactively).
- **Gradle 8.13** (pinned, with SHA-256 verification) is downloaded to `~/.wonderwrap/toolchains/gradle-8.13` if no suitable Gradle is already available.

### Outputs

- `apk` → `<slug>-<version>.apk` (signed with APK Signature Scheme v2 by AGP).
- `aab` → `<slug>-<version>.aab` (Android App Bundle for Google Play).

### Size and performance choices

- No AndroidX or third-party dependencies: the activity uses `android.app.Activity` and `android.webkit.WebView` directly.
- Release builds enable `minifyEnabled` (R8) and `shrinkResources` with `proguard-android-optimize.txt` plus rules that preserve readable crash line numbers.
- Adaptive icon foreground/background and the splash logo are the only image assets.
- `org.gradle.parallel=true` and `org.gradle.caching=true` keep rebuilds fast; generated projects are reused between builds in `.wonderwrap/android`.

### Android signing

**Default: automatic local key.** On the first build WonderWrap generates a 2048-bit RSA keystore valid for 10,000 days at `.wonderwrap/keys/android-release.jks` (alias `wonderwrap`) with a random password stored in `.wonderwrap/keys/android-release.password`, and writes `.wonderwrap/android/keystore.properties`. Later builds reuse it, so release builds are upgrade-compatible across runs. `.wonderwrap/` is gitignored. **Back up this key** if you distribute builds outside a store, and keep it private: anyone with the keystore can sign updates as your app.

**Custom keystore** (recommended for Play Store uploads or team builds):

```js
export default {
  // ...
  android: {
    signing: {
      keystore: './keys/upload-keystore.jks',
      keyAlias: 'upload',
      storePasswordEnv: 'ANDROID_STORE_PASSWORD',
      keyPasswordEnv: 'ANDROID_KEY_PASSWORD', // optional: defaults to the keyPasswordEnv value, else the store password
    },
  },
};
```

```bash
ANDROID_STORE_PASSWORD=... ANDROID_KEY_PASSWORD=... npx wonderwrap build android --format apk,aab
```

- `keystore` and `keyAlias` are required. Provide either `storePassword` or `storePasswordEnv` (`storePasswordEnv` avoids committing secrets). For `keyPassword`, use `keyPassword`, `keyPasswordEnv`, or omit it to reuse the store password.
- Missing keystore files, missing env variables and wrong paths fail fast with an explicit message before Gradle runs.
- `keystore.properties` is written inside `.wonderwrap/android/` with file permissions restricted to the current user where supported; it is never copied into `wonderwrap-dist/`.

The generated project can also be opened directly in Android Studio (`.wonderwrap/android`), for example to debug a WebView issue with `adb logcat`.

---

## iOS

- **macOS with Xcode only.** `wonderwrap build ios` on another OS exits with an `UnsupportedHostError`.
- The generated Swift app hosts a `WKWebView` pinned to the window with Auto Layout, back/forward swipe navigation, external-link and custom-scheme handoff to the system, and a launch screen matching your splash colour and logo.
- **Unsigned IPA (default, no Apple account):** `xcodebuild archive` with signing disabled, repackaged with `ditto` into `Payload/App.app`. Unsigned IPAs can be installed on jailbroken devices or re-signed with tools like Sideloadly/AltStore; they cannot be submitted to the App Store as-is.
- **Signed IPA:** set `ios.teamId` (and `ios.exportMethod`) and Xcode exports the IPA with automatic signing (`xcodebuild -exportArchive`). Your team must have the provisioning profiles/certificates available in Xcode.
- `Info.plist` is generated with `CFBundleDisplayName`, bundle id, version/build number, `ITSAppUsesNonExemptEncryption=false`, orientation list (unless `orientation: 'any'`), `UILaunchScreen`, a scoped ATS exception only for `http://` URLs, and `WWRemoteURL` for remote apps or no remote URL for local builds.
- Local web assets are copied into the app bundle (`App/www`) as a folder reference; the `wonderwrap://` scheme handler serves them with SPA fallback.

---

## Desktop (Windows, macOS, Linux)

Desktop apps are generated Tauri v2 shells. The web app is either loaded from your URL or embedded from `web.dist`. The window has sensible defaults (1280×800, minimum 360×480, resizable, centred, theme-coloured background) and a minimal capability set (`core:default` only).

| Target  | Host OS | Formats & Tauri bundles                                        | Toolchains ensured |
| ------- | ------- | -------------------------------------------------------------- | ------------------ |
| Windows | Windows | `exe` → NSIS setup (`-setup.exe`), `msi` → WiX MSI             | MSVC Build Tools, Rust, Tauri CLI |
| macOS   | macOS   | `dmg` → DMG                                                   | Rust, Tauri CLI    |
| Linux   | Linux   | `appimage`, `deb`, `rpm`                                       | Linux WebKitGTK dependencies, Rust, Tauri CLI |

**Compact output**

- `Cargo.toml` release profile: `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`.
- NSIS installers use LZMA compression and per-user install mode (`currentUser`, no administrator prompt).
- Windows uses `downloadBootstrapper` for WebView2: a tiny bootstrapper is embedded and WebView2 (preinstalled on Windows 11 and most Windows 10 machines) is fetched only if missing.
- Only the window and core capabilities are enabled in Tauri: no filesystem, shell or HTTP plugins.

**Windows notes**

- Visual Studio C++ Build Tools ("Desktop development with C++" workload) are required; if missing, WonderWrap installs them with `winget` (large download, may prompt for UAC/reboot).
- Outputs: `demo-app-1.0.0-setup.exe`, `demo-app-1.0.0.msi`.

**macOS notes**

- Xcode command-line tools are required (Xcode is checked for iOS only; the Tauri build uses the system toolchain).
- The DMG is not notarized/signed automatically. Configure `bundle.macOS.signingIdentity` in `.wonderwrap/desktop/src-tauri/tauri.conf.json` directly if you need distribution outside your machine, or sign/notarize the produced DMG with `codesign`/`xcrun notarytool`.

**Linux notes**

- Missing WebKitGTK/GTK packaging libraries are installed automatically when WonderWrap runs as root (euid 0) using `apt-get`, `dnf` or `pacman`; otherwise WonderWrap prints the exact `sudo` install command (and `doctor` shows what is missing). RPM output additionally needs `rpm`/`rpm-build`/`rpm-tools` depending on the distro.
- Outputs: `demo-app-1.0.0.AppImage`, `demo-app-1.0.0.deb`, `demo-app-1.0.0.rpm`.

The first desktop build compiles the Rust dependencies and can take several minutes; later builds reuse Cargo's cache. Build logs are written to `.wonderwrap/logs/desktop-<target>.log`.

---

## Toolchains and automatic setup

WonderWrap keeps downloaded tools in `~/.wonderwrap/toolchains` (override the root with the `WONDERWRAP_HOME` environment variable). System installations are always preferred when usable, so nothing is downloaded twice.

| Tool | Detection | Automatic setup |
| ---- | --------- | --------------- |
| JDK 17+ | `JAVA_HOME`, `java` on PATH (must include `javac`), cache `jdk-17*` | Eclipse Temurin 17 from the Adoptium API |
| Android SDK | `ANDROID_HOME`, `ANDROID_SDK_ROOT`, Android Studio default path, cache `android-sdk` | Command-line tools + `sdkmanager` install of `platform-tools`, `platforms;android-<targetSdk>`, `build-tools;<version>` |
| Gradle 8.13 | `gradle` on PATH (any 8.13+ 8.x release), cache `gradle-8.13` | Official `gradle-8.13-bin.zip` with SHA-256 verification |
| Rust | `cargo`/`rustc` in `CARGO_HOME`/PATH | rustup (`stable` toolchain) |
| Tauri CLI 2 | cache `tauri-cli` | `npm install @tauri-apps/cli@2.13.1` into the cache |
| MSVC Build Tools | `vswhere` (VC Tools component), `cl` on PATH | `winget install` of Visual Studio 2022 Build Tools with the C++ workload |
| Xcode | `xcodebuild` on PATH (macOS only) | Manual: install from the Mac App Store |
| Linux deps | Distro package checks for WebKitGTK 4.1, GTK 3, librsvg, patchelf, etc. + format-specific packaging tools | `apt-get` / `dnf` / `pacman` when running as root; otherwise prints the exact command |

- Tools are installed **on demand** during `build`, unless `autoSetup: false` in the config or `--no-setup` is passed. `wonderwrap setup` pre-installs them.
- When a tool is missing and automatic setup is disabled, the error states exactly what is missing and why it is needed. When installation fails, WonderWrap includes the last lines of the installer output.
- Tool installation never prompts, so it works the same in a terminal and in CI.
- Check the environment for a clean state with `wonderwrap doctor`. It never changes anything.

---

## CI example

Build every target on its native runner with a matrix:

```yaml
name: Build installers

on:
  push:
    tags: ['v*']
  workflow_dispatch:

jobs:
  build:
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: ubuntu-latest
            target: android
          - os: ubuntu-latest
            target: linux
          - os: windows-latest
            target: windows
          - os: macos-latest
            target: macos
          - os: macos-latest
            target: ios
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npx wonderwrap build ${{ matrix.target }} --yes
        env:
          ANDROID_STORE_PASSWORD: ${{ secrets.ANDROID_STORE_PASSWORD }}
          ANDROID_KEY_PASSWORD: ${{ secrets.ANDROID_KEY_PASSWORD }}
      - uses: actions/upload-artifact@v4
        with:
          name: wonderwrap-${{ matrix.target }}
          path: wonderwrap-dist/*
```

Linux runners usually lack the WebKitGTK system packages. Run `npx wonderwrap doctor linux` once to see the exact install command, add it as a `sudo` step before the build, and make sure Rust/Tauri CLI are available (WonderWrap installs those automatically into `~/.wonderwrap`). System packages are only auto-installed when WonderWrap itself runs as root.

---

## Programmatic API

Everything the CLI does is available from Node (ESM):

```js
import { build, loadConfig, ToolchainService } from 'wonderwrap';

const summary = await build({
  cwd: process.cwd(),
  targets: ['android'],
  formats: ['apk', 'aab'],
  logger: undefined, // default console logger
});

console.log(summary.artifacts.map((a) => a.path));
```

`build()` also accepts `targetFormats` (per-target format overrides, e.g. `{ android: ['apk', 'aab'], windows: ['exe', 'msi'] }`) and an `onProgress(event)` callback that receives `start`, `phase`, `target-start`, `target-done`, `target-failed`, `target-skipped` and `done` events. The terminal UI is built on the same events. To embed the TUI itself, call `runTui({ cwd, input, output, ... })`; it returns the exit code and accepts injected `buildFn`, `doctorFn`, `setupFn`, `cleanFn`, `initFn` and `loadConfigFn` for tests.

Useful exports:

- **Config:** `defineConfig`, `loadConfig`, `normalizeConfig`, `resolveConfigPath`, `expandTargets`, `resolveTargetFormats`, `normalizeFormats`, `CONFIG_FILENAMES`
- **Build:** `build`, `hostDefaultTarget`, `hostName`, `prepareWeb`
- **Commands:** `init`, `renderConfigSource`, `doctor`, `setup`, `clean`, `runTui`, `assertInteractive`
- **Toolchains:** `ToolchainService`, `toolLabel`, `linuxDependencyCommands`
- **Drivers:** `defaultRegistry`, `createDriverRegistry`, `BUILTIN_DRIVERS`, `androidDriver`, `iosDriver`, `windowsDriver`, `macosDriver`, `linuxDriver`, `generateAndroidProject`, `generateIosProject`, `generateDesktopProject`, `createTauriConfig`, `desktopBundleTargets`
- **Assets:** `generateAndroidIcons`, `generateIosAssets`, `generateDesktopIcons`
- **Errors / utilities:** `WonderWrapError`, `ConfigError`, `UsageError`, `ToolchainError`, `SetupRequiredError`, `BuildError`, `UnsupportedHostError`, `CancelledError`, `createLogger`, `createSilentLogger`, `VERSION`, `TARGETS`, `TARGET_FORMATS`, `TOOL_VERSIONS`, …
- **Types:** full TypeScript definitions ship in `src/index.d.ts` for both the API and `wonderwrap.config.mjs`.

### Extending with custom drivers

A driver is a small object with an `id`, a `support(platform)` check, the toolchain list it needs and a `build(ctx)` method returning artifacts. Register it ahead of (or instead of) built-ins:

```js
import { build, createDriverRegistry, BUILTIN_DRIVERS, publishArtifact } from 'wonderwrap';

const registry = createDriverRegistry([
  {
    id: 'android',
    label: 'Android (custom)',
    support: () => ({ supported: true }),
    tools: () => [{ id: 'jdk' }, { id: 'gradle' }],
    async build(ctx) {
      // generate/compile your own project and publish the file
      return [await publishArtifact('/path/to/app.apk', ctx.config, 'android', 'apk', ctx.logger)];
    },
  },
]);

await build({ targets: ['android'], registry });
```

`createDriverRegistry(extra)` registers extras by `id`, overriding built-ins with the same id. `build()` also accepts `toolchainFactory`, `shellRunner` and `logger` overrides for embedding in other tools or tests.

---

## Troubleshooting

| Symptom | What to try |
| ------- | ----------- |
| `No WonderWrap config found` | Run `wonderwrap init` in your project, or pass `--config path/to/wonderwrap.config.mjs`. |
| Unknown option / config key error | The message lists supported options and suggests the closest match. |
| Android build failed | Read `.wonderwrap/logs/android.log`; `wonderwrap doctor android` shows which tool or SDK package is missing. |
| `SDK location not found` | Run `wonderwrap setup android` or let auto-setup install the SDK; alternatively set `ANDROID_HOME`. |
| Keystore password missing | Export the variable named by `android.signing.storePasswordEnv`, or set `storePassword`. |
| iOS/macOS/Linux target skipped in `build all` | That platform cannot be built on the current OS. See the skip reason in the summary and use a matching runner or CI. |
| Desktop build fails on Windows | Make sure the Visual Studio C++ workload is installed (`wonderwrap setup windows`); check `.wonderwrap/logs/desktop-windows.log`. |
| Linux build reports missing libraries | Run the printed install command from `doctor`/`build`, or re-run as root so WonderWrap installs them. |
| First desktop build is slow | Rust compiles Tauri and its dependencies once; rebuilds reuse the Cargo cache. |
| Need a clean slate | `wonderwrap clean` (keeps signing keys), `wonderwrap clean --output` (also removes `wonderwrap-dist`), `wonderwrap clean --all` (removes `.wonderwrap`, including keys). |
| Want to see what will happen first | `wonderwrap build all --dry-run` shows targets, skips, tool status and the planned output directory without touching files. In the TUI, press `t` to toggle dry run and `b` to preview the plan for only the selected targets. |
| `The interactive TUI needs a terminal` | Run `wonderwrap tui` directly in a terminal (stdin and stdout must be TTYs and `TERM` must not be `dumb`), or use `wonderwrap build` in scripts and CI. |
| TUI glyphs look wrong in a limited console | Set `WONDERWRAP_ASCII=1` before launching, or pass `--no-color` for plain output. |

Use `--verbose` for debug logging (resolved config, commands, tool paths).

---

## Project layout

```
bin/wonderwrap.js         CLI entry point
src/
  cli.js                  Argument parsing, command dispatch, exit codes
  config.js               Config loading, validation, normalisation
  constants.js            Targets, formats, pinned tool versions
  build.js                Build orchestrator (planning, hooks, summary)
  toolchains.js           Tool detection, installation, cache
  assets.js               Icon/splash rendering (.png, .ico, .icns, Xcode assets)
  web.js                  Web build command + dist staging
  commands/               init, setup, doctor, clean
  tui/                    Interactive terminal UI (keys.js decoder, state.js reducer,
                          render.js screens, index.js runtime)
  drivers/                android, ios, desktop (Tauri), shared helpers, registry
  util/                   exec, fs, zip, download, prompt, colour
  help.js                 CLI help text
  index.js / index.d.ts   Public programmatic API and types
test/                     node:test suites (no extra test dependencies)
docs/                     Static site (home, docs, demo, 404; no build step)
```

Run the tests:

```bash
npm test                 # node --test
npm run test:coverage    # Node's built-in coverage
npm run smoke            # CLI --help
```

---

## Documentation site

The site lives in `docs/` as plain static HTML/CSS/JS with no build step, styled to match [The Wonderland Studio](https://thewonderlandstudio.pages.dev/). It is not deployed automatically. Host the `docs/` folder on any static host, or preview it locally.

- **Pages:** `index.html` (home), `docs.html` (documentation), `demo.html` (in-browser demo). The demo has two sections: a build terminal and a preview browser. Load the built-in sample, drop in HTML files or a folder, unpack a ZIP archive locally, or fetch a public GitHub repo via jsDelivr, then preview it in a sandboxed frame. In the terminal, `wonderwrap build apk`, `wonderwrap build exe` and `wonderwrap build zip` build real download files on your device. Those commands are demo only; the draft buttons also show the real npm and CLI commands to run on your computer. ZIP checksums run on `wonderwrap-pack.wasm`, APK signing uses WebCrypto, and no file leaves the browser. Demo APKs are signed with a public demo key and always use package `dev.wonderwrap.demo` and label `WonderWrap Demo`, so use the CLI for store releases. The portable EXE is a single-file launcher that serves the site on localhost and opens it in an Edge app window on Windows 10 or 11. The demo assets are `wonderwrap-apk-template.bin`, `wonderwrap-exe-launcher.bin` and `wonderwrap-pack.wasm`.
- **Local preview:** run `npx serve docs` (or `python -m http.server --directory docs 8080`) and open the printed URL.

`docs/` is excluded from the npm tarball (see `files` in `package.json`).

---

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. In short: create a branch, keep runtime dependencies minimal (ESM, `node:test`; only `sharp` is used for image work), make sure `npm test` passes, and describe what you verified (real builds on which OS) in the PR. By contributing you agree to the contribution terms in `CONTRIBUTING.md`.

## License

Proprietary software. See [LICENSE](LICENSE). © 2026 TheWonderlandStudio. All rights reserved. This software is closed source; no rights are granted except as expressly permitted by TheWonderlandStudio.
