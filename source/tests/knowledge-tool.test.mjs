import assert from "node:assert/strict";
import test from "node:test";
import { createKnowledgeTool } from "../dist/main/tools/knowledge-tool.js";

const proposal = {
  id: "prop-test",
  action: "create",
  origin: "propose",
  layer: "agent",
  recordId: "knowledge-test",
  expectedVersion: null,
  expectedBaseVersion: null,
  before: null,
  after: {
    id: "knowledge-test",
    layer: "agent",
    kind: "knowledge",
    title: "Test",
    description: "test",
    scope: "tab",
    scopeId: "tab-1",
    tags: [],
    status: "active",
    content: "content",
    source: "agent",
    version: 1,
    createdAt: "2026-12-16T00:00:00.000Z",
    updatedAt: "2026-12-16T00:00:00.000Z"
  },
  diff: {
    fields: [{ field: "title", before: undefined, after: "Test" }],
    hunks: [],
    additions: 1,
    removals: 0,
    changed: true
  },
  summary: "Test proposal",
  author: "agent",
  createdAt: "2026-12-16T00:00:00.000Z",
  status: "pending"
};

function createHarness(approved) {
  const calls = { propose: [], apply: [], reject: [] };
  const service = {
    async propose(input) {
      calls.propose.push(input);
      return proposal;
    },
    async apply(id, options) {
      calls.apply.push({ id, options });
      return { ...proposal, status: "applied", revisionId: "rev-test" };
    },
    async reject(id, options) {
      calls.reject.push({ id, options });
      return { ...proposal, status: "rejected" };
    }
  };
  const approval = {
    async request(card, signal) {
      calls.approval = { card, aborted: signal?.aborted ?? false };
      return approved;
    }
  };
  return {
    calls,
    tool: createKnowledgeTool(service, approval, ["knowledge"])
  };
}

const context = {
  windowId: "main",
  tabId: "tab-1",
  intellectId: "intellect-1",
  moduleId: "deepseek-chat",
  sessionId: "session-1",
  requestId: "request-1"
};

test("knowledge propose auto-scopes agent memory and applies only after approval", async () => {
  const { calls, tool } = createHarness(true);
  const result = await tool.execute(
    {
      action: "propose",
      operation: "create",
      layer: "agent",
      record: { kind: "knowledge", title: "Test", content: "content" }
    },
    context,
    new AbortController().signal
  );
  assert.equal(result.ok, true);
  assert.equal(result.data.approved, true);
  assert.equal(calls.propose[0].record.scopeId, "tab-1");
  assert.equal(calls.approval.card.sourceTabId, "tab-1");
  assert.deepEqual(calls.apply, [
    { id: "prop-test", options: { approvedBy: "user" } }
  ]);
  assert.equal(calls.reject.length, 0);
});

test("knowledge propose rejects changes when the user cancels the card", async () => {
  const { calls, tool } = createHarness(false);
  const result = await tool.execute(
    {
      action: "propose",
      operation: "create",
      layer: "agent",
      record: { kind: "knowledge", title: "Test", content: "content" }
    },
    context,
    new AbortController().signal
  );
  assert.equal(result.ok, true);
  assert.equal(result.data.approved, false);
  assert.equal(calls.apply.length, 0);
  assert.equal(calls.reject.length, 1);
});

test("knowledge propose rejects a scopeId from another tab", async () => {
  const { calls, tool } = createHarness(true);
  await assert.rejects(
    () =>
      tool.execute(
        {
          action: "propose",
          operation: "create",
          layer: "agent",
          record: {
            kind: "knowledge",
            title: "Test",
            content: "content",
            scope: "tab",
            scopeId: "tab-other"
          }
        },
        context,
        new AbortController().signal
      ),
    (error) => error.code === "INVALID_SCOPE"
  );
  assert.equal(calls.propose.length, 0);
});
