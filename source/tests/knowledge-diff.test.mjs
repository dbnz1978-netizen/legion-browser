import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  buildKnowledgeDiff,
  formatKnowledgeDiff
} = require("../dist/main/knowledge/knowledge-diff.js");

function record(overrides = {}) {
  return {
    id: "note",
    layer: "user",
    kind: "knowledge",
    title: "Заметка",
    description: "Описание",
    scope: "global",
    tags: ["one"],
    status: "active",
    content: "alpha\nbeta\ngamma",
    source: "user",
    version: 1,
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    ...overrides
  };
}

test("diff counts added and removed lines and keeps context", () => {
  const before = record();
  const after = record({ content: "alpha\nBETA\ngamma\ndelta", version: 2 });
  const diff = buildKnowledgeDiff(before, after);
  assert.equal(diff.changed, true);
  assert.equal(diff.additions, 2);
  assert.equal(diff.removals, 1);
  const lines = diff.hunks.flatMap((hunk) => hunk.lines);
  assert.ok(lines.some((line) => line.kind === "removed" && line.text === "beta"));
  assert.ok(lines.some((line) => line.kind === "added" && line.text === "BETA"));
  assert.ok(lines.some((line) => line.kind === "context" && line.text === "alpha"));
  const formatted = formatKnowledgeDiff(diff);
  assert.match(formatted, /-beta/);
  assert.match(formatted, /\+BETA/);
  assert.match(formatted, /@@ /);
});

test("diff tracks metadata but ignores version and timestamps", () => {
  const before = record();
  const after = record({
    title: "Новая заметка",
    tags: ["one", "two"],
    version: 2,
    updatedAt: "2026-12-16T11:00:00.000Z"
  });
  const diff = buildKnowledgeDiff(before, after);
  const fields = diff.fields.map((change) => change.field);
  assert.ok(fields.includes("title"));
  assert.ok(fields.includes("tags"));
  assert.equal(fields.includes("version"), false);
  assert.equal(fields.includes("updatedAt"), false);
  assert.equal(fields.includes("content"), false);
  assert.equal(diff.additions, 0);
  assert.equal(diff.removals, 0);
  assert.equal(diff.changed, true);
  assert.match(formatKnowledgeDiff(diff), /~ title:/);
});

test("diff for create and delete lists content lines and fields", () => {
  const after = record({ content: "one\ntwo" });
  const created = buildKnowledgeDiff(null, after);
  assert.equal(created.changed, true);
  assert.equal(created.additions, 2);
  assert.equal(created.removals, 0);
  assert.ok(created.fields.some((change) => change.field === "title"));
  assert.equal(created.fields.find((change) => change.field === "title").before, null);

  const deleted = buildKnowledgeDiff(after, null);
  assert.equal(deleted.changed, true);
  assert.equal(deleted.removals, 2);
  assert.equal(deleted.additions, 0);
  assert.equal(deleted.fields.find((change) => change.field === "title").after, null);
  assert.match(formatKnowledgeDiff(deleted), /-one/);
});

test("identical records produce no changes", () => {
  const before = record();
  const after = record({ version: 5, updatedAt: "2026-12-20T00:00:00.000Z" });
  const diff = buildKnowledgeDiff(before, after);
  assert.equal(diff.changed, false);
  assert.equal(diff.fields.length, 0);
  assert.equal(diff.hunks.length, 0);
  assert.equal(formatKnowledgeDiff(diff), "");
});
