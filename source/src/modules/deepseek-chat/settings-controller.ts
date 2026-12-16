import type { ModuleHostApi } from "../../shared/module-host-api.js";
import {
  fetchBalance,
  fetchModels
} from "./deepseek-api.js";
import {
  chooseEffort,
  chooseModel
} from "./models.js";
import { SettingsView } from "./settings-view.js";
import type {
  DeepSeekBalance,
  DeepSeekModel,
  TotalUsage
} from "./types.js";
import { errorText } from "./ui.js";

export interface SettingsControllerCallbacks {
  onSettingsChange(model: string, effort: string): void;
  onChanged(): void;
  onResetUsage(): void;
}

export class SettingsController {
  private readonly view: SettingsView;
  private models: DeepSeekModel[] = [];
  private modelsLoading = false;
  private modelsError = "";
  private balance: DeepSeekBalance | null = null;
  private balanceLoading = false;
  private balanceError = "";
  private hasKeyValue: boolean;
  private keyHintValue: string;
  private selectedModel: string;
  private selectedEffort: string;
  private modelSequence = 0;
  private balanceSequence = 0;

  constructor(
    private readonly host: ModuleHostApi,
    private readonly callbacks: SettingsControllerCallbacks,
    settingsLabel: string,
    initialHasKey: boolean,
    initialHint: string,
    initialModel: string,
    initialEffort: string
  ) {
    this.hasKeyValue = initialHasKey;
    this.keyHintValue = initialHint;
    this.selectedModel = initialModel;
    this.selectedEffort = initialEffort;
    this.view = new SettingsView({
      onSaveKey: (key) => this.saveKey(key),
      onModelChange: (modelId) => this.changeModel(modelId),
      onEffortChange: (effort) => this.changeEffort(effort),
      onRefreshModels: () => void this.refreshModels(),
      onRefreshBalance: () => void this.refreshBalance(),
      onResetUsage: () => this.callbacks.onResetUsage()
    });
    this.view.setTitle(settingsLabel);
    this.view.setKeyStatus(this.hasKeyValue, this.keyHintValue);
  }

  get hasKey(): boolean {
    return this.hasKeyValue;
  }

  get model(): string {
    return this.selectedModel;
  }

  get effort(): string {
    return this.selectedEffort;
  }

  get supportsImages(): boolean {
    const info = this.models.find((model) => model.id === this.selectedModel);
    if (
      info?.inputModalities.some((value) =>
        /image|vision/i.test(value)
      )
    ) {
      return true;
    }
    return this.selectedModel === "deepseek-flash";
  }

  get modelsLoadingNow(): boolean {
    return this.modelsLoading;
  }

  get modelsErrorText(): string {
    return this.modelsError;
  }

  get balanceValue(): DeepSeekBalance | null {
    return this.balance;
  }

  get balanceLoadingNow(): boolean {
    return this.balanceLoading;
  }

  get balanceErrorText(): string {
    return this.balanceError;
  }

  hasSelectedModel(): boolean {
    if (!this.selectedModel.trim()) return false;
    if (!this.models.length) return true;
    return this.models.some((model) => model.id === this.selectedModel);
  }

  setUsage(usage: TotalUsage): void {
    this.view.setUsage(usage);
  }

  loadInitial(): void {
    this.updateViews();
    if (!this.hasKeyValue) return;
    void this.refreshModels();
    void this.refreshBalance();
  }

  open(): void {
    this.view.open();
    this.view.setKeyStatus(this.hasKeyValue, this.keyHintValue);
    this.updateViews();
    void this.refreshKeyStatus();
    if (!this.hasKeyValue) return;
    if (!this.modelsLoading) void this.refreshModels();
    if (!this.balanceLoading) void this.refreshBalance();
  }

  private async refreshKeyStatus(): Promise<void> {
    if (typeof this.host.getKeyStatus !== "function") return;
    try {
      const status = await this.host.getKeyStatus();
      const hadKey = this.hasKeyValue;
      this.hasKeyValue = status.hasKey;
      this.keyHintValue = status.hint;
      this.view.setKeyStatus(status.hasKey, status.hint);
      this.updateViews();
      this.callbacks.onChanged();
      if (!hadKey && status.hasKey) {
        void this.refreshModels();
        void this.refreshBalance();
      }
    } catch {
      // The key status is refreshed on the next settings open.
    }
  }

  async refreshModels(): Promise<void> {
    const sequence = ++this.modelSequence;
    if (!this.hasKeyValue) {
      this.models = [];
      this.modelsError = "";
      this.modelsLoading = false;
      this.updateViews();
      this.callbacks.onChanged();
      return;
    }
    this.modelsLoading = true;
    this.modelsError = "";
    this.updateViews();
    this.callbacks.onChanged();
    try {
      const models = await fetchModels(this.host);
      if (sequence !== this.modelSequence) return;
      if (!models.length) {
        this.models = [];
        this.modelsError = "DeepSeek не вернул доступные модели.";
        return;
      }
      this.models = models;
      this.applySelectionAfterModels();
    } catch (error) {
      if (sequence !== this.modelSequence) return;
      this.modelsError = errorText(error);
    } finally {
      if (sequence === this.modelSequence) {
        this.modelsLoading = false;
        this.updateViews();
        this.callbacks.onChanged();
      }
    }
  }

  async refreshBalance(): Promise<void> {
    const sequence = ++this.balanceSequence;
    if (!this.hasKeyValue) {
      this.balance = null;
      this.balanceError = "";
      this.balanceLoading = false;
      this.updateBalance();
      this.callbacks.onChanged();
      return;
    }
    this.balanceLoading = true;
    this.balanceError = "";
    this.updateBalance();
    this.callbacks.onChanged();
    try {
      const balance = await fetchBalance(this.host);
      if (sequence !== this.balanceSequence) return;
      this.balance = balance;
    } catch (error) {
      if (sequence !== this.balanceSequence) return;
      this.balance = null;
      this.balanceError = errorText(error);
    } finally {
      if (sequence === this.balanceSequence) {
        this.balanceLoading = false;
        this.updateBalance();
        this.callbacks.onChanged();
      }
    }
  }

  private async saveKey(key: string): Promise<void> {
    const status = await this.host.setKey(key);
    this.hasKeyValue = status.hasKey;
    this.keyHintValue = status.hint;
    this.view.setKeyStatus(status.hasKey, status.hint);
    this.models = [];
    this.modelsError = "";
    this.modelsLoading = false;
    this.balance = null;
    this.balanceError = "";
    this.balanceLoading = false;
    this.modelSequence++;
    this.balanceSequence++;
    this.updateViews();
    this.updateBalance();
    this.callbacks.onChanged();
    void this.refreshModels();
    void this.refreshBalance();
  }

  private changeModel(modelId: string): void {
    const model = this.models.find((entry) => entry.id === modelId);
    if (!model) return;
    this.selectedModel = modelId;
    this.selectedEffort = chooseEffort(model, this.selectedEffort);
    this.callbacks.onSettingsChange(this.selectedModel, this.selectedEffort);
    this.updateViews();
    this.callbacks.onChanged();
  }

  private changeEffort(effort: string): void {
    this.selectedEffort = effort;
    this.callbacks.onSettingsChange(this.selectedModel, this.selectedEffort);
    this.callbacks.onChanged();
  }

  private applySelectionAfterModels(): void {
    const model = chooseModel(this.models, this.selectedModel);
    const found = this.models.find((entry) => entry.id === model) ?? null;
    const effort = chooseEffort(found, this.selectedEffort);
    const changed = model !== this.selectedModel || effort !== this.selectedEffort;
    this.selectedModel = model;
    this.selectedEffort = effort;
    if (changed) {
      this.callbacks.onSettingsChange(model, effort);
    }
  }

  private updateViews(): void {
    this.view.setModels(
      this.models,
      this.selectedModel,
      this.selectedEffort,
      this.modelsLoading,
      this.modelsError
    );
  }

  private updateBalance(): void {
    this.view.setBalance(this.balance, this.balanceLoading, this.balanceError);
  }
}
