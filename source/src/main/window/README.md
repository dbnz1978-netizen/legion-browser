# Window

## Назначение

Создание главного окна Electron, управление Chrome view, областями страниц и
действиями окна.

## Состав

- `window-manager.ts` — `BaseWindow`, Chrome view, размеры областей, управление
  окном и изменение его размера.

## Интерфейсы

- `new WindowManager()`;
- `loadChrome(): Promise<void>`, `show()`, `closeWindow()`;
- `minimizeWindow()`, `toggleMaximizeWindow()`, `isMaximized()`;
- `getWindow()`, `getChromeWebContents()`, `getContentSize()`, `getPageBounds()`,
  `getSidePanelBounds()`, `setSidePanelLayout()`, `isSidePanelOpen()`;
- `addPageView()`, `removePageView()`, `setPageViewBounds()`;
- `addOverlayView()`, `removeOverlayView()`;
- `onResize()`, `onClosed()`, `onBeforeClose(listener)` — асинхронная
  подготовка к закрытию окна; событие `close` приостанавливается до завершения
  всех хуков.

## Зависимости

Electron `BaseWindow`, `WebContentsView`, `screen`; `paths.ts`.

## Взаимодействие

Chrome view добавляется первой и занимает верхнюю часть окна. TabManager
добавляет под ней страницы вкладок и пересчитывает их границы по `onResize`.
SidePanel добавляет правый view и сообщает WindowManager ширину, на которую
уменьшается область страниц. SettingsPanel добавляет/удаляет свой overlay-view
поверх страницы. Перед закрытием окна WindowManager вызывает хуки `onBeforeClose`
(в ЛЕГИОНЕ — сброс `browser-session.json` и `saved-tabs.json`), затем разрешает
закрытие и уведомляет подписчиков, после чего lifecycle освобождает сервисы.
Кнопки окна в Chrome view вызывают
`minimizeWindow()`, `toggleMaximizeWindow()` и `closeWindow()` через
IpcController. WindowManager хранит только mirror ширины и видимости бокового
блока для расчёта областей; изменять его должен только SidePanel через
`setSidePanelLayout()`.

## Конфигурация

Референсный размер — 1440×880 px; размер ограничивается рабочей областью
экрана. Минимальная ширина — 1120 px, высота — 640 px (с поправкой на маленький
экран). Окно без системной рамки, прозрачное, без тени: `frame: false`,
`transparent: true`, `thickFrame: true`, `resizable: true`,
`roundedCorners: false`, `hasShadow: false`. Верхняя Chrome-область — 120 px:
шапка 72 px и панель вкладок 48 px. Углы окна прямые. Размер окна изменяется
перетаскиванием его краёв мышью до минимального размера. При открытом боковом
блоке `getPageBounds()` вычитает его ширину из ширины области страниц. Если
рабочая область экрана меньше 1120 px, минимальная ширина окна снижается до
доступной, а шапка Chrome view адаптивно сужает поиск.

## Ограничения

Системная рамка ОС скрыта; кнопки окна реализованы в Chrome view. Тени окна
нет. Прозрачность и отключённая тень используются, чтобы убрать серую линию по
краю окна. Изменение размера выполняется штатным механизмом Electron для
frameless-окна.
