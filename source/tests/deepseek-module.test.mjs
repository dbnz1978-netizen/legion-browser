import assert from "node:assert/strict";
import test from "node:test";

const sseModule = await import(
  new URL("../dist/modules/deepseek-chat/sse.js", import.meta.url).href
);
const apiModule = await import(
  new URL("../dist/modules/deepseek-chat/deepseek-api.js", import.meta.url).href
);
const modelModule = await import(
  new URL("../dist/modules/deepseek-chat/models.js", import.meta.url).href
);
const composerSizeModule = await import(
  new URL("../dist/modules/deepseek-chat/composer-size.js", import.meta.url).href
);
const fileIconsModule = await import(
  new URL("../dist/modules/deepseek-chat/file-icons.js", import.meta.url).href
);
const uiModule = await import(
  new URL("../dist/modules/deepseek-chat/ui.js", import.meta.url).href
);

test("DeepSeek UI helpers clamp composer height and resolve file icons", () => {
  assert.equal(composerSizeModule.clampComposerHeight(10), 80);
  assert.equal(composerSizeModule.clampComposerHeight(64), 80);
  assert.equal(composerSizeModule.clampComposerHeight(1000), 400);
  assert.equal(composerSizeModule.clampComposerHeight(88), 88);
  assert.ok(
    fileIconsModule.fileIconPath("report.PDF").endsWith("file-pdf.svg")
  );
  assert.ok(
    fileIconsModule.fileIconPath("notes.md").endsWith("file-markdown.svg")
  );
  assert.ok(
    fileIconsModule.fileIconPath("photo.webp").endsWith("file-image.svg")
  );
  assert.ok(
    fileIconsModule
      .fileIconPath("archive.unknown")
      .endsWith("file-generic.svg")
  );
  assert.equal(Math.round(uiModule.cacheHitPercent(3, 4)), 43);
  assert.equal(uiModule.formatPercent(50), "50%");
});

test("DeepSeek SSE parser accumulates content, reasoning and usage", () => {
  const parser = new sseModule.DeepSeekSseParser();
  const events = [
    ...parser.push('data: {"choices":[{"delta":{"reasoning_content":"Думаю"}}]}\n'),
    ...parser.push('data: {"choices":[{"delta":{"content":"Hel'),
    ...parser.push('lo"}}]}\n\n'),
    ...parser.push(
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":11,"total_tokens":18,"prompt_tokens_details":{"cached_tokens":3},"completion_tokens_details":{"reasoning_tokens":2},"prompt_cache_hit_tokens":3,"prompt_cache_miss_tokens":4}}\n\n'
    ),
    ...parser.push("data: [DONE]\n\n")
  ];
  const content = events.map((event) => event.content).join("");
  const reasoning = events.map((event) => event.reasoning).join("");
  const usage = events.find((event) => event.usage)?.usage;
  assert.equal(content, "Hello");
  assert.equal(reasoning, "Думаю");
  assert.equal(usage.totalTokens, 18);
  assert.equal(usage.reasoningTokens, 2);
  assert.equal(usage.cacheHitTokens, 3);
  assert.equal(usage.cacheMissTokens, 4);
  assert.equal(events.some((event) => event.done), true);
});

test("DeepSeek module builds requests and parses model metadata", async () => {
  const requests = [];
  const host = {
    async request(request) {
      requests.push(request);
      if (request.path === "/models") {
        return {
          status: 200,
          ok: true,
          statusText: "OK",
          bodyText: JSON.stringify({
            data: [
              {
                id: "deepseek-flash",
                name: "DeepSeek Flash",
                context_window: 1000,
                max_output_tokens: 100,
                input_modalities: ["text", "image"],
                effort: {
                  supported_levels: ["low", "high", "max"],
                  default_level: "high"
                }
              }
            ]
          })
        };
      }
      if (request.path === "/user/balance") {
        return {
          status: 200,
          ok: true,
          statusText: "OK",
          bodyText: JSON.stringify({
            is_available: true,
            balance_infos: [
              {
                currency: "CNY",
                total_balance: "110.00",
                granted_balance: "10.00",
                topped_up_balance: "100.00"
              }
            ]
          })
        };
      }
      if (request.path === "/files") {
        return {
          status: 200,
          ok: true,
          statusText: "OK",
          bodyText: JSON.stringify({ id: "file-api-test" })
        };
      }
      if (
        request.path === "/files/file-api-test" &&
        request.method === "DELETE"
      ) {
        return {
          status: 200,
          ok: true,
          statusText: "OK",
          bodyText: JSON.stringify({ id: "file-api-test", deleted: true })
        };
      }
      throw new Error("unexpected request");
    },
    async stream(request, requestId, onChunk) {
      requests.push({ ...request, requestId });
      onChunk('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
      return { status: 200, ok: true, statusText: "OK", bodyText: "" };
    }
  };

  const models = await apiModule.fetchModels(host);
  assert.equal(models[0].id, "deepseek-flash");
  assert.deepEqual(
    modelModule
      .getEffortOptions({
        ...models[0],
        effort: {
          supportedLevels: ["none", "high"],
          defaultLevel: "none"
        }
      })
      .map((option) => option.value),
    ["high"]
  );
  assert.deepEqual(models[0].effort.supportedLevels, ["low", "high", "max"]);
  assert.deepEqual(modelModule.getEffortOptions(models[0]), [
    { value: "low", label: "Низкое" },
    { value: "high", label: "Высокое" },
    { value: "max", label: "Максимальное" }
  ]);

  const balance = await apiModule.fetchBalance(host);
  assert.equal(balance.isAvailable, true);
  assert.equal(balance.infos[0].totalBalance, "110.00");

  const fileId = await apiModule.uploadFile(
    host,
    {
      name: "hello.txt",
      contentType: "text/plain",
      dataBase64: Buffer.from("hello").toString("base64")
    },
    "user_data"
  );
  assert.equal(fileId, "file-api-test");
  const upload = requests.find((request) => request.path === "/files");
  assert.equal(upload.form.fields[0].name, "purpose");
  assert.equal(upload.form.fields[0].value, "user_data");
  await apiModule.deleteFile(host, "file-api-test");
  assert.equal(
    requests.find(
      (request) =>
        request.path === "/files/file-api-test" && request.method === "DELETE"
    )?.method,
    "DELETE"
  );

  const messages = [
    {
      role: "user",
      content: "Посмотри файл",
      attachments: [{ fileId: "file-api-test" }],
      status: "complete",
      reasoning: ""
    },
    {
      role: "assistant",
      content: "Ответ",
      attachments: [],
      status: "complete",
      reasoning: ""
    }
  ];
  const apiMessages = apiModule.buildApiMessages(messages);
  assert.equal(apiMessages.length, 2);
  assert.deepEqual(apiMessages[0].content[1], {
    type: "file",
    file_id: "file-api-test"
  });
  const cleanHistory = apiModule.buildApiMessages([
    ...messages,
    {
      role: "assistant",
      content: "Незавершённый ответ",
      attachments: [],
      status: "streaming",
      reasoning: ""
    },
    {
      role: "assistant",
      content: "Остановленный ответ",
      attachments: [],
      status: "stopped",
      reasoning: ""
    },
    {
      role: "assistant",
      content: "Ответ с ошибкой",
      attachments: [],
      status: "error",
      reasoning: ""
    },
    {
      role: "assistant",
      content: "",
      attachments: [],
      status: "complete",
      reasoning: "Только размышления"
    },
    {
      role: "assistant",
      content: "Готовый ответ",
      attachments: [],
      status: "complete",
      reasoning: "Скрытые размышления"
    }
  ]);
  assert.equal(cleanHistory.length, 3);
  assert.equal(cleanHistory[2].content, "Готовый ответ");
  assert.equal(JSON.stringify(cleanHistory).includes("Скрытые размышления"), false);

  const streamed = [];
  await apiModule.streamChat(
    host,
    "deepseek-flash",
    "high",
    messages,
    "request-1",
    (chunk) => streamed.push(chunk)
  );
  assert.match(streamed.join(""), /"content":"ok"/);
  const chat = requests.find((request) => request.path === "/chat/completions");
  assert.equal(chat.body.model, "deepseek-flash");
  assert.equal(chat.body.reasoning_effort, "high");
  assert.equal(chat.body.stream, true);
  assert.deepEqual(chat.body.stream_options, { include_usage: true });
});
