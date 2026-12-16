import type {
  DeepSeekBalance,
  DeepSeekModel,
  TotalUsage
} from "./types.js";
import {
  describeModel,
  getEffortOptions
} from "./models.js";
import {
  cacheHitPercent,
  byId,
  createElement,
  errorText,
  formatBalanceInfo,
  formatCount,
  formatPercent,
  formatTokens
} from "./ui.js";

export interface SettingsCallbacks {
  onSaveKey(key: string): Promise<void>;
  onModelChange(modelId: string): void;
  onEffortChange(effort: string): void;
  onRefreshModels(): void;
  onRefreshBalance(): void;
  onResetUsage(): void;
}

export class SettingsView {
  private readonly dialog = byId<HTMLDialogElement>("settings-dialog");
  private readonly title = byId<HTMLHeadingElement>("settings-title");
  private readonly closeButton = byId<HTMLButtonElement>("settings-close");
  private readonly keyStatus = byId<HTMLParagraphElement>("settings-key-status");
  private readonly keyInput = byId<HTMLInputElement>("settings-key-input");
  private readonly keySave = byId<HTMLButtonElement>("settings-key-save");
  private readonly keyFeedback = byId<HTMLParagraphElement>("settings-key-feedback");
  private readonly modelStatus = byId<HTMLDivElement>("settings-models-status");
  private readonly modelSelect = byId<HTMLSelectElement>("settings-model-select");
  private readonly effortSelect = byId<HTMLSelectElement>("settings-effort-select");
  private readonly modelMeta = byId<HTMLParagraphElement>("settings-model-meta");
  private readonly modelsRefresh = byId<HTMLButtonElement>("models-refresh");
  private readonly balanceBox = byId<HTMLDivElement>("settings-balance");
  private readonly balanceRefresh = byId<HTMLButtonElement>("balance-refresh");
  private readonly usageBox = byId<HTMLDivElement>("settings-usage");
  private readonly usageReset = byId<HTMLButtonElement>("usage-reset");

  private hasKey = false;
  private savingKey = false;

  constructor(private readonly callbacks: SettingsCallbacks) {
    this.closeButton.addEventListener("click", () => this.close());
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.close();
    });
    this.keySave.addEventListener("click", () => void this.saveKey());
    this.keyInput.addEventListener("input", () => this.updateKeySaveState());
    this.keyInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.saveKey();
      }
    });
    this.modelSelect.addEventListener("change", () =>
      this.callbacks.onModelChange(this.modelSelect.value)
    );
    this.effortSelect.addEventListener("change", () =>
      this.callbacks.onEffortChange(this.effortSelect.value)
    );
    this.modelsRefresh.addEventListener("click", () =>
      this.callbacks.onRefreshModels()
    );
    this.balanceRefresh.addEventListener("click", () =>
      this.callbacks.onRefreshBalance()
    );
    this.usageReset.addEventListener("click", () =>
      this.callbacks.onResetUsage()
    );
    this.updateKeySaveState();
  }

  setTitle(value: string): void {
    this.title.textContent = value;
  }

  open(): void {
    if (!this.dialog.open) this.dialog.showModal();
    if (!this.hasKey) this.keyInput.focus();
  }

  close(): void {
    if (this.dialog.open) this.dialog.close();
  }

  setKeyStatus(hasKey: boolean, hint: string): void {
    this.hasKey = hasKey;
    this.keyStatus.textContent = hasKey
      ? `Ключ сохранён: ••••${hint || "••••"}`
      : "Ключ не задан";
    this.keyInput.placeholder = hasKey
      ? "Новый ключ заменит сохранённый"
      : "Введите ключ DeepSeek";
  }

  setModels(
    models: DeepSeekModel[],
    selectedModelId: string,
    selectedEffort: string,
    loading: boolean,
    error: string
  ): void {
    this.modelStatus.hidden = !loading && !error;
    this.modelStatus.classList.toggle("is-loading", loading);
    this.modelStatus.textContent = loading
      ? "Загрузка моделей…"
      : error;
    this.modelSelect.disabled = loading || models.length === 0;
    this.effortSelect.disabled = loading || models.length === 0;
    this.modelsRefresh.disabled = loading;
    this.modelSelect.replaceChildren();
    this.effortSelect.replaceChildren();

    if (!models.length) {
      const empty = document.createElement("option");
      empty.value = "";
      empty.textContent = "Модели не загружены";
      this.modelSelect.appendChild(empty);
      const effortEmpty = document.createElement("option");
      effortEmpty.value = "";
      effortEmpty.textContent = "—";
      this.effortSelect.appendChild(effortEmpty);
      this.modelMeta.textContent = "";
      return;
    }

    for (const model of models) {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.name;
      this.modelSelect.appendChild(option);
    }
    this.modelSelect.value = selectedModelId;
    const model = models.find((item) => item.id === selectedModelId) ?? null;
    for (const option of getEffortOptions(model)) {
      const element = document.createElement("option");
      element.value = option.value;
      element.textContent = option.label;
      this.effortSelect.appendChild(element);
    }
    this.effortSelect.value = selectedEffort;
    this.modelMeta.textContent = model ? describeModel(model) : "";
  }

  setBalance(
    balance: DeepSeekBalance | null,
    loading: boolean,
    error: string
  ): void {
    this.balanceRefresh.disabled = loading;
    this.balanceBox.replaceChildren();
    if (loading) {
      this.balanceBox.textContent = "Загрузка баланса…";
      return;
    }
    if (error) {
      const message = createElement("div", "settings-error");
      message.textContent = error;
      this.balanceBox.appendChild(message);
      return;
    }
    if (!balance) {
      this.balanceBox.textContent = "—";
      return;
    }
    if (!balance.isAvailable) {
      const warning = createElement("div", "settings-warning");
      warning.textContent = "Баланса недостаточно для запросов.";
      this.balanceBox.appendChild(warning);
    }
    if (!balance.infos.length) {
      this.balanceBox.appendChild(document.createTextNode("Данные о балансе отсутствуют."));
      return;
    }
    for (const info of balance.infos) {
      const line = createElement("div", "balance-line");
      line.textContent = formatBalanceInfo(info);
      this.balanceBox.appendChild(line);
    }
  }

  setUsage(usage: TotalUsage): void {
    const total = createElement("div", "usage-total");
    total.textContent = `${formatCount(
      usage.totalTokens,
      "токен",
      "токена",
      "токенов"
    )} · ${formatCount(usage.requests, "запрос", "запроса", "запросов")}`;
    const split = createElement("div", "usage-split");
    split.textContent = `Вход: ${formatTokens(
      usage.promptTokens
    )} · Ответ: ${formatTokens(usage.completionTokens)}`;
    const cacheTotal = usage.cacheHitTokens + usage.cacheMissTokens;
    const cachePercent = cacheHitPercent(
      usage.cacheHitTokens,
      usage.cacheMissTokens
    );
    const cache = createElement("div", "usage-split");
    cache.textContent =
      cacheTotal > 0 && cachePercent !== null
        ? `Кэш: ${formatPercent(cachePercent)} · попадание ${formatTokens(
            usage.cacheHitTokens
          )} из ${formatCount(cacheTotal, "токена", "токенов", "токенов")}`
        : "Кэш: —";
    const note = createElement("p", "settings-hint");
    note.textContent = "Локальный учёт по полю usage из ответов DeepSeek.";
    this.usageBox.replaceChildren(total, split, cache, note);
    this.usageReset.disabled =
      usage.totalTokens === 0 && usage.requests === 0;
  }

  private async saveKey(): Promise<void> {
    if (this.keySave.disabled) return;
    const key = this.keyInput.value.trim();
    this.keyFeedback.hidden = true;
    if (!key) {
      this.showKeyFeedback("Введите ключ API.", true);
      return;
    }
    this.savingKey = true;
    this.updateKeySaveState();
    try {
      await this.callbacks.onSaveKey(key);
      this.keyInput.value = "";
      this.showKeyFeedback("Ключ сохранён.", false);
    } catch (error) {
      this.showKeyFeedback(errorText(error), true);
    } finally {
      this.savingKey = false;
      this.updateKeySaveState();
    }
  }

  private updateKeySaveState(): void {
    this.keySave.disabled =
      this.savingKey || this.keyInput.value.trim().length === 0;
  }

  private showKeyFeedback(message: string, error: boolean): void {
    this.keyFeedback.textContent = message;
    this.keyFeedback.classList.toggle("is-error", error);
    this.keyFeedback.hidden = false;
  }
}
