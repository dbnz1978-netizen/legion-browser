# Browser identity

## Назначение

Единая идентичность Chrome для внешних HTTP/HTTPS-страниц. Убирает
`Electron` и название приложения из User-Agent, согласует Client Hints и
`navigator.userAgentData`, языки и стандартные Chrome-объекты.

## Состав

- `browser-identity.ts` — чистые функции: Chrome User-Agent по
  `process.versions.chrome`, `Accept-Language` по локали ОС, метаданные
  `Sec-CH-UA`/`userAgentData` с брендом `Google Chrome`, удаление Electron-брендов;
- `tab-identity.ts` — применяет идентичность к `WebContents` вкладки через
  Electron Debugger Protocol: `Runtime.enable`, `Page.enable`,
  `Network.enable`, `Network.setUserAgentOverride`,
  `Page.addScriptToEvaluateOnNewDocument`;
- `README.md` — описание модуля.

## Как применяется

1. `app-lifecycle.ts` задаёт `app.userAgentFallback` с чистым Chrome User-Agent
   до создания вкладок.
2. `BrowserTab` сначала загружает внутреннюю `renderer/browser-identity/bootstrap.html`
   (защищённый file-origin, без сети), запрашивает реальные высокоэнтропийные
   Client Hints Chromium и применяет CDP-override.
3. До первого внешнего перехода CDP выставляет согласованные
   `Sec-CH-UA*`, `navigator.userAgentData`, языки и добавляет в новый документ
   стандартные `window.chrome.loadTimes/csi/app`, если их нет.
4. `NavigationHistory` удаляет bootstrap-запись после первого перехода, чтобы
   кнопка «Назад» не вела на служебную страницу.
5. При ошибке CDP вкладка всё равно загружает целевой URL с чистым Chrome UA;
   Bootstrap и идентификация не являются блокирующими для навигации.

Базовые язык и локаль берутся из локали ОС и могут быть переопределены для
конкретной постоянной вкладки модулем `privacy/` (timezone, locale, список
языков, WebRTC и шум отпечатка) до первого запроса страницы.

## Значения

- User-Agent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ... Chrome/<major>.0.0.0 Safari/537.36`.
- `brands`: GREASE-бренд Chromium, `Google Chrome`, `Chromium`.
- Языки: `<primary>-<region>,<language>,en-US,en` (из `app.getLocale()` и
  `app.getLocaleCountryCode()`).
- `navigator.webdriver`, `window.chrome`, plugins/mimeTypes не подменяются
  без фактической необходимости.

## Безопасность и ограничения

Отладочный сеанс подключается только к WebContents браузерной вкладки и
отключается при её закрытии. `window.savedTabs` по-прежнему публикуется только
внутренней странице вкладок. Идентичность не гарантирует обход TLS- и
поведенческих отпечатков антибот-систем; она устраняет стандартные признаки
Electron, доступные в HTTP/JS-слое. Worker-контексты и внутренние
`WebContents` (Chrome UI, боковой блок, модуль) не входят в задачу этого
модуля.
