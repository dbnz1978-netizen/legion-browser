import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const require = createRequire(import.meta.url);
const { KnowledgeService } = require(
  "../dist/main/knowledge/knowledge-service.js"
);
const { KnowledgeError } = require("../dist/main/knowledge/knowledge-errors.js");

const BASE_TIME = "2026-12-16T10:00:00.000Z";
const SHIPPED_APP_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "skills",
  "app"
);
const SHIPPED_SKILLS_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "skills"
);

function makeAppRecord(overrides = {}) {
  return {
    schemaVersion: 1,
    id: "app-skill",
    layer: "app",
    kind: "skill",
    title: "App skill",
    description: "Базовый навык",
    scope: "global",
    tags: ["app", "base"],
    status: "active",
    content: "base line 1\nbase line 2",
    source: "app",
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
  const root = await mkdtemp(join(tmpdir(), "legion-knowledge-"));
  const appBaseDir = join(root, "app");
  const dataDir = join(root, "data");
  await mkdir(appBaseDir, { recursive: true });
  for (const record of options.appRecords ?? []) {
    await writeJson(join(appBaseDir, `${record.id}.json`), record);
  }
  let now = options.now ? new Date(options.now) : new Date(BASE_TIME);
  const clock = () => now;
  const makeService = (author = "agent:test") =>
    new KnowledgeService({ appBaseDir, dataDir, clock, defaultAuthor: author });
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

async function expectCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

test("service loads the shipped app skills and writes no app base files", async () => {
  const root = await mkdtemp(join(tmpdir(), "legion-knowledge-shipped-"));
  try {
    const dataDir = join(root, "data");
    const service = new KnowledgeService({
      appBaseDir: SHIPPED_APP_DIR,
      dataDir,
      clock: () => new Date(BASE_TIME),
      defaultAuthor: "agent:test"
    });
    await service.initialize();

    const skills = await service.index({ kinds: ["skill"] });
    assert.deepEqual(
      skills.map((entry) => entry.id).sort(),
      ["app-control", "knowledge-management", "page-control", "sandbox", "site-delegation"]
    );
    for (const entry of skills) {
      assert.equal(entry.layer, "app");
      assert.equal(entry.kind, "skill");
      assert.equal(entry.status, "active");
      assert.equal("content" in entry, false);
      assert.equal(typeof entry.title, "string");
      assert.equal(typeof entry.description, "string");
    }

    const sandbox = await service.read("sandbox");
    assert.equal(sandbox.layer, "app");
    assert.match(sandbox.content, /`action`/);
    assert.ok(sandbox.tools.includes("sandbox"));
    assert.deepEqual(sandbox.links, ["app-control", "knowledge-management"]);

    const files = await readdir(SHIPPED_APP_DIR);
    assert.ok(files.includes("app-control.json"));
    assert.ok(files.includes("sandbox.json"));
    assert.ok(files.includes("knowledge-management.json"));
    assert.ok(files.includes("page-control.json"));
    assert.ok(files.includes("site-delegation.json"));
    assert.deepEqual(
      files.filter((name) => name.endsWith(".json")).sort(),
      [
        "app-control.json",
        "knowledge-management.json",
        "page-control.json",
        "sandbox.json",
        "site-delegation.json"
      ]
    );
    assert.deepEqual(await readdir(join(dataDir, "user")), []);
    assert.deepEqual(await readdir(join(dataDir, "app_overrides")), []);
    assert.deepEqual(await readdir(join(dataDir, "agent")), []);

    // Корень skills с подкаталогом app/ тоже поддерживается (путь из сборки).
    const rootDataDir = join(root, "root-data");
    const rootService = new KnowledgeService({
      appBaseDir: SHIPPED_SKILLS_ROOT,
      dataDir: rootDataDir,
      clock: () => new Date(BASE_TIME),
      defaultAuthor: "agent:test"
    });
    await rootService.initialize();
    assert.deepEqual(
      (await rootService.index({ kinds: ["skill"] }))
        .map((entry) => entry.id)
        .sort(),
      ["app-control", "knowledge-management", "page-control", "sandbox", "site-delegation"]
    );
    const report = await rootService.audit({
      tools: [
        "tabs",
        "saved_tabs",
        "proxies",
        "settings",
        "ui",
        "modules",
        "sandbox",
        "knowledge",
        "page",
        "site"
      ]
    });
    assert.equal(
      report.issues.some((issue) => issue.code === "unknown-tool"),
      false
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("propose writes nothing until the host applies it, then revisions track versions", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const service = env.makeService();
    await service.initialize();

    const created = await service.propose({
      operation: "create",
      layer: "user",
      record: {
        id: "user-note",
        kind: "knowledge",
        title: "Заметка",
        description: "Описание",
        tags: ["Notes"],
        content: "строка 1\nстрока 2"
      },
      author: "agent:test",
      summary: "Добавить заметку"
    });
    assert.equal(created.status, "pending");
    assert.equal(created.action, "create");
    assert.equal(created.origin, "propose");
    assert.equal(created.summary, "Добавить заметку");
    assert.equal(created.author, "agent:test");
    assert.equal(created.after.id, "user-note");
    assert.equal(created.after.version, 1);
    assert.equal(created.after.scope, "global");
    assert.deepEqual(created.after.tags, ["Notes"]);
    assert.ok(created.diff.additions >= 2);

    assert.equal((await service.index({ layers: ["user"] })).length, 0);
    assert.equal((await service.search({ query: "Заметка" })).length, 0);
    await expectCode(service.read("user-note"), "KNOWLEDGE_RECORD_NOT_FOUND");

    const applied = await service.apply(created.id, { approvedBy: "user" });
    assert.equal(applied.status, "applied");
    assert.equal(applied.appliedBy, "user");
    assert.equal(applied.revisionId, applied.revisionIds[0]);

    const note = await service.read("user-note");
    assert.equal(note.content, "строка 1\nстрока 2");
    assert.equal(note.version, 1);
    assert.equal(note.layer, "user");
    assert.equal(note.createdAt, BASE_TIME);

    const revision = await service.getRevision(applied.revisionId);
    assert.ok(revision instanceof Object);
    assert.equal(revision.action, "create");
    assert.equal(revision.before, null);
    assert.equal(revision.after.content, "строка 1\nстрока 2");
    assert.equal(revision.author, "agent:test");
    assert.equal(revision.approvedBy, "user");
    assert.equal(revision.proposalId, created.id);
    await expectCode(
      service.apply(created.id),
      "KNOWLEDGE_PROPOSAL_NOT_PENDING"
    );

    env.setNow("2026-12-16T11:00:00.000Z");
    const update = await service.propose({
      operation: "update",
      layer: "user",
      id: "user-note",
      expectedVersion: 1,
      patch: {
        content: "строка 1\nстрока 3",
        tags: ["notes", "updated"]
      },
      author: "agent:test"
    });
    assert.equal(update.action, "update");
    assert.equal(update.expectedVersion, 1);
    assert.equal(update.after.version, 2);
    assert.equal(update.before.content, "строка 1\nстрока 2");
    assert.ok(update.diff.additions >= 1 && update.diff.removals >= 1);
    assert.equal((await service.read("user-note")).content, "строка 1\nстрока 2");

    const updated = await service.apply(update.id, { approvedBy: "user" });
    assert.equal(updated.status, "applied");
    const note2 = await service.read("user-note");
    assert.equal(note2.version, 2);
    assert.equal(note2.content, "строка 1\nстрока 3");
    assert.equal(note2.updatedAt, "2026-12-16T11:00:00.000Z");
    assert.equal(note2.createdAt, BASE_TIME);
    const updateRevision = await service.getRevision(updated.revisionId);
    assert.equal(updateRevision.action, "update");
    assert.equal(updateRevision.before.content, "строка 1\nстрока 2");
    assert.equal(updateRevision.after.content, "строка 1\nстрока 3");

    const rejectedProposal = await service.propose({
      operation: "update",
      layer: "user",
      id: "user-note",
      patch: { content: "не применять" }
    });
    const rejected = await service.reject(rejectedProposal.id, {
      rejectedBy: "user",
      reason: "не нужно"
    });
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.rejectedBy, "user");
    assert.equal(rejected.rejectReason, "не нужно");
    await expectCode(
      service.apply(rejectedProposal.id),
      "KNOWLEDGE_PROPOSAL_NOT_PENDING"
    );
    await expectCode(
      service.reject(created.id),
      "KNOWLEDGE_PROPOSAL_NOT_PENDING"
    );
    assert.equal((await service.read("user-note")).content, "строка 1\nстрока 3");

    const revisions = await service.listRevisions({ recordId: "user-note" });
    assert.equal(revisions.length, 2);
    assert.ok(revisions.every((item) => item.layer === "user"));
    const pending = await service.listProposals({ status: "pending" });
    assert.equal(pending.length, 0);
    assert.ok((await service.listProposals({ status: "applied" })).length === 2);
    assert.ok(
      (await service.listProposals({ status: "rejected" })).length === 1
    );
  } finally {
    await env.cleanup();
  }
});

test("index, search and read respect status, scope, tags and limits", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const service = env.makeService();
    await service.initialize();
    async function create(record) {
      const proposal = await service.propose({
        operation: "create",
        layer: "user",
        record
      });
      return service.apply(proposal.id, { approvedBy: "user" });
    }

    await create({
      id: "active-user",
      kind: "knowledge",
      title: "Активная заметка",
      description: "про вкладки",
      tags: ["tabs", "search"],
      content: "активный текст",
      scope: "global"
    });
    await create({
      id: "archived-user",
      kind: "knowledge",
      title: "Архивная заметка",
      tags: ["tabs"],
      content: "архивный текст",
      scope: "global",
      status: "archived"
    });
    await create({
      id: "tab-user",
      kind: "knowledge",
      title: "Для вкладки",
      tags: ["tabs"],
      content: "текст для вкладки",
      scope: "tab",
      scopeId: "tab-1"
    });
    await create({
      id: "proposed-user",
      kind: "knowledge",
      title: "Черновик",
      tags: ["tabs"],
      content: "черновой текст",
      scope: "global",
      status: "proposed"
    });

    const active = await service.index();
    assert.ok(active.some((entry) => entry.id === "active-user"));
    assert.equal(active.some((entry) => entry.id === "proposed-user"), false);
    assert.equal(active.some((entry) => entry.id === "archived-user"), false);

    const withArchived = await service.index({ includeArchived: true });
    assert.ok(withArchived.some((entry) => entry.id === "archived-user"));
    assert.equal(
      withArchived.some((entry) => entry.id === "proposed-user"),
      false
    );

    const userEntries = await service.index({ layers: ["user"] });
    assert.deepEqual(
      userEntries.map((entry) => entry.id).sort(),
      ["active-user", "tab-user"]
    );
    assert.equal(userEntries.some((entry) => "content" in entry), false);

    const byQuery = await service.search({ query: "активный" });
    assert.ok(byQuery.some((item) => item.id === "active-user"));
    assert.equal(byQuery.some((item) => item.id === "archived-user"), false);
    assert.equal(byQuery.some((item) => item.id === "tab-user"), false);
    assert.equal((await service.search({ query: "черновой" })).length, 0);
    assert.equal((await service.search({ query: "архивный" })).length, 0);

    const byTags = await service.search({ tags: ["tabs"], limit: 1 });
    assert.equal(byTags.length, 1);
    assert.equal((await service.search({ tags: ["tabs"] })).some((item) => item.id === "proposed-user"), false);
    assert.equal((await service.search({ tags: ["tabs"] })).some((item) => item.id === "archived-user"), false);

    const inTab = await service.search({
      tags: ["tabs"],
      context: { tabId: "tab-1" }
    });
    assert.ok(inTab.some((item) => item.id === "tab-user"));
    const otherTab = await service.search({
      tags: ["tabs"],
      context: { tabId: "tab-2" }
    });
    assert.equal(otherTab.some((item) => item.id === "tab-user"), false);
    assert.ok(otherTab.some((item) => item.id === "active-user"));

    await expectCode(
      service.read("tab-user", { context: { tabId: "tab-2" } }),
      "KNOWLEDGE_RECORD_NOT_FOUND"
    );
    assert.equal(
      (await service.read("tab-user", { context: { tabId: "tab-1" } })).id,
      "tab-user"
    );

    await expectCode(
      service.read("proposed-user"),
      "KNOWLEDGE_RECORD_NOT_FOUND"
    );
    assert.equal(
      (await service.read("proposed-user", { includeProposed: true })).status,
      "proposed"
    );
    const listed = await service.list({
      statuses: ["proposed"],
      layers: ["user"]
    });
    assert.deepEqual(
      listed.map((entry) => entry.id),
      ["proposed-user"]
    );

    const error = await service.read("missing").catch((caught) => caught);
    assert.ok(error instanceof KnowledgeError);
    assert.equal(error.code, "KNOWLEDGE_RECORD_NOT_FOUND");
  } finally {
    await env.cleanup();
  }
});

test("app base is read-only; edits are stored in app_overrides with base identity", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const baseFile = join(env.appBaseDir, "app-skill.json");
    const baseBefore = await readFile(baseFile, "utf8");
    const service = env.makeService();
    await service.initialize();

    await expectCode(
      service.propose({
        operation: "create",
        layer: "app",
        record: { kind: "skill", title: "Новый", content: "x" }
      }),
      "KNOWLEDGE_APP_BASE_READ_ONLY"
    );
    await expectCode(
      service.propose({ operation: "delete", layer: "app", id: "app-skill" }),
      "KNOWLEDGE_APP_BASE_READ_ONLY"
    );

    const edit = await service.propose({
      operation: "update",
      layer: "app",
      id: "app-skill",
      patch: {
        content: "base line 1\nbase line 2\nnew line",
        description: "Изменено"
      },
      author: "agent:test"
    });
    assert.equal(edit.layer, "app_overrides");
    assert.equal(edit.action, "create");
    assert.equal(edit.origin, "propose");
    assert.equal(edit.recordId, "app-skill");
    assert.equal(edit.expectedVersion, null);
    assert.equal(edit.expectedBaseVersion, 1);
    assert.equal(edit.before.layer, "app");
    assert.equal(edit.before.content, "base line 1\nbase line 2");
    assert.equal(edit.after.layer, "app_overrides");
    assert.equal(edit.after.baseId, "app-skill");
    assert.equal(edit.after.baseVersion, 1);
    assert.equal(edit.after.version, 1);

    assert.equal((await service.read("app-skill")).layer, "app");
    const applied = await service.apply(edit.id, { approvedBy: "user" });
    assert.equal(applied.status, "applied");

    const effective = await service.read("app-skill");
    assert.equal(effective.layer, "app_overrides");
    assert.equal(effective.content, "base line 1\nbase line 2\nnew line");
    assert.equal(effective.baseId, "app-skill");
    assert.equal(effective.baseVersion, 1);
    const original = await service.read("app-skill", { layer: "app" });
    assert.equal(original.layer, "app");
    assert.equal(original.content, "base line 1\nbase line 2");
    assert.equal(await readFile(baseFile, "utf8"), baseBefore);
    assert.ok(
      (await readdir(join(env.dataDir, "app_overrides"))).includes(
        "app-skill.json"
      )
    );
    const indexEntry = (await service.index()).find(
      (entry) => entry.id === "app-skill"
    );
    assert.equal(indexEntry.layer, "app_overrides");
    assert.equal(indexEntry.baseVersion, 1);

    const editAgain = await service.propose({
      operation: "update",
      layer: "app",
      id: "app-skill",
      expectedVersion: 1,
      patch: { content: "override v2" }
    });
    assert.equal(editAgain.action, "update");
    assert.equal(editAgain.expectedVersion, 1);
    assert.equal(editAgain.expectedBaseVersion, 1);
    assert.equal(editAgain.after.version, 2);
    await service.apply(editAgain.id, { approvedBy: "user" });
    assert.equal((await service.read("app-skill")).content, "override v2");
    assert.equal(
      (await service.read("app-skill", { layer: "app" })).content,
      "base line 1\nbase line 2"
    );
    assert.equal(await readFile(baseFile, "utf8"), baseBefore);

    const draft = await service.propose({
      operation: "update",
      layer: "app",
      id: "app-skill",
      patch: { content: "draft override", status: "proposed" }
    });
    await service.apply(draft.id, { approvedBy: "user" });
    const visible = (await service.index()).find(
      (entry) => entry.id === "app-skill"
    );
    assert.equal(visible.layer, "app");
    assert.equal(visible.status, "active");
    assert.equal(
      (await service.search({ query: "draft override" })).some(
        (item) => item.id === "app-skill"
      ),
      false
    );
    assert.equal((await service.read("app-skill")).layer, "app");
    assert.equal(
      (
        await service.read("app-skill", {
          layer: "app_overrides",
          includeProposed: true
        })
      ).status,
      "proposed"
    );
  } finally {
    await env.cleanup();
  }
});

test("revert proposes restoring a previous revision and applies only after confirmation", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const service = env.makeService();
    await service.initialize();
    const created = await service.propose({
      operation: "create",
      layer: "user",
      record: {
        id: "note",
        kind: "knowledge",
        title: "Заметка",
        content: "v1"
      }
    });
    const createdApplied = await service.apply(created.id, {
      approvedBy: "user"
    });

    env.setNow("2026-12-16T11:00:00.000Z");
    const changed = await service.propose({
      operation: "update",
      layer: "user",
      id: "note",
      patch: { content: "v2" }
    });
    const changedApplied = await service.apply(changed.id, {
      approvedBy: "user"
    });

    const revertUpdate = await service.revert({
      revisionId: changedApplied.revisionId,
      author: "agent:test"
    });
    assert.equal(revertUpdate.status, "pending");
    assert.equal(revertUpdate.action, "update");
    assert.equal(revertUpdate.origin, "revert");
    assert.equal(revertUpdate.revertOfRevisionId, changedApplied.revisionId);
    assert.equal(revertUpdate.before.content, "v2");
    assert.equal(revertUpdate.after.content, "v1");
    assert.equal((await service.read("note")).content, "v2");

    const reverted = await service.apply(revertUpdate.id, {
      approvedBy: "user"
    });
    assert.equal(reverted.status, "applied");
    const restored = await service.read("note");
    assert.equal(restored.content, "v1");
    assert.equal(restored.version, 3);
    const revertRevision = await service.getRevision(reverted.revisionId);
    assert.equal(revertRevision.origin, "revert");
    assert.equal(revertRevision.originRevisionId, changedApplied.revisionId);

    const revertCreate = await service.revert({
      revisionId: createdApplied.revisionId
    });
    assert.equal(revertCreate.action, "delete");
    assert.equal(revertCreate.after, null);
    assert.equal(revertCreate.before.content, "v1");
    const deleted = await service.apply(revertCreate.id, {
      approvedBy: "user"
    });
    await expectCode(service.read("note"), "KNOWLEDGE_RECORD_NOT_FOUND");

    const restore = await service.revert({
      revisionId: deleted.revisionId
    });
    assert.equal(restore.action, "create");
    assert.equal(restore.origin, "revert");
    assert.equal(restore.after.content, "v1");
    assert.equal(restore.after.version, 4);
    await service.apply(restore.id, { approvedBy: "user" });
    const restoredAgain = await service.read("note");
    assert.equal(restoredAgain.content, "v1");
    assert.equal(restoredAgain.version, 4);
    assert.ok(
      (await service.listRevisions({ recordId: "note" })).some(
        (revision) => revision.action === "delete"
      )
    );
  } finally {
    await env.cleanup();
  }
});

test("promote prepares copy and move proposals and applies them on explicit confirmation", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const service = env.makeService();
    await service.initialize();
    const memoryProposal = await service.propose({
      operation: "create",
      layer: "agent",
      record: {
        id: "agent-memory",
        kind: "memory",
        title: "Память агента",
        content: "полезный факт"
      },
      context: { tabId: "tab-1", sessionId: "sess-1" }
    });
    await service.apply(memoryProposal.id, { approvedBy: "user" });

    const copied = await service.promote({
      id: "agent-memory",
      toLayer: "user",
      mode: "copy",
      targetId: "user-memory",
      author: "agent:test",
      summary: "Поднять в пользовательские знания"
    });
    assert.equal(copied.status, "pending");
    assert.equal(copied.origin, "promote");
    assert.equal(copied.layer, "user");
    assert.equal(copied.action, "create");
    assert.equal(copied.recordId, "user-memory");
    assert.equal(copied.after.layer, "user");
    assert.equal(copied.after.id, "user-memory");
    assert.equal(copied.after.status, "active");
    assert.equal(copied.promote.fromLayer, "agent");
    assert.equal(copied.promote.sourceId, "agent-memory");
    assert.equal(copied.promote.mode, "copy");
    assert.ok(copied.diff.fields.some((change) => change.field === "layer"));
    await expectCode(
      service.read("user-memory"),
      "KNOWLEDGE_RECORD_NOT_FOUND"
    );

    const copiedApplied = await service.apply(copied.id, {
      approvedBy: "user"
    });
    assert.equal(copiedApplied.status, "applied");
    assert.equal((await service.read("user-memory")).content, "полезный факт");
    assert.equal(
      (await service.read("agent-memory", { layer: "agent" })).content,
      "полезный факт"
    );

    const moved = await service.promote({
      id: "agent-memory",
      toLayer: "user",
      mode: "move"
    });
    assert.equal(moved.after.id, "agent-memory");
    assert.equal(moved.action, "create");
    assert.equal(moved.promote.mode, "move");
    const movedApplied = await service.apply(moved.id, {
      approvedBy: "user"
    });
    assert.equal(movedApplied.revisionIds.length, 2);
    assert.equal((await service.read("agent-memory")).layer, "user");
    await expectCode(
      service.read("agent-memory", { layer: "agent" }),
      "KNOWLEDGE_RECORD_NOT_FOUND"
    );
    const sourceRevision = (
      await service.listRevisions({ recordId: "agent-memory" })
    ).find(
      (revision) => revision.action === "delete" && revision.origin === "promote"
    );
    assert.ok(sourceRevision);
    assert.equal(sourceRevision.layer, "agent");

    const userSkill = await service.propose({
      operation: "create",
      layer: "user",
      record: {
        id: "user-skill",
        kind: "skill",
        title: "Пользовательский навык",
        content: "новое содержимое"
      }
    });
    await service.apply(userSkill.id, { approvedBy: "user" });
    const overridden = await service.promote({
      id: "user-skill",
      toLayer: "app_overrides",
      targetId: "app-skill",
      mode: "copy"
    });
    assert.equal(overridden.layer, "app_overrides");
    assert.equal(overridden.recordId, "app-skill");
    assert.equal(overridden.action, "create");
    assert.equal(overridden.after.baseId, "app-skill");
    assert.equal(overridden.after.baseVersion, 1);
    await service.apply(overridden.id, { approvedBy: "user" });
    const effective = await service.read("app-skill");
    assert.equal(effective.layer, "app_overrides");
    assert.equal(effective.content, "новое содержимое");
    await expectCode(
      service.promote({
        id: "user-skill",
        toLayer: "app_overrides",
        mode: "copy"
      }),
      "KNOWLEDGE_TARGET_REQUIRED"
    );
  } finally {
    await env.cleanup();
  }
});

test("agent memory gets the current context scope and is filtered by context", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const service = env.makeService();
    await service.initialize();

    await expectCode(
      service.propose({
        operation: "create",
        layer: "agent",
        record: {
          id: "no-scope",
          kind: "memory",
          title: "Без области",
          content: "x"
        }
      }),
      "KNOWLEDGE_SCOPE_REQUIRED"
    );

    const sessionProposal = await service.propose({
      operation: "create",
      layer: "agent",
      record: {
        id: "mem-session",
        kind: "memory",
        title: "Память сессии",
        content: "секрет сессии"
      },
      context: { tabId: "tab-1", sessionId: "sess-1", moduleId: "deepseek" }
    });
    assert.equal(sessionProposal.after.scope, "session");
    assert.equal(sessionProposal.after.scopeId, "sess-1");
    await service.apply(sessionProposal.id, { approvedBy: "user" });

    const tabProposal = await service.propose({
      operation: "create",
      layer: "agent",
      record: {
        id: "mem-tab",
        kind: "memory",
        title: "Память вкладки",
        content: "секрет вкладки"
      },
      context: { tabId: "tab-1", moduleId: "deepseek" }
    });
    assert.equal(tabProposal.after.scope, "tab");
    assert.equal(tabProposal.after.scopeId, "tab-1");
    await service.apply(tabProposal.id, { approvedBy: "user" });

    const inSession = await service.search({
      query: "секрет",
      context: { tabId: "tab-1", sessionId: "sess-1" }
    });
    assert.ok(inSession.some((item) => item.id === "mem-session"));
    assert.ok(inSession.some((item) => item.id === "mem-tab"));

    const otherTab = await service.search({
      query: "секрет",
      context: { tabId: "tab-2", sessionId: "sess-1" }
    });
    assert.ok(otherTab.some((item) => item.id === "mem-session"));
    assert.equal(otherTab.some((item) => item.id === "mem-tab"), false);

    const otherSession = await service.search({
      query: "секрет",
      context: { tabId: "tab-1", sessionId: "sess-2" }
    });
    assert.equal(otherSession.some((item) => item.id === "mem-session"), false);
    assert.ok(otherSession.some((item) => item.id === "mem-tab"));

    const globalProposal = await service.propose({
      operation: "create",
      layer: "agent",
      record: {
        id: "mem-global",
        kind: "memory",
        title: "Глобальная память",
        content: "общее знание",
        scope: "global"
      },
      context: { tabId: "tab-1", sessionId: "sess-1" }
    });
    assert.equal(globalProposal.after.scope, "global");
    assert.equal(globalProposal.after.scopeId, undefined);
    await service.apply(globalProposal.id, { approvedBy: "user" });
    const globalFound = await service.search({
      query: "общее",
      context: { tabId: "tab-2", sessionId: "sess-2" }
    });
    assert.ok(globalFound.some((item) => item.id === "mem-global"));
  } finally {
    await env.cleanup();
  }
});

test("records, proposals and revisions persist across a service restart", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const service = env.makeService();
    await service.initialize();
    const created = await service.propose({
      operation: "create",
      layer: "user",
      record: {
        id: "persisted",
        kind: "knowledge",
        title: "Сохранённая",
        content: "текст"
      }
    });
    const createdApplied = await service.apply(created.id, {
      approvedBy: "user"
    });
    const pending = await service.propose({
      operation: "update",
      layer: "user",
      id: "persisted",
      patch: { content: "обновление" }
    });

    assert.deepEqual(await readdir(join(env.dataDir, "user")), [
      "persisted.json"
    ]);
    const storedRecord = JSON.parse(
      await readFile(join(env.dataDir, "user", "persisted.json"), "utf8")
    );
    assert.equal(storedRecord.schemaVersion, 1);
    assert.equal(storedRecord.id, "persisted");
    assert.equal(storedRecord.version, 1);
    assert.ok(
      (await readdir(join(env.dataDir, "proposals"))).includes(
        `${pending.id}.json`
      )
    );
    assert.ok(
      (await readdir(join(env.dataDir, "revisions"))).includes(
        `${createdApplied.revisionId}.json`
      )
    );

    const second = env.makeService();
    await second.initialize();
    const record = await second.read("persisted");
    assert.equal(record.content, "текст");
    assert.equal(record.version, 1);
    const revision = await second.getRevision(createdApplied.revisionId);
    assert.equal(revision.after.content, "текст");
    assert.equal(revision.approvedBy, "user");
    const pendingAfterRestart = await second.getProposal(pending.id);
    assert.equal(pendingAfterRestart.status, "pending");

    await second.apply(pending.id, { approvedBy: "user" });
    assert.equal((await second.read("persisted")).content, "обновление");
    assert.equal(
      (await second.index()).some((entry) => entry.id === "persisted"),
      true
    );
    assert.equal(
      (await second.search({ query: "обновление" })).some(
        (item) => item.id === "persisted"
      ),
      true
    );
  } finally {
    await env.cleanup();
  }
});

test("concurrent proposals serialize and stale versions conflict instead of overwriting", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const service = env.makeService();
    await service.initialize();
    const create = await service.propose({
      operation: "create",
      layer: "user",
      record: {
        id: "race",
        kind: "knowledge",
        title: "Гонка",
        content: "v1"
      }
    });
    await service.apply(create.id, { approvedBy: "user" });

    const [first, second] = await Promise.all([
      service.propose({
        operation: "update",
        layer: "user",
        id: "race",
        patch: { content: "first" }
      }),
      service.propose({
        operation: "update",
        layer: "user",
        id: "race",
        patch: { content: "second" }
      })
    ]);
    assert.equal(first.expectedVersion, 1);
    assert.equal(second.expectedVersion, 1);

    const results = await Promise.allSettled([
      service.apply(first.id, { approvedBy: "user" }),
      service.apply(second.id, { approvedBy: "user" })
    ]);
    const accepted = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    assert.equal(accepted.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.code, "KNOWLEDGE_PROPOSAL_CONFLICT");

    const acceptedIndex = results.findIndex(
      (result) => result.status === "fulfilled"
    );
    const proposals = [first, second];
    const conflicting = await service.getProposal(
      proposals[acceptedIndex === 0 ? 1 : 0].id
    );
    assert.equal(conflicting.status, "conflict");
    assert.ok(conflicting.conflictReason.length > 0);

    const record = await service.read("race");
    assert.equal(record.version, 2);
    assert.ok(["first", "second"].includes(record.content));
    await expectCode(
      service.propose({
        operation: "update",
        layer: "user",
        id: "race",
        expectedVersion: 1,
        patch: { content: "third" }
      }),
      "KNOWLEDGE_VERSION_CONFLICT"
    );

    const [sameA, sameB] = await Promise.all([
      service.propose({
        operation: "create",
        layer: "user",
        record: {
          id: "same-id",
          kind: "knowledge",
          title: "Один",
          content: "1"
        }
      }),
      service.propose({
        operation: "create",
        layer: "user",
        record: {
          id: "same-id",
          kind: "knowledge",
          title: "Два",
          content: "2"
        }
      })
    ]);
    const createResults = await Promise.allSettled([
      service.apply(sameA.id),
      service.apply(sameB.id)
    ]);
    assert.equal(
      createResults.filter((result) => result.status === "fulfilled").length,
      1
    );
    assert.equal(
      createResults.filter((result) => result.status === "rejected").length,
      1
    );
    assert.equal(
      createResults.find((result) => result.status === "rejected").reason.code,
      "KNOWLEDGE_PROPOSAL_CONFLICT"
    );
    assert.equal((await service.read("same-id")).id, "same-id");
  } finally {
    await env.cleanup();
  }
});

test("legacy record files are migrated on load while broken files are kept for audit", async () => {
  const env = await createEnvironment({
    appRecords: [makeAppRecord()]
  });
  try {
    const userDir = join(env.dataDir, "user");
    await mkdir(userDir, { recursive: true });
    await writeJson(join(userDir, "legacy-note.json"), {
      kind: "knowledge",
      title: "Старая запись",
      content: "legacy text",
      scope: "global"
    });
    await writeFile(join(userDir, "broken.json"), "{not json", "utf8");

    const service = env.makeService();
    await service.initialize();
    const migrated = await service.read("legacy-note");
    assert.equal(migrated.layer, "user");
    assert.equal(migrated.version, 1);
    assert.equal(migrated.status, "active");
    assert.equal(migrated.description, "");
    assert.deepEqual(migrated.tags, []);
    assert.equal(migrated.source, "user");
    assert.equal(migrated.content, "legacy text");
    assert.equal(migrated.createdAt, BASE_TIME);
    assert.equal(migrated.updatedAt, BASE_TIME);

    const stored = JSON.parse(
      await readFile(join(userDir, "legacy-note.json"), "utf8")
    );
    assert.equal(stored.schemaVersion, 1);
    assert.equal(stored.id, "legacy-note");
    assert.equal(stored.layer, "user");
    assert.equal(stored.status, "active");

    const report = await service.audit();
    assert.ok(
      report.issues.some(
        (issue) =>
          issue.code === "load-error" && issue.file.endsWith("broken.json")
      )
    );
    assert.ok((await readdir(userDir)).includes("broken.json"));
    assert.equal(
      (await service.search({ query: "legacy" })).some(
        (item) => item.id === "legacy-note"
      ),
      true
    );
  } finally {
    await env.cleanup();
  }
});
