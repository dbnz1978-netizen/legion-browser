import type { BrowserState } from "../shared/browser-api.js";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error("Не найден элемент интерфейса: " + id);
  return found as T;
}

const addressForm = element<HTMLFormElement>("address-form");
const addressInput = element<HTMLInputElement>("address-input");
const backButton = element<HTMLButtonElement>("back-button");
const forwardButton = element<HTMLButtonElement>("forward-button");
const reloadButton = element<HTMLButtonElement>("reload-button");
const homeButton = element<HTMLButtonElement>("home-button");
const settingsButton = element<HTMLButtonElement>("settings-button");
const settingsPanel = element<HTMLElement>("settings-panel");
const closeSettingsButton = element<HTMLButtonElement>("close-settings-button");
const updateKeyInput = element<HTMLInputElement>("update-key-input");
const updateKeyStatus = element<HTMLElement>("update-key-status");
const saveUpdateKeyButton = element<HTMLButtonElement>("save-update-key-button");
const removeUpdateKeyButton = element<HTMLButtonElement>("remove-update-key-button");

function renderState(state: BrowserState): void {
  if (document.activeElement !== addressInput) {
    addressInput.value = state.url;
  }

  backButton.disabled = !state.canGoBack;
  forwardButton.disabled = !state.canGoForward;
  reloadButton.disabled = false;
  homeButton.disabled = false;

  document.title = state.title + " — Легион";
}

async function runCommand(command: () => Promise<BrowserState>): Promise<void> {
  try {
    const state = await command();
    renderState(state);
  } catch (error) {
    console.error("Не удалось выполнить команду браузера:", error);
  }
}

addressForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const address = addressInput.value.trim();
  if (!address) return;
  addressInput.blur();
  void runCommand(() => window.legion.navigate(address));
});

backButton.addEventListener("click", () => {
  void runCommand(() => window.legion.goBack());
});

forwardButton.addEventListener("click", () => {
  void runCommand(() => window.legion.goForward());
});

reloadButton.addEventListener("click", () => {
  void runCommand(() => window.legion.reload());
});

homeButton.addEventListener("click", () => {
  void runCommand(() => window.legion.goHome());
});

async function refreshUpdateKeyStatus(): Promise<void> {
  const status = await window.legion.getUpdateKeyStatus();
  updateKeyStatus.textContent = status.hasKey
    ? "Общий ключ сохранён. Проверка обновлений пока не активирована: сервер обновлений ещё подключается."
    : "Общий ключ не задан. Проверка обновлений отключена.";
  removeUpdateKeyButton.disabled = !status.hasKey;
}

async function closeSettings(): Promise<void> {
  settingsPanel.hidden = true;
  try {
    await window.legion.setSettingsExpanded(false);
  } catch (error) {
    console.error("Не удалось закрыть панель настроек:", error);
  }
}

async function openSettings(): Promise<void> {
  settingsPanel.hidden = false;
  try {
    await window.legion.setSettingsExpanded(true);
    await refreshUpdateKeyStatus();
    updateKeyInput.focus();
  } catch (error) {
    console.error("Не удалось открыть настройки обновлений:", error);
    updateKeyStatus.textContent = "Не удалось загрузить состояние ключа.";
  }
}

settingsButton.addEventListener("click", () => {
  if (settingsPanel.hidden) {
    void openSettings();
  } else {
    void closeSettings();
  }
});

closeSettingsButton.addEventListener("click", () => {
  void closeSettings();
});

saveUpdateKeyButton.addEventListener("click", async () => {
  const key = updateKeyInput.value.trim();
  if (!key) {
    updateKeyStatus.textContent = "Введите общий ключ перед сохранением.";
    updateKeyInput.focus();
    return;
  }

  saveUpdateKeyButton.disabled = true;
  try {
    await window.legion.saveUpdateKey(key);
    updateKeyInput.value = "";
    updateKeyStatus.textContent = "Ключ сохранён в защищённом хранилище Windows. Проверка обновлений пока не активирована.";
    await refreshUpdateKeyStatus();
  } catch (error) {
    console.error("Не удалось сохранить ключ обновлений:", error);
    updateKeyStatus.textContent = "Не удалось сохранить ключ. Проверьте защищённое хранилище Windows.";
  } finally {
    saveUpdateKeyButton.disabled = false;
  }
});

removeUpdateKeyButton.addEventListener("click", async () => {
  if (!window.confirm("Удалить сохранённый общий ключ обновлений?")) return;

  removeUpdateKeyButton.disabled = true;
  try {
    await window.legion.clearUpdateKey();
    updateKeyInput.value = "";
    updateKeyStatus.textContent = "Ключ удалён. Проверка обновлений отключена.";
    await refreshUpdateKeyStatus();
  } catch (error) {
    console.error("Не удалось удалить ключ обновлений:", error);
    updateKeyStatus.textContent = "Не удалось удалить ключ обновлений.";
    removeUpdateKeyButton.disabled = false;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !settingsPanel.hidden) {
    void closeSettings();
  }
});

window.legion.onStateChange(renderState);

void window.legion.getState()
  .then(renderState)
  .catch((error: unknown) => {
    console.error("Не удалось получить состояние браузера:", error);
  });
