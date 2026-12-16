import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { ModuleHttpProxy } = require(
  "../dist/main/intellects/module-http-proxy.js"
);
const { validateModuleManifest } = require(
  "../dist/main/intellects/module-manifest.js"
);

test("module HTTP proxy injects auth, streams SSE and uploads multipart files", async () => {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    requests.push({
      url: request.url,
      method: request.method,
      headers: request.headers,
      body
    });
    if (request.url === "/models") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "test-model" }] }));
      return;
    }
    if (request.url === "/chat/completions") {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(
        'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n'
      );
      return;
    }
    if (request.url === "/files") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ id: "file-api-test" }));
      return;
    }
    response.statusCode = 404;
    response.end("not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const manifest = validateModuleManifest({
    schemaVersion: 1,
    id: "test-module",
    name: "Test",
    version: "1.0.0",
    entry: "index.html",
    apiBaseUrl: baseUrl
  });
  const proxy = new ModuleHttpProxy();
  try {
    const models = await proxy.request(manifest, "secret-key", {
      path: "/models",
      method: "GET",
      headers: { Authorization: "Bearer module-attempt", "X-Test": "yes" }
    });
    assert.equal(models.ok, true);
    const modelsRequest = requests.find((item) => item.url === "/models");
    assert.equal(modelsRequest.headers.authorization, "Bearer secret-key");
    assert.equal(modelsRequest.headers["x-test"], "yes");

    const chunks = [];
    const stream = await proxy.stream(
      manifest,
      "secret-key",
      {
        path: "/chat/completions",
        method: "POST",
        body: { model: "test-model", messages: [], stream: true }
      },
      new AbortController().signal,
      (chunk) => chunks.push(chunk)
    );
    assert.equal(stream.ok, true);
    assert.equal(chunks.join(""), 'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n');
    const chatRequest = requests.find((item) => item.url === "/chat/completions");
    assert.deepEqual(JSON.parse(chatRequest.body.toString("utf8")), {
      model: "test-model",
      messages: [],
      stream: true
    });

    const upload = await proxy.request(manifest, "secret-key", {
      path: "/files",
      method: "POST",
      form: {
        fields: [{ name: "purpose", value: "user_data" }],
        file: {
          field: "file",
          filename: "hello.txt",
          contentType: "text/plain",
          dataBase64: Buffer.from("hello").toString("base64")
        }
      }
    });
    assert.equal(upload.ok, true);
    assert.equal(JSON.parse(upload.bodyText).id, "file-api-test");
    const uploadRequest = requests.find((item) => item.url === "/files");
    assert.match(uploadRequest.headers["content-type"], /^multipart\/form-data; boundary=/);
    const uploadText = uploadRequest.body.toString("utf8");
    assert.ok(uploadText.indexOf("purpose") < uploadText.indexOf("hello"));
    assert.match(uploadText, /filename="hello\.txt"/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("module HTTP proxy rejects a host outside the manifest allowlist", async () => {
  const manifest = validateModuleManifest({
    schemaVersion: 1,
    id: "test-module",
    name: "Test",
    version: "1.0.0",
    entry: "index.html",
    apiBaseUrl: "http://127.0.0.1:9"
  });
  const proxy = new ModuleHttpProxy();
  await assert.rejects(
    proxy.request(manifest, "secret-key", {
      url: "http://localhost:9/models",
      method: "GET"
    }),
    /Хост не разрешён/
  );
});
