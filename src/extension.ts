// LSP client for nabils. Highlighting is the TextMate grammar; every other
// feature, including the `nabi.add` quick-fix command, is plain LSP. One
// server covers every workspace folder: nabils resolves each file's
// package on its own and asks for the manifest watchers it needs.
//
// The `nabi` settings section goes to the server as initializationOptions,
// in workspace/configuration answers and with each didChangeConfiguration.
// The client says it runs `nabi.run` and `nabi.test` (experimental
// capabilities), so the server offers Run and Run test code lenses.
// Debugging runs `nabi debug` (src/debug.ts).
import { commands, DebugConfiguration, ExtensionContext, tasks, window, workspace } from "vscode";
import {
  ClientCapabilities,
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  StaticFeature,
} from "vscode-languageclient/node";
import * as nabiCommands from "./commands";
import * as nabiDebug from "./debug";
import * as nabiTasks from "./tasks";
import { Explorer } from "./testing";

let client: LanguageClient | undefined;

// What activate() returns: the tests reach the client through it.
export interface Api {
  client(): LanguageClient | undefined;
  tests(): Promise<string[]>;
  debugConfigurations(): Promise<DebugConfiguration[]>;
}

// The settings nabils reads, from section `nabi`.
export function serverSettings(): Record<string, unknown> {
  const cfg = workspace.getConfiguration("nabi");
  return {
    checkOn: cfg.get("checkOn"),
    inlayHints: cfg.get("inlayHints"),
    packageDiagnostics: cfg.get("packageDiagnostics"),
    cfg: cfg.get("cfg"),
    features: cfg.get("features"),
    lints: cfg.get("lints"),
  };
}

// The commands the server's code lenses may name.
const commandsFeature: StaticFeature = {
  fillClientCapabilities(caps: ClientCapabilities): void {
    caps.experimental = {
      ...(caps.experimental as object | undefined),
      commands: { commands: [nabiCommands.RUN, nabiCommands.TEST] },
    };
  },
  initialize(): void {},
  getState: () => ({ kind: "static" }),
  clear(): void {},
};

function start(): void {
  const cfg = workspace.getConfiguration("nabi");
  if (!cfg.get<boolean>("server.enable", true)) {
    return;
  }
  const command = cfg.get<string>("server.path", "nabils") || "nabils";
  // No transport: plain stdio (nabils also accepts a `--stdio` argument).
  const server: ServerOptions = { command };
  const options: LanguageClientOptions = {
    // .nabion files and nabi.lock get syntax errors; in nabi.nabion and
    // nabi.lock, nabils also completes keys and packages from the cached
    // index. A nabils from before nabi-lang/nabi#243 checks nabi.lock as
    // Nabi source.
    documentSelector: [
      { scheme: "file", language: "nabi" },
      { scheme: "file", language: "nabion", pattern: "**/*.nabion" },
      { scheme: "file", language: "nabion", pattern: "**/nabi.lock" },
    ],
    initializationOptions: serverSettings(),
    synchronize: { configurationSection: "nabi" },
  };
  client = new LanguageClient("nabi", "Nabi language server", server, options);
  client.registerFeature(commandsFeature);
  client.start().catch((e) => {
    window.showWarningMessage(
      `Nabi: could not start the language server (${command}). ` +
        `Install the toolchain, or set "nabi.server.path". Highlighting still works. ${e}`
    );
  });
}

async function restart(): Promise<void> {
  const old = client;
  client = undefined;
  await old?.stop();
  start();
}

export function activate(context: ExtensionContext): Api {
  const explorer = new Explorer(() => client);
  context.subscriptions.push(
    commands.registerCommand("nabi.restartServer", restart),
    ...nabiCommands.register(),
    tasks.registerTaskProvider(nabiTasks.TYPE, new nabiTasks.Provider()),
    ...nabiDebug.register(),
    explorer,
    workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("nabi.server")) {
        void restart();
      }
    })
  );
  start();
  return {
    client: () => client,
    tests: () => explorer.names(),
    debugConfigurations: () => new nabiDebug.Provider().provideDebugConfigurations(),
  };
}

export function deactivate(): Thenable<void> | undefined {
  return client?.stop();
}
