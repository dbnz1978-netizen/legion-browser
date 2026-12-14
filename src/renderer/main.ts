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
const statusElement = element<HTMLSpanElement>("status");

function renderState(state: BrowserState): void {
  if (document.activeElement !== addressInput) {
    addressInput.value = state.url;
  }

  backButton.disabled = !state.canGoBack;
  forwardButton.disabled = !state.canGoForward;
  reloadButton.disabled = false;
  homeButton.disabled = false;

  if (state.errorMessage) {
    statusElement.textContent = "Ошибка загрузки: " + state.errorMessage;
    statusElement.title = state.errorMessage;
  } else {
    statusElement.textContent = state.isLoading ? "Загрузка…" : "Готово";
    statusElement.title = state.title;
  }

  document.title = state.title + " — Легион";
}

async function runCommand(command: () => Promise<BrowserState>): Promise<void> {
  statusElement.textContent = "Выполняется…";

  try {
    const state = await command();
    renderState(state);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    statusElement.textContent = "Не удалось выполнить действие";
    statusElement.title = message;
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

window.legion.onStateChange(renderState);

void window.legion.getState()
  .then(renderState)
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    statusElement.textContent = "Не удалось получить состояние браузера";
    statusElement.title = message;
  });
