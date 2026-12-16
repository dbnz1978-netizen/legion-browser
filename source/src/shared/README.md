# Shared

## Назначение

Общие типы, имена IPC-каналов и справочник поисковых систем для Main, Preload
и Renderer.

## Состав

- `browser-api.ts` — `BrowserApi`, `BrowserViewState` (включая
  `windowMaximized` и `sidePanelOpen`), `SidePanelLayout`, `TabViewState`
  (включая `faviconUrl`, `pauseUntil` и `isLoading`), метод
  `addActiveTabToSavedTabs` и `stop`, `AppSettings`;
- `intellects-api.ts` — `IntellectSummary`, `IntellectUpdate`,
  `IntellectsApi` для менеджера;
- `saved-tabs-api.ts` — `SavedTab` (включая ширину, паузу, фавикон, прокси и
  приватность),
  `SavedTabInput`, результаты экспорта/импорта и `SavedTabsApi` для внутренней
  страницы «Мои вкладки»;
- `tab-context.ts` — `TabKind`, `RightPanelContext` (ID модуля и сессии);
- `proxy-api.ts` — `ProxyRecord`, `TabProxySettings` и `ProxiesApi`;
- `tab-privacy-api.ts` — `timezone`, `locale`, языки, seed и `TabPrivacySettings`;
- `module-host-api.ts` — контекст модуля, запросы, интерфейс
  `window.intellectHost`, `MODULE_BRIDGE_VERSION = 2`, типы инструментов
  (`AgentToolDefinition`, `AgentToolResult`, `AgentToolImage`, `AgentSetup`,
  `AgentSkillSummary`) и методы `getAgentSetup`/`callTool`/`cancelTool`;
- `knowledge-approval.ts` — типы diff-карточки подтверждения базы знаний
  (`KnowledgeApprovalCard`, `KnowledgeApprovalApi`);
- `ipc-channels.ts` — константы имён IPC-каналов;
- `search-engines.ts` — `SearchEngineId`, `SEARCH_ENGINES`,
  `DEFAULT_SEARCH_ENGINE_ID`, проверка и выбор поисковой системы.

## Интерфейсы

Типы `BrowserApi`, `SidePanelLayout` и `AppSettings` образуют контракт
`window.legion`. `IntellectsApi` описывает операции менеджера интеллектов,
`SavedTabsApi` — библиотеку вкладок, `ModuleHostApi` — host bridge открытого
модуля, включая отчёт о сессии, команду выбора сессии и bridge v2 для
инструментов; `KnowledgeApprovalApi` — карточку подтверждения.
`AgentToolResult` может содержать необязательный массив `images` из
`AgentToolImage` (`name`, `mimeType`, `dataBase64`); текстовое `data` не должно
дублировать base64 изображения.
`SEARCH_ENGINES` содержит `yandex`, `google`, `bing` с URL поиска.
`resolveNavigationInput` использует `SearchEngineId`.

## Зависимости

Только стандартный TypeScript и DOM/lib типы; Node.js API не используются.
Файлы компилируются и для Main, и для Renderer.

## Взаимодействие

Main использует каналы и типы для IPC, менеджера интеллектов и host bridge.
Preload повторяет имена каналов строками из-за ограничений sandbox. Renderer
использует типы API, список поисковых систем и типы карточки подтверждения;
переносимый модуль DeepSeek дублирует нужные ему типы только на этапе
компиляции и не импортирует runtime из этой папки.

## Конфигурация

Список поисковых систем и URL находятся в `search-engines.ts`. Значение по
умолчанию — `yandex`. Каналы находятся в `ipc-channels.ts`; их дублирование в
четырёх preload проверяется тестом. Модуль DeepSeek использует только типы
контракта: в его архиве нет runtime-зависимости от `src/shared`.

## Ограничения

Runtime-валидация входящих IPC-сообщений выполняется в IpcController, а не
в типах; аргументы инструментов проверяют домены `src/main/tools/`, а каналы
host bridge и карточки подтверждения — их контроллеры. Новые поисковые системы
требуют добавления в массив и проверки.
