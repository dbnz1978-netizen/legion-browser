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

settingsButton.addEventListener("click", () => {
  window.alert("Раздел настроек будет добавлен на следующем этапе.");
});

window.legion.onStateChange(renderState);

void window.legion.getState()
  .then(renderState)
  .catch((error: unknown) => {
    console.error("Не удалось получить состояние браузера:", error);
  });
