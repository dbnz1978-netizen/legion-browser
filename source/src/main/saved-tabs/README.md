# Saved tabs

## Назначение

Библиотека постоянных (сохранённых) вкладок, её метаданные, экспорт/импорт и
IPC для внутренней страницы «Мои вкладки».

## Состав

- `saved-tabs-store.ts` — чтение/запись `saved-tabs.json`, UUID, проверка
  названия/URL/описания, `rightPanel`, ширина правого блока, пауза, фавикон,
  прокси-привязка, приватность профиля и атомарная запись с дебаунсом;
- `saved-tabs-ipc-controller.ts` — каналы `saved-tabs:*`, проверка отправителя
  страницы, CRUD, массовое удаление, системные диалоги экспорта/импорта и
  широковещательное событие `saved-tabs:changed`; при удалении вызывает
  очистку профиля вкладки через `TabProfileManager`;
- `saved-tabs-transfer.ts` — чистые сериализация и разбор JSON-файла переноса
  сайтов без локальных привязок.

## Интерфейсы

- `SavedTabsStore`: `load`, `list`, `get`, `create`, `update`, `remove`,
  `removeMany`, `importMany`, `setRightPanel`, `setRightPanelWidth`,
  `setFavicon`, `setFaviconIfMissing`, `setPauseUntil`,
  `clearRightPanelWhere`, `onChanged`, `flush`, `hadLoadError`;
- `SavedTab`: `id`, `title`, `url`, `description`, `rightPanel`,
  `rightPanelWidth`, `pauseUntil`, `faviconUrl`, `proxy`, `privacy`,
  `createdAt`, `updatedAt`;
- IPC-прелоад страницы: `window.savedTabs` (`SavedTabsApi`);
- `SavedTabsIpcController`: `register`, `dispose`.

## Данные

`<userData>/saved-tabs.json`:

```json
{
  "version": 1,
  "savedTabs": [
    {
      "id": "uuid",
      "title": "Название",
      "url": "https://example.com/",
      "description": "Краткое описание",
      "rightPanel": {
        "intellectId": "uuid | null",
        "moduleId": "deepseek-chat | null",
        "sessionId": "uuid | null"
      },
      "rightPanelWidth": 320,
      "pauseUntil": "ISO | null",
      "faviconUrl": "https://example.com/favicon.ico | null",
      "proxy": {
        "enabled": false,
        "mode": "any",
        "proxyId": null,
        "workingProxyId": null
      },
      "privacy": {
        "identity": {
          "timezone": "Europe/Moscow | null",
          "locale": "ru-RU | null",
          "languages": ["ru-RU", "ru"]
        },
        "fingerprint": {
          "enabled": false,
          "seed": "hex"
        }
      },
      "createdAt": "ISO",
      "updatedAt": "ISO"
    }
  ]
}
```

Старые записи без новых полей получают ширину по умолчанию, `pauseUntil: null`,
`faviconUrl: null`, выключенный прокси и пустую приватность (шум отпечатка
выключен). При создании вкладки из активной вкладки копируется
`rightPanel` и текущая ширина правого блока. При открытии сохранённой вкладки её
правый контекст применяет `TabPanelCoordinator`, а ширину — TabManager.

Изменение ширины правой колонки при активной постоянной вкладке обновляет
`rightPanelWidth` её записи. Изменение URL очищает старый фавикон; фавикон
открытой страницы и фоновый резолвер обновляют его снова.

Экспорт выбранных записей формирует JSON с `title`, `url`, `description`,
`createdAt`, `pauseUntil`, `faviconUrl`, но без ID, `rightPanel` и
`rightPanelWidth`. Локальные настройки прокси и приватности в экспорт не
входят. Импорт проверяет версию и записи, добавляет корректные
сайты и сообщает число пропущенных. Файловые диалоги открываются с родительским
окном приложения.

## Безопасность

IPC принимается только от `WebContents` открытой вкладки, у которой URL равен
внутренней странице `renderer/saved-tabs/index.html`. URL сайтов допускаются
только HTTP/HTTPS; фавиконы — только HTTP/HTTPS или `data:image/*`.
Импортируемые данные проходят ту же проверку, что и данные из формы.
Повреждённый файл библиотеки помечается `hadLoadError()`; в этом случае
стартовая уборка профилей не запускается.

## Ограничения

Один сохранённый ID соответствует одной открытой вкладке. Для нескольких
копий используются временные вкладки. Проверенные URL — только HTTP/HTTPS;
исходные данные с повреждённым JSON не восстанавливаются. Фавикон хранится как
безопасный URL (сама картинка кэшируется Chromium); при недоступности
показывается заглушка. Импорт не удаляет существующие записи и не выполняет
дедупликацию по URL. Поле `pauseUntil` пока не имеет пользовательского ввода —
оно предназначено для будущего механизма. Профили не входят в экспорт: при
импорте сайт появляется с новым пустым профилем. При удалении постоянной
вкладки её профиль очищается, а каталог при занятости Chromium удаляется при
следующем запуске.
