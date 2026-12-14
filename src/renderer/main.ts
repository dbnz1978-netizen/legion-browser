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
const githubPatInput = element<HTMLInputElement>("github-pat-input");
const githubPatStatus = element<HTMLElement>("github-pat-status");
const saveGitHubPatButton = element<HTMLButtonElement>("save-github-pat-button");
const removeGitHubPatButton = element<HTMLButtonElement>("remove-github-pat-button");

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

async function refreshGitHubPatStatus(): Promise<void> {
  const status = await window.legion.getGitHubPatStatus();
  githubPatStatus.textContent = status.hasPat
    ? "GitHub PAT сохранён и проверен через GitHub. Проверка новой версии при запуске будет подключена следующим этапом."
    : "GitHub PAT не задан. Проверка обновлений отключена.";
  removeGitHubPatButton.disabled = !status.hasPat;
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
    await refreshGitHubPatStatus();
    githubPatInput.focus();
  } catch (error) {
    console.error("Не удалось открыть настройки обновлений:", error);
    githubPatStatus.textContent = "Не удалось загрузить состояние GitHub PAT.";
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

saveGitHubPatButton.addEventListener("click", async () => {
  const pat = githubPatInput.value.trim();
  if (!pat) {
    githubPatStatus.textContent = "Вставьте GitHub PAT перед сохранением.";
    githubPatInput.focus();
    return;
  }

  saveGitHubPatButton.disabled = true;
  try {
    await window.legion.saveGitHubPat(pat);
    githubPatInput.value = "";
    githubPatStatus.textContent = "GitHub PAT сохранён в защищённом хранилище Windows.";
    await refreshGitHubPatStatus();
  } catch (error) {
    console.error("Не удалось сохранить GitHub PAT:", error);
    githubPatStatus.textContent = error instanceof Error ? error.message : "Не удалось сохранить PAT. Проверьте подключение к GitHub и повторите попытку.";
  } finally {
    saveGitHubPatButton.disabled = false;
  }
});

removeGitHubPatButton.addEventListener("click", async () => {
  if (!window.confirm("Удалить сохранённый GitHub PAT?")) return;

  removeGitHubPatButton.disabled = true;
  try {
    await window.legion.clearGitHubPat();
    githubPatInput.value = "";
    githubPatStatus.textContent = "GitHub PAT удалён. Проверка обновлений отключена.";
    await refreshGitHubPatStatus();
  } catch (error) {
    console.error("Не удалось удалить GitHub PAT:", error);
    githubPatStatus.textContent = "Не удалось удалить GitHub PAT.";
    removeGitHubPatButton.disabled = false;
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
