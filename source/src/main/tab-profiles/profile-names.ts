export const TAB_PROFILE_PREFIX = "legion-tab-";

export function tabProfileDirectoryName(tabId: string): string {
  return `${TAB_PROFILE_PREFIX}${encodeURIComponent(tabId)}`;
}

export function tabProfilePartition(tabId: string): string {
  return `persist:${tabProfileDirectoryName(tabId)}`;
}

export function findOrphanProfileDirectories(
  entries: ReadonlyArray<{ name: string; isDirectory: boolean }>,
  referencedTabIds: Iterable<string>
): string[] {
  const referenced = new Set(
    Array.from(referencedTabIds, (tabId) => tabProfileDirectoryName(tabId))
  );
  return entries
    .filter(
      (entry) =>
        entry.isDirectory &&
        entry.name.startsWith(TAB_PROFILE_PREFIX) &&
        !referenced.has(entry.name)
    )
    .map((entry) => entry.name);
}
