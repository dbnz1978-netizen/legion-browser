# Site delegation

## Назначение

Делегирование задания бесплатному веб-чату одним высокоуровневым вызовом
`site.ask` (разделы 16 и 17 ТЗ). Правый модуль остаётся оркестратором и получает
только итоговый ответ, что снижает расход платных токенов. Сервис использует
`PageAutomationService` (`page`/CDP) для работы с DOM и `SiteRegistry` для
профилей сайтов; `KnowledgeService` не используется. Модель не собирает
страницу вручную.

## Состав

- `site-profile.ts` — `SiteDelegationError`, типы `SiteProfileSend`,
  `SiteProfile`, `SiteProfileSummary` и `parseSiteProfileContent(content,
  sourceId)`: разбор JSON профиля и валидация;
- `site-registry.ts` — `SiteRegistry`: создание `<data>/sites`, seed шаблонов
  из `site-templates`, сканирование и валидация `profile.json`, проверка
  наличия `skill.md`, кеш каталога на 1,5 с, `loadProfiles()`,
  `listProfiles()` и `skill(profileKey)`;
- `site-delegation-service.ts` — `SiteDelegationService` с `listProfiles()`,
  `skill(options)` и `ask(options)`: выбор и активация вкладки, ввод, отправка,
  ожидание ответа по селекторам и ошибки;
- инструмент `src/main/tools/site-tool.ts` — действия `ask`/`profiles`/`skill`,
  проверка аргументов и преобразование ошибок в `ToolError`;
- регистрация — `src/main/app/app-lifecycle.ts`: `SiteDelegationService` получает
  `SiteRegistry` с `dataRoot` = `<userData>` и `templatesRoot` =
  `SITE_TEMPLATES_DIR` (`dist/site-templates`); системные инструкции —
  `src/main/tools/instructions.ts`;
- стартовые app-навыки — `source/skills/app/` (5 файлов: `app-control.json`,
  `knowledge-management.json`, `page-control.json`, `sandbox.json`,
  `site-delegation.json`); `app-control.json` перечисляет действия `site`,
  включая `skill`; шаблон ChatGPT —
  `source/site-templates/chatgpt/{profile.json,skill.md}`.

## Хранилище

- `<data>/sites/<id>/profile.json` — профиль сайта (обязателен);
- `<data>/sites/<id>/skill.md` — необязательный навык сайта;
- `<source>/site-templates/<id>/` — встроенные шаблоны, при сборке копируются в
  `dist/site-templates/`.

Это не база знаний и не `app`-слой: профили — конфигурация Main для инструмента,
навыки — необязательные инструкции для модели по конкретному сайту. В общий
индекс `getSkills` они не входят и автоматически модели не отправляются.
`site.profiles` отдаёт только метаданные, а `site.skill` — текст выбранного
навыка.

При первом обращении `SiteRegistry` создаёт `<data>/sites` и копирует из
`templatesRoot` отсутствующие `profile.json` и `skill.md`; существующие
пользовательские файлы не перезаписываются. Затем реестр читает только папки с
`profile.json`, валидирует профиль, проверяет уникальность `id` без учёта
регистра и пересечение доменов (совпадение или вложенный поддомен). Битый
профиль, профиль с уже занятым `id` и профиль с пересекающимся доменом
пропускаются с предупреждением `[site] профиль ... пропущен`; список
сортируется по `id`. `hasSkill` показывает наличие `skill.md` рядом с профилем.
Результат кешируется на 1,5 с; `listProfiles()` и `skill()` перечитывают каталог
принудительно.

Профиль ChatGPT поставляется шаблоном `site-templates/chatgpt/`. В app-базе
остаются только пять универсальных навыков; старая app-запись `site-chatgpt`
удалена.

## Формат профиля

`<data>/sites/<id>/profile.json` содержит JSON. Пример — поставляемый шаблон
ChatGPT:

```json
{
  "schemaVersion": 1,
  "kind": "site-profile",
  "id": "chatgpt",
  "title": "ChatGPT",
  "domains": [
    "chatgpt.com",
    "chat.openai.com"
  ],
  "input": {
    "selectors": [
      "textarea#prompt-textarea",
      "#prompt-textarea",
      "textarea[placeholder]",
      "[contenteditable=\"true\"][role=\"textbox\"]",
      "[contenteditable=\"true\"][data-lexical-editor=\"true\"]"
    ]
  },
  "send": { "type": "enter", "key": "Enter" },
  "answer": {
    "selectors": [
      "[data-chatgpt-assistant-response]",
      "[data-message-author-role=\"assistant\"]",
      "section[aria-label=\"DIL content\"]"
    ],
    "contentSelector": "[data-response-body]"
  },
  "generating": {
    "selectors": [
      "button[data-testid=\"stop-button\"]",
      "button[aria-label*=\"Останов\"]",
      "button[aria-label*=\"Stop\"]"
    ]
  },
  "timeoutMs": 90000,
  "pollMs": 300,
  "stableMs": 1000
}
```

Валидатор требует:

- `schemaVersion` — только `1`, `kind` — только `site-profile`;
- `id`, `title`, `domains` — непустые строки и непустой список доменов; домены
  приводятся к нижнему регистру;
- `input.selectors`, `answer.selectors` — непустые списки непустых строк, дубли
  удаляются;
- `send.type` — `enter` (необязательный `key`, по умолчанию `Enter`) или
  `click` (непустой `send.selectors`);
- `answer.contentSelector` необязателен; `generating` необязателен, но при его
  наличии `generating.selectors` должен быть непустым списком;
- `timeoutMs`, `pollMs`, `stableMs` — необязательные положительные числа
  (округляются вниз).

Нарушения дают `SITE_PROFILE_INVALID`. Профили и навыки редактируются файлами в
`<data>/sites`; правка исходников не требуется. Поставляемый профиль ChatGPT
поддерживает авторизованный DOM (`[data-chatgpt-assistant-response]` и
`[data-response-body]`), старый авторизованный
`[data-message-author-role="assistant"]` и режим без входа
(`section[aria-label="DIL content"]`), поля ввода `textarea`/`contenteditable`,
отправку Enter и признак генерации по кнопке остановки.

## Как работает site.ask

1. Загрузить профили через `SiteRegistry` (с учётом кеша TTL 1,5 с); пустой
   список — `SITE_PROFILE_NOT_FOUND`.
2. Выбрать профиль и вкладку. Явный `profile` — id профиля или имя папки (без
   учёта регистра), явный `tabId` — конкретная вкладка. Без них берётся вкладка
   вызывающего модуля, если её домен совпадает с профилем, иначе первая
   открытая вкладка с известным профилем. Домен сравнивается по hostname:
   точное совпадение или поддомен. Несовпадение явного профиля с вкладкой —
   `SITE_PROFILE_MISMATCH`; отсутствие вкладки/профиля/подходящей вкладки —
   `SITE_TAB_NOT_FOUND`/`SITE_PROFILE_NOT_FOUND`.
3. Если вкладка не активна — `TabManager.activateTab`, пауза 200 мс; `site.ask`
   может сменить активную вкладку.
4. Найти поле ввода по `input.selectors` (`page.snapshot` с `selector` и
   `limit: 1`, опрос каждые 250 мс до таймаута); иначе — `SITE_INPUT_NOT_FOUND`.
5. Дождаться простоя: если задан `generating`, опрашивать селекторы до 15 с;
   генерация не закончилась — `SITE_BUSY`. Сохранить базовое состояние ответа
   (`count`, `text`, `generating`).
6. Ввести `message` (действие `page.type`; внутри сервис вызывает
   `PageAutomationService.typeText`) с очисткой поля и отправить: Enter или
   `send.key`, либо клик по `send.selectors` (кнопка ищется до 10 с; иначе —
   `SITE_ELEMENT_NOT_FOUND`).
7. Опрашивать ответ через `page.evaluate`: последний элемент `answer.selectors`
   (при наличии — внутри `contentSelector`), текст `innerText`/`textContent`.
   Новый ответ — рост числа элементов или изменение текста относительно
   базового. Ответ принимается после исчезновения генерации, при непустом
   тексте и стабильности текста `stableMs` подряд. Невалидный CSS в
   `answer.selectors`/`generating.selectors` и ошибка `querySelector` для
   `contentSelector` не прерывают опрос: используется сам элемент ответа или
   селектор пропускается. Таймаут — `timeoutMs` вызова, иначе `timeoutMs`
   профиля, иначе 60 с (ограничение 1–300 с); по таймауту — `SITE_TIMEOUT` с
   частичным текстом только нового ответа (исходный ответ до отправки в
   «Частично» не попадает). Отмена — `CANCELLED`. `pollMs` ограничен
   50–5000 мс (по умолчанию 300), `stableMs` — 100–30000 мс (по умолчанию
   1000).
8. Вернуть `{ profileId, tabId, answer, elapsedMs }`; `elapsedMs` считается от
   начала `ask`, включая загрузку профилей и активацию вкладки.

## Инструмент

- `profiles` — отсортированный по `id` список `{ id, title, domains, hasSkill }`;
- `ask` — обязательный `message`, необязательные `profile`, `tabId`,
  `timeoutMs`; возвращает `{ profileId, tabId, answer, elapsedMs }`;
- `skill` — необязательные `profile`, `tabId`. Явный `profile` ищется только по
  id/имени папки (без учёта регистра); неизвестный явный профиль даёт
  `SITE_PROFILE_NOT_FOUND` со списком доступных id без fallback на вкладку.
  Без `profile` профиль определяется по `tabId` или вкладке вызывающего модуля.
  Возвращает `{ profileId, skill, truncated }`: читается только `skill.md`
  выбранного сайта, текст ограничен 20 000 символов (лишнее отбрасывается,
  `truncated: true`), отсутствие файла даёт пустую строку и `truncated: false`.

Полный DOM, скриншоты и служебные сообщения не возвращаются. Неизвестные ключи,
пустой `message` и нечисловой `timeoutMs` отклоняются (`INVALID_INPUT`),
неизвестное действие — `INVALID_ACTION`.

## Ошибки

- `SITE_PROFILE_NOT_FOUND` — нет профилей, профиль или подходящая вкладка не
  найдены; для `site.skill` с явным неизвестным `profile` fallback на вкладку не
  выполняется;
- `SITE_PROFILE_INVALID` — профиль не прошёл разбор/валидацию (формирует
  парсер; при сканировании `data/sites` битый профиль пропускается);
- `SITE_PROFILE_MISMATCH` — вкладка не соответствует явному профилю;
- `SITE_TAB_NOT_FOUND` — явный `tabId` не найден;
- `SITE_INPUT_NOT_FOUND` — поле ввода не появилось до таймаута;
- `SITE_ELEMENT_NOT_FOUND` — кнопка отправки не найдена;
- `SITE_TIMEOUT` — ответ не получен или не стабилизировался до таймаута;
- `SITE_BUSY` — сайт продолжает генерировать предыдущий ответ;
- `CANCELLED` — вызов или генерация отменены, в том числе при отмене
  `PageAutomationError` из `page`;
- `SITE_ERROR` — неожиданная ошибка (не `PageAutomationError`), обёрнутая
  инструментом. Ошибки `page` с кодом (`PAGE_*`, `CANCELLED`) пробрасываются с
  исходным кодом.

Ошибки профиля возвращаются модели как структурированный `ToolError`; отдельных
всплывающих окон для них в интерфейсе нет.

## Миграция из knowledge

Автоматического переноса профилей из базы знаний нет: `SiteRegistry` читает
только `<data>/sites`, а `SiteDelegationService` не зависит от
`KnowledgeService`. Старая app-запись `site-chatgpt` удалена; ChatGPT создаётся
из шаблона при первом обращении к реестру. Профили и навыки, ранее хранившиеся
в `knowledge`, нужно перенести в `<data>/sites/<id>/` вручную.

## Ограничения

- Профиль зависит от разметки сайта; при изменении DOM нужен `page` и
  обновление файла `<data>/sites/<id>/profile.json`.
- Для каждого сайта не создаётся отдельный движок, инструмент или адаптер:
  используется один общий движок `site`, сайтовые особенности остаются в
  профиле и необязательном навыке; код-адаптер допустим только как исключение.
- Используется уже открытая вкладка с текущей сессией сайта; авторизация не
  копируется. Успех зависит от входа, лимитов, капчи и правил бесплатного
  сервиса.
- Для ввода и отправки `page` требует активную вкладку, поэтому сервис сам её
  активирует; активная вкладка приложения может измениться.
- Возвращается только последний ответ: без истории, DOM и скриншотов.
- Сервис доступен только локальным модулям. Работа поверх `page`/CDP не
  является защитной границей: селекторы профиля читают содержимое страницы.
  Профили и навыки сайтов — доверенные данные пользователя; пароли и ключи в
  них не записываются.

## Тесты

- `tests/site-profile.test.mjs` (4 теста) — разбор валидного профиля, отказ
  битому JSON и неверному `kind`, проверка доменов/селекторов/типа отправки,
  поддержка `send.type: "click"`;
- `tests/site-registry.test.mjs` (3 теста) — seed шаблонов в `<data>/sites`,
  список профилей и чтение `skill.md`, отсутствие перезаписи пользовательских
  файлов, пропуск битых профилей, дублей `id` без учёта регистра и профилей с
  пересекающимися доменами;
- `tests/site-delegation-service.test.mjs` (3 теста) — выбор профиля по вкладке
  вызывающего модуля, `site.skill` по явному `profile` и по вкладке, отказ
  явному неизвестному `profile` без fallback, отказ `site.ask` с неизвестным
  профилем;
- `tests/site-tool.test.mjs` (5 тестов) — `profiles`, проброс аргументов `ask`,
  `skill`, ошибки `INVALID_INPUT`/`INVALID_ACTION`, `SITE_TIMEOUT` и маппинг
  отмены `PageAutomationError` в `CANCELLED`;
- `tests/knowledge-service.test.mjs` — пять app-навыков (включая
  `site-delegation`), точный набор app-файлов, отсутствие `site-chatgpt` в
  app-базе и отсутствие `unknown-tool` при передаче `site` в аудит;
- ручная проверка и бенчмарк — `source/docs/TESTING.md` (разделы
  «Делегирование бесплатным чатам (site)» и «Перенос профилей сайтов в
  `data/sites`») и `tasks/site-ask-benchmark.md`.

Запуск: `npm test` (209/209) и `npm run typecheck`.
