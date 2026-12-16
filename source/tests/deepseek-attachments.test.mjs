import assert from "node:assert/strict";
import test from "node:test";

globalThis.FileReader = class FileReader {
  result = null;
  onload = null;
  onerror = null;

  async readAsDataURL(file) {
    try {
      const bytes = Buffer.from(await file.arrayBuffer());
      this.result = `data:${file.type || "application/octet-stream"};base64,${bytes.toString("base64")}`;
      this.onload?.();
    } catch {
      this.onerror?.();
    }
  }
};

const { AttachmentManager } = await import(
  new URL("../dist/modules/deepseek-chat/attachments.js", import.meta.url).href
);

test("DeepSeek attachments upload only on send and clean remote files", async () => {
  const requests = [];
  let uploads = 0;
  const host = {
    async request(request) {
      requests.push(request);
      if (request.method === "DELETE") {
        return {
          status: 200,
          ok: true,
          statusText: "OK",
          bodyText: JSON.stringify({ deleted: true })
        };
      }
      if (request.path === "/files") {
        uploads += 1;
        return {
          status: 200,
          ok: true,
          statusText: "OK",
          bodyText: JSON.stringify({ id: `file-test-${uploads}` })
        };
      }
      throw new Error(`unexpected request: ${request.method} ${request.path}`);
    }
  };
  const errors = [];
  const manager = new AttachmentManager(host, {
    onChange: () => undefined,
    onError: (message) => errors.push(message)
  });
  const makeFile = (name, content, type = "text/plain") =>
    new File([content], name, { type });

  manager.addFiles([
    makeFile("notes.txt", "hello"),
    makeFile("report.pdf", "%PDF-test", "application/pdf")
  ]);
  assert.equal(requests.length, 0);
  assert.deepEqual(
    manager.getFiles().map((file) => ({
      status: file.status,
      fileId: file.fileId
    })),
    [
      { status: "ready", fileId: "" },
      { status: "ready", fileId: "" }
    ]
  );

  const prepared = await manager.prepareForSend();
  assert.equal(requests.length, 2);
  assert.equal(requests.every((request) => request.path === "/files"), true);
  assert.equal(prepared.length, 2);
  assert.equal(prepared.every((attachment) => attachment.fileId), true);

  manager.detachReady();
  assert.equal(manager.getFiles().length, 0);
  assert.equal(requests.some((request) => request.method === "DELETE"), false);

  manager.addFiles([makeFile("temporary.txt", "temp")]);
  const [uploaded] = await manager.prepareForSend();
  manager.remove(uploaded.id);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(requests.filter((request) => request.method === "DELETE").length, 1);
  assert.equal(manager.getFiles().length, 0);

  manager.addFiles([
    makeFile("clear-a.txt", "a"),
    makeFile("clear-b.txt", "b")
  ]);
  await manager.prepareForSend();
  manager.clear();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(requests.filter((request) => request.method === "DELETE").length, 3);
  assert.equal(manager.getFiles().length, 0);
  assert.deepEqual(errors, []);
});
