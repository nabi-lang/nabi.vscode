// Where a file sits in its package: the package root (the directory of the
// nearest nabi.nabion) and the module path `nabi test` names its tests by.
import * as fs from "node:fs";
import * as path from "node:path";
import { workspace } from "vscode";

export const MANIFEST = "nabi.nabion";

// The nearest directory at or above `file`'s that holds nabi.nabion.
export function packageRoot(file: string): string | undefined {
  let dir = path.dirname(file);
  for (;;) {
    if (fs.existsSync(path.join(dir, MANIFEST))) {
      return dir;
    }
    const up = path.dirname(dir);
    if (up === dir) {
      return undefined;
    }
    dir = up;
  }
}

// The module path of `file` in the package at `root`, as test names
// carry it: src/lib.nabi and src/main.nabi are the root (""), src/a/b.nabi
// is `a::b`, tests/it.nabi is `tests::it`. Undefined outside the package.
export function modulePath(root: string, file: string): string | undefined {
  const rel = path.relative(root, file);
  if (rel.startsWith("..") || path.isAbsolute(rel) || path.extname(rel) !== ".nabi") {
    return undefined;
  }
  const parts = rel.slice(0, -".nabi".length).split(path.sep);
  if (parts[0] !== "src") {
    return parts.join("::");
  }
  const mods = parts.slice(1);
  return mods.length === 1 && (mods[0] === "lib" || mods[0] === "main") ? "" : mods.join("::");
}

// The full test name of `name` (its path in the buffer) in `file`.
export function testName(root: string, file: string, name: string): string | undefined {
  const m = modulePath(root, file);
  if (m === undefined) {
    return undefined;
  }
  return m === "" ? name : `${m}::${name}`;
}

// The `nabi` command to run.
export function nabiCommand(): string {
  return workspace.getConfiguration("nabi").get<string>("path", "nabi") || "nabi";
}

// `--features a,b` from nabi.features, or nothing.
export function featureArgs(): string[] {
  const f = workspace.getConfiguration("nabi").get<string[]>("features", []);
  return f.length > 0 ? ["--features", f.join(",")] : [];
}
