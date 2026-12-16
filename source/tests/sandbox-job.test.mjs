import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  parseSandboxJob,
  runSandboxJob,
  safeRelativePath,
  writeJobResult
} = require("../dist/main/sandbox/sandbox-job.js");

async function cleanup(root) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Windows может держать каталог ещё мгновение.
  }
}

test("план проверяется и нормализуется", () => {
  const job = parseSandboxJob({
    id: "job 1",
    steps: [{ name: "a", cmd: "echo hi" }]
  });
  assert.equal(job.id, "job_1");
  assert.equal(job.steps.length, 1);
  assert.equal(job.steps[0].cmd, "echo hi");
  assert.equal(job.steps[0].files && Object.keys(job.steps[0].files).length, 0);

  assert.throws(() => parseSandboxJob({ steps: [] }), /нет шагов/i);
  assert.throws(() => parseSandboxJob({ steps: [{ files: {} }] }), /пустой/i);
  assert.throws(() => parseSandboxJob({ steps: [{ cmd: "x", files: { "../evil.txt": "x" } }] }), /Выход за рабочую папку/);
  assert.throws(() => parseSandboxJob({ steps: [{ cmd: "x", files: { "C:/evil.txt": "x" } }] }), /Абсолютные пути/);
});

test("plan.files: порядок сохраняется, дубли и небезопасные пути отклоняются", () => {
  const job = parseSandboxJob({
    id: "files-ok",
    files: ["index.html", "src/app.js", "style.css"],
    steps: [{ name: "a", cmd: "echo hi" }]
  });
  assert.deepEqual(job.files, ["index.html", join("src", "app.js"), "style.css"]);
  assert.equal(job.filesDeclared, true);

  const legacy = parseSandboxJob({ steps: [{ cmd: "echo hi" }] });
  assert.deepEqual(legacy.files, []);
  assert.equal(legacy.filesDeclared, false);

  assert.throws(
    () => parseSandboxJob({ steps: [{ cmd: "x" }], files: ["a.txt", "A.TXT"] }),
    /повторяется/
  );
  assert.throws(
    () => parseSandboxJob({ steps: [{ cmd: "x" }], files: ["../evil.txt"] }),
    /Выход за рабочую папку/
  );
  assert.throws(
    () => parseSandboxJob({ steps: [{ cmd: "x" }], files: ["C:/evil.txt"] }),
    /Абсолютные пути/
  );
  assert.throws(() => parseSandboxJob({ steps: [{ cmd: "x" }], files: [42] }), /непустой строкой/);
  assert.throws(() => parseSandboxJob({ steps: [{ cmd: "x" }], files: "a.txt" }), /массивом/);
});

test("безопасный путь не выходит за рабочую папку", () => {
  assert.equal(safeRelativePath("./sub/a.txt"), join("sub", "a.txt"));
  assert.throws(() => safeRelativePath("../../a.txt"), /Выход за рабочую папку/);
  assert.throws(() => safeRelativePath("/etc/passwd"), /Абсолютные пути/);
});

test("задание записывает файлы и выполняет шаги по порядку", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-run-"));
  try {
    const result = await runSandboxJob({
      job: parseSandboxJob({
        id: "job-ok",
        steps: [
          { name: "запись", files: { "note.txt": "привет" } },
          {
            name: "чтение",
            cmd: 'node -e "console.log(require(\'fs\').readFileSync(\'note.txt\',\'utf8\'))"'
          }
        ]
      }),
      workingRoot: join(root, "working"),
      inboxChannel: join(root, "inbox")
    });
    assert.equal(result.ok, true);
    assert.equal(result.steps.length, 2);
    assert.match(result.steps[1].stdout, /привет/);
    assert.equal(readFileSync(join(result.workDir, "note.txt"), "utf8"), "привет");
  } finally {
    await cleanup(root);
  }
});

test("ошибка шага останавливает цепочку", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-fail-"));
  try {
    const result = await runSandboxJob({
      job: parseSandboxJob({
        id: "job-fail",
        steps: [
          { name: "падение", cmd: 'node -e "process.exit(3)"' },
          { name: "не выполнится", cmd: 'node -e "console.log(1)"' }
        ]
      }),
      workingRoot: join(root, "working"),
      inboxChannel: join(root, "inbox")
    });
    assert.equal(result.ok, false);
    assert.equal(result.steps.length, 1);
    assert.match(result.error, /падение/);
  } finally {
    await cleanup(root);
  }
});

test("архив из inbox распаковывается в рабочую папку", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-zip-"));
  try {
    const inbox = join(root, "inbox");
    mkdirSync(inbox, { recursive: true });
    writeFileSync(join(inbox, "a.txt"), "внутри архива", "utf8");
    execFileSync("tar", ["-a", "-cf", join(inbox, "bundle.zip"), "a.txt"], { cwd: inbox });

    const result = await runSandboxJob({
      job: parseSandboxJob({
        id: "job-zip",
        archives: ["bundle.zip"],
        steps: [{ name: "список", cmd: 'node -e "console.log(require(\'fs\').readdirSync(\'.\').join(\',\'))"' }]
      }),
      workingRoot: join(root, "working"),
      inboxChannel: inbox
    });
    assert.equal(result.ok, true);
    assert.match(result.steps[0].stdout, /a\.txt/);
    assert.equal(readFileSync(join(result.workDir, "a.txt"), "utf8"), "внутри архива");
  } finally {
    await cleanup(root);
  }
});

test("результат задания пишется в outbox канала", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-result-"));
  try {
    const outbox = join(root, "outbox", "tab-1");
    const result = {
      id: "job-1",
      ok: true,
      error: null,
      workDir: "x",
      steps: [{ name: "a", ok: true, code: 0, stdout: "ok", stderr: "", durationMs: 1 }]
    };
    const name = await writeJobResult(outbox, "job-1", result);
    assert.equal(name, "job-job-1.result.json");
    assert.equal(existsSync(join(outbox, name)), true);
    const saved = JSON.parse(readFileSync(join(outbox, name), "utf8"));
    assert.equal(saved.ok, true);
    assert.equal(saved.steps[0].stdout, "ok");
  } finally {
    await cleanup(root);
  }
});
test("скачанное вложение копируется в рабочую папку под именем из плана", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-attach-"));
  try {
    const done = join(root, "done");
    mkdirSync(done, { recursive: true });
    writeFileSync(join(done, "deepseek_html_abc.txt"), "<h1>Привет</h1>", "utf8");

    const job = parseSandboxJob({
      id: "attach-1",
      attachments: [{ file: "deepseek_html_abc.txt", as: "index.html" }],
      steps: [{ name: "чтение", cmd: "node -e \"console.log(require('fs').readFileSync('index.html','utf8'))\"" }]
    });
    assert.equal(job.attachments.length, 1);
    assert.equal(job.attachments[0].as, "index.html");

    const result = await runSandboxJob({
      job,
      workingRoot: join(root, "working"),
      inboxChannel: join(root, "inbox"),
      attachmentDirs: [done]
    });
    assert.equal(result.ok, true, result.error ?? "");
    assert.match(result.steps[0].stdout, /Привет/);
    assert.equal(readFileSync(join(result.workDir, "index.html"), "utf8"), "<h1>Привет</h1>");
  } finally {
    await cleanup(root);
  }
});
test("вложение из метки раскладывается по вложенному пути", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-nested-"));
  try {
    const done = join(root, "done");
    mkdirSync(done, { recursive: true });
    writeFileSync(join(done, "page-1-f02-app.js"), "console.log('nested');\n", "utf8");

    const job = parseSandboxJob({
      id: "nested-1",
      attachments: [{ file: "page-1-f02-app.js", as: "src/app.js" }],
      steps: [
        { name: "путь", cmd: 'node -e "console.log(require(\'fs\').existsSync(\'src/app.js\'))"' },
        { name: "запуск", cmd: "node src/app.js" }
      ]
    });

    const result = await runSandboxJob({
      job,
      workingRoot: join(root, "working"),
      inboxChannel: join(root, "inbox"),
      attachmentDirs: [done]
    });
    assert.equal(result.ok, true, result.error ?? "");
    assert.equal(result.steps[0].stdout.trim(), "true");
    assert.equal(result.steps[1].stdout.trim(), "nested");
  } finally {
    await cleanup(root);
  }
});
test("отчёт формируется и при успехе, и при ошибке", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-report-"));
  try {
    const okResult = await runSandboxJob({
      job: parseSandboxJob({
        id: "report-ok",
        steps: [{ name: "запись", files: { "note.txt": "привет" } }]
      }),
      workingRoot: join(root, "working-ok"),
      inboxChannel: join(root, "inbox")
    });
    assert.equal(okResult.ok, true, okResult.error ?? "");
    assert.match(okResult.report, /SANDBOX OK/);
    assert.match(okResult.report, /note\.txt/);
    assert.ok(Array.isArray(okResult.files) && okResult.files.some((file) => file.path === "note.txt"));
    assert.ok(okResult.durationMs >= 0);

    const badResult = await runSandboxJob({
      job: parseSandboxJob({
        id: "report-bad",
        steps: [{ name: "падение", cmd: 'node -e "process.exit(2)"' }]
      }),
      workingRoot: join(root, "working-bad"),
      inboxChannel: join(root, "inbox")
    });
    assert.equal(badResult.ok, false);
    assert.match(badResult.report, /SANDBOX FAILED/);
    assert.match(badResult.report, /Ошибка:/);
    assert.ok(badResult.report.length > 0);
  } finally {
    await cleanup(root);
  }
});
test("expect проверяется до шагов и даёт понятную ошибку", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-expect-"));
  try {
    const job = parseSandboxJob({
      id: "expect-1",
      expect: ["index.html", "style.css"],
      steps: [{ name: "запись", files: { "note.txt": "x" } }]
    });
    assert.deepEqual(job.expect, ["index.html", "style.css"]);

    const result = await runSandboxJob({
      job,
      workingRoot: join(root, "working"),
      inboxChannel: join(root, "inbox")
    });
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /Не хватает файлов: index\.html, style\.css/);
    assert.equal(result.steps.length, 0, "шаги не должны выполняться");
    assert.match(result.report, /SANDBOX FAILED/);
  } finally {
    await cleanup(root);
  }
});
test("expect учитывает файлы, объявленные внутри steps", async () => {
  const root = mkdtempSync(join(tmpdir(), "msb-job-expect-inline-"));
  try {
    const job = parseSandboxJob({
      id: "expect-inline",
      expect: ["index.html"],
      steps: [
        {
          name: "проверка",
          cmd: 'node -e "console.log(require(\'fs\').readFileSync(\'index.html\',\'utf8\').length)"',
          files: { "index.html": "<!DOCTYPE html><html><body>ok</body></html>" }
        }
      ]
    });
    const result = await runSandboxJob({
      job,
      workingRoot: join(root, "working"),
      inboxChannel: join(root, "inbox")
    });
    assert.equal(result.ok, true, result.error ?? "");
    assert.ok(Number(result.steps[0].stdout.trim()) > 0);
    assert.ok(result.files.some((file) => file.path === "index.html"));
  } finally {
    await cleanup(root);
  }
});
test("пустой files массивом считается пустым объектом", () => {
  const job = parseSandboxJob({
    id: "empty-files",
    steps: [{ name: "a", cmd: "echo hi", files: [] }]
  });
  assert.deepEqual(job.steps[0].files, {});
  assert.throws(
    () => parseSandboxJob({ steps: [{ cmd: "x", files: ["a.txt"] }] }),
    /files шага 1 должен быть объектом/
  );
});
test("таймауты плана и шага считаются в секундах", () => {
  const job = parseSandboxJob({
    id: "timeouts",
    timeout: 60,
    steps: [{ name: "a", cmd: "echo hi", timeout: 30 }]
  });
  assert.equal(job.timeoutMs, 60000);
  assert.equal(job.steps[0].timeoutMs, 30000);

  const millis = parseSandboxJob({ id: "ms", timeout: 90000, steps: [{ cmd: "echo hi" }] });
  assert.equal(millis.timeoutMs, 90000);
});
