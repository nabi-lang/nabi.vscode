// `nabi.run` and `nabi.test`, the commands of nabils's code lenses: run
// the program of a file, or one test, as a task in the terminal.
import * as path from "node:path";
import { commands, Disposable, tasks, TaskScope, Uri, window, workspace } from "vscode";
import { packageRoot, testName } from "./package";
import { makeTask, TYPE } from "./tasks";

export const RUN = "nabi.run";
export const TEST = "nabi.test";

interface Target {
  uri?: string;
  name?: string;
}

// The file a command is for: its `uri` argument, else the active editor's.
function fileOf(arg: Target | undefined): string | undefined {
  if (arg?.uri) {
    return Uri.parse(arg.uri).fsPath;
  }
  const doc = window.activeTextEditor?.document;
  return doc?.languageId === "nabi" && doc.uri.scheme === "file" ? doc.uri.fsPath : undefined;
}

async function execute(file: string, command: string, args: string[], cwd: string, name: string): Promise<void> {
  const folder = workspace.getWorkspaceFolder(Uri.file(file));
  await tasks.executeTask(makeTask({ type: TYPE, command, args }, folder ?? TaskScope.Workspace, cwd, name));
}

async function run(arg?: Target): Promise<void> {
  const file = fileOf(arg);
  if (!file) {
    void window.showWarningMessage("Nabi: open a .nabi file to run it.");
    return;
  }
  const root = packageRoot(file);
  // A package's program is its src/main.nabi; any other file runs alone.
  if (root && path.relative(root, file) === path.join("src", "main.nabi")) {
    await execute(file, "run", [], root, "run");
  } else {
    const cwd = root ?? path.dirname(file);
    await execute(file, "run", [path.relative(cwd, file)], cwd, `run ${path.basename(file)}`);
  }
}

async function test(arg?: Target): Promise<void> {
  const file = fileOf(arg);
  if (!file || !arg?.name) {
    void window.showWarningMessage("Nabi: run a test from the Run test lens above it.");
    return;
  }
  const root = packageRoot(file);
  const full = root ? testName(root, file, arg.name) : undefined;
  if (root && full !== undefined) {
    await execute(file, "test", ["--exact", full], root, `test ${full}`);
  } else {
    const cwd = path.dirname(file);
    await execute(file, "test", [path.basename(file), "--exact", arg.name], cwd, `test ${arg.name}`);
  }
}

export function register(): Disposable[] {
  return [commands.registerCommand(RUN, run), commands.registerCommand(TEST, test)];
}
