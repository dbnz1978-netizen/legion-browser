import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const { SiteRegistry } = await import(
  "../dist/main/site-delegation/site-registry.js"
);

const profile = {
  schemaVersion: 1,
  kind: "site-profile",
  id: "chatgpt",
  title: "ChatGPT",
  domains: ["chatgpt.com"],
  input: { selectors: ["textarea[placeholder]"] },
  send: { type: "enter" },
  answer: { selectors: ["[data-chatgpt-assistant-response]"] },
  timeoutMs: 1000
};

async function withTempRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), "legion-site-registry-"));
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("site registry seeds templates and exposes profile and skill", async () => {
  await withTempRoot(async (root) => {
    const templates = join(root, "templates", "chatgpt");
    await mkdir(templates, { recursive: true });
    await writeFile(
      join(templates, "profile.json"),
      JSON.stringify(profile),
      "utf8"
    );
    await writeFile(join(templates, "skill.md"), "# ChatGPT\nUse site.ask.", "utf8");
    const dataRoot = join(root, "data");
    const registry = new SiteRegistry({
      dataRoot,
      templatesRoot: join(root, "templates")
    });
    const loaded = await registry.loadProfiles();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].profile.id, "chatgpt");
    assert.equal(loaded[0].hasSkill, true);
    assert.ok(existsSync(join(dataRoot, "sites", "chatgpt", "profile.json")));
    assert.ok(existsSync(join(dataRoot, "sites", "chatgpt", "skill.md")));
    const listed = await registry.listProfiles();
    assert.deepEqual(listed, [
      {
        id: "chatgpt",
        title: "ChatGPT",
        domains: ["chatgpt.com"],
        hasSkill: true
      }
    ]);
    const skill = await registry.skill("chatgpt");
    assert.match(skill.skill, /Use site\.ask/);
    assert.equal(skill.truncated, false);
  });
});

test("site registry does not overwrite user profile or skill", async () => {
  await withTempRoot(async (root) => {
    const templates = join(root, "templates", "chatgpt");
    await mkdir(templates, { recursive: true });
    await writeFile(join(templates, "profile.json"), JSON.stringify(profile), "utf8");
    await writeFile(join(templates, "skill.md"), "template skill", "utf8");
    const dataDir = join(root, "data", "sites", "chatgpt");
    await mkdir(dataDir, { recursive: true });
    await writeFile(
      join(dataDir, "profile.json"),
      JSON.stringify({ ...profile, title: "Пользовательский ChatGPT" }),
      "utf8"
    );
    await writeFile(join(dataDir, "skill.md"), "user skill", "utf8");
    const registry = new SiteRegistry({
      dataRoot: join(root, "data"),
      templatesRoot: join(root, "templates")
    });
    const listed = await registry.listProfiles();
    assert.equal(listed[0].title, "Пользовательский ChatGPT");
    const skill = await registry.skill("chatgpt");
    assert.equal(skill.skill, "user skill");
    const profileText = await readFile(
      join(dataDir, "profile.json"),
      "utf8"
    );
    assert.match(profileText, /Пользовательский ChatGPT/);
  });
});

test("site registry skips invalid and duplicate profiles", async () => {
  await withTempRoot(async (root) => {
    const sites = join(root, "data", "sites");
    await mkdir(join(sites, "good"), { recursive: true });
    await mkdir(join(sites, "bad"), { recursive: true });
    await mkdir(join(sites, "duplicate"), { recursive: true });
    await mkdir(join(sites, "case-duplicate"), { recursive: true });
    await mkdir(join(sites, "domain-duplicate"), { recursive: true });
    await writeFile(
      join(sites, "good", "profile.json"),
      JSON.stringify(profile),
      "utf8"
    );
    await writeFile(join(sites, "bad", "profile.json"), "{", "utf8");
    await writeFile(
      join(sites, "duplicate", "profile.json"),
      JSON.stringify(profile),
      "utf8"
    );
    await writeFile(
      join(sites, "case-duplicate", "profile.json"),
      JSON.stringify({ ...profile, id: "ChatGPT" }),
      "utf8"
    );
    await writeFile(
      join(sites, "domain-duplicate", "profile.json"),
      JSON.stringify({
        ...profile,
        id: "other",
        domains: ["chatgpt.com", "www.chatgpt.com"]
      }),
      "utf8"
    );
    const registry = new SiteRegistry({ dataRoot: join(root, "data") });
    const listed = await registry.listProfiles();
    assert.equal(listed.length, 1);
    assert.ok(["chatgpt", "ChatGPT"].includes(listed[0].id));
  });
});
