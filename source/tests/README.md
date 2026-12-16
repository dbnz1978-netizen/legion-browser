# Tests

## Назначение

Автоматические проверки логики, настроек, базы знаний, песочницы, цикла
инструментов, делегирования бесплатным чатам и соответствия IPC-каналов
preload. Всего 211 тестов.

## Состав

Браузер, вкладки и настройки:

- `url-resolver.test.mjs` — разбор URL, доменов и поисковых запросов,
  локальный адрес;
- `settings-store.test.mjs` — значения по умолчанию, сохранение, загрузка,
  ошибки и повреждённый файл;
- `side-panel-width.test.mjs` — ограничение ширины бокового блока;
- `copy-static.test.mjs` — копирование статики renderer, модулей, `skills/` и
  `site-templates/` (включая `skill.md`) из пути с точкой в имени проекта;
- `page-scrollbars.test.mjs` — CSS скроллбаров и подписка на `dom-ready`;
- `browser-identity.test.mjs` — Chrome User-Agent, Client Hints, языки и
  отсутствие Electron-маркеров;
- `saved-tabs-store.test.mjs`, `saved-tabs-metadata.test.mjs`,
  `saved-tabs-transfer.test.mjs` — библиотека вкладок, метаданные, прокси и
  приватность, экспорт/импорт;
- `browser-session-store.test.mjs` — снимок открытых вкладок;
- `tab-profiles.test.mjs` — имена профилей и осиротевшие каталоги;
- `privacy-settings.test.mjs` — параметры приватности и детерминированность
  скриптов;
- `favicon-url.test.mjs`, `favicon-resolver.test.mjs` — фавиконы и фоновый
  резолвер;
- `proxy-format.test.mjs`, `proxies-store.test.mjs`, `proxy-connect.test.mjs` —
  формат прокси, CRUD и проверка соединений;
- `tab-proxy-runtime.test.mjs` — режимы прокси вкладки.

Сборка и релиз:

- `release-data-backup.test.mjs` — `clean-release.mjs` сохраняет
  `release/win-unpacked/data` в `.release-data-backup`, а
  `restore-release-data.mjs` возвращает данные на место и удаляет бэкап.

Управление страницей:

- `page-journal.test.mjs` — формат файла журнала, `mark`/`clickedKeys`/`entries`,
  очистка страницы или всей вкладки, загрузка через новый экземпляр, удаление
  вкладки, повреждённый файл, порядок параллельных записей и безопасные имена
  файлов;
- `page-tool.test.mjs` — контекстная вкладка по умолчанию, фильтры снимка,
  аргументы `click`, `click_unseen`, `type`/`press`/`cdp`, ошибка
  `PAGE_INACTIVE`, валидация и отдельное поле `images` у `screenshot`.

Делегирование бесплатным чатам:

- `site-profile.test.mjs` — разбор и валидация JSON профиля сайта: валидный
  профиль, отказ битому JSON и неверному `kind`, пустые домены/селекторы,
  типы отправки `enter`/`click`, нормализация селекторов;
- `site-registry.test.mjs` — создание `<data>/sites`, seed шаблонов, отсутствие
  перезаписи пользовательских `profile.json`/`skill.md`, пропуск битых
  профилей, дублей `id` без учёта регистра и профилей с пересекающимися
  доменами;
- `site-delegation-service.test.mjs` — выбор профиля по вкладке вызывающего
  модуля, `site.skill` по явному `profile` и по вкладке, отказ явному
  неизвестному `profile` без fallback, отказ `site.ask` с неизвестным профилем;
- `site-tool.test.mjs` — действия `profiles`/`ask`/`skill`, передача
  `callerTabId`, `message`, `profile`, `tabId`, `timeoutMs` и сигнала, ошибки
  `INVALID_INPUT`/`INVALID_ACTION`, проброс `SITE_TIMEOUT` и маппинг отмены
  `PageAutomationError` в `CANCELLED`.

Правая колонка и интеллекты:

- `tab-panel-coordinator.test.mjs` — запуск, отдельный host каждой вкладки,
  переключение без перезагрузки, смена/закрытие модуля, удаление и fallback
  сессии, очистка состояния временной вкладки;
- `intellects-manifest.test.mjs` — манифест, безопасные пути и whitelist хостов;
- `intellects-archive.test.mjs` — распаковка архива, path traversal и состав
  упакованного DeepSeek-модуля;
- `intellects-store.test.mjs` — CRUD экземпляров, зашифрованный ключ, состояние
  и контекст;
- `intellect-state.test.mjs` — изоляция состояния по вкладкам, однократная
  миграция старого общего состояния и обновление встроенного модуля с
  сохранением ключа/состояния;
- `module-http-proxy.test.mjs` — авторизация, SSE-поток, multipart-загрузка и
  whitelist хостов;
- `preload-channels.test.mjs` — все имена каналов из shared присутствуют в
  четырёх preload-файлах без дублей.

DeepSeek:

- `deepseek-module.test.mjs` — SSE-парсер, разбор моделей/баланса, сборка
  запросов, форма загрузки файла, ограничение высоты поля ввода и выбор
  SVG-иконок; поля кэша и расчёт процента попадания;
- `deepseek-attachments.test.mjs` — отложенная загрузка вложений: до отправки
  сетевых запросов нет, загрузка идёт при отправке, удаление из очереди и
  очистка отправляют `DELETE /files/{id}`, а успешная отправка — нет;
- `deepseek-tool-loop.test.mjs` — отправка tools, системное сообщение, разбор
  потоковых `tool_calls`, вызов `callTool`, возврат результата `role: "tool"` в
  следующий раунд, суммирование `usage` и `requests`, загрузка изображения
  скриншота через Files API, отсутствие base64 в тексте результата, сообщение
  `user` с `file_id`, удаление загруженного файла после генерации, лимит
  10 изображений и fallback при ошибке `getAgentSetup`.

База знаний:

- `knowledge-diff.test.mjs` — LCS-diff, метаданные, create/delete, отсутствие
  ложных изменений;
- `knowledge-service.test.mjs` — загрузка стартовых app-навыков,
  `index`/`search`/`read`, статусы/области/теги/лимиты, read-only app base и
  overrides, `apply`, `reject`, `revert`, `promote`, персистентность,
  конкурентные версии, миграция и повреждённые файлы; проверяются точный набор
  из пяти JSON-файлов app-базы (включая `site-delegation`), отсутствие
  `site-chatgpt` в app-базе и `site` в списке tools аудита;
- `knowledge-audit.test.mjs` — дубли, конфликты, битые ссылки, неизвестные tools,
  устаревшие overrides/записи/предложения и неизменность файлов;
- `knowledge-tool.test.mjs` — инструмент `knowledge`: авто-область памяти
  агента, применение только после подтверждения, отклонение карточки и запрет
  `scopeId` другой вкладки.

Песочница:

- `sandbox-job.test.mjs` — план, безопасные пути, шаги, архивы, вложения и
  отчёт;
- `sandbox-job-pipeline.test.mjs` — очередь, план, файлы/архивы, лимиты,
  retention, восстановление, отмена и общий workspace;
- `sandbox-retention.test.mjs` — retention, лимиты, `clearTab`, константы;
- `sandbox-workspace.test.mjs` — фасад `SandboxWorkspaceService`.

## Интерфейсы

Запуск: `npm test`. Перед тестами npm автоматически запускает `pretest` →
`npm run build`, поэтому проверяются актуальные скомпилированные модули из
`dist/`. Сами тесты вызывают `node --test` и используют `createRequire`.

## Зависимости

Node.js 24 (`node:test`, `node:assert/strict`), временные файлы `node:fs/promises`
и `node:os`, `adm-zip` и `node:zlib` (тестовый ZIP-хелпер). Electron в
модульных тестах не запускается.

## Взаимодействие

`npm run dist` сначала собирает `dist/`, затем запускает тесты, и только после
успеха упаковывает приложение. Ошибка теста останавливает сборку релиза.

## Конфигурация

Тестовые файлы лежат в `tests/`. Временные каталоги создаются в `tmpdir()` и
удаляются после каждого теста. Сообщение о повреждённом JSON в выводе —
ожидаемое предупреждение `SettingsStore`, тест при этом проходит.

## Ограничения

Модульные тесты не поднимают Electron, не проверяют реальный IPC и вёрстку.
Тестов для `ToolRegistry` и большинства доменов tools, а также для ручной
карточки подтверждения нет; для `page` проверяются инструмент и журнал, для
`site` — реестр, профиль, сервис и инструмент (включая проброс аргументов и
ошибок).
Остальные сценарии проверяются вручную и описаны в `../docs/TESTING.md`.
Отдельно проверяются сборка модульного архива и его распаковка; реальный
Electron/чат/настройки проверяются вручную с mock-API и реальным DeepSeek API.
