# Knowledge

## Назначение

Сервис базы знаний ЛЕГИОНА по разделу 14.6 ТЗ. Единое хранилище со слоями
`app` (read-only база), `app_overrides`, `user`, `agent` и типами записей
`skill`, `knowledge`, `memory`. Сервис не зависит от IPC, реестра tools и
renderer; в приложении он создаётся в `app-lifecycle.ts`, а хост-обвязка
(`tools/knowledge-tool.ts`, `knowledge-approval-panel.ts`,
`shared/knowledge-approval.ts`, `renderer/approval/`) использует его через
публичный API.

## Состав

- `knowledge-types.ts` — публичные типы: запись, контекст, diff, предложение,
  ревизия, входы/выходы операций, отчёт аудита.
- `knowledge-errors.ts` — `KnowledgeError` и коды ошибок `KNOWLEDGE_*`.
- `knowledge-queue.ts` — последовательная очередь изменяющих операций.
- `knowledge-schema.ts` — валидация входов, разбор/миграция файлов записей,
  сериализация записей, предложений и ревизий, генерация id.
- `knowledge-query.ts` — фильтры (слой, тип, теги, область, контекст), поиск
  по тексту, сниппеты, сортировка и лимиты.
- `knowledge-diff.ts` — построчный LCS-diff содержимого и diff метаданных,
  текстовая форма для карточки.
- `knowledge-record-builder.ts` — общие сборка полей/записей, разрешение
  области, проверка версии и финализация предложения.
- `knowledge-proposals.ts` — построение предложений `propose`
  (create/update/delete) без записи на диск.
- `knowledge-transitions.ts` — построение предложений `revert` и `promote`.
- `knowledge-commit.ts` — применение pending-предложения: проверка версий,
  запись, ревизии, перевод предложения в `applied`/`conflict`.
- `knowledge-store.ts` — файловое хранилище (одна запись — один JSON-файл),
  загрузка, миграция, эффективный каталог, сохранение предложений и ревизий.
- `knowledge-audit.ts` — аудит без изменения данных.
- `knowledge-service.ts` — публичный фасад `KnowledgeService`.

Стартовые app-навыки лежат в `source/skills/app/`:
`app-control.json`, `sandbox.json`, `knowledge-management.json`,
`page-control.json`, `site-delegation.json`. Профилей и навыков сайтов в базе
знаний нет: они хранятся в `<data>/sites/<id>/profile.json` и `skill.md`
(см. `site-delegation`).

## Формат хранения

Выбран JSON: файл содержит запись целиком и не требует парсера frontmatter.
Одна запись — один файл `<id>.json`. Поля записи:

`id`, `layer`, `kind`, `title`, `description`, `scope`, `scopeId` (для
не-global), `tags`, `status`, `content`, `source`, `version`, `createdAt`,
`updatedAt`, необязательные `links`, `tools`; для `app_overrides` обязательны
`baseId` и `baseVersion`, причём `baseId === id`.

Идентификатор: `[a-z0-9][a-z0-9._-]{0,79}`. Если `id` не передан при создании,
генерируется `<kind>-<uuid>`. `version` — целое `>= 1`, увеличивается при
каждом применённом изменении; `createdAt` сохраняется, `updatedAt` меняется.
Файлы записей содержат также `schemaVersion: 1`.

Каталог данных (`dataDir` задаёт конструктор):

```
<dataDir>/
  app_overrides/<id>.json
  user/<id>.json
  agent/<id>.json
  proposals/<proposalId>.json
  revisions/<revisionId>.json
```

App base читается из `appBaseDir` и никогда не записывается. Допустимы оба
варианта пути: каталог с записями (в репозитории — `source/skills/app`) или
корень skills с подкаталогом `app/` (например, `dist/skills` после
копирования `source/skills`): если в `appBaseDir/app` есть JSON-файлы, они
читаются оттуда, иначе — JSON-файлы из самого `appBaseDir`. Предложения и
ревизии — отдельные файлы, как и записи. `proposals/` и `revisions/` не
являются слоями знаний.

### Overrides

- Изменение записи `app` через `propose({ operation: "update", layer: "app" })`
  создаёт/обновляет запись в `app_overrides` с тем же id, `baseId` и
  `baseVersion` текущей базовой записи. Базовый файл не меняется.
- Активное или архивное переопределение заменяет базовую запись в эффективном
  каталоге. `proposed`-переопределение базу не скрывает: она остаётся активной,
  а черновик виден только в `list({ statuses: ... })`/`read` с layer.
- Прямое создание `app_overrides` возможно через `operation: "create"` с
  `baseId` существующей записи. Удалять базовые записи нельзя; для скрытия
  используйте `update` со `status: "archived"` (получится override).
- При обновлении/создании override его `baseVersion` становится текущей
  версией базы (пользователь подтверждает rebase). При несовпадении версии на
  `apply` предложение получает статус `conflict` и не применяется.

### Профили сайтов

Профили и необязательные навыки сайтов для `site.ask` не входят в базу знаний:
они лежат в `<data>/sites/<id>/profile.json` и `skill.md`, читаются
`SiteRegistry` и не попадают в общий индекс `getSkills`. В `knowledge`
остаются общие знания и пользовательские инструкции; app-запись `site-chatgpt`
удалена. Формат профиля и работа с ним описаны в
`site-delegation/README.md`.

### Миграция

Файлы без `schemaVersion` (схема v0) мигрируют при загрузке: `id` выводится из
имени файла, `layer` — из каталога, недостающие `description`, `tags`,
`status`, `scope`, `source`, `version`, `createdAt`, `updatedAt` получают
значения по умолчанию (`active`, `global`, `1`, текущее время), после чего
редактируемые слои перезаписываются в схеме v1. App base нормализуется только
в памяти. Повреждённые файлы не блокируют запуск: они попадают в
`loadIssues` и отчёт аудита. Файлы с версией схемы новее поддерживаемой
пропускаются с предупреждением.

## Публичный API

```ts
new KnowledgeService({
  appBaseDir: string,   // каталог app base, только чтение
  dataDir: string,      // переносимый пользовательский каталог
  clock?: () => Date,   // для тестов/воспроизводимости
  defaultAuthor?: string // по умолчанию "agent"
})
```

Методы:

- `initialize(): Promise<void>` — загрузка (идемпотентна; прочие методы
  инициализируют сервис сами).
- `index(options?): Promise<KnowledgeIndexEntry[]>` — краткий каталог
  активных записей (архивные — с `includeArchived`), `proposed` не попадают
  никогда. Фильтры: `layers`, `kinds`, `tags` (AND), `scope`, `scopeId`,
  `context`, `limit` (по умолчанию 200, максимум 1000).
- `list(options?): Promise<KnowledgeIndexEntry[]>` — управленческий список с
  `statuses` (по умолчанию `["active"]`, можно передать `proposed` и
  `archived`).
- `search({ query?, layers?, kinds?, tags?, scope?, scopeId?, context?,
  includeArchived?, limit? }): Promise<KnowledgeSearchResult[]>` — только
  активные (и архивные при флаге), `proposed` исключены. По умолчанию 10,
  максимум 50; возвращает `score` и `snippet`.
- `read(id, { layer?, context?, includeProposed? }): Promise<KnowledgeRecord>` —
  полный текст. Без `layer` возвращается эффективная запись (override важнее
  базы); `proposed` по умолчанию не читается.
- `audit({ tools?, maxAgeDays?, staleProposalDays? }): Promise<KnowledgeAuditReport>`
  — только чтение, см. ниже.
- `propose(input): Promise<KnowledgeProposal>` — создать pending-предложение.
  `input.operation`: `create` | `update` | `delete`.
- `apply(proposalId, { approvedBy? }): Promise<KnowledgeProposal>` — применяет
  pending-предложение, пишет запись, ревизию и обновляет предложение.
  **Хост-онли**: не регистрировать как tool модели.
- `reject(proposalId, { rejectedBy?, reason? }): Promise<KnowledgeProposal>`.
- `revert({ revisionId, author?, summary? }): Promise<KnowledgeProposal>` —
  создать pending-предложение отката (не применяет).
- `promote({ id, fromLayer?, toLayer, mode?: "copy" | "move", targetId?,
  author?, summary? }): Promise<KnowledgeProposal>` — создать pending-предложение
  копирования/переноса в `user`, `agent` или `app_overrides`.
- `listProposals(options?)`, `getProposal(proposalId)`,
  `getRevision(revisionId)`, `listRevisions({ recordId?, layer?, limit? })`.

Ключевые типы: `KnowledgeRecord`, `KnowledgeIndexEntry`,
`KnowledgeSearchResult`, `KnowledgeContext`, `KnowledgeProposal`,
`KnowledgeRevision`, `KnowledgeDiff`, `KnowledgeAuditReport`,
`KnowledgeProposeInput` (`create`/`update`/`delete`), `KnowledgeRevertInput`,
`KnowledgePromoteInput`, `KnowledgeApplyOptions`, `KnowledgeServiceOptions`.
Ошибки — `KnowledgeError` с `.code` (`KNOWLEDGE_INVALID_INPUT`,
`KNOWLEDGE_RECORD_NOT_FOUND`, `KNOWLEDGE_APP_BASE_READ_ONLY`,
`KNOWLEDGE_VERSION_CONFLICT`, `KNOWLEDGE_SCOPE_REQUIRED`,
`KNOWLEDGE_PROPOSAL_NOT_PENDING`, `KNOWLEDGE_PROPOSAL_CONFLICT` и др.).

### Предложения, ревизии, подтверждение

`propose`/`revert`/`promote` не меняют записи: создаётся файл предложения со
снимками `before`/`after`, diff и `expectedVersion`/`expectedBaseVersion`.
Единственный путь записи — явный вызов `apply(proposalId)` хостом после
нажатия «Применить» в diff-карточке. Без подтверждения модель может только
создавать предложения. `reject` помечает предложение отклонённым.

При `apply`:

- проверяются версия целевой записи и (для override) версия базовой записи;
  при расхождении предложение переводится в `conflict`, запись не меняется,
  выбрасывается `KNOWLEDGE_PROPOSAL_CONFLICT`;
- создаётся ревизия с `id`, `recordId`, `layer`, `action`, полными снимками
  `before`/`after`, `author` (автор предложения), `approvedBy` (кто применил),
  `createdAt`, `proposalId`, `summary`, `origin` (`propose`/`revert`/`promote`);
- `version` записи увеличивается, `updatedAt` — время применения;
- `promote` с `mode: "move"` дополнительно удаляет исходную запись и создаёт
  вторую ревизию; `revisionIds` содержит обе, `revisionId` — первую;
- повторный `apply`/`reject` уже применённого или отклонённого предложения
  возвращает `KNOWLEDGE_PROPOSAL_NOT_PENDING`.

`revert` принимает `revisionId` любой ревизии: откат изменения, откат создания
(удаление) или откат удаления (восстановление). Откат всегда оформляется
pending-предложением и применяется через `apply`. После применения создаётся
новая ревизия с `origin: "revert"` и `originRevisionId`.

У `promote` с `mode: "move"` два изменения (создание/обновление цели и
удаление источника), поэтому в `revisionIds` две ревизии. Чтобы полностью
отменить перенос, откатите сначала ревизию целевой записи (удаление), затем
ревизию удаления источника (восстановление): иначе одинаковый id окажется в
двух слоях и `apply` вернёт конфликт.

### Область и память агента

`KnowledgeContext` — `{ workspaceId?, moduleId?, tabId?, sessionId? }`.
Для записей `agent` при создании без `scope` выбирается самый конкретный
доступный контекст: `session` → `tab` → `module`; без контекста — ошибка
`KNOWLEDGE_SCOPE_REQUIRED`. `global` для агента допустим только с явным
`scope: "global"` и всё равно проходит через подтверждение `apply`.
Для `user` без `scope` по умолчанию `global`; для `tab`/`module`/`session`
`scopeId` можно взять из `context`. Для не-global без контекста нужен явный
`scope` + `scopeId`.

Если в `index`/`search`/`read` передан `context`, записи с областями
`workspace`/`tab`/`module`/`session` видны только при совпадении `scopeId`
с соответствующим полем контекста; `global` виден всегда. Без `context`
видны все области (управленческий режим).

### Аудит

`audit` возвращает `{ generatedAt, recordCount, counts, issues, summary }`.
Проверки (предупреждения ничего не удаляют и не исправляют):

- схема/загрузка: `load-error`, `schema-invalid`, `unsupported-schema`,
  `app-base-missing`, `load-error` для proposals/revisions;
- `duplicate-content`, `duplicate-title`, `conflict-title`, `id-conflict`;
- `broken-link` по полю `links` (id записей);
- `unknown-tool` по полю `tools`, если в `audit` передан список `tools`
  (без списка проверка пропускается). Хост передаёт имена инструментов в
  своём формате регистрации; стартовые app-навыки используют имена групп
  (`tabs`, `saved_tabs`, `proxies`, `settings`, `ui`, `modules`, `sandbox`,
  `knowledge`, `site`, `page`);
- `stale-override`: отсутствующая база или несовпадение `baseVersion` с
  текущей версией app-записи;
- `invalid-scope`: не-global без `scopeId`;
- `stale-record`: редактируемые записи старше `maxAgeDays` (по умолчанию
  365; app base не проверяется; `<= 0` отключает);
- `stale-proposal`: pending-предложения старше `staleProposalDays`
  (по умолчанию 14; `<= 0` отключает).

### Diff

`KnowledgeDiff` содержит изменения метаданных (`fields`: id, layer, kind,
title, description, scope, scopeId, tags, status, source, links, tools,
baseId, baseVersion) и построчные hunks (`hunks`, `additions`, `removals`).
Используется LCS по строкам без внешних зависимостей; при слишком большом
блоке (произведение длин > 1 000 000) — fallback «удалить всё/добавить всё» с
флагом `truncated`. `formatKnowledgeDiff(diff)` даёт текстовую форму для
копирования/отладки.

### Конкурентность

Все изменяющие операции (`propose`, `apply`, `reject`, `revert`, `promote`)
идут через `SerialQueue`; чтения ждут `idle()`. Версия проверяется при
создании предложения (`expectedVersion`) и повторно при `apply`, поэтому
параллельные изменения не перезаписывают друг друга: второе предложение
получает `conflict`. Рассчитано на один Main-процесс; межпроцессной файловой
блокировки нет.

## Тесты

- `tests/knowledge-diff.test.mjs` — LCS-diff, метаданные, create/delete,
  отсутствие ложных изменений.
- `tests/knowledge-service.test.mjs` — загрузка стартовых app-навыков,
  `index`/`search`/`read`, статусы/области/теги/лимиты, read-only app base +
  overrides, явный `apply`, `reject`, `revert` (включая откат удаления),
  `promote` copy/move и promote в override, область памяти агента,
  персистентность после перезапуска, конкурентные версии, миграция v0 и
  повреждённые файлы; проверяются точный набор из пяти JSON-файлов app-базы
  (включая `site-delegation`), отсутствие `site-chatgpt` в app-базе и
  отсутствие `unknown-tool` при передаче `site`.
- `tests/knowledge-audit.test.mjs` — дубли, конфликты, битые ссылки,
  неизвестные tools, устаревшие/orphan overrides, устаревшие записи и
  предложения, неизменность файлов после аудита.
- `tests/knowledge-tool.test.mjs` — инструмент `knowledge`: авто-область памяти
  агента, применение только после подтверждения, отклонение карточки и запрет
  `scopeId` другой вкладки.

Тесты используют собранный `dist/main/knowledge/*.js` и запускаются штатным
`npm test` (перед ним `npm run build`).

## Интеграция

Сервис не импортирует IPC, реестр tools и approval UI. Хост-обвязка создаётся
в `app-lifecycle.ts`:

1. `KnowledgeService` создаётся с `appBaseDir` = `SKILLS_DIR` (`dist/skills`,
   внутри — `app/`) и `dataDir` = `<userData>/knowledge`; вызывается
   `initialize()`. Ошибка загрузки логируется, приложение продолжает запуск.
   Загрузку app-skills выполняет `KnowledgeService`; `IntellectStore` навыки не
   читает.
2. `scripts/copy-static.mjs` копирует `source/skills` в `dist/skills`
   (`copy-static.test.mjs` проверяет копирование).
3. Инструмент `tools/knowledge-tool.ts` предоставляет только `index`, `search`,
   `read`, `audit`, `propose`, `revert`, `promote`. `apply` и `reject` в
   списке tools модели отсутствуют; их вызывает `KnowledgeApprovalPanel`
   после нажатия кнопки в host-карточке (`renderer/approval/`).
4. `KnowledgeContext` собирается из `ToolContext`: `workspaceId: "legion"`,
   `moduleId`, `tabId` и, при наличии, `sessionId`; для `propose` агента это
   задаёт область памяти по умолчанию.
5. Для `AgentSetup.skills` `app-lifecycle` берёт краткий каталог:
   `knowledgeService.index({ kinds: ["skill"], layers: ["app",
   "app_overrides", "user"], limit: 100, context })` и преобразует записи в
   `AgentSkillSummary` (`id`, `title`, `description`, `layer`, `kind`).
6. В `service.audit({ tools })` передаётся список имён инструментов реестра
   (`TOOL_NAMES`: `tabs`, `saved_tabs`, `proxies`, `settings`, `ui`, `modules`,
   `knowledge`, `sandbox`, `site`, `page`); для diff-карточки используются
   `proposal.diff` и `formatKnowledgeDiff`.
7. Карточка подтверждения принадлежит Main: `KnowledgeApprovalPanel` показывает
   diff, источник и вкладку, отправляет решение через IPC
   `knowledge:approval-decision`; не нажатая карточка или отменённая генерация
   оставляют предложение неприменённым.
8. Профили сайтов `SiteDelegationService` читает не из `KnowledgeService`, а
   через `SiteRegistry` из `<data>/sites`; база знаний для них не используется.

Публичные операции `apply`/`reject` по-прежнему предназначены только для host,
а не для модели. Отдельного отображения `audit.issues` в интерфейсе пока нет:
аудит доступен через инструмент и API сервиса.

## Ограничения

- `app`-записи нельзя создавать/удалять/изменять напрямую; для скрытия
  используйте override со статусом `archived`.
- `app_overrides` поддерживаются только для существующих записей `app`
  (id override = id базы); orphan-overrides сохраняются, но аудит их отмечает.
- Идентификаторы записей уникальны между слоями (кроме пары app + override);
  при коллизии `read` без `layer` бросает `KNOWLEDGE_AMBIGUOUS_ID`.
- Нет автоматической очистки старых предложений/ревизий и сжатия файлов.
- Профили и навыки сайтов не входят в базу знаний: они хранятся в
  `<data>/sites/` и валидируются `SiteRegistry` при сканировании; битые
  профили пропускаются с предупреждением в консоль.
- Полные тексты записей не кладутся в системный промпт: `index` отдаёт только
  метаданные, `search` — сниппеты, `read` — запись по id.
