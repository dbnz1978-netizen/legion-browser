import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { SandboxWorkspaceService } = require("../dist/main/sandbox/sandbox-workspace-service.js");

async function cleanup(root) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Windows может держать каталог ещё мгновение.
  }
}

function makeService() {
  const root = mkdtempSync(join(tmpdir(), "legion-sandbox-workspace-"));
  const service = new SandboxWorkspaceService({ workspaceRoot: join(root, "Sandbox") });
  return { root, service };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

test("SandboxWorkspaceService: создать job с plan/files, запустить и получить результат", async () => {
  const { root, service } = makeService();
  try {
    const created = service.createJob({
      tabId: "tab-ws",
      plan: {
        kind: "sandbox-plan",
        id: "ws-1",
        files: ["index.html"],
        expect: ["index.html"],
        steps: [
          {
            name: "read",
            cmd: "node -e \"console.log(require('fs').readFileSync('index.html','utf8'))\"",
            timeout: 30
          }
        ],
        timeout: 60
      },
      files: { "index.html": "<h1>workspace</h1>" },
      attachments: { "notes.txt": "заметка" }
    });

    assert.equal(created.tabId, "tab-ws");
    assert.match(created.jobId, /^[0-9a-f-]{36}$/);
    assert.ok(created.root.startsWith(join(root, "Sandbox", "jobs", "tab-ws")));
    assert.equal(existsSync(join(created.paths.files, "index.html")), true);
    assert.equal(existsSync(join(created.paths.files, "sandbox-plan.json")), true);
    assert.equal(existsSync(join(created.paths.attachments, "notes.txt")), true);
    assert.equal(readJson(created.paths.meta).jobId, created.jobId);
    assert.equal(service.status(created.jobId).state, "incoming");
    assert.equal(service.result(created.jobId), null);

    const run = await service.run(created.job);
    assert.equal(run.invocation.outcome, "result");
    assert.match(run.invocation.data.text, /SANDBOX OK/);
    assert.match(run.invocation.data.text, /<h1>workspace<\/h1>/);
    assert.equal(run.status.state, "done");
    assert.equal(run.status.code, "OK");
    assert.equal(run.result.ok, true);
    assert.match(run.report, /SANDBOX OK/);
    assert.equal(existsSync(join(created.paths.work, "index.html")), true);
    assert.equal(existsSync(join(created.paths.work, "attachments", "notes.txt")), true);

    const byId = service.status(created.jobId);
    assert.equal(byId.state, "done");
    assert.equal(byId.resultDelivered, true);
    assert.equal(service.result(created.jobId).code, "OK");
    assert.match(service.report(created.jobId), /workspace/);
  } finally {
    service.dispose();
    await cleanup(root);
  }
});

test("SandboxWorkspaceService: архив из входных данных распаковывается и выполняется", async () => {
  const { root, service } = makeService();
  try {
    const source = join(root, "src");
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, "index.html"), "<h1>from archive</h1>", "utf8");
    const archive = join(root, "bundle.tar");
    execFileSync("tar", ["-cf", archive, "-C", source, "index.html"]);

    const created = service.createJob({
      tabId: "tab-ws-archive",
      plan: {
        kind: "sandbox-plan",
        files: ["index.html"],
        archives: ["bundle.tar"],
        expect: ["index.html"],
        steps: [
          { name: "read", cmd: "node -e \"console.log(require('fs').readFileSync('index.html','utf8'))\"" }
        ]
      },
      archives: { "bundle.tar": readFileSync(archive) }
    });
    assert.equal(existsSync(join(created.paths.archives, "bundle.tar")), true);

    const run = await service.run(created.jobId);
    assert.equal(run.invocation.outcome, "result");
    assert.match(run.invocation.data.text, /SANDBOX OK/);
    assert.match(run.invocation.data.text, /from archive/);
    assert.equal(existsSync(join(created.paths.archives, "bundle.tar")), false);
    assert.equal(readFileSync(join(created.paths.work, "index.html"), "utf8"), "<h1>from archive</h1>");
  } finally {
    service.dispose();
    await cleanup(root);
  }
});

test("SandboxWorkspaceService: отмена incoming-задания даёт JOB_CANCELLED и отчёт", async () => {
  const { root, service } = makeService();
  try {
    const created = service.createJob({
      tabId: "tab-ws-cancel",
      plan: {
        kind: "sandbox-plan",
        steps: [{ name: "noop", cmd: "node -e \"console.log(1)\"" }]
      }
    });

    const outcome = await service.cancel(created.jobId);
    assert.equal(outcome.cancelled, true);
    assert.equal(outcome.code, "JOB_CANCELLED");
    assert.equal(service.status(created.jobId).state, "failed");
    assert.equal(service.status(created.jobId).code, "JOB_CANCELLED");
    assert.match(service.report(created.jobId), /JOB_CANCELLED/);
    assert.equal(service.result(created.jobId).code, "JOB_CANCELLED");

    const delivery = await service.run(created.jobId);
    assert.equal(delivery.invocation.outcome, "result");
    assert.match(delivery.invocation.data.text, /JOB_CANCELLED/);
    assert.equal(service.status(created.jobId).resultDelivered, true);
  } finally {
    service.dispose();
    await cleanup(root);
  }
});

test("SandboxWorkspaceService: небезопасные пути отклоняются до создания задания", async () => {
  const { root, service } = makeService();
  try {
    assert.throws(
      () =>
        service.createJob({
          tabId: "tab-ws-evil",
          plan: { kind: "sandbox-plan", steps: [{ name: "x", cmd: "echo hi" }] },
          files: { "../evil.txt": "x" }
        }),
      /Выход за рабочую папку/
    );
    assert.equal(service.status("tab-ws-evil"), null);
    assert.equal(existsSync(join(root, "Sandbox", "jobs", "tab-ws-evil")), false);
  } finally {
    service.dispose();
    await cleanup(root);
  }
});
