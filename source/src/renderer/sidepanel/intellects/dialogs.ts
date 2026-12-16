import type { IntellectSummary } from "../../../shared/intellects-api.js";
import { byId, createElement, errorMessage } from "./dom.js";

export function openEditDialog(
  intellect: IntellectSummary,
  focusKey = false
): Promise<boolean> {
  const dialog = byId<HTMLDialogElement>("intellect-dialog");
  const wrapper = createElement("div", "intellect-dialog-body");
  const title = createElement("h2", "intellect-dialog-title");
  title.id = "intellect-dialog-title";
  title.textContent = "Изменить интеллект";
  const subtitle = createElement("p", "intellect-dialog-subtitle");
  subtitle.textContent = [
    intellect.provider || intellect.moduleName,
    intellect.moduleVersion
  ]
    .filter(Boolean)
    .join(" · ");
  const form = createElement("form", "intellect-form");
  form.noValidate = true;

  const nameInput = createInput(
    "Название",
    "intellect-name",
    intellect.name,
    true
  );
  const descriptionInput = createTextarea(
    "Описание",
    "intellect-description",
    intellect.description
  );
  const keyInput = createInput(
    "Ключ API",
    "intellect-key",
    "",
    false
  );
  keyInput.type = "password";
  keyInput.autocomplete = "off";
  keyInput.placeholder = intellect.hasKey
    ? `Сохранён: ••••${intellect.keyHint || "••••"} — оставьте пустым`
    : "Введите ключ API";
  const keyNote = createElement("p", "intellect-field-note");
  keyNote.textContent = intellect.hasKey
    ? "Ключ хранится зашифрованным. Новое значение заменит сохранённое."
    : "Ключ хранится зашифрованным и не возвращается в интерфейс.";
  keyInput.parentElement?.appendChild(keyNote);

  const errorBox = createElement("div", "intellect-dialog-error");
  errorBox.hidden = true;
  errorBox.setAttribute("role", "alert");

  form.append(
    nameInput.parentElement!,
    descriptionInput.parentElement!,
    keyInput.parentElement!,
    errorBox
  );

  const actions = createElement("div", "intellect-dialog-actions");
  const cancelButton = createElement("button", "intellect-dialog-button");
  cancelButton.type = "button";
  cancelButton.textContent = "Отмена";
  const saveButton = createElement("button", "intellect-dialog-button is-primary");
  saveButton.type = "submit";
  saveButton.textContent = "Сохранить";
  actions.append(cancelButton, saveButton);
  form.appendChild(actions);
  wrapper.append(title, subtitle, form);
  dialog.replaceChildren(wrapper);
  dialog.returnValue = "";
  dialog.showModal();

  const closePromise = new Promise<boolean>((resolve) => {
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "saved"),
      { once: true }
    );
  });

  cancelButton.addEventListener("click", () => dialog.close("cancel"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void save();
  });
  queueMicrotask(() => (focusKey ? keyInput : nameInput).focus());

  async function save(): Promise<void> {
    if (saveButton.disabled) return;
    const name = nameInput.value.trim();
    if (!name) {
      showDialogError(errorBox, "Введите название.");
      nameInput.focus();
      return;
    }
    const description = descriptionInput.value.trim();
    const key = keyInput.value.trim();
    saveButton.disabled = true;
    cancelButton.disabled = true;
    errorBox.hidden = true;
    try {
      await window.intellects.update(intellect.id, {
        name,
        description,
        ...(key ? { key } : {})
      });
      dialog.close("saved");
    } catch (error) {
      showDialogError(errorBox, errorMessage(error));
      saveButton.disabled = false;
      cancelButton.disabled = false;
    }
  }
  return closePromise;
}

export function openDeleteDialog(intellect: IntellectSummary): Promise<boolean> {
  const dialog = byId<HTMLDialogElement>("intellect-dialog");
  const wrapper = createElement("div", "intellect-dialog-body");
  const title = createElement("h2", "intellect-dialog-title");
  title.id = "intellect-dialog-title";
  title.textContent = "Удалить интеллект?";
  const subtitle = createElement("p", "intellect-dialog-subtitle");
  subtitle.textContent = `Модуль «${intellect.name}», история чатов и сохранённый ключ будут удалены. Это действие нельзя отменить.`;
  const errorBox = createElement("div", "intellect-dialog-error");
  errorBox.hidden = true;
  errorBox.setAttribute("role", "alert");
  const actions = createElement("div", "intellect-dialog-actions");
  const cancelButton = createElement("button", "intellect-dialog-button");
  cancelButton.type = "button";
  cancelButton.textContent = "Отмена";
  const deleteButton = createElement("button", "intellect-dialog-button is-danger");
  deleteButton.type = "button";
  deleteButton.textContent = "Удалить";
  actions.append(cancelButton, deleteButton);
  wrapper.append(title, subtitle, errorBox, actions);
  dialog.replaceChildren(wrapper);
  dialog.returnValue = "";
  dialog.showModal();

  const closePromise = new Promise<boolean>((resolve) => {
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "deleted"),
      { once: true }
    );
  });
  cancelButton.addEventListener("click", () => dialog.close("cancel"));
  deleteButton.addEventListener("click", () => {
    void (async () => {
      deleteButton.disabled = true;
      cancelButton.disabled = true;
      errorBox.hidden = true;
      try {
        await window.intellects.remove(intellect.id);
        dialog.close("deleted");
      } catch (error) {
        showDialogError(errorBox, errorMessage(error));
        deleteButton.disabled = false;
        cancelButton.disabled = false;
      }
    })();
  });
  return closePromise;
}

function createInput(
  labelText: string,
  id: string,
  value: string,
  required: boolean
): HTMLInputElement {
  const label = createElement("label", "intellect-field");
  const labelSpan = createElement("span", "intellect-field-label");
  labelSpan.textContent = labelText;
  const input = createElement("input", "intellect-input");
  input.id = id;
  input.value = value;
  input.required = required;
  label.append(labelSpan, input);
  return input;
}

function createTextarea(
  labelText: string,
  id: string,
  value: string
): HTMLTextAreaElement {
  const label = createElement("label", "intellect-field");
  const labelSpan = createElement("span", "intellect-field-label");
  labelSpan.textContent = labelText;
  const textarea = createElement("textarea", "intellect-textarea");
  textarea.id = id;
  textarea.value = value;
  label.append(labelSpan, textarea);
  return textarea;
}

function showDialogError(element: HTMLElement, message: string): void {
  element.textContent = message;
  element.hidden = false;
}
