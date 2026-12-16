import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseFileMarker } from "./sandbox-file-markers.js";
import { extractArchiveToDirectory, SandboxArchiveError } from "./sandbox-archive.js";
import { mapSandboxPlanFiles, SandboxFilePlanError, stripDownloadNumber, type SandboxFileMapping, type SandboxPlannedFile } from "./sandbox-files.js";
import {
  discoverSandboxPlan,
  movePlanToFolder,
  SandboxPlanError,
  type SandboxPlanCandidate
} from "./sandbox-plan.js";
import {
  runSandboxJob,
  type SandboxJob as ParsedSandboxJob,
  type SandboxJobResult as RunnerResult
} from "./sandbox-job.js";
import {
  SandboxJobStore,
  type SandboxJob,
  type SandboxJobCode,
  type SandboxJobState
} from "./sandbox-job-store.js";
import { logger } from "./sandbox-logger.js";

/** What the scenario chain receives from one sandbox invocation. */
export interface SandboxJobInvocation {
  outcome: "result" | "error";
  data: unknown;
  error: string | null;
}

export interface SandboxJobArchiveRecord {
  name: string;
  format: "zip" | "tar";
  entries: number;
  files: number;
  bytes: number;
}

export interface SandboxJobPlanRecord {
  relativePath: string;
  movedTo: string;
  declaredId: string | null;
  format: "tagged" | "legacy";
  /** Ordered plan files; empty for a legacy plan without `files`. */
  files: string[];
  warning: string | null;
}

/** The single result file of one job: outbox/result.json. */
export interface SandboxJobResultFile {
  version: 1;
  jobId: string;
  tabId: string;
  code: SandboxJobCode;
  ok: boolean;
  error: string | null;
  /** Unwrapped human report; the chat message is `result`. */
  report: string;
  /** Exactly one `<SANDBOX_RESULT id="jobId">…</SANDBOX_RESULT>` block. */
  result: string;
  plan: SandboxJobPlanRecord | null;
  archives: SandboxJobArchiveRecord[];
  files: Array<{ path: string; bytes: number }>;
  steps: Array<{
    name: string;
    ok: boolean;
    code: number | null;
    stdout: string;
    stderr: string;
    durationMs: number;
  }>;
  attachments: Array<{ name: string; path: string; bytes: number }>;
  warnings: string[];
  scannedPlanFiles: number;
  workDir: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

export interface SandboxJobRunnerOptions {
  store: SandboxJobStore;
  now?: () => number;
  maxReportChars?: number;
}

/** Result of cancelling an incoming or running job. */
export interface SandboxCancelOutcome {
  cancelled: boolean;
  jobId: string | null;
  state: SandboxJobState | null;
  code: SandboxJobCode | null;
  reason: string;
}

class SandboxPipelineError extends Error {
  constructor(
    readonly code: SandboxJobCode,
    message: string
  ) {
    super(message);
    this.name = "SandboxPipelineError";
  }
}

interface PipelineContext {
  archives: SandboxJobArchiveRecord[];
  warnings: string[];
  scanned: number;
  plan: SandboxJobPlanRecord | null;
  /** Result of matching files/ and unpacked/ to plan.files. */
  mapping: SandboxFileMapping | null;
}

const DEFAULT_MAX_REPORT_CHARS = 20_000;

function iso(nowMs: number): string {
  return new Date(nowMs).toISOString();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function abortMessage(signal: AbortSignal | undefined): string {
  const reason: unknown = signal?.reason;
  if (typeof reason === "string" && reason.trim().length > 0) return reason;
  if (reason instanceof Error && reason.message.trim().length > 0) return reason.message;
  return "Задание отменено.";
}

function codeOf(error: unknown): SandboxJobCode {
  if (error instanceof SandboxArchiveError) return error.code;
  if (error instanceof SandboxFilePlanError) return error.code;
  if (error instanceof SandboxPlanError) return error.code;
  if (error instanceof SandboxPipelineError) return error.code;
  return "EXECUTION_FAILED";
}

function escapeId(value: string): string {
  return String(value)
    .replace(/[^\w.-]/g, "")
    .slice(0, 80);
}

/** Wraps the report exactly once, so a scenario must not add another wrapper. */
export function wrapSandboxResult(jobId: string, report: string, maxChars = DEFAULT_MAX_REPORT_CHARS): string {
  const safe = String(report)
    .replace(/<\/SANDBOX_RESULT>/gi, "<\\/SANDBOX_RESULT>")
    .slice(0, Math.max(1, maxChars));
  return (
    '<SANDBOX_RESULT id="' +
    escapeId(jobId) +
    '">\n' +
    safe +
    "\n</SANDBOX_RESULT>"
  );
}

function newContext(): PipelineContext {
  return { archives: [], warnings: [], scanned: 0, plan: null, mapping: null };
}

function listRegularFiles(directory: string): string[] {
  let names: string[] = [];
  try {
    names = readdirSync(directory);
  } catch {
    return [];
  }
  return names
    .filter((name) => !name.startsWith(".") && !name.endsWith(".part"))
    .filter((name) => {
      try {
        return lstatSync(join(directory, name)).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

interface CopyState {
  files: Set<string>;
  directories: Set<string>;
}

function rememberParents(state: CopyState, key: string): void {
  const parts = key.split("/");
  for (let index = 1; index < parts.length; index += 1) {
    state.directories.add(parts.slice(0, index).join("/"));
  }
}

function conflict(message: string): never {
  throw new SandboxPipelineError("FILE_CONFLICT", message);
}

/**
 * A raw downloaded code block can still start with the [[MSB-FILE …]] line of
 * the current site instruction. The file stays untouched in files/, while the
 * working copy uses the marker's relative path and the clean content. This is
 * not a readiness check: it only normalizes a file that is already on disk.
 */
function markedContent(sourcePath: string, size: number): { path: string; text: string } | null {
  if (size > 10_000_000) return null;
  let text: string;
  try {
    text = readFileSync(sourcePath, "utf8");
  } catch {
    return null;
  }
  const firstLine = text.split("\n", 1)[0] ?? "";
  const marker = parseFileMarker(firstLine);
  if (!marker) return null;
  return {
    path: marker.path,
    text: text.split("\n").slice(1).join("\n").replace(/^\n+/, "")
  };
}

/** Windows PowerShell 5 reads a BOM-less UTF-8 script as ANSI. */
function writeMaterializedFile(targetPath: string, content: Buffer | string): void {
  let buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  if (/\.(ps1|psm1|psd1)$/i.test(targetPath)) {
    const hasBom = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
    if (!hasBom) buffer = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), buffer]);
  }
  writeFileSync(targetPath, buffer);
}

interface CopyOptions {
  /** Strip a leading [[MSB-FILE …]] line and use its path (legacy plans). */
  markerAware?: boolean;
  /** Drop a `00001_` prefix, restoring the pre-numbering legacy file name. */
  stripDownloadNumbers?: boolean;
}

function copyTree(
  source: string,
  target: string,
  state: CopyState,
  prefix = "",
  options: CopyOptions = {}
): number {
  let copied = 0;
  let names: string[] = [];
  try {
    names = readdirSync(source);
  } catch {
    return copied;
  }
  for (const name of names) {
    if (name.endsWith(".part")) continue;
    const sourcePath = join(source, name);
    const relative = prefix ? prefix + "/" + name : name;
    let stats: ReturnType<typeof lstatSync>;
    try {
      stats = lstatSync(sourcePath);
    } catch {
      continue;
    }
    if (stats.isSymbolicLink()) {
      conflict("Символическая ссылка в скачанных файлах запрещена: " + relative);
    }
    if (stats.isDirectory()) {
      const directoryRelative = relative;
      const directoryKey = directoryRelative.toLowerCase();
      if (state.files.has(directoryKey)) conflict("Файл и папка с одним именем: " + directoryRelative);
      mkdirSync(join(target, ...directoryRelative.split("/")), { recursive: true });
      state.directories.add(directoryKey);
      rememberParents(state, directoryKey);
      copied += copyTree(sourcePath, target, state, directoryRelative, options);
      continue;
    }
    if (!stats.isFile()) continue;
    const targetBase = options.stripDownloadNumbers ? stripDownloadNumber(name) : name;
    const plainRelative = prefix ? prefix + "/" + targetBase : targetBase;
    const marked = options.markerAware ? markedContent(sourcePath, stats.size) : null;
    const targetRelative = marked?.path ?? plainRelative;
    const key = targetRelative.toLowerCase();
    if (state.files.has(key) || state.directories.has(key)) {
      conflict("Конфликт имён при сборке work/: " + targetRelative);
    }
    const targetPath = join(target, ...targetRelative.split("/"));
    mkdirSync(dirname(targetPath), { recursive: true });
    if (marked) {
      writeMaterializedFile(targetPath, marked.text);
    } else {
      writeMaterializedFile(targetPath, readFileSync(sourcePath));
    }
    rememberParents(state, key);
    state.files.add(key);
    copied += 1;
  }
  return copied;
}

/**
 * Copies one strictly matched file into work/. A direct file may still start
 * with a legacy [[MSB-FILE …]] line: the plan's order decides its path, while
 * the marker line is removed so the code stays runnable. Archive entries are
 * copied byte-for-byte under their own paths.
 */
function copyMappedFile(file: SandboxPlannedFile, workDir: string, state: CopyState): void {
  const key = file.targetPath.toLowerCase();
  if (state.files.has(key) || state.directories.has(key)) {
    conflict("Конфликт имён при сборке work/: " + file.targetPath);
  }
  const targetPath = join(workDir, ...file.targetPath.split("/"));
  mkdirSync(dirname(targetPath), { recursive: true });
  let marked: { text: string } | null = null;
  if (file.origin === "direct") {
    try {
      marked = markedContent(file.sourcePath, lstatSync(file.sourcePath).size);
    } catch {
      marked = null;
    }
  }
  if (marked) {
    writeMaterializedFile(targetPath, marked.text);
  } else {
    writeMaterializedFile(targetPath, readFileSync(file.sourcePath));
  }
  rememberParents(state, key);
  state.files.add(key);
}

function findFilesByName(root: string, fileName: string, prefix = ""): string[] {
  const found: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(root);
  } catch {
    return found;
  }
  for (const name of names) {
    const full = join(root, name);
    const relative = prefix ? prefix + "/" + name : name;
    let stats: ReturnType<typeof lstatSync>;
    try {
      stats = lstatSync(full);
    } catch {
      continue;
    }
    if (stats.isSymbolicLink()) continue;
    if (stats.isDirectory()) {
      found.push(...findFilesByName(full, fileName, relative));
      continue;
    }
    if (stats.isFile() && name.toLowerCase() === fileName.toLowerCase()) found.push(full);
  }
  return found;
}

function materializeAttachments(plan: ParsedSandboxJob, workDir: string): void {
  for (const attachment of plan.attachments) {
    const targetParts = attachment.as.split(/[\\/]/).filter((part) => part.length > 0);
    const target = join(workDir, ...targetParts);
    if (existsSync(target)) {
      throw new SandboxPipelineError("FILE_CONFLICT", "Вложение уже существует в work/: " + attachment.as);
    }
    const direct = join(workDir, attachment.file);
    const candidates = existsSync(direct) ? [direct] : findFilesByName(workDir, attachment.file);
    if (candidates.length === 0) {
      throw new SandboxPipelineError("FILE_NOT_FOUND", "Вложение не найдено: " + attachment.file);
    }
    if (candidates.length > 1) {
      throw new SandboxPipelineError(
        "FILE_CONFLICT",
        "Несколько файлов с именем вложения " + attachment.file + "; нужен один."
      );
    }
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(candidates[0]!, target);
  }
}

function mapRunCode(value: string | undefined): SandboxJobCode {
  if (
    value === "OK" ||
    value === "FILE_NOT_FOUND" ||
    value === "EXECUTION_FAILED" ||
    value === "JOB_CANCELLED"
  ) {
    return value;
  }
  return "EXECUTION_FAILED";
}

function clip(value: string, limit: number): string {
  const text = String(value ?? "");
  return text.length > limit ? text.slice(0, limit) + "\n…обрезано" : text;
}

function archiveLines(context: PipelineContext): string[] {
  if (context.archives.length === 0) return ["Архивы: нет"];
  return [
    "Архивы:",
    ...context.archives.map(
      (archive) =>
        "- " +
        archive.name +
        ": файлов " +
        archive.files +
        ", байт " +
        archive.bytes +
        " (" +
        archive.format +
        ")"
    )
  ];
}

function planLines(context: PipelineContext): string[] {
  if (!context.plan) return ["План: не найден."];
  const plan = context.plan;
  return [
    "План: " +
      plan.relativePath +
      " → " +
      plan.movedTo +
      (plan.declaredId ? " (id " + plan.declaredId + ")" : "") +
      (plan.format === "legacy" ? " [без kind/schema]" : ""),
    "plan.files: " + (plan.files.length > 0 ? plan.files.join(", ") : "нет (старый путь)")
  ];
}

/** Shows how every downloaded file was matched to the ordered plan.files. */
function mappingLines(context: PipelineContext): string[] {
  const mapping = context.mapping;
  if (!mapping || mapping.legacy) return [];
  const lines: string[] = ["Сопоставление файлов:"];
  for (const file of mapping.files) {
    lines.push(
      "- " +
        file.sourceName +
        " → " +
        file.targetPath +
        (file.origin === "archive" ? " (архив)" : "")
    );
  }
  return lines;
}

function warningLines(warnings: string[]): string[] {
  if (warnings.length === 0) return [];
  return ["Предупреждения:", ...warnings.slice(0, 20).map((warning) => "- " + warning)];
}

function fileLines(files: Array<{ path: string; bytes: number }>): string[] {
  if (files.length === 0) return ["Файлы в work/: нет"];
  const lines = ["Файлы в work/ (" + files.length + "):"];
  for (const file of files.slice(0, 30)) lines.push("- " + file.path + " (" + file.bytes + " Б)");
  if (files.length > 30) lines.push("- … ещё " + (files.length - 30));
  return lines;
}

function stepLines(run: RunnerResult | null): string[] {
  if (!run || run.steps.length === 0) return ["Шаги: нет"];
  const lines = ["Шаги (" + run.steps.length + "):"];
  for (const step of run.steps) {
    lines.push(
      "- «" + step.name + "»: " + (step.ok ? "ок" : "ошибка") + ", код " + step.code + ", " + step.durationMs + " мс"
    );
    if (step.stdout.trim()) lines.push("  stdout: " + clip(step.stdout.trim(), 1200));
    if (step.stderr.trim()) lines.push("  stderr: " + clip(step.stderr.trim(), 1200));
  }
  return lines;
}

function buildReport(
  job: SandboxJob,
  code: SandboxJobCode,
  ok: boolean,
  message: string | null,
  context: PipelineContext,
  run: RunnerResult | null
): string {
  const lines: string[] = [];
  lines.push(ok ? "SANDBOX OK" : "SANDBOX FAILED");
  lines.push("Задание: " + job.meta.jobId);
  if (!ok) {
    lines.push("Код: " + code);
    if (message) lines.push("Причина: " + clip(message, 2000));
  }
  lines.push(...archiveLines(context));
  lines.push(...planLines(context));
  lines.push(...mappingLines(context));
  lines.push("Просмотрено файлов плана: " + context.scanned);
  lines.push(...fileLines(run?.files ?? []));
  lines.push(...stepLines(run));
  lines.push(...warningLines(context.warnings));
  return lines.join("\n");
}

/**
 * Runs exactly one job per call and returns one wrapped report for the tab.
 *
 * Downloads never wake this runner: the scenario-invoked cube calls `invoke`.
 * Jobs are processed by one global queue, so two tabs can never run sandbox
 * steps at the same time; the result still belongs to the tab that called it.
 */
export class SandboxJobRunner {
  private readonly store: SandboxJobStore;
  private readonly now: () => number;
  private readonly maxReportChars: number;
  private readonly inFlight = new Map<string, Promise<SandboxJob>>();
  /** One AbortController per executing job; used by cancel(). */
  private readonly controllers = new Map<string, AbortController>();
  private tail: Promise<void> = Promise.resolve();

  constructor(options: SandboxJobRunnerOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => Date.now());
    this.maxReportChars = options.maxReportChars ?? DEFAULT_MAX_REPORT_CHARS;
  }

  /** The scenario reached `sandbox:queue`: process or deliver the tab's current job. */
  async invoke(tabId: string, signal?: AbortSignal): Promise<SandboxJobInvocation> {
    if (signal?.aborted) return this.errorInvocation("Остановлено пользователем.");
    const folderPath = this.store.getFolderPath(tabId);
    if (!folderPath) {
      return this.errorInvocation("У вкладки нет папки сессии — песочница недоступна.");
    }
    let job = this.store.current(tabId);
    if (!job) {
      // A report written before an app restart (or before the previous
      // invocation could deliver it) is still delivered exactly once.
      const pending = this.store.latestUndelivered(tabId);
      if (pending) return this.deliver(tabId, pending);
      return this.noActiveJob(tabId);
    }
    if (job.status.state === "incoming") {
      try {
        await this.awaitWithSignal(job, this.executeOnce(job), signal);
      } catch (error) {
        return this.errorInvocation("Не удалось выполнить задание: " + errorMessage(error));
      }
    } else if (job.status.state === "running") {
      const pending = this.inFlight.get(job.meta.jobId);
      if (pending) {
        try {
          await this.awaitWithSignal(job, pending, signal);
        } catch (error) {
          return this.errorInvocation("Не удалось выполнить задание: " + errorMessage(error));
        }
      } else {
        // A running status without an in-flight promise was left by another
        // process; it cannot continue here and must not hang the chain.
        this.store.updateStatus(job, {
          state: "stale",
          finishedAt: iso(this.now()),
          code: "JOB_STALE",
          error: "Задание было прервано и не может продолжиться."
        });
      }
    }
    if (signal?.aborted) return this.errorInvocation("Остановлено пользователем.");
    const fresh = this.store.readJob(job.root) ?? job;
    return this.deliver(tabId, fresh);
  }

  /** Links an external AbortSignal to the controller of this job. */
  private async awaitWithSignal(
    job: SandboxJob,
    pending: Promise<SandboxJob>,
    signal?: AbortSignal
  ): Promise<SandboxJob> {
    if (!signal) return pending;
    const abort = (): void => this.controllers.get(job.meta.jobId)?.abort(signal.reason);
    if (signal.aborted) {
      abort();
    } else {
      signal.addEventListener("abort", abort, { once: true });
    }
    try {
      return await pending;
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }

  /** Serializes execution of jobs across all tabs: one job at a time. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private executeOnce(job: SandboxJob): Promise<SandboxJob> {
    const existing = this.inFlight.get(job.meta.jobId);
    if (existing) return existing;
    const controller = new AbortController();
    this.controllers.set(job.meta.jobId, controller);
    const promise = this.enqueue(async () => this.executeJob(job, controller.signal));
    this.inFlight.set(job.meta.jobId, promise);
    promise.then(
      () => {
        this.inFlight.delete(job.meta.jobId);
        this.controllers.delete(job.meta.jobId);
      },
      () => {
        this.inFlight.delete(job.meta.jobId);
        this.controllers.delete(job.meta.jobId);
      }
    );
    return promise;
  }

  private async executeJob(job: SandboxJob, signal?: AbortSignal): Promise<SandboxJob> {
    const fresh = this.store.readJob(job.root) ?? job;
    if (fresh.status.state !== "incoming") return fresh;
    const startedMs = this.now();
    this.store.updateStatus(fresh, {
      state: "running",
      startedAt: iso(startedMs),
      finishedAt: null,
      code: null,
      error: null,
      attempts: fresh.status.attempts + 1
    });
    logger.info("sandbox.job-start", { jobId: fresh.meta.jobId, tabId: fresh.meta.tabId });
    let result: SandboxJobResultFile;
    try {
      result = await this.runPipeline(fresh, startedMs, signal);
    } catch (error) {
      result = signal?.aborted
        ? this.failure(fresh, "JOB_CANCELLED", abortMessage(signal), newContext(), startedMs)
        : this.failure(fresh, codeOf(error), errorMessage(error), newContext(), startedMs);
    }
    try {
      this.writeResult(fresh, result);
    } catch (error) {
      logger.error("sandbox.job-result-write-failed", { jobId: fresh.meta.jobId, error });
      this.store.updateStatus(fresh, {
        state: "failed",
        finishedAt: iso(this.now()),
        code: "RESULT_MISSING",
        error: "Не удалось записать result.json: " + errorMessage(error)
      });
      return this.store.readJob(fresh.root) ?? fresh;
    }
    this.store.updateStatus(fresh, {
      state: result.ok ? "done" : "failed",
      finishedAt: result.finishedAt,
      code: result.code,
      error: result.error
    });
    logger.info("sandbox.job-end", {
      jobId: fresh.meta.jobId,
      tabId: fresh.meta.tabId,
      code: result.code,
      ok: result.ok,
      durationMs: result.durationMs
    });
    return this.store.readJob(fresh.root) ?? fresh;
  }

  private async runPipeline(
    job: SandboxJob,
    startedMs: number,
    signal?: AbortSignal
  ): Promise<SandboxJobResultFile> {
    const context = newContext();
    for (const archive of listRegularFiles(job.paths.archives)) {
      if (signal?.aborted) {
        return this.failure(job, "JOB_CANCELLED", abortMessage(signal), context, startedMs);
      }
      const source = join(job.paths.archives, archive);
      try {
        const extracted = await extractArchiveToDirectory(source, job.paths.unpacked);
        context.archives.push({ name: archive, ...extracted });
        try {
          unlinkSync(source);
        } catch (error) {
          context.warnings.push("Не удалось удалить архив после распаковки: " + errorMessage(error));
        }
      } catch (error) {
        return this.failure(
          job,
          codeOf(error),
          "Архив «" + archive + "»: " + errorMessage(error),
          context,
          startedMs
        );
      }
    }

    let discovery;
    try {
      discovery = discoverSandboxPlan(job);
    } catch (error) {
      return this.failure(job, codeOf(error), errorMessage(error), context, startedMs);
    }
    context.scanned = discovery.scanned;
    if (discovery.ignored.length > 0) {
      context.warnings.push(...discovery.ignored.map((item) => "Пропущен повреждённый план: " + item));
    }
    const candidate: SandboxPlanCandidate = discovery.candidate;
    try {
      movePlanToFolder(candidate, job.paths.plan);
    } catch (error) {
      return this.failure(job, "INSTRUCTION_INVALID", errorMessage(error), context, startedMs);
    }
    context.plan = {
      relativePath: candidate.relativePath,
      movedTo: "plan/sandbox-plan.json",
      declaredId: candidate.declaredId,
      format: candidate.format,
      files: candidate.plan.files,
      warning: candidate.warning
    };
    if (candidate.warning) context.warnings.push(candidate.warning);

    try {
      const state: CopyState = { files: new Set(), directories: new Set() };
      const mapping = mapSandboxPlanFiles({
        plan: candidate.plan,
        filesDirectory: job.paths.files,
        unpackedDirectory: job.paths.unpacked,
        archiveNames: context.archives.map((archive) => archive.name)
      });
      context.mapping = mapping;
      if (mapping.legacy) {
        // A plan without files keeps the old behaviour: marker paths from the
        // block content, attachments and plain unpacked names.
        copyTree(job.paths.files, job.paths.work, state, "", {
          markerAware: true,
          stripDownloadNumbers: true
        });
        copyTree(job.paths.unpacked, job.paths.work, state);
        materializeAttachments(candidate.plan, job.paths.work);
      } else {
        for (const file of mapping.files) copyMappedFile(file, job.paths.work, state);
      }
    } catch (error) {
      return this.failure(job, codeOf(error), errorMessage(error), context, startedMs);
    }

    // Attachments supplied by the chat are inputs, not plan files: they are
    // copied under work/attachments/ and never take part in plan.files mapping.
    try {
      const state: CopyState = { files: new Set(), directories: new Set() };
      copyTree(job.paths.attachments, job.paths.work, state, "attachments");
    } catch (error) {
      return this.failure(job, codeOf(error), errorMessage(error), context, startedMs);
    }

    const plan: ParsedSandboxJob = {
      ...candidate.plan,
      id: job.meta.jobId,
      archives: [],
      attachments: []
    };
    if (signal?.aborted) {
      return this.failure(job, "JOB_CANCELLED", abortMessage(signal), context, startedMs);
    }
    let run: RunnerResult;
    try {
      run = await runSandboxJob({
        job: plan,
        workingRoot: job.paths.work,
        inboxChannel: job.paths.files,
        attachmentDirs: [],
        archiveDirs: [],
        workDir: job.paths.work,
        signal
      });
    } catch (error) {
      if (signal?.aborted) {
        return this.failure(job, "JOB_CANCELLED", abortMessage(signal), context, startedMs);
      }
      return this.failure(job, "EXECUTION_FAILED", errorMessage(error), context, startedMs);
    }
    const cancelled = Boolean(signal?.aborted);
    const code: SandboxJobCode = cancelled ? "JOB_CANCELLED" : run.ok ? "OK" : mapRunCode(run.code);
    const ok = cancelled ? false : run.ok;
    const error = cancelled ? abortMessage(signal) : run.error;
    const attachments = this.collectAttachments(job, candidate.plan.attach, context.warnings);
    const report = buildReport(job, code, ok, error, context, run);
    return this.makeResult(
      job,
      code,
      ok,
      error,
      report,
      context,
      run,
      startedMs,
      attachments
    );
  }

  /** Copies files declared in plan.attach from work/ to outbox/attachments/. */
  private collectAttachments(
    job: SandboxJob,
    paths: string[],
    warnings: string[]
  ): Array<{ name: string; path: string; bytes: number }> {
    const result: Array<{ name: string; path: string; bytes: number }> = [];
    if (paths.length === 0) return result;
    const directory = join(job.paths.outbox, "attachments");
    mkdirSync(directory, { recursive: true });
    const used = new Set<string>();
    for (const relative of paths) {
      const parts = relative.split(/[\\/]/).filter((part) => part.length > 0);
      const source = join(job.paths.work, ...parts);
      try {
        const stats = statSync(source);
        if (!stats.isFile()) {
          warnings.push("attach: не файл: " + relative);
          continue;
        }
        let name = basename(relative);
        if (used.has(name.toLowerCase())) name = result.length + "_" + name;
        used.add(name.toLowerCase());
        const target = join(directory, name);
        copyFileSync(source, target);
        result.push({ name, path: target, bytes: stats.size });
      } catch {
        warnings.push("attach: файл не найден: " + relative);
      }
    }
    return result;
  }

  private failure(
    job: SandboxJob,
    code: SandboxJobCode,
    message: string,
    context: PipelineContext,
    startedMs: number
  ): SandboxJobResultFile {
    const report = buildReport(job, code, false, message, context, null);
    return this.makeResult(job, code, false, message, report, context, null, startedMs);
  }

  private makeResult(
    job: SandboxJob,
    code: SandboxJobCode,
    ok: boolean,
    error: string | null,
    report: string,
    context: PipelineContext,
    run: RunnerResult | null,
    startedMs: number,
    attachments: Array<{ name: string; path: string; bytes: number }> = []
  ): SandboxJobResultFile {
    const finishedMs = this.now();
    return {
      version: 1,
      jobId: job.meta.jobId,
      tabId: job.meta.tabId,
      code,
      ok,
      error,
      report,
      result: wrapSandboxResult(job.meta.jobId, report, this.maxReportChars),
      plan: context.plan,
      archives: context.archives,
      files: run?.files ?? [],
      steps: run?.steps ?? [],
      attachments,
      warnings: context.warnings,
      scannedPlanFiles: context.scanned,
      workDir: "work",
      startedAt: iso(startedMs),
      finishedAt: iso(finishedMs),
      durationMs: Math.max(0, finishedMs - startedMs)
    };
  }

  private writeResult(job: SandboxJob, result: SandboxJobResultFile): void {
    mkdirSync(job.paths.outbox, { recursive: true });
    const path = join(job.paths.outbox, "result.json");
    const temporary = path + ".tmp-" + process.pid + "-" + Date.now();
    writeFileSync(temporary, JSON.stringify(result, null, 2) + "\n", "utf8");
    try {
      renameSync(temporary, path);
    } catch (error) {
      try {
        unlinkSync(path);
        renameSync(temporary, path);
      } catch {
        try {
          unlinkSync(temporary);
        } catch {
          // Best effort.
        }
        throw error;
      }
    }
  }

  private readResult(job: SandboxJob): SandboxJobResultFile | null {
    try {
      const value = JSON.parse(readFileSync(join(job.paths.outbox, "result.json"), "utf8")) as SandboxJobResultFile;
      if (
        !value ||
        typeof value.result !== "string" ||
        value.jobId !== job.meta.jobId ||
        !value.result.includes('<SANDBOX_RESULT id="' + job.meta.jobId + '"')
      ) {
        return null;
      }
      return value;
    } catch {
      return null;
    }
  }

  /** The result written to outbox/result.json, or null when it is missing/corrupt. */
  getResult(job: SandboxJob): SandboxJobResultFile | null {
    const fresh = this.store.readJob(job.root) ?? job;
    return this.readResult(fresh);
  }

  /** Unwrapped human report of the job, or null when no result exists. */
  getReport(job: SandboxJob): string | null {
    return this.getResult(job)?.report ?? null;
  }

  /** Cancels the current incoming or running job of the tab. */
  async cancel(tabId: string, reason = "Задание отменено пользователем."): Promise<SandboxCancelOutcome> {
    const job = this.store.current(tabId);
    if (!job) {
      return {
        cancelled: false,
        jobId: null,
        state: null,
        code: null,
        reason: "У вкладки нет активного задания."
      };
    }
    return this.cancelJob(job, reason);
  }

  /** Cancels one specific incoming or running job. */
  async cancelJob(
    job: SandboxJob,
    reason = "Задание отменено пользователем."
  ): Promise<SandboxCancelOutcome> {
    const fresh = this.store.readJob(job.root) ?? job;
    const state = fresh.status.state;
    if (state === "incoming") {
      this.writeCancelledResult(fresh, reason);
      const status = this.store.updateStatus(fresh, {
        state: "failed",
        finishedAt: iso(this.now()),
        code: "JOB_CANCELLED",
        error: reason
      });
      logger.info("sandbox.job-cancelled", { jobId: fresh.meta.jobId, state: "incoming" });
      return {
        cancelled: true,
        jobId: fresh.meta.jobId,
        state: status.state,
        code: status.code,
        reason
      };
    }
    if (state === "running") {
      const pending = this.inFlight.get(fresh.meta.jobId);
      const controller = this.controllers.get(fresh.meta.jobId);
      if (pending && controller) {
        controller.abort(reason);
        try {
          await pending;
        } catch {
          // The executing promise reports the failure through status.json.
        }
        const after = this.store.readJob(fresh.root) ?? fresh;
        logger.info("sandbox.job-cancelled", {
          jobId: fresh.meta.jobId,
          state: after.status.state,
          code: after.status.code
        });
        return {
          cancelled: after.status.code === "JOB_CANCELLED",
          jobId: after.meta.jobId,
          state: after.status.state,
          code: after.status.code,
          reason
        };
      }
      // A running job without an executor in this process cannot be stopped,
      // but it must not stay active forever either.
      this.writeCancelledResult(fresh, reason);
      const status = this.store.updateStatus(fresh, {
        state: "failed",
        finishedAt: iso(this.now()),
        code: "JOB_CANCELLED",
        error: reason
      });
      return {
        cancelled: true,
        jobId: fresh.meta.jobId,
        state: status.state,
        code: status.code,
        reason
      };
    }
    return {
      cancelled: false,
      jobId: fresh.meta.jobId,
      state,
      code: fresh.status.code,
      reason: "Задание уже завершено."
    };
  }

  /** Writes a JOB_CANCELLED report so the chat can still receive a result. */
  private writeCancelledResult(job: SandboxJob, reason: string): void {
    try {
      const result = this.failure(job, "JOB_CANCELLED", reason, newContext(), this.now());
      this.writeResult(job, result);
    } catch (error) {
      logger.error("sandbox.job-cancel-result-failed", { jobId: job.meta.jobId, error });
    }
  }

  private deliver(tabId: string, job: SandboxJob): SandboxJobInvocation {
    const fresh = this.store.readJob(job.root) ?? job;
    if (fresh.status.resultDelivered) return this.alreadyDelivered(tabId, fresh);
    let result = this.readResult(fresh);
    if (!result) {
      const failed = this.failure(
        fresh,
        "RESULT_MISSING",
        "Результат задания не найден в outbox/result.json.",
        newContext(),
        this.now()
      );
      try {
        this.writeResult(fresh, failed);
        this.store.updateStatus(fresh, {
          state: "failed",
          finishedAt: failed.finishedAt,
          code: failed.code,
          error: failed.error
        });
      } catch (error) {
        logger.error("sandbox.job-result-repair-failed", { jobId: fresh.meta.jobId, error });
      }
      result = failed;
    }
    let marked = false;
    try {
      marked = this.store.markDelivered(fresh);
    } catch (error) {
      return this.errorInvocation("Не удалось отметить результат доставленным: " + errorMessage(error));
    }
    if (!marked) return this.alreadyDelivered(tabId, fresh);
    return {
      outcome: "result",
      error: null,
      data: {
        id: fresh.meta.jobId,
        name: "sandbox-result",
        text: result.result,
        channel: tabId,
        code: result.code,
        files: ["outbox/result.json"],
        attachments: result.attachments ?? []
      }
    };
  }

  private noActiveJob(tabId: string): SandboxJobInvocation {
    const report =
      "SANDBOX FAILED\n" +
      "Код: NO_ACTIVE_JOB\n" +
      "Причина: у вкладки нет активного задания. Песочница запускается только после ответа, " +
      "в котором были скачаны файлы или архивы.";
    return {
      outcome: "result",
      error: null,
      data: {
        id: "no-active-job",
        name: "sandbox-result",
        text: wrapSandboxResult("no-active-job", report, this.maxReportChars),
        channel: tabId,
        code: "NO_ACTIVE_JOB",
        files: []
      }
    };
  }

  private alreadyDelivered(tabId: string, job: SandboxJob): SandboxJobInvocation {
    const reason =
      "Отчёт задания " +
      job.meta.jobId +
      " уже доставлен в чат; новый ответ с файлами ещё не создал новое задание.";
    return {
      outcome: "error",
      error: reason,
      data: { reason, id: job.meta.jobId, channel: tabId, code: "RESULT_ALREADY_DELIVERED" }
    };
  }

  private errorInvocation(message: string): SandboxJobInvocation {
    return {
      outcome: "error",
      error: message,
      data: { reason: message, channel: null }
    };
  }

  dispose(): void {
    for (const controller of this.controllers.values()) {
      controller.abort("SandboxJobRunner остановлен.");
    }
    this.controllers.clear();
    this.inFlight.clear();
  }
}
