import { session, type Session } from "electron";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { configureSafeSessionPermissions } from "../security/permissions.js";
import {
  findOrphanProfileDirectories,
  tabProfileDirectoryName,
  tabProfilePartition
} from "./profile-names.js";

const MAX_REMOVE_RETRIES = 2;
const REMOVE_RETRY_DELAY_MS = 100;

export class TabProfileManager {
  private readonly prepared = new Set<string>();

  constructor(private readonly userDataPath: string) {}

  prepareSession(tabId: string): string {
    const partition = tabProfilePartition(tabId);
    if (!this.prepared.has(tabId)) {
      const profileSession = session.fromPartition(partition);
      configureSafeSessionPermissions(profileSession);
      this.prepared.add(tabId);
    }
    return partition;
  }

  async cleanupOrphanProfiles(
    referencedTabIds: Iterable<string>
  ): Promise<number> {
    const partitionsDirectory = this.partitionsDirectory();
    let entries;
    try {
      entries = await readdir(partitionsDirectory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn("Не удалось прочитать каталог профилей вкладок:", error);
      }
      return 0;
    }

    const orphanNames = findOrphanProfileDirectories(
      entries.map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory()
      })),
      referencedTabIds
    );
    let removed = 0;
    for (const name of orphanNames) {
      const directory = join(partitionsDirectory, name);
      try {
        await rm(directory, {
          recursive: true,
          force: true,
          maxRetries: MAX_REMOVE_RETRIES,
          retryDelay: REMOVE_RETRY_DELAY_MS
        });
        removed++;
      } catch (error) {
        console.warn(
          `Не удалось удалить осиротевший профиль вкладки ${name}:`,
          error
        );
      }
    }
    return removed;
  }

  async retireProfile(
    tabId: string,
    options: { wasOpen?: boolean } = {}
  ): Promise<void> {
    const directory = this.profileDirectory(tabId);
    const prepared = this.prepared.has(tabId);

    if (!options.wasOpen && !prepared) {
      await this.tryRemoveDirectory(directory);
      this.prepared.delete(tabId);
      return;
    }

    if (prepared || options.wasOpen) {
      try {
        const profileSession = session.fromPartition(tabProfilePartition(tabId));
        await clearProfileSession(profileSession);
      } catch (error) {
        console.warn("Не удалось очистить данные профиля вкладки:", error);
      }
    }

    await this.tryRemoveDirectory(directory);
    this.prepared.delete(tabId);
  }

  private async tryRemoveDirectory(directory: string): Promise<boolean> {
    try {
      await rm(directory, {
        recursive: true,
        force: true,
        maxRetries: MAX_REMOVE_RETRIES,
        retryDelay: REMOVE_RETRY_DELAY_MS
      });
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY") {
        console.warn(
          "Каталог профиля вкладки пока занят Chromium и будет удалён при следующем запуске:",
          directory
        );
      } else {
        console.warn("Не удалось удалить каталог профиля вкладки:", error);
      }
      return false;
    }
  }

  private profileDirectory(tabId: string): string {
    return join(this.partitionsDirectory(), tabProfileDirectoryName(tabId));
  }

  private partitionsDirectory(): string {
    return join(this.userDataPath, "Partitions");
  }
}

async function clearProfileSession(profileSession: Session): Promise<void> {
  const results = await Promise.allSettled([
    profileSession.clearData(),
    profileSession.clearCodeCaches({}),
    profileSession.clearAuthCache(),
    profileSession.clearHostResolverCache(),
    profileSession.closeAllConnections()
  ]);
  for (const result of results) {
    if (result.status === "rejected") {
      console.warn("Не удалось выполнить часть очистки профиля вкладки:", result.reason);
    }
  }
}
