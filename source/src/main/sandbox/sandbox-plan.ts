import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync
} from "node:fs";
import { basename, join } from "node:path";
import { parseFileMarker } from "./sandbox-file-markers.js";
import { parseSandboxJob, type SandboxJob as ParsedSandboxJob } from "./sandbox-job.js";
import type { SandboxJob } from "./sandbox-job-store.js";

/** Plan discovery never throws anything but a coded error. */
export type SandboxPlanCode =
  | "INSTRUCTION_NOT_FOUND"
  | "INSTRUCTION_AMBIGUOUS"
  | "INSTRUCTION_INVALID";

export class SandboxPlanError extends Error {
  constructor(
    readonly code: SandboxPlanCode,
    message: string
  ) {
    super(message);
    this.name = "SandboxPlanError";
  }
}

export interface SandboxPlanCandidate {
  sourcePath: string;
  /** Path relative to the job folder, e.g. `files/plan.json`. */
  relativePath: string;
  format: "tagged" | "legacy";
  declaredId: string | null;
  raw: string;
  plan: ParsedSandboxJob;
  warning: string | null;
}

export interface SandboxPlanDiscovery {
  candidate: SandboxPlanCandidate;
  /** Text files inspected in files/ and unpacked/. */
  scanned: number;
  /** Broken plan-like files that were found next to the selected plan. */
  ignored: string[];
}

const MAX_PLAN_BYTES = 4 * 1024 * 1024;

interface ScannedFile {
  sourcePath: string;
  relativePath: string;
}

interface ValidCandidate extends SandboxPlanCandidate {
  explicit: boolean;
}

interface BrokenCandidate {
  relativePath: string;
  reason: string;
  explicit: boolean;
}

function error(code: SandboxPlanCode, message: string): never {
  throw new SandboxPlanError(code, message);
}

function listFiles(root: string, prefix: string): ScannedFile[] {
  const result: ScannedFile[] = [];
  const walk = (directory: string, relativePrefix: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(directory);
    } catch {
      return;
    }
    for (const name of names) {
      if (name.startsWith(".")) continue;
      const full = join(directory, name);
      const relative = relativePrefix ? relativePrefix + "/" + name : name;
      let stats: ReturnType<typeof lstatSync>;
      try {
        stats = lstatSync(full);
      } catch {
        continue;
      }
      if (stats.isSymbolicLink()) continue;
      if (stats.isDirectory()) {
        walk(full, relative);
        continue;
      }
      if (!stats.isFile()) continue;
      result.push({ sourcePath: full, relativePath: prefix + "/" + relative });
    }
  };
  walk(root, "");
  return result;
}

function readText(sourcePath: string): string | null {
  try {
    const stats = lstatSync(sourcePath);
    if (!stats.isFile() || stats.size > MAX_PLAN_BYTES) return null;
    const buffer = readFileSync(sourcePath);
    if (buffer.subarray(0, Math.min(buffer.length, 8192)).includes(0)) return null;
    const text = buffer.toString("utf8");
    const lines = text.split("\n");
    // A downloaded code block may still carry the site's file marker; the plan
    // is the JSON after it, while files/ keeps the raw download untouched.
    if (parseFileMarker(lines[0] ?? "")) {
      return lines.slice(1).join("\n").replace(/^\n+/, "");
    }
    return text;
  } catch {
    return null;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.trim());
  } catch {
    return undefined;
  }
}

function fencedJson(text: string): unknown {
  const match = /```(?:sandbox-plan|json)?\s*([\s\S]*?)```/i.exec(text);
  if (!match) return undefined;
  return parseJson(match[1] ?? "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isTaggedPlan(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return value.kind === "sandbox-plan" || value.schema === "msb.sandbox-plan/v1";
}

/**
 * Backward compatibility with the current instruction file, which shows a plan
 * without kind/schema. Such a plan is accepted only when the downloaded file is
 * pure JSON with a non-empty `steps` array, so prose and arbitrary project JSON
 * cannot be mistaken for it.
 */
function isLegacyPlanShape(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.kind !== undefined || value.schema !== undefined) return false;
  if (value.workDir !== undefined || typeof value.ok === "boolean") return false;
  const steps = value.steps;
  if (!Array.isArray(steps) || steps.length === 0) return false;
  return steps.every(
    (step) =>
      isRecord(step) &&
      (typeof step.cmd === "string" || (isRecord(step.files) && Object.keys(step.files).length > 0))
  );
}

function hasTaggedMarker(text: string): boolean {
  return (
    /"kind"\s*:\s*"sandbox-plan"/.test(text) ||
    /"schema"\s*:\s*"msb\.sandbox-plan\/v1"/.test(text)
  );
}

function looksLikePlanByName(fileName: string, text: string): boolean {
  return /plan/i.test(fileName) && text.includes('"steps"') && text.includes("{");
}

function validatePlan(value: unknown): ParsedSandboxJob {
  return parseSandboxJob(value);
}

/**
 * Finds exactly one plan in files/ and unpacked/:
 * tagged `kind: "sandbox-plan"` / `schema: "msb.sandbox-plan/v1"` first,
 * a pure-JSON legacy plan second. Anything else is a coded failure:
 * INSTRUCTION_NOT_FOUND, INSTRUCTION_AMBIGUOUS or INSTRUCTION_INVALID.
 */
export function discoverSandboxPlan(job: SandboxJob): SandboxPlanDiscovery {
  const files = [
    ...listFiles(job.paths.files, "files"),
    ...listFiles(job.paths.unpacked, "unpacked")
  ];
  const valid: ValidCandidate[] = [];
  const broken: BrokenCandidate[] = [];
  let scanned = 0;

  for (const file of files) {
    const text = readText(file.sourcePath);
    if (text === null) continue;
    scanned += 1;
    const direct = parseJson(text);
    const fenced = direct === undefined ? fencedJson(text) : undefined;
    const value = direct !== undefined ? direct : fenced;
    if (value !== undefined) {
      const explicit = isTaggedPlan(value);
      const legacy = !explicit && direct !== undefined && isLegacyPlanShape(value);
      if (!explicit && !legacy) continue;
      try {
        const plan = validatePlan(value);
        const declaredId =
          isRecord(value) && typeof value.id === "string" && value.id.trim().length > 0
            ? value.id.trim()
            : null;
        valid.push({
          sourcePath: file.sourcePath,
          relativePath: file.relativePath,
          format: explicit ? "tagged" : "legacy",
          declaredId,
          raw: text,
          plan,
          explicit,
          warning:
            explicit
              ? null
              : "План без kind/schema принят по обратной совместимости: " + file.relativePath
        });
      } catch (parseError) {
        broken.push({
          relativePath: file.relativePath,
          reason: parseError instanceof Error ? parseError.message : String(parseError),
          explicit
        });
      }
      continue;
    }
    // Invalid JSON that clearly claims to be a plan is a broken instruction,
    // not a random text file.
    const explicitIntent = hasTaggedMarker(text);
    const legacyIntent =
      looksLikePlanByName(basename(file.sourcePath), text) || looksLikePlanByName(file.relativePath, text);
    if (explicitIntent || legacyIntent) {
      broken.push({
        relativePath: file.relativePath,
        reason: "Файл похож на план, но это не корректный JSON.",
        explicit: explicitIntent
      });
    }
  }

  if (valid.length > 1) {
    error(
      "INSTRUCTION_AMBIGUOUS",
      "Найдено несколько планов: " + valid.map((item) => item.relativePath).join(", ") + ". Нужен ровно один."
    );
  }
  if (valid.length === 1) {
    const candidate = valid[0]!;
    const ignored = broken.map((item) => item.relativePath + ": " + item.reason);
    return { candidate, scanned, ignored };
  }
  if (broken.length > 0) {
    const first = broken[0]!;
    error("INSTRUCTION_INVALID", "План повреждён (" + first.relativePath + "): " + first.reason);
  }
  error(
    "INSTRUCTION_NOT_FOUND",
    "В files/ и unpacked/ нет JSON с kind=\"sandbox-plan\" или schema \"msb.sandbox-plan/v1\"."
  );
}

/** Moves the found plan to plan/sandbox-plan.json without overwriting. */
export function movePlanToFolder(candidate: SandboxPlanCandidate, planDirectory: string): string {
  mkdirSync(planDirectory, { recursive: true });
  const target = join(planDirectory, "sandbox-plan.json");
  if (existsSync(target)) {
    error("INSTRUCTION_INVALID", "План уже был перенесён в plan/sandbox-plan.json.");
  }
  try {
    renameSync(candidate.sourcePath, target);
  } catch {
    try {
      copyFileSync(candidate.sourcePath, target);
      unlinkSync(candidate.sourcePath);
    } catch (copyError) {
      error(
        "INSTRUCTION_INVALID",
        "Не удалось перенести план в plan/: " +
          (copyError instanceof Error ? copyError.message : String(copyError))
      );
    }
  }
  return target;
}
