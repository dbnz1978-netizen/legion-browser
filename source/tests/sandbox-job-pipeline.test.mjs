import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { deflateRawSync } from "node:zlib";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { SandboxJobStore, SANDBOX_JOB_RETENTION_MS } = require("../dist/main/sandbox/sandbox-job-store.js");
const { SandboxJobRunner } = require("../dist/main/sandbox/sandbox-job-runner.js");
const { extractArchiveToDirectory } = require("../dist/main/sandbox/sandbox-archive.js");

async function cleanup(root) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Windows can keep the working folder locked for a moment.
  }
}

function makeStore(folder, options = {}) {
  return new SandboxJobStore({
    getFolderPath: () => folder,
    listFolderPaths: () => [folder],
    ...options
  });
}

function makeSession() {
  const root = mkdtempSync(join(tmpdir(), "msb-job-pipeline-"));
  const folder = join(root, "session");
  mkdirSync(folder, { recursive: true });
  return { root, folder };
}

function taggedPlan(overrides = {}) {
  return {
    kind: "sandbox-plan",
    id: "plan-1",
    steps: [{ name: "check", cmd: 'node -e "console.log(\'ok\')"', timeout: 30 }],
    expect: [],
    timeout: 60,
    ...overrides
  };
}

function writePlan(job, plan, name = "sandbox-plan.json") {
  writeFileSync(join(job.paths.files, name), JSON.stringify(plan), "utf8");
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function cp866(name) {
  const bytes = [];
  for (const character of name) {
    const code = character.codePointAt(0);
    if (code < 0x80) {
      bytes.push(code);
      continue;
    }
    if (code >= 0x410 && code <= 0x42f) {
      bytes.push(0x80 + (code - 0x410));
      continue;
    }
    if (code >= 0x430 && code <= 0x43f) {
      bytes.push(0xa0 + (code - 0x430));
      continue;
    }
    if (code >= 0x440 && code <= 0x44f) {
      bytes.push(0xe0 + (code - 0x440));
      continue;
    }
    if (code === 0x401) bytes.push(0xf0);
    else if (code === 0x451) bytes.push(0xf1);
    else bytes.push(0x5f);
  }
  return Buffer.from(bytes);
}

/**
 * Minimal ZIP writer used by the tests to produce normal, Cyrillic, symlink,
 * password and oversized-declaration archives without external tools.
 */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ""), "utf8");
    const utf8 = entry.encoding !== "cp866";
    const nameBytes = utf8 ? Buffer.from(entry.name, "utf8") : cp866(entry.name);
    const compressed = deflateRawSync(data);
    const useDeflate = entry.store !== true && compressed.length < data.length;
    const stored = useDeflate ? compressed : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data);
    const declaredUncompressed = entry.declaredUncompressed ?? data.length;
    const flags = (utf8 ? 0x800 : 0) | (entry.flags ?? 0);
    const mode = entry.mode ?? 0o100644;
    const externalAttributes = ((mode & 0xffff) << 16) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(declaredUncompressed, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, stored);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(declaredUncompressed, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(externalAttributes, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);

    offset += local.length + nameBytes.length + stored.length;
  }
  const centralBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuffer, eocd]);
}

function newJob(store, tabId, folder) {
  return store.create(tabId, folder);
}

function readStatus(store, job) {
  return store.readJob(job.root).status;
}

test("план из files/ переносится в plan/ и выполняется, результат один", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-files", folder);
    assert.match(job.folderName, /^\d{8}-\d{6}_[0-9a-f-]{36}$/);
    for (const bucket of ["files", "archives", "plan", "unpacked", "work", "outbox"]) {
      assert.equal(existsSync(job.paths[bucket]), true, "нет папки " + bucket);
    }
    writeFileSync(join(job.paths.files, "index.html"), "<h1>hello</h1>", "utf8");
    writePlan(
      job,
      taggedPlan({
        expect: ["index.html"],
        steps: [
          {
            name: "read",
            cmd: "node -e \"console.log(require('fs').readFileSync('index.html','utf8'))\"",
            timeout: 30
          }
        ]
      })
    );

    const invocation = await runner.invoke("tab-files");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, new RegExp('<SANDBOX_RESULT id="' + job.meta.jobId + '">'));
    assert.match(invocation.data.text, /SANDBOX OK/);
    assert.match(invocation.data.text, /<h1>hello<\/h1>/);

    const status = readStatus(store, job);
    assert.equal(status.state, "done");
    assert.equal(status.resultDelivered, true);
    assert.equal(status.code, "OK");
    assert.equal(existsSync(join(job.paths.plan, "sandbox-plan.json")), true);
    assert.equal(existsSync(join(job.paths.files, "sandbox-plan.json")), false);
    assert.equal(existsSync(join(job.paths.work, "index.html")), true);
    assert.equal(existsSync(join(job.paths.outbox, "result.json")), true);
    const result = JSON.parse(readFileSync(join(job.paths.outbox, "result.json"), "utf8"));
    assert.equal(result.jobId, job.meta.jobId);
    assert.equal(result.ok, true);
    assert.equal(result.result, invocation.data.text);
    const meta = JSON.parse(readFileSync(job.paths.meta, "utf8"));
    assert.equal(meta.jobId, job.meta.jobId);
    assert.equal(meta.tabId, "tab-files");
    assert.equal(meta.projectPath, folder);
    assert.equal(typeof meta.createdAt, "string");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("план внутри zip распаковывается в unpacked/ и выполняется", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-zip", folder);
    const zip = buildZip([
      {
        name: "sandbox-plan.json",
        data: JSON.stringify(
          taggedPlan({
            expect: ["src/index.html"],
            steps: [
              {
                name: "read",
                cmd: "node -e \"console.log(require('fs').readFileSync('src/index.html','utf8'))\""
              }
            ]
          })
        )
      },
      { name: "src/index.html", data: "<h1>zip</h1>" }
    ]);
    writeFileSync(join(job.paths.archives, "answer.zip"), zip);

    const invocation = await runner.invoke("tab-zip");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX OK/);
    assert.match(invocation.data.text, /<h1>zip<\/h1>/);
    assert.match(invocation.data.text, /Архив|answer\.zip/);
    assert.equal(existsSync(join(job.paths.archives, "answer.zip")), false);
    assert.equal(existsSync(join(job.paths.unpacked, "src", "index.html")), true);
    assert.equal(readStatus(store, job).state, "done");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("без плана задание падает с INSTRUCTION_NOT_FOUND и всё равно даёт отчёт", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-none", folder);
    writeFileSync(join(job.paths.files, "notes.txt"), "просто текст", "utf8");

    const invocation = await runner.invoke("tab-none");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX FAILED/);
    assert.match(invocation.data.text, /INSTRUCTION_NOT_FOUND/);
    const status = readStatus(store, job);
    assert.equal(status.state, "failed");
    assert.equal(status.code, "INSTRUCTION_NOT_FOUND");
    assert.equal(status.resultDelivered, true);
    assert.equal(existsSync(join(job.paths.outbox, "result.json")), true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("два плана дают INSTRUCTION_AMBIGUOUS и ничего не переносится", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-two", folder);
    writePlan(job, taggedPlan({ id: "first" }), "plan-a.json");
    writePlan(job, taggedPlan({ id: "second" }), "plan-b.json");

    const invocation = await runner.invoke("tab-two");
    assert.match(invocation.data.text, /SANDBOX FAILED/);
    assert.match(invocation.data.text, /INSTRUCTION_AMBIGUOUS/);
    assert.equal(readStatus(store, job).code, "INSTRUCTION_AMBIGUOUS");
    assert.equal(existsSync(join(job.paths.plan, "sandbox-plan.json")), false);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("битый план даёт INSTRUCTION_INVALID", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-broken", folder);
    writeFileSync(
      join(job.paths.files, "sandbox-plan.json"),
      '{"kind":"sandbox-plan","id":"broken","steps":[',
      "utf8"
    );

    const invocation = await runner.invoke("tab-broken");
    assert.match(invocation.data.text, /SANDBOX FAILED/);
    assert.match(invocation.data.text, /INSTRUCTION_INVALID/);
    assert.equal(readStatus(store, job).code, "INSTRUCTION_INVALID");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("zip-slip отклоняется, архив остаётся, ничего не пишется наружу", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-slip", folder);
    writeFileSync(
      join(job.paths.archives, "evil.zip"),
      buildZip([{ name: "../evil.txt", data: "вне папки" }])
    );

    const invocation = await runner.invoke("tab-slip");
    assert.match(invocation.data.text, /SANDBOX FAILED/);
    assert.match(invocation.data.text, /ARCHIVE_UNSAFE_PATH/);
    assert.equal(readStatus(store, job).code, "ARCHIVE_UNSAFE_PATH");
    assert.equal(existsSync(join(job.paths.archives, "evil.zip")), true);
    assert.equal(existsSync(join(folder, "Sandbox", "jobs", "evil.txt")), false);
    assert.equal(existsSync(join(job.paths.unpacked, "evil.txt")), false);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("безопасная распаковка сохраняет кириллицу UTF-8 и CP866", async () => {
  const { root, folder } = makeSession();
  const target = join(folder, "unpacked-test");
  try {
    const zipPath = join(root, "safe.zip");
    writeFileSync(
      zipPath,
      buildZip([
        { name: "папка/файл.txt", data: "utf8-кириллица" },
        { name: "legacy/старый.txt", data: "cp866-кириллица", encoding: "cp866" }
      ])
    );
    const result = await extractArchiveToDirectory(zipPath, target);
    assert.equal(result.format, "zip");
    assert.equal(result.files, 2);
    assert.equal(readFileSync(join(target, "папка", "файл.txt"), "utf8"), "utf8-кириллица");
    assert.equal(readFileSync(join(target, "legacy", "старый.txt"), "utf8"), "cp866-кириллица");
  } finally {
    await cleanup(root);
  }
});

test("символьная ссылка, пароль и превышение размера отклоняются", async () => {
  const { root, folder } = makeSession();
  try {
    const symlinkZip = join(root, "symlink.zip");
    writeFileSync(
      symlinkZip,
      buildZip([{ name: "link", data: "C:/Windows", mode: 0o120777 }])
    );
    await assert.rejects(
      () => extractArchiveToDirectory(symlinkZip, join(folder, "symlink-out")),
      (error) => error.code === "ARCHIVE_SYMLINK"
    );

    const passwordZip = join(root, "password.zip");
    writeFileSync(passwordZip, buildZip([{ name: "secret.txt", data: "x", flags: 1 }]));
    await assert.rejects(
      () => extractArchiveToDirectory(passwordZip, join(folder, "password-out")),
      (error) => error.code === "ARCHIVE_PASSWORD"
    );

    const hugeZip = join(root, "huge.zip");
    writeFileSync(
      hugeZip,
      buildZip([{ name: "big.bin", data: "x", declaredUncompressed: 200 * 1024 * 1024 }])
    );
    await assert.rejects(
      () => extractArchiveToDirectory(hugeZip, join(folder, "huge-out")),
      (error) => error.code === "ARCHIVE_LIMIT"
    );
  } finally {
    await cleanup(root);
  }
});

test("tar-архив распаковывается через безопасный tar", async () => {
  const { root, folder } = makeSession();
  const source = join(root, "src");
  const target = join(folder, "tar-out");
  try {
    mkdirSync(join(source, "sub"), { recursive: true });
    writeFileSync(join(source, "a.txt"), "tar-a", "utf8");
    writeFileSync(join(source, "sub", "b.txt"), "tar-b", "utf8");
    const archive = join(root, "bundle.tar");
    execFileSync("tar", ["-cf", archive, "-C", source, "a.txt", "sub"]);
    const result = await extractArchiveToDirectory(archive, target);
    assert.equal(result.format, "tar");
    assert.equal(result.files, 2);
    assert.equal(readFileSync(join(target, "a.txt"), "utf8"), "tar-a");
    assert.equal(readFileSync(join(target, "sub", "b.txt"), "utf8"), "tar-b");
  } finally {
    await cleanup(root);
  }
});

test("конфликт двух архивов — ARCHIVE_CONFLICT без молчаливой перезаписи", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-conflict", folder);
    writeFileSync(
      join(job.paths.archives, "one.zip"),
      buildZip([{ name: "same.txt", data: "первый" }])
    );
    writeFileSync(
      join(job.paths.archives, "two.zip"),
      buildZip([{ name: "same.txt", data: "второй" }])
    );
    const invocation = await runner.invoke("tab-conflict");
    assert.match(invocation.data.text, /ARCHIVE_CONFLICT/);
    assert.equal(readStatus(store, job).code, "ARCHIVE_CONFLICT");
    assert.equal(readFileSync(join(job.paths.unpacked, "same.txt"), "utf8"), "первый");
    assert.equal(existsSync(join(job.paths.archives, "two.zip")), true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("общая очередь: задания двух вкладок выполняются по одному и не смешиваются", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const jobA = newJob(store, "tab-a", folder);
    const jobB = newJob(store, "tab-b", folder);
    writeFileSync(join(jobA.paths.files, "a.txt"), "A", "utf8");
    writeFileSync(join(jobB.paths.files, "b.txt"), "B", "utf8");
    writePlan(
      jobA,
      taggedPlan({
        id: "a",
        expect: ["a.txt"],
        steps: [
          { name: "slow", cmd: 'node -e "const t=Date.now(); while(Date.now()-t<250){}"' },
          { name: "read", cmd: "node -e \"console.log(require('fs').readFileSync('a.txt','utf8'))\"" }
        ]
      })
    );
    writePlan(
      jobB,
      taggedPlan({
        id: "b",
        expect: ["b.txt"],
        steps: [{ name: "read", cmd: "node -e \"console.log(require('fs').readFileSync('b.txt','utf8'))\"" }]
      })
    );

    const [invocationA, invocationB] = await Promise.all([
      runner.invoke("tab-a"),
      runner.invoke("tab-b")
    ]);
    assert.equal(invocationA.outcome, "result");
    assert.equal(invocationB.outcome, "result");
    assert.match(invocationA.data.text, /SANDBOX OK/);
    assert.match(invocationB.data.text, /SANDBOX OK/);
    assert.equal(invocationA.data.id, jobA.meta.jobId);
    assert.equal(invocationB.data.id, jobB.meta.jobId);
    assert.doesNotMatch(invocationA.data.text, /b\.txt/);
    assert.doesNotMatch(invocationB.data.text, /a\.txt/);

    const statusA = readStatus(store, jobA);
    const statusB = readStatus(store, jobB);
    assert.equal(statusA.state, "done");
    assert.equal(statusB.state, "done");
    assert.ok(statusA.startedAt && statusA.finishedAt && statusB.startedAt);
    assert.ok(
      Date.parse(statusB.startedAt) >= Date.parse(statusA.finishedAt),
      "задание B началось после завершения A"
    );
    assert.equal(existsSync(join(jobA.paths.outbox, "result.json")), true);
    assert.equal(existsSync(join(jobB.paths.outbox, "result.json")), true);
    assert.equal(existsSync(join(jobA.paths.work, "b.txt")), false);
    assert.equal(existsSync(join(jobB.paths.work, "a.txt")), false);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("состояния incoming → running → done и один результат на задание", async () => {
  const { root, folder } = makeSession();
  const states = [];
  const store = makeStore(folder, {
    onChanged: (_job, status) => states.push(status.state)
  });
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-status", folder);
    writePlan(job, taggedPlan());
    const [first, second] = await Promise.all([
      runner.invoke("tab-status"),
      runner.invoke("tab-status")
    ]);
    assert.equal(first.outcome, "result");
    assert.equal(first.data.code, "OK");
    assert.equal(second.outcome, "error", "второй вызов не дублирует отчёт");
    assert.match(second.error, /уже доставлен/);
    assert.deepEqual(states, ["incoming", "running", "done", "done"]);
    assert.equal(readStatus(store, job).resultDelivered, true);
    assert.equal(existsSync(join(job.paths.outbox, "result.json")), true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("retention 24ч удаляет done/failed, не трогает incoming/running и метит stale", async () => {
  const { root, folder } = makeSession();
  let clock = Date.now();
  const store = makeStore(folder, { now: () => clock });
  try {
    clock = Date.now() - 25 * 60 * 60 * 1000;
    const oldDone = newJob(store, "tab-ret", folder);
    store.updateStatus(oldDone, {
      state: "done",
      finishedAt: new Date(clock).toISOString(),
      code: "OK"
    });

    const oldFailed = newJob(store, "tab-ret", folder);
    store.updateStatus(oldFailed, {
      state: "failed",
      finishedAt: new Date(clock).toISOString(),
      code: "INSTRUCTION_NOT_FOUND"
    });

    const oldIncoming = newJob(store, "tab-ret-2", folder);
    assert.equal(readStatus(store, oldIncoming).state, "incoming");

    const oldRunning = newJob(store, "tab-ret-3", folder);
    store.updateStatus(oldRunning, {
      state: "running",
      startedAt: new Date(clock).toISOString()
    });

    clock = Date.now();
    const sweep = store.cleanupExpired(clock);
    assert.equal(sweep.stale, 1);
    assert.equal(sweep.removed, 2);
    assert.equal(existsSync(oldDone.root), false);
    assert.equal(existsSync(oldFailed.root), false);
    assert.equal(existsSync(oldIncoming.root), true, "incoming не удаляется");
    assert.equal(existsSync(oldRunning.root), true, "running не удаляется");
    assert.equal(readStatus(store, oldRunning).state, "stale");
    assert.equal(readStatus(store, oldRunning).code, "JOB_STALE");
    assert.equal(SANDBOX_JOB_RETENTION_MS, 24 * 60 * 60 * 1000);

    clock += SANDBOX_JOB_RETENTION_MS + 60_000;
    const second = store.cleanupExpired(clock);
    assert.ok(second.removed >= 1, "stale удаляется через 24ч после finishedAt");
    assert.equal(existsSync(oldRunning.root), false);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("recoverInterrupted переводит оставшееся running в stale", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  try {
    const job = newJob(store, "tab-recover-running", folder);
    store.updateStatus(job, {
      state: "running",
      startedAt: new Date(Date.now() - 60_000).toISOString()
    });
    assert.equal(store.recoverInterrupted(), 1);
    const status = readStatus(store, job);
    assert.equal(status.state, "stale");
    assert.equal(status.code, "JOB_INTERRUPTED");
    assert.ok(status.finishedAt);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("beginTask закрывает старое incoming и следующее скачивание создаёт новую папку", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  try {
    const first = store.currentOrCreate("tab-begin", folder);
    assert.equal(first.status.state, "incoming");

    assert.equal(store.beginTask("tab-begin"), 1);
    const oldStatus = readStatus(store, first);
    assert.equal(oldStatus.state, "failed");
    assert.equal(oldStatus.code, "JOB_REPLACED");
    assert.equal(oldStatus.resultDelivered, true);
    assert.equal(existsSync(first.root), true, "старая папка сохраняется для истории");

    const second = store.currentOrCreate("tab-begin", folder);
    assert.notEqual(second.root, first.root);
    assert.equal(second.status.state, "incoming");
    assert.equal(existsSync(second.root), true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("recoverInterrupted закрывает старое incoming после перезапуска", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  try {
    const job = newJob(store, "tab-recover-incoming", folder);
    assert.equal(readStatus(store, job).state, "incoming");
    assert.equal(store.recoverInterrupted(), 1);
    const status = readStatus(store, job);
    assert.equal(status.state, "failed");
    assert.equal(status.code, "JOB_ABANDONED");
    assert.equal(status.resultDelivered, true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("лимит количества оставляет только последние завершённые задания вкладки", async () => {
  const { root, folder } = makeSession();
  let clock = Date.now() - 10_000;
  const store = makeStore(folder, {
    now: () => clock,
    maxJobsPerTab: 3,
    maxBytes: Number.MAX_SAFE_INTEGER
  });
  try {
    const jobs = [];
    for (let index = 0; index < 5; index += 1) {
      clock += 1000;
      const job = store.create("tab-cap", folder);
      store.updateStatus(job, {
        state: "done",
        finishedAt: new Date(clock).toISOString()
      });
      jobs.push(job);
    }

    const result = store.cleanupExpired(clock + 1000);
    assert.equal(result.removed, 2);
    assert.equal(existsSync(jobs[0].root), false);
    assert.equal(existsSync(jobs[1].root), false);
    assert.equal(existsSync(jobs[2].root), true);
    assert.equal(existsSync(jobs[3].root), true);
    assert.equal(existsSync(jobs[4].root), true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("лимит размера удаляет самые старые завершённые задания, сохраняя последнее", async () => {
  const { root, folder } = makeSession();
  let clock = Date.now() - 10_000;
  const store = makeStore(folder, {
    now: () => clock,
    maxJobsPerTab: 50,
    maxBytes: 1
  });
  try {
    const jobs = [];
    for (let index = 0; index < 3; index += 1) {
      clock += 1000;
      const job = store.create("tab-size", folder);
      writeFileSync(join(job.paths.files, "payload.bin"), Buffer.alloc(1024));
      store.updateStatus(job, {
        state: "done",
        finishedAt: new Date(clock).toISOString()
      });
      jobs.push(job);
    }

    const result = store.cleanupExpired(clock + 1000);
    assert.equal(result.removed, 2);
    assert.equal(existsSync(jobs[0].root), false);
    assert.equal(existsSync(jobs[1].root), false);
    assert.equal(existsSync(jobs[2].root), true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("без активного задания песочница возвращает понятный отчёт, а не висит", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const invocation = await runner.invoke("tab-empty");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /NO_ACTIVE_JOB/);
    assert.match(invocation.data.text, /SANDBOX FAILED/);
    assert.equal(invocation.data.code, "NO_ACTIVE_JOB");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("маршрутизация скачиваний: файлы → files/ с номером, архивы → archives/", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  try {
    const plan = taggedPlan({
      expect: ["index.html"],
      steps: [{ name: "check", cmd: 'node -e "console.log(1)"' }]
    });
    const downloads = [
      ["index.html", "<h1>hello</h1>"],
      ["project.zip", buildZip([{ name: "inside.txt", data: "z" }])],
      ["sandbox-plan.json", JSON.stringify(plan)],
      ["extra.txt", "content:extra.txt"]
    ];
    const routes = [];
    for (const [name, content] of downloads) {
      const route = store.routeDownload("tab-dl", folder, name);
      writeFileSync(route.path, content);
      store.releaseDownload(route);
      routes.push(route);
    }
    assert.deepEqual(
      routes.map((route) => route.fileName),
      ["00001_index.html", "00002_project.zip", "00003_sandbox-plan.json", "00004_extra.txt"]
    );
    assert.equal(routes[1].bucket, "archives");
    const job = store.current("tab-dl");
    assert.ok(job, "job создан первым скачиванием");
    assert.equal(existsSync(join(job.paths.files, "00001_index.html")), true);
    assert.equal(existsSync(join(job.paths.archives, "00002_project.zip")), true);
    assert.equal(existsSync(join(job.paths.files, "00003_sandbox-plan.json")), true);
    assert.equal(existsSync(join(job.paths.files, "00004_extra.txt")), true);
    assert.equal(existsSync(join(job.paths.files, "index.html")), false);
    assert.equal(existsSync(join(job.paths.files, "extra.txt")), false);
    assert.equal(existsSync(join(job.paths.archives, "project.zip")), false);

    const runner = new SandboxJobRunner({ store });
    const invocation = await runner.invoke("tab-dl");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX OK/);
    // Старый план без files: номера снимаются, чтобы прежний expect работал.
    assert.equal(existsSync(join(job.paths.work, "index.html")), true);
    assert.equal(existsSync(join(job.paths.work, "extra.txt")), true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("нумерация и plan.files: номер решает путь, имя скачивания не важно", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  try {
    const plan = taggedPlan({
      files: ["main.html", "theme.css"],
      expect: ["main.html", "theme.css"],
      steps: [{ name: "read", cmd: "node -e \"console.log(require('fs').readFileSync('main.html','utf8'))\"" }]
    });
    const downloads = [
      ["index.html", "<h1>main</h1>"],
      ["style.css", "body { color: teal; }"],
      ["sandbox-plan.json", JSON.stringify(plan)]
    ];
    for (const [name, content] of downloads) {
      const route = store.routeDownload("tab-numbered-will", folder, name);
      writeFileSync(route.path, content);
      store.releaseDownload(route);
    }
    const job = store.current("tab-numbered-will");
    assert.ok(job);
    assert.equal(existsSync(join(job.paths.files, "00001_index.html")), true);
    assert.equal(existsSync(join(job.paths.files, "00002_style.css")), true);
    assert.equal(existsSync(join(job.paths.files, "00003_sandbox-plan.json")), true);

    const runner = new SandboxJobRunner({ store });
    const invocation = await runner.invoke("tab-numbered-will");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX OK/);
    assert.equal(readFileSync(join(job.paths.work, "main.html"), "utf8"), "<h1>main</h1>");
    assert.equal(readFileSync(join(job.paths.work, "theme.css"), "utf8"), "body { color: teal; }");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("маркер [[MSB-FILE]] из скачанного блока снимается в work/, исходник остаётся в files/", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-marker", folder);
    writeFileSync(
      join(job.paths.files, "app.js"),
      '[[MSB-FILE id="f01" path="src/app.js" type="js"]]\nconsole.log("clean");\n',
      "utf8"
    );
    writePlan(
      job,
      taggedPlan({
        expect: ["src/app.js"],
        steps: [{ name: "run", cmd: "node src/app.js" }]
      })
    );
    const invocation = await runner.invoke("tab-marker");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX OK/);
    assert.match(invocation.data.text, /clean/);
    assert.match(readFileSync(join(job.paths.files, "app.js"), "utf8"), /\[\[MSB-FILE/);
    assert.equal(readFileSync(join(job.paths.work, "src", "app.js"), "utf8"), 'console.log("clean");\n');
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("не хватает expect — FILE_NOT_FOUND, шаги не выполняются", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-missing", folder);
    writePlan(
      job,
      taggedPlan({
        expect: ["missing.html"],
        steps: [{ name: "never", cmd: 'node -e "console.log(1)"' }]
      })
    );
    const invocation = await runner.invoke("tab-missing");
    assert.match(invocation.data.text, /SANDBOX FAILED/);
    assert.match(invocation.data.text, /FILE_NOT_FOUND/);
    assert.equal(readStatus(store, job).code, "FILE_NOT_FOUND");
    assert.equal(readStatus(store, job).state, "failed");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("план без kind/schema принимается по обратной совместимости", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-legacy", folder);
    writeFileSync(
      join(job.paths.files, "plan.json"),
      JSON.stringify({
        id: "legacy-1",
        steps: [{ name: "ok", cmd: 'node -e "console.log(42)"' }],
        expect: [],
        timeout: 30
      }),
      "utf8"
    );
    const invocation = await runner.invoke("tab-legacy");
    assert.match(invocation.data.text, /SANDBOX OK/);
    assert.match(invocation.data.text, /без kind\/schema/);
    assert.equal(readStatus(store, job).state, "done");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("записанный до перезапуска результат доставляется один раз", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-recover", folder);
    const report = "SANDBOX OK\nЗадание: " + job.meta.jobId;
    const wrapped = '<SANDBOX_RESULT id="' + job.meta.jobId + '">\n' + report + "\n</SANDBOX_RESULT>";
    writeFileSync(
      join(job.paths.outbox, "result.json"),
      JSON.stringify({
        version: 1,
        jobId: job.meta.jobId,
        tabId: "tab-recover",
        code: "OK",
        ok: true,
        error: null,
        report,
        result: wrapped,
        plan: null,
        archives: [],
        files: [],
        steps: [],
        warnings: [],
        scannedPlanFiles: 0,
        workDir: "work",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 0
      }),
      "utf8"
    );
    store.updateStatus(job, { state: "done", finishedAt: new Date().toISOString(), code: "OK" });
    assert.equal(readStatus(store, job).resultDelivered, false);

    const invocation = await runner.invoke("tab-recover");
    assert.equal(invocation.outcome, "result");
    assert.equal(invocation.data.text, wrapped);
    assert.equal(readStatus(store, job).resultDelivered, true);
    const again = await runner.invoke("tab-recover");
    assert.equal(again.data.code, "NO_ACTIVE_JOB");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("нумерация скачиваний: 5 цифр, на задание, продолжается после перезапуска", async () => {
  const { root, folder } = makeSession();
  try {
    const first = makeStore(folder);
    first.currentOrCreate("tab-num", folder);
    const names = [];
    for (let index = 1; index <= 12; index += 1) {
      const route = first.routeDownload("tab-num", folder, "f" + index + ".txt");
      writeFileSync(route.path, "file " + index, "utf8");
      names.push(route.fileName);
      assert.equal(route.fileName, String(index).padStart(5, "0") + "_f" + index + ".txt");
    }
    assert.equal(names[0], "00001_f1.txt");
    assert.equal(names[11], "00012_f12.txt");
    const archiveRoute = first.routeDownload("tab-num", folder, "project.zip");
    writeFileSync(archiveRoute.path, "PK", "utf8");
    assert.equal(archiveRoute.fileName, "00013_project.zip");
    const planRoute = first.routeDownload("tab-num", folder, "sandbox-plan.json");
    writeFileSync(planRoute.path, "{}", "utf8");
    assert.equal(planRoute.fileName, "00014_sandbox-plan.json");
    // Счётчик отдельный на задание: другая вкладка начинает с 1.
    const secondJobRoute = first.routeDownload("tab-num-2", folder, "a.txt");
    writeFileSync(secondJobRoute.path, "a", "utf8");
    assert.equal(secondJobRoute.fileName, "00001_a.txt");
    first.dispose();

    // Перезапуск приложения: максимум по папке задания = 14.
    const second = makeStore(folder);
    assert.ok(second.current("tab-num"));
    const restarted = second.routeDownload("tab-num", folder, "readme.md");
    writeFileSync(restarted.path, "r", "utf8");
    assert.equal(restarted.fileName, "00015_readme.md");
    assert.equal(second.routeDownload("tab-num-2", folder, "b.txt").fileName, "00002_b.txt");
    second.dispose();
  } finally {
    await cleanup(root);
  }
});

test("прямые файлы сопоставляются по номеру: остаток имени игнорируется", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-numbered", folder);
    writeFileSync(join(job.paths.files, "00001_WRONG-name.txt"), "<!doctype html><h1>numbered</h1>", "utf8");
    writeFileSync(join(job.paths.files, "00002_also-wrong.css"), "body { color: red; }", "utf8");
    writeFileSync(
      join(job.paths.files, "00003_sandbox-plan.json"),
      JSON.stringify(
        taggedPlan({
          files: ["index.html", "style.css"],
          expect: ["index.html", "style.css"],
          steps: [
            {
              name: "read",
              cmd: "node -e \"console.log(require('fs').readFileSync('index.html','utf8'))\""
            }
          ]
        })
      ),
      "utf8"
    );

    const invocation = await runner.invoke("tab-numbered");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX OK/);
    assert.match(invocation.data.text, /numbered/);
    assert.match(invocation.data.text, /00001_WRONG-name\.txt → index\.html/);
    assert.equal(readFileSync(join(job.paths.work, "index.html"), "utf8"), "<!doctype html><h1>numbered</h1>");
    assert.equal(readFileSync(join(job.paths.work, "style.css"), "utf8"), "body { color: red; }");
    assert.equal(existsSync(join(job.paths.work, "WRONG-name.txt")), false);
    assert.equal(existsSync(join(job.paths.work, "also-wrong.css")), false);
    assert.equal(existsSync(join(job.paths.plan, "sandbox-plan.json")), true);
    assert.equal(readStatus(store, job).code, "OK");
    const result = JSON.parse(readFileSync(join(job.paths.outbox, "result.json"), "utf8"));
    assert.deepEqual(result.plan.files, ["index.html", "style.css"]);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("PowerShell-скрипт материализуется с UTF-8 BOM", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-ps-bom", folder);
    writeFileSync(join(job.paths.files, "00001_script.ps1"), "Write-Output 'Привет'", "utf8");
    writeFileSync(
      join(job.paths.files, "00002_sandbox-plan.json"),
      JSON.stringify(
        taggedPlan({
          files: ["create-test-folder.ps1"],
          expect: ["create-test-folder.ps1"],
          steps: [{ name: "noop", cmd: "node -e \"process.exit(0)\"" }]
        })
      ),
      "utf8"
    );

    const invocation = await runner.invoke("tab-ps-bom");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX OK/);
    const bytes = readFileSync(join(job.paths.work, "create-test-folder.ps1"));
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("файл без номера ищется по точному имени, лишний — FILE_UNEXPECTED", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const okJob = newJob(store, "tab-exact", folder);
    writeFileSync(join(okJob.paths.files, "index.html"), "<h1>exact</h1>", "utf8");
    writePlan(
      okJob,
      taggedPlan({
        files: ["index.html"],
        expect: ["index.html"],
        steps: [{ name: "read", cmd: "node -e \"console.log(require('fs').readFileSync('index.html','utf8'))\"" }]
      })
    );
    const ok = await runner.invoke("tab-exact");
    assert.match(ok.data.text, /SANDBOX OK/);
    assert.match(ok.data.text, /exact/);

    const badJob = newJob(store, "tab-extra", folder);
    writeFileSync(join(badJob.paths.files, "00001_index.html"), "<h1>ok</h1>", "utf8");
    writeFileSync(join(badJob.paths.files, "extra.txt"), "лишний", "utf8");
    writePlan(badJob, taggedPlan({ files: ["index.html"] }));
    const bad = await runner.invoke("tab-extra");
    assert.equal(bad.outcome, "result");
    assert.match(bad.data.text, /SANDBOX FAILED/);
    assert.match(bad.data.text, /FILE_UNEXPECTED/);
    assert.match(bad.data.text, /extra\.txt/);
    assert.equal(readStatus(store, badJob).code, "FILE_UNEXPECTED");
    assert.equal(readStatus(store, badJob).state, "failed");
    assert.equal(existsSync(join(badJob.paths.outbox, "result.json")), true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("архивные файлы не нумеруются: имена с цифрами сохраняются, пути точные", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-archive-exact", folder);
    writeFileSync(
      join(job.paths.archives, "00001_bundle.zip"),
      buildZip([
        { name: "00001_keep.txt", data: "keep-name" },
        { name: "src/app.js", data: "console.log('archive');" }
      ])
    );
    writePlan(
      job,
      taggedPlan({
        files: ["00001_keep.txt", "src/app.js"],
        archives: ["bundle.zip"],
        expect: ["00001_keep.txt", "src/app.js"],
        steps: [
          { name: "run", cmd: "node src/app.js" },
          { name: "name", cmd: "node -e \"console.log(require('fs').readFileSync('00001_keep.txt','utf8'))\"" }
        ]
      }),
      "00002_sandbox-plan.json"
    );
    const invocation = await runner.invoke("tab-archive-exact");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX OK/);
    assert.match(invocation.data.text, /archive/);
    assert.equal(readFileSync(join(job.paths.work, "00001_keep.txt"), "utf8"), "keep-name");
    assert.equal(existsSync(join(job.paths.work, "src", "app.js")), true);
    assert.equal(existsSync(join(job.paths.work, "keep.txt")), false);

    const extraJob = newJob(store, "tab-archive-extra", folder);
    writeFileSync(
      join(extraJob.paths.archives, "00001_bundle.zip"),
      buildZip([
        { name: "keep.txt", data: "keep" },
        { name: "extra.txt", data: "extra" }
      ])
    );
    writePlan(extraJob, taggedPlan({ files: ["keep.txt"], archives: ["bundle.zip"] }), "00002_sandbox-plan.json");
    const extra = await runner.invoke("tab-archive-extra");
    assert.match(extra.data.text, /FILE_UNEXPECTED/);
    assert.match(extra.data.text, /extra\.txt/);
    assert.equal(readStatus(store, extraJob).code, "FILE_UNEXPECTED");

    const missingJob = newJob(store, "tab-archive-missing", folder);
    writePlan(missingJob, taggedPlan({ files: ["keep.txt"], archives: ["bundle.zip"] }));
    const missing = await runner.invoke("tab-archive-missing");
    assert.match(missing.data.text, /ARCHIVE_NOT_FOUND/);
    assert.equal(readStatus(store, missingJob).code, "ARCHIVE_NOT_FOUND");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("номерные файлы: диапазон, дубли и пропуски дают DOWNLOAD_ORDER_MISMATCH", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const outOfRange = newJob(store, "tab-range", folder);
    writeFileSync(join(outOfRange.paths.files, "00001_a.html"), "a", "utf8");
    writeFileSync(join(outOfRange.paths.files, "00002_b.html"), "b", "utf8");
    writeFileSync(join(outOfRange.paths.files, "00003_c.html"), "c", "utf8");
    writePlan(outOfRange, taggedPlan({ files: ["a.html", "b.html"] }));
    const range = await runner.invoke("tab-range");
    assert.match(range.data.text, /DOWNLOAD_ORDER_MISMATCH/);
    assert.match(range.data.text, /00003/);
    assert.equal(readStatus(store, outOfRange).code, "DOWNLOAD_ORDER_MISMATCH");

    const duplicate = newJob(store, "tab-dup", folder);
    writeFileSync(join(duplicate.paths.files, "00001_a.html"), "a", "utf8");
    writeFileSync(join(duplicate.paths.files, "00001_b.html"), "b", "utf8");
    writePlan(duplicate, taggedPlan({ files: ["a.html", "b.html"] }));
    const dup = await runner.invoke("tab-dup");
    assert.match(dup.data.text, /DOWNLOAD_ORDER_MISMATCH/);
    assert.match(dup.data.text, /повторяется/);

    const gap = newJob(store, "tab-gap", folder);
    writeFileSync(join(gap.paths.files, "00001_a.html"), "a", "utf8");
    writeFileSync(join(gap.paths.files, "00003_c.html"), "c", "utf8");
    writePlan(gap, taggedPlan({ files: ["a.html", "b.html", "c.html"] }));
    const gapRun = await runner.invoke("tab-gap");
    assert.match(gapRun.data.text, /DOWNLOAD_ORDER_MISMATCH/);
    assert.match(gapRun.data.text, /00002/);
    assert.equal(readStatus(store, gap).state, "failed");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("недостающий файл плана — DOWNLOAD_COUNT_MISMATCH, дубль цели — FILE_CONFLICT", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const countJob = newJob(store, "tab-count", folder);
    writeFileSync(join(countJob.paths.files, "00001_index.html"), "<h1>one</h1>", "utf8");
    writePlan(countJob, taggedPlan({ files: ["index.html", "style.css"] }));
    const count = await runner.invoke("tab-count");
    assert.match(count.data.text, /DOWNLOAD_COUNT_MISMATCH/);
    assert.match(count.data.text, /style\.css/);
    assert.equal(readStatus(store, countJob).code, "DOWNLOAD_COUNT_MISMATCH");

    const conflictJob = newJob(store, "tab-target-conflict", folder);
    writeFileSync(join(conflictJob.paths.files, "00001_any.html"), "<h1>numbered</h1>", "utf8");
    writeFileSync(join(conflictJob.paths.files, "index.html"), "<h1>exact</h1>", "utf8");
    writePlan(conflictJob, taggedPlan({ files: ["index.html"] }));
    const conflictRun = await runner.invoke("tab-target-conflict");
    assert.match(conflictRun.data.text, /FILE_CONFLICT/);
    assert.match(conflictRun.data.text, /index\.html/);
    assert.equal(readStatus(store, conflictJob).code, "FILE_CONFLICT");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("пустой plan.files запрещает любые файлы, старый план без files остаётся совместимым", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const emptyJob = newJob(store, "tab-empty-files", folder);
    writeFileSync(join(emptyJob.paths.files, "00001_extra.txt"), "x", "utf8");
    writePlan(emptyJob, taggedPlan({ files: [] }));
    const empty = await runner.invoke("tab-empty-files");
    assert.match(empty.data.text, /FILE_UNEXPECTED/);
    assert.equal(readStatus(store, emptyJob).code, "FILE_UNEXPECTED");

    const legacyJob = newJob(store, "tab-legacy-numbered", folder);
    writeFileSync(join(legacyJob.paths.files, "00001_index.html"), "<h1>legacy numbered</h1>", "utf8");
    writeFileSync(
      join(legacyJob.paths.files, "00002_style.css"),
      "[[MSB-FILE path=\"style.css\" type=\"css\"]]\nbody { color: blue; }\n",
      "utf8"
    );
    writePlan(
      legacyJob,
      taggedPlan({
        expect: ["index.html", "style.css"],
        steps: [
          { name: "read", cmd: "node -e \"console.log(require('fs').readFileSync('index.html','utf8'))\"" }
        ]
      }),
      "00003_sandbox-plan.json"
    );
    const legacy = await runner.invoke("tab-legacy-numbered");
    assert.match(legacy.data.text, /SANDBOX OK/);
    assert.match(legacy.data.text, /legacy numbered/);
    // Номера снимаются, а строка старой метки вырезается в рабочей копии.
    assert.equal(readFileSync(join(legacyJob.paths.work, "style.css"), "utf8"), "body { color: blue; }\n");
    assert.equal(existsSync(join(legacyJob.paths.work, "00002_style.css")), false);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("модуль песочницы не тянет старое приложение и не ждёт скачивания", () => {
  const read = (path) => readFileSync(join(process.cwd(), path), "utf8");
  const runner = read("src/main/sandbox/sandbox-job-runner.ts");
  const store = read("src/main/sandbox/sandbox-job-store.ts");
  const job = read("src/main/sandbox/sandbox-job.ts");
  assert.doesNotMatch(runner, /waitFiles|downloadInfo|scan\(paths\)/);
  assert.doesNotMatch(store, /MAX_DOWNLOADS_PER_MINUTE|DOWNLOAD_BURST_WINDOW_MS|downloadBursts/);
  assert.doesNotMatch(job, /MAX_DOWNLOADS_PER_MINUTE|DOWNLOAD_BURST_WINDOW_MS|downloadBursts/);
  for (const file of [
    "sandbox-job.ts",
    "sandbox-job-store.ts",
    "sandbox-job-runner.ts",
    "sandbox-plan.ts",
    "sandbox-files.ts",
    "sandbox-archive.ts",
    "sandbox-file-markers.ts",
    "sandbox-logger.ts",
    "sandbox-workspace-service.ts"
  ]) {
    const source = read("src/main/sandbox/" + file);
    assert.doesNotMatch(
      source,
      /from\s+["']\.\.\/(?:automation|logging|modules|core|scenario)/,
      file + " не должен импортировать старые модули приложения"
    );
    assert.doesNotMatch(source, /sandbox-service\.js|sandbox-bridge\.js|sandbox-chat\.js|instruction-store\.js/);
  }
  assert.equal(existsSync(join(process.cwd(), "src/main/sandbox/sandbox-service.ts")), false);
  assert.equal(existsSync(join(process.cwd(), "src/main/sandbox/sandbox-bridge.ts")), false);
  assert.equal(existsSync(join(process.cwd(), "src/main/sandbox/sandbox-cube.ts")), false);
});

test("общий workspace: задания лежат в <root>/jobs/<tabId>/", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-workspace-"));
  const workspace = join(root, "Sandbox");
  const store = new SandboxJobStore({ root: workspace });
  const runner = new SandboxJobRunner({ store });
  try {
    const job = store.create("tab-shared");
    assert.equal(job.meta.projectPath, workspace);
    assert.ok(job.root.startsWith(join(workspace, "jobs", "tab-shared")));
    assert.match(job.folderName, /^\d{8}-\d{6}_[0-9a-f-]{36}$/);
    writePlan(job, taggedPlan());

    const other = store.create("tab-shared-route");
    const route = store.routeDownload("tab-shared-route", undefined, "note.txt");
    assert.equal(route.jobId, other.meta.jobId);
    assert.ok(route.path.startsWith(join(workspace, "jobs", "tab-shared-route")));
    writeFileSync(route.path, "note", "utf8");
    store.releaseDownload(route);

    const invocation = await runner.invoke("tab-shared");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX OK/);
    assert.equal(readStatus(store, job).state, "done");
    assert.equal(readStatus(store, job).code, "OK");
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("отмена incoming-задания закрывает его отчётом JOB_CANCELLED", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-cancel-incoming", folder);
    writePlan(job, taggedPlan());

    const outcome = await runner.cancel("tab-cancel-incoming");
    assert.equal(outcome.cancelled, true);
    assert.equal(outcome.code, "JOB_CANCELLED");
    let status = readStatus(store, job);
    assert.equal(status.state, "failed");
    assert.equal(status.code, "JOB_CANCELLED");
    assert.equal(status.resultDelivered, false);
    assert.equal(existsSync(join(job.paths.outbox, "result.json")), true);
    const result = JSON.parse(readFileSync(join(job.paths.outbox, "result.json"), "utf8"));
    assert.equal(result.code, "JOB_CANCELLED");

    const invocation = await runner.invoke("tab-cancel-incoming");
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX FAILED/);
    assert.match(invocation.data.text, /JOB_CANCELLED/);
    status = readStatus(store, job);
    assert.equal(status.resultDelivered, true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("отмена running-задания останавливает шаг и даёт JOB_CANCELLED", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const job = newJob(store, "tab-cancel-running", folder);
    writePlan(
      job,
      taggedPlan({
        steps: [{ name: "long", cmd: 'node -e "setTimeout(() => {}, 10000)"', timeout: 30 }]
      })
    );

    const running = runner.invoke("tab-cancel-running");
    let state = readStatus(store, job).state;
    for (let attempt = 0; attempt < 100 && state !== "running"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 30));
      state = readStatus(store, job).state;
    }
    assert.equal(state, "running");

    const outcome = await runner.cancel("tab-cancel-running");
    assert.equal(outcome.cancelled, true);
    assert.equal(outcome.code, "JOB_CANCELLED");

    const invocation = await running;
    assert.equal(invocation.outcome, "result");
    assert.match(invocation.data.text, /SANDBOX FAILED/);
    assert.match(invocation.data.text, /JOB_CANCELLED/);
    const status = readStatus(store, job);
    assert.equal(status.state, "failed");
    assert.equal(status.code, "JOB_CANCELLED");
    assert.equal(status.resultDelivered, true);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});

test("отмена несуществующего задания безопасна", async () => {
  const { root, folder } = makeSession();
  const store = makeStore(folder);
  const runner = new SandboxJobRunner({ store });
  try {
    const outcome = await runner.cancel("tab-nothing");
    assert.equal(outcome.cancelled, false);
    assert.equal(outcome.jobId, null);
  } finally {
    store.dispose();
    await cleanup(root);
  }
});
