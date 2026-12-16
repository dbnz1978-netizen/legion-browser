import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, normalize, sep } from "node:path";
import { logger } from "./sandbox-logger.js";

/** One step of a sandbox job: files to materialize, then a command to run. */
export interface SandboxJobStep {
  name: string;
  cmd: string | null;
  files: Record<string, string>;
  timeoutMs: number;
}

/** A downloaded file that must be materialized under a target name. */
export interface SandboxAttachment {
  /** File name inside the sandbox queue (as downloaded). */
  file: string;
  /** Target name inside the job's working directory. */
  as: string;
}

/** A job as produced by the bridge from the site's plan. */
export interface SandboxJob {
  id: string;
  steps: SandboxJobStep[];
  archives: string[];
  attachments: SandboxAttachment[];
  /**
   * Ordered files of the answer. Downloads of a plan that declares `files` are
   * matched by their `00001_` number to this list, not by their names.
   */
  files: string[];
  /** True when the plan contains `files`; absent keeps the legacy marker path. */
  filesDeclared: boolean;
  /** Paths the plan promises to deliver; missing ones fail the job before steps. */
  expect: string[];
  /** Work-folder files the runner should return to the chat as attachments. */
  attach: string[];
  timeoutMs: number;
}

export interface SandboxStepResult {
  name: string;
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface SandboxJobFile {
  path: string;
  bytes: number;
}

export interface SandboxJobResult {
  id: string;
  ok: boolean;
  /** Stable failure code for the job pipeline: FILE_NOT_FOUND, EXECUTION_FAILED, ... */
  code?: string;
  error: string | null;
  workDir: string;
  steps: SandboxStepResult[];
  warnings: string[];
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  files: SandboxJobFile[];
  attachments: SandboxJobFile[];
  /** Human-readable report for the chat; always produced, even on failure. */
  report: string;
}

export const DEFAULT_JOB_TIMEOUT_MS = 600_000;
export const DEFAULT_STEP_TIMEOUT_MS = 300_000;

/** Plan timeouts are seconds; large values are treated as milliseconds already. */
function timeoutToMs(value: unknown, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  const ms = value <= 3600 ? value * 1000 : value;
  return Math.min(ms, max);
}
const MAX_STEPS = 10;
const MAX_FILES = 200;
const MAX_FILE_BYTES = 5_000_000;
const MAX_OUTPUT_BYTES = 100_000;
const MAX_ARCHIVE_ENTRIES = 5_000;
const MAX_EXTRACTED_BYTES = 500_000_000;

function bad(reason: string): never {
  throw new Error(reason);
}

/** Parses an untrusted job JSON into the internal shape. */
export function parseSandboxJob(value: unknown): SandboxJob {
  if (!value || typeof value !== "object" || Array.isArray(value)) bad("Задание должно быть JSON-объектом.");
  const source = value as Record<string, unknown>;
  const rawSteps = source.steps;
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) bad("В задании нет шагов (steps).");
  if (rawSteps.length > MAX_STEPS) bad("Шагов больше " + MAX_STEPS + ".");

  const steps: SandboxJobStep[] = rawSteps.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) bad("Шаг " + (index + 1) + " должен быть объектом.");
    const step = raw as Record<string, unknown>;
    const files: Record<string, string> = {};
    if (step.files !== undefined) {
      // Empty array is a common model quirk and means "no inline files".
      if (Array.isArray(step.files) && step.files.length === 0) {
        step.files = {};
      }
      if (!step.files || typeof step.files !== "object" || Array.isArray(step.files)) {
        bad("files шага " + (index + 1) + " должен быть объектом.");
      }
      const entries = Object.entries(step.files as Record<string, unknown>);
      if (entries.length > MAX_FILES) bad("Файлов в шаге больше " + MAX_FILES + ".");
      for (const [name, content] of entries) {
        if (typeof content !== "string") bad("Содержимое файла " + name + " должно быть строкой.");
        if (content.length > MAX_FILE_BYTES) bad("Файл " + name + " слишком большой.");
        files[safeRelativePath(name)] = content;
      }
    }
    const cmd = typeof step.cmd === "string" && step.cmd.trim().length > 0 ? step.cmd.trim() : null;
    if (!cmd && Object.keys(files).length === 0) bad("Шаг " + (index + 1) + " пустой: нет cmd и files.");
    const timeoutMs = timeoutToMs(step.timeout, DEFAULT_STEP_TIMEOUT_MS, DEFAULT_JOB_TIMEOUT_MS);
    const name = typeof step.name === "string" && step.name.trim().length > 0
      ? step.name.trim().slice(0, 120)
      : "шаг " + (index + 1);
    return { name, cmd, files, timeoutMs };
  });

  const archives = Array.isArray(source.archives)
    ? source.archives.filter((item): item is string => typeof item === "string").map((item) => basename(item))
    : [];

  const attachments: SandboxAttachment[] = Array.isArray(source.attachments)
    ? source.attachments
        .map((item) => {
          if (typeof item === "string") {
            return { file: basename(item), as: safeRelativePath(basename(item)) };
          }
          if (item && typeof item === "object") {
            const record = item as Record<string, unknown>;
            const file = typeof record.file === "string" ? basename(record.file) : "";
            const as = typeof record.as === "string" && record.as.trim().length > 0 ? record.as : file;
            if (!file) return null;
            return { file, as: safeRelativePath(as) };
          }
          return null;
        })
        .filter((item): item is SandboxAttachment => item !== null)
        .slice(0, MAX_FILES)
    : [];

  const timeoutMs = timeoutToMs(source.timeout, DEFAULT_JOB_TIMEOUT_MS, DEFAULT_JOB_TIMEOUT_MS);

  const filesDeclared = source.files !== undefined;
  const files: string[] = [];
  if (filesDeclared) {
    if (!Array.isArray(source.files)) bad("files плана должен быть массивом путей.");
    if (source.files.length > MAX_FILES) bad("Файлов в плане больше " + MAX_FILES + ".");
    const seen = new Set<string>();
    for (const item of source.files) {
      if (typeof item !== "string" || item.trim().length === 0) {
        bad("plan.files: каждый путь должен быть непустой строкой.");
      }
      const normalized = safeRelativePath(item.trim());
      const key = normalized.replace(/\\/g, "/").toLowerCase();
      if (seen.has(key)) bad("plan.files: путь повторяется: " + item.trim());
      seen.add(key);
      files.push(normalized);
    }
  }

  const expect: string[] = Array.isArray(source.expect)
    ? source.expect
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => safeRelativePath(item.trim()))
        .slice(0, MAX_FILES)
    : [];

  const attach: string[] = Array.isArray(source.attach)
    ? source.attach
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => safeRelativePath(item.trim()))
        .slice(0, MAX_FILES)
    : [];

  return {
    id: typeof source.id === "string" && source.id.trim().length > 0
      ? source.id.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80)
      : "job-" + Date.now(),
    steps,
    archives,
    attachments,
    files,
    filesDeclared,
    attach,
    expect,
    timeoutMs
  };
}

/**
 * Executes a job in its own working directory: writes inline files, unpacks the
 * requested archives, then runs the steps in order and stops on the first error.
 */
export async function runSandboxJob(options: {
  job: SandboxJob;
  workingRoot: string;
  inboxChannel: string;
  /** Where downloaded attachments may live (inbox, processing, done, outbox). */
  attachmentDirs?: string[];
  /** Where to look for downloaded archives (defaults to the inbox channel). */
  archiveDirs?: string[];
  /** Exact working directory of the job; defaults to a fresh folder under workingRoot. */
  workDir?: string;
  /** Cancels the job: running steps are stopped and remaining steps are skipped. */
  signal?: AbortSignal;
  onLog?: (line: string) => void;
}): Promise<SandboxJobResult> {
  const workDir = options.workDir ?? join(options.workingRoot, options.job.id + "-" + Date.now());
  mkdirSync(workDir, { recursive: true });

  const startedTotal = Date.now();
  const startedMs = Date.now();
  const aborted = (): boolean => Boolean(options.signal?.aborted);
  const abortReason = (): string => {
    const reason = options.signal?.reason;
    if (typeof reason === "string" && reason.trim().length > 0) return reason;
    if (reason instanceof Error && reason.message.trim().length > 0) return reason.message;
    return "Задание отменено.";
  };
  const result: SandboxJobResult = {
    id: options.job.id,
    ok: true,
    code: "OK",
    error: null,
    workDir,
    steps: [],
    warnings: [],
    startedAt: new Date(startedTotal).toISOString(),
    finishedAt: "",
    durationMs: 0,
    files: [],
    attachments: [],
    report: ""
  };
  const markCancelled = (): void => {
    result.ok = false;
    result.code = "JOB_CANCELLED";
    result.error = abortReason();
  };

  try {
    if (aborted()) markCancelled();
    for (const attachment of options.job.attachments) {
      if (aborted()) break;
      const warning = await materializeAttachment(
        attachment,
        options.attachmentDirs ?? [options.inboxChannel],
        workDir,
        options.onLog
      );
      if (warning) result.warnings.push(warning);
    }
    for (const archive of options.job.archives) {
      if (aborted()) break;
      await extractArchive(archive, options.archiveDirs ?? [options.inboxChannel], workDir, options.onLog);
    }

    // Files declared inside steps are legitimate sources too: write them before
    // the expect check, otherwise a plan with inline files always fails it.
    for (const step of options.job.steps) {
      for (const [name, content] of Object.entries(step.files)) {
        const target = join(workDir, name);
        mkdirSync(join(target, ".."), { recursive: true });
        await writeFile(target, content, "utf8");
      }
    }

    const missing = aborted()
      ? []
      : options.job.expect.filter((path) => !existsSync(join(workDir, path)));
    if (aborted()) {
      markCancelled();
    } else if (missing.length > 0) {
      result.ok = false;
      result.code = "FILE_NOT_FOUND";
      result.error = "Не хватает файлов: " + missing.join(", ");
      options.onLog?.("не хватает файлов: " + missing.join(", "));
    }

    if (result.ok && !aborted()) {
      for (const step of options.job.steps) {
      if (aborted()) {
        markCancelled();
        break;
      }
      if (Date.now() - startedTotal > options.job.timeoutMs) {
        result.ok = false;
        result.code = "EXECUTION_FAILED";
        result.error = "Задание превысило общий лимит времени.";
        break;
      }

      if (!step.cmd) {
        result.steps.push({
          name: step.name,
          ok: true,
          code: 0,
          stdout: "файлы записаны",
          stderr: "",
          durationMs: 0
        });
        continue;
      }
      const stepResult = await runCommand(step.cmd, workDir, step.timeoutMs, options.signal);
      result.steps.push({ name: step.name, ...stepResult });
      options.onLog?.(
        "[" + step.name + "] код " + stepResult.code + (stepResult.stdout ? ": " + stepResult.stdout.slice(0, 300) : "")
      );
      if (aborted()) {
        markCancelled();
        break;
      }
      if (!stepResult.ok) {
        result.ok = false;
        result.code = "EXECUTION_FAILED";
        result.error = "Шаг «" + step.name + "» завершился ошибкой: " + stepResult.stderr.slice(0, 300);
        break;
      }
      }
    } else if (aborted()) {
      markCancelled();
    }
  } catch (error) {
    if (aborted()) {
      markCancelled();
    } else {
      result.ok = false;
      result.code = "EXECUTION_FAILED";
      result.error = error instanceof Error ? error.message : String(error);
    }
  }
  result.finishedAt = new Date().toISOString();
  result.durationMs = Date.now() - startedMs;
  result.files = collectWorkFiles(workDir);
  result.report = buildJobReport(result);
  return result;
}

/** Files left in the working folder, relative to it, capped for the report. */
function collectWorkFiles(workDir: string, limit = 200): SandboxJobFile[] {
  const files: SandboxJobFile[] = [];
  const walk = (directory: string, prefix: string): void => {
    if (files.length >= limit) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(directory);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= limit) return;
      const full = join(directory, entry);
      const relative = prefix ? prefix + "/" + entry : entry;
      let stats: ReturnType<typeof statSync>;
      try {
        stats = statSync(full);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        walk(full, relative);
        continue;
      }
      files.push({ path: relative, bytes: stats.size });
    }
  };
  walk(workDir, "");
  return files;
}

/** Builds the chat report: status, files, steps, warnings, error. */
function buildJobReport(result: SandboxJobResult): string {
  const lines: string[] = [];
  lines.push(
    (result.ok ? "SANDBOX OK" : "SANDBOX FAILED") +
      "  " +
      result.id +
      "  (" +
      (result.durationMs / 1000).toFixed(1) +
      " c)"
  );
  if (!result.ok && result.error) lines.push("Ошибка: " + result.error);
  lines.push("Файлы в рабочей папке: " + result.files.length);
  for (const file of result.files.slice(0, 30)) lines.push("- " + file.path + " (" + file.bytes + " Б)");
  if (result.files.length > 30) lines.push("- … ещё " + (result.files.length - 30));
  for (const step of result.steps) {
    lines.push(
      "Шаг «" + step.name + "»: " + (step.ok ? "ок" : "ошибка") + ", код " + step.code + ", " + step.durationMs + " мс"
    );
    if (step.stdout.trim()) lines.push("stdout: " + step.stdout.trim().slice(0, 1500));
    if (step.stderr.trim()) lines.push("stderr: " + step.stderr.trim().slice(0, 1500));
  }
  if (result.warnings.length > 0) {
    lines.push("Предупреждения:");
    for (const warning of result.warnings.slice(0, 20)) lines.push("- " + warning);
  }
  return lines.join("\n");
}

/** Rejects absolute paths, drive letters and `..` segments. */
export function safeRelativePath(name: string): string {
  const normalized = normalize(name).replace(/\\/g, "/");
  if (isAbsolute(name) || /^[a-zA-Z]:/.test(name)) bad("Абсолютные пути в files запрещены: " + name);
  if (normalized.startsWith("/") || normalized.split("/").includes("..")) {
    bad("Выход за рабочую папку запрещён: " + name);
  }
  const trimmed = normalized.replace(/^\.\//, "");
  if (trimmed.length === 0) bad("Пустое имя файла.");
  return trimmed.split("/").join(sep);
}

/** Checks that the downloaded file looks like its declared type. */
async function checkAttachmentContent(target: string, name: string): Promise<string | null> {
  try {
    const text = (await readFile(target, "utf8")).slice(0, 200_000);
    const trimmed = text.trim();
    const ext = name.toLowerCase().split(".").pop() ?? "";
    if (trimmed.length < 20) {
      return "Предупреждение: " + name + " подозрительно короткий — возможно, код обрезан.";
    }
    if ((ext === "html" || ext === "htm") && !trimmed.includes("<")) {
      return "Предупреждение: " + name + " не похож на HTML.";
    }
    if (
      (ext === "html" || ext === "htm") &&
      !/<\/html\s*>/i.test(trimmed) &&
      !/<\/body\s*>/i.test(trimmed)
    ) {
      return "Предупреждение: " + name + " без закрывающих тегов — возможно, HTML обрезан.";
    }
    if (ext === "css") {
      if (!trimmed.includes("{")) return "Предупреждение: " + name + " не похож на CSS.";
      const open = (trimmed.match(/\{/g) ?? []).length;
      const close = (trimmed.match(/\}/g) ?? []).length;
      if (open !== close) {
        return "Предупреждение: " + name + " с несбалансированными скобками — возможно, CSS обрезан.";
      }
    }
    if (ext === "json" && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      return "Предупреждение: " + name + " не похож на JSON.";
    }
    if (ext === "js" && !/(function|=>|const |let |var )/.test(trimmed)) {
      return "Предупреждение: " + name + " не похож на JavaScript.";
    }
  } catch {
    // Проверка не должна ломать задание.
  }
  return null;
}

/** Copies a downloaded file into the job directory under its target name. */
async function materializeAttachment(
  attachment: SandboxAttachment,
  searchDirs: string[],
  workDir: string,
  onLog?: (line: string) => void
): Promise<string | null> {
  for (const dir of searchDirs) {
    const source = join(dir, attachment.file);
    if (!existsSync(source)) continue;
    const target = join(workDir, attachment.as);
    mkdirSync(join(target, ".."), { recursive: true });
    await copyFile(source, target);
    const warning = await checkAttachmentContent(target, attachment.as);
    onLog?.("вложение " + attachment.file + " → " + attachment.as);
    if (warning) onLog?.(warning);
    return warning;
  }
  throw new Error("Вложение не найдено: " + attachment.file);
}

async function extractArchive(
  archive: string,
  searchDirs: string[],
  workDir: string,
  onLog?: (line: string) => void
): Promise<void> {
  const source = searchDirs.map((dir) => join(dir, archive)).find((candidate) => existsSync(candidate));
  if (!source) bad("Архив не найден: " + archive);
  const entries = await listArchive(source);
  if (entries.length > MAX_ARCHIVE_ENTRIES) bad("В архиве больше " + MAX_ARCHIVE_ENTRIES + " файлов.");
  for (const entry of entries) {
    const normalized = normalize(entry).replace(/\\/g, "/");
    if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(entry) || normalized.split("/").includes("..")) {
      bad("Архив содержит небезопасный путь: " + entry);
    }
  }
  const code = await extractWithTar(source, workDir);
  if (code !== 0) bad("Не удалось распаковать архив: " + archive);
  const size = directorySize(workDir);
  if (size > MAX_EXTRACTED_BYTES) bad("После распаковки архив занимает слишком много места.");
  onLog?.("распакован архив " + archive + " (" + entries.length + " файлов)");
}

function listArchive(source: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn("tar", ["-tf", source], { windowsHide: true });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.on("error", (error) => reject(error));
    child.on("exit", (code) => {
      if (code !== 0) {
        reject(new Error("tar не смог прочитать архив"));
        return;
      }
      resolve(output.split("\n").map((line) => line.trim()).filter((line) => line.length > 0));
    });
  });
}

function extractWithTar(source: string, target: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("tar", ["-xf", source, "-C", target], { windowsHide: true });
    child.on("error", (error) => reject(error));
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

function directorySize(directory: string): number {
  let total = 0;
  let entries: string[] = [];
  try {
    entries = readdirSync(directory);
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = join(directory, entry);
    try {
      const stats = statSync(full);
      if (stats.isDirectory()) total += directorySize(full);
      else total += stats.size;
    } catch {
      // Skip unreadable entries.
    }
  }
  return total;
}

/** Splits a command line into arguments, honouring double quotes. */
function splitCommand(command: string): string[] {
  const args: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of command) {
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (!quoted && /\s/.test(char)) {
      if (current.length > 0) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (current.length > 0) args.push(current);
  return args;
}

function runCommand(
  command: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; code: number | null; stdout: string; stderr: string; durationMs: number }> {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = "";
    let stderr = "";
    const clipped = (value: string): string =>
      value.length > MAX_OUTPUT_BYTES ? value.slice(0, MAX_OUTPUT_BYTES) + "\n…обрезано" : value;
    const abortReason = (): string => {
      const reason = signal?.reason;
      if (typeof reason === "string" && reason.trim().length > 0) return reason;
      if (reason instanceof Error && reason.message.trim().length > 0) return reason.message;
      return "Задание отменено.";
    };
    if (signal?.aborted) {
      resolve({ ok: false, code: null, stdout: "", stderr: abortReason(), durationMs: 0 });
      return;
    }
    // Команды «node …» выполняем встроенным Node из Electron: системный Node
    // на машине пользователя может отсутствовать.
    const parts = splitCommand(command);
    const isNode = parts.length > 1 && /^node(\.exe)?$/i.test(parts[0]);
    const shellCommand = /^powershell(\.exe)?\b/i.test(command) ? "chcp 65001>nul & " + command : command;
    const child = isNode
      ? spawn(process.execPath, parts.slice(1), {
          cwd,
          shell: false,
          windowsHide: true,
          env: { ...process.env, SANDBOX_WORKDIR: cwd, ELECTRON_RUN_AS_NODE: "1" }
        })
      : spawn(shellCommand, {
      cwd,
      shell: true,
      windowsHide: true,
      env: { ...process.env, SANDBOX_WORKDIR: cwd }
    });
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (value: {
      ok: boolean;
      code: number | null;
      stdout: string;
      stderr: string;
      durationMs: number;
    }): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const killChild = (): void => {
      try {
        // On Windows a shell command spawns a grandchild; kill the whole tree.
        if (process.platform === "win32" && child.pid) {
          spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        try {
          child.kill();
        } catch {
          // The process may have already exited.
        }
      }
    };
    const onAbort = (): void => {
      killChild();
      finish({
        ok: false,
        code: null,
        stdout: clipped(stdout),
        stderr: abortReason(),
        durationMs: Date.now() - started
      });
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_BYTES) stderr += chunk.toString("utf8");
    });
    timer = setTimeout(killChild, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    timer.unref?.();
    child.on("error", (error) => {
      finish({ ok: false, code: null, stdout, stderr: error.message, durationMs: Date.now() - started });
    });
    child.on("exit", (code) => {
      finish({
        ok: code === 0,
        code: code ?? null,
        stdout: clipped(stdout),
        stderr: clipped(stderr),
        durationMs: Date.now() - started
      });
    });
  });
}

/** Writes the job result next to the outbox, so a scenario can read it. */
export async function writeJobReport(
  outboxChannel: string,
  jobId: string,
  report: string
): Promise<string> {
  mkdirSync(outboxChannel, { recursive: true });
  const name = "job-" + jobId + ".report.md";
  await writeFile(join(outboxChannel, name), report + "\n", "utf8");
  return name;
}

export async function writeJobResult(
  outboxChannel: string,
  jobId: string,
  result: SandboxJobResult
): Promise<string> {
  mkdirSync(outboxChannel, { recursive: true });
  const name = "job-" + jobId + ".result.json";
  await writeFile(join(outboxChannel, name), JSON.stringify(result, null, 2) + "\n", "utf8");
  return name;
}

/** Reads a job file; a malformed file must not crash the queue. */
export async function readJobFile(filePath: string): Promise<SandboxJob | null> {
  try {
    const text = await readFile(filePath, "utf8");
    return parseSandboxJob(JSON.parse(text));
  } catch (error) {
    logger.warn("sandbox.job-invalid", { filePath, error });
    return null;
  }
}
