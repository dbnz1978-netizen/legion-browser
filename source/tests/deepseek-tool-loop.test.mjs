import assert from "node:assert/strict";
import test from "node:test";
import { ChatGeneration } from "../dist/modules/deepseek-chat/chat-generation.js";

const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;

function message(role, content, status) {
  return {
    id: crypto.randomUUID(),
    role,
    content,
    reasoning: "",
    attachments: [],
    status: status ?? "complete",
    error: "",
    usage: null,
    model: role === "assistant" ? "deepseek-flash" : "",
    effort: role === "assistant" ? "high" : "",
    createdAt: new Date().toISOString()
  };
}

test("DeepSeek sends tools and returns tool results to the next model round", async () => {
  const requests = [];
  const toolCalls = [];
  let round = 0;
  const host = {
    async getAgentSetup() {
      return {
        bridgeVersion: 2,
        instructions: "Use tools.",
        skills: [],
        tools: [
          {
            name: "tabs",
            description: "Tabs",
            parameters: { type: "object" }
          }
        ]
      };
    },
    async stream(request, requestId, onChunk) {
      requests.push({ body: request.body, requestId });
      round += 1;
      if (round === 1) {
        onChunk(
          sse({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_tabs",
                      type: "function",
                      function: { name: "tabs", arguments: '{"action":' }
                    }
                  ]
                }
              }
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
          })
        );
        onChunk(
          sse({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      function: { arguments: '"state"}' }
                    }
                  ]
                },
                finish_reason: "tool_calls"
              }
            ]
          })
        );
        onChunk("data: [DONE]\n\n");
      } else {
        onChunk(
          sse({
            choices: [
              {
                delta: { content: "Вкладок пять." },
                finish_reason: "stop"
              }
            ],
            usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 }
          })
        );
        onChunk("data: [DONE]\n\n");
      }
      return { status: 200, ok: true, statusText: "OK", bodyText: "" };
    },
    async callTool(callId, name, input, requestId) {
      toolCalls.push({ callId, name, input, requestId });
      return { ok: true, data: { tabs: 5 } };
    },
    async cancelStream() {},
    async cancelTool() {}
  };

  const user = message("user", "Сколько вкладок?");
  const assistant = message("assistant", "", "pending");
  let progress = 0;
  const generation = new ChatGeneration(
    host,
    "request-1",
    "deepseek-flash",
    "high",
    [user, assistant],
    assistant,
    () => {
      progress += 1;
    }
  );
  await generation.start();

  assert.equal(assistant.status, "complete");
  assert.equal(assistant.content, "Вкладок пять.");
  assert.equal(assistant.usage?.totalTokens, 41);
  assert.equal(assistant.usage?.requests, 2);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].body.tools[0].function.name, "tabs");
  assert.equal(requests[0].body.messages[0].role, "system");
  assert.deepEqual(requests[1].body.messages.at(-1), {
    role: "tool",
    tool_call_id: "call_tabs",
    content: JSON.stringify({ ok: true, data: { tabs: 5 } })
  });
  assert.deepEqual(toolCalls, [
    {
      callId: "call_tabs",
      name: "tabs",
      input: { action: "state" },
      requestId: "request-1"
    }
  ]);
  assert.ok(progress > 0);
});

test("DeepSeek uploads screenshot images and keeps base64 out of tool text", async () => {
  const requests = [];
  const uploads = [];
  const deletions = [];
  let round = 0;
  const host = {
    async getAgentSetup() {
      return {
        bridgeVersion: 2,
        instructions: "Use tools.",
        skills: [],
        tools: [
          { name: "page", description: "Page", parameters: { type: "object" } }
        ]
      };
    },
    async stream(request, requestId, onChunk) {
      requests.push({ body: request.body, requestId });
      round += 1;
      if (round === 1) {
        onChunk(
          sse({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_page",
                      type: "function",
                      function: {
                        name: "page",
                        arguments: '{"action":"screenshot"}'
                      }
                    }
                  ]
                },
                finish_reason: "tool_calls"
              }
            ]
          })
        );
      } else {
        onChunk(
          sse({
            choices: [
              {
                delta: { content: "Вижу страницу." },
                finish_reason: "stop"
              }
            ]
          })
        );
      }
      onChunk("data: [DONE]\n\n");
      return { status: 200, ok: true, statusText: "OK", bodyText: "" };
    },
    async callTool() {
      return {
        ok: true,
        data: {
          path: "C:\\data\\screenshots\\shot.png",
          mimeType: "image/png"
        },
        images: [
          {
            name: "shot.png",
            mimeType: "image/png",
            dataBase64: "QUJD"
          }
        ]
      };
    },
    async request(request) {
      if (request.method === "POST" && request.path === "/files") {
        uploads.push(request);
        return {
          status: 200,
          ok: true,
          statusText: "OK",
          bodyText: JSON.stringify({ id: "file-1" })
        };
      }
      if (request.method === "DELETE" && request.path.startsWith("/files/")) {
        deletions.push(request);
        return { status: 200, ok: true, statusText: "OK", bodyText: "" };
      }
      return { status: 404, ok: false, statusText: "Not Found", bodyText: "" };
    },
    async cancelStream() {},
    async cancelTool() {}
  };
  const user = message("user", "Посмотри скриншот.");
  const assistant = message("assistant", "", "pending");
  const generation = new ChatGeneration(
    host,
    "request-2",
    "deepseek-flash",
    "high",
    [user, assistant],
    assistant,
    () => {},
    true
  );
  await generation.start();

  assert.equal(assistant.status, "complete");
  assert.equal(assistant.content, "Вижу страницу.");
  assert.equal(uploads.length, 1);
  assert.equal(deletions.length, 1);
  assert.equal(deletions[0].path, "/files/file-1");
  const roundOne = requests[1].body.messages;
  const toolMessage = roundOne.find((item) => item.role === "tool");
  assert.equal(typeof toolMessage.content, "string");
  assert.equal(toolMessage.content.includes("QUJD"), false);
  const last = roundOne.at(-1);
  assert.equal(last.role, "user");
  assert.equal(
    last.content.some(
      (part) => part.type === "file" && part.file_id === "file-1"
    ),
    true
  );
});

test("DeepSeek tool loop has no fixed round limit", async () => {
  let round = 0;
  const host = {
    async getAgentSetup() {
      return {
        bridgeVersion: 2,
        instructions: "Use tools.",
        skills: [],
        tools: [
          { name: "tabs", description: "Tabs", parameters: { type: "object" } }
        ]
      };
    },
    async stream(request, requestId, onChunk) {
      round += 1;
      if (round <= 45) {
        onChunk(
          sse({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: `call_${round}`,
                      type: "function",
                      function: { name: "tabs", arguments: "{}" }
                    }
                  ]
                },
                finish_reason: "tool_calls"
              }
            ]
          })
        );
      } else {
        onChunk(
          sse({
            choices: [
              {
                delta: { content: "Готово." },
                finish_reason: "stop"
              }
            ]
          })
        );
      }
      onChunk("data: [DONE]\n\n");
      return { status: 200, ok: true, statusText: "OK", bodyText: "" };
    },
    async callTool() {
      return { ok: true, data: {} };
    },
    async cancelStream() {},
    async cancelTool() {}
  };
  const user = message("user", "Работай.");
  const assistant = message("assistant", "", "pending");
  const generation = new ChatGeneration(
    host,
    "request-unlimited",
    "deepseek-flash",
    "high",
    [user, assistant],
    assistant,
    () => {}
  );
  await generation.start();
  assert.equal(assistant.status, "complete");
  assert.equal(assistant.content, "Готово.");
  assert.equal(round, 46);
});

test("DeepSeek falls back to ordinary chat when getAgentSetup fails", async () => {
  const host = {
    async getAgentSetup() {
      throw new Error("agent setup unavailable");
    },
    async stream(request, requestId, onChunk) {
      onChunk(
        sse({
          choices: [
            { delta: { content: "Обычный ответ." }, finish_reason: "stop" }
          ]
        })
      );
      onChunk("data: [DONE]\n\n");
      return { status: 200, ok: true, statusText: "OK", bodyText: "" };
    },
    async cancelStream() {},
    async cancelTool() {}
  };
  const user = message("user", "Привет.");
  const assistant = message("assistant", "", "pending");
  const generation = new ChatGeneration(
    host,
    "request-fallback",
    "deepseek-flash",
    "high",
    [user, assistant],
    assistant,
    () => {}
  );
  await generation.start();
  assert.equal(assistant.status, "complete");
  assert.equal(assistant.content, "Обычный ответ.");
});

test("DeepSeek limits tool images to ten per tool message", async () => {
  const requests = [];
  let uploads = 0;
  let round = 0;
  const host = {
    async getAgentSetup() {
      return {
        bridgeVersion: 2,
        instructions: "Use tools.",
        skills: [],
        tools: [
          { name: "page", description: "Page", parameters: { type: "object" } }
        ]
      };
    },
    async stream(request, requestId, onChunk) {
      requests.push({ body: request.body, requestId });
      round += 1;
      if (round === 1) {
        onChunk(
          sse({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_images",
                      type: "function",
                      function: { name: "page", arguments: "{}" }
                    }
                  ]
                },
                finish_reason: "tool_calls"
              }
            ]
          })
        );
      } else {
        onChunk(
          sse({
            choices: [
              { delta: { content: "Готово." }, finish_reason: "stop" }
            ]
          })
        );
      }
      onChunk("data: [DONE]\n\n");
      return { status: 200, ok: true, statusText: "OK", bodyText: "" };
    },
    async callTool() {
      return {
        ok: true,
        data: {},
        images: Array.from({ length: 11 }, (_, index) => ({
          name: `shot-${index}.png`,
          mimeType: "image/png",
          dataBase64: "QUJD"
        }))
      };
    },
    async request(request) {
      if (request.method === "POST" && request.path === "/files") {
        uploads += 1;
        return {
          status: 200,
          ok: true,
          statusText: "OK",
          bodyText: JSON.stringify({ id: `file-${uploads}` })
        };
      }
      if (request.method === "DELETE") {
        return { status: 200, ok: true, statusText: "OK", bodyText: "" };
      }
      return { status: 404, ok: false, statusText: "Not Found", bodyText: "" };
    },
    async cancelStream() {},
    async cancelTool() {}
  };
  const user = message("user", "Посмотри изображения.");
  const assistant = message("assistant", "", "pending");
  const generation = new ChatGeneration(
    host,
    "request-images",
    "deepseek-flash",
    "high",
    [user, assistant],
    assistant,
    () => {},
    true
  );
  await generation.start();
  assert.equal(assistant.status, "complete");
  assert.equal(uploads, 10);
  const last = requests[1].body.messages.at(-1);
  assert.equal(last.role, "user");
  assert.equal(
    last.content.filter((part) => part.type === "file").length,
    10
  );
  assert.match(
    last.content.find((part) => part.type === "text").text,
    /не приложена/
  );
});
