# Preload

## Назначение

Безопасный мост между renderer-страницами ЛЕГИОНА и Main process.

## Состав

- `index.ts` — публикует `window.legion` (браузер), `window.intellects`
  (менеджер интеллектов) и `window.proxies` (менеджер прокси);
- `module.ts` — preload открытого модуля, публикует `window.intellectHost`;
- `approval.ts` — preload карточки подтверждения базы знаний, публикует
  `window.knowledgeApproval`;
- `saved-tabs.ts` — preload страниц браузера; публикует `window.savedTabs`
  только на внутренней странице `renderer/saved-tabs/index.html`.

## Интерфейсы

`window.legion.getState/createTab/closeTab/activateTab/addActiveTabToSavedTabs/navigate/goBack/`
`goForward/reload/stop/goHome/openSettings/closeSettings/getSettings/`
`updateSettings/minimizeWindow/toggleMaximizeWindow/closeWindow/`
`toggleSidePanel/setSidePanelWidth/setLeftColumnWidth/getSidePanelLayout/`
`onSidePanelLayoutChange/`
`onStateChange`. Типы заданы в `src/shared/browser-api.ts`.
Страница настроек получает `window.proxies` (`list/create/update/removeMany/`
`importText/importFile/exportSelected/check`).
Менеджер интеллектов получает `list/importArchive/update/remove/open/onChanged`
из `intellects-api.ts`. Модуль получает host bridge из `module-host-api.ts`:
контекст, состояние, запросы, стриминг, ключ без чтения значения, копирование
текста, возврат к менеджеру, отчёт о сессии `reportActiveSession` и приём
команды выбора сессии `onSelectSession`, а также bridge v2: `getAgentSetup`,
`callTool` и `cancelTool`. Страница «Мои вкладки» получает
`list/create/update/remove/removeMany/open/exportSelected/importFile/onChanged`
из `saved-tabs-api.ts`. Карточка подтверждения получает `get()` и
`decide(requestId, approved)` из `KnowledgeApprovalApi`.

## Зависимости

Electron `contextBridge`, `ipcRenderer`. В runtime все четыре preload
импортируют только `electron`: имена каналов продублированы локальными
строками, так как sandboxed preload не умеет загружать локальные модули.

## Взаимодействие

Chrome view вызывает браузерные методы и `toggleSidePanel()`; панель настроек —
методы `getSettings/updateSettings/closeSettings` и `window.proxies`; боковой блок —
`setSidePanelWidth()`, `setLeftColumnWidth()`, `getSidePanelLayout()` и
`onSidePanelLayoutChange()`. Менеджер интеллектов вызывает `window.intellects`;
открытый модуль использует только `window.intellectHost` и не получает
браузерный API. Внутренняя страница вкладок использует `window.savedTabs`.
Карточка подтверждения использует только `window.knowledgeApproval` и
открывается Main-процессом в отдельном overlay-view.
События изменения состояния приходят по
`browser:state-changed`, ширина левой колонки — по
`sidepanel:layout-changed`; оба `onStateChange()` и
`onSidePanelLayoutChange()` возвращают функцию отписки. Методы управления
окном доступны Chrome view.

## Конфигурация

Имена каналов должны совпадать с `src/shared/ipc-channels.ts`. Тест
`tests/preload-channels.test.mjs` проверяет объединение каналов четырёх
preload.
`index.ts` подключается к Chrome view, панели настроек и боковому блоку;
`module.ts` — к view каждого экземпляра открытого модуля; `approval.ts` — к
view карточки подтверждения. `saved-tabs.ts` подключается к каждой браузерной
вкладке, но API публикуется только внутренней странице вкладок.

## Ограничения

Node.js API и `require` не доступны renderer-коду. Проверка доверенного
WebContents выполняется в Main до обработки запросов; модуль не может читать
ключ через bridge. Каждый метод модуля доступен только view своего экземпляра,
`window.savedTabs` — только внутренней странице вкладок,
`window.knowledgeApproval` — только текущему view карточки подтверждения.
