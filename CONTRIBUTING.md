# Contributing to WonderWrap

Thanks for your interest in improving WonderWrap! This guide covers how to set up the project, what we expect from changes, and how releases work.

## Ground rules

- **Be kind and constructive.** Discuss ideas and code, not people.
- **Open an issue first for large changes** (new targets, config format changes, new dependencies) so we can agree on the design before you invest time.
- **Small, focused pull requests** are easier to review and land faster than one big "misc changes" PR.
- WonderWrap is proprietary, closed-source software. By contributing, you agree that your contributions become the property of TheWonderlandStudio and may be used, modified and distributed as part of WonderWrap under its [proprietary license](LICENSE) without further notice or compensation. Do not contribute code you do not have the right to assign.

## Development setup

Requirements: Node.js 20.11 or newer and npm. Native toolchains (JDK, Android SDK, Rust, etc.) are **not** needed to develop or run the unit tests.

```bash
git clone https://github.com/TheWonderlandStudio/wonderwrap.git
cd wonderwrap
npm install
npm test            # unit + integration tests (node:test)
npm run test:coverage
npm run smoke       # prints CLI help
node bin/wonderwrap.js --help
```

To use your checkout from another project, run `npm link` in the repository and `wonderwrap ...` anywhere, or call `node /path/to/wonderwrap/bin/wonderwrap.js ...`.

## Project conventions

- **Modern ESM JavaScript only.** No build step, no TypeScript sources. Type definitions live in `src/index.d.ts` and must stay in sync with the public API and config schema.
- **Minimal dependencies.** `sharp` is the only runtime dependency. Test code uses Node's built-in `node:test` and `node:assert/strict`; do not add test frameworks, linters or bundlers without prior discussion.
- **Small, pure helpers where possible.** Version parsers, config normalisation, artifact naming, zip extraction and similar logic are exported so they can be tested directly.
- **Clear, actionable errors.** Throw `WonderWrapError` subclasses (`ConfigError`, `UsageError`, `BuildError`, `ToolchainError`, `SetupRequiredError`, `UnsupportedHostError`, `CancelledError`) with a helpful `hint` when there is a concrete next step. Never print secrets (passwords, keystore contents) to logs or errors.
- **Cross-platform paths.** Use `node:path` and the helpers in `src/util/fs.js` (`toPosix`, `ensureDir`, `writeFileEnsure`, …). Remember Windows needs `.bat`/`.cmd` handling in `src/util/exec.js`. Never use `shell: true` with unsanitised input.
- **Generated projects stay plain and readable.** Drivers under `src/drivers/` write normal Gradle / Xcode / Cargo projects. Keep generated projects free of runtime plugins or dependencies that are not strictly needed, and keep release output compact.
- **Tests for every behaviour change.** Add or update tests in `test/`. Use `test/helpers.js` (`tempDir`, `makeConfig`, `makeDist`, stub runners) and avoid touching the network or real toolchains in tests.
- **No unrelated reformatting.** Match the existing style (2-space indent, single quotes, semicolons, trailing commas in multiline literals).
- **Keep the TUI dependency-free and testable.** Terminal logic belongs in `state.js` (pure reducer returning `{ state, effect }`), `render.js` (state → lines) and `keys.js` (byte chunks → key names); `index.js` only wires I/O and effects. New keys, screens or progress events need reducer tests in `test/tui-state.test.js`, render tests in `test/tui-render.test.js` and, when they touch terminal I/O, fake-TTY tests in `test/tui-runtime.test.js`. Runtime tests must pass an explicit `platform` to `runTui` (or pin it in the helper) so they behave the same on Linux, macOS and Windows CI.
- **Stay monochrome.** The TUI's visual language mirrors [The Wonderland Studio](https://thewonderlandstudio.pages.dev/): bold, dim, underline and inverse-video only, with no foreground colour hues. Use the styler helpers in `render.js` (`st.brand` for inverse pills, `st.bold`, `st.dim`, `st.underline`, `st.red`) instead of raw ANSI codes, and keep `--no-color` output free of escape sequences.

### Layout

| Path | Responsibility |
| ---- | -------------- |
| `bin/wonderwrap.js` | Executable shim that calls `runCli` and sets the exit code |
| `src/cli.js` | Argument parsing (`parseCommandArgs`), command dispatch, exit codes |
| `src/commands/` | `init`, `setup`, `doctor`, `clean` implementations |
| `src/config.js` | Config discovery, loading, validation, normalisation, target/format expansion |
| `src/build.js` | Build orchestrator: planning, toolchains, hooks, per-target execution, summary |
| `src/toolchains.js` | `ToolchainService`: detection (`check`), installation (`ensure`), Linux dependency mapping |
| `src/web.js` | Running `web.buildCommand` and staging `web.dist` |
| `src/assets.js` | Icon/splash rendering: Android densities, Xcode assets, `.ico`, `.icns` |
| `src/tui/` | Interactive terminal UI: `keys.js` key decoder, `state.js` pure reducer, `render.js` screens and ANSI helpers, `index.js` runtime (`runTui`, `assertInteractive`) |
| `src/drivers/` | Target drivers (`android.js`, `ios.js`, `desktop.js`), shared helpers and the registry |
| `src/util/` | Process execution, file system helpers, zip extraction, downloads, prompts, colour parsing |
| `src/index.js` / `src/index.d.ts` | Public programmatic API and TypeScript definitions |
| `test/` | `node:test` suites, one file per area |

### Adding a target driver

1. Implement a driver object: `{ id, label, support(platform), tools({ config, formats }), build(ctx) }`.
2. `support(platform)` must return `{ supported: true }` or `{ supported: false, reason }`. Use `supportFor` from `src/drivers/shared.js`.
3. `tools()` lists tool IDs understood by `ToolchainService` (add new inspect/install methods there if needed).
4. `build(ctx)` generates a project under `config.workDir`, runs the native toolchain with a captured-output runner, writes a log via `writeBuildLog`, and publishes artifacts with `publishArtifact` so naming and `wonderwrap-dist/` handling stay consistent.
5. Register the driver in `src/drivers/index.js`, add it to `TARGETS`/`TARGET_FORMATS`/`DEFAULT_FORMATS`/`TARGET_ALIASES` in `src/constants.js`, update `src/config.js` normalisation and `src/index.d.ts`.
6. Add tests with a stub runner and update the README.

## Testing real builds

Unit tests use stub runners and never download toolchains. Before opening a PR that changes a driver or `toolchains.js`, it helps a lot to run a real build on the affected OS and say so in the PR description:

```bash
mkdir /tmp/ww-smoke && cd /tmp/ww-smoke
node /path/to/wonderwrap/bin/wonderwrap.js init --yes --name "Smoke App" --package-id com.example.smoke --url https://example.com --no-color
node /path/to/wonderwrap/bin/wonderwrap.js build android --no-color
```

Mention which target(s), OS, Node version and whether you tested a remote URL and/or a local `dist` build. If you could not test a platform (for example iOS without a Mac), say so explicitly. Honest "untested on X" notes are much better than silence.

## Commit and pull request guidelines

- Branch from `main` (e.g. `feat/android-aab-signing`, `fix/windows-bat-paths`).
- Write imperative, scoped commit messages, for example:
  - `android: shrink release resources with R8`
  - `cli: reject --format with multiple targets`
  - `docs: document custom Android signing`
- Keep `npm test` green and run `npm pack --dry-run` if you touch `package.json` or the `files` list.
- In the PR description, cover: what changed and why, how you tested it, and any follow-ups or known limitations.
- Do not include generated build output, `node_modules`, real keystores or real signing passwords.

## Releases (maintainers)

1. Update `VERSION` in `src/constants.js` and `version` in `package.json` (kept in sync).
2. Update `README.md` if behaviour or options changed; commit as `chore: release vX.Y.Z`.
3. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. The **Release** GitHub Actions workflow runs the test suite, publishes to npm with provenance (`NPM_TOKEN` repository secret required) and creates a GitHub release with generated notes.
