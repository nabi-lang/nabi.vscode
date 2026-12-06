// Tasks of type `nabi`: `nabi build`, `check`, `run`, `test`, `fmt` and
// `lint` in each package of the workspace, and the ones tasks.json
// declares. Their output goes through the `$nabi` problem matcher.
import * as path from "node:path";
import {
  ProcessExecution,
  Task,
  TaskDefinition,
  TaskGroup,
  TaskProvider,
  TaskScope,
  Uri,
  workspace,
  WorkspaceFolder,
} from "vscode";
import { featureArgs, MANIFEST, nabiCommand } from "./package";

export const TYPE = "nabi";
export const COMMANDS = ["build", "check", "run", "test", "fmt", "lint"] as const;

// The commands that take `--features`; `nabi fmt` and `clean` reject it.
const FEATURED = new Set(["build", "run", "dev", "check", "test", "bench", "lint", "fix", "doc", "emit", "install"]);

export interface NabiTask extends TaskDefinition {
  command: string;
  args?: string[];
  // The directory to run in; relative paths are from the workspace folder.
  cwd?: string;
}

// The task `def` in `cwd`, for `scope`.
export function makeTask(def: NabiTask, scope: WorkspaceFolder | TaskScope, cwd: string, name?: string): Task {
  const features = FEATURED.has(def.command) ? featureArgs() : [];
  const args = [def.command, ...features, ...(def.args ?? [])];
  const exec = new ProcessExecution(nabiCommand(), args, { cwd });
  const task = new Task(def, scope, name ?? [def.command, ...(def.args ?? [])].join(" "), "nabi", exec, "$nabi");
  if (def.command === "build" || def.command === "check" || def.command === "lint") {
    task.group = TaskGroup.Build;
  } else if (def.command === "test") {
    task.group = TaskGroup.Test;
  }
  return task;
}

// The package roots in the workspace, at most `max`.
export async function packageRoots(max = 50): Promise<Uri[]> {
  const found = await workspace.findFiles(`**/${MANIFEST}`, "**/{target,node_modules,.git}/**", max);
  return found.map((u) => Uri.file(path.dirname(u.fsPath))).sort((a, b) => a.fsPath.localeCompare(b.fsPath));
}

export class Provider implements TaskProvider {
  async provideTasks(): Promise<Task[]> {
    const roots = await packageRoots();
    const tasks: Task[] = [];
    for (const root of roots) {
      const folder = workspace.getWorkspaceFolder(root);
      if (!folder) {
        continue;
      }
      const rel = path.relative(folder.uri.fsPath, root.fsPath);
      for (const command of COMMANDS) {
        const def: NabiTask = { type: TYPE, command };
        if (rel !== "") {
          def.cwd = rel;
        }
        const name = rel === "" ? command : `${command} (${rel.split(path.sep).join("/")})`;
        tasks.push(makeTask(def, folder, root.fsPath, name));
      }
    }
    return tasks;
  }

  resolveTask(task: Task): Task | undefined {
    const def = task.definition as NabiTask;
    if (typeof def.command !== "string") {
      return undefined;
    }
    const folder = typeof task.scope === "object" ? task.scope : workspace.workspaceFolders?.[0];
    const base = folder?.uri.fsPath ?? process.cwd();
    const cwd = def.cwd ? path.resolve(base, def.cwd) : base;
    return makeTask(def, folder ?? TaskScope.Workspace, cwd, task.name);
  }
}
