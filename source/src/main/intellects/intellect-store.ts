import { randomUUID } from "node:crypto";
import { existsSync, type Dirent } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  MODULE_BRIDGE_VERSION,
  type ModuleContext
} from "../../shared/module-host-api.js";
import type {
  IntellectSummary,
  IntellectUpdate
} from "../../shared/intellects-api.js";
import { readJsonFile, writeJsonFile } from "./atomic-json-file.js";
import {
  isMissingFileError,
  isRegistryFile,
  isRegistryRecord,
  MAX_STATE_BYTES,
  normalizeDescription,
  normalizeName,
  type RegistryFile,
  type RegistryRecord
} from "./intellect-store-schema.js";
import {
  validateModuleManifest,
  type ModuleManifest
} from "./module-manifest.js";
import { IntellectSecretStore } from "./secret-store.js";
import { WriteQueue } from "./write-queue.js";

export class IntellectStore {
  private readonly queue = new WriteQueue();
  private readonly changeListeners = new Set<() => void>();
  private records: RegistryRecord[] = [];

  constructor(
    private readonly rootDirectory: string,
    private readonly secrets: IntellectSecretStore
  ) {}

  async initialize(): Promise<void> {
    await mkdir(this.rootDirectory, { recursive: true });
    await this.secrets.load();
    try {
      const parsed = await readJsonFile(join(this.rootDirectory, "registry.json"));
      if (isRegistryFile(parsed)) {
        this.records = parsed.intellects
          .filter(isRegistryRecord)
          .map((record) => ({ ...record }));
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        console.warn("Не удалось прочитать реестр интеллектов:", error);
      }
    }
  }

  onChanged(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  async list(): Promise<IntellectSummary[]> {
    await this.queue.idle();
    return Promise.all(this.records.map((record) => this.summarize(record)));
  }

  async installModule(
    manifest: ModuleManifest,
    extractedDirectory: string
  ): Promise<IntellectSummary> {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const record: RegistryRecord = {
      id,
      name: manifest.name,
      description: manifest.description,
      createdAt,
      updatedAt: createdAt
    };
    const instanceDirectory = this.instanceDirectory(id);
    const moduleDirectory = join(instanceDirectory, "module");

    await this.queue.run(async () => {
      await mkdir(instanceDirectory, { recursive: true });
      await cp(extractedDirectory, moduleDirectory, { recursive: true });
      await rm(extractedDirectory, { recursive: true, force: true });
      this.records.push(record);
      await this.writeRegistry();
    });
    this.notifyChanged();
    return this.summarize(record);
  }

  async update(id: string, patch: IntellectUpdate): Promise<IntellectSummary> {
    const record = this.findRecord(id);
    const name = patch.name === undefined ? record.name : normalizeName(patch.name);
    const description =
      patch.description === undefined
        ? record.description
        : normalizeDescription(patch.description);

    if (patch.key !== undefined) {
      await this.secrets.set(id, patch.key);
    }
    await this.queue.run(async () => {
      record.name = name;
      record.description = description;
      record.updatedAt = new Date().toISOString();
      await this.writeRegistry();
    });
    this.notifyChanged();
    return this.summarize(record);
  }

  async remove(id: string): Promise<void> {
    this.findRecord(id);
    await this.queue.run(async () => {
      this.records = this.records.filter((record) => record.id !== id);
      await this.writeRegistry();
      await this.secrets.remove(id);
      await rm(this.instanceDirectory(id), { recursive: true, force: true });
    });
    this.notifyChanged();
  }

  async getContext(id: string): Promise<ModuleContext> {
    const record = this.findRecord(id);
    const manifest = await this.readManifest(id);
    const keyStatus = this.secrets.getStatus(id);
    return {
      bridgeVersion: MODULE_BRIDGE_VERSION,
      instance: {
        id: record.id,
        name: record.name,
        description: record.description,
        hasKey: keyStatus.hasKey,
        keyHint: keyStatus.hint
      },
      module: {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        provider: manifest.provider,
        settingsLabel: manifest.settingsLabel,
        apiBaseUrl: manifest.apiBaseUrl,
        allowedHosts: manifest.allowedHosts
      }
    };
  }

  async getManifest(id: string): Promise<ModuleManifest> {
    this.findRecord(id);
    return this.readManifest(id);
  }

  async getEntryPath(id: string): Promise<string> {
    const manifest = await this.getManifest(id);
    const moduleDirectory = join(this.instanceDirectory(id), "module");
    const entry = resolve(moduleDirectory, ...manifest.entry.split("/"));
    const root = resolve(moduleDirectory);
    const pathFromRoot = relative(root, entry);
    if (pathFromRoot.startsWith("..") || pathFromRoot.includes(`..${sep}`)) {
      throw new Error("Точка входа модуля выходит за пределы установленного пакета.");
    }
    return entry;
  }

  getModuleDirectory(id: string): string {
    this.findRecord(id);
    return join(this.instanceDirectory(id), "module");
  }

  async getKey(id: string): Promise<string> {
    this.findRecord(id);
    return this.secrets.get(id);
  }

  getKeyStatus(id: string): { hasKey: boolean; hint: string } {
    this.findRecord(id);
    return this.secrets.getStatus(id);
  }

  async setKey(id: string, key: string): Promise<{ hasKey: boolean; hint: string }> {
    this.findRecord(id);
    const status = await this.secrets.set(id, key);
    this.notifyChanged();
    return status;
  }

  /**
   * Updates installed copies of modules shipped with this build. The package
   * directory and the user's tabs/state remain intact; only the module files
   * are replaced when the bundled version is newer.
   */
  async upgradeBundledModules(bundleRoot: string): Promise<string[]> {
    const upgraded: string[] = [];
    let entries: Dirent[];
    try {
      entries = await readdir(bundleRoot, { withFileTypes: true });
    } catch {
      return upgraded;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sourceDir = join(bundleRoot, entry.name);
      let bundled: ModuleManifest;
      try {
        bundled = validateModuleManifest(
          JSON.parse(await readFile(join(sourceDir, "module.json"), "utf8"))
        );
      } catch {
        continue;
      }
      for (const record of [...this.records]) {
        let current: ModuleManifest;
        try {
          current = await this.readManifest(record.id);
        } catch {
          continue;
        }
        if (
          current.id !== bundled.id ||
          compareVersions(bundled.version, current.version) <= 0
        ) {
          continue;
        }
        await this.queue.run(() =>
          copyDirectoryContents(
            sourceDir,
            this.getModuleDirectory(record.id)
          )
        );
        upgraded.push(record.id);
      }
    }
    return upgraded;
  }

  async getState(id: string, scopeKey?: string): Promise<unknown> {
    this.findRecord(id);
    await this.queue.idle();
    const path = scopeKey ? this.statePath(id, scopeKey) : this.statePath(id);
    try {
      return await readJsonFile(path);
    } catch (error) {
      if (!isMissingFileError(error)) {
        console.warn("Не удалось прочитать состояние интеллекта:", error);
        return null;
      }
      if (!scopeKey) return null;
      return this.claimLegacyState(id, scopeKey);
    }
  }

  async setState(id: string, state: unknown, scopeKey?: string): Promise<void> {
    this.findRecord(id);
    let serialized: string;
    try {
      serialized = JSON.stringify(state ?? null);
    } catch {
      throw new Error("Состояние модуля должно быть JSON-сериализуемым.");
    }
    if (Buffer.byteLength(serialized, "utf8") > MAX_STATE_BYTES) {
      throw new Error("Состояние модуля слишком большое.");
    }
    await this.queue.run(() =>
      writeJsonFile(
        this.statePath(id, scopeKey),
        JSON.parse(serialized)
      )
    );
  }

  async removeState(id: string, scopeKey: string): Promise<void> {
    this.findRecord(id);
    const path = this.statePath(id, scopeKey);
    await this.queue.run(() =>
      rm(path, { force: true })
    );
  }

  async cleanupStateScopes(validScopes: Set<string>): Promise<void> {
    for (const record of this.records) {
      const directory = join(this.instanceDirectory(record.id), "states");
      let entries: string[];
      try {
        entries = await readdir(directory);
      } catch (error) {
        if (!isMissingFileError(error)) {
          console.warn("Не удалось прочитать состояния интеллекта:", error);
        }
        continue;
      }
      await this.queue.run(async () => {
        for (const entry of entries) {
          if (!entry.endsWith(".json")) continue;
          if (validScopes.has(entry.slice(0, -5))) continue;
          try {
            await rm(join(directory, entry), { force: true });
          } catch (error) {
            console.warn("Не удалось удалить состояние вкладки:", error);
          }
        }
      });
    }
  }

  async createImportDirectory(): Promise<string> {
    const directory = join(this.rootDirectory, ".incoming", randomUUID());
    await mkdir(directory, { recursive: true });
    return directory;
  }

  private findRecord(id: string): RegistryRecord {
    const record = this.records.find((item) => item.id === id);
    if (!record) throw new Error("Интеллект не найден.");
    return record;
  }

  private async readManifest(id: string): Promise<ModuleManifest> {
    const raw = JSON.parse(
      await readFile(join(this.getModuleDirectory(id), "module.json"), "utf8")
    );
    return validateModuleManifest(raw);
  }

  /**
   * The old single-instance state is migrated exactly once. Later tab-scoped
   * instances start empty and cannot duplicate sessions (and DeepSeek file
   * references) into another tab.
   */
  private async claimLegacyState(id: string, scopeKey: string): Promise<unknown> {
    return this.queue.run(async () => {
      const target = this.statePath(id, scopeKey);
      if (existsSync(target)) {
        try {
          return await readJsonFile(target);
        } catch (error) {
          if (!isMissingFileError(error)) {
            console.warn("Не удалось прочитать состояние вкладки:", error);
          }
          return null;
        }
      }
      const marker = join(this.instanceDirectory(id), "legacy-state-migrated.json");
      if (existsSync(marker)) return null;
      try {
        const legacy = await readJsonFile(this.statePath(id));
        await writeJsonFile(target, legacy);
        await writeJsonFile(marker, {
          scopeKey,
          migratedAt: new Date().toISOString()
        });
        return legacy;
      } catch (error) {
        if (!isMissingFileError(error)) {
          console.warn("Не удалось перенести старое состояние интеллекта:", error);
        }
        return null;
      }
    });
  }

  private async summarize(record: RegistryRecord): Promise<IntellectSummary> {
    let manifest: ModuleManifest | null = null;
    try {
      manifest = await this.readManifest(record.id);
    } catch (error) {
      console.warn("Не удалось прочитать manifest интеллекта:", error);
    }
    const keyStatus = this.secrets.getStatus(record.id);
    const iconUrl = manifest
      ? await this.readIconDataUrl(record.id, manifest)
      : "";
    return {
      id: record.id,
      name: record.name,
      description: record.description,
      moduleId: manifest?.id ?? "",
      moduleName: manifest?.name ?? "Повреждённый модуль",
      moduleVersion: manifest?.version ?? "",
      provider: manifest?.provider ?? "",
      settingsLabel: manifest?.settingsLabel ?? "",
      iconUrl,
      hasKey: keyStatus.hasKey,
      keyHint: keyStatus.hint,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    };
  }

  private async writeRegistry(): Promise<void> {
    await writeJsonFile(join(this.rootDirectory, "registry.json"), {
      version: 1,
      intellects: this.records
    } satisfies RegistryFile);
  }

  private async readIconDataUrl(
    id: string,
    manifest: ModuleManifest
  ): Promise<string> {
    if (!manifest.icon) return "";
    try {
      const moduleDirectory = this.getModuleDirectory(id);
      const iconPath = resolve(moduleDirectory, ...manifest.icon.split("/"));
      const relativePath = relative(resolve(moduleDirectory), iconPath);
      if (relativePath.startsWith("..") || relativePath.includes(`..${sep}`)) {
        return "";
      }
      const data = await readFile(iconPath);
      if (data.length > 256 * 1024) return "";
      return `data:image/svg+xml;base64,${data.toString("base64")}`;
    } catch (error) {
      if (!isMissingFileError(error)) {
        console.warn("Не удалось прочитать иконку интеллекта:", error);
      }
      return "";
    }
  }

  private instanceDirectory(id: string): string {
    return join(this.rootDirectory, id);
  }

  private statePath(id: string, scopeKey?: string): string {
    if (!scopeKey) return join(this.instanceDirectory(id), "state.json");
    const safeKey = scopeKey.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 160);
    return join(this.instanceDirectory(id), "states", `${safeKey}.json`);
  }

  private notifyChanged(): void {
    for (const listener of this.changeListeners) listener();
  }
}

function compareVersions(left: string, right: string): number {
  const a = left.split(/[^\d]+/).filter(Boolean).map(Number);
  const b = right.split(/[^\d]+/).filter(Boolean).map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const l = a[index] ?? 0;
    const r = b[index] ?? 0;
    if (l !== r) return l > r ? 1 : -1;
  }
  return 0;
}

async function copyDirectoryContents(
  sourceDirectory: string,
  targetDirectory: string
): Promise<void> {
  await mkdir(targetDirectory, { recursive: true });
  const entries = await readdir(sourceDirectory, { withFileTypes: true });
  for (const entry of entries) {
    const source = join(sourceDirectory, entry.name);
    const target = join(targetDirectory, entry.name);
    if (entry.isDirectory()) {
      await copyDirectoryContents(source, target);
      continue;
    }
    if (!entry.isFile()) continue;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(source));
  }
}
