export class SiteDelegationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SiteDelegationError";
    this.code = code;
  }
}

export interface SiteProfileSend {
  type: "click" | "enter";
  key?: string;
  selectors?: string[];
}

export interface SiteProfile {
  schemaVersion: 1;
  kind: "site-profile";
  id: string;
  title: string;
  domains: string[];
  input: {
    selectors: string[];
  };
  send: SiteProfileSend;
  answer: {
    selectors: string[];
    contentSelector?: string;
  };
  generating?: {
    selectors: string[];
  };
  timeoutMs?: number;
  pollMs?: number;
  stableMs?: number;
}

export interface SiteProfileSummary {
  id: string;
  title: string;
  domains: string[];
  hasSkill: boolean;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      `${label}: ожидается JSON-объект.`
    );
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      `${label}: ожидается непустая строка.`
    );
  }
  return value.trim();
}

function selectorList(value: unknown, label: string): string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((item) => typeof item !== "string" || item.trim().length === 0)
  ) {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      `${label}: ожидается непустой список селекторов.`
    );
  }
  return [...new Set(value.map((item) => String(item).trim()))];
}

function optionalPositiveNumber(
  value: unknown,
  label: string
): number | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      `${label}: ожидается положительное число.`
    );
  }
  return Math.floor(value);
}

export function parseSiteProfileContent(
  content: string,
  sourceId: string
): SiteProfile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      `Профиль ${sourceId}: content не является JSON.`
    );
  }
  const value = record(parsed, `Профиль ${sourceId}`);
  if (value.schemaVersion !== 1) {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      `Профиль ${sourceId}: поддерживается schemaVersion 1.`
    );
  }
  if (value.kind !== "site-profile") {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      `Профиль ${sourceId}: kind должен быть site-profile.`
    );
  }
  const id = text(value.id, "id");
  const title = text(value.title, "title");
  if (!Array.isArray(value.domains) || value.domains.length === 0) {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      "domains: ожидается непустой список доменов."
    );
  }
  const domains = [
    ...new Set(
      value.domains.map((item) => text(item, "domains[]").toLowerCase())
    )
  ];
  const input = record(value.input, "input");
  const send = record(value.send, "send");
  const sendType = send.type;
  if (sendType !== "enter" && sendType !== "click") {
    throw new SiteDelegationError(
      "SITE_PROFILE_INVALID",
      "send.type: ожидается enter или click."
    );
  }
  const sendProfile: SiteProfileSend =
    sendType === "enter"
      ? {
          type: "enter",
          ...(send.key !== undefined ? { key: text(send.key, "send.key") } : {})
        }
      : {
          type: "click",
          selectors: selectorList(send.selectors, "send.selectors")
        };
  const answer = record(value.answer, "answer");
  const generating =
    value.generating === undefined
      ? undefined
      : record(value.generating, "generating");
  return {
    schemaVersion: 1,
    kind: "site-profile",
    id,
    title,
    domains,
    input: { selectors: selectorList(input.selectors, "input.selectors") },
    send: sendProfile,
    answer: {
      selectors: selectorList(answer.selectors, "answer.selectors"),
      ...(answer.contentSelector !== undefined
        ? { contentSelector: text(answer.contentSelector, "answer.contentSelector") }
        : {})
    },
    ...(generating
      ? {
          generating: {
            selectors: selectorList(generating.selectors, "generating.selectors")
          }
        }
      : {}),
    ...(optionalPositiveNumber(value.timeoutMs, "timeoutMs") !== undefined
      ? { timeoutMs: optionalPositiveNumber(value.timeoutMs, "timeoutMs") }
      : {}),
    ...(optionalPositiveNumber(value.pollMs, "pollMs") !== undefined
      ? { pollMs: optionalPositiveNumber(value.pollMs, "pollMs") }
      : {}),
    ...(optionalPositiveNumber(value.stableMs, "stableMs") !== undefined
      ? { stableMs: optionalPositiveNumber(value.stableMs, "stableMs") }
      : {})
  };
}
