import type { BrowserViewState } from "../../shared/browser-api.js";
import { TabsView } from "./tabs-view.js";
import { TooltipView } from "./tooltip.js";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error("Не найден элемент интерфейса: " + id);
  return found as T;
}

const searchForm = element<HTMLFormElement>("search-form");
const searchInput = element<HTMLInputElement>("search-input");
const backButton = element<HTMLButtonElement>("back-button");
const forwardButton = element<HTMLButtonElement>("forward-button");
const reloadButton = element<HTMLButtonElement>("reload-button");
const homeButton = element<HTMLButtonElement>("home-button");
const saveTabButton = element<HTMLButtonElement>("save-tab-button");
const sidebarButton = element<HTMLButtonElement>("sidebar-button");
const settingsButton = element<HTMLButtonElement>("settings-button");
const newTabButton = element<HTMLButtonElement>("new-tab-button");
const tabList = element<HTMLElement>("tab-list");
const minimizeButton = element<HTMLButtonElement>("window-minimize-button");
const maximizeButton = element<HTMLButtonElement>("window-maximize-button");
const closeButton = element<HTMLButtonElement>("window-close-button");

const tabsView = new TabsView(tabList, {
  onActivate: (tabId) => void applyState(window.legion.activateTab(tabId)),
  onClose: (tabId) => void applyState(window.legion.closeTab(tabId))
});
const tooltipView = new TooltipView();
let lastState: BrowserViewState | null = null;

async function applyState(action: Promise<BrowserViewState>): Promise<void> {
  try {
    renderState(await action);
  } catch (error) {
    console.error("Не удалось выполнить команду браузера:", error);
  }
}

function renderState(state: BrowserViewState): void {
  lastState = state;
  tabsView.render(state.tabs, state.activeTabId);
  tooltipView.refresh();

  const activeTab = state.tabs.find((tab) => tab.id === state.activeTabId);
  if (document.activeElement !== searchInput) {
    searchInput.value = activeTab && !activeTab.isStartPage
        && !activeTab.isHomePage
      ? activeTab.url
      : "";
  }

  backButton.disabled = !activeTab?.canGoBack;
  forwardButton.disabled = !activeTab?.canGoForward;
  reloadButton.disabled = !activeTab;
  const isLoading = Boolean(activeTab?.isLoading);
  reloadButton.classList.toggle("is-loading", isLoading);
  const reloadLabel = isLoading ? "Остановить загрузку" : "Обновить";
  reloadButton.title = reloadLabel;
  reloadButton.setAttribute("aria-label", reloadLabel);
  homeButton.disabled = !activeTab;
  const isInternalPage = Boolean(activeTab?.isStartPage || activeTab?.isHomePage);
  const isSavedTab = activeTab?.kind === "saved";
  saveTabButton.disabled = !activeTab || isInternalPage;
  saveTabButton.classList.toggle("is-saved", isSavedTab);
  saveTabButton.setAttribute("aria-pressed", String(isSavedTab));
  const saveTabLabel = !activeTab
    ? "Нет активной вкладки"
    : isInternalPage
      ? "Недоступно для служебной страницы"
      : isSavedTab
        ? "Вкладка уже в «Моих вкладках»"
        : "Добавить в «Мои вкладки»";
  saveTabButton.dataset.tooltip = saveTabLabel;
  saveTabButton.setAttribute("aria-label", saveTabLabel);

  maximizeButton.classList.toggle("is-maximized", state.windowMaximized);
  const maximizeLabel = state.windowMaximized ? "Восстановить" : "Развернуть";
  maximizeButton.title = maximizeLabel;
  maximizeButton.setAttribute("aria-label", maximizeLabel);

  sidebarButton.classList.toggle("is-active", state.sidePanelOpen);
  sidebarButton.setAttribute("aria-pressed", String(state.sidePanelOpen));
  schedulePauseRefresh(state);
}

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const input = searchInput.value.trim();
  if (!input) return;
  searchInput.blur();
  void applyState(window.legion.navigate(input));
});

backButton.addEventListener("click", () => {
  void applyState(window.legion.goBack());
});

forwardButton.addEventListener("click", () => {
  void applyState(window.legion.goForward());
});

reloadButton.addEventListener("click", () => {
  const state = lastState;
  const activeTab = state
    ? state.tabs.find((tab) => tab.id === state.activeTabId)
    : undefined;
  if (activeTab?.isLoading) {
    void applyState(window.legion.stop());
    return;
  }
  void applyState(window.legion.reload());
});

homeButton.addEventListener("click", () => {
  void applyState(window.legion.goHome());
});

saveTabButton.addEventListener("click", () => {
  void applyState(window.legion.addActiveTabToSavedTabs());
});

settingsButton.addEventListener("click", () => {
  void window.legion.openSettings().catch((error: unknown) => {
    console.error("Не удалось открыть настройки:", error);
  });
});

sidebarButton.addEventListener("click", () => {
  void (async () => {
    await window.legion.toggleSidePanel();
    await applyState(window.legion.getState());
  })().catch((error: unknown) => {
    console.error("Не удалось переключить боковой блок:", error);
  });
});

minimizeButton.addEventListener("click", () => {
  void window.legion.minimizeWindow().catch((error: unknown) => {
    console.error("Не удалось свернуть окно:", error);
  });
});

maximizeButton.addEventListener("click", () => {
  void (async () => {
    await window.legion.toggleMaximizeWindow();
    await applyState(window.legion.getState());
  })().catch((error: unknown) => {
    console.error("Не удалось изменить размер окна:", error);
  });
});

closeButton.addEventListener("click", () => {
  void window.legion.closeWindow().catch(() => undefined);
});

newTabButton.addEventListener("click", () => {
  void applyState(window.legion.createTab());
});

document.addEventListener("pointerdown", (event) => {
  const target = event.target;
  if (target instanceof Element && target.closest("#settings-button")) return;
  void window.legion.closeSettings().catch(() => undefined);
});

window.legion.onStateChange(renderState);
void applyState(window.legion.getState()).then(removeInitialButtonFocus);

window.addEventListener("load", () => {
  removeInitialButtonFocus();
}, { once: true });

window.addEventListener("focus", () => {
  removeInitialButtonFocus();
  window.setTimeout(removeInitialButtonFocus, 0);
});

let resizeTimer: number | undefined;
window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    void applyState(window.legion.getState());
  }, 80);
});

function removeInitialButtonFocus(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== searchInput) {
    active.blur();
  }
}

let pauseTimer: number | undefined;

function schedulePauseRefresh(state: BrowserViewState): void {
  if (pauseTimer !== undefined) window.clearTimeout(pauseTimer);
  const now = Date.now();
  let nextExpiry = Number.POSITIVE_INFINITY;
  for (const tab of state.tabs) {
    if (!tab.pauseUntil) continue;
    const expiry = Date.parse(tab.pauseUntil);
    if (Number.isFinite(expiry) && expiry > now) {
      nextExpiry = Math.min(nextExpiry, expiry);
    }
  }
  if (!Number.isFinite(nextExpiry)) return;
  const delay = Math.max(50, Math.min(nextExpiry - now + 50, 2_147_483_000));
  pauseTimer = window.setTimeout(() => {
    pauseTimer = undefined;
    void applyState(window.legion.getState());
  }, delay);
}
