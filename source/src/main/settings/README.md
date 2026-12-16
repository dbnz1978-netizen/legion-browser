# Settings

## Назначение

Хранение пользовательских настроек в переносимом каталоге данных.

## Состав

- `settings-store.ts` — чтение, проверка и запись `settings.json`.

## Интерфейсы

- `new SettingsStore(filePath)`;
- `load(): Promise<void>`;
- `getSettings(): AppSettings`;
- `updateSettings(next: AppSettings): Promise<AppSettings>`.

## Зависимости

`node:fs/promises`, `node:path`, типы `src/shared/browser-api.ts` и
`src/shared/search-engines.ts`.

## Взаимодействие

Экземпляр создаётся в `app-lifecycle.ts` для файла
`<userData>/settings.json`. Его читают NavigationService (через IPC) и панель
настроек. Изменение сохраняется и сразу становится доступным навигации.

## Конфигурация

Формат файла:

```json
{ "searchEngine": "yandex" }
```

Допустимые значения: `yandex`, `google`, `bing`. При отсутствии или повреждении
файла используются значения по умолчанию (Яндекс). Запись выполняется без
временного файла и рассчитана на один процесс.

## Ограничения

В версии 0.1.0 хранится только поисковая система. Настройки окна, темы и
профилей не сохраняются.
