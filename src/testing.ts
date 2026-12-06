// The Test Explorer: one item per package, its modules and their tests.
// `nabi test --list --format=json` finds every test of a package; the
// Run test lenses of nabils place the tests of open files at once, with
// their exact ranges. A run is `nabi test --format=json`, its records
// reporting each test.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  CancellationToken,
  Disposable,
  Location,
  Position,
  Range,
  TestController,
  TestItem,
  TestMessage,
  TestRun,
  TestRunProfileKind,
  TestRunRequest,
  tests,
  TextDocument,
  Uri,
  workspace,
} from "vscode";
import type { LanguageClient } from "vscode-languageclient/node";
import { featureArgs, MANIFEST, modulePath, nabiCommand, packageRoot, testName } from "./package";
import { packageRoots } from "./tasks";
import { TEST } from "./commands";

// A record of `nabi test --format=json`.
interface NabiRecord {
  type?: string;
  name?: string;
  result?: string;
  reason?: string;
  ms?: number;
  ignored?: boolean;
}

// What a `nabi` run printed and how it ended.
interface Output {
  code: number | null;
  records: NabiRecord[];
  stderr: string;
}

// Run `nabi args` in `cwd`; stderr goes to `log` as it comes.
function nabi(args: string[], cwd: string, token?: CancellationToken, log?: (s: string) => void): Promise<Output> {
  return new Promise((resolve) => {
    const child = spawn(nabiCommand(), args, { cwd, env: { ...process.env, NO_COLOR: "1" } });
    const records: NabiRecord[] = [];
    let stdout = "";
    let stderr = "";
    const take = (all: boolean) => {
      const lines = stdout.split("\n");
      stdout = all ? "" : lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim().startsWith("{")) {
          try {
            records.push(JSON.parse(line) as NabiRecord);
          } catch {
            // Not a record: the program's own output.
          }
        }
      }
    };
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
      take(false);
    });
    child.stderr.on("data", (d: Buffer) => {
      const s = d.toString();
      stderr += s;
      log?.(s);
    });
    const stop = token?.onCancellationRequested(() => child.kill());
    child.on("error", (e) => {
      stop?.dispose();
      resolve({ code: -1, records, stderr: `${stderr}${e.message}\n` });
    });
    child.on("close", (code) => {
      stop?.dispose();
      take(true);
      resolve({ code, records, stderr });
    });
  });
}

// `^` and the regex characters of a test filter, escaped.
function escapeFilter(s: string): string {
  return s.replace(/[\\^$.*+?]/g, "\\$&");
}

export class Explorer implements Disposable {
  private readonly ctl: TestController;
  private readonly subs: Disposable[] = [];
  // Item data: the package root and the full name ("" for a package).
  private readonly data = new WeakMap<TestItem, { root: string; name: string; test: boolean }>();
  // Package roots `nabi test --list` has listed.
  private readonly listed = new Set<string>();

  constructor(private readonly client: () => LanguageClient | undefined) {
    this.ctl = tests.createTestController("nabi", "Nabi");
    this.ctl.resolveHandler = async (item) => {
      if (!item) {
        await this.discover();
        await Promise.all(workspace.textDocuments.map((d) => this.fromLenses(d)));
      }
    };
    this.ctl.refreshHandler = () => this.discover(true);
    this.ctl.createRunProfile("Run", TestRunProfileKind.Run, (req, token) => this.run(req, token), true);
    this.subs.push(
      this.ctl,
      workspace.onDidOpenTextDocument((d) => void this.fromLenses(d)),
      workspace.onDidSaveTextDocument((d) => void this.fromLenses(d))
    );
    const watcher = workspace.createFileSystemWatcher(`**/${MANIFEST}`);
    watcher.onDidCreate(() => void this.discover());
    watcher.onDidDelete(() => void this.discover());
    this.subs.push(watcher);
  }

  // The full names of the tests found, after a discovery (for the tests).
  async names(): Promise<string[]> {
    await this.discover();
    const out: string[] = [];
    const walk = (item: TestItem) => {
      const d = this.data.get(item);
      if (d?.test && item.children.size === 0) {
        out.push(d.name);
      }
      item.children.forEach(walk);
    };
    this.ctl.items.forEach(walk);
    return out.sort();
  }

  dispose(): void {
    for (const d of this.subs) {
      d.dispose();
    }
  }

  // The item of package `root`, made if needed.
  private packageItem(root: string): TestItem {
    const id = Uri.file(root).toString();
    let item = this.ctl.items.get(id);
    if (!item) {
      item = this.ctl.createTestItem(id, path.basename(root), Uri.file(path.join(root, MANIFEST)));
      this.data.set(item, { root, name: "", test: false });
      this.ctl.items.add(item);
    }
    return item;
  }

  // The item of test `name` in package `root`, made with its modules if
  // needed; `uri` and `range` place it when given.
  private testItem(root: string, name: string, uri?: Uri, range?: Range): TestItem {
    let parent = this.packageItem(root);
    const parts = name.split("::");
    let prefix = "";
    parts.forEach((part, i) => {
      prefix = prefix === "" ? part : `${prefix}::${part}`;
      const id = `${parent.id}::${part}`;
      let item = parent.children.get(id);
      if (!item) {
        item = this.ctl.createTestItem(id, part);
        this.data.set(item, { root, name: prefix, test: i === parts.length - 1 });
        parent.children.add(item);
      }
      parent = item;
    });
    if (uri && range) {
      // A test item carries its uri from creation; replace it to place it.
      if (parent.uri?.toString() !== uri.toString()) {
        const placed = this.ctl.createTestItem(parent.id, parent.label, uri);
        placed.range = range;
        this.data.set(placed, { root, name, test: true });
        parent.parent?.children.add(placed);
        return placed;
      }
      parent.range = range;
    }
    return parent;
  }

  // Every package's tests from `nabi test --list` (`force`: those listed
  // before too).
  private async discover(force = false): Promise<void> {
    const roots = (await packageRoots()).map((u) => u.fsPath);
    const known = new Set(roots.map((r) => Uri.file(r).toString()));
    this.ctl.items.forEach((item) => {
      if (!known.has(item.id)) {
        this.ctl.items.delete(item.id);
        this.listed.delete(Uri.parse(item.id).fsPath);
      }
    });
    await Promise.all(
      roots.map(async (root) => {
        const item = this.packageItem(root);
        if (this.listed.has(root) && !force) {
          return;
        }
        this.listed.add(root);
        item.busy = true;
        const out = await nabi(["test", "--list", "--format=json", ...featureArgs()], root);
        item.busy = false;
        const listed = out.records.filter((r) => r.type === "listed" && r.name);
        item.error = out.code === 0 ? undefined : out.stderr.trim() || `nabi test --list exited with ${out.code}`;
        const names = new Set(listed.map((r) => r.name as string));
        prune(item, names, this.data);
        for (const r of listed) {
          const name = r.name as string;
          const t = this.testItem(root, name);
          if (!t.uri) {
            const at = locate(root, name);
            if (at) {
              this.testItem(root, name, at.uri, at.range);
            }
          }
        }
      })
    );
  }

  // The tests of open buffer `doc`, from the server's Run test lenses.
  private async fromLenses(doc: TextDocument): Promise<void> {
    const client = this.client();
    if (doc.languageId !== "nabi" || doc.uri.scheme !== "file" || !client?.isRunning()) {
      return;
    }
    if (!client.initializeResult?.capabilities.codeLensProvider) {
      return;
    }
    const root = packageRoot(doc.uri.fsPath);
    if (!root) {
      return;
    }
    type Lens = { range: unknown; command?: { command: string; arguments?: { name?: string }[] } };
    let lenses: Lens[] | null;
    try {
      lenses = await client.sendRequest<Lens[] | null>("textDocument/codeLens", {
        textDocument: { uri: client.code2ProtocolConverter.asUri(doc.uri) },
      });
    } catch {
      return;
    }
    for (const lens of lenses ?? []) {
      const name = lens.command?.command === TEST ? lens.command.arguments?.[0]?.name : undefined;
      const full = name ? testName(root, doc.uri.fsPath, name) : undefined;
      if (full !== undefined) {
        this.testItem(root, full, doc.uri, client.protocol2CodeConverter.asRange(lens.range as never));
      }
    }
  }

  private async run(req: TestRunRequest, token: CancellationToken): Promise<void> {
    const run = this.ctl.createTestRun(req);
    // Package root -> the filters to run there (none: every test).
    const jobs = new Map<string, { filter?: string; exact?: boolean; items: TestItem[] }[]>();
    const add = (item: TestItem) => {
      const d = this.data.get(item);
      if (!d || req.exclude?.includes(item)) {
        return;
      }
      const list = jobs.get(d.root) ?? [];
      jobs.set(d.root, list);
      if (d.name === "") {
        list.push({ items: [item] });
      } else if (d.test && item.children.size === 0) {
        list.push({ filter: d.name, exact: true, items: [item] });
      } else {
        list.push({ filter: `^${escapeFilter(d.name)}::`, items: [item] });
      }
      enqueue(run, item);
    };
    if (req.include) {
      req.include.forEach(add);
    } else {
      this.ctl.items.forEach(add);
    }
    for (const [root, list] of jobs) {
      for (const job of list) {
        if (token.isCancellationRequested) {
          break;
        }
        await this.runJob(run, root, job, token);
      }
    }
    run.end();
  }

  private async runJob(
    run: TestRun,
    root: string,
    job: { filter?: string; exact?: boolean; items: TestItem[] },
    token: CancellationToken
  ): Promise<void> {
    const args = ["test", "--format=json", ...featureArgs()];
    if (job.exact) {
      args.push("--exact");
    }
    if (job.filter) {
      args.push(job.filter);
    }
    const log = (s: string) => run.appendOutput(s.replace(/\r?\n/g, "\r\n"));
    log(`$ nabi ${args.join(" ")}\n`);
    const out = await nabi(args, root, token, log);
    let seen = 0;
    for (const r of out.records) {
      if (r.type !== "case" || !r.name) {
        continue;
      }
      seen++;
      const item = this.testItem(root, r.name);
      const took = r.ms;
      switch (r.result) {
        case "ok":
          run.passed(item, took);
          break;
        case "ignored":
          run.skipped(item);
          break;
        default: {
          const msg = new TestMessage(r.reason || r.result || "failed");
          if (item.uri && item.range) {
            msg.location = new Location(item.uri, item.range);
          }
          run.failed(item, msg, took);
        }
      }
    }
    if (seen === 0 && out.code !== 0 && !token.isCancellationRequested) {
      // The build failed, or nabi did not start: nothing ran.
      const msg = new TestMessage(out.stderr.trim() || `nabi test exited with ${out.code}`);
      for (const item of job.items) {
        run.errored(item, msg);
      }
    }
  }
}

// Mark `item` and the tests under it enqueued.
function enqueue(run: TestRun, item: TestItem): void {
  run.enqueued(item);
  item.children.forEach((c) => enqueue(run, c));
}

// Drop the tests under `item` that `names` no longer has, and the modules
// left empty.
function prune(
  item: TestItem,
  names: Set<string>,
  data: WeakMap<TestItem, { root: string; name: string; test: boolean }>
): void {
  item.children.forEach((c) => {
    const d = data.get(c);
    if (d?.test && c.children.size === 0) {
      if (!names.has(d.name)) {
        item.children.delete(c.id);
      }
      return;
    }
    prune(c, names, data);
    if (c.children.size === 0) {
      item.children.delete(c.id);
    }
  });
}

// Where test `name` of the package at `root` most likely is: the file of
// its longest module path that exists, at the line of `fn <last part>`.
function locate(root: string, name: string): { uri: Uri; range: Range } | undefined {
  const parts = name.split("::");
  const fn = parts[parts.length - 1];
  for (let k = parts.length - 1; k >= 0; k--) {
    const mods = parts.slice(0, k);
    const candidates =
      k === 0
        ? [path.join(root, "src", "lib.nabi"), path.join(root, "src", "main.nabi")]
        : mods[0] === "tests"
          ? [path.join(root, ...mods) + ".nabi"]
          : [path.join(root, "src", ...mods) + ".nabi"];
    for (const file of candidates) {
      let text: string;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        continue;
      }
      if (modulePath(root, file) === undefined) {
        continue;
      }
      const lines = text.split(/\r?\n/);
      const re = new RegExp(`\\bfn\\s+${fn.replace(/[^\w]/g, "")}\\b`);
      const line = lines.findIndex((l) => re.test(l));
      if (line >= 0) {
        const col = lines[line].search(re);
        return { uri: Uri.file(file), range: new Range(new Position(line, col), new Position(line, lines[line].length)) };
      }
    }
  }
  return undefined;
}
