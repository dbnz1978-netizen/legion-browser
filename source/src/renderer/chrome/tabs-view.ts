import type { TabViewState } from "../../shared/browser-api.js";

const GLOBE_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9"/>
    <path d="M3 12h18M12 3c3.1 3.7 3.1 14.3 0 18M12 3c-3.1 3.7-3.1 14.3 0 18"/>
  </svg>
`;

const CLOSE_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <path d="m6 6 12 12M18 6 6 18"/>
  </svg>
`;

const PAUSE_ICON = `
  <svg viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
    <rect x="1.3" y="1" width="2" height="6" rx="0.6"/>
    <rect x="4.7" y="1" width="2" height="6" rx="0.6"/>
  </svg>
`;

const PROXY_ICON = `
  <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M5.2 6H1.4M1.4 6l1.8-1.8M1.4 6l1.8 1.8"/>
    <path d="M6.8 6h3.8M10.6 6 8.8 4.2M10.6 6l-1.8 1.8"/>
  </svg>
`;

export interface TabsViewCallbacks {
  onActivate(tabId: string): void;
  onClose(tabId: string): void;
}

export class TabsView {
  constructor(
    private readonly root: HTMLElement,
    private readonly callbacks: TabsViewCallbacks
  ) {}

  render(tabs: TabViewState[], activeTabId: string): void {
    const fragment = document.createDocumentFragment();
    for (const tab of tabs) {
      fragment.append(this.createTab(tab, tab.id === activeTabId));
    }
    this.root.replaceChildren(fragment);

    const activeTab = this.root.querySelector<HTMLElement>(".tab.active");
    activeTab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  private createTab(tab: TabViewState, active: boolean): HTMLElement {
    const element = document.createElement("div");
    element.className = active ? "tab active" : "tab";
    element.dataset.tabId = tab.id;
    element.setAttribute("role", "tab");
    element.setAttribute("aria-selected", String(active));
    element.tabIndex = active ? 0 : -1;

    const favicon = this.createFavicon(tab);

    const title = document.createElement("span");
    title.className = "tab-title";
    title.textContent = tab.title;
    title.title = tab.title;

    const close = document.createElement("button");
    close.className = "tab-close";
    close.type = "button";
    close.title = "Закрыть вкладку";
    close.setAttribute("aria-label", "Закрыть вкладку");
    close.innerHTML = CLOSE_ICON;

    close.addEventListener("click", (event) => {
      event.stopPropagation();
      this.callbacks.onClose(tab.id);
    });

    element.addEventListener("click", () => this.callbacks.onActivate(tab.id));
    element.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.callbacks.onActivate(tab.id);
      }
    });

    element.append(favicon, title);
    const badges = document.createElement("span");
    badges.className = "tab-badges";
    if (isPaused(tab.pauseUntil, Date.now())) {
      const pauseBadge = document.createElement("span");
      pauseBadge.className = "tab-pause-badge";
      pauseBadge.dataset.tooltip = "Вкладка на паузе";
      pauseBadge.dataset.tooltipTone = "pause";
      pauseBadge.setAttribute("aria-label", "Вкладка на паузе");
      pauseBadge.setAttribute("role", "img");
      pauseBadge.innerHTML = PAUSE_ICON;
      badges.append(pauseBadge);
    }
    if (tab.proxyStatus) {
      const proxyLabel =
        tab.proxyStatus === "connected"
          ? "Прокси подключён"
          : tab.proxyStatus === "error"
            ? "Ошибка прокси"
            : "Подключение к прокси";
      const proxyBadge = document.createElement("span");
      proxyBadge.className = `tab-proxy-badge is-${tab.proxyStatus}`;
      proxyBadge.dataset.tooltip = proxyLabel;
      proxyBadge.dataset.tooltipTone = tab.proxyStatus;
      proxyBadge.setAttribute("aria-label", proxyLabel);
      proxyBadge.setAttribute("role", "img");
      proxyBadge.innerHTML = PROXY_ICON;
      badges.append(proxyBadge);
    }
    if (badges.childElementCount > 0) element.append(badges);
    element.append(close);
    return element;
  }

  private createFavicon(tab: TabViewState): HTMLElement {
    const favicon = document.createElement("span");
    favicon.className = "tab-favicon";
    favicon.setAttribute("aria-hidden", "true");
    if (tab.isLoading) {
      favicon.classList.add("is-loading");
      const spinner = document.createElement("span");
      spinner.className = "tab-spinner";
      favicon.append(spinner);
      return favicon;
    }
    if (tab.isStartPage || tab.isHomePage) {
      favicon.textContent = "Л";
      return favicon;
    }
    if (!tab.faviconUrl) {
      favicon.innerHTML = GLOBE_ICON;
      return favicon;
    }

    favicon.classList.add("has-image");
    const image = document.createElement("img");
    image.className = "tab-favicon-image";
    image.src = tab.faviconUrl;
    image.alt = "";
    image.draggable = false;
    image.addEventListener(
      "error",
      () => {
        image.remove();
        favicon.classList.remove("has-image");
        favicon.innerHTML = GLOBE_ICON;
      },
      { once: true }
    );
    favicon.append(image);
    return favicon;
  }
}

function isPaused(pauseUntil: string | null, now: number): boolean {
  if (!pauseUntil) return false;
  const expiry = Date.parse(pauseUntil);
  return Number.isFinite(expiry) && expiry > now;
}
