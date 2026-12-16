import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  findOrphanProfileDirectories,
  tabProfileDirectoryName,
  tabProfilePartition
} = require("../dist/main/tab-profiles/profile-names.js");

test("each tab id gets a stable isolated profile name", () => {
  assert.equal(
    tabProfileDirectoryName("11111111-1111-4111-8111-111111111111"),
    "legion-tab-11111111-1111-4111-8111-111111111111"
  );
  assert.equal(
    tabProfileDirectoryName("a/b"),
    "legion-tab-a%2Fb"
  );
  assert.equal(
    tabProfilePartition("tab-1"),
    "persist:legion-tab-tab-1"
  );
  assert.notEqual(
    tabProfilePartition("tab-1"),
    tabProfilePartition("tab-2")
  );
});

test("orphan profile directories exclude referenced and unrelated entries", () => {
  const entries = [
    { name: "legion-tab-valid", isDirectory: true },
    { name: "legion-tab-orphan", isDirectory: true },
    { name: "legion-tab-file", isDirectory: false },
    { name: "unrelated", isDirectory: true }
  ];
  assert.deepEqual(
    findOrphanProfileDirectories(entries, ["valid", "valid"]),
    ["legion-tab-orphan"]
  );
});

test("profile references are encoded the same way when finding orphans", () => {
  const entries = [
    { name: tabProfileDirectoryName("a/b"), isDirectory: true },
    { name: "legion-tab-a%2Fb-other", isDirectory: true }
  ];
  assert.deepEqual(
    findOrphanProfileDirectories(entries, ["a/b"]),
    ["legion-tab-a%2Fb-other"]
  );
});
