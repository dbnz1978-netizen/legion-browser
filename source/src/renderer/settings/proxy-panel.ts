import {
  PROXY_TYPES,
  PROXY_TYPE_LABELS,
  type ProxyCheckResult,
  type ProxyInput,
  type ProxyRecord,
  type ProxyType
} from "../../shared/proxy-api.js";

const CHECK_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m5 12 4 4L19 6"/>
  </svg>
`;

const DELETE_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13"/>
    <path d="M10 11v5M14 11v5"/>
  </svg>
`;

const CHECKING_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
    <path d="M12 3a9 9 0 1 1-8.3 5.5"/>
    <path d="M3 4v5h5"/>
  </svg>
`;

interface DraftProxy {
  type: ProxyType;
  host: string;
  port: string;
  username: string;
  password: string;
}

export async function initProxyPanel(): Promise<void> {
  const rows = element<HTMLTableSectionElement>("proxy-rows");
  const selectAll = element<HTMLInputElement>("select-all-proxies");
  const addButton = element<HTMLButtonElement>("add-proxy");
  const checkButton = element<HTMLButtonElement>("check-selected");
  const deleteButton = element<HTMLButtonElement>("delete-selected");
  const exportButton = element<HTMLButtonElement>("export-selected");
  const importButton = element<HTMLButtonElement>("import-proxies");
  const summary = element<HTMLElement>("proxy-summary");
  const message = element<HTMLElement>("proxy-message");
  const massInput = element<HTMLTextAreaElement>("mass-proxies");
  const massButton = element<HTMLButtonElement>("mass-add");

  let items: ProxyRecord[] = [];
  const selected = new Set<string>();
  const checkResults = new Map<string, ProxyCheckResult>();
  const checking = new Set<string>();
  let draft: DraftProxy | null = null;
  let messageTimer: number | null = null;

  addButton.addEventListener("click", () => {
    if (draft) {
      focusDraftHost();
      return;
    }
    draft = { type: "http", host: "", port: "", username: "", password: "" };
    render();
    focusDraftHost();
  });

  selectAll.addEventListener("change", () => {
    selected.clear();
    if (selectAll.checked) {
      for (const item of items) selected.add(item.id);
    }
    for (const row of rows.querySelectorAll<HTMLTableRowElement>(
      "tr[data-proxy-id]"
    )) {
      const checkbox = row.querySelector<HTMLInputElement>(".row-select");
      if (checkbox) checkbox.checked = selected.has(row.dataset.proxyId ?? "");
    }
    updateToolbar();
  });

  checkButton.addEventListener("click", () => {
    void checkIds([...selected]);
  });
  deleteButton.addEventListener("click", () => {
    void deleteIds([...selected]);
  });
  exportButton.addEventListener("click", () => {
    void exportSelected([...selected]);
  });
  importButton.addEventListener("click", () => {
    void importFile();
  });
  massInput.addEventListener("input", updateToolbar);
  massButton.addEventListener("click", () => {
    void addMass();
  });

  await refresh();

  function dispose(): void {
    if (messageTimer !== null) window.clearTimeout(messageTimer);
  }

  window.addEventListener("beforeunload", dispose, { once: true });

  async function refresh(): Promise<void> {
    try {
      items = await window.proxies.list();
      const known = new Set(items.map((item) => item.id));
      for (const id of [...selected]) {
        if (!known.has(id)) selected.delete(id);
      }
      for (const id of [...checkResults.keys()]) {
        if (!known.has(id)) checkResults.delete(id);
      }
      for (const id of [...checking]) {
        if (!known.has(id)) checking.delete(id);
      }
      render();
    } catch (error) {
      showError(error);
    }
  }

  function render(): void {
    const fragment = document.createDocumentFragment();
    if (draft) fragment.append(createDraftRow());
    for (const item of items) {
      fragment.append(createRow(item));
    }
    if (items.length === 0 && !draft) {
      const emptyRow = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 8;
      const empty = document.createElement("div");
      empty.className = "proxy-empty";
      empty.textContent =
        "Список прокси пуст. Добавьте строку или вставьте список в поле массового добавления.";
      cell.append(empty);
      emptyRow.append(cell);
      fragment.append(emptyRow);
    }
    rows.replaceChildren(fragment);
    updateToolbar();
  }

  function createRow(item: ProxyRecord): HTMLTableRowElement {
    const row = document.createElement("tr");
    row.dataset.proxyId = item.id;
    row.classList.toggle("is-checking", checking.has(item.id));

    const selectCell = document.createElement("td");
    selectCell.className = "proxy-select-cell";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "row-select";
    checkbox.checked = selected.has(item.id);
    checkbox.setAttribute(
      "aria-label",
      `Выбрать прокси ${item.host}:${item.port}`
    );
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selected.add(item.id);
      else selected.delete(item.id);
      updateToolbar();
    });
    selectCell.append(checkbox);

    const typeCell = document.createElement("td");
    const typeSelect = document.createElement("select");
    typeSelect.className = "proxy-field";
    typeSelect.setAttribute("aria-label", "Тип прокси");
    for (const type of PROXY_TYPES) {
      const option = new Option(PROXY_TYPE_LABELS[type], type);
      typeSelect.append(option);
    }
    typeSelect.value = item.type;

    const hostInput = createFieldInput("text", item.host, "Хост прокси");
    const portInput = createFieldInput("text", String(item.port), "Порт прокси");
    portInput.inputMode = "numeric";
    const usernameInput = createFieldInput("text", item.username, "Логин прокси");
    const passwordInput = createFieldInput(
      "password",
      item.password,
      "Пароль прокси"
    );
    passwordInput.autocomplete = "off";

    const statusCell = document.createElement("td");
    const status = document.createElement("span");
    status.className = "proxy-status";
    statusCell.append(status);
    updateStatusCell(status, item.id);

    const actionsCell = document.createElement("td");
    actionsCell.className = "proxy-actions-cell";
    const actions = document.createElement("div");
    actions.className = "proxy-actions";
    const checkAction = createIconButton(
      "Проверить прокси",
      checking.has(item.id) ? CHECKING_ICON : CHECK_ICON,
      () => void checkIds([item.id])
    );
    if (checking.has(item.id)) checkAction.disabled = true;
    const deleteAction = createIconButton(
      "Удалить прокси",
      DELETE_ICON,
      () => void deleteIds([item.id]),
      "danger-icon"
    );
    actions.append(checkAction, deleteAction);
    actionsCell.append(actions);

    const save = (): void => {
      const input: ProxyInput = {
        type: typeSelect.value as ProxyType,
        host: hostInput.value,
        port: Number(portInput.value.trim()),
        username: usernameInput.value,
        password: passwordInput.value
      };
      clearCheck(item.id);
      void updateItem(item.id, input);
    };
    typeSelect.addEventListener("change", save);
    for (const input of [hostInput, portInput, usernameInput, passwordInput]) {
      input.addEventListener("change", save);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          input.blur();
        }
      });
    }

    typeCell.append(typeSelect);
    row.append(
      selectCell,
      typeCell,
      cellWith(hostInput),
      cellWith(portInput),
      cellWith(usernameInput),
      cellWith(passwordInput),
      statusCell,
      actionsCell
    );
    return row;
  }

  function createDraftRow(): HTMLTableRowElement {
    const current = draft;
    if (!current) throw new Error("Не найден черновик прокси.");
    const row = document.createElement("tr");
    row.className = "is-draft";

    const typeSelect = document.createElement("select");
    typeSelect.className = "proxy-field";
    for (const type of PROXY_TYPES) {
      typeSelect.append(new Option(PROXY_TYPE_LABELS[type], type));
    }
    typeSelect.value = current.type;
    typeSelect.addEventListener("change", () => {
      if (draft) draft.type = typeSelect.value as ProxyType;
    });

    const hostInput = createFieldInput("text", current.host, "Хост прокси");
    const portInput = createFieldInput("text", current.port, "Порт прокси");
    portInput.inputMode = "numeric";
    const usernameInput = createFieldInput("text", current.username, "Логин прокси");
    const passwordInput = createFieldInput("password", current.password, "Пароль прокси");

    const bind = (
      input: HTMLInputElement,
      key: "host" | "port" | "username" | "password"
    ): void => {
      input.addEventListener("input", () => {
        if (draft) draft[key] = input.value;
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") void saveDraft();
      });
    };
    bind(hostInput, "host");
    bind(portInput, "port");
    bind(usernameInput, "username");
    bind(passwordInput, "password");

    const emptyCell = document.createElement("td");
    emptyCell.className = "proxy-select-cell";
    emptyCell.textContent = "—";

    const statusCell = document.createElement("td");
    const status = document.createElement("span");
    status.className = "proxy-status is-pending";
    status.textContent = "Новая";
    statusCell.append(status);

    const actionsCell = document.createElement("td");
    actionsCell.className = "proxy-actions-cell";
    const actions = document.createElement("div");
    actions.className = "proxy-actions";
    const saveAction = createIconButton(
      "Сохранить прокси",
      CHECK_ICON,
      () => void saveDraft()
    );
    const cancelAction = createIconButton(
      "Отменить добавление",
      DELETE_ICON,
      () => {
        draft = null;
        render();
      },
      "danger-icon"
    );
    actions.append(saveAction, cancelAction);
    actionsCell.append(actions);

    row.append(
      emptyCell,
      cellWith(typeSelect),
      cellWith(hostInput),
      cellWith(portInput),
      cellWith(usernameInput),
      cellWith(passwordInput),
      statusCell,
      actionsCell
    );
    return row;
  }

  function focusDraftHost(): void {
    const input = rows.querySelector<HTMLInputElement>(
      "tr.is-draft input[aria-label='Хост прокси']"
    );
    input?.focus();
  }

  async function saveDraft(): Promise<void> {
    if (!draft) return;
    const input: ProxyInput = {
      type: draft.type,
      host: draft.host,
      port: Number(draft.port.trim()),
      username: draft.username,
      password: draft.password
    };
    try {
      await window.proxies.create(input);
      draft = null;
      await refresh();
      showMessage("Прокси добавлен.");
    } catch (error) {
      showError(error);
    }
  }

  async function updateItem(id: string, input: ProxyInput): Promise<void> {
    try {
      const updated = await window.proxies.update(id, input);
      const index = items.findIndex((item) => item.id === id);
      if (index >= 0) items[index] = updated;
      const row = rows.querySelector<HTMLTableRowElement>(
        `tr[data-proxy-id="${CSS.escape(id)}"]`
      );
      if (row) {
        const status = row.querySelector<HTMLElement>(".proxy-status");
        if (status) updateStatusCell(status, id);
      }
    } catch (error) {
      showError(error);
      await refresh();
    }
  }

  async function deleteIds(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      await window.proxies.removeMany(ids);
      for (const id of ids) {
        selected.delete(id);
        checkResults.delete(id);
        checking.delete(id);
      }
      await refresh();
      showMessage(
        ids.length === 1 ? "Прокси удалён." : `Удалено прокси: ${ids.length}.`
      );
    } catch (error) {
      showError(error);
    }
  }

  async function exportSelected(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      const result = await window.proxies.exportSelected(ids);
      if (!result.canceled) {
        showMessage(`Экспортировано прокси: ${result.count}.`);
      }
    } catch (error) {
      showError(error);
    }
  }

  async function importFile(): Promise<void> {
    try {
      const result = await window.proxies.importFile();
      if (result.canceled) return;
      await refresh();
      if (result.errors.length > 0) {
        showImportResult(result.added, result.errors);
      } else {
        showMessage(`Импортировано прокси: ${result.added}.`);
      }
    } catch (error) {
      showError(error);
    }
  }

  async function addMass(): Promise<void> {
    const text = massInput.value.trim();
    if (!text) return;
    try {
      const result = await window.proxies.importText(text);
      if (result.added > 0) {
        massInput.value = "";
        await refresh();
      }
      if (result.errors.length > 0) {
        showImportResult(result.added, result.errors);
      } else if (result.added > 0) {
        showMessage(`Добавлено прокси: ${result.added}.`);
      }
      updateToolbar();
    } catch (error) {
      showError(error);
    }
  }

  async function checkIds(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const pending = ids.filter((id) => !checking.has(id));
    if (pending.length === 0) return;
    for (const id of pending) {
      checking.add(id);
      updateCheckingRow(id);
    }
    updateToolbar();
    try {
      const results = await window.proxies.check(pending);
      for (const result of results) {
        checkResults.set(result.id, result);
      }
      for (const id of pending) {
        checking.delete(id);
        updateCheckingRow(id);
      }
    } catch (error) {
      for (const id of pending) checking.delete(id);
      for (const id of pending) updateCheckingRow(id);
      showError(error);
    } finally {
      updateToolbar();
      updateAllCheckBoxes();
    }
  }

  function updateCheckingRow(id: string): void {
    const row = rows.querySelector<HTMLTableRowElement>(
      `tr[data-proxy-id="${CSS.escape(id)}"]`
    );
    if (!row) return;
    row.classList.toggle("is-checking", checking.has(id));
    const status = row.querySelector<HTMLElement>(".proxy-status");
    if (status) updateStatusCell(status, id);
    const checkButton = row.querySelector<HTMLButtonElement>(
      "button[title='Проверить прокси']"
    );
    if (checkButton) {
      checkButton.disabled = checking.has(id);
      checkButton.innerHTML = checking.has(id) ? CHECKING_ICON : CHECK_ICON;
    }
  }

  function clearCheck(id: string): void {
    checkResults.delete(id);
    const row = rows.querySelector<HTMLTableRowElement>(
      `tr[data-proxy-id="${CSS.escape(id)}"]`
    );
    const status = row?.querySelector<HTMLElement>(".proxy-status");
    if (status) updateStatusCell(status, id);
  }

  function updateStatusCell(target: HTMLElement, id: string): void {
    target.classList.remove("is-ok", "is-error", "is-pending");
    target.removeAttribute("title");
    if (checking.has(id)) {
      target.classList.add("is-pending");
      target.textContent = "Проверка…";
      return;
    }
    const result = checkResults.get(id);
    if (!result) {
      target.textContent = "—";
      return;
    }
    if (result.ok) {
      target.classList.add("is-ok");
      target.textContent = result.latencyMs === null
        ? "OK"
        : `OK · ${result.latencyMs} мс`;
      return;
    }
    target.classList.add("is-error");
    target.textContent = result.message ?? "Ошибка";
    target.title = result.message ?? "Ошибка проверки";
  }

  function updateToolbar(): void {
    const forRows = items.map((item) => item.id);
    const allSelected =
      forRows.length > 0 && forRows.every((id) => selected.has(id));
    selectAll.checked = allSelected;
    selectAll.indeterminate =
      selected.size > 0 && selected.size < forRows.length;
    selectAll.disabled = forRows.length === 0;
    const hasSelection = selected.size > 0;
    checkButton.disabled = !hasSelection;
    deleteButton.disabled = !hasSelection;
    exportButton.disabled = !hasSelection;
    massButton.disabled = massInput.value.trim().length === 0;
    summary.textContent = `Всего: ${forRows.length} · выбрано: ${selected.size}`;
  }

  function updateAllCheckBoxes(): void {
    for (const row of rows.querySelectorAll<HTMLTableRowElement>(
      "tr[data-proxy-id]"
    )) {
      const checkbox = row.querySelector<HTMLInputElement>(".row-select");
      if (checkbox) checkbox.checked = selected.has(row.dataset.proxyId ?? "");
    }
  }

  function showMessage(text: string): void {
    if (messageTimer !== null) window.clearTimeout(messageTimer);
    message.hidden = false;
    message.classList.remove("is-error");
    message.textContent = text;
    message.scrollTop = 0;
    messageTimer = window.setTimeout(() => {
      message.hidden = true;
      messageTimer = null;
    }, 4500);
  }

  function showError(error: unknown): void {
    if (messageTimer !== null) window.clearTimeout(messageTimer);
    message.hidden = false;
    message.classList.add("is-error");
    message.textContent = cleanError(error);
    message.scrollTop = 0;
    messageTimer = null;
  }

  function showImportResult(
    added: number,
    errors: Array<{ line: number; message: string }>
  ): void {
    if (messageTimer !== null) window.clearTimeout(messageTimer);
    message.hidden = false;
    message.classList.add("is-error");
    const lines = [
      `Добавлено прокси: ${added}. Ошибок: ${errors.length}.`,
      ...errors.map((error) => `Строка ${error.line}: ${error.message}`)
    ];
    message.textContent = lines.join("\n");
    message.scrollTop = 0;
    messageTimer = null;
  }
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error("Не найден элемент настроек: " + id);
  return found as T;
}

function cellWith(control: HTMLElement): HTMLTableCellElement {
  const cell = document.createElement("td");
  cell.append(control);
  return cell;
}

function createFieldInput(
  type: "text" | "password",
  value: string,
  label: string
): HTMLInputElement {
  const input = document.createElement("input");
  input.type = type;
  input.className = "proxy-field";
  input.value = value;
  input.spellcheck = false;
  input.setAttribute("aria-label", label);
  return input;
}

function createIconButton(
  title: string,
  icon: string,
  action: () => void,
  extraClass = ""
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `icon-action ${extraClass}`.trim();
  button.title = title;
  button.setAttribute("aria-label", title);
  button.innerHTML = icon;
  button.addEventListener("click", action);
  return button;
}

function cleanError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^Error:\s*/i, "");
}
