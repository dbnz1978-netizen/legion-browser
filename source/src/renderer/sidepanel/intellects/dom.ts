export function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Не найден элемент #${id}.`);
  }
  return element as T;
}

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return "Неизвестная ошибка.";
  const marker = "Error: ";
  const index = error.message.lastIndexOf(marker);
  const message = index >= 0 ? error.message.slice(index + marker.length) : error.message;
  return message.length > 500 ? `${message.slice(0, 497)}…` : message;
}
