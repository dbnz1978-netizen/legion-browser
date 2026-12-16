import type {
  KnowledgeDiff,
  KnowledgeDiffHunk,
  KnowledgeDiffLine,
  KnowledgeFieldChange,
  KnowledgeRecord
} from "./knowledge-types.js";

const CONTEXT_LINES = 3;
const LCS_CELL_LIMIT = 1_000_000;

const DIFF_FIELDS = [
  "id",
  "layer",
  "kind",
  "title",
  "description",
  "scope",
  "scopeId",
  "tags",
  "status",
  "source",
  "links",
  "tools",
  "baseId",
  "baseVersion"
] as const;

type DiffOpKind = "context" | "added" | "removed";

interface RawOp {
  kind: DiffOpKind;
  text: string;
}

interface PositionedOp extends RawOp {
  oldBefore: number;
  newBefore: number;
}

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (normalized.length === 0) {
    return [];
  }
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function lcsOps(a: string[], b: string[]): RawOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) {
    return b.map((text): RawOp => ({ kind: "added", text }));
  }
  if (m === 0) {
    return a.map((text): RawOp => ({ kind: "removed", text }));
  }
  const dp: Uint32Array[] = Array.from(
    { length: n + 1 },
    () => new Uint32Array(m + 1)
  );
  for (let i = n - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    for (let j = m - 1; j >= 0; j -= 1) {
      row[j] =
        a[i] === b[j] ? nextRow[j + 1] + 1 : Math.max(nextRow[j], row[j + 1]);
    }
  }
  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: "context", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: "removed", text: a[i] });
      i += 1;
    } else {
      ops.push({ kind: "added", text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ kind: "removed", text: a[i] });
    i += 1;
  }
  while (j < m) {
    ops.push({ kind: "added", text: b[j] });
    j += 1;
  }
  return ops;
}

function buildOps(
  oldLines: string[],
  newLines: string[]
): { ops: PositionedOp[]; truncated: boolean } {
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const oldMiddle = oldLines.slice(prefix, oldLines.length - suffix);
  const newMiddle = newLines.slice(prefix, newLines.length - suffix);
  let middleOps: RawOp[];
  let truncated = false;
  if (oldMiddle.length * newMiddle.length > LCS_CELL_LIMIT) {
    middleOps = [
      ...oldMiddle.map((text): RawOp => ({ kind: "removed", text })),
      ...newMiddle.map((text): RawOp => ({ kind: "added", text }))
    ];
    truncated = true;
  } else {
    middleOps = lcsOps(oldMiddle, newMiddle);
  }
  const rawOps: RawOp[] = [
    ...oldLines
      .slice(0, prefix)
      .map((text): RawOp => ({ kind: "context", text })),
    ...middleOps,
    ...oldLines
      .slice(oldLines.length - suffix)
      .map((text): RawOp => ({ kind: "context", text }))
  ];
  let oldBefore = 1;
  let newBefore = 1;
  const ops: PositionedOp[] = rawOps.map((op) => {
    const positioned: PositionedOp = { ...op, oldBefore, newBefore };
    if (op.kind !== "added") {
      oldBefore += 1;
    }
    if (op.kind !== "removed") {
      newBefore += 1;
    }
    return positioned;
  });
  return { ops, truncated };
}

function buildHunks(ops: PositionedOp[]): KnowledgeDiffHunk[] {
  const changes: number[] = [];
  ops.forEach((op, index) => {
    if (op.kind !== "context") {
      changes.push(index);
    }
  });
  if (changes.length === 0) {
    return [];
  }
  const ranges: Array<[number, number]> = [];
  for (const index of changes) {
    const start = Math.max(0, index - CONTEXT_LINES);
    const end = Math.min(ops.length - 1, index + CONTEXT_LINES);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      ranges.push([start, end]);
    }
  }
  return ranges.map(([start, end]) => {
    const slice = ops.slice(start, end + 1);
    const lines: KnowledgeDiffLine[] = slice.map((op) => ({
      kind: op.kind,
      text: op.text,
      ...(op.kind !== "added" ? { oldLine: op.oldBefore } : {}),
      ...(op.kind !== "removed" ? { newLine: op.newBefore } : {})
    }));
    return {
      oldStart: slice[0].oldBefore,
      newStart: slice[0].newBefore,
      oldLines: slice.filter((op) => op.kind !== "added").length,
      newLines: slice.filter((op) => op.kind !== "removed").length,
      lines
    };
  });
}

function diffContent(
  before: string | null,
  after: string | null
): {
  hunks: KnowledgeDiffHunk[];
  additions: number;
  removals: number;
  truncated: boolean;
} {
  const oldLines = before === null ? [] : splitLines(before);
  const newLines = after === null ? [] : splitLines(after);
  const { ops, truncated } = buildOps(oldLines, newLines);
  return {
    hunks: buildHunks(ops),
    additions: ops.filter((op) => op.kind === "added").length,
    removals: ops.filter((op) => op.kind === "removed").length,
    truncated
  };
}

function fieldValue(
  record: KnowledgeRecord | null,
  field: (typeof DIFF_FIELDS)[number]
): unknown {
  if (!record) {
    return null;
  }
  const value = (record as unknown as Record<string, unknown>)[field];
  return value === undefined ? null : value;
}

function diffFields(
  before: KnowledgeRecord | null,
  after: KnowledgeRecord | null
): KnowledgeFieldChange[] {
  const changes: KnowledgeFieldChange[] = [];
  for (const field of DIFF_FIELDS) {
    const beforeValue = fieldValue(before, field);
    const afterValue = fieldValue(after, field);
    if (JSON.stringify(beforeValue) !== JSON.stringify(afterValue)) {
      changes.push({ field, before: beforeValue, after: afterValue });
    }
  }
  return changes;
}

/** Строит diff метаданных (без version/timestamps/content) и содержимого. */
export function buildKnowledgeDiff(
  before: KnowledgeRecord | null,
  after: KnowledgeRecord | null
): KnowledgeDiff {
  const fields = diffFields(before, after);
  const content = diffContent(
    before ? before.content : null,
    after ? after.content : null
  );
  const changed =
    fields.length > 0 || content.additions > 0 || content.removals > 0;
  return {
    fields,
    hunks: content.hunks,
    additions: content.additions,
    removals: content.removals,
    changed,
    ...(content.truncated ? { truncated: true } : {})
  };
}

function formatDiffValue(value: unknown): string {
  const text = JSON.stringify(value);
  return text === undefined ? "null" : text;
}

/** Текстовая форма для копирования/отладки: изменения полей и unified hunks. */
export function formatKnowledgeDiff(diff: KnowledgeDiff): string {
  const lines: string[] = [];
  for (const change of diff.fields) {
    lines.push(
      `~ ${change.field}: ${formatDiffValue(change.before)} -> ${formatDiffValue(change.after)}`
    );
  }
  if (lines.length > 0 && diff.hunks.length > 0) {
    lines.push("");
  }
  for (const hunk of diff.hunks) {
    lines.push(
      `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`
    );
    for (const line of hunk.lines) {
      const prefix =
        line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " ";
      lines.push(`${prefix}${line.text}`);
    }
  }
  return lines.join("\n");
}

export function cloneKnowledgeDiff(diff: KnowledgeDiff): KnowledgeDiff {
  return JSON.parse(JSON.stringify(diff)) as KnowledgeDiff;
}
