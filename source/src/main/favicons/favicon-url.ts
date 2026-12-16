const MAX_HTTP_FAVICON_LENGTH = 4096;
const MAX_DATA_FAVICON_LENGTH = 250_000;

export function sanitizeFaviconUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;

  if (raw.slice(0, 5).toLowerCase() === "data:") {
    if (raw.length > MAX_DATA_FAVICON_LENGTH) return null;
    if (!/^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i.test(raw)) return null;
    return raw;
  }

  if (raw.length > MAX_HTTP_FAVICON_LENGTH) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

export function extractFaviconUrlFromHtml(
  html: string,
  pageUrl: string
): string | null {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return null;
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") return null;

  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of linkTags) {
    const rel = getAttribute(tag, "rel");
    if (!rel) continue;
    const tokens = rel.toLowerCase().split(/\s+/);
    if (!tokens.includes("icon")) continue;
    const href = getAttribute(tag, "href");
    if (!href) continue;
    const candidate = resolveFaviconHref(href, base);
    if (candidate) return candidate;
  }

  return sanitizeFaviconUrl(new URL("/favicon.ico", base).href);
}

function resolveFaviconHref(href: string, base: URL): string | null {
  try {
    return sanitizeFaviconUrl(new URL(href, base).href);
  } catch {
    return null;
  }
}

function getAttribute(tag: string, name: string): string | null {
  const pattern = new RegExp(
    "\\b" +
      name +
      "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'=<>`]+))",
    "i"
  );
  const match = pattern.exec(tag);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}
