/**
 * Minimal logger of the sandbox module.
 *
 * The sandbox is self-contained: it does not import the application logger or
 * any other module of the old app. Logging must never break the job pipeline,
 * so every call is wrapped and a custom sink can be installed by the host.
 */
export interface SandboxLogger {
  info(message: string, details?: unknown): void;
  warn(message: string, details?: unknown): void;
  error(message: string, details?: unknown): void;
}

let sink: SandboxLogger | null = null;

function write(level: "info" | "warn" | "error", message: string, details?: unknown): void {
  const line = "[sandbox] " + message;
  try {
    if (details === undefined) console[level](line);
    else console[level](line, details);
  } catch {
    // Logging must never break the pipeline.
  }
}

/** Replaces the console sink (useful for the host app and for tests). */
export function setSandboxLogger(next: SandboxLogger | null): void {
  sink = next;
}

export const logger: SandboxLogger = {
  info: (message, details) => {
    if (sink) sink.info(message, details);
    else write("info", message, details);
  },
  warn: (message, details) => {
    if (sink) sink.warn(message, details);
    else write("warn", message, details);
  },
  error: (message, details) => {
    if (sink) sink.error(message, details);
    else write("error", message, details);
  }
};
