import assert from "node:assert/strict";
import test from "node:test";

const { parseSiteProfileContent, SiteDelegationError } = await import(
  "../dist/main/site-delegation/site-profile.js"
);

const valid = {
  schemaVersion: 1,
  kind: "site-profile",
  id: "chatgpt",
  title: "ChatGPT",
  domains: ["chatgpt.com", "www.chatgpt.com"],
  input: { selectors: ["textarea[placeholder]", "textarea[placeholder]"] },
  send: { type: "enter", key: "Enter" },
  answer: {
    selectors: ["[data-message-author-role=\"assistant\"]"],
    contentSelector: ".markdown"
  },
  generating: { selectors: ["button[data-testid=\"stop-button\"]"] },
  timeoutMs: 90000,
  pollMs: 300,
  stableMs: 1000
};

test("site profile parser accepts a valid profile", () => {
  const profile = parseSiteProfileContent(JSON.stringify(valid), "chatgpt");
  assert.equal(profile.id, "chatgpt");
  assert.equal(profile.title, "ChatGPT");
  assert.deepEqual(profile.input.selectors, ["textarea[placeholder]"]);
  assert.equal(profile.send.type, "enter");
  assert.equal(profile.send.key, "Enter");
  assert.equal(profile.answer.contentSelector, ".markdown");
  assert.equal(profile.timeoutMs, 90000);
});

test("site profile parser rejects malformed JSON and wrong kind", () => {
  assert.throws(
    () => parseSiteProfileContent("{", "bad-json"),
    (error) =>
      error instanceof SiteDelegationError &&
      error.code === "SITE_PROFILE_INVALID"
  );
  assert.throws(
    () =>
      parseSiteProfileContent(
        JSON.stringify({ ...valid, kind: "skill" }),
        "bad-kind"
      ),
    (error) =>
      error instanceof SiteDelegationError &&
      error.code === "SITE_PROFILE_INVALID"
  );
});

test("site profile parser validates selectors, domains and send type", () => {
  for (const patch of [
    { domains: [] },
    { input: { selectors: [] } },
    { answer: { selectors: [] } },
    { send: { type: "click", selectors: [] } },
    { send: { type: "unknown" } }
  ]) {
    assert.throws(
      () =>
        parseSiteProfileContent(
          JSON.stringify({ ...valid, ...patch }),
          "bad-profile"
        ),
      (error) =>
        error instanceof SiteDelegationError &&
        error.code === "SITE_PROFILE_INVALID"
    );
  }
});

test("site profile parser accepts click send", () => {
  const profile = parseSiteProfileContent(
    JSON.stringify({
      ...valid,
      send: { type: "click", selectors: ["button.send"] }
    }),
    "click-profile"
  );
  assert.equal(profile.send.type, "click");
  assert.deepEqual(profile.send.selectors, ["button.send"]);
});
