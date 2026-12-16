import { existsSync, type Dirent } from "node:fs";
import { copyFile, mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  parseSiteProfileContent,
  SiteDelegationError,
  type SiteProfile,
  type SiteProfileSummary
} from "./site-profile.js";

const MAX_SITE_SKILL_CHARS = 20_000;
const CACHE_TTL_MS = 1_500;

function domainsOverlap(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

export interface LoadedSite {
  folder: string;
  profile: SiteProfile;
  hasSkill: boolean;
}

export interface SiteSkillResult {
  profileId: string;
  skill: string;
  truncated: boolean;
}

export class SiteRegistry {
  private readonly dataRoot: string;
  private readonly templatesRoot?: string;
  private initialized = false;
  private cache: LoadedSite[] | null = null;
  private cacheAt = 0;

  constructor(options: { dataRoot: string; templatesRoot?: string }) {
    this.dataRoot = options.dataRoot;
    this.templatesRoot = options.templatesRoot;
  }

  get sitesDir(): string {
    return join(this.dataRoot, "sites");
  }

  async loadProfiles(force = false): Promise<LoadedSite[]> {
    await this.ensureInitialized();
    if (
      !force &&
      this.cache &&
      Date.now() - this.cacheAt < CACHE_TTL_MS
    ) {
      return this.cache;
    }
    const loaded: LoadedSite[] = [];
    const seenIds = new Set<string>();
    const seenDomains = new Map<string, string>();
    let entries: Dirent[] = [];
    try {
      entries = await readdir(this.sitesDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const folder = entry.name;
      const profilePath = join(this.sitesDir, folder, "profile.json");
      if (!existsSync(profilePath)) continue;
      try {
        const content = await readFile(profilePath, "utf8");
        const profile = parseSiteProfileContent(content, folder);
        const normalizedId = profile.id.toLowerCase();
        if (seenIds.has(normalizedId)) {
          console.warn(
            `[site] профиль ${folder} пропущен: id ${profile.id} уже занят.`
          );
          continue;
        }
        const conflictingDomain = profile.domains.find((domain) =>
          [...seenDomains.keys()].some((existing) =>
            domainsOverlap(domain, existing)
          )
        );
        if (conflictingDomain) {
          console.warn(
            `[site] профиль ${folder} пропущен: домен ${conflictingDomain} пересекается с другим профилем.`
          );
          continue;
        }
        seenIds.add(normalizedId);
        for (const domain of profile.domains) {
          seenDomains.set(domain, profile.id);
        }
        loaded.push({
          folder,
          profile,
          hasSkill: existsSync(join(this.sitesDir, folder, "skill.md"))
        });
      } catch (error) {
        console.warn(
          `[site] профиль ${folder} пропущен: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
    loaded.sort((a, b) => a.profile.id.localeCompare(b.profile.id));
    this.cache = loaded;
    this.cacheAt = Date.now();
    return loaded;
  }

  async listProfiles(): Promise<SiteProfileSummary[]> {
    const profiles = await this.loadProfiles(true);
    return profiles.map(({ profile, hasSkill }) => ({
      id: profile.id,
      title: profile.title,
      domains: profile.domains,
      hasSkill
    }));
  }

  async skill(profileKey: string): Promise<SiteSkillResult> {
    const profiles = await this.loadProfiles(true);
    const key = profileKey.trim().toLowerCase();
    const entry = profiles.find(
      ({ profile, folder }) =>
        profile.id.toLowerCase() === key || folder.toLowerCase() === key
    );
    if (!entry) {
      throw new SiteDelegationError(
        "SITE_PROFILE_NOT_FOUND",
        `Профиль «${profileKey}» не найден.`
      );
    }
    const path = join(this.sitesDir, entry.folder, "skill.md");
    if (!existsSync(path)) {
      return { profileId: entry.profile.id, skill: "", truncated: false };
    }
    const content = (await readFile(path, "utf8")).replace(/^\uFEFF/, "");
    const truncated = content.length > MAX_SITE_SKILL_CHARS;
    return {
      profileId: entry.profile.id,
      skill: truncated ? content.slice(0, MAX_SITE_SKILL_CHARS) : content,
      truncated
    };
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    await mkdir(this.sitesDir, { recursive: true });
    await this.seedTemplates();
    this.initialized = true;
  }

  private async seedTemplates(): Promise<void> {
    if (!this.templatesRoot || !existsSync(this.templatesRoot)) return;
    let entries: Dirent[] = [];
    try {
      entries = await readdir(this.templatesRoot, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sourceDir = join(this.templatesRoot, entry.name);
      const targetDir = join(this.sitesDir, entry.name);
      await mkdir(targetDir, { recursive: true });
      for (const name of ["profile.json", "skill.md"]) {
        const source = join(sourceDir, name);
        const target = join(targetDir, name);
        if (existsSync(source) && !existsSync(target)) {
          await copyFile(source, target);
        }
      }
    }
  }
}
