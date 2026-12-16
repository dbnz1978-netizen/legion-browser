import type {
  IntellectSummary,
  OpenIntellectOptions
} from "../../../shared/intellects-api.js";
import { createIntellectCard } from "./card-view.js";
import { byId, errorMessage } from "./dom.js";
import { openDeleteDialog, openEditDialog } from "./dialogs.js";

const MAX_ARCHIVE_BYTES = 40 * 1024 * 1024;

export function setupIntellectManager(): void {
  const list = byId<HTMLUListElement>("intellect-list");
  const empty = byId<HTMLDivElement>("intellects-empty");
  const summary = byId<HTMLParagraphElement>("intellects-summary");
  const loading = byId<HTMLDivElement>("intellects-loading");
  const errorBanner = byId<HTMLDivElement>("intellects-error");
  const fileInput = byId<HTMLInputElement>("intellect-archive-input");
  const addButton = byId<HTMLButtonElement>("intellects-add");
  const addEmptyButton = byId<HTMLButtonElement>("intellects-add-empty");

  let items: IntellectSummary[] = [];
  let busy = false;
  let opening = false;
  let refreshSequence = 0;

  addButton.addEventListener("click", () => fileInput.click());
  addEmptyButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) void importArchive(file);
  });
  list.addEventListener("click", handleListClick);
  document.addEventListener("click", () => closeMenus());
  window.intellects.onChanged(() => void refresh());
  void refresh();

  async function refresh(): Promise<void> {
    const sequence = ++refreshSequence;
    loading.hidden = false;
    try {
      const loaded = await window.intellects.list();
      if (sequence !== refreshSequence) return;
      items = loaded;
      render();
      clearError();
    } catch (error) {
      if (sequence !== refreshSequence) return;
      showError(errorMessage(error));
    } finally {
      if (sequence === refreshSequence) loading.hidden = true;
    }
  }

  function render(): void {
    closeMenus();
    const cards = items.map(createIntellectCard);
    list.replaceChildren(...cards);
    empty.hidden = items.length > 0;
    list.hidden = items.length === 0;
    summary.textContent = items.length
      ? `Добавлено: ${items.length} ${moduleWord(items.length)}`
      : "Архивов пока нет";
    loading.hidden = true;
  }

  function handleListClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const menuButton = target.closest<HTMLButtonElement>(".intellect-menu-button");
    if (menuButton) {
      event.stopPropagation();
      toggleMenu(menuButton);
      return;
    }
    const menuItem = target.closest<HTMLButtonElement>(".intellect-menu-item");
    if (menuItem) {
      event.stopPropagation();
      closeMenus();
      const item = itemFor(menuItem);
      if (item) void runAction(item, menuItem.dataset.action ?? "");
      return;
    }
    const main = target.closest<HTMLButtonElement>(".intellect-card-main");
    if (main) {
      event.stopPropagation();
      closeMenus();
      const item = itemFor(main);
      if (item) void openIntellect(item);
    }
  }

  async function runAction(
    item: IntellectSummary,
    action: string
  ): Promise<void> {
    clearError();
    switch (action) {
      case "open":
        await openIntellect(item);
        break;
      case "settings":
        await openIntellect(item, { openSettings: true });
        break;
      case "edit":
        if (await openEditDialog(item)) await refresh();
        break;
      case "delete":
        if (await openDeleteDialog(item)) await refresh();
        break;
    }
  }

  async function openIntellect(
    item: IntellectSummary,
    options?: OpenIntellectOptions
  ): Promise<void> {
    if (opening) return;
    opening = true;
    clearError();
    try {
      await window.intellects.open(item.id, options);
    } catch (error) {
      showError(errorMessage(error));
    } finally {
      opening = false;
    }
  }

  async function importArchive(file: File): Promise<void> {
    if (busy) return;
    clearError();
    if (!file.name.toLowerCase().endsWith(".zip")) {
      showError("Выберите ZIP-архив модуля.");
      return;
    }
    if (file.size === 0 || file.size > MAX_ARCHIVE_BYTES) {
      showError("Архив пуст или превышает допустимый размер.");
      return;
    }
    setBusy(true);
    try {
      const dataBase64 = await readFileBase64(file);
      const imported = await window.intellects.importArchive(file.name, dataBase64);
      await refresh();
      setBusy(false);
      await openEditDialog(imported, !imported.hasKey);
    } catch (error) {
      showError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function setBusy(value: boolean): void {
    busy = value;
    addButton.disabled = value;
    addEmptyButton.disabled = value;
    fileInput.disabled = value;
  }

  function itemFor(target: Element): IntellectSummary | undefined {
    const id = target.closest<HTMLElement>(".intellect-card")?.dataset.intellectId;
    return items.find((item) => item.id === id);
  }

  function toggleMenu(button: HTMLButtonElement): void {
    const card = button.closest<HTMLElement>(".intellect-card");
    const menu = card?.querySelector<HTMLElement>(".intellect-menu");
    if (!card || !menu) return;
    const open = menu.hidden;
    closeMenus();
    if (!open) return;
    menu.hidden = false;
    card.classList.add("is-menu-open");
    button.setAttribute("aria-expanded", "true");
  }

  function closeMenus(): void {
    for (const card of document.querySelectorAll<HTMLElement>(
      ".intellect-card.is-menu-open"
    )) {
      card.classList.remove("is-menu-open");
      card.querySelector<HTMLElement>(".intellect-menu")!.hidden = true;
      card.querySelector<HTMLButtonElement>(".intellect-menu-button")?.setAttribute(
        "aria-expanded",
        "false"
      );
    }
  }

  function showError(message: string): void {
    errorBanner.textContent = message;
    errorBanner.hidden = false;
  }

  function clearError(): void {
    errorBanner.hidden = true;
    errorBanner.textContent = "";
  }
}

function moduleWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "модуль";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) {
    return "модуля";
  }
  return "модулей";
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать архив."));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Не удалось прочитать архив."));
        return;
      }
      const comma = reader.result.indexOf(",");
      resolve(comma >= 0 ? reader.result.slice(comma + 1) : reader.result);
    };
    reader.readAsDataURL(file);
  });
}
