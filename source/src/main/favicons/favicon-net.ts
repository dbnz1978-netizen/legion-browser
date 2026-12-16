import { net } from "electron";
import type { FaviconHtmlLoader } from "./favicon-resolver.js";

const FAVICON_PAGE_TIMEOUT_MS = 7000;
const MAX_FAVICON_HTML_BYTES = 2_000_000;
const MAX_FAVICON_HTML_CHARS = 512_000;

export function createFaviconHtmlLoader(
  userAgent: string
): FaviconHtmlLoader {
  return async (url) => {
    try {
      const response = await net.fetch(url, {
        headers: {
          "User-Agent": userAgent,
          Accept: "text/html,application/xhtml+xml"
        },
        signal: AbortSignal.timeout(FAVICON_PAGE_TIMEOUT_MS)
      });
      if (!response.ok) return null;
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType && !/html/i.test(contentType)) return null;
      const contentLength = Number(response.headers.get("content-length") ?? 0);
      if (
        Number.isFinite(contentLength) &&
        contentLength > MAX_FAVICON_HTML_BYTES
      ) {
        return null;
      }
      const html = await response.text();
      return html.slice(0, MAX_FAVICON_HTML_CHARS);
    } catch {
      return null;
    }
  };
}
