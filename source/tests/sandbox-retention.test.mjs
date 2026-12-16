import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  SandboxJobStore,
  SANDBOX_JOB_BUCKETS,
  SANDBOX_JOB_RETENTION_MS,
  SANDBOX_JOB_MAX_PER_TAB,
  SANDBOX_JOB_MAX_BYTES,
  SANDBOX_STALE_RUNNING_MS,
  SANDBOX_JOB_CLEANUP_INTERVAL_MS
} = require("../dist/main/sandbox/sandbox-job-store.js");

async function cleanup(root) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Windows может держать каталог ещё мгновение.
  }
}

function makeWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "legion-sandbox-retention-"));
  const workspace = join(root, "Sandbox");
  mkdirSync(workspace, { recursive: true });
  return { root, workspace };
}

test("старые завершённые задания удаляются, активные и свежие остаются", async () => {
  const { root, workspace } = makeWorkspace();
  const base = Date.now();
  let clock = base - 25 * 60 * 60 * 1000;
  const store = new SandboxJobStore({ root: workspace, now: () => clock });
  try {
    const oldDone = store.create("tab-ret");
    writeFileSync(join(oldDone.paths.files, "old.bin"), "old", "utf8");
    store.updateStatus(oldDone, {
      state: "done",
      finishedAt: new Date(clock).toISOString(),
      code: "OK"
    });

    const oldFailed = store.create("tab-ret");
    store.updateStatus(oldFailed, {
      state: "failed",
      finishedAt: new Date(clock).toISOString(),
      code: "EXECUTION_FAILED",
      error: "старая ошибка"
    });

    const oldIncoming = store.create("tab-ret-2");

    clock = base - 3 * 60 * 60 * 1000;
    const oldRunning = store.create("tab-ret-3");
    store.updateStatus(oldRunning, {
      state: "running",
      startedAt: new Date(clock).toISOString()
    });

    clock = base;
    const freshDone = store.create("tab-ret-4");
    store.updateStatus(freshDone, {
      state: "done",
      finishedAt: new Date(clock).toISOString(),
      code: "OK"
    });

    const sweep = store.cleanupExpired(clock);
    assert.equal(sweep.stale, 1, "зависшее running-задание становится stale");
    assert.equal(sweep.removed, 2, "удаляются только старые done/failed");
    assert.equal(existsSync(oldDone.root), false);
    assert.equal(existsSync(oldFailed.root), false);
    assert.equal(existsSync(oldIncoming.root), true, "incoming не удаляется");
    assert.equal(existsSync(oldRunning.root), true, "running не удаляется в этом проходе");
    assert.equal(existsSync(freshDone.root), true, "свежее задание остаётся");
    assert.equal(store.readJob(oldRunning.root).status.state, "stale");
    assert.equal(store.readJob(oldRunning.root).status.code, "JOB_STALE");

    clock += SANDBOX_JOB_RETENTION_MS + 60_000;
    const second = store.cleanupExpired(clock);
    assert.ok(second.removed >= 1, "stale удаляется через 24ч после finishedAt");
    assert.equal(existsSync(oldRunning.root), false);
    assert.equal(existsSync(oldIncoming.root), true, "incoming живёт до начала нового задания");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("лимит количества оставляет последние завершённые задания и не трогает активные", async () => {
  const { root, workspace } = makeWorkspace();
  let clock = Date.now() - 10_000;
  const store = new SandboxJobStore({
    root: workspace,
    now: () => clock,
    maxJobsPerTab: 2,
    maxBytes: Number.MAX_SAFE_INTEGER
  });
  try {
    const active = store.create("tab-cap");
    const jobs = [];
    for (let index = 0; index < 4; index += 1) {
      clock += 1000;
      const job = store.create("tab-cap");
      store.updateStatus(job, {
        state: "done",
        finishedAt: new Date(clock).toISOString(),
        code: "OK"
      });
      jobs.push(job);
    }

    const result = store.cleanupExpired(clock + 1000);
    assert.equal(result.removed, 2);
    assert.equal(existsSync(jobs[0].root), false);
    assert.equal(existsSync(jobs[1].root), false);
    assert.equal(existsSync(jobs[2].root), true);
    assert.equal(existsSync(jobs[3].root), true);
    assert.equal(existsSync(active.root), true, "incoming не считается завершённым и не удаляется");
    assert.equal(store.readJob(active.root).status.state, "incoming");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("лимит размера удаляет старые задания, сохраняя последнее", async () => {
  const { root, workspace } = makeWorkspace();
  let clock = Date.now() - 10_000;
  const store = new SandboxJobStore({
    root: workspace,
    now: () => clock,
    maxJobsPerTab: 50,
    maxBytes: 1
  });
  try {
    const jobs = [];
    for (let index = 0; index < 3; index += 1) {
      clock += 1000;
      const job = store.create("tab-size");
      writeFileSync(join(job.paths.files, "payload.bin"), Buffer.alloc(1024));
      store.updateStatus(job, {
        state: "done",
        finishedAt: new Date(clock).toISOString(),
        code: "OK"
      });
      jobs.push(job);
    }

    const result = store.cleanupExpired(clock + 1000);
    assert.equal(result.removed, 2);
    assert.equal(existsSync(jobs[0].root), false);
    assert.equal(existsSync(jobs[1].root), false);
    assert.equal(existsSync(jobs[2].root), true, "последнее завершённое задание сохраняется");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("clearTab удаляет задания вкладки, но не трогает running", async () => {
  const { root, workspace } = makeWorkspace();
  const store = new SandboxJobStore({ root: workspace });
  try {
    const done = store.create("tab-clear");
    store.updateStatus(done, {
      state: "done",
      finishedAt: new Date().toISOString(),
      code: "OK"
    });
    const incoming = store.create("tab-clear");
    const running = store.create("tab-clear");
    store.updateStatus(running, {
      state: "running",
      startedAt: new Date().toISOString()
    });

    const cleared = store.clearTab("tab-clear");
    assert.equal(cleared.removed, 2);
    assert.ok(cleared.bytes > 0);
    assert.equal(existsSync(done.root), false);
    assert.equal(existsSync(incoming.root), false);
    assert.equal(existsSync(running.root), true);
    assert.equal(store.readJob(running.root).status.state, "running");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("окна хранения и лимиты по умолчанию заданы", () => {
  assert.equal(SANDBOX_JOB_RETENTION_MS, 24 * 60 * 60 * 1000);
  assert.equal(SANDBOX_STALE_RUNNING_MS, 2 * 60 * 60 * 1000);
  assert.equal(SANDBOX_JOB_CLEANUP_INTERVAL_MS, 60 * 60 * 1000);
  assert.equal(SANDBOX_JOB_MAX_PER_TAB, 50);
  assert.equal(SANDBOX_JOB_MAX_BYTES, 2 * 1024 * 1024 * 1024);
  assert.deepEqual(
    [...SANDBOX_JOB_BUCKETS],
    ["files", "archives", "attachments", "plan", "unpacked", "work", "outbox"]
  );
});
