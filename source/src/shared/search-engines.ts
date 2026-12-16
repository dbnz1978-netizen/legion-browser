export type SearchEngineId = "yandex" | "google" | "bing";

export interface SearchEngineDefinition {
  readonly id: SearchEngineId;
  readonly label: string;
  readonly searchUrl: string;
}

export const SEARCH_ENGINES: readonly SearchEngineDefinition[] = [
  { id: "yandex", label: "Яндекс", searchUrl: "https://yandex.ru/search/?text=" },
  { id: "google", label: "Google", searchUrl: "https://www.google.com/search?q=" },
  { id: "bing", label: "Bing", searchUrl: "https://www.bing.com/search?q=" }
];

export const DEFAULT_SEARCH_ENGINE_ID: SearchEngineId = "yandex";

export function isSearchEngineId(value: unknown): value is SearchEngineId {
  return (
    typeof value === "string" &&
    SEARCH_ENGINES.some((engine) => engine.id === value)
  );
}

export function getSearchEngine(id: SearchEngineId): SearchEngineDefinition {
  return SEARCH_ENGINES.find((engine) => engine.id === id) ?? SEARCH_ENGINES[0];
}
