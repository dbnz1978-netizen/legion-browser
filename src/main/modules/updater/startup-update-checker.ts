import { compareVersions } from "./release-manifest.js";
import type { GitHubApiClient, GitHubRelease } from "./github-api-client.js";
import type { GitHubPatStore } from "./update-key-store.js";

export type StartupUpdateCheckResult =
  | { status: "no-key"; currentVersion: string }
  | { status: "no-release"; currentVersion: string }
  | { status: "up-to-date"; currentVersion: string; latestVersion: string }
  | { status: "update-available"; currentVersion: string; latestVersion: string; release: GitHubRelease };

export async function checkForStartupUpdate(
  currentVersion: string,
  patStore: Pick<GitHubPatStore, "getPat">,
  githubApi: Pick<GitHubApiClient, "validatePat" | "getLatestStableRelease">
): Promise<StartupUpdateCheckResult> {
  const pat = await patStore.getPat();
  if (!pat) return { status: "no-key", currentVersion };

  await githubApi.validatePat(pat);
  const release = await githubApi.getLatestStableRelease(pat);
  if (!release) return { status: "no-release", currentVersion };

  const latestVersion = release.tag_name.replace(/^v/, "");
  if (compareVersions(latestVersion, currentVersion) <= 0) {
    return { status: "up-to-date", currentVersion, latestVersion };
  }

  return {
    status: "update-available",
    currentVersion,
    latestVersion,
    release
  };
}
