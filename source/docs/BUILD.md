# Сборка ЛЕГИОНА

## Требования

- Windows x64;
- Node.js 24 или новее;
- npm;
- установленные зависимости (`npm ci`).

Node.js нужен только для разработки и сборки. Готовая версия запускается без
Node.js.

`npm run typecheck` дополнительно проверяет отсутствие неиспользуемых локальных
объявлений и параметров.

`npm test` автоматически пересобирает проект (шаг `pretest`); отдельный
`npm run build` перед ним не нужен.

## Исходники и готовая версия

Исходники: `source/` внутри папки `ЛЕГИОН`.
Готовая версия: `release/win-unpacked/ЛЕГИОН.exe`.

Это разные папки. В `release/` попадают только файлы собранного приложения:
скомпилированный `dist/`, `package.json` в ASAR и runtime Electron.
Исходные `.ts`-файлы в `release/` не копируются.

## Команды

```powershell
# установка зависимостей (один раз)
npm ci

# проверка типов
npm run typecheck

# сборка без упаковки
npm run build

# запуск из исходников
npm start

# модульные тесты
npm test

# сборка готовой Windows-версии
npm run dist
```

`npm run dist` выполняет очистку `dist/`, компиляцию TypeScript, копирование
HTML/CSS, упаковку модулей, тесты, очистку `release/`, упаковку
`electron-builder --win --x64 --dir`, копирование архивов модулей в
`release/modules/` и восстановление пользовательских данных.

Пользовательские данные `release/win-unpacked/data` сохраняются автоматически:
`scripts/clean-release.mjs` перед очисткой `release/` копирует их в
`source/.release-data-backup/`, а `scripts/restore-release-data.mjs` после
упаковки и копирования архивов возвращает их в `release/win-unpacked/data` и
удаляет бэкап. `npm run dist` вызывает восстановление сам; `.release-data-backup/`
входит в `.gitignore`. Если сборка прерывается до восстановления, бэкап
остаётся на диске для ручного возврата.

`scripts/copy-static.mjs` копирует в `dist/` статику renderer, модули,
`skills/` и `site-templates/` (JSON/MD шаблонов сайтов, включая `skill.md`). Из
`dist/site-templates/` `SiteRegistry` при первом обращении копирует
отсутствующие `profile.json`/`skill.md` в пользовательский `<data>/sites/`.

## Версии

Зафиксированы в `package.json`:

- Electron 45.6.1;
- TypeScript 7.0.2;
- electron-builder 26.18.1;
- @types/node 24.19.4;
- adm-zip 0.6.1 (распаковка архивов интеллектов и упаковка модулей).

## Модули

Исходники модуля DeepSeek лежат в `src/modules/deepseek-chat/` (HTML, CSS,
`module.json` и TypeScript-исходники). Этой папкой занимается
`tsconfig.renderer.json`: она компилирует JS и копирует статику в
`dist/modules/deepseek-chat/`. После этого `scripts/package-modules.mjs`
собирает архив:

```text
modules/deepseek-chat-1.1.1.zip
```

Архив содержит только runtime-файлы, `module.json`, `package.json` и
документацию. Его можно загрузить в менеджер «Интеллекты» этого приложения
или в другое host-приложение, реализующее `HOST_CONTRACT.md`. `npm run dist`
копирует архивы в `release/modules/`.

При запуске установленные копии встроенных модулей обновляются до более
новой версии из `dist/modules`; ключ и состояния вкладок сохраняются.

## Формат shared-модулей

`src/shared/` компилируется в обеих TypeScript-сборках. Финальные файлы
`dist/shared/` — ESM-вариант из renderer-сборки; Main загружает их через
`require()` в Node.js 24. Поэтому порядок компиляции в `build`, `start` и
`dist` (`main → renderer`) обязателен: нельзя пересобирать только Main поверх
уже собранного renderer-дистрибутива.

## Результат

После успешного `npm run dist`:

```text
ЛЕГИОН/
  source/                    исходники
  release/
    win-unpacked/
      ЛЕГИОН.exe             запускаемый файл
      resources/app.asar     приложение
      ...                    runtime Electron
    modules/
      deepseek-chat-1.1.1.zip  переносимый модуль
```

Пользовательские данные создаются рядом с `ЛЕГИОН.exe` в папке `data/` при
первом запуске собранной версии. Её можно перенести вместе с папкой приложения;
при пересборке `npm run dist` сохраняет и возвращает эту папку автоматически.

## Ограничения среды

Сборка выполняется локально. Для первой версии используется Windows x64.
Проверка совместимости с другими архитектурами и версиями Windows остаётся
в списке уточнений ТЗ.
