import type { SavedTab } from "../../shared/saved-tabs-api.js";
import type { SavedTabsStore } from "../saved-tabs/saved-tabs-store.js";
import { extractFaviconUrlFromHtml } from "./favicon-url.js";

export type FaviconHtmlLoader = (url: string) => Promise<string | null>;

export class SavedTabFaviconResolver {
  private readonly attempted = new Set<string>();
  private unsubscribe: (() => void) | null = null;
  private running = false;
  private disposed = false;

  constructor(
    private readonly store: SavedTabsStore,
    private readonly loadHtml: FaviconHtmlLoader
  ) {}

  start(): void {
    if (this.unsubscribe || this.disposed) return;
    this.unsubscribe = this.store.onChanged(() => this.schedule());
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private schedule(): void {
    if (this.disposed || this.running) return;
    void this.run();
  }

  private async run(): Promise<void> {
    this.running = true;
    try {
      while (!this.disposed) {
        const candidate = this.nextCandidate();
        if (!candidate) return;
        this.attempted.add(this.attemptKey(candidate));

        let html: string | null = null;
        try {
          html = await this.loadHtml(candidate.url);
        } catch {
          html = null;
        }
        if (this.disposed) return;

        const current = this.store.get(candidate.id);
        if (!current || current.url !== candidate.url || current.faviconUrl) {
          continue;
        }
        const favicon = extractFaviconUrlFromHtml(html ?? "", candidate.url);
        if (favicon) this.store.setFaviconIfMissing(candidate.id, favicon);
      }
    } finally {
      this.running = false;
    }
  }

  private nextCandidate(): SavedTab | undefined {
    return this.store.list().find((record) => {
      if (record.faviconUrl) return false;
      // Не открываем сетевое соединение в обход прокси-вкладки. Иконка
      // такой вкладки будет получена уже её сессией после открытия.
      if (record.proxy.enabled) return false;
      if (!isHttpUrl(record.url)) return false;
      return !this.attempted.has(this.attemptKey(record));
    });
  }

  private attemptKey(record: SavedTab): string {
    return `${record.id}\n${record.url}`;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
