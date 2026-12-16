# Песочница заданий (job-конвейер)

Модуль переносит из старого приложения полный конвейер заданий песочницы
(ТЗ 14.7) без legacy inbox/outbox, обработчиков и сценарных интеграций.
Он не импортирует модули старого приложения (`automation`, `logging`,
`scenario*`, `sandbox-service`, `sandbox-bridge`, `sandbox-chat`,
`instruction-store`); в приложении создаётся в `app-lifecycle.ts` и
используется инструментом `sandbox` (`src/main/tools/sandbox-tool.ts`).

## Состав

| Файл | Назначение |
| --- | --- |
| `sandbox-job.ts` | Разбор плана (`parseSandboxJob`), выполнение шагов (`runSandboxJob`), безопасные пути, запись `*.result.json`/`*.report.md`. |
| `sandbox-job-store.ts` | Каталоги заданий, `job.json`/`status.json`, нумерация скачиваний, retention, лимиты, восстановление после перезапуска. |
| `sandbox-job-runner.ts` | Очередь заданий, план → `work/` → шаги → `outbox/result.json`, доставка отчёта один раз, отмена. |
| `sandbox-plan.ts` | Поиск и перенос плана: `files/` + `unpacked/` → `plan/sandbox-plan.json`. |
| `sandbox-files.ts` | Сопоставление скачанных файлов/распакованных архивов с `plan.files`. |
| `sandbox-archive.ts` | Безопасная распаковка zip/tar со всеми проверками. |
| `sandbox-file-markers.ts` | `parseFileMarker` протокола `[[MSB-FILE ...]]` и нормализация пути. |
| `sandbox-logger.ts` | Локальный логгер на `console`; хост может подменить его через `setSandboxLogger`. |
| `sandbox-workspace-service.ts` | Фасад `SandboxWorkspaceService` для одного общего workspace. |

## Раскладка общего workspace

Один workspace на всё приложение: `<workspaceRoot>` (например,
`<data>/Sandbox`) содержит

```text
jobs/<tabId>/<YYYYMMDD-HHMMSS>_<jobId>/
  files/        скачанные файлы (включая план; нумерация 00001_...)
  archives/     скачанные архивы (удаляются после успешной распаковки)
  attachments/  вложения чата (копируются в work/attachments/)
  plan/         sandbox-plan.json — единственный план задания
  unpacked/     безопасно распакованные архивы
  work/         рабочий каталог, в котором выполняются шаги
  outbox/       result.json, attachments/ (то, что можно отдать в чат)
  status.json   incoming | running | done | failed | stale
  job.json      jobId, tabId, projectPath, createdAt
```

`SandboxJobStore` создаётся либо с `root` (общий workspace), либо, для
совместимости со старыми тестами, с `getFolderPath` (папка сессии вкладки;
тогда задания лежат в `<folder>/Sandbox/jobs/...`). В общем режиме
`create(tabId)`, `routeDownload(tabId, undefined, name)`, `current(tabId)` и
`listJobs(tabId)` работают без папки сессии.

## Полный конвейер

1. `SandboxJobStore.currentOrCreate(tabId)` или `routeDownload` создаёт job;
   файлы с номером `00001_<имя>` уходят в `files/`, архивы — в `archives/`.
2. `SandboxJobRunner.invoke(tabId)`:
   - распаковывает все архивы из `archives/` в `unpacked/` (zip/tar,
     лимиты, запрет `..`, абсолютных путей, symlink, паролей, конфликтов);
   - находит ровно один план в `files/`/`unpacked/` (tagged
     `kind: "sandbox-plan"` или `schema: "msb.sandbox-plan/v1"`, либо
     legacy-план без `kind/schema`), переносит его в `plan/`;
   - собирает `work/`: при объявленном `plan.files` — строгое
     сопоставление по номерам скачиваний и точным путям архива; без
     `files` — старый путь по маркерам/именам;
   - снимает строку `[[MSB-FILE ...]]` в копии `work/` (исходник в `files/`
     не меняется), добавляет UTF-8 BOM PowerShell-скриптам;
   - выполняет шаги по порядку, останавливается на первой ошибке;
   - пишет `outbox/result.json` (с готовым `<SANDBOX_RESULT id="...">`)
     и копирует `plan.attach` в `outbox/attachments/`.
3. Отчёт доставляется один раз: `status.resultDelivered`. Повторный вызов
   возвращает `RESULT_ALREADY_DELIVERED` / `NO_ACTIVE_JOB`.

## Быстрый старт для интеграции

```ts
import { SandboxWorkspaceService } from "./sandbox/sandbox-workspace-service.js";

const sandbox = new SandboxWorkspaceService({ workspaceRoot: "<data>/Sandbox" });

// 1) создать задание с планом и входными файлами/архивами
const created = sandbox.createJob({
  tabId: "tab-1",
  plan,                              // объект плана или JSON-текст
  files: { "index.html": "<h1>…</h1>" },
  archives: { "bundle.zip": bytes }  // или [{ name, data }]
});
// created => { jobId, root, tabId, job, paths }

// 2) запустить без сценарной системы
const run = await sandbox.run(created.job); // или created.jobId / tabId
// run.invocation — результат для чата, run.status/result/report — свежие данные

// 3) статус/результат/отчёт в любой момент
sandbox.status(created.jobId);
sandbox.result(created.jobId);
sandbox.report(created.jobId);

// 4) отмена incoming/running
await sandbox.cancel(created.jobId);
```

В ЛЕГИОНЕ `SandboxWorkspaceService` создаётся в `app-lifecycle.ts` с
`workspaceRoot` = `<userData>/Sandbox`; при старте вызываются
`recoverInterrupted()` и `startRetention()`. Инструмент `sandbox` создаёт
задание от имени вкладки вызывающего модуля, синхронно запускает его и
возвращает отчёт; `status`/`result`/`cancel` работают с заданием этой вкладки.
Для точечной интеграции доступны нижние уровни:

- `new SandboxJobStore({ root })` — `routeDownload`, `releaseDownload`,
  `current`, `currentOrCreate`, `beginTask`, `latestUndelivered`,
  `statsForTab`, `recoverInterrupted`, `cleanupExpired`, `startRetention`,
  `clearTab`, `findJob`, `readJob`, `updateStatus`, `markDelivered`;
- `new SandboxJobRunner({ store })` — `invoke(tabId, signal?)`,
  `cancel(tabId)`, `cancelJob(job)`, `getResult(job)`, `getReport(job)`;
- `parseSandboxJob` + `runSandboxJob` — выполнение одного плана без store
  (например, для собственных тестов); поддерживают `AbortSignal`.

## Интеграция в приложение

- Один общий workspace: `<userData>/Sandbox`. Задания лежат в
  `jobs/<tabId>/...` и принадлежат вкладке; смена модуля в ней владельца не
  меняет.
- Очередь выполнения одна на приложение: задания разных вкладок
  сериализуются. Инструмент отклоняет новый `run` вкладки при активном
  `incoming`/`running` задании кодом `SANDBOX_BUSY`.
- Инструмент фильтрует `status`/`result`/`cancel`/`list` по вкладке
  вызывающего модуля и не отдаёт чужие задания. Это фильтрация API, а не
  файловая/сетевая изоляция: команда с правами пользователя может читать общий
  workspace и файлы приложения.
- `run` передаёт `AbortSignal` получения команд в выполнение. `cancelTool`
  отменяет дочерний процесс и его дерево, а задание получает `JOB_CANCELLED`.
  При отмене генерации отменяются текущий поток, инструмент и связанное
  задание.
- При запуске `recoverInterrupted()` переводит оставшееся `running` в `stale`
  (`JOB_INTERRUPTED`), а `incoming` — в `failed` (`JOB_ABANDONED`);
  `startRetention()` запускает периодическую уборку.
- В песочницу не переносились перехват браузерных скачиваний (`will-download`;
  он есть только у механизма `page`), сценарная цепочка и старые inbox/outbox;
  `routeDownload` остаётся API store для вызывающего кода.

## Отмена

`SandboxJobRunner.cancel(tabId)` / `cancelJob(job)`:

- `incoming` — пишет отчёт `JOB_CANCELLED` в `outbox/result.json` и переводит
  задание в `failed`; отчёт может быть доставлен один раз обычным `invoke`;
- `running` в этом процессе — прерывает шаг через `AbortController` (команда
  убивается вместе с деревом процессов на Windows), результат получает
  `JOB_CANCELLED`;
- `running` без исполнителя в этом процессе — закрывается как `failed` с
  `JOB_CANCELLED`;
- завершённое задание не трогается.

## Коды ошибок

`OK`, `INSTRUCTION_NOT_FOUND`, `INSTRUCTION_AMBIGUOUS`, `INSTRUCTION_INVALID`,
`FILE_NOT_FOUND`, `FILE_CONFLICT`, `FILE_UNEXPECTED`, `DOWNLOAD_COUNT_MISMATCH`,
`DOWNLOAD_ORDER_MISMATCH`, `ARCHIVE_UNSUPPORTED`, `ARCHIVE_INVALID`,
`ARCHIVE_PASSWORD`, `ARCHIVE_UNSAFE_PATH`, `ARCHIVE_SYMLINK`, `ARCHIVE_LIMIT`,
`ARCHIVE_CONFLICT`, `ARCHIVE_FAILED`, `ARCHIVE_NOT_FOUND`, `EXECUTION_FAILED`,
`JOB_STALE`, `JOB_INTERRUPTED`, `JOB_CANCELLED`, `JOB_REPLACED`,
`JOB_ABANDONED`, `RESULT_MISSING`, `NO_ACTIVE_JOB`, `RESULT_ALREADY_DELIVERED`.

Коды лежат в `status.json`, `outbox/result.json` и в тексте отчёта.

## Лимиты, retention, безопасность

- план: до 10 шагов, 200 файлов, 5 МБ на inline-файл, 300 с на шаг,
  600 с на задание (значения — в `sandbox-job.ts`);
- вывод шага ограничен, архивы: 5000 записей, 500 МБ распакованно,
  100 МБ на файл, 32 уровня вложенности; zip и tar (`tar -tvf`-инспекция);
- защита путей: `safeRelativePath`, `normalizeTargetPath`,
  `normalizeArchivePath`, проверки symlink/reparse и staging-распаковка
  с последующим merge без перезаписи;
- retention заданий: завершённые старше 24 ч удаляются; running старше 2 ч
  становится `stale`; не более 50 завершённых заданий на вкладку; общий
  лимит 2 ГБ на workspace; `incoming`/`running` не удаляются; последнее
  завершённое задание вкладки защищено от лимитов; sweep раз в час;
- `recoverInterrupted()` при старте: `running` → `stale` (`JOB_INTERRUPTED`),
  `incoming` → `failed` (`JOB_ABANDONED`).

## Тесты

Адаптированные тесты лежат в `source/tests/`:

- `sandbox-job.test.mjs` — план, пути, шаги, архивы, вложения, отчёт;
- `sandbox-job-pipeline.test.mjs` — очередь, план, файлы/архивы, лимиты,
  retention, восстановление, отмена, общий workspace;
- `sandbox-retention.test.mjs` — retention, лимиты, `clearTab`, константы;
- `sandbox-workspace.test.mjs` — фасад `SandboxWorkspaceService`.

Они импортируют собранный код ЛЕГИОНА из `../dist/main/sandbox/*.js`.
Тесты старого `sandbox-service`, inbox/outbox и обработчиков не переносились.
