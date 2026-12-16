import {
  getSearchEngine,
  type SearchEngineId
} from "../../shared/search-engines.js";

const WEB_PROTOCOLS = new Set(["http:", "https:"]);

export function resolveNavigationInput(
  input: string,
  searchEngineId: SearchEngineId
): string | null {
  const value = input.trim();
  if (!value) return null;

  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (WEB_PROTOCOLS.has(url.protocol)) return url.href;
    } catch {
      return buildSearchUrl(value, searchEngineId);
    }
    return buildSearchUrl(value, searchEngineId);
  }

  if (!/\s/.test(value)) {
    try {
      const candidate = new URL("https://" + value);
      if (
        candidate.hostname === "localhost" ||
        candidate.hostname.includes(".")
      ) {
        return candidate.href;
      }
    } catch {
      // Invalid host names fall through to a search query.
    }
  }

  return buildSearchUrl(value, searchEngineId);
}

function buildSearchUrl(input: string, searchEngineId: SearchEngineId): string {
  return getSearchEngine(searchEngineId).searchUrl + encodeURIComponent(input);
}
