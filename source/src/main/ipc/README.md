# IPC

## Назначение

Обработка браузерных IPC-запросов от доверенных renderer-страниц и рассылки
состояния браузера. Менеджер интеллектов и host bridge модулей имеют отдельные
контроллеры в `src/main/intellects/`; карточка подтверждения знаний — в
`src/main/knowledge/knowledge-approval-panel.ts`.

## Состав

- `ipc-controller.ts` — регистрация `ipcMain.handle`, проверка отправителя,
  разбор входных данных и передача команд сервисам.

## Интерфейсы

- `register()`, `publishState()`, `dispose()`;
- каналы: `browser:*` (состояние, вкладки, навигация), `settings:*`
  (переключение/закрытие и чтение/запись настроек) и `window:*` (свернуть,
  развернуть/восстановить, закрыть окно), `sidepanel:*` (переключение,
  изменение ширины бокового блока и ширины левой колонки, запрос разметки).

## Зависимости

Electron `ipcMain`, `WindowManager`, `TabManager`, `NavigationService`,
`SettingsStore`, `SettingsPanel`, `SidePanel`, `src/shared/ipc-channels.ts`,
`src/shared/browser-api.ts`, `src/shared/search-engines.ts`.

## Взаимодействие

Команды `browser:*` принимаются только от Chrome view; `settings:get/update` —
только от открытой панели настроек; `settings:close` — от Chrome view или
панели; `sidepanel:toggle` — от Chrome view; `sidepanel:set-width`,
`sidepanel:set-left-width` и `sidepanel:get-layout` — только от бокового блока.
Событие `sidepanel:layout-changed` исходящее: его отправляет SidePanel.
При создании вкладки боковой блок открывается. Перед браузерными командами
панель настроек закрывается. При изменении состояния TabManager вызывает
`publishState()`, который отправляет `browser:state-changed` в Chrome view.
Команды `window:*` принимаются от Chrome view и вызывают соответствующие
методы WindowManager.

Остальные каналы обрабатываются не IpcController: `module:*` — в
`ModuleIpcController` (вызовы tool — только от view конкретного экземпляра
модуля через пул), `knowledge:approval-get`/`knowledge:approval-decision` — в
`KnowledgeApprovalPanel` (только от view карточки), `intellects:*`,
`saved-tabs:*`, `proxies:*` — своими контроллерами. Инструменты tools не имеют
отдельных IPC-каналов: они вызываются через host bridge модуля.

## Конфигурация

Имена каналов находятся в `src/shared/ipc-channels.ts`. Preload вынужденно
повторяет их строками, потому что sandboxed preload не может импортировать
локальные модули. Соответствие проверяется тестом
`tests/preload-channels.test.mjs`.

## Ограничения

Нет IPC-каналов для внешних приложений или произвольных URL страниц. Доступ
проверяется сравнением объекта `event.sender` с доверенными WebContents.
Команда закрытия последней вкладки может завершить окно до ответа renderer —
это ожидаемое поведение. Каналы интеллектов описаны в README
`src/main/intellects/`.
