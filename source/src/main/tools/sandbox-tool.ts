import type {
  SandboxCreateJobInput,
  SandboxJobFileData,
  SandboxWorkspaceService
} from "../sandbox/sandbox-workspace-service.js";
import type { SandboxJob } from "../sandbox/sandbox-job-store.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  optionalString
} from "./input.js";
import type { ToolDomain } from "./registry.js";
import { ToolError } from "./types.js";

const ACTIONS = ["run", "status", "result", "list", "cancel"] as const;
const KEYS = [
  "action",
  "plan",
  "files",
  "archives",
  "attachments",
  "jobId"
] as const;
const MAX_INPUT_CHARS = 25_000_000;

function textMap(value: unknown, label: string): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ToolError("INVALID_INPUT", `${label}: ожидается объект.`);
  }
  const result: Record<string, string> = {};
  for (const [name, content] of Object.entries(value as Record<string, unknown>)) {
    if (typeof content !== "string") {
      throw new ToolError("INVALID_INPUT", `${label}.${name}: ожидается строка.`);
    }
    result[name] = content;
  }
  return result;
}

function archives(value: unknown): Array<{ name: string; data: Buffer }> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new ToolError("INVALID_INPUT", "archives: ожидается массив.");
  }
  const result: Array<{ name: string; data: Buffer }> = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ToolError("INVALID_INPUT", "archives[]: ожидается объект.");
    }
    const record = item as Record<string, unknown>;
    const name = record.name;
    const data = record.dataBase64;
    if (typeof name !== "string" || !name.trim()) {
      throw new ToolError("INVALID_INPUT", "archives[].name: ожидается строка.");
    }
    if (typeof data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      throw new ToolError("INVALID_INPUT", "archives[].dataBase64: ожидается base64.");
    }
    result.push({ name, data: Buffer.from(data, "base64") });
  }
  return result;
}

function asFileData(value: unknown, label: string): SandboxJobFileData {
  if (typeof value !== "string" && !(value instanceof Uint8Array)) {
    throw new ToolError("INVALID_INPUT", `${label}: ожидается содержимое файла.`);
  }
  return value;
}

export function createSandboxTool(service: SandboxWorkspaceService): ToolDomain {
  const store = service.store;
  const jobFor = (contextTabId: string, jobId: string | undefined): SandboxJob => {
    if (jobId) {
      const found = store.findJob(jobId);
      if (!found || found.meta.tabId !== contextTabId) {
        throw new ToolError("JOB_NOT_FOUND", "Задание не найдено в текущей вкладке.");
      }
      return store.readJob(found.root) ?? found;
    }
    const current = store.current(contextTabId) ?? store.listJobs(contextTabId)[0];
    if (!current) throw new ToolError("JOB_NOT_FOUND", "У текущей вкладки нет заданий песочницы.");
    return store.readJob(current.root) ?? current;
  };

  const summary = (job: SandboxJob) => ({
    jobId: job.meta.jobId,
    state: job.status.state,
    code: job.status.code,
    error: job.status.error,
    createdAt: job.meta.createdAt,
    startedAt: job.status.startedAt,
    finishedAt: job.status.finishedAt,
    attempts: job.status.attempts
  });

  const resultSummary = (job: SandboxJob) => {
    const result = service.runner.getResult(job);
    if (!result) return null;
    return {
      jobId: result.jobId,
      ok: result.ok,
      code: result.code,
      error: result.error,
      report: result.report,
      files: result.files,
      attachments: result.attachments,
      steps: result.steps.map((step) => ({
        name: step.name,
        ok: step.ok,
        code: step.code,
        durationMs: step.durationMs
      }))
    };
  };

  return {
    definition: {
      name: "sandbox",
      description:
        "Полноценная песочница заданий в общей рабочей папке приложения. run создаёт и выполняет задание из плана (steps/files), файлов и архивов, возвращает итоговый отчёт; status/result/list читают задания текущей вкладки; cancel отменяет активное задание. Песочница выполняет команды с правами пользователя и не является защитной границей ОС.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          jobId: { type: "string", description: "Идентификатор задания; для status/result/cancel по умолчанию последнее задание вкладки." },
          plan: {
            type: "object",
            description: "План задания (kind/schema sandbox-plan, steps, files, attach)."
          },
          files: {
            type: "object",
            additionalProperties: { type: "string" },
            description: "Файлы в files/: путь внутри задания → текст."
          },
          archives: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "dataBase64"],
              properties: {
                name: { type: "string" },
                dataBase64: { type: "string" }
              }
            },
            description: "Архивы в archives/ (zip/tar) в base64."
          },
          attachments: {
            type: "object",
            additionalProperties: { type: "string" },
            description: "Вложения чата (текст) для attachments/."
          }
        }
      }
    },
    async execute(raw, context, signal) {
      const input = inputRecord(raw);
      allowedKeys(input, KEYS);
      const action = actionOf(input, ACTIONS);
      if (signal.aborted) throw new ToolError("CANCELLED", "Вызов отменён.");

      if (action === "run") {
        const active = store.current(context.tabId);
        if (active && (active.status.state === "incoming" || active.status.state === "running")) {
          throw new ToolError("SANDBOX_BUSY", "В этой вкладке уже выполняется задание песочницы.");
        }
        const files = textMap(input.files, "files");
        const attachments = textMap(input.attachments, "attachments");
        const archiveList = archives(input.archives);
        if (!input.plan && !files && !archiveList?.length) {
          throw new ToolError("INVALID_INPUT", "run: нужен plan, files или archives.");
        }
        const totalChars =
          JSON.stringify(input.plan ?? null).length +
          JSON.stringify(files ?? {}).length +
          JSON.stringify(attachments ?? {}).length +
          (input.archives ? JSON.stringify(input.archives).length : 0);
        if (totalChars > MAX_INPUT_CHARS) {
          throw new ToolError("INVALID_INPUT", "Слишком большой объём входных данных песочницы.");
        }
        const createInput: SandboxCreateJobInput = {
          tabId: context.tabId,
          ...(input.plan !== undefined ? { plan: input.plan } : {}),
          ...(files ? { files: Object.fromEntries(Object.entries(files).map(([name, value]) => [name, asFileData(value, name)])) } : {}),
          ...(attachments ? { attachments } : {}),
          ...(archiveList ? { archives: archiveList.map((item) => ({ name: item.name, data: item.data })) } : {})
        };
        const created = service.createJob(createInput);
        let invocation;
        try {
          invocation = await service.runner.invoke(context.tabId, signal);
        } catch (error) {
          throw new ToolError(
            "SANDBOX_FAILED",
            error instanceof Error ? error.message : String(error)
          );
        }
        const fresh = store.readJob(created.job.root) ?? created.job;
        if (signal.aborted) {
          throw new ToolError("CANCELLED", "Выполнение задания отменено.");
        }
        return {
          ok: true,
          data: {
            ...summary(fresh),
            invocationOutcome: invocation.outcome,
            report: service.runner.getReport(fresh),
            result: resultSummary(fresh)
          }
        };
      }

      if (action === "list") {
        return {
          ok: true,
          data: store.listJobs(context.tabId).map(summary)
        };
      }

      const jobId = optionalString(input, "jobId");
      const job = jobFor(context.tabId, jobId);
      if (action === "status") return { ok: true, data: summary(job) };
      if (action === "result") {
        return {
          ok: true,
          data: {
            ...summary(job),
            report: service.runner.getReport(job),
            result: resultSummary(job)
          }
        };
      }
      if (action === "cancel") {
        const outcome = await service.cancel(job);
        return { ok: true, data: { ...summary(jobFor(context.tabId, job.meta.jobId)), cancel: outcome } };
      }
      throw new ToolError("INVALID_ACTION", "Неизвестное действие.");
    }
  };
}
