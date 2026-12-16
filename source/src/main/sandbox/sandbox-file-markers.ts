/**
 * Marker protocol of the site model: a downloaded code block may start with
 *
 *   [[MSB-FILE id="f01" path="src/index.html" type="html"]]
 *
 * The marker is stripped from the file content in the working copy; the path
 * becomes the target name inside the job working directory. The marker line
 * itself stays untouched in files/, so the raw download is never modified.
 *
 * Only the part needed by the sandbox pipeline lives here, so the module does
 * not depend on the old automation/scenario code.
 */
export interface FileMarker {
  id: string | null;
  path: string;
  type: string | null;
}

const MARKER_LINE = /^\s*\[\[MSB-FILE\s+([^\]]+?)\]\s*\]\s*$/i;
const ATTR = /([a-zA-Z][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const MAX_PATH_DEPTH = 5;
const MAX_PATH_LENGTH = 200;

/** Parses one marker line; returns null when the line is not a marker. */
export function parseFileMarker(line: string): FileMarker | null {
  const match = MARKER_LINE.exec(String(line ?? ""));
  if (!match) return null;
  const attrs: Record<string, string> = {};
  ATTR.lastIndex = 0;
  let item: RegExpExecArray | null;
  while ((item = ATTR.exec(match[1]!)) !== null) {
    attrs[item[1]!.toLowerCase()] = item[2] ?? item[3] ?? "";
  }
  const path = normalizeTargetPath(attrs.path ?? "");
  if (!path) return null;
  const id = (attrs.id ?? "").trim();
  const type = (attrs.type ?? "").trim().toLowerCase();
  return {
    id: id.length > 0 ? id.slice(0, 40) : null,
    path,
    type: type.length > 0 ? type.slice(0, 20) : null
  };
}

/**
 * Normalizes a relative target path. Absolute paths, drive letters and `..`
 * segments are rejected so a marker can never escape the working directory.
 */
export function normalizeTargetPath(raw: string): string | null {
  const value = String(raw ?? "").trim().replace(/\\/g, "/");
  if (value.length === 0 || value.length > MAX_PATH_LENGTH) return null;
  if (value.startsWith("/") || /^[a-zA-Z]:/.test(value)) return null;
  const parts = value.split("/").filter((part) => part.length > 0 && part !== ".");
  if (parts.length === 0 || parts.length > MAX_PATH_DEPTH) return null;
  const cleaned: string[] = [];
  for (const part of parts) {
    if (part === "..") return null;
    if (/[\u0000-\u001f<>:"|?*]/.test(part)) return null;
    cleaned.push(part);
  }
  return cleaned.join("/");
}
