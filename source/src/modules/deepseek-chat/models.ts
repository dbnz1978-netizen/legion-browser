import type { DeepSeekModel } from "./types.js";

export interface EffortOption {
  value: string;
  label: string;
}

const EFFORT_LABELS: Record<string, string> = {
  minimal: "Минимальное",
  low: "Низкое",
  medium: "Среднее",
  high: "Высокое",
  xhigh: "Очень высокое",
  max: "Максимальное",
  ultra: "Максимальное"
};

export function effortLabel(value: string): string {
  return EFFORT_LABELS[value] ?? value;
}

export function getEffortOptions(model: DeepSeekModel | null): EffortOption[] {
  const advertised = model?.effort?.supportedLevels.filter(
    (level) => level !== "none"
  );
  const levels = advertised?.length
    ? advertised
    : ["low", "high", "max"];
  return levels.map((level) => ({ value: level, label: effortLabel(level) }));
}

export function chooseModel(
  models: DeepSeekModel[],
  preferred: string
): string {
  if (models.some((model) => model.id === preferred)) return preferred;
  if (models.some((model) => model.id === "deepseek-flash")) {
    return "deepseek-flash";
  }
  return models[0]?.id ?? "";
}

export function chooseEffort(
  model: DeepSeekModel | null,
  preferred: string
): string {
  const options = getEffortOptions(model);
  if (options.some((option) => option.value === preferred)) return preferred;
  const defaultLevel = model?.effort?.defaultLevel;
  if (defaultLevel && options.some((option) => option.value === defaultLevel)) {
    return defaultLevel;
  }
  if (options.some((option) => option.value === "high")) return "high";
  return options[0]?.value ?? "none";
}

export function describeModel(model: DeepSeekModel): string {
  const parts: string[] = [];
  if (model.contextWindow) {
    parts.push(
      `Контекст: ${new Intl.NumberFormat("ru-RU").format(model.contextWindow)} токенов`
    );
  }
  if (model.maxOutputTokens) {
    parts.push(
      `Ответ: до ${new Intl.NumberFormat("ru-RU").format(model.maxOutputTokens)} токенов`
    );
  }
  if (model.inputModalities.length) {
    const values = model.inputModalities.map((value) =>
      value === "image" ? "изображения" : value === "text" ? "текст" : value
    );
    parts.push(`Ввод: ${values.join(", ")}`);
  }
  return parts.join(" · ");
}
