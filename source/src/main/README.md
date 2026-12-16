# Main process

## Назначение

Точка входа процесса Electron и корневой модуль серверной (Main) части
приложения.

## Состав

- `index.ts` — вызывает `startApplication()` и завершает процесс при ошибке старта;
- `app/` — жизненный цикл и переносимый каталог данных;
- `window/` — окно, Chrome view, раскладка и управление окном;
- `side-panel/` — правый боковой блок и ограничение его ширины;
- `tabs/` — вкладки и их WebContents;
- `tab-profiles/` — изолированные Chromium-профили вкладок, их очистка и
  стартовая уборка;
- `browser-identity/` — Chrome-идентичность внешних страниц: User-Agent, Client
  Hints, языки и стандартные объекты окна;
- `browser-automation/` — CDP-сессия инструмента `page`: снимок, действия,
  журнал нажатий, события, скачивания и скриншоты;
- `site-delegation/` — `SiteRegistry` профилей и навыков в `<data>/sites`
  (seed шаблонов, кеш), а также `site.ask`/`site.profiles`/`site.skill`: поиск
  и активация вкладки с бесплатным чатом, ввод, отправка и ожидание ответа по
  селекторам;
- `proxies/` — список прокси, проверка соединений, SOCKS-мостики и состояние
  прокси-сессий вкладок;
- `privacy/` — гео-параметры, WebRTC-политика и стабильный шум отпечатка
  профиля вкладки;
- `favicons/` — разбор и фоновое получение фавиконов сохранённых вкладок;
- `saved-tabs/` — библиотека сохранённых вкладок и IPC её страницы;
- `browser-session/` — снимок открытых вкладок и активной вкладки;
- `storage/` — атомарная запись JSON;
- `navigation/` — разбор адреса и навигационные команды;
- `settings/` — хранилище настроек;
- `settings-panel/` — блок настроек поверх страницы под шапкой;
- `security/` — запрет запросов разрешений сайтов;
- `intellects/` — реестр интеллектов, импорт архивов, ключи, host bridge,
  пул экземпляров по вкладкам, прокси запросов и запуск модулей в правой
  колонке;
- `tools/` — реестр инструментов и домены вкладок, сохранённых вкладок, прокси,
  настроек, интерфейса, модулей, знаний, песочницы, сайтов и страницы;
- `knowledge/` — единая база знаний, предложения, ревизии и карточка
  подтверждения;
- `sandbox/` — задания песочницы, план, очередь, отмена и retention;
- `ipc/` — обработчики IPC и проверка отправителей;
- `paths.ts` — пути к preload и HTML-страницам в `dist/`.

## Интерфейсы

Внешняя точка входа — `startApplication(): Promise<void>`. Остальные
интерфейсы описаны в README каждого подмодуля. Каналы IPC и типы состояния
находятся в `src/shared/`.

## Зависимости

Electron 45, Node.js 24 (встроенные модули `node:path`, `node:url`, `node:fs`),
`adm-zip` (архивы интеллектов) и модули `src/shared/`.

## Взаимодействие

`app/app-lifecycle.ts` создаёт WindowManager, SettingsPanel, SidePanel,
IntellectStore, IntellectModuleHostPool, TabManager, TabPanelCoordinator,
SavedTabsStore, BrowserSessionStore, TabProfileManager, NavigationService,
PageAutomationService, SiteRegistry, SiteDelegationService, ToolRegistry,
KnowledgeService, KnowledgeApprovalPanel, SandboxWorkspaceService, IpcController
и контроллеры интеллектов и сохранённых вкладок. Chrome view общается с Main
process через `window.legion`, менеджер интеллектов — через `window.intellects`,
открытый модуль — через `window.intellectHost`, карточка подтверждения — через
`window.knowledgeApproval`, а внутренняя страница вкладок — через
`window.savedTabs`.

## Конфигурация

Entry point — `dist/main/index.js` (`package.json` → `main`). Данные приложения
находятся в `app.getPath("userData")`, выбранном в `app/portable-data.ts`.
Профили и навыки сайтов — в `<data>/sites/<id>/profile.json` и `skill.md`;
встроенные шаблоны — в `dist/site-templates/`.

## Ограничения

Одно окно приложения. Нет фоновых обновлений и отдельного интерфейса
управления аккаунтами: каждая вкладка получает собственный Chromium-профиль,
а восстановление вкладок и их правого контекста выполняется из
`saved-tabs.json` и `browser-session.json`.
