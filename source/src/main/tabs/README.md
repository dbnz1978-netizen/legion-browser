# Tabs

## Назначение

Управление вкладками, их изолированными Chromium-представлениями, сохранением
открытых вкладок и контекстом правой колонки.

## Состав

- `browser-tab.ts` — одна вкладка: `WebContentsView`, вид `saved`/`temporary`,
  история, заголовок, URL, фавикон, стартовая и внутренняя страница «Мои
  вкладки»; создаётся в собственном session partition;
- `tab-manager.ts` — список открытых вкладок, активная вкладка, UUID,
  восстановление сессии, создание временных и открытие сохранённых вкладок,
  копирование `rightPanel`, ширина правого блока, преобразование временной
  вкладки в постоянную, раскладка и сохранение снимка; `openNewTab` умеет
  создать фоновую вкладку для инструмента `tabs.open`;
- `tab-panel-coordinator.ts` — применение `rightPanel` при переключении вкладок
  и запуске, выбор экземпляра модуля нужной вкладки через
  `IntellectModuleHostPool`, синхронизация сессии, закрытие host при закрытии
  вкладки, очистка при отсутствии модуля/сессии и состояний исчезнувших
  вкладок;
- `page-scrollbars.ts` — единый тонкий скроллбар для документов сайтов через
  `webContents.insertCSS` на каждом `dom-ready`;
- `browser-tab.ts` также загружает служебную bootstrap-страницу, применяет
  Chrome-идентичность через `browser-identity/tab-identity.ts` и удаляет
  bootstrap-запись из истории после первого перехода. Для постоянных вкладок
  он дополнительно применяет `privacy/tab-privacy-runtime.ts` (WebRTC, гео и
  шум отпечатка) до первого перехода и обновляет профиль при изменении записи.

## Интерфейсы

- `TabManager.restore()`, `createInitialTab()`, `createTab()`, `openSavedTab(id)`,
  `openNewTab({ url?, activate? })`,
  `loadSavedTabUrl(id, url)`, `openHomePage()`, `closeTab(id)`,
  `activateTab(id)`, `getActiveTab()`,
  `addActiveTabToSavedTabs()`, `saveTabToSavedTabs(tabId)`,
  `handleRightPanelWidthChanged(width)`,
  `getRightPanelWidth()`,
  `getState()`, `getActiveRightPanelContext()`, `getTabRightPanelContext(id)`,
  `setTabRightPanelContext(id, context)`, `hasTab(id)`, `getTab(id)`,
  `getTabState(id)`, `getOpenTabIds()`, `clearTemporaryContextsWhere(predicate)`,
  `onActiveTabChanged(listener)`, `onTabClosed(listener)`, `flushSession()`,
  `dispose()`;
- `getState()` включает флаги `windowMaximized` и `sidePanelOpen`, полученные
  от WindowManager;
- `BrowserTab.loadURL()`, `loadStartPage()`, `loadHomePage()`, `goBack()`,
  `goForward()`, `reload()`, `stop()`, `setVisible()`, `getState()`,
  `destroy()`;
- `TabManagerOptions`: `startPagePath`, `startPageUrl`, `homePagePath`,
  `homePageUrl`, `bootstrapPagePath`, `bootstrapPageUrl`, `pagePreloadPath`,
  `browserIdentity`, `tabProfiles`, `savedTabs`, `browserSession`,
  `proxies`, `proxyBridges`, `getRightPanelWidth`,
  `setRightPanelWidth`,
  `onPageFocused`, `onTabCreated`, `requestWindowClose`.

## Зависимости

Electron `WebContentsView`; `WindowManager`; `SavedTabsStore`,
`BrowserSessionStore`, `TabProfileManager`; типы из `src/shared/browser-api.ts`,
`tab-context.ts`.

## Взаимодействие

BrowserTab сообщает об изменениях через callback. TabManager вызывает
`onStateChanged` для IpcController, который рассылает состояние в Chrome view,
и сохраняет снимок открытых вкладок. `TabPanelCoordinator` слушает смену
активной вкладки и закрытие вкладки: при смене он показывает экземпляр модуля
этой вкладки (или создаёт его), не перезагружая остальные, а при закрытии
закрывает только её host через пул. При создании вкладки пользователем
вызывается `onTabCreated` (открытие бокового блока); вкладка, созданная
инструментом `tabs.open` в фоне, его не вызывает и активную вкладку не меняет.
NavigationService вызывает методы выбранной BrowserTab. Закрытие последней
вкладки вызывает `requestWindowClose`.

TabManager слушает `SavedTabsStore.onChanged`, поэтому изменение паузы,
фавикона или ширины в записи сразу отражается в состоянии Chrome view.
`BrowserTab` сообщает `page-favicon-updated` и `did-start-navigation`; найденный
фавикон постоянной вкладки переносится в запись через
`SavedTabsStore.setFavicon`. Для прокси-вкладки внешний URL фавикона не
показывается до загрузки `data:`-копии её сессией. Временная вкладка при нажатии кнопки «В мои
вкладки» превращается в постоянную без пересоздания `BrowserTab`: запись
создаётся с тем же UUID, тип меняется на `saved`, временная запись удаляется.
Перед созданием `BrowserTab` TabManager вызывает
`TabProfileManager.prepareSession(id)` и передаёт полученный partition в
`WebPreferences`. При закрытии временной вкладки её профиль очищается; профиль
сохранённой вкладки закрытие крестиком сохраняет. При удалении сохранённой
вкладки профиль очищает `SavedTabsIpcController`.

`BrowserTab` также слушает `did-start-loading`/`did-stop-loading` и отдаёт
`isLoading` в состоянии для спиннера вкладки и кнопки остановки. `reload()`
не запускается, пока вкладка уже загружается; `stop()` отменяет текущую
загрузку и разрешает последующий reload. `installPageScrollbars` подключается
к WebContents до первого перехода и применяет общий скроллбар к каждому
документу.

## Конфигурация

Новая вкладка загружает стартовую страницу из `START_PAGE_PATH`, кнопка
«Домой» — страницу «Мои вкладки» из `HOME_PAGE_PATH`. Заголовок по умолчанию —
«Новая вкладка». `will-navigate` разрешает HTTP/HTTPS, стартовую и внутреннюю
страницу вкладок. `setWindowOpenHandler` запрещает всплывающие окна. Каждой
вкладке назначается UUID; временные вкладки живут в сессии и при закрытии
удаляются, сохранённые — остаются в библиотеке. При активации или
восстановлении постоянной вкладки TabManager применяет её
`rightPanelWidth`; при изменении ширины правой колонки активной постоянной
вкладки сохраняет новую ширину. Временные вкладки собственной ширины не имеют.
Каждая вкладка использует свой профиль
`<userData>/Partitions/legion-tab-<id>/`; default-сессия сайтов больше не
используется. Старые общие cookies не копируются в новые профили.

## Ограничения

Нет перетаскивания вкладок. Страницы сайтов работают с `sandbox: true`;
у них есть page-preload, но `window.savedTabs` публикуется только внутренней
странице вкладок. Вкладки из `window.open` не создаются. При отсутствии
фавикона используется «Л» для внутренних страниц и глобус для сайтов. Одна
сохранённая запись имеет один открытый экземпляр браузерной вкладки. Состояние
модуля для каждой вкладки хранит `IntellectStore`, а не `TabManager`.
