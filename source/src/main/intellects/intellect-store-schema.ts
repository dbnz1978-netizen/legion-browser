export interface RegistryRecord {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface RegistryFile {
  version: 1;
  intellects: RegistryRecord[];
}

export const MAX_STATE_BYTES = 50 * 1024 * 1024;

export function normalizeName(value: string): string {
  const name = value.trim();
  if (!name || name.length > 100) {
    throw new Error("Название должно быть от 1 до 100 символов.");
  }
  return name;
}

export function normalizeDescription(value: string): string {
  const description = value.trim();
  if (description.length > 1000) {
    throw new Error("Описание не должно превышать 1000 символов.");
  }
  return description;
}

export function isRegistryFile(value: unknown): value is RegistryFile {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { version?: unknown }).version === 1 &&
    Array.isArray((value as { intellects?: unknown }).intellects)
  );
}

export function isRegistryRecord(value: unknown): value is RegistryRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string" &&
    typeof (value as { name?: unknown }).name === "string" &&
    typeof (value as { description?: unknown }).description === "string" &&
    typeof (value as { createdAt?: unknown }).createdAt === "string" &&
    typeof (value as { updatedAt?: unknown }).updatedAt === "string"
  );
}

export function isMissingFileError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
