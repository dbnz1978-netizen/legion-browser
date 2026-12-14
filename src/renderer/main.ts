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

async function manageUpdateKey(): Promise<void> {
  try {
    const status = await window.legion.getUpdateKeyStatus();
    const promptText = status.hasKey
      ? "Общий ключ обновлений уже сохранён. Введите новый ключ или оставьте поле пустым, чтобы удалить сохранённый ключ."
      : "Введите общий ключ обновлений. Если ключа пока нет, нажмите «Отмена».";

    const value = window.prompt(promptText);
    if (value === null) return;

    if (value.trim().length > 0) {
      await window.legion.saveUpdateKey(value);
      window.alert("Общий ключ обновлений сохранён в защищённом хранилище Windows.");
      return;
    }

    if (status.hasKey && window.confirm("Удалить сохранённый ключ обновлений?")) {
      await window.legion.clearUpdateKey();
      window.alert("Ключ обновлений удалён. Проверка обновлений отключена.");
      return;
    }

    if (!status.hasKey) {
      window.alert("Ключ не задан. Проверка обновлений отключена.");
    }
  } catch (error) {
    console.error("Не удалось изменить ключ обновлений:", error);
    window.alert("Не удалось сохранить настройки ключа обновлений. Проверьте доступность защищённого хранилища Windows.");
  }
}

settingsButton.addEventListener("click", () => {
  void manageUpdateKey();
});

window.legion.onStateChange(renderState);

void window.legion.getState()
  .then(renderState)
  .catch((error: unknown) => {
    console.error("Не удалось получить состояние браузера:", error);
  });
