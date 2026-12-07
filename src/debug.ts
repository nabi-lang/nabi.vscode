// Debugging: the `nabi` debug type runs `nabi debug`, the toolchain's
// Debug Adapter Protocol server (lldb-dap, or gdb 14+, with Nabi's
// formatters). A configuration's `program` is an executable, a .nabi file
// or a package directory; the adapter builds a file or package first.
//
// The provider offers a launch configuration per package in the workspace,
// and F5 with no launch.json debugs the active file's package (or the lone
// file).
import * as path from "node:path";
import {
  CancellationToken,
  DebugAdapterDescriptor,
  DebugAdapterDescriptorFactory,
  DebugAdapterExecutable,
  DebugConfiguration,
  DebugConfigurationProvider,
  DebugConfigurationProviderTriggerKind,
  DebugSession,
  Disposable,
  ProviderResult,
  WorkspaceFolder,
  debug,
  window,
  workspace,
} from "vscode";
import { nabiCommand, packageRoot } from "./package";
import { packageRoots } from "./tasks";

export const TYPE = "nabi";

// `nabi debug`, with the configuration's `debugger` if it names one.
export class Factory implements DebugAdapterDescriptorFactory {
  createDebugAdapterDescriptor(session: DebugSession): ProviderResult<DebugAdapterDescriptor> {
    const args = ["debug"];
    const which = session.configuration.debugger;
    if (which === "lldb" || which === "gdb") {
      args.push("--debugger", which);
    }
    const adapter = workspace.getConfiguration("nabi").get<string>("debug.adapter", "");
    if (adapter) {
      args.push("--adapter", adapter);
    }
    return new DebugAdapterExecutable(nabiCommand(), args);
  }
}

// The launch configuration of the package at `root` in `folder`.
export function launchConfig(root: string, folder?: WorkspaceFolder): DebugConfiguration {
  const rel = folder ? path.relative(folder.uri.fsPath, root) : "";
  const shown = folder && !rel.startsWith("..") ? path.join("${workspaceFolder}", rel) : root;
  const name = path.basename(root);
  return {
    type: TYPE,
    request: "launch",
    name: `Debug ${name}`,
    program: shown,
    args: [],
    cwd: shown,
  };
}

export class Provider implements DebugConfigurationProvider {
  // One configuration per package in `folder` (all folders without one).
  async provideDebugConfigurations(folder?: WorkspaceFolder): Promise<DebugConfiguration[]> {
    const roots = await packageRoots();
    const configs = roots
      .filter((r) => !folder || workspace.getWorkspaceFolder(r)?.uri.fsPath === folder.uri.fsPath)
      .map((r) => launchConfig(r.fsPath, folder ?? workspace.getWorkspaceFolder(r)));
    if (configs.length > 0) {
      return configs;
    }
    return [
      {
        type: TYPE,
        request: "launch",
        name: "Debug the active file",
        program: "${file}",
        cwd: "${fileDirname}",
      },
    ];
  }

  // F5 without launch.json: the active .nabi file's package, or the file.
  resolveDebugConfiguration(
    folder: WorkspaceFolder | undefined,
    config: DebugConfiguration,
    _token?: CancellationToken
  ): ProviderResult<DebugConfiguration> {
    if (config.type || config.request || config.name) {
      return config;
    }
    const doc = window.activeTextEditor?.document;
    if (!doc || doc.languageId !== "nabi" || doc.uri.scheme !== "file") {
      void window.showInformationMessage("Nabi: open a .nabi file to debug it, or add a launch configuration.");
      return undefined;
    }
    const file = doc.uri.fsPath;
    const root = packageRoot(file);
    if (root) {
      return launchConfig(root, folder ?? workspace.getWorkspaceFolder(doc.uri));
    }
    return {
      type: TYPE,
      request: "launch",
      name: `Debug ${path.basename(file)}`,
      program: file,
      cwd: path.dirname(file),
    };
  }
}

export function register(): Disposable[] {
  const provider = new Provider();
  return [
    debug.registerDebugAdapterDescriptorFactory(TYPE, new Factory()),
    debug.registerDebugConfigurationProvider(TYPE, provider),
    debug.registerDebugConfigurationProvider(
      TYPE,
      { provideDebugConfigurations: (f) => provider.provideDebugConfigurations(f) },
      DebugConfigurationProviderTriggerKind.Dynamic
    ),
  ];
}
