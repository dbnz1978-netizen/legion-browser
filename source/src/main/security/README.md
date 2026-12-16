# Security

## Назначение

Настройка общих ограничений Chromium для сайтов.

## Состав

- `permissions.ts` — единая политика запрета запросов разрешений и устройств
  для default-сессии и каждой сессии вкладки.

## Интерфейсы

- `configureSafeSessionPermissions(targetSession?: Session): void` — по
  умолчанию применяется к `session.defaultSession`.

## Зависимости

Electron `session`.

## Взаимодействие

Вызывается из `app-lifecycle.ts` для default-сессии после `app.whenReady()` и
из `tab-profiles/tab-profile-manager.ts` для каждой новой сессии вкладки до
создания её `WebContentsView`. Запрещены запросы геолокации, камеры, микрофона,
уведомлений, буфера обмена, USB/Serial/HID/Bluetooth, MIDI, захвата экрана,
платежей и остальные запрашиваемые разрешения.

## Конфигурация

Политика жёсткая: `permissionRequestHandler`, `permissionCheckHandler`,
`devicePermissionHandler` возвращают отказ, `displayMediaRequestHandler`
возвращает `null`.

## Ограничения

В этой версии нет интерфейса запроса разрешений и исключений для отдельных
сайтов. Если сайту потребуется камера, микрофон, геолокация или другое
разрешение, оно будет запрещено.
