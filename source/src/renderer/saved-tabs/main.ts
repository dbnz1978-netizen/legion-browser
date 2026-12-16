import type {
  SavedTab,
  SavedTabInput
} from "../../shared/saved-tabs-api.js";
import {
  PROXY_TYPE_LABELS,
  type ProxyOption,
  type TabProxyMode
} from "../../shared/proxy-api.js";
import { emptyTabPrivacySettings } from "../../shared/tab-privacy-api.js";

const api = window.savedTabs;

const rows = element<HTMLTableSectionElement>("rows");
const tableShell = element<HTMLDivElement>("table-shell");
const empty = element<HTMLElement>("empty");
const loading = element<HTMLElement>("loading");
const errorBanner = element<HTMLElement>("error");
const statusBanner = element<HTMLElement>("status");
const addButton = element<HTMLButtonElement>("add-tab");
const addEmptyButton = element<HTMLButtonElement>("add-empty");
const importButton = element<HTMLButtonElement>("import-tabs");
const exportButton = element<HTMLButtonElement>("export-selected");
const deleteSelectedButton = element<HTMLButtonElement>("delete-selected");
const selectAll = element<HTMLInputElement>("select-all");

const editDialog = element<HTMLDialogElement>("edit-dialog");
const editForm = element<HTMLFormElement>("edit-form");
const editTitle = element<HTMLElement>("edit-title");
const editName = element<HTMLInputElement>("edit-name");
const editUrl = element<HTMLInputElement>("edit-url");
const editDescription = element<HTMLTextAreaElement>("edit-description");
const editProxyEnabled = element<HTMLInputElement>("edit-proxy-enabled");
const editProxyControls = element<HTMLElement>("edit-proxy-controls");
const editProxyManual = element<HTMLElement>("edit-proxy-manual");
const editProxyId = element<HTMLSelectElement>("edit-proxy-id");
const editProxyNote = element<HTMLElement>("edit-proxy-note");
const editWebRtcNote = element<HTMLElement>("edit-webrtc-note");
const editTimezone = element<HTMLInputElement>("edit-timezone");
const editLocale = element<HTMLInputElement>("edit-locale");
const editLanguages = element<HTMLInputElement>("edit-languages");
const editFingerprintEnabled = element<HTMLInputElement>("edit-fingerprint-enabled");
const editFingerprintReset = element<HTMLButtonElement>("edit-fingerprint-reset");
const editFingerprintStatus = element<HTMLElement>("edit-fingerprint-status");
const editPrivacyNote = element<HTMLElement>("edit-privacy-note");
const proxyModeInputs = Array.from(
  document.querySelectorAll<HTMLInputElement>(
    'input[name="edit-proxy-mode"]'
  )
);
const editError = element<HTMLElement>("edit-error");
const editCancel = element<HTMLButtonElement>("edit-cancel");

const deleteDialog = element<HTMLDialogElement>("delete-dialog");
const deleteTitle = element<HTMLElement>("delete-title");
const deleteText = element<HTMLElement>("delete-text");
const deleteCancel = element<HTMLButtonElement>("delete-cancel");

let items: SavedTab[] = [];
let selectedIds = new Set<string>();
let editingId: string | null = null;
let deleteIds: string[] = [];
let busy = false;
let refreshSequence = 0;
let statusTimer: number | undefined;
let pauseTimer: number | undefined;
let proxyOptions: ProxyOption[] = [];
let editFingerprintSeed = "";

addButton.addEventListener("click", () => void openEditor(null));
addEmptyButton.addEventListener("click", () => void openEditor(null));
editProxyEnabled.addEventListener("change", updateEditProxyControls);
editTimezone.addEventListener("input", updateEditPrivacyControls);
editLocale.addEventListener("input", updateEditPrivacyControls);
editLanguages.addEventListener("input", updateEditPrivacyControls);
editFingerprintEnabled.addEventListener("change", () => {
  editFingerprintStatus.textContent = editFingerprintEnabled.checked
    ? "Включён: Canvas/WebGL/Audio с фиксированным seed."
    : "Шум отпечатка выключен.";
});
editFingerprintReset.addEventListener("click", () => {
  editFingerprintSeed = createSeed();
  editFingerprintStatus.textContent =
    "Seed обновлён; изменения применятся после сохранения вкладки.";
});
for (const input of proxyModeInputs) {
  input.addEventListener("change", updateEditProxyControls);
}
editCancel.addEventListener("click", () => editDialog.close());
deleteCancel.addEventListener("click", () => deleteDialog.close());
selectAll.addEventListener("change", () => {
  if (busy) return;
  selectedIds = selectAll.checked
    ? new Set(items.map((item) => item.id))
    : new Set();
  render();
});

rows.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element) || busy) return;
  const action = target.closest<HTMLButtonElement>("[data-action]");
  if (!action) return;
  const id = action.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId;
  if (!id) return;
  if (action.dataset.action === "open") {
    void openTab(id);
  } else if (action.dataset.action === "edit") {
    const item = items.find((entry) => entry.id === id);
    if (item) void openEditor(item);
  } else if (action.dataset.action === "delete") {
    askDelete([id]);
  }
});

rows.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || busy) return;
  const id = target.dataset.select;
  if (!id) return;
  if (target.checked) selectedIds.add(id);
  else selectedIds.delete(id);
  target.closest("tr")?.classList.toggle("is-selected", target.checked);
  updateToolbar();
});

importButton.addEventListener("click", () => {
  void importTabs();
});

exportButton.addEventListener("click", () => {
  void exportTabs();
});

deleteSelectedButton.addEventListener("click", () => {
  if (selectedIds.size > 0) askDelete(Array.from(selectedIds));
});

editForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void saveEdit();
});

deleteDialog.addEventListener("close", () => {
  if (deleteDialog.returnValue === "delete" && deleteIds.length > 0) {
    const ids = deleteIds;
    deleteIds = [];
    void removeTabs(ids);
  } else {
    deleteIds = [];
  }
});

editForm.addEventListener("keydown", (event) => {
  if (event.key === "Escape") editDialog.close();
});

window.savedTabs.onChanged(() => void refresh());
void refresh();

async function refresh(): Promise<void> {
  const sequence = ++refreshSequence;
  if (items.length === 0) loading.hidden = false;
  try {
    const loaded = await api.list();
    if (sequence !== refreshSequence) return;
    items = loaded;
    for (const id of Array.from(selectedIds)) {
      if (!items.some((item) => item.id === id)) selectedIds.delete(id);
    }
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
  rows.replaceChildren(...items.map(createRow));
  tableShell.hidden = items.length === 0;
  empty.hidden = items.length > 0;
  loading.hidden = true;
  updateToolbar();
  schedulePauseRefresh();
}

function createRow(item: SavedTab): HTMLTableRowElement {
  const row = document.createElement("tr");
  row.dataset.tabId = item.id;
  row.classList.toggle("is-selected", selectedIds.has(item.id));

  const selectCell = document.createElement("td");
  selectCell.className = "col-select";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "row-checkbox";
  checkbox.dataset.select = item.id;
  checkbox.checked = selectedIds.has(item.id);
  checkbox.disabled = busy;
  checkbox.setAttribute("aria-label", `Выбрать вкладку: ${item.title}`);
  selectCell.append(checkbox);

  const titleCell = document.createElement("td");
  const titleButton = document.createElement("button");
  titleButton.type = "button";
  titleButton.className = "row-title-button";
  titleButton.dataset.action = "open";
  titleButton.title = item.title;
  titleButton.disabled = busy;
  const titleText = document.createElement("span");
  titleText.className = "row-title-text";
  titleText.textContent = item.title;
  titleButton.append(
    createSiteFavicon(item.faviconUrl, !item.proxy.enabled),
    titleText
  );
  titleCell.append(titleButton);

  const urlCell = document.createElement("td");
  const urlButton = document.createElement("button");
  urlButton.type = "button";
  urlButton.className = "row-url-button";
  urlButton.dataset.action = "open";
  urlButton.title = item.url;
  urlButton.textContent = item.url;
  urlButton.disabled = busy;
  urlCell.append(urlButton);

  const descriptionCell = document.createElement("td");
  const description = document.createElement("span");
  description.className = "cell-ellipsis";
  description.textContent = item.description || "—";
  description.title = item.description;
  descriptionCell.append(description);

  const createdCell = document.createElement("td");
  const created = document.createElement("time");
  created.className = "cell-nowrap";
  created.dateTime = item.createdAt;
  created.textContent = formatDate(item.createdAt);
  createdCell.append(created);

  const pauseCell = document.createElement("td");
  const pause = document.createElement("span");
  const pauseText = pauseLabel(item.pauseUntil);
  pause.className = pauseText === "—" ? "cell-pause" : "cell-pause is-paused";
  pause.textContent = pauseText;
  pause.title = item.pauseUntil ?? "";
  pauseCell.append(pause);

  const actionsCell = document.createElement("td");
  actionsCell.className = "cell-actions";
  const actions = document.createElement("div");
  actions.className = "row-actions";
  actions.append(
    iconButton("edit", "Изменить вкладку", EDIT_ICON),
    iconButton("delete", "Удалить вкладку", DELETE_ICON, true)
  );
  actionsCell.append(actions);

  row.append(
    selectCell,
    titleCell,
    urlCell,
    descriptionCell,
    createdCell,
    pauseCell,
    actionsCell
  );
  return row;
}

function createSiteFavicon(
  faviconUrl: string | null,
  allowExternal: boolean
): HTMLElement {
  const wrapper = document.createElement("span");
  wrapper.className = "site-favicon";
  wrapper.setAttribute("aria-hidden", "true");

  const fallback = document.createElement("span");
  fallback.className = "site-favicon-fallback";
  fallback.innerHTML = GLOBE_ICON;
  wrapper.append(fallback);

  const visibleUrl =
    faviconUrl && (allowExternal || faviconUrl.startsWith("data:"))
      ? faviconUrl
      : null;
  if (visibleUrl) {
    const image = document.createElement("img");
    image.className = "site-favicon-image";
    image.src = visibleUrl;
    image.alt = "";
    image.draggable = false;
    image.addEventListener("error", () => image.remove(), { once: true });
    wrapper.append(image);
  }
  return wrapper;
}

function updateToolbar(): void {
  const selectedCount = selectedIds.size;
  const hasSelection = selectedCount > 0;
  exportButton.disabled = busy || !hasSelection;
  deleteSelectedButton.disabled = busy || !hasSelection;
  importButton.disabled = busy;
  addButton.disabled = busy;
  addEmptyButton.disabled = busy;
  selectAll.disabled = busy || items.length === 0;
  selectAll.checked = items.length > 0 && selectedCount === items.length;
  selectAll.indeterminate = selectedCount > 0 && selectedCount < items.length;
  exportButton.title = hasSelection
    ? `Экспортировать выбранные вкладки: ${selectedCount}`
    : "Выберите вкладки для экспорта";
  deleteSelectedButton.title = hasSelection
    ? `Удалить выбранные вкладки: ${selectedCount}`
    : "Выберите вкладки для удаления";

  for (const checkbox of rows.querySelectorAll<HTMLInputElement>("input[data-select]")) {
    checkbox.disabled = busy;
  }
  for (const button of rows.querySelectorAll<HTMLButtonElement>("[data-action]")) {
    button.disabled = busy;
  }
}

function setBusy(value: boolean): void {
  busy = value;
  updateToolbar();
}

async function openEditor(item: SavedTab | null): Promise<void> {
  let proxyOptionsError: string | null = null;
  try {
    proxyOptions = await api.listProxyOptions();
  } catch (error) {
    proxyOptions = [];
    proxyOptionsError = errorMessage(error);
  }
  editingId = item?.id ?? null;
  editTitle.textContent = item ? "Изменить вкладку" : "Новая вкладка";
  editName.value = item?.title ?? "";
  editUrl.value = item?.url ?? "";
  editDescription.value = item?.description ?? "";
  const privacy = item?.privacy ?? emptyTabPrivacySettings();
  editTimezone.value = privacy.identity.timezone ?? "";
  editLocale.value = privacy.identity.locale ?? "";
  editLanguages.value = privacy.identity.languages.join(", ");
  editFingerprintEnabled.checked = privacy.fingerprint.enabled;
  editFingerprintSeed = privacy.fingerprint.seed || createSeed();
  editFingerprintStatus.textContent = privacy.fingerprint.enabled
    ? "Включён: Canvas/WebGL/Audio с фиксированным seed."
    : "";
  editProxyEnabled.checked = item?.proxy?.enabled ?? false;
  const mode = item?.proxy?.mode ?? "any";
  for (const input of proxyModeInputs) {
    input.checked = input.value === mode;
  }
  editProxyId.replaceChildren();
  if (proxyOptions.length === 0) {
    editProxyId.append(new Option("Нет доступных прокси", ""));
  } else {
    for (const option of proxyOptions) {
      editProxyId.append(new Option(proxyOptionLabel(option), option.id));
    }
  }
  const currentProxyId = item?.proxy?.proxyId ?? null;
  if (
    currentProxyId &&
    !proxyOptions.some((option) => option.id === currentProxyId)
  ) {
    editProxyId.append(new Option("Прокси не найден", currentProxyId));
  }
  editProxyId.value = currentProxyId ?? "";
  clearEditError();
  editDialog.showModal();
  updateEditProxyControls();
  if (proxyOptionsError) {
    showEditError("Не удалось загрузить список прокси: " + proxyOptionsError);
  }
  editName.focus();
}

async function saveEdit(): Promise<void> {
  if (busy) return;
  const input: SavedTabInput = {
    title: editName.value.trim(),
    url: editUrl.value.trim(),
    description: editDescription.value.trim(),
    proxy: {
      enabled: editProxyEnabled.checked,
      mode: currentProxyMode(),
      proxyId:
        currentProxyMode() === "manual"
          ? editProxyId.value || null
          : null
    },
    privacy: buildPrivacyInput()
  };
  if (!input.title) return showEditError("Укажите название вкладки.");
  if (!input.url) return showEditError("Укажите ссылку вкладки.");
  if (
    input.proxy?.enabled &&
    input.proxy.mode === "manual" &&
    !input.proxy.proxyId
  ) {
    return showEditError("Выберите прокси или переключитесь на «Любые прокси».");
  }
  setBusy(true);
  setEditDisabled(true);
  try {
    if (editingId) await api.update(editingId, input);
    else await api.create(input);
    editDialog.close();
    editingId = null;
    clearEditError();
    await refresh();
  } catch (error) {
    showEditError(errorMessage(error));
  } finally {
    busy = false;
    setEditDisabled(false);
    updateToolbar();
  }
}

function setEditDisabled(value: boolean): void {
  editName.disabled = value;
  editUrl.disabled = value;
  editDescription.disabled = value;
  editProxyEnabled.disabled = value;
  editTimezone.disabled = value;
  editLocale.disabled = value;
  editLanguages.disabled = value;
  editFingerprintEnabled.disabled = value;
  editFingerprintReset.disabled = value;
  if (value) {
    for (const input of proxyModeInputs) input.disabled = true;
    editProxyId.disabled = true;
    editProxyControls.classList.add("is-disabled");
  } else {
    updateEditProxyControls();
  }
  editCancel.disabled = value;
  element<HTMLButtonElement>("edit-save").disabled = value;
}

function currentProxyMode(): TabProxyMode {
  return proxyModeInputs.find((input) => input.checked)?.value === "manual"
    ? "manual"
    : "any";
}

function updateEditProxyControls(): void {
  const enabled = editProxyEnabled.checked;
  const mode = currentProxyMode();
  editProxyControls.classList.toggle("is-disabled", !enabled);
  for (const input of proxyModeInputs) input.disabled = !enabled;
  editProxyId.disabled = !enabled || mode !== "manual";
  editProxyManual.hidden = mode !== "manual";
  if (proxyOptions.length === 0) {
    editProxyNote.textContent =
      "Список прокси пуст. Добавьте прокси в разделе «Прокси».";
  } else if (!enabled) {
    editProxyNote.textContent =
      "Прокси не используется для этой вкладки.";
  } else if (mode === "any") {
    editProxyNote.textContent =
      "При сбое приложение автоматически выберет другой прокси из списка.";
  } else {
    editProxyNote.textContent =
      "Прокси из списка применяется только к этой вкладке.";
  }
  updateEditPrivacyControls();
}

function buildPrivacyInput(): {
  identity: {
    timezone: string | null;
    locale: string | null;
    languages: string[];
  };
  fingerprint: { enabled: boolean; seed: string };
} {
  return {
    identity: {
      timezone: editTimezone.value.trim() || null,
      locale: editLocale.value.trim() || null,
      languages: parseLanguages(editLanguages.value)
    },
    fingerprint: {
      enabled: editFingerprintEnabled.checked,
      seed: editFingerprintSeed || createSeed()
    }
  };
}

function updateEditPrivacyControls(): void {
  const proxyEnabled = editProxyEnabled.checked;
  const hasTimezone = editTimezone.value.trim().length > 0;
  const hasLocale = editLocale.value.trim().length > 0;
  editWebRtcNote.textContent = proxyEnabled
    ? "WebRTC заблокирован, пока у вкладки включён прокси; видеосвязь может не работать."
    : "WebRTC не блокируется: прокси у вкладки выключен.";
  if (!proxyEnabled) {
    editPrivacyNote.textContent =
      "Пустые поля используют системные значения. Параметры относятся только к этой вкладке.";
  } else if (!hasTimezone || !hasLocale) {
    editPrivacyNote.textContent =
      "Для прокси-вкладки не заданы часовой пояс или локаль: они останутся системными и могут не совпасть с регионом прокси.";
  } else {
    editPrivacyNote.textContent =
      "Часовой пояс, локаль и языки применяются к вкладке вместе с прокси.";
  }
}

function parseLanguages(value: string): string[] {
  const result: string[] = [];
  for (const part of value.split(/[,\s]+/)) {
    const language = part.trim();
    if (language && !result.includes(language)) result.push(language);
  }
  return result;
}

function createSeed(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

function proxyOptionLabel(option: ProxyOption): string {
  const host = option.host.includes(":") ? `[${option.host}]` : option.host;
  const login = option.username ? ` · ${option.username}` : "";
  return `${PROXY_TYPE_LABELS[option.type]} · ${host}:${option.port}${login}`;
}

function askDelete(ids: string[]): void {
  const targets = items.filter((entry) => ids.includes(entry.id));
  if (targets.length === 0) return;
  deleteIds = targets.map((entry) => entry.id);
  deleteTitle.textContent =
    targets.length === 1 ? "Удалить вкладку?" : "Удалить выбранные вкладки?";
  deleteText.textContent =
    targets.length === 1
      ? `Вкладка «${targets[0].title}» будет удалена вместе с её памятью правой колонки.`
      : `Будут удалены выбранные вкладки (${targets.length}) вместе с их памятью правой колонки.`;
  deleteDialog.returnValue = "";
  deleteDialog.showModal();
}

async function removeTabs(ids: string[]): Promise<void> {
  if (busy || ids.length === 0) return;
  setBusy(true);
  try {
    if (ids.length === 1) await api.remove(ids[0]);
    else await api.removeMany(ids);
    for (const id of ids) selectedIds.delete(id);
    await refresh();
  } catch (error) {
    showError(errorMessage(error));
  } finally {
    setBusy(false);
  }
}

async function exportTabs(): Promise<void> {
  if (busy || selectedIds.size === 0) return;
  const ids = Array.from(selectedIds);
  setBusy(true);
  try {
    const result = await api.exportSelected(ids);
    if (!result.canceled) {
      showStatus(`Экспортировано вкладок: ${result.count}`);
    }
  } catch (error) {
    showError(errorMessage(error));
  } finally {
    setBusy(false);
  }
}

async function importTabs(): Promise<void> {
  if (busy) return;
  setBusy(true);
  try {
    const result = await api.importFile();
    if (!result.canceled) {
      const skipped = result.skipped > 0
        ? `, пропущено: ${result.skipped}`
        : "";
      showStatus(`Импортировано вкладок: ${result.added}${skipped}`);
      await refresh();
    }
  } catch (error) {
    showError(errorMessage(error));
  } finally {
    setBusy(false);
  }
}

async function openTab(id: string): Promise<void> {
  if (busy) return;
  clearError();
  try {
    await api.open(id);
  } catch (error) {
    showError(errorMessage(error));
  }
}

function showError(message: string): void {
  clearStatus();
  errorBanner.textContent = message;
  errorBanner.hidden = false;
}

function clearError(): void {
  errorBanner.hidden = true;
  errorBanner.textContent = "";
}

function showStatus(message: string): void {
  clearStatus();
  statusBanner.textContent = message;
  statusBanner.hidden = false;
  statusTimer = window.setTimeout(() => clearStatus(), 5000);
}

function clearStatus(): void {
  if (statusTimer !== undefined) {
    window.clearTimeout(statusTimer);
    statusTimer = undefined;
  }
  statusBanner.hidden = true;
  statusBanner.textContent = "";
}

function showEditError(message: string): void {
  editError.textContent = message;
  editError.hidden = false;
}

function clearEditError(): void {
  editError.hidden = true;
  editError.textContent = "";
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(date);
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function pauseLabel(value: string | null): string {
  if (!value) return "—";
  const expiry = Date.parse(value);
  if (!Number.isFinite(expiry) || expiry <= Date.now()) return "—";
  return `На паузе до ${formatDateTime(value)}`;
}

function schedulePauseRefresh(): void {
  if (pauseTimer !== undefined) {
    window.clearTimeout(pauseTimer);
    pauseTimer = undefined;
  }
  const now = Date.now();
  let nextExpiry = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (!item.pauseUntil) continue;
    const expiry = Date.parse(item.pauseUntil);
    if (Number.isFinite(expiry) && expiry > now) {
      nextExpiry = Math.min(nextExpiry, expiry);
    }
  }
  if (!Number.isFinite(nextExpiry)) return;
  const delay = Math.max(50, Math.min(nextExpiry - now + 50, 2_147_483_000));
  pauseTimer = window.setTimeout(() => {
    pauseTimer = undefined;
    render();
  }, delay);
}

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return "Не удалось выполнить действие.";
  const withoutIpcPrefix = error.message.replace(
    /^Error invoking remote method '[^']+':\s*/,
    ""
  );
  return withoutIpcPrefix.replace(/^Error:\s*/, "");
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error("Не найден элемент интерфейса: " + id);
  return found as T;
}

function iconButton(
  action: string,
  label: string,
  icon: string,
  danger = false
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = danger ? "icon-action danger-icon" : "icon-action";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.dataset.action = action;
  button.innerHTML = icon;
  return button;
}

const EDIT_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m4 20 4.2-1 10.4-10.4-3.2-3.2L5 15.8 4 20Z"/>
    <path d="m13.7 6.1 3.2 3.2"/>
  </svg>
`;

const DELETE_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13"/>
    <path d="M10 11v5M14 11v5"/>
  </svg>
`;

const GLOBE_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9"/>
    <path d="M3 12h18M12 3c3.1 3.7 3.1 14.3 0 18M12 3c-3.1 3.7-3.1 14.3 0 18"/>
  </svg>
`;
