import type { Session } from "electron";
import { sanitizeFaviconUrl } from "./favicon-url.js";

const FAVICON_TIMEOUT_MS = 4000;
const MAX_FAVICON_BYTES = 180_000;

/**
 * Загружает favicon той же сессией, что и вкладка (с её cookies и прокси),
 * и возвращает data URL. Это нужно для сайтов, которые не отдают иконку
 * общей сессии интерфейса.
 */
export async function fetchFaviconAsDataUrl(
  session: Session,
  faviconUrl: string,
  pageUrl: string
): Promise<string | null> {
  const sanitized = sanitizeFaviconUrl(faviconUrl);
  if (!sanitized) return null;
  if (sanitized.slice(0, 5).toLowerCase() === "data:") return sanitized;

  try {
    const response = await session.fetch(sanitized, {
      credentials: "include",
      headers: {
        Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        Referer: pageUrl
      },
      signal: AbortSignal.timeout(FAVICON_TIMEOUT_MS)
    });
    if (!response.ok) return null;
    const contentType =
      (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!contentType.startsWith("image/")) return null;
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_FAVICON_BYTES) {
      return null;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_FAVICON_BYTES) return null;
    const dataUrl = `data:${contentType};base64,${bytes.toString("base64")}`;
    return sanitizeFaviconUrl(dataUrl) === dataUrl ? dataUrl : null;
  } catch {
    return null;
  }
}
