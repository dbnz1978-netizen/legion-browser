# Settings panel

## Назначение

Плавающая панель настроек поверх области браузера.

## Состав

- `settings-panel.ts` — создание, показ, позиционирование и закрытие
  `WebContentsView` с `dist/renderer/settings/index.html`.

## Интерфейсы

- `new SettingsPanel(windowManager)`;
- `toggle(): Promise<void>`, `open(): Promise<void>`, `close()`;
- `getWebContents()`, `dispose()`.

## Зависимости

Electron `WebContentsView`; `WindowManager`; `paths.ts` (preload и HTML);
preload-контракт `window.legion` в самой загружаемой странице.

## Взаимодействие

IpcController переключает панель по каналу `settings:open` и закрывает её по
каналу `settings:close`. Панель подписывается на `onResize` окна и пересчитывает
свои координаты. Закрывается по крестику, Escape в самой панели, при
pointerdown в Chrome view вне шестерёнки, при фокусе страницы и при
браузерных командах.

## Конфигурация

Размер — 372×224 px, отступ справа — 16 px, верх — 58 px. Углы скруглены на
14 px. Для страницы используется общий preload с `contextIsolation: true`,
`nodeIntegration: false` и `sandbox: true`.

## Ограничения

Панель одна; модального фона и удержания фокуса внутри панели нет. Страница
настроек содержит только выбор поисковой системы.
