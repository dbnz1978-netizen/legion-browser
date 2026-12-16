# Tools

## Назначение

Слой типизированных инструментов Main-процесса по разделу 14 ТЗ. Инструмент —
имя, описание, JSON-схема аргументов и обработчик, который валидирует вызов и
делегирует действие существующему сервису приложения. Это не командная строка и
не прямой доступ модели к файлам состояния. Реестр тонкий; бизнес-логика
вкладок, прокси, сохранённых вкладок, знаний, песочницы и управления страницей
и делегирования бесплатным чатам остаётся в их сервисах.

## Состав

- `types.ts` — `ToolContext`, интерфейс `AgentToolService` и `ToolError`;
- `registry.ts` — `ToolRegistry`: уникальные имена доменов, `getAgentSetup`,
  диспетчеризация `callTool`, преобразование ошибок в структурированный
  результат;
- `instructions.ts` — системные инструкции для `getAgentSetup`;
- `names.ts` — список имён инструментов (`tabs`, `saved_tabs`, `proxies`,
  `settings`, `ui`, `modules`, `knowledge`, `sandbox`, `site`, `page`),
  который передаётся в аудит базы знаний;
- `input.ts` — общие проверки аргументов: объект, допустимые ключи, `action`,
  строки/числа/логические значения, списки строк;
- `tabs-tool.ts` — `state`/`list`, `open`, `activate`, `close`, `navigate`,
  `back`, `forward`, `reload`, `stop`, `open_saved`, `save`;
- `saved-tabs-tool.ts` — `list`, `get`, `create`, `update`, `remove`, `open`;
- `proxies-tool.ts` — `list`, `create`, `update`, `remove`, `check`,
  `import_text`;
- `settings-tool.ts` — `get`, `set_search_engine`;
- `ui-tool.ts` — `get_state`, `toggle_side_panel`, `set_side_panel_width`,
  `open_settings`, `close_settings`, `minimize_window`,
  `toggle_maximize_window`;
- `modules-tool.ts` — `list` (без ключей и их подсказок);
- `knowledge-tool.ts` — `index`, `search`, `read`, `audit`, `propose`, `revert`,
  `promote`;
- `sandbox-tool.ts` — `run`, `status`, `result`, `list`, `cancel`;
- `site-tool.ts` — `ask`, `profiles`, `skill` (делегирование бесплатным
  веб-чатам через профили сайтов в `<data>/sites`);
- `page-tool.ts` — `snapshot`, `click`, `click_unseen`, `type`, `press`, `mouse`,
  `hover`, `drag`, `scroll`, `set_value`, `select`, `check`, `upload`, `wait`,
  `evaluate`, `screenshot`, `dialog`, `downloads`, `events`, `journal`, `cdp`.

## Интерфейсы

```ts
interface ToolContext {
  windowId: string;
  tabId: string;
  intellectId: string;
  moduleId: string;
  sessionId: string | null;
  requestId: string;
}

interface AgentToolService {
  getAgentSetup(context: ToolContext): Promise<AgentSetup>;
  callTool(
    name: string,
    input: unknown,
    context: ToolContext,
    signal: AbortSignal
  ): Promise<AgentToolResult>;
}
```

`ToolDomain` содержит `definition: AgentToolDefinition` и `execute(input,
context, signal)`. `ToolRegistry` отклоняет дублирующиеся имена, возвращает в
`getAgentSetup` список определений в формате DeepSeek, индекс skills и
системные инструкции. `AgentToolResult` имеет вид `{ ok: true, data, images? }`
или `{ ok: false, error: { code, message } }`; `images` — необязательные
изображения визуального инструмента (`name`, `mimeType`, `dataBase64`), не
дублирующие base64 в текстовом `data`. Неизвестный инструмент возвращает
`UNKNOWN_TOOL`, отменённый сигнал — `CANCELLED`, ошибка `ToolError` — свой код,
прочее исключение — `TOOL_ERROR`.

## Взаимодействие

`app-lifecycle.ts` создаёт `ToolRegistry` с десятью доменами:

- `tabs` получает `TabManager` и `NavigationService`; действия по умолчанию
  относятся к вкладке вызывающего модуля (`context.tabId`). `open` по умолчанию
  создаёт временную вкладку в фоне и не активирует её; `activate` — отдельное
  действие. Закрытие вкладки вызывающего модуля запрещено (`SELF_TAB`).
- `saved_tabs` получает `SavedTabsStore`, `TabManager`, `TabProfileManager` и
  `ProxiesStore`; через `update` доступны название, URL, описание и
  прокси-привязка. Privacy-параметры через инструмент не изменяются. Удаление
  записи открытой вкладки, в которой работает вызывающий модуль, запрещено.
- `proxies` возвращает только безопасные поля без паролей; `create`/`update`
  принимают пароль, но не повторяют его в ответе. `check` проверяет прокси
  параллельно (до 4 одновременно).
- `settings` читает настройки и меняет поисковую систему.
- `ui` управляет боковым блоком, настройками и окном; закрытие всего окна
  отсутствует.
- `modules` только перечисляет установленные интеллекты без ключей и подсказок.
- `knowledge` вызывает `KnowledgeService`; `propose`/`revert`/`promote`
  создают pending-предложение и передают diff-карточку в
  `KnowledgeApprovalPanel`. Действий `apply` и `reject` у инструмента нет:
  применение/отклонение выполняет только Main по кнопке пользователя. Для
  агента область памяти по умолчанию — текущая вкладка (`scopeId = tabId`);
  несовпадение `scopeId` с контекстом отклоняется (`INVALID_SCOPE`).
- `sandbox` вызывает `SandboxWorkspaceService`; `run` проверяет отсутствие
  активного задания вкладки (`SANDBOX_BUSY`), создаёт задание и синхронно
  выполняет его в общей очереди. `status`/`result`/`cancel` без `jobId`
  работают с последним заданием вкладки; задания чужих вкладок не находятся
  (`JOB_NOT_FOUND`). Отмена сигнала генерации передаётся в выполнение, задание
  получает `JOB_CANCELLED`.
- `site` вызывает `SiteDelegationService` и работает поверх `page`/CDP, но
  скрывает от модели цепочку `page.*`. `ask` требует `message` и принимает
  необязательные `profile`, `tabId`, `timeoutMs`; без явных `profile`/`tabId`
  берётся вкладка вызывающего модуля (если её домен подходит профилю) или
  первая открытая вкладка с известным профилем, при необходимости вкладка
  активируется.
  Инструмент вводит текст, отправляет его, ждёт новый стабильный ответ по
  селекторам профиля и возвращает только `{ profileId, tabId, answer,
  elapsedMs }`; `profiles` отдаёт `{ id, title, domains, hasSkill }`, `skill`
  читает необязательный `skill.md` выбранного сайта и возвращает
  `{ profileId, skill, truncated }` (до 20 000 символов). Профили и навыки
  лежат в `<data>/sites/<id>/`, а не в базе знаний. Явный неизвестный `profile`
  даёт `SITE_PROFILE_NOT_FOUND` со списком доступных id; для `site.skill`
  fallback на вкладку в этом случае не выполняется. Ошибки структурированы
  (`SITE_*`, `CANCELLED`, `SITE_ERROR`); ошибки `page` с кодом
  (`PageAutomationError`, включая `CANCELLED`) пробрасываются с исходным кодом.
  Для сайтов без профиля остаётся `page`.
- `page` вызывает `PageAutomationService`. По умолчанию цель — вкладка
  вызывающего модуля; явный `tabId` переопределяет её. Снимок, чтение, JS,
  события, `set_value`/`select`/`upload` доступны и в фоновой вкладке, а
  `click`/`click_unseen`/`type`/`press`/`mouse`/`hover`/`drag`/`scroll`/`check`
  требуют активной вкладки (`PAGE_INACTIVE`, затем `tabs.activate`).
  `click_unseen` нажимает только новые кнопки по журналу; `expectDownload`
  подтверждает начало скачивания. `screenshot` возвращает файл и отдельное
  поле `images`, `journal` работает с журналом текущей страницы.

`IntellectModuleHost` создаёт `ToolContext` из экземпляра модуля: `windowId:
"main"`, `tabId` вкладки, `intellectId` установленного интеллекта, `moduleId`
из `module.json`, `sessionId` активной сессии и `requestId` вызова. Каждый
вызов регистрируется по `callId`; дубликат активного `callId` отклоняется
(`DUPLICATE_CALL`), `cancelTool(callId)` прерывает `AbortController`, а
закрытие модуля/вкладки или удаление интеллекта отменяет все его активные
вызовы. Ошибки валидации и падения не завершают приложение.

Все локальные модули получают все зарегистрированные tools без отдельного
allowlist. Внешние страницы сайтов не являются локальными модулями и доступа к
инструментам не получают. Ключи API, пароли прокси и другие секреты модель в
структурированных результатах не получает.

## Конфигурация

- Входные данные `sandbox.run` ограничены 25 000 000 символов JSON
  (`plan`, `files`, `attachments`, `archives`); архивы передаются base64.
- `page`: не более 200 интерактивных элементов снимка по умолчанию (максимум
  500), текст страницы — до 12 000 символов, raw-CDP — до 60 000 символов,
  `click_unseen` — до `max` элементов за вызов (по умолчанию 20, максимум 100).
  Скачивания и скриншоты сохраняются в `<data>/page-downloads` и
  `<data>/page-traces`, журнал — в `<data>/page-journal`.
- `site`: `timeoutMs` вызова/профиля ограничен 1–300 с (по умолчанию 60 с),
  `pollMs` — 50–5000 мс (по умолчанию 300), `stableMs` — 100–30000 мс (по
  умолчанию 1000); ожидание предыдущей генерации — до 15 с (`SITE_BUSY`),
  поиск кнопки отправки — до 10 с (`SITE_ELEMENT_NOT_FOUND`); `site.skill`
  отдаёт не более 20 000 символов `skill.md` с признаком `truncated`.
- `tabs.open` принимает `url`, `activate`; вкладка создаётся без открытия
  бокового блока, если не активируется.
- `proxies.update` можно передавать неполный объект прокси: недостающие поля
  берутся из текущей записи.
- Лимит шагов и вывода песочницы, а также retention задаются в
  `src/main/sandbox/`. Для `knowledge` лимит `index`/`search` ограничивается
  сервисом.
- Цикл инструментов в модуле DeepSeek не ограничен по числу раундов: он
  продолжается до финального ответа, ошибки API или остановки. Результат для
  следующего раунда — не более 60 000 символов.
  Полные отчёты песочницы остаются в файлах задания.

## Тесты

- `tests/knowledge-tool.test.mjs` — авто-область памяти агента, применение
  только после подтверждения, отклонение карточки и `scopeId` другой вкладки;
- `tests/deepseek-tool-loop.test.mjs` — список tools в запросе, разбор
  `tool_calls`, вызов `callTool`, возврат результата в следующий раунд и
  загрузка изображения скриншота через Files API;
- `tests/page-tool.test.mjs` — аргументы инструмента, контекстная вкладка,
  `PAGE_INACTIVE`, валидация и отдельное поле `images` у скриншота;
- `tests/site-profile.test.mjs` — разбор и валидация JSON профиля сайта;
- `tests/site-registry.test.mjs` — seed шаблонов, отсутствие перезаписи
  пользовательских файлов, пропуск битых профилей, дублей `id` без учёта
  регистра и профилей с пересекающимися доменами;
- `tests/site-delegation-service.test.mjs` — выбор профиля по вкладке,
  `site.skill` по явному профилю и вкладке, отказ неизвестному явному профилю
  без fallback;
- `tests/site-tool.test.mjs` — действия `profiles`/`ask`/`skill`, проброс
  аргументов, `INVALID_INPUT`/`INVALID_ACTION`, `SITE_TIMEOUT` и маппинг
  отмены `PageAutomationError` в `CANCELLED`;
- `tests/page-journal.test.mjs` — формат, операции и устойчивость журнала
  нажатий;
- `tests/knowledge-*.test.mjs` — сервис, diff и аудит базы знаний.

Отдельных модульных тестов для `ToolRegistry` и большинства доменов tools нет;
для `page` проверяются инструмент и журнал, для `site` — реестр, профиль,
сервис и инструмент. `npm test` — 209/209 тестов, `npm run typecheck`
проходит. Живые сценарии `tabs.open`, `sandbox.run`, `cancelTool`, работа
`page` и `site.ask` проверены вручную и описаны в `source/docs/TESTING.md`.

## Ограничения

Администрирование модулей (установка, удаление, открытие), произвольный
файловый доступ вне песочницы, системные команды вне песочницы и прямой доступ
к секретам в этот этап не входят. Инструмент `page` управляет содержимым
страницы, но не панелью Chrome, вкладками, настройками приложения и системными
окнами/диалогами ОС; для вкладок используется `tabs`. `page.cdp` даёт
произвольные команды CDP, поэтому управление страницей, как и песочница, не
является защитной границей. Внешние страницы сайтов не имеют доступа к tools.
`site.ask` использует уже открытую вкладку с текущей сессией сайта и селекторы
профиля из `<data>/sites/<id>/profile.json`; авторизация не копируется, а
результат зависит от DOM, лимитов и правил бесплатного сервиса. `site` доступен
только локальным модулям.
Валидация аргументов выполняется в каждом домене, а не только схемой JSON. Для
инструментов нет отдельного пользовательского журнала вызовов; журнал нажатий
`page` относится только к элементам страниц.
