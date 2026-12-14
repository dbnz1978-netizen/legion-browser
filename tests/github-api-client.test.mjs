import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubApiClient } from "../dist/main/modules/updater/github-api-client.js";

test("validates owner, private repository, and release access", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const responses = [
    { login: "dbnz1978-netizen" },
    { full_name: "dbnz1978-netizen/legion-browser" },
    []
  ];

  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), headers: new Headers(init?.headers) });
    return new Response(JSON.stringify(responses.shift()), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    await new GitHubApiClient().validatePat("test-pat-not-a-real-secret");
    assert.deepEqual(
      requests.map((request) => new URL(request.url).pathname),
      [
        "/user",
        "/repos/dbnz1978-netizen/legion-browser",
        "/repos/dbnz1978-netizen/legion-browser/releases"
      ]
    );
    assert.ok(requests.every((request) =>
      request.headers.get("authorization") === "Bearer test-pat-not-a-real-secret"
    ));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects a PAT that belongs to another GitHub account", async () => {
  const originalFetch = globalThis.fetch;
  let requestCount = 0;

  globalThis.fetch = async () => {
    requestCount += 1;
    return new Response(JSON.stringify({ login: "someone-else" }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    await assert.rejects(
      () => new GitHubApiClient().validatePat("test-pat"),
      /токен владельца dbnz1978-netizen/
    );
    assert.equal(requestCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("does not include the PAT in GitHub error messages", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { status: 401 });

  try {
    await assert.rejects(
      () => new GitHubApiClient().validatePat("sensitive-test-pat"),
      (error) => {
        assert.match(error.message, /GitHub отклонил PAT/);
        assert.equal(error.message.includes("sensitive-test-pat"), false);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
