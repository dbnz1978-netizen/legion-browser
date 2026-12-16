# ЛЕГИОН

- Готовое приложение для Windows: `release/win-unpacked/ЛЕГИОН.exe`
- Исходники: `source/`
- Техническое задание: `ТЗ.md`
- Эталонный макет: `design/mockups/legion-browser-ui-v3.png`
- Предпросмотр бокового блока: `design/mockups/legion-browser-sidebar-preview.png`
- Снимок собранного приложения: `design/screenshots/legion-browser-implemented.png`
- Модуль DeepSeek: `modules/deepseek-chat-1.1.1.zip`
- Модуль в готовой версии: `release/modules/deepseek-chat-1.1.1.zip`
- Профили сайтов: `<data>/sites/<id>/profile.json` и `skill.md` (шаблоны — в `source/site-templates/`)

## Устройство

Main process (`source/src/main`) управляет окном, вкладками, боковым блоком,
настройками, интеллектами, библиотекой вкладок и IPC. Открытые вкладки и их
контекст правой колонки сохраняются между запусками; страница «Мои вкладки»
открывается кнопкой «Домой», показывает таблицу с выбором строк, массовым
удалением и экспортом/импортом JSON, а постоянные вкладки хранят фавикон,
ширину правого блока и время паузы. Каждая открытая вкладка работает в
отдельном изолированном Chromium-профиле; две вкладки одного сайта могут быть
авторизованы под разными аккаунтами, а профиль удаляется вместе с постоянной
вкладкой. Временные и осиротевшие профили очищаются автоматически.
Preload (`source/src/preload`) публикует
ограниченный `window.legion` и `window.savedTabs` только внутренней странице;
внешние сайты получают согласованную идентичность Chrome без признаков
Electron;
renderer-поверхности (`source/src/renderer`)
работают через него, а сайты отображаются в отдельных Chromium
`WebContentsView`. Менеджер интеллектов в правой колонке загружает архивы;
открытый модуль DeepSeek работает в отдельном view и использует host bridge.
Общие типы и каналы лежат в `source/src/shared`. Архитектура и README модулей:
`source/docs/ARCHITECTURE.md`, `source/README.md`. Описание макетов:
`design/README.md`.

Для запуска готовой версии Node.js не требуется: откройте
`release/win-unpacked/ЛЕГИОН.exe`. Пользовательские данные создаются рядом с
EXE в папке `data/`.

Для пересборки из исходников нужен Node.js 24 или новее:

```powershell
cd source
npm run dist
```

Подробности — в `source/README.md` и `source/docs/`.
