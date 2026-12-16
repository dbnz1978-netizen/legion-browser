# Intellects

## Назначение

Подсистема «Интеллекты»: реестр загруженных модулей, импорт архивов, хранение
ключей и состояний по вкладкам, пул экземпляров модуля в правой колонке,
host bridge v2 с инструментами и безопасный прокси к API провайдера.

## Состав

- `module-manifest.ts` — разбор и проверка `module.json`, нормализация
  `allowedHosts`, способа авторизации, подписи настроек и SVG-иконки;
- `archive-extractor.ts` — извлечение ZIP-архива модуля с защитой от path
  traversal, дубликатов и превышения лимитов;
- `intellect-store.ts` — реестр экземпляров, установка и удаление модулей,
  состояния вкладок, миграция старого общего состояния, обновление встроенных
  модулей, состояние/ключи через сервисы;
- `intellect-store-schema.ts` — типы реестра, лимиты и проверка записей;
- `secret-store.ts`, `secret-cipher.ts`, `safe-storage-cipher.ts` — шифрование
  ключей через Electron `safeStorage` (Windows DPAPI);
- `module-host.ts` — экземпляр модуля одной вкладки: `WebContentsView`, его
  границы, активная сессия, активные потоки и вызовы инструментов, проверка
  отправителя IPC, передача запрошенной сессии через query/событие и приём
  отчётов `reportActiveSession`;
- `module-host-pool.ts` — пул экземпляров: по одному `IntellectModuleHost` на
  вкладку, выбор видимого экземпляра, закрытие при закрытии вкладки или
  удалении интеллекта;
- `module-http-proxy.ts` — сетевой прокси: `allowedHosts`, инъекция авторизации,
  JSON- и multipart-запросы, SSE-поток;
- `intellects-ipc-controller.ts` — операции менеджера интеллектов;
- `module-ipc-controller.ts` — каналы host bridge для запущенного модуля;
- `atomic-json-file.ts`, `write-queue.ts` — атомарная запись и последовательные
  операции состояния.

## Экземпляры модуля и их состояние

Пакет модуля и API-ключ установленного интеллекта общие для всех его
экземпляров. Для каждой открытой вкладки, в которой выбран модуль, создаётся
отдельный `IntellectModuleHost` с собственным `WebContentsView`, потоком,
активной сессией и контекстом инструментов. Экземпляр создаётся лениво при
открытии/показе модуля в этой вкладке.

- `TabPanelCoordinator` при переключении вкладок только вызывает
  `IntellectModuleHostPool.setActiveTab`: активный экземпляр показывается,
  остальные скрываются. `WebContents` скрытых экземпляров не перезагружается,
  поэтому генерация и выполнение инструментов продолжаются.
- Закрытие вкладки закрывает только её экземпляр и прерывает его потоки и
  инструменты. Удаление установленного интеллекта закрывает все его экземпляры
  во всех вкладках.
- Состояние хранится отдельно для каждой вкладки в
  `<userData>/intellects/<id>/states/<tabId>.json`; `tabId` нормализуется в
  безопасное имя файла. Старое общее `<id>/state.json` переносится ровно один
  раз в первый экземпляр, запросивший состояние; после этого создаётся маркер
  `legacy-state-migrated.json`, а остальные вкладки начинают с пустого
  состояния.
- `TabPanelCoordinator` удаляет состояния вкладок, которых нет ни в библиотеке
  сохранённых вкладок, ни среди открытых вкладок. Так закрытие временной
  вкладки удаляет её состояние, закрытие постоянной крестиком его сохраняет,
  превращение временной в постоянную сохраняет UUID/состояние, а удаление
  постоянной записи или модуля удаляет соответствующие состояния.
- События `closed` и `session` пула обрабатывает `TabPanelCoordinator`: он
  синхронизирует правую колонку с активной вкладкой и записывает фактическую
  сессию в запись вкладки.

При запуске `app-lifecycle` вызывает `upgradeBundledModules(BUNDLED_MODULES_DIR)`.
Если в `dist/modules` есть модуль с тем же `id` и более новой версией, его файлы
перезаписываются в установленном экземпляре. Идентификатор интеллекта, ключ,
реестр и состояния вкладок сохраняются; заменяются только файлы пакета модуля.

## Интерфейсы

- `IntellectStore`: `initialize`, `list`, `installModule`, `update`, `remove`,
  `getContext`, `getManifest`, `getEntryPath`, `getModuleDirectory`, `getState`,
  `setState`, `removeState`, `cleanupStateScopes`, `upgradeBundledModules`,
  `setKey`, `getKeyStatus`, `onChanged`;
- `IntellectModuleHostPool`: `openForTab`, `get`, `getBySender`, `setActiveTab`,
  `closeTab`, `closeByInstance`, `closeAllExceptInstanceIds`, `onStateChanged`,
  `dispose`;
- `IntellectModuleHost`: `open`, `close`, `setActive`, `isSender`,
  `getInstanceId`, `getActiveSessionId`, `selectSession`, `reportActiveSession`,
  `getContext`, `getState`, `setState`, `request`, `streamStart`, `cancelStream`,
  `getKeyStatus`, `setKey`, `copyText`, `showManager`, `getAgentSetup`,
  `callTool`, `cancelTool`, `onStateChanged`;
- `ModuleHostApi` (`src/shared/module-host-api.ts`): `getContext`, `getState`,
  `setState`, `request`, `stream`, `cancelStream`, `reportActiveSession`,
  `onSelectSession`, `getKeyStatus`, `setKey`, `copyText`, `showManager`, а
  также методы bridge v2 `getAgentSetup`, `callTool`, `cancelTool`;
- `ModuleContext` содержит `bridgeVersion: 2`;
- `OpenIntellectOptions`: `sessionId`, `sessionRequestId`
  (начальная сессия и идентификатор запроса для ответа), `openSettings`;
- менеджер: каналы `intellects:*`, отправка списка, импорт ZIP, изменение
  названия/описания/ключа, удаление и открытие;
- `IntellectSummary.iconUrl` передаёт менеджеру SVG-иконку из манифеста в виде
  data URL; при её отсутствии карточка показывает первую букву имени;
- модуль получает экземпляр и манифест через `getContext`; его состояние
  хранится отдельно для каждой вкладки.

## Инструменты и host bridge

`IntellectModuleHost` передаёт модулю `window.intellectHost` через
`module-ipc-controller.ts`. Каждый вызов привязан к `WebContents` конкретного
экземпляра: пул находит host по отправителю, а не по активной вкладке.

- `getAgentSetup()` возвращает `bridgeVersion`, список tools в формате DeepSeek,
  краткий индекс skills и системные инструкции; список строится `ToolRegistry`,
  а индекс skills — из `KnowledgeService`.
- `callTool(callId, name, input, requestId?)` проверяет `callId` и `name`,
  отклоняет дубликат активного `callId` кодом `DUPLICATE_CALL` и вызывает
  `ToolRegistry.callTool` с `ToolContext`:
  `windowId: "main"`, `tabId` экземпляра, `intellectId`, `moduleId`,
  `sessionId` и `requestId`. Результат — `{ ok: true, data, images? }` или
  `{ ok: false, error: { code, message } }`; необязательные `images`
  передаются модулю без изменений (например, скриншот `page.screenshot`).
- `cancelTool(callId)` прерывает `AbortController` соответствующего вызова.
  При `close()` экземпляра прерываются все активные потоки и вызовы
  инструментов, в том числе выполняющееся задание песочницы.
- Новые методы необязательны для старых модулей: модуль без их поддержки
  продолжает работать. DeepSeek-модуль проверяет `bridgeVersion` и при версии 1
  работает как обычный чат без инструментов.

## Взаимодействие

`intellects-ipc-controller.ts` принимает ZIP в base64 из менеджера, разбирает
архив, устанавливает модуль и уведомляет менеджер по `intellects:changed`.
Открытие модуля идёт через `TabPanelCoordinator`: он создаёт или находит host
нужной вкладки, передаёт ему текущий `RightPanelContext`. Удаление интеллекта
сначала закрывает все его экземпляры в пуле, затем удаляет запись, ключ и
каталог экземпляра.

`IntellectModuleHost` открывает HTML модуля в отдельном `WebContentsView` над
боковым блоком: слева остаётся 8 px для ручки изменения ширины, сверху —
48 px на меню адаптации и 1 px на разделительную линию. Модуль общается с Main
только через свой preload и host bridge; прямую сеть renderer ограничивает CSP
модуля. Запросы идут через `ModuleHttpProxy`, ключ подставляется в Main и не
попадает в модуль. Поток завершается событием `module:stream-end`, поэтому
чанки не теряются при завершении `invoke`.

Для вкладок host передаёт в query модуля `sessionId` (пустая строка означает
«без сессии») и `sessionRequestId`, а при переключении уже открытого модуля
отправляет событие выбора сессии. Модуль сообщает фактическую сессию через
`reportActiveSession`. Это позволяет хранить в каждой вкладке UUID модуля,
тип модуля и UUID сессии и не читать внутренний `state.json`.

Данные лежат в `<userData>/intellects/`: `registry.json`, `secrets.json`,
каталоги экземпляров с `module/`, состояниями `states/<tabId>.json` и старым
`state.json`.

## Конфигурация

- ключ шифруется `safeStorage`; на Windows расшифровка привязана к пользователю
  и компьютеру, поэтому при переносе `data/` ключ нужно ввести заново;
- архив модуля: до 40 МБ распакованных данных и 2000 файлов; состояние
  экземпляра — до 50 МБ JSON;
- модули запускаются с `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`;
- сеть разрешена только для хостов из `allowedHosts` манифеста, авторизация
  задаётся `auth` (`bearer`, `x-api-key` или именованный заголовок);
- необязательное поле `icon` указывает на SVG-файл пакета; он проверяется как
  безопасный путь и читается в Main;
- импорт из UI принимает ZIP не более 40 МБ;
- обновление встроенных модулей выполняется при каждом запуске для модулей,
  установленных из поставки с более старой версией; сеть для этого не
  используется.

## Ограничения

Модуль — доверенный пакет HTML/JS: Main не исполняет его код, но сам renderer
имеет доступ к bridge, может запрашивать разрешённые хосты с ключом экземпляра
и вызывать все зарегистрированные инструменты без отдельного allowlist. Подписи
архивов нет; автоматически обновляются только установленные копии встроенных
модулей из поставки, произвольные импортированные архивы — нет. Модуль не может
выполнять собственный код в Main process; расширять возможности провайдера
можно только через host bridge и обновлённый пакет. Загруженные файлы остаются
на стороне провайдера; host не удаляет их автоматически, это делает модуль
через API (в DeepSeek-модуле — при удалении вложений из очереди и сессий).
