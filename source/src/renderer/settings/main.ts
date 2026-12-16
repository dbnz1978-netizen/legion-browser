import type { SearchEngineId } from "../../shared/search-engines.js";
import { SEARCH_ENGINES } from "../../shared/search-engines.js";
import { initProxyPanel } from "./proxy-panel.js";

const TAB_META: Record<string, { title: string; eyebrow: string }> = {
  proxy: { title: "Прокси", eyebrow: "Сеть" },
  sound: { title: "Звук", eyebrow: "Звук" },
  update: { title: "Обновление", eyebrow: "Обновление" }
};

const tabs = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-settings-tab]")
);
const panels = Array.from(
  document.querySelectorAll<HTMLElement>("[data-settings-panel]")
);
const title = element<HTMLElement>("settings-title");
const eyebrow = element<HTMLElement>("settings-eyebrow");
const closeButton = element<HTMLButtonElement>("close-button");
const searchEngineSelect = element<HTMLSelectElement>("search-engine");
const searchStatus = element<HTMLElement>("search-status");

const DEFAULT_SEARCH_STATUS =
  "Используется для поиска по запросам из строки поиска.";

for (const engine of SEARCH_ENGINES) {
  searchEngineSelect.append(new Option(engine.label, engine.id));
}

for (const tab of tabs) {
  const tabId = tab.dataset.settingsTab;
  if (tabId) tab.setAttribute("aria-controls", `panel-${tabId}`);
  tab.addEventListener("click", () => {
    if (!tabId) return;
    activateTab(tabId);
  });
}

closeButton.addEventListener("click", () => {
  void window.legion.closeSettings().catch(() => undefined);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    void window.legion.closeSettings().catch(() => undefined);
  }
});

searchEngineSelect.addEventListener("change", () => {
  const searchEngine = searchEngineSelect.value as SearchEngineId;
  searchStatus.classList.remove("error");
  searchStatus.textContent = "Сохранение…";
  searchEngineSelect.disabled = true;
  void window.legion
    .updateSettings({ searchEngine })
    .then(() => {
      searchStatus.textContent = DEFAULT_SEARCH_STATUS;
    })
    .catch((error: unknown) => {
      console.error("Не удалось сохранить настройки:", error);
      searchStatus.classList.add("error");
      searchStatus.textContent = "Не удалось сохранить настройку. Попробуйте снова.";
    })
    .finally(() => {
      searchEngineSelect.disabled = false;
    });
});

function activateTab(tabId: string): void {
  if (!TAB_META[tabId]) return;
  for (const tab of tabs) {
    const active = tab.dataset.settingsTab === tabId;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  }
  for (const panel of panels) {
    panel.hidden = panel.dataset.settingsPanel !== tabId;
  }
  title.textContent = TAB_META[tabId].title;
  eyebrow.textContent = TAB_META[tabId].eyebrow;
}

activateTab("proxy");

void window.legion
  .getSettings()
  .then((settings) => {
    searchEngineSelect.value = settings.searchEngine;
    searchStatus.textContent = DEFAULT_SEARCH_STATUS;
  })
  .catch((error: unknown) => {
    console.error("Не удалось прочитать настройки:", error);
    searchStatus.classList.add("error");
    searchStatus.textContent = "Не удалось прочитать настройки.";
  });

void initProxyPanel().catch((error: unknown) => {
  console.error("Не удалось инициализировать список прокси:", error);
});

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error("Не найден элемент настроек: " + id);
  return found as T;
}
