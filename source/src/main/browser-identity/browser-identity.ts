export interface BrandVersion {
  brand: string;
  version: string;
}

export interface BrowserIdentityMetadata {
  brands: BrandVersion[];
  fullVersionList: BrandVersion[];
  fullVersion: string;
  platform: string;
  platformVersion: string;
  architecture: string;
  model: string;
  mobile: boolean;
  bitness: string;
  wow64: boolean;
}

export interface NavigatorIdentitySnapshot {
  brands?: BrandVersion[];
  fullVersionList?: BrandVersion[];
  platform?: string;
  platformVersion?: string;
  architecture?: string;
  model?: string;
  mobile?: boolean;
  bitness?: string;
  wow64?: boolean;
}

export interface BrowserIdentityOptions {
  chromeVersion: string;
  locale?: string;
  countryCode?: string;
  acceptLanguage?: string;
  snapshot?: NavigatorIdentitySnapshot;
}

export interface BrowserIdentity {
  chromeVersion: string;
  userAgent: string;
  acceptLanguage: string;
  metadata: BrowserIdentityMetadata;
}

const DEFAULT_LOCALE = "en-US";
const GREASE_BRAND = { brand: "Not)A;Brand", version: "99" };

export function createChromeUserAgent(chromeVersion: string): string {
  const major = chromeMajor(chromeVersion);
  return (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    `(KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
  );
}

export function createAcceptLanguage(
  locale: string,
  countryCode?: string
): string {
  const normalizedLocale = normalizeLocale(locale) || DEFAULT_LOCALE;
  const language = normalizedLocale.split("-")[0];
  const region = normalizeRegion(countryCode);
  const primary = normalizedLocale.includes("-") || !region
    ? normalizedLocale
    : `${normalizedLocale}-${region}`;
  const candidates = [primary, language, "en-US", "en"];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result.join(",");
}

export function createBrowserIdentity(
  options: BrowserIdentityOptions
): BrowserIdentity {
  const chromeVersion = options.chromeVersion.trim();
  const major = chromeMajor(chromeVersion);
  const snapshot = options.snapshot;
  const actualBrands = sanitizeBrands(snapshot?.brands);
  const actualFullVersions = sanitizeBrands(snapshot?.fullVersionList);
  const grease =
    actualBrands.find((brand) => isGreaseBrand(brand.brand)) ?? GREASE_BRAND;
  const greaseFullVersion =
    actualFullVersions.find(
      (brand) => brand.brand.toLowerCase() === grease.brand.toLowerCase()
    )?.version ?? `${grease.version}.0.0.0`;
  const snapshotIsWindows =
    !snapshot?.platform || /^windows$/i.test(snapshot.platform.trim());
  const platformVersion = snapshotIsWindows
    ? nonEmptyString(snapshot?.platformVersion) ?? "10.0.0"
    : "10.0.0";
  const architecture = snapshotIsWindows
    ? nonEmptyString(snapshot?.architecture) ?? "x86"
    : "x86";
  const bitness = snapshotIsWindows
    ? nonEmptyString(snapshot?.bitness) ?? "64"
    : "64";
  const model = snapshotIsWindows
    ? nonEmptyString(snapshot?.model) ?? ""
    : "";
  const wow64 = snapshotIsWindows ? snapshot?.wow64 === true : false;

  return {
    chromeVersion,
    userAgent: createChromeUserAgent(chromeVersion),
    acceptLanguage:
      nonEmptyString(options.acceptLanguage) ??
      createAcceptLanguage(options.locale ?? DEFAULT_LOCALE, options.countryCode),
    metadata: {
      brands: [
        { brand: grease.brand, version: grease.version },
        { brand: "Google Chrome", version: major },
        { brand: "Chromium", version: major }
      ],
      fullVersionList: [
        { brand: grease.brand, version: greaseFullVersion },
        { brand: "Google Chrome", version: chromeVersion },
        { brand: "Chromium", version: chromeVersion }
      ],
      fullVersion: chromeVersion,
      platform: "Windows",
      platformVersion,
      architecture,
      model,
      mobile: false,
      bitness,
      wow64
    }
  };
}

function chromeMajor(chromeVersion: string): string {
  const match = /^(\d+)(?:\.\d+)*$/.exec(chromeVersion.trim());
  if (!match) {
    throw new TypeError("Некорректная версия Chromium.");
  }
  return match[1];
}

function sanitizeBrands(value: unknown): BrandVersion[] {
  if (!Array.isArray(value)) return [];
  const result: BrandVersion[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") continue;
    const brand = (candidate as { brand?: unknown }).brand;
    const version = (candidate as { version?: unknown }).version;
    if (typeof brand !== "string" || typeof version !== "string") continue;
    const cleanBrand = brand.trim();
    const cleanVersion = version.trim();
    if (!cleanBrand || !cleanVersion) continue;
    if (/electron/i.test(cleanBrand)) continue;
    result.push({ brand: cleanBrand, version: cleanVersion });
  }
  return result;
}

function isGreaseBrand(brand: string): boolean {
  return !/^(chromium|google chrome)$/i.test(brand);
}

function normalizeLocale(value: string): string {
  const normalized = value.trim().replace(/_/g, "-");
  if (!normalized) return "";
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(normalized)) {
    return "";
  }
  const [language, ...rest] = normalized.split("-");
  return [language.toLowerCase(), ...rest.map((part) => part.toUpperCase())].join("-");
}

function normalizeRegion(value: string | undefined): string {
  const region = value?.trim().toUpperCase() ?? "";
  return /^[A-Z]{2}$/.test(region) ? region : "";
}

function nonEmptyString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
