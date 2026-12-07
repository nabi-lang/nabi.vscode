// Runs inside VS Code: the extension starts nabils for a .nabi file, the
// file gets its language, and the server's hover and diagnostics come
// back; the settings, commands, tasks and Test Explorer are in place. The
// fixture is never saved.
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import type { Api } from "../extension";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, f: () => T | undefined, ms = 60000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v !== undefined) {
      return v;
    }
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(200);
  }
}

async function check(name: string, f: () => Promise<void>): Promise<void> {
  await f();
  console.log(`ok   ${name}`);
}

export async function run(): Promise<void> {
  const cfg = vscode.workspace.getConfiguration("nabi");
  if (process.env.NABILS) {
    await cfg.update("server.path", process.env.NABILS, vscode.ConfigurationTarget.Global);
  }
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(folder, "a workspace folder");
  const file = vscode.Uri.file(path.join(folder, "src", "main.nabi"));

  const found = vscode.extensions.getExtension<Api>("nabi-lang.nabi");
  assert.ok(found, "the extension is installed");
  const ext = found;
  const doc = await vscode.workspace.openTextDocument(file);
  await vscode.window.showTextDocument(doc);

  await check("a .nabi file has the nabi language", async () => {
    assert.equal(doc.languageId, "nabi");
  });

  const api = await until("activation", () => (ext.isActive ? ext.exports : undefined));

  await check("nabils starts", async () => {
    const client = await until("a running server", () => (api.client()?.isRunning() ? api.client() : undefined));
    const info = client.initializeResult?.serverInfo;
    assert.equal(info?.name, "nabils");
  });

  await check("nabils answers hover", async () => {
    const pos = new vscode.Position(1, 8);
    let text = "";
    for (let i = 0; i < 100 && text === ""; i++) {
      const hovers =
        (await vscode.commands.executeCommand<vscode.Hover[]>("vscode.executeHoverProvider", file, pos)) ?? [];
      text = hovers
        .flatMap((h) => h.contents)
        .map((c) => (typeof c === "string" ? c : c.value))
        .join("\n");
      if (text === "") {
        await sleep(200);
      }
    }
    assert.match(text, /n: i64/);
  });

  await check("nabils reports a type error as it is typed", async () => {
    const edit = new vscode.WorkspaceEdit();
    edit.insert(file, new vscode.Position(3, 0), '    let bad: i64 = "x";\n');
    assert.ok(await vscode.workspace.applyEdit(edit));
    const diags = await until("diagnostics", () => {
      const d = vscode.languages.getDiagnostics(file);
      return d.length > 0 ? d : undefined;
    });
    assert.ok(
      diags.some((d) => d.range.start.line === 3 && /mismatched types/.test(d.message)),
      JSON.stringify(diags)
    );
    await vscode.commands.executeCommand("workbench.action.files.revert");
  });

  await check("the server settings are contributed and sent", async () => {
    assert.equal(cfg.inspect("checkOn")?.defaultValue, "change");
    assert.equal(cfg.inspect("inlayHints")?.defaultValue, true);
    assert.equal(cfg.inspect("packageDiagnostics")?.defaultValue, true);
    assert.deepEqual(cfg.inspect("cfg")?.defaultValue, []);
    assert.deepEqual(cfg.inspect("features")?.defaultValue, []);
    assert.deepEqual(cfg.inspect("lints")?.defaultValue, {});
    const init = api.client()?.clientOptions.initializationOptions as Record<string, unknown>;
    assert.equal(init.checkOn, "change");
    assert.deepEqual(init.lints, {});
  });

  await check("the code lens commands are registered", async () => {
    const all = await vscode.commands.getCommands(true);
    assert.ok(all.includes("nabi.run") && all.includes("nabi.test"));
  });

  await check("nabils offers Run and Run test lenses, if it serves lenses", async () => {
    if (!api.client()?.initializeResult?.capabilities.codeLensProvider) {
      console.log("     (this nabils serves no code lenses)");
      return;
    }
    let found: string[] = [];
    for (let i = 0; i < 100 && found.length < 2; i++) {
      const got =
        (await vscode.commands.executeCommand<vscode.CodeLens[]>("vscode.executeCodeLensProvider", file)) ?? [];
      found = got.map((l) => l.command?.command ?? "").filter((c) => c.startsWith("nabi."));
      if (found.length < 2) {
        await sleep(200);
      }
    }
    assert.deepEqual(found.sort(), ["nabi.run", "nabi.test"]);
  });

  const manifest = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(folder, "nabi.nabion")));

  await check("a .nabion file has the nabion language", async () => {
    assert.equal(manifest.languageId, "nabion");
  });

  await check("nabils serves .nabion files and nabi.lock", async () => {
    const selector = api.client()?.clientOptions.documentSelector;
    assert.ok(selector);
    assert.ok(vscode.languages.match(selector, manifest) > 0);
    // Outside the fixture: a build there may write its own lock.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nabi-vscode-"));
    const file = path.join(dir, "nabi.lock");
    fs.writeFileSync(file, "Lock {\n    version: 1,\n    packages: [],\n}\n");
    try {
      const lock = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      assert.equal(lock.languageId, "nabion");
      assert.ok(vscode.languages.match(selector, lock) > 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await check("nabils completes nabi.nabion keys, if it serves them", async () => {
    // Manifest completion came with `"` as a trigger character.
    const triggers = api.client()?.initializeResult?.capabilities.completionProvider?.triggerCharacters ?? [];
    if (!triggers.includes('"')) {
      console.log("     (this nabils does not complete manifests)");
      return;
    }
    // Before the closing `}`: the fields not written yet.
    const end = new vscode.Position(manifest.lineCount - 2, 0);
    const list = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      manifest.uri,
      end
    );
    const labels = list.items.map((i) => (typeof i.label === "string" ? i.label : i.label.label));
    assert.ok(labels.includes("description"), JSON.stringify(labels));
    assert.ok(!labels.includes("name"), JSON.stringify(labels));
  });

  await check("the task provider has build, check, run, test, fmt and lint", async () => {
    const tasks = await vscode.tasks.fetchTasks({ type: "nabi" });
    assert.deepEqual(tasks.map((t) => t.name).sort(), ["build", "check", "fmt", "lint", "run", "test"]);
  });

  await check("nabi.features reaches lint but not fmt", async () => {
    const config = vscode.workspace.getConfiguration("nabi");
    await config.update("features", ["extra"], vscode.ConfigurationTarget.Workspace);
    try {
      const tasks = await vscode.tasks.fetchTasks({ type: "nabi" });
      const args = (name: string) => (tasks.find((t) => t.name === name)?.execution as vscode.ProcessExecution).args;
      assert.deepEqual(args("fmt"), ["fmt"]);
      assert.deepEqual(args("lint"), ["lint", "--features", "extra"]);
    } finally {
      await config.update("features", undefined, vscode.ConfigurationTarget.Workspace);
    }
  });

  await check("the test task runs and passes", async () => {
    const task = (await vscode.tasks.fetchTasks({ type: "nabi" })).find((t) => t.name === "test");
    assert.ok(task);
    const code = new Promise<number | undefined>((resolve) => {
      const sub = vscode.tasks.onDidEndTaskProcess((e) => {
        if (e.execution.task.name === "test") {
          sub.dispose();
          resolve(e.exitCode);
        }
      });
    });
    await vscode.tasks.executeTask(task);
    assert.equal(await code, 0);
  });

  await check("the Test Explorer lists the fixture's test", async () => {
    assert.deepEqual(await api.tests(), ["answer"]);
  });

  await check("the nabi debugger offers a launch configuration for the package", async () => {
    const debuggers = ext.packageJSON.contributes.debuggers as { type: string }[];
    assert.deepEqual(
      debuggers.map((d) => d.type),
      ["nabi"]
    );
    const configs = await api.debugConfigurations();
    assert.equal(configs.length, 1, JSON.stringify(configs));
    assert.equal(configs[0].type, "nabi");
    assert.equal(configs[0].request, "launch");
    assert.equal(configs[0].program, "${workspaceFolder}");
  });

  await check("the restart command brings the server back", async () => {
    await vscode.commands.executeCommand("nabi.restartServer");
    await until("a running server", () => (api.client()?.isRunning() ? true : undefined));
  });
}
