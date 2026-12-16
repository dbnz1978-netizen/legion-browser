# App

## Назначение

Жизненный цикл приложения, выбор переносимого каталога пользовательских данных
и сборка сервисов: инструментов, базы знаний, песочницы, пула экземпляров
модулей, управления страницей, делегирования бесплатным чатам и панели
подтверждения изменений.

## Состав

- `app-lifecycle.ts` — последовательность запуска и сборка сервисов;
- `portable-data.ts` — настройка `userData` и `sessionData` рядом с EXE.

## Интерфейсы

- `startApplication(): Promise<void>`;
- `configurePortableUserData(): string` — возвращает выбранный каталог данных.

## Зависимости

`electron.app`, `node:fs`, `node:path`, WindowManager, SettingsPanel, SidePanel,
TabManager, NavigationService, SettingsStore, IntellectStore,
IntellectModuleHostPool, IpcController, IntellectsIpcController, TabPanelCoordinator,
SavedTabsStore, BrowserSessionStore, SavedTabsIpcController,
TabProfileManager, ModuleIpcController, ProxiesStore, ToolRegistry,
KnowledgeService, KnowledgeApprovalPanel, SandboxWorkspaceService, домены tools,
PageAutomationService, SiteRegistry, SiteDelegationService, browser-identity, favicons,
security-модуль, `paths.ts`.

## Взаимодействие

Запуск: настройка путей → `app.whenReady()` → запрет разрешений сайтов →
создание Chrome-идентичности по версии Chromium и локали ОС →
загрузка настроек → инициализация реестра интеллектов и ключей → обновление
установленных копий встроенных модулей из `BUNDLED_MODULES_DIR` (реестр,
ключи и состояния вкладок сохраняются) → загрузка библиотеки вкладок, сессии
браузера и списка прокси → создание `KnowledgeService` (`appBaseDir` =
`SKILLS_DIR`, `dataDir` = `<userData>/knowledge`) и загрузка базы знаний →
очистка осиротевших профилей вкладок при успешном чтении файлов → запуск
фонового резолвера фавиконов → создание окна, панелей, `KnowledgeApprovalPanel`
(`register()`) и `TabManager` → создание `SandboxWorkspaceService` с
`<userData>/Sandbox`, восстановление прерванных заданий и запуск retention →
подписка на ширину бокового блока → создание навигации, `PageAutomationService`
с `dataRoot` = `<userData>`, `SiteRegistry` (`dataRoot` = `<userData>`,
`templatesRoot` = `SITE_TEMPLATES_DIR`) и `SiteDelegationService` (tabs, page,
registry) → `ToolRegistry` с десятью доменами `tabs`, `saved_tabs`, `proxies`,
`settings`, `ui`, `modules`, `knowledge`, `sandbox`, `site`, `page` и
`IntellectModuleHostPool` → регистрация IPC сохранённых вкладок →
восстановление вкладок из сохранённой сессии (либо
первой временной вкладки) → открытие бокового блока → создание координатора
правой колонки и IPC-контроллеров → регистрация IPC → инициализация
координатора → загрузка Chrome view → публикация состояния и показ окна.
Источник skills для `getAgentSetup` — краткий индекс
`knowledgeService.index({ kinds: ["skill"], layers: ["app", "app_overrides",
"user"], ... })` (включая app-навык `site-delegation`); в контекст передаются
`tabId`, `moduleId` и `sessionId`.
Перед закрытием окна WindowManager запускает хук, который сбрасывает на диск
библиотеку вкладок и сессию браузера. После закрытия вызываются dispose-методы
IPC, резолвера фавиконов, подписки на ширину, панели настроек, бокового блока,
пула экземпляров модулей, панели подтверждения, песочницы,
`PageAutomationService`, прокси-мостиков и вкладок; `window-all-closed`
завершает процесс.

## Конфигурация

- собранное приложение: `<папка EXE>/data/`;
- запуск из исходников: `<source>/.dev-data/`;
- файл настроек: `<userData>/settings.json`;
- реестр и данные интеллектов: `<userData>/intellects/`;
- состояния экземпляров модуля: `<userData>/intellects/<id>/states/<tabId>.json`;
- база знаний: `<userData>/knowledge/`;
- профили и навыки сайтов: `<userData>/sites/<id>/profile.json` и `skill.md`;
  встроенные шаблоны из `dist/site-templates/` копируются туда реестром при
  первом обращении без перезаписи существующих файлов; `SiteRegistry` отдаёт
  их `site.ask`/`site.profiles`/`site.skill`;
- задания песочницы: `<userData>/Sandbox/`;
- журнал нажатий `page`: `<userData>/page-journal/`;
- скачанные инструментом `page` файлы: `<userData>/page-downloads/`;
- скриншоты `page.screenshot`: `<userData>/page-traces/`;
- стартовые app-навыки: `dist/skills/`;
- встроенные модули для обновления установленных копий: `dist/modules/`;
- сохранённые вкладки: `<userData>/saved-tabs.json`;
- сессия открытых вкладок: `<userData>/browser-session.json`;
- изолированные профили вкладок: `<userData>/Partitions/legion-tab-<id>/`;
- appId: `com.legion.browser`.

## Ограничения

Обрабатывается только один экземпляр окна в рамках процесса. Обработчик
события `activate` для macOS не реализован — целевая ОС в ТЗ Windows.
Если `saved-tabs.json` или `browser-session.json` повреждён и не разобран,
стартовая уборка профилей пропускается, чтобы не удалить данные вкладок.
Автоматически обновляются только установленные копии встроенных модулей из
поставки; импортированные пользователем архивы требуют установки вручную.
