import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { KnowledgeService } = require(
  "../dist/main/knowledge/knowledge-service.js"
);

const BASE_TIME = "2026-12-16T10:00:00.000Z";

function makeAppRecord(overrides = {}) {
  return {
    schemaVersion: 1,
    id: "app-skill",
    layer: "app",
    kind: "skill",
    title: "App skill",
    description: "Базовый навык",
    scope: "global",
    tags: ["app"],
    status: "active",
    content: "base content",
    source: "app",
    version: 1,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    tools: ["tabs.open"],
    ...overrides
  };
}

function makeRecord(overrides = {}) {
  return {
    schemaVersion: 1,
    id: "record",
    layer: "user",
    kind: "knowledge",
    title: "Запись",
    description: "",
    scope: "global",
    tags: [],
    status: "active",
    content: "содержимое",
    source: "user",
    version: 1,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    ...overrides
  };
}

async function writeJson(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

async function createEnvironment(options = {}) {
  const root = await mkdtemp(join(tmpdir(), "legion-knowledge-audit-"));
  const appBaseDir = join(root, "app");
  const dataDir = join(root, "data");
  await mkdir(appBaseDir, { recursive: true });
  for (const record of options.appRecords ?? []) {
    await writeJson(join(appBaseDir, `${record.id}.json`), record);
  }
  let now = options.now ? new Date(options.now) : new Date(BASE_TIME);
  const clock = () => now;
  const makeService = () =>
    new KnowledgeService({
      appBaseDir,
      dataDir,
      clock,
      defaultAuthor: "agent:test"
    });
  return {
    root,
    appBaseDir,
    dataDir,
    makeService,
    setNow(value) {
      now = value instanceof Date ? value : new Date(value);
    },
    cleanup() {
      return rm(root, { recursive: true, force: true });
    }
  };
}

test("audit reports duplicates, conflicts, broken links and unknown tools without changing files", async () => {
  const env = await createEnvironment({ appRecords: [makeAppRecord()] });
  try {
    const userDir = join(env.dataDir, "user");
    await mkdir(userDir, { recursive: true });
    await writeJson(
      join(userDir, "same-a.json"),
      makeRecord({ id: "same-a", title: "Дубль A", content: "одинаковый текст" })
    );
    await writeJson(
      join(userDir, "same-b.json"),
      makeRecord({ id: "same-b", title: "Дубль B", content: "одинаковый текст" })
    );
    await writeJson(
      join(userDir, "title-a.json"),
      makeRecord({
        id: "title-a",
        title: "Одинаковый заголовок",
        content: "первый"
      })
    );
    await writeJson(
      join(userDir, "title-b.json"),
      makeRecord({
        id: "title-b",
        title: "Одинаковый заголовок",
        content: "второй"
      })
    );
    await writeJson(
      join(userDir, "link.json"),
      makeRecord({
        id: "link",
        title: "Ссылка",
        content: "ссылка",
        links: ["missing-record"]
      })
    );
    await writeJson(
      join(userDir, "tools.json"),
      makeRecord({
        id: "tools",
        title: "Инструменты",
        content: "инструменты",
        tools: ["tabs.open", "ghost.tool"]
      })
    );

    const service = env.makeService();
    await service.initialize();
    const report = await service.audit({
      tools: ["tabs.open", "knowledge.search"]
    });
    const byCode = (code) =>
      report.issues.filter((issue) => issue.code === code);

    const duplicate = byCode("duplicate-content").find(
      (issue) =>
        issue.details.ids.includes("same-a") &&
        issue.details.ids.includes("same-b")
    );
    assert.ok(duplicate);

    const conflict = byCode("conflict-title").find(
      (issue) => issue.details.ids.includes("title-a") &&
        issue.details.ids.includes("title-b")
    );
    assert.ok(conflict);
    assert.equal(conflict.layer, "user");

    const broken = byCode("broken-link").find(
      (issue) => issue.recordId === "link"
    );
    assert.ok(broken);
    assert.deepEqual(broken.details.links, ["missing-record"]);

    const unknown = byCode("unknown-tool").find(
      (issue) => issue.recordId === "tools"
    );
    assert.ok(unknown);
    assert.deepEqual(unknown.details.tools, ["ghost.tool"]);
    assert.equal(
      byCode("unknown-tool").some((issue) => issue.recordId === "app-skill"),
      false
    );

    assert.deepEqual((await readdir(userDir)).sort(), [
      "link.json",
      "same-a.json",
      "same-b.json",
      "title-a.json",
      "title-b.json",
      "tools.json"
    ]);
    assert.equal((await service.read("link")).links[0], "missing-record");

    const withoutTools = await service.audit();
    assert.equal(
      withoutTools.issues.some((issue) => issue.code === "unknown-tool"),
      false
    );
  } finally {
    await env.cleanup();
  }
});

test("audit flags stale overrides after an app base update and orphan overrides", async () => {
  const env = await createEnvironment({ appRecords: [makeAppRecord()] });
  try {
    const service = env.makeService();
    await service.initialize();
    const edit = await service.propose({
      operation: "update",
      layer: "app",
      id: "app-skill",
      patch: { content: "override content" }
    });
    await service.apply(edit.id, { approvedBy: "user" });

    await writeJson(
      join(env.appBaseDir, "app-skill.json"),
      makeAppRecord({
        version: 2,
        content: "base v2",
        updatedAt: "2026-12-17T10:00:00.000Z"
      })
    );
    await writeJson(
      join(env.dataDir, "app_overrides", "ghost.json"),
      makeRecord({
        id: "ghost",
        layer: "app_overrides",
        baseId: "ghost",
        baseVersion: 1,
        title: "Ghost",
        content: "orphan"
      })
    );

    const reopened = env.makeService();
    await reopened.initialize();
    const report = await reopened.audit();
    const stale = report.issues.filter(
      (issue) => issue.code === "stale-override"
    );
    const mismatch = stale.find(
      (issue) =>
        issue.recordId === "app-skill" &&
        issue.details.reason === "base-version-mismatch"
    );
    assert.ok(mismatch);
    assert.equal(mismatch.details.baseVersion, 1);
    assert.equal(mismatch.details.currentBaseVersion, 2);

    const orphan = stale.find(
      (issue) =>
        issue.recordId === "ghost" && issue.details.reason === "missing-base"
    );
    assert.ok(orphan);

    const effective = await reopened.read("app-skill");
    assert.equal(effective.layer, "app_overrides");
    assert.equal(effective.content, "override content");
    assert.equal(
      (await reopened.read("app-skill", { layer: "app" })).content,
      "base v2"
    );
  } finally {
    await env.cleanup();
  }
});

test("audit flags stale records and stale pending proposals", async () => {
  const env = await createEnvironment({ appRecords: [makeAppRecord()] });
  try {
    const userDir = join(env.dataDir, "user");
    await mkdir(userDir, { recursive: true });
    await writeJson(
      join(userDir, "old.json"),
      makeRecord({
        id: "old",
        title: "Старая",
        content: "старый текст",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z"
      })
    );

    const service = env.makeService();
    await service.initialize();
    const recent = await service.audit({ maxAgeDays: 30 });
    assert.ok(
      recent.issues.some(
        (issue) => issue.code === "stale-record" && issue.recordId === "old"
      )
    );
    const relaxed = await service.audit({ maxAgeDays: 1000 });
    assert.equal(
      relaxed.issues.some(
        (issue) => issue.code === "stale-record" && issue.recordId === "old"
      ),
      false
    );

    const pending = await service.propose({
      operation: "create",
      layer: "user",
      record: {
        id: "draft-note",
        kind: "knowledge",
        title: "Черновик",
        content: "черновик"
      }
    });
    env.setNow("2026-12-31T10:00:00.000Z");
    const stale = await service.audit({ staleProposalDays: 14 });
    assert.ok(
      stale.issues.some(
        (issue) =>
          issue.code === "stale-proposal" &&
          issue.details.proposalId === pending.id
      )
    );
    assert.equal((await service.getProposal(pending.id)).status, "pending");
  } finally {
    await env.cleanup();
  }
});
