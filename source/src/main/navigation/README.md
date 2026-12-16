# Navigation

## Назначение

Преобразование пользовательского ввода в адрес и выполнение навигационных
команд активной вкладки.

## Состав

- `url-resolver.ts` — разбор строки: URL, домен без схемы или поисковый запрос;
- `navigation-service.ts` — применение команд к активной вкладке с учётом
  выбранной поисковой системы.

## Интерфейсы

- `resolveNavigationInput(input, searchEngineId): string | null`;
- `NavigationService.navigate(input, tabId?)`, `goBack(tabId?)`,
  `goForward(tabId?)`, `reload(tabId?)`, `stop(tabId?)`, `goHome()`.

## Зависимости

`src/shared/search-engines.ts`, `TabManager`, `SettingsStore`.

## Взаимодействие

IpcController принимает команды Chrome view и вызывает NavigationService.
Сервис читает поисковую систему из SettingsStore и передаёт URL активной
вкладке, если `tabId` не передан. Инструмент `tabs` вызывает те же методы с
явным `tabId` вкладки вызывающего модуля или указанной в параметре. Пустая
строка игнорируется. «Домой» открывает страницу «Мои вкладки».
`reload()` не дублирует загрузку, пока вкладка уже загружается; `stop()`
останавливает текущую загрузку.

## Конфигурация

По умолчанию используется Яндекс: `https://yandex.ru/search/?text=`. Для Google:
`https://www.google.com/search?q=`. Для Bing: `https://www.bing.com/search?q=`.
Список задан в `src/shared/search-engines.ts`.

## Ограничения

Поддерживаются только HTTP/HTTPS и адреса без схемы, похожие на домен.
Поисковых подсказок, истории запросов и отдельных поисковых сервисов нет.
