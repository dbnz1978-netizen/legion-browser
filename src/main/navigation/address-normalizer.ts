export const HOME_URL = "https://yandex.ru";

const YANDEX_SEARCH_URL = "https://yandex.ru/search/?text=";

export function normalizeAddress(value: string): string {
  const input = value.trim();

  if (!input) return HOME_URL;

  // Explicit web URLs are accepted only for HTTP and HTTPS.
  if (/^https?:\/\//i.test(input)) {
    try {
      const url = new URL(input);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return url.toString();
      }
    } catch {
      // An invalid URL is treated as a search query below.
    }
  }

  // A dotted host or localhost is treated as an address even without a scheme.
  if (!/\s/.test(input)) {
    try {
      const url = new URL("https://" + input);
      if (url.hostname === "localhost" || url.hostname.includes(".")) {
        return url.toString();
      }
    } catch {
      // Continue with a Yandex search for text that is not a valid host.
    }
  }

  return YANDEX_SEARCH_URL + encodeURIComponent(input);
}
