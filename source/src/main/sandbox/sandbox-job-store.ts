import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { basename, join } from "node:path";
import { logger } from "./sandbox-logger.js";
import { formatDownloadNumber, parseDownloadNumber } from "./sandbox-files.js";

/**
 * Every answer of the site chat is one job folder:
 *
 * Sandbox/jobs/<tabId>/<YYYYMMDD-HHMMSS>_<jobId>/
 *   files/      ordinary downloads, including the instruction and the plan
 *   archives/   downloaded archives, removed after a successful unpack
 *   plan/       the single plan moved here as sandbox-plan.json
 *   unpacked/   safely extracted archives
 *   work/       the working copy the plan steps run in
 *   outbox/     one result.json/report for the chat
 *   status.json incoming | running | done | failed | stale
 *   job.json    jobId, tabId, projectPath, createdAt
 */
export const SANDBOX_JOB_BUCKETS = [
  "files",
  "archives",
  "attachments",
  "plan",
  "unpacked",
  "work",
  "outbox"
] as const;

export type SandboxJobBucket = (typeof SANDBOX_JOB_BUCKETS)[number];

/** Temporary jobs live 24 hours after finishedAt. */
export const SANDBOX_JOB_RETENTION_MS = 24 * 60 * 60 * 1000;

/** Hard cap of finished jobs per tab, regardless of age. */
export const SANDBOX_JOB_MAX_PER_TAB = 50;

/** Hard cap of retained job bytes per session folder. */
export const SANDBOX_JOB_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** A running job that did not finish in two hours is stale. */
export const SANDBOX_STALE_RUNNING_MS = 2 * 60 * 60 * 1000;

/** Retention runs at startup and then once an hour. */
export const SANDBOX_JOB_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export type SandboxJobState = "incoming" | "running" | "done" | "failed" | "stale";

/** Stable failure codes used in status.json, result.json and the chat report. */
export type SandboxJobCode =
  | "OK"
  | "INSTRUCTION_NOT_FOUND"
  | "INSTRUCTION_AMBIGUOUS"
  | "INSTRUCTION_INVALID"
  | "FILE_NOT_FOUND"
  | "FILE_CONFLICT"
  | "FILE_UNEXPECTED"
  | "DOWNLOAD_COUNT_MISMATCH"
  | "DOWNLOAD_ORDER_MISMATCH"
  | "ARCHIVE_UNSUPPORTED"
  | "ARCHIVE_INVALID"
  | "ARCHIVE_PASSWORD"
  | "ARCHIVE_UNSAFE_PATH"
  | "ARCHIVE_SYMLINK"
  | "ARCHIVE_LIMIT"
  | "ARCHIVE_CONFLICT"
  | "ARCHIVE_FAILED"
  | "ARCHIVE_NOT_FOUND"
  | "EXECUTION_FAILED"
  | "JOB_STALE"
  | "JOB_INTERRUPTED"
  | "JOB_CANCELLED"
  | "JOB_REPLACED"
  | "JOB_ABANDONED"
  | "RESULT_MISSING"
  | "NO_ACTIVE_JOB"
  | "RESULT_ALREADY_DELIVERED";

export interface SandboxJobStatus {
  version: 1;
  state: SandboxJobState;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  resultDelivered: boolean;
  code: SandboxJobCode | null;
  error: string | null;
  attempts: number;
}

export interface SandboxJobMeta {
  version: 1;
  jobId: string;
  tabId: string;
  assistantId?: string;
  projectPath?: string;
  createdAt: string;
}

export interface SandboxJobPaths {
  root: string;
  files: string;
  archives: string;
  attachments: string;
  plan: string;
  unpacked: string;
  work: string;
  outbox: string;
  status: string;
  meta: string;
}

export interface SandboxJob {
  root: string;
  folderName: string;
  meta: SandboxJobMeta;
  status: SandboxJobStatus;
  paths: SandboxJobPaths;
}

export interface SandboxDownloadRoute {
  jobId: string;
  jobRoot: string;
  bucket: "files" | "archives";
  directory: string;
  fileName: string;
  /** Absolute target path; also the reservation key. */
  path: string;
}

export interface SandboxJobStats {
  /** Files and archives waiting in the current job. */
  files: number;
  /** 1 when the current job produced a result for the chat. */
  outbox: number;
  /** 1 when the current job ended with an error. */
  failed: number;
  lastFailure: string | null;
}

export interface SandboxJobStoreOptions {
  /**
   * Shared sandbox workspace root, e.g. `<data>/Sandbox`. When set, every job
   * lives in `<root>/jobs/<tabId>/<stamp>_<jobId>/` and the per-tab session
   * folders of the old app are not needed.
   */
  root?: string;
  /**
   * Legacy session-folder mode: session folder of the tab, or null when the tab
   * has no folder. Either `root` or `getFolderPath` is required.
   */
  getFolderPath?: (tabId: string) => string | null;
  /** All session folders of the workspace, for the hourly retention sweep. */
  listFolderPaths?: () => string[];
  now?: () => number;
  onChanged?: (job: SandboxJob, status: SandboxJobStatus) => void;
  retentionMs?: number;
  staleRunningMs?: number;
  cleanupIntervalMs?: number;
  /** Maximum finished jobs kept per tab; active jobs are never counted. */
  maxJobsPerTab?: number;
  /** Maximum total bytes kept per session folder; active jobs are never removed. */
  maxBytes?: number;
}

const ARCHIVE_EXTENSIONS = [
  ".zip",
  ".tar",
  ".tar.gz",
  ".tgz",
  ".tar.bz2",
  ".tbz2",
  ".tar.xz",
  ".txz",
  ".gz",
  ".7z",
  ".rar"
] as const;

/** True when a downloaded file should go to archives/ instead of files/. */
export function isArchiveFileName(name: string): boolean {
  const lower = String(name ?? "").toLowerCase();
  return ARCHIVE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** Keeps the original download name, only replacing characters Windows forbids. */
export function safeDownloadFileName(value: string): string {
  const cleaned = String(value ?? "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 150);
  return cleaned.length > 0 ? cleaned : "file";
}

interface CacheEntry {
  projectPath: string;
  root: string;
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

/** Folder stamp in local time: 20261211-135704. */
export function jobFolderStamp(nowMs: number = Date.now()): string {
  const date = new Date(nowMs);
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    "-" +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

function iso(nowMs: number): string {
  return new Date(nowMs).toISOString();
}

function sanitizeSegment(value: string, fallback: string): string {
  const cleaned = String(value ?? "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : fallback;
}

function writeJsonAtomic(path: string, value: unknown): void {
  const temporary = path + ".tmp-" + process.pid + "-" + Date.now();
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", "utf8");
  try {
    renameSync(temporary, path);
  } catch (error) {
    try {
      rmSync(path, { force: true });
      renameSync(temporary, path);
    } catch {
      rmSync(temporary, { force: true });
      throw error;
    }
  }
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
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
      total += stats.isDirectory() ? directorySize(full) : stats.size;
    } catch {
      // The entry may disappear during the sweep.
    }
  }
  return total;
}

function isJobState(value: unknown): value is SandboxJobState {
  return (
    value === "incoming" ||
    value === "running" ||
    value === "done" ||
    value === "failed" ||
    value === "stale"
  );
}

function defaultStatus(createdAt: string): SandboxJobStatus {
  return {
    version: 1,
    state: "incoming",
    createdAt,
    updatedAt: createdAt,
    startedAt: null,
    finishedAt: null,
    resultDelivered: false,
    code: null,
    error: null,
    attempts: 0
  };
}

function buildPaths(root: string): SandboxJobPaths {
  return {
    root,
    files: join(root, "files"),
    archives: join(root, "archives"),
    attachments: join(root, "attachments"),
    plan: join(root, "plan"),
    unpacked: join(root, "unpacked"),
    work: join(root, "work"),
    outbox: join(root, "outbox"),
    status: join(root, "status.json"),
    meta: join(root, "job.json")
  };
}

/**
 * Creates and reads job folders, keeps status.json/job.json in sync, routes
 * downloads into the current answer's folder and sweeps finished jobs.
 *
 * The store never waits for a download and never decides that a job is ready:
 * it only creates the folder lazily on the first download and lets the
 * scenario-invoked runner process it.
 */
export class SandboxJobStore {
  private readonly now: () => number;
  private readonly retentionMs: number;
  private readonly staleRunningMs: number;
  private readonly cleanupIntervalMs: number;
  private readonly maxJobsPerTab: number;
  private readonly maxBytes: number;
  private readonly workspaceRoot: string | null;
  private readonly currentByTab = new Map<string, CacheEntry>();
  private readonly reservations = new Set<string>();
  /** Next download number of a job; rebuilt from names on disk after a restart. */
  private readonly downloadCounters = new Map<string, number>();
  private cleanupTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(private readonly options: SandboxJobStoreOptions) {
    if (!options.root && !options.getFolderPath) {
      throw new Error("SandboxJobStore: укажите root или getFolderPath.");
    }
    this.workspaceRoot = options.root ?? null;
    this.now = options.now ?? (() => Date.now());
    this.retentionMs = options.retentionMs ?? SANDBOX_JOB_RETENTION_MS;
    this.staleRunningMs = options.staleRunningMs ?? SANDBOX_STALE_RUNNING_MS;
    this.cleanupIntervalMs = options.cleanupIntervalMs ?? SANDBOX_JOB_CLEANUP_INTERVAL_MS;
    this.maxJobsPerTab = Math.max(1, Math.floor(options.maxJobsPerTab ?? SANDBOX_JOB_MAX_PER_TAB));
    this.maxBytes = Math.max(0, Math.floor(options.maxBytes ?? SANDBOX_JOB_MAX_BYTES));
  }

  getFolderPath(tabId: string): string | null {
    if (this.workspaceRoot) return this.workspaceRoot;
    return this.options.getFolderPath?.(tabId) ?? null;
  }

  /** `jobs` of the shared workspace, or `Sandbox/jobs` of a session folder. */
  jobsRoot(folderPath: string): string {
    if (this.workspaceRoot) return join(this.workspaceRoot, "jobs");
    return join(folderPath, "Sandbox", "jobs");
  }

  /** `jobs/<tabId>` of the shared workspace, or of one session folder. */
  tabRoot(folderPath: string, tabId: string): string {
    return join(this.jobsRoot(folderPath), sanitizeSegment(tabId, "shared"));
  }

  /** `jobs/<tabId>/<stamp>_<jobId>` of the shared workspace or session folder. */
  jobRoot(folderPath: string, tabId: string, folderName: string): string {
    return join(this.tabRoot(folderPath, tabId), folderName);
  }

  /** Creates a fresh job folder with the complete layout and both JSON files. */
  create(tabId: string, folderPath?: string, options: { assistantId?: string } = {}): SandboxJob {
    const resolvedFolder = folderPath ?? this.getFolderPath(tabId);
    if (!resolvedFolder) throw new Error("Не задан корень песочницы для этой вкладки.");
    const createdAtMs = this.now();
    const createdAt = iso(createdAtMs);
    const jobId = randomUUID();
    const folderName = jobFolderStamp(createdAtMs) + "_" + jobId;
    const root = this.jobRoot(resolvedFolder, tabId, folderName);
    const paths = buildPaths(root);
    for (const bucket of SANDBOX_JOB_BUCKETS) {
      mkdirSync(paths[bucket], { recursive: true });
    }
    const meta: SandboxJobMeta = {
      version: 1,
      jobId,
      tabId,
      ...(options.assistantId ? { assistantId: options.assistantId } : {}),
      projectPath: resolvedFolder,
      createdAt
    };
    const status = defaultStatus(createdAt);
    writeJsonAtomic(paths.meta, meta);
    writeJsonAtomic(paths.status, status);
    const job: SandboxJob = { root, folderName, meta, status, paths };
    this.currentByTab.set(tabId, { projectPath: resolvedFolder, root });
    this.emit(job, status);
    logger.info("sandbox.job-created", { tabId, jobId, root });
    return job;
  }

  /** Reads a job folder from disk; null when metadata is unreadable. */
  readJob(root: string): SandboxJob | null {
    const meta = readJson<SandboxJobMeta>(join(root, "job.json"));
    if (!meta || typeof meta.jobId !== "string" || typeof meta.tabId !== "string") return null;
    const statusPath = join(root, "status.json");
    const parsedStatus = readJson<SandboxJobStatus>(statusPath);
    let status: SandboxJobStatus;
    if (parsedStatus && isJobState(parsedStatus.state)) {
      status = parsedStatus;
    } else if (existsSync(statusPath)) {
      // A corrupt status must never look like a fresh incoming job: that would
      // re-run a finished answer and produce a second report.
      status = {
        ...defaultStatus(meta.createdAt),
        state: "failed",
        finishedAt: meta.createdAt,
        code: "RESULT_MISSING",
        error: "status.json повреждён; задание считается завершённым с ошибкой."
      };
    } else {
      status = defaultStatus(meta.createdAt);
    }
    const folderName = basename(root);
    return { root, folderName, meta, status, paths: buildPaths(root) };
  }

  /** Latest job of the tab: incoming/running, or null when the answer is finished. */
  current(tabId: string): SandboxJob | null {
    const folderPath = this.getFolderPath(tabId);
    if (!folderPath) {
      this.currentByTab.delete(tabId);
      return null;
    }
    const cached = this.currentByTab.get(tabId);
    if (cached && cached.projectPath === folderPath) {
      const job = this.readJob(cached.root);
      if (job && this.isActiveJob(job)) return job;
      this.currentByTab.delete(tabId);
      return null;
    }
    const jobs = this.listJobs(tabId);
    const latest = jobs[0];
    if (!latest) {
      this.currentByTab.delete(tabId);
      return null;
    }
    if (!this.isActiveJob(latest)) {
      this.currentByTab.delete(tabId);
      return null;
    }
    this.currentByTab.set(tabId, { projectPath: folderPath, root: latest.root });
    return latest;
  }

  /** Incoming, or running younger than two hours. An old running job becomes stale. */
  private isActiveJob(job: SandboxJob): boolean {
    if (job.status.state === "incoming") return true;
    if (job.status.state !== "running") return false;
    const started = Date.parse(job.status.startedAt ?? job.status.updatedAt ?? job.status.createdAt);
    if (Number.isFinite(started) && this.now() - started > this.staleRunningMs) {
      this.updateStatus(job, {
        state: "stale",
        finishedAt: iso(this.now()),
        code: "JOB_STALE",
        error: "Задание не завершилось за отведённое время и помечено зависшим."
      });
      return false;
    }
    return true;
  }

  /** Latest finished job whose one report has not reached the chat yet. */
  latestUndelivered(tabId: string): SandboxJob | null {
    for (const job of this.listJobs(tabId)) {
      const state = job.status.state;
      if (state !== "done" && state !== "failed" && state !== "stale") continue;
      if (!job.status.resultDelivered) return job;
    }
    return null;
  }

  /**
   * Starts a new chat task. An incoming job belongs to the previous task and
   * must not collect files for the next answer; it is closed without deleting
   * its folder, so the next download creates a fresh job folder.
   */
  beginTask(tabId: string): number {
    const job = this.current(tabId);
    if (!job || job.status.state !== "incoming") return 0;
    try {
      this.updateStatus(job, {
        state: "failed",
        finishedAt: iso(this.now()),
        code: "JOB_REPLACED",
        error: "Незавершённое задание закрыто началом нового задания.",
        resultDelivered: true
      });
      this.currentByTab.delete(tabId);
      logger.info("sandbox.job-replaced", {
        tabId,
        jobId: job.meta.jobId,
        root: job.root
      });
      return 1;
    } catch (error) {
      logger.warn("sandbox.job-replace-failed", { tabId, jobId: job.meta.jobId, error });
      return 0;
    }
  }

  /** Current job, or a new folder for the first download after the previous one finished. */
  currentOrCreate(tabId: string, folderPath?: string): SandboxJob {
    const existing = this.current(tabId);
    if (existing) return existing;
    const resolvedFolder = folderPath ?? this.getFolderPath(tabId);
    if (!resolvedFolder) throw new Error("Не задан корень песочницы для этой вкладки.");
    return this.create(tabId, resolvedFolder);
  }

  /** Job by its id or by its absolute folder; null when it is not on disk. */
  findJob(jobIdOrRoot: string): SandboxJob | null {
    const value = String(jobIdOrRoot ?? "").trim();
    if (value.length === 0) return null;
    for (const folderPath of this.folders()) {
      for (const job of this.listJobsInFolder(folderPath)) {
        if (job.meta.jobId === value || job.root === value) return job;
      }
    }
    return null;
  }

  /** Jobs of one tab, newest folder first. */
  listJobs(tabId: string): SandboxJob[] {
    const folderPath = this.getFolderPath(tabId);
    if (!folderPath) return [];
    return this.listJobsInTabRoot(this.tabRoot(folderPath, tabId));
  }

  private listJobsInTabRoot(tabRoot: string): SandboxJob[] {
    let names: string[] = [];
    try {
      names = readdirSync(tabRoot)
        .filter((name) => !name.startsWith("."))
        .sort()
        .reverse();
    } catch {
      return [];
    }
    const jobs: SandboxJob[] = [];
    for (const name of names) {
      const full = join(tabRoot, name);
      try {
        if (!statSync(full).isDirectory()) continue;
      } catch {
        continue;
      }
      const job = this.readJob(full);
      if (job) jobs.push(job);
    }
    return jobs;
  }

  /**
   * Routes one will-download into files/ or archives/ of the current job.
   *
   * Every download, including the plan and an archive, is prefixed with the
   * job's next 1-based number: `00001_<original name>`. The counter belongs to
   * the job and is restored from the largest prefix already on disk, so a
   * restart neither repeats nor skips a number.
   */
  routeDownload(tabId: string, folderPath: string | undefined, fileName: string): SandboxDownloadRoute {
    const job = this.currentOrCreate(tabId, folderPath);
    const bucket: "files" | "archives" = isArchiveFileName(fileName) ? "archives" : "files";
    const directory = job.paths[bucket];
    mkdirSync(directory, { recursive: true });
    const reserved = this.reserveNumberedName(job, directory, safeDownloadFileName(fileName));
    return {
      jobId: job.meta.jobId,
      jobRoot: job.root,
      bucket,
      directory,
      fileName: reserved.fileName,
      path: reserved.path
    };
  }

  /** Releases the name reservation after a download completed or failed. */
  releaseDownload(route: SandboxDownloadRoute): void {
    this.reservations.delete(route.path.toLowerCase());
  }

  /**
   * Next free `NNNNN_name` of a job. The preferred number comes from the job's
   * counter; an already occupied name increments it instead of reusing a
   * number, because the mapping never tolerates duplicates.
   */
  private reserveNumberedName(
    job: SandboxJob,
    directory: string,
    requested: string
  ): { fileName: string; path: string } {
    let number = this.nextDownloadNumber(job);
    for (;;) {
      const candidate = formatDownloadNumber(number) + "_" + requested;
      const full = join(directory, candidate);
      if (!existsSync(full) && !this.reservations.has(full.toLowerCase())) {
        this.downloadCounters.set(job.root, number + 1);
        this.reservations.add(full.toLowerCase());
        return { fileName: candidate, path: full };
      }
      number += 1;
    }
  }

  /** Largest number already present in the job folder, plus one. */
  private nextDownloadNumber(job: SandboxJob): number {
    const cached = this.downloadCounters.get(job.root);
    if (cached !== undefined) return cached;
    let max = 0;
    for (const bucket of ["files", "archives", "plan"] as const) {
      let names: string[] = [];
      try {
        names = readdirSync(job.paths[bucket]);
      } catch {
        continue;
      }
      for (const name of names) {
        const number = parseDownloadNumber(name);
        if (number !== null && number > max) max = number;
      }
    }
    const next = max + 1;
    this.downloadCounters.set(job.root, next);
    return next;
  }

  /** Atomic status update with updatedAt and the optional observer callback. */
  updateStatus(job: SandboxJob, patch: Partial<SandboxJobStatus>): SandboxJobStatus {
    const current =
      readJson<SandboxJobStatus>(job.paths.status) ??
      job.status ??
      defaultStatus(iso(this.now()));
    const next: SandboxJobStatus = {
      ...current,
      ...patch,
      version: 1,
      updatedAt: iso(this.now())
    };
    writeJsonAtomic(job.paths.status, next);
    job.status = next;
    this.emit(job, next);
    return next;
  }

  /** Marks the single report of the job as delivered; false when it was already delivered. */
  markDelivered(job: SandboxJob): boolean {
    const fresh = this.readJob(job.root) ?? job;
    if (fresh.status.resultDelivered) return false;
    this.updateStatus(job, { resultDelivered: true });
    return true;
  }

  /** Files/archives of the current or latest job, for the scenario panel counters. */
  statsForTab(tabId: string): SandboxJobStats | null {
    const job = this.current(tabId) ?? this.listJobs(tabId)[0] ?? null;
    if (!job) return null;
    return this.statsForJob(job);
  }

  statsForJob(job: SandboxJob): SandboxJobStats {
    const fresh = this.readJob(job.root) ?? job;
    const state = fresh.status.state;
    const active = state === "incoming" || state === "running";
    return {
      files: active ? this.countFiles(job.paths.files) + this.countFiles(job.paths.archives) : 0,
      outbox: state === "done" ? 1 : 0,
      failed: state === "failed" || state === "stale" ? 1 : 0,
      lastFailure: fresh.status.error
    };
  }

  private countFiles(directory: string): number {
    try {
      return readdirSync(directory).filter((name) => !name.startsWith(".") && !name.endsWith(".part")).length;
    } catch {
      return 0;
    }
  }

  /**
   * Startup recovery: a running job cannot be running in a fresh process, so it
   * becomes stale instead of hanging forever. Incoming jobs are kept: the next
   * download of the same answer continues them.
   */
  recoverInterrupted(): number {
    let marked = 0;
    for (const folderPath of this.folders()) {
      for (const job of this.listJobsInFolder(folderPath)) {
        if (job.status.state === "incoming") {
          try {
            this.updateStatus(job, {
              state: "failed",
              finishedAt: iso(this.now()),
              code: "JOB_ABANDONED",
              error: "Задание осталось незавершённым после перезапуска приложения.",
              resultDelivered: true
            });
            marked += 1;
          } catch (error) {
            logger.warn("sandbox.job-recovery-failed", { root: job.root, error });
          }
          continue;
        }
        if (job.status.state !== "running") continue;
        try {
          this.updateStatus(job, {
            state: "stale",
            finishedAt: iso(this.now()),
            code: "JOB_INTERRUPTED",
            error: "Задание было прервано перезапуском приложения."
          });
          marked += 1;
        } catch (error) {
          logger.warn("sandbox.job-recovery-failed", { root: job.root, error });
        }
      }
    }
    if (marked > 0) logger.warn("sandbox.jobs-interrupted", { marked });
    return marked;
  }

  /**
   * Startup and hourly sweep:
   * - running jobs older than two hours become stale;
   * - done/failed/stale jobs older than 24 hours after finishedAt are removed;
   * - finished jobs beyond SANDBOX_JOB_MAX_PER_TAB per tab are removed;
   * - oldest finished jobs are removed when a session folder exceeds
   *   SANDBOX_JOB_MAX_BYTES, while active and latest jobs are preserved;
   * - incoming and running jobs are never removed.
   */
  cleanupExpired(nowMs: number = this.now()): {
    stale: number;
    removed: number;
    bytes: number;
  } {
    const result = { stale: 0, removed: 0, bytes: 0 };
    for (const folderPath of this.folders()) {
      for (const job of this.listJobsInFolder(folderPath)) {
        const fresh = this.readJob(job.root) ?? job;
        const state = fresh.status.state;
        if (state === "running") {
          const started = Date.parse(fresh.status.startedAt ?? fresh.status.updatedAt ?? fresh.status.createdAt);
          if (Number.isFinite(started) && nowMs - started > this.staleRunningMs) {
            try {
              this.updateStatus(fresh, {
                state: "stale",
                finishedAt: iso(nowMs),
                code: "JOB_STALE",
                error: "Задание не завершилось за отведённое время и помечено зависшим."
              });
              result.stale += 1;
            } catch (error) {
              logger.warn("sandbox.job-stale-mark-failed", { root: fresh.root, error });
            }
          }
          continue;
        }
        if (state !== "done" && state !== "failed" && state !== "stale") continue;
        const finished = Date.parse(
          fresh.status.finishedAt ?? fresh.status.updatedAt ?? fresh.status.createdAt
        );
        if (!Number.isFinite(finished) || nowMs - finished < this.retentionMs) continue;
        const bytes = directorySize(fresh.root);
        try {
          rmSync(fresh.root, { recursive: true, force: true });
          result.removed += 1;
          result.bytes += bytes;
          this.forgetCached(fresh.root);
        } catch (error) {
          logger.warn("sandbox.job-remove-failed", { root: fresh.root, error });
        }
      }
      this.pruneJobLimits(folderPath, result);
      this.removeEmptyTabRoots(folderPath);
    }
    if (result.stale > 0) {
      logger.warn("sandbox.jobs-stale", { count: result.stale });
    }
    if (result.removed > 0) {
      logger.info("sandbox.jobs-cleaned", {
        removed: result.removed,
        bytes: result.bytes
      });
    }
    return result;
  }

  /**
   * Count and size limits are intentionally separate from the time sweep:
   * a burst of jobs must not exhaust the disk, while a recent job must remain
   * available for diagnostics.
   */
  private pruneJobLimits(
    folderPath: string,
    result: { removed: number; bytes: number }
  ): void {
    const root = this.jobsRoot(folderPath);
    let tabNames: string[] = [];
    try {
      tabNames = readdirSync(root).filter((name) => !name.startsWith("."));
    } catch {
      return;
    }

    const protectedRoots = new Set<string>();
    const remaining: SandboxJob[] = [];

    for (const tabName of tabNames) {
      const tabRoot = join(root, tabName);
      let jobs: SandboxJob[] = [];
      try {
        if (!statSync(tabRoot).isDirectory()) continue;
        jobs = this.listJobsInTabRoot(tabRoot);
      } catch {
        continue;
      }

      const finished = jobs.filter((job) => this.isFinished(job));
      // The newest finished job of each tab is always kept for diagnostics.
      if (finished.length > 0) protectedRoots.add(finished[0].root);

      let kept = 0;
      for (const job of finished) {
        if (kept < this.maxJobsPerTab) {
          kept += 1;
          continue;
        }
        this.removeJobWithinLimits(job, result);
      }

      try {
        remaining.push(...this.listJobsInTabRoot(tabRoot));
      } catch {
        // The tab root may disappear while the sweep is running.
      }
    }

    if (this.maxBytes <= 0 || remaining.length === 0) return;

    let total = 0;
    const sizes = new Map<string, number>();
    for (const job of remaining) {
      const bytes = directorySize(job.root);
      sizes.set(job.root, bytes);
      total += bytes;
    }
    if (total <= this.maxBytes) return;

    const candidates = remaining
      .filter((job) => this.isFinished(job) && !protectedRoots.has(job.root))
      .sort((left, right) => this.jobTime(left) - this.jobTime(right));

    for (const job of candidates) {
      if (total <= this.maxBytes) break;
      const bytes = sizes.get(job.root) ?? directorySize(job.root);
      if (this.removeJobWithinLimits(job, result)) total -= bytes;
    }
  }

  private isFinished(job: SandboxJob): boolean {
    return job.status.state === "done" || job.status.state === "failed" || job.status.state === "stale";
  }

  private jobTime(job: SandboxJob): number {
    const value = Date.parse(job.status.finishedAt ?? job.status.updatedAt ?? job.status.createdAt);
    return Number.isFinite(value) ? value : 0;
  }

  private removeJobWithinLimits(
    job: SandboxJob,
    result: { removed: number; bytes: number }
  ): boolean {
    const bytes = directorySize(job.root);
    try {
      rmSync(job.root, { recursive: true, force: true });
      result.removed += 1;
      result.bytes += bytes;
      this.forgetCached(job.root);
      return true;
    } catch (error) {
      logger.warn("sandbox.job-limit-remove-failed", { root: job.root, error });
      return false;
    }
  }

  /** Retention starts immediately (startup sweep) and then runs once an hour. */
  startRetention(): void {
    if (this.cleanupTimer) return;
    this.runCleanupSweep();
    this.cleanupTimer = setInterval(() => this.runCleanupSweep(), this.cleanupIntervalMs);
    this.cleanupTimer.unref?.();
  }

  private runCleanupSweep(): void {
    if (this.disposed) return;
    try {
      this.cleanupExpired(this.now());
    } catch (error) {
      logger.warn("sandbox.jobs-cleanup-failed", { error });
    }
  }

  /** Removes finished jobs of one tab (used by "Очистить материалы вкладки"). */
  clearTab(tabId: string): { removed: number; bytes: number } {
    const folderPath = this.getFolderPath(tabId);
    if (!folderPath) return { removed: 0, bytes: 0 };
    const result = { removed: 0, bytes: 0 };
    for (const job of this.listJobsInTabRoot(this.tabRoot(folderPath, tabId))) {
      if (job.status.state === "running") continue;
      const bytes = directorySize(job.root);
      try {
        rmSync(job.root, { recursive: true, force: true });
        result.removed += 1;
        result.bytes += bytes;
        this.forgetCached(job.root);
      } catch (error) {
        logger.warn("sandbox.job-clear-failed", { root: job.root, error });
      }
    }
    this.removeEmptyTabRoots(folderPath);
    return result;
  }

  private forgetCached(root: string): void {
    this.downloadCounters.delete(root);
    for (const [tabId, entry] of this.currentByTab) {
      if (entry.root === root) this.currentByTab.delete(tabId);
    }
  }

  private removeEmptyTabRoots(folderPath: string): void {
    const root = this.jobsRoot(folderPath);
    let names: string[] = [];
    try {
      names = readdirSync(root);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(root, name);
      try {
        if (statSync(full).isDirectory() && readdirSync(full).length === 0) {
          rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // Best effort only.
      }
    }
  }

  private listJobsInFolder(folderPath: string): SandboxJob[] {
    const root = this.jobsRoot(folderPath);
    let names: string[] = [];
    try {
      names = readdirSync(root).filter((name) => !name.startsWith("."));
    } catch {
      return [];
    }
    const jobs: SandboxJob[] = [];
    for (const name of names) {
      const tabRoot = join(root, name);
      try {
        if (!statSync(tabRoot).isDirectory()) continue;
      } catch {
        continue;
      }
      jobs.push(...this.listJobsInTabRoot(tabRoot));
    }
    return jobs;
  }

  private folders(): string[] {
    if (this.workspaceRoot) return [this.workspaceRoot];
    const folders = new Set<string>();
    try {
      for (const folder of this.options.listFolderPaths?.() ?? []) {
        if (folder) folders.add(folder);
      }
    } catch {
      // A broken workspace must not stop the retention sweep.
    }
    for (const entry of this.currentByTab.values()) folders.add(entry.projectPath);
    return [...folders];
  }

  private emit(job: SandboxJob, status: SandboxJobStatus): void {
    try {
      this.options.onChanged?.(job, status);
    } catch {
      // Observers must not break the pipeline.
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.currentByTab.clear();
    this.reservations.clear();
    this.downloadCounters.clear();
  }
}
