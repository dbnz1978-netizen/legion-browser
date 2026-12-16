import type {
  ChatSession,
  DeepSeekBalance,
  DeepSeekBalanceInfo
} from "./types.js";

export function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Не найден элемент #${id}.`);
  }
  return element as T;
}

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}

export type ActionIconName = "close" | "rename";

const ACTION_ICON_PATHS: Record<ActionIconName, string[]> = {
  close: ["M6 6l12 12M18 6 6 18"],
  rename: [
    "M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z",
    "M13.5 5.5l3 3"
  ]
};

export function createIcon(name: ActionIconName): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const data of ACTION_ICON_PATHS[name]) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", data);
    svg.appendChild(path);
  }
  return svg;
}

export function formatTokens(value: number): string {
  return new Intl.NumberFormat("ru-RU").format(value);
}

export function formatCount(
  value: number,
  one: string,
  few: string,
  many: string
): string {
  const abs = Math.abs(value);
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? one
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? few
        : many;
  return `${formatTokens(value)} ${word}`;
}

export function cacheHitPercent(hit: number, miss: number): number | null {
  const total = hit + miss;
  if (total <= 0) return null;
  return (hit / total) * 100;
}

export function formatPercent(value: number): string {
  return `${new Intl.NumberFormat("ru-RU", {
    maximumFractionDigits: 1
  }).format(value)}%`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function formatSessionDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit"
  }).format(date);
}

export function sessionTokens(session: ChatSession): number {
  return session.messages.reduce(
    (sum, message) => sum + (message.usage?.totalTokens ?? 0),
    0
  );
}

export function formatBalanceSummary(balance: DeepSeekBalance | null): string {
  if (!balance) return "—";
  if (!balance.infos.length) return "—";
  return balance.infos
    .map((info) => `${currencySymbol(info.currency)}${info.totalBalance}`)
    .join(" · ");
}

export function formatBalanceInfo(info: DeepSeekBalanceInfo): string {
  const symbol = currencySymbol(info.currency);
  const parts = [`${symbol}${info.totalBalance} ${info.currency}`];
  if (info.grantedBalance) parts.push(`бонус: ${symbol}${info.grantedBalance}`);
  if (info.toppedUpBalance) parts.push(`пополнено: ${symbol}${info.toppedUpBalance}`);
  return parts.join(" · ");
}

export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return "Неизвестная ошибка.";
  return error.message || "Неизвестная ошибка.";
}

function currencySymbol(currency: string): string {
  if (currency === "CNY") return "¥";
  if (currency === "USD") return "$";
  return `${currency} `;
}
