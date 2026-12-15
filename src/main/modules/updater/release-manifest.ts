export interface ReleaseAssetReference {
  name: string;
  size: number;
  browserDownloadUrl: string;
}

export interface ValidatedUpdateManifest {
  schemaVersion: 1;
  product: "LEGION";
  version: string;
  tag: string;
  platform: "win32";
  architecture: "x64";
  publishedAt: string;
  package: {
    name: string;
    size: number;
    sha256: string;
    url: string;
  };
}

const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (a[0] !== b[0]) return a[0] > b[0] ? 1 : -1;
  if (a[1] !== b[1]) return a[1] > b[1] ? 1 : -1;
  if (a[2] !== b[2]) return a[2] > b[2] ? 1 : -1;
  if (a[3] === b[3]) return 0;
  if (a[3] === null) return 1;
  if (b[3] === null) return -1;
  return a[3].localeCompare(b[3], undefined, { numeric: true });
}

export function validateUpdateManifest(
  input: unknown,
  releaseTag: string,
  asset: ReleaseAssetReference
): ValidatedUpdateManifest {
  if (!input || typeof input !== "object") {
    throw new Error("Манифест обновления отсутствует или имеет неверный формат.");
  }

  const value = input as Record<string, unknown>;
  const version = typeof value.version === "string" ? value.version : "";
  const tag = typeof value.tag === "string" ? value.tag : "";
  const files = Array.isArray(value.files) ? value.files : [];

  if (
    value.schemaVersion !== 1 ||
    value.product !== "LEGION" ||
    value.platform !== "win32" ||
    value.architecture !== "x64" ||
    tag !== releaseTag ||
    !VERSION_PATTERN.test("v" + version) ||
    version !== releaseTag.replace(/^v/, "") ||
    typeof value.publishedAt !== "string" ||
    !Number.isFinite(Date.parse(value.publishedAt))
  ) {
    throw new Error("Манифест не соответствует версии или платформе LEGION.");
  }

  const packages = files.filter((entry): entry is Record<string, unknown> =>
    Boolean(entry) && typeof entry === "object" &&
    typeof (entry as Record<string, unknown>).name === "string" &&
    String((entry as Record<string, unknown>).name).toLowerCase().endsWith(".zip")
  );
  if (packages.length !== 1) {
    throw new Error("Манифест должен содержать ровно один ZIP-пакет Windows.");
  }

  const item = packages[0];
  const name = typeof item.name === "string" ? item.name : "";
  const size = item.size;
  const sha256 = typeof item.sha256 === "string" ? item.sha256.toLowerCase() : "";
  const url = typeof item.url === "string" ? item.url : "";

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error("Ссылка на ZIP-пакет в манифесте некорректна.");
  }

  if (
    name !== asset.name ||
    size !== asset.size ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    url !== asset.browserDownloadUrl ||
    parsedUrl.protocol !== "https:" ||
    parsedUrl.hostname !== "github.com" ||
    !parsedUrl.pathname.includes("/releases/download/" + releaseTag + "/")
  ) {
    throw new Error("Данные ZIP-пакета в манифесте не совпадают с GitHub Release.");
  }

  return {
    schemaVersion: 1,
    product: "LEGION",
    version,
    tag,
    platform: "win32",
    architecture: "x64",
    publishedAt: value.publishedAt,
    package: { name, size: size as number, sha256, url }
  };
}

function parseVersion(value: string): [number, number, number, string | null] {
  const match = VERSION_PATTERN.exec(value);
  if (!match) throw new Error("Некорректный номер версии: " + value);
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    match[4] ?? null
  ];
}
