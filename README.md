<img src="https://raw.githubusercontent.com/nabi-lang/nabi/main/assets/icons/icon-512-transparent.png" alt="Nabi" width="96">

# Nabi for Visual Studio Code

[![CI](https://github.com/nabi-lang/nabi.vscode/actions/workflows/ci.yml/badge.svg)](https://github.com/nabi-lang/nabi.vscode/actions/workflows/ci.yml) [![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/nabi-lang.nabi?label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=nabi-lang.nabi) [![Open VSX](https://img.shields.io/open-vsx/v/nabi-lang/nabi?label=Open%20VSX)](https://open-vsx.org/extension/nabi-lang/nabi) [![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)](#license)

Nabi language support: syntax highlighting for `.nabi` and `.nabion`, the
Nabi language server `nabils`, tasks, the Test Explorer and snippets.

## Features

- Syntax highlighting from the [nabi-syntax](https://github.com/nabi-lang/nabi-syntax)
  grammars.
- From `nabils`, over LSP:
  - diagnostics as you type
  - hover
  - completion
  - go to definition
  - find references
  - rename
  - document symbols
  - formatting
  - semantic highlighting of macros, user-defined literal suffixes,
    keywords and operators
  - signature help
  - quick fixes, including `nabi add` for a missing package
  - **Run** above `fn main` and **Run test** above each `#[test]`
  - syntax errors in `.nabion` files such as `nabi.nabion`, and in
    `nabi.lock`
  - in `nabi.nabion` and `nabi.lock`: completion of keys, and of package
    names, versions and features from the cached package index; hover on
    a dependency shows its latest version
- One server for every folder of a multi-root workspace; each file is
  checked against its own package.
- Tasks of type `nabi`: `build`, `check`, `run`, `test`, `fmt` and `lint`
  for each package in the workspace, with a `$nabi` problem matcher for the compiler's
  errors and warnings.
- The Test Explorer: every package's tests from `nabi test --list`, placed
  in their files, run with `nabi test --format=json`.
- Debugging through `nabi debug` (lldb-dap or gdb): breakpoints, stepping,
  Nabi values in the Variables view, stops on panics. See
  [Debugging](#debugging).
- Snippets: `main`, `fn`, `test`, `tests`, `struct`, `enum`, `impl`,
  `implfor`, `trait`, `match`, `if`, `for`, `while`, `loop`.
- **Nabi: Restart the Language Server** and **Nabi: Run the Program** in the
  command palette.

## Install

From the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=nabi-lang.nabi):
search for **Nabi** in the Extensions view, or run

```sh
code --install-extension nabi-lang.nabi
```

VSCodium, Cursor and other editors that use [Open VSX](https://open-vsx.org/extension/nabi-lang/nabi)
find it there under the same id. Each
[release](https://github.com/nabi-lang/nabi.vscode/releases) also carries the
`.vsix`, for `code --install-extension nabi-<version>.vsix` offline.

## Requirements

Install Nabi 0.1 or later so `nabils` is on your `PATH`.

Linux and macOS:

```sh
curl -fsSL https://nabi.sh | sh
```

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -c "[Net.ServicePointManager]::SecurityProtocol = 'Tls12'; irm https://nabi.sh/install.ps1 | iex"
```

More at <https://nabi-lang.org/download>. Without `nabils` you still get
highlighting.

## Settings

| Setting                   | Default    | Description                                                                 |
| ------------------------- | ---------- | --------------------------------------------------------------------------- |
| `nabi.server.path`        | `nabils`   | Path to `nabils`, if it is not on `PATH`.                                   |
| `nabi.server.enable`      | `true`     | Run the language server. Off: highlighting only.                            |
| `nabi.path`               | `nabi`     | The `nabi` command that runs programs, tests and tasks.                     |
| `nabi.checkOn`            | `"change"` | `"change"`: check while typing. `"save"`: check a file once it is saved.    |
| `nabi.inlayHints`         | `true`     | Inlay hints: inferred types, parameter names.                               |
| `nabi.packageDiagnostics` | `true`     | Diagnostics for every file of an open file's package, not only open files. |
| `nabi.cfg`                | `[]`       | Extra `--cfg` flags for every check, as `flag` or `key=value`.              |
| `nabi.features`           | `[]`       | Package features to check with; tasks and tests get them as `--features`.  |
| `nabi.lints`              | `{}`       | Lint levels over the command line's, like `{"dead_code": "allow"}`.         |

A change to `nabi.server.*` restarts the server. The others reach the
server as they change, with no restart; a `nabils` from before settings
ignores them.

## Tasks

The task provider offers `nabi: build`, `check`, `run`, `test`, `fmt` and
`lint` in each package (a directory with `nabi.nabion`). In `tasks.json`:

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "type": "nabi",
      "command": "test",
      "args": ["--threads=1"],
      "cwd": "crates/core",
      "problemMatcher": "$nabi",
      "group": "test"
    }
  ]
}
```

`command` is any `nabi` command; `cwd` is relative to the workspace folder.
`nabi.features` goes to the commands that take `--features` (not `fmt`).

## Debugging

The `nabi` debug type runs `nabi debug`, the toolchain's debug adapter. It
drives lldb-dap (on macOS the Xcode command line tools have it; on Linux the
`lldb` package), or else gdb 14 or later, with Nabi's formatters loaded:
`str`, `List`, `Dict` and the other collections, structs, enums and
`T | none` show as Nabi values.

Press F5 in a `.nabi` file with no `launch.json` to debug its package (or
the lone file). **Run and Debug > create a launch.json file** offers one
configuration per package:

```json
{
  "type": "nabi",
  "request": "launch",
  "name": "Debug app",
  "program": "${workspaceFolder}",
  "args": [],
  "cwd": "${workspaceFolder}"
}
```

`program` is a package directory or a `.nabi` file, which the adapter
builds first (`nabi build`, debug profile; `buildArgs` adds options), or an
executable built with debug info. `"request": "attach"` takes a `pid`. The
**Panics** exception breakpoint, on by default, stops where the program
panics and shows the message. `debugger` (`lldb` or `gdb`) and the setting
`nabi.debug.adapter` pick the debugger. Windows has no lldb-dap by default:
there, debug with Visual Studio and the visualizers `nabic --print natvis`
names.

## Grammars

`syntaxes/nabi.tmLanguage.json` (`source.nabi`) and
`syntaxes/nabion.tmLanguage.json` (`source.nabion`) are copies of the
grammars in [nabi-syntax](https://github.com/nabi-lang/nabi-syntax), at the
commit in `nabi-syntax.rev`. Change them there, then sync:

```sh
node scripts/sync-grammar.mjs --from ../nabi-syntax   # copy from a checkout, pin its HEAD
node scripts/sync-grammar.mjs                         # fetch at the pinned commit
node scripts/sync-grammar.mjs --check                 # what CI runs
```

`r#match` is one word for double-click and word motions.

## Build and test

Node 24 or newer.

```sh
npm ci
npm run compile    # type-check, bundle into out/extension.js
npm test           # start VS Code with the extension on test/fixture
npm run package    # -> nabi-<version>.vsix
code --install-extension nabi-<version>.vsix
```

`npm test` downloads VS Code into `.vscode-test/` (`VSCODE_TEST_CACHE`
moves it) and checks that `nabils` starts, answers hover and reports a
type error as it is typed, that the settings, lens commands and tasks are
there, that the `test` task passes and that the Test Explorer finds the
fixture's test. `NABILS=/path/to/nabils` tests another server.
On Linux without a display, run it under `xvfb-run -a`.

Releasing is in [CONTRIBUTING.md](https://github.com/nabi-lang/nabi.vscode/blob/main/CONTRIBUTING.md).

## License

Licensed under either of
[MIT](https://github.com/nabi-lang/nabi.vscode/blob/main/LICENSE-MIT) or
[Apache-2.0](https://github.com/nabi-lang/nabi.vscode/blob/main/LICENSE-APACHE),
at your option.
