import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { KnowledgeError, KnowledgeErrorCode } from "./knowledge-errors.js";
import {
  parseStoredProposal,
  parseStoredRecord,
  parseStoredRevision,
  serializeRecordFile
} from "./knowledge-schema.js";
import {
  EDITABLE_KNOWLEDGE_LAYERS,
  KNOWLEDGE_LAYERS,
  type EditableKnowledgeLayer,
  type KnowledgeIssue,
  type KnowledgeLayer,
  type KnowledgeLayerData,
  type KnowledgeProposal,
  type KnowledgeRecord,
  type KnowledgeRevision
} from "./knowledge-types.js";

const LAYER_DIRECTORY_NAMES: Record<EditableKnowledgeLayer, string> = {
  app_overrides: "app_overrides",
  user: "user",
  agent: "agent"
};

export interface KnowledgeStoreOptions {
  appBaseDir: string;
  dataDir: string;
  clock: () => Date;
}

function isMissingFileError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Возвращает отсортированные имена .json-файлов или null, если каталога нет. */
async function listJsonFiles(directory: string): Promise<string[] | null> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries
      .filter(
        (entry) =>
          entry.isFile() && entry.name.toLowerCase().endsWith(".json")
      )
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (isMissingFileError(error)) {
      return null;
    }
    throw error;
  }
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const text = await readFile(filePath, "utf8");
  return JSON.parse(text) as unknown;
}

async function writeJsonFileAtomic(
  filePath: string,
  value: unknown
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", "utf8");
    await rename(temporary, filePath);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

function fileIdFromName(name: string): string {
  return name.replace(/\.json$/i, "");
}

/**
 * appBaseDir может указывать как на каталог с записями app (например,
 * `source/skills/app`), так и на корень skills с подкаталогом `app/`
 * (например, `dist/skills`). Предпочитаем непустой `app/`, затем файлы
 * прямо в каталоге.
 */
async function resolveAppBaseDirectory(appBaseDir: string): Promise<string> {
  const nestedDirectory = join(appBaseDir, "app");
  const nestedFiles = await listJsonFiles(nestedDirectory);
  if (nestedFiles && nestedFiles.length > 0) {
    return nestedDirectory;
  }
  const directFiles = await listJsonFiles(appBaseDir);
  if (directFiles && directFiles.length > 0) {
    return appBaseDir;
  }
  if (nestedFiles !== null) {
    return nestedDirectory;
  }
  return appBaseDir;
}

/**
 * Файловое хранилище: одна запись — один JSON-файл. Держит в памяти
 * актуальные карты слоёв, предложений и ревизий; мутации сериализуются
 * сервисом, поэтому store не имеет собственной очереди.
 */
export class KnowledgeStore {
  readonly layers: KnowledgeLayerData = {
    app: new Map(),
    app_overrides: new Map(),
    user: new Map(),
    agent: new Map()
  };
  readonly proposals = new Map<string, KnowledgeProposal>();
  readonly revisions = new Map<string, KnowledgeRevision>();
  readonly loadIssues: KnowledgeIssue[] = [];
  private loaded = false;

  constructor(private readonly options: KnowledgeStoreOptions) {}

  async load(): Promise<void> {
    if (this.loaded) {
      return;
    }
    for (const layer of KNOWLEDGE_LAYERS) {
      this.layers[layer].clear();
    }
    this.proposals.clear();
    this.revisions.clear();
    this.loadIssues.length = 0;

    const now = this.options.clock();
    await mkdir(this.options.dataDir, { recursive: true });
    for (const layer of EDITABLE_KNOWLEDGE_LAYERS) {
      await mkdir(
        join(this.options.dataDir, LAYER_DIRECTORY_NAMES[layer]),
        { recursive: true }
      );
    }
    await mkdir(join(this.options.dataDir, "proposals"), { recursive: true });
    await mkdir(join(this.options.dataDir, "revisions"), { recursive: true });

    const appDirectory = await resolveAppBaseDirectory(
      this.options.appBaseDir
    );
    await this.loadLayer("app", appDirectory, false, now, true);
    for (const layer of EDITABLE_KNOWLEDGE_LAYERS) {
      await this.loadLayer(
        layer,
        join(this.options.dataDir, LAYER_DIRECTORY_NAMES[layer]),
        true,
        now,
        false
      );
    }
    await this.loadProposals();
    await this.loadRevisions();
    this.loaded = true;
  }

  private async loadLayer(
    layer: KnowledgeLayer,
    directory: string,
    rewriteMigrated: boolean,
    now: Date,
    warnIfMissing: boolean
  ): Promise<void> {
    const names = await listJsonFiles(directory);
    if (names === null) {
      if (warnIfMissing) {
        this.loadIssues.push({
          code: "app-base-missing",
          severity: "warning",
          message: `Каталог app base не найден: ${directory}`,
          layer,
          file: directory
        });
      }
      return;
    }
    for (const name of names) {
      const filePath = join(directory, name);
      let raw: unknown;
      try {
        raw = await readJsonFile(filePath);
      } catch (error) {
        this.loadIssues.push({
          code: "load-error",
          severity: "error",
          message: `Не удалось прочитать файл записи: ${errorText(error)}`,
          layer,
          file: filePath
        });
        continue;
      }
      const parsed = parseStoredRecord(raw, {
        fileId: fileIdFromName(name),
        layer,
        file: filePath,
        now
      });
      this.loadIssues.push(...parsed.issues);
      if (!parsed.record) {
        continue;
      }
      const existing = this.layers[layer].get(parsed.record.id);
      if (existing) {
        this.loadIssues.push({
          code: "duplicate-id",
          severity: "error",
          message: `Дубликат id «${parsed.record.id}» в слое ${layer}.`,
          recordId: parsed.record.id,
          layer,
          file: filePath
        });
        continue;
      }
      if (rewriteMigrated && parsed.migrated) {
        try {
          await writeJsonFileAtomic(filePath, serializeRecordFile(parsed.record));
        } catch (error) {
          this.loadIssues.push({
            code: "migration-write-error",
            severity: "warning",
            message: `Не удалось сохранить мигрированную запись: ${errorText(error)}`,
            recordId: parsed.record.id,
            layer,
            file: filePath
          });
        }
      }
      this.layers[layer].set(parsed.record.id, parsed.record);
    }
  }

  private async loadProposals(): Promise<void> {
    const directory = join(this.options.dataDir, "proposals");
    const names = (await listJsonFiles(directory)) ?? [];
    for (const name of names) {
      const filePath = join(directory, name);
      let raw: unknown;
      try {
        raw = await readJsonFile(filePath);
      } catch (error) {
        this.loadIssues.push({
          code: "load-error",
          severity: "error",
          message: `Не удалось прочитать файл предложения: ${errorText(error)}`,
          file: filePath
        });
        continue;
      }
      const proposal = parseStoredProposal(raw);
      if (!proposal) {
        this.loadIssues.push({
          code: "load-error",
          severity: "error",
          message: "Файл предложения имеет некорректную структуру.",
          file: filePath
        });
        continue;
      }
      if (name !== `${proposal.id}.json`) {
        this.loadIssues.push({
          code: "load-error",
          severity: "error",
          message: `id предложения «${proposal.id}» не совпадает с именем файла.`,
          recordId: proposal.recordId,
          layer: proposal.layer,
          file: filePath
        });
        continue;
      }
      this.proposals.set(proposal.id, proposal);
    }
  }

  private async loadRevisions(): Promise<void> {
    const directory = join(this.options.dataDir, "revisions");
    const names = (await listJsonFiles(directory)) ?? [];
    for (const name of names) {
      const filePath = join(directory, name);
      let raw: unknown;
      try {
        raw = await readJsonFile(filePath);
      } catch (error) {
        this.loadIssues.push({
          code: "load-error",
          severity: "error",
          message: `Не удалось прочитать файл ревизии: ${errorText(error)}`,
          file: filePath
        });
        continue;
      }
      const revision = parseStoredRevision(raw);
      if (!revision) {
        this.loadIssues.push({
          code: "load-error",
          severity: "error",
          message: "Файл ревизии имеет некорректную структуру.",
          file: filePath
        });
        continue;
      }
      if (name !== `${revision.id}.json`) {
        this.loadIssues.push({
          code: "load-error",
          severity: "error",
          message: `id ревизии «${revision.id}» не совпадает с именем файла.`,
          recordId: revision.recordId,
          layer: revision.layer,
          file: filePath
        });
        continue;
      }
      this.revisions.set(revision.id, revision);
    }
  }

  /**
   * Эффективный каталог: активное/архивное переопределение заменяет базовую
   * app-запись; proposed-переопределение базу не скрывает и возвращается
   * отдельной записью (чтобы управление видело черновик).
   */
  effectiveRecords(): KnowledgeRecord[] {
    const result: KnowledgeRecord[] = [];
    const usedOverrides = new Set<string>();
    for (const base of this.layers.app.values()) {
      const override = this.layers.app_overrides.get(base.id);
      if (!override) {
        result.push(base);
        continue;
      }
      usedOverrides.add(override.id);
      if (override.status === "proposed") {
        result.push(base, override);
      } else {
        result.push(override);
      }
    }
    for (const override of this.layers.app_overrides.values()) {
      if (!usedOverrides.has(override.id)) {
        result.push(override);
      }
    }
    for (const record of this.layers.user.values()) {
      result.push(record);
    }
    for (const record of this.layers.agent.values()) {
      result.push(record);
    }
    return result;
  }

  getRecord(layer: KnowledgeLayer, id: string): KnowledgeRecord | undefined {
    return this.layers[layer].get(id);
  }

  getProposal(id: string): KnowledgeProposal | undefined {
    return this.proposals.get(id);
  }

  getRevision(id: string): KnowledgeRevision | undefined {
    return this.revisions.get(id);
  }

  private requireEditableLayer(layer: KnowledgeLayer): EditableKnowledgeLayer {
    if (
      layer !== "app_overrides" &&
      layer !== "user" &&
      layer !== "agent"
    ) {
      throw new KnowledgeError(
        KnowledgeErrorCode.AppBaseReadOnly,
        "Слой app доступен только для чтения."
      );
    }
    return layer;
  }

  private layerFilePath(layer: EditableKnowledgeLayer, id: string): string {
    return join(
      this.options.dataDir,
      LAYER_DIRECTORY_NAMES[layer],
      `${id}.json`
    );
  }

  async saveRecord(record: KnowledgeRecord): Promise<void> {
    const layer = this.requireEditableLayer(record.layer);
    await writeJsonFileAtomic(
      this.layerFilePath(layer, record.id),
      serializeRecordFile(record)
    );
    this.layers[layer].set(record.id, record);
  }

  async deleteRecord(layer: KnowledgeLayer, id: string): Promise<void> {
    const editable = this.requireEditableLayer(layer);
    await rm(this.layerFilePath(editable, id), { force: true });
    this.layers[editable].delete(id);
  }

  async saveProposal(proposal: KnowledgeProposal): Promise<void> {
    await writeJsonFileAtomic(
      join(this.options.dataDir, "proposals", `${proposal.id}.json`),
      proposal
    );
    this.proposals.set(proposal.id, proposal);
  }

  async saveRevision(revision: KnowledgeRevision): Promise<void> {
    await writeJsonFileAtomic(
      join(this.options.dataDir, "revisions", `${revision.id}.json`),
      revision
    );
    this.revisions.set(revision.id, revision);
  }
}
