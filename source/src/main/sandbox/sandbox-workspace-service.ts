import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { safeRelativePath } from "./sandbox-job.js";
import {
  SandboxJobStore,
  safeDownloadFileName,
  type SandboxJob,
  type SandboxJobStatus,
  type SandboxJobStoreOptions
} from "./sandbox-job-store.js";
import {
  SandboxJobRunner,
  type SandboxCancelOutcome,
  type SandboxJobInvocation,
  type SandboxJobResultFile,
  type SandboxJobRunnerOptions
} from "./sandbox-job-runner.js";
import { logger } from "./sandbox-logger.js";

/** File content accepted from the host: text or raw bytes. */
export type SandboxJobFileData = string | Uint8Array;

/** Inputs of a new job. Every map is keyed by a relative path inside its bucket. */
export interface SandboxCreateJobInput {
  tabId: string;
  assistantId?: string;
  /** Plan object or raw JSON text; written to files/sandbox-plan.json by default. */
  plan?: unknown;
  planName?: string;
  /** Files written to files/ before the run. */
  files?: Record<string, SandboxJobFileData>;
  /** Archives written to archives/ before the run. */
  archives?: Record<string, SandboxJobFileData> | Array<{ name: string; data: SandboxJobFileData }>;
  /** Chat attachments written to attachments/; the runner copies them under work/attachments/. */
  attachments?: Record<string, SandboxJobFileData>;
}

export interface SandboxCreatedJob {
  jobId: string;
  root: string;
  tabId: string;
  job: SandboxJob;
  paths: SandboxJob["paths"];
}

export interface SandboxRunOutcome {
  invocation: SandboxJobInvocation;
  job: SandboxJob | null;
  status: SandboxJobStatus | null;
  result: SandboxJobResultFile | null;
  report: string | null;
}

export interface SandboxWorkspaceServiceOptions {
  /** `<data>/Sandbox` — the single workspace of the app. */
  workspaceRoot: string;
  /** Extra store options (retention, limits, observers); `root` is set by the service. */
  store?: Omit<SandboxJobStoreOptions, "root">;
  /** Extra runner options; `store` is created by the service. */
  runner?: Omit<SandboxJobRunnerOptions, "store">;
}

interface PlannedWrite {
  bucket: "files" | "archives" | "attachments";
  name: string;
  data: SandboxJobFileData;
}

/**
 * Ready-to-use facade over SandboxJobStore and SandboxJobRunner for a single
 * shared workspace. It is not connected to the app lifecycle: the lead decides
 * when to construct it, where the data directory is and how to deliver reports.
 */
export class SandboxWorkspaceService {
  readonly store: SandboxJobStore;
  readonly runner: SandboxJobRunner;
  readonly workspaceRoot: string;

  constructor(options: SandboxWorkspaceServiceOptions) {
    const workspaceRoot = String(options?.workspaceRoot ?? "").trim();
    if (!workspaceRoot) throw new Error("SandboxWorkspaceService: укажите workspaceRoot.");
    this.workspaceRoot = workspaceRoot;
    this.store = new SandboxJobStore({ ...options.store, root: workspaceRoot });
    this.runner = new SandboxJobRunner({ ...options.runner, store: this.store });
  }

  /**
   * Creates a job folder, writes the provided plan/files/archives/attachments
   * and leaves the job in the `incoming` state ready for `run()`.
   */
  createJob(input: SandboxCreateJobInput): SandboxCreatedJob {
    if (!input || typeof input.tabId !== "string" || input.tabId.trim().length === 0) {
      throw new Error("SandboxWorkspaceService: укажите tabId.");
    }
    const writes: PlannedWrite[] = [];
    const seen = new Set<string>();
    const add = (bucket: PlannedWrite["bucket"], name: string, data: SandboxJobFileData): void => {
      if (typeof data !== "string" && !(data instanceof Uint8Array)) {
        throw new Error("Содержимое файла " + name + " должно быть строкой или байтами.");
      }
      const key = bucket + "/" + name.replace(/\\/g, "/").toLowerCase();
      if (seen.has(key)) throw new Error("Путь повторяется: " + name);
      seen.add(key);
      writes.push({ bucket, name, data });
    };

    for (const [name, data] of Object.entries(input.files ?? {})) {
      add("files", safeRelativePath(name), data);
    }
    if (input.plan !== undefined) {
      const planName = safeRelativePath(input.planName ?? "sandbox-plan.json");
      const text =
        typeof input.plan === "string" ? input.plan : JSON.stringify(input.plan, null, 2) + "\n";
      add("files", planName, text);
    }
    const archives: Array<{ name: string; data: SandboxJobFileData }> = Array.isArray(input.archives)
      ? input.archives
      : Object.entries(input.archives ?? {}).map(([name, data]) => ({ name, data }));
    for (const archive of archives) {
      // Archives are read from the top level of archives/; keep the name only.
      const name = safeDownloadFileName(basename(safeRelativePath(archive.name)));
      add("archives", name, archive.data);
    }
    for (const [name, data] of Object.entries(input.attachments ?? {})) {
      add("attachments", safeRelativePath(name), data);
    }

    const job = this.store.create(
      input.tabId,
      undefined,
      input.assistantId ? { assistantId: input.assistantId } : {}
    );
    try {
      for (const write of writes) {
        const directory =
          write.bucket === "files"
            ? job.paths.files
            : write.bucket === "archives"
              ? job.paths.archives
              : job.paths.attachments;
        const target = join(directory, write.name);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, write.data);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        this.store.updateStatus(job, {
          state: "failed",
          finishedAt: new Date().toISOString(),
          code: "EXECUTION_FAILED",
          error: "Не удалось записать входные файлы задания: " + message,
          resultDelivered: true
        });
      } catch {
        // Best effort: the job must not stay runnable with half-written inputs.
      }
      throw error;
    }
    logger.info("sandbox.workspace-job-created", {
      tabId: input.tabId,
      jobId: job.meta.jobId,
      root: job.root
    });
    return {
      jobId: job.meta.jobId,
      root: job.root,
      tabId: job.meta.tabId,
      job,
      paths: job.paths
    };
  }

  /**
   * Runs the job of the tab (or a tab id / job id / job folder) and returns the
   * invocation together with the fresh status, result and report.
   */
  async run(jobOrTab: SandboxJob | string): Promise<SandboxRunOutcome> {
    const job = this.resolve(jobOrTab);
    if (!job) {
      return {
        invocation: {
          outcome: "error",
          error: "Задание не найдено.",
          data: { reason: "Задание не найдено.", channel: null }
        },
        job: null,
        status: null,
        result: null,
        report: null
      };
    }
    const invocation = await this.runner.invoke(job.meta.tabId);
    const fresh = this.store.readJob(job.root) ?? job;
    return {
      invocation,
      job: fresh,
      status: fresh.status,
      result: this.runner.getResult(fresh),
      report: this.runner.getReport(fresh)
    };
  }

  /** Current status of a job (by tab id, job id, job folder or job object). */
  status(jobOrTab: SandboxJob | string): SandboxJobStatus | null {
    const job = this.resolve(jobOrTab);
    return job ? job.status : null;
  }

  /** outbox/result.json of a job, or null when it has not been produced yet. */
  result(jobOrTab: SandboxJob | string): SandboxJobResultFile | null {
    const job = this.resolve(jobOrTab);
    return job ? this.runner.getResult(job) : null;
  }

  /** Unwrapped human report of a job, or null when it has not been produced yet. */
  report(jobOrTab: SandboxJob | string): string | null {
    const job = this.resolve(jobOrTab);
    return job ? this.runner.getReport(job) : null;
  }

  /** Cancels an incoming or running job; finished jobs are left untouched. */
  async cancel(jobOrTab: SandboxJob | string, reason?: string): Promise<SandboxCancelOutcome> {
    const job = this.resolve(jobOrTab);
    if (!job) {
      return {
        cancelled: false,
        jobId: null,
        state: null,
        code: null,
        reason: "Задание не найдено."
      };
    }
    return this.runner.cancelJob(job, reason);
  }

  /** Startup recovery: running jobs become stale, abandoned incoming become failed. */
  recoverInterrupted(): number {
    return this.store.recoverInterrupted();
  }

  /** One retention sweep now; see SandboxJobStore.cleanupExpired. */
  cleanupExpired(nowMs?: number): { stale: number; removed: number; bytes: number } {
    return this.store.cleanupExpired(nowMs);
  }

  /** Starts the hourly retention sweep (and runs the startup sweep immediately). */
  startRetention(): void {
    this.store.startRetention();
  }

  dispose(): void {
    this.runner.dispose();
    this.store.dispose();
  }

  private resolve(jobOrTab: SandboxJob | string): SandboxJob | null {
    if (typeof jobOrTab !== "string") {
      return this.store.readJob(jobOrTab.root) ?? jobOrTab;
    }
    const value = jobOrTab.trim();
    if (value.length === 0) return null;
    const byId = this.store.findJob(value);
    if (byId) return this.store.readJob(byId.root) ?? byId;
    const byTab = this.store.current(value) ?? this.store.listJobs(value)[0] ?? null;
    return byTab ? this.store.readJob(byTab.root) ?? byTab : null;
  }
}
