# Scripts

## Назначение

Вспомогательные Node.js-скрипты для очистки, копирования статики и сборки
релиза.

## Состав

- `clean.mjs` — удаляет `dist/` перед сборкой;
- `clean-release.mjs` — удаляет `../release/` перед упаковкой;
- `clean-release-meta.mjs` — удаляет из `../release/` служебные файлы
  electron-builder после упаковки;
- `copy-static.mjs` — копирует статику renderer и модулей в `dist/renderer/` и
  `dist/modules/`;
- `package-modules.mjs` — собирает архивы модулей в `../modules/`;
- `copy-module-archives.mjs` — копирует архивы модулей в `../release/modules/`.

## Интерфейсы

Скрипты вызываются из npm-скриптов в `package.json`: `clean`, `build`, `start`,
`dist`. Аргументов не требуют; работают относительно `process.cwd()`
(папка `source/`).

## Зависимости

Node.js `node:fs/promises`, `node:fs`, `node:path` и `adm-zip` для упаковки
модулей.

## Взаимодействие

`build` и `dist` очищают `dist/`, компилируют TypeScript обоих процессов,
копируют статику и собирают архивы модулей. `dist` дополнительно запускает
тесты, очищает `../release/`, вызывает electron-builder и копирует архивы
модулей в `../release/modules/`. Копирование не включает `.ts`, поэтому в
релиз не попадает исходный код.

## Конфигурация

Расширения статики перечислены в `copy-static.mjs`. Каталоги заданы
относительно корня `source/`. `clean-release.mjs` удаляет только `../release/`.
Архивы строятся из `dist/modules/<id>/`; имя архива —
`<id>-<version>.zip` из `module.json`.

## Ограничения

Нет бандлера, минификации и фильтрации по package-lock. Скрипты рассчитаны на
Windows/PowerShell-среду и наличие установленных npm-зависимостей. Сборка не
скачивает Electron: используется установленный `node_modules/electron`.
