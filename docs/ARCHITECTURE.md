# Архитектура «Легиона» — этап 1

## Цель

Первая версия — минимальный браузер Windows на Electron + Chromium. Приложение открывает Яндекс, принимает URL или поисковый запрос и поддерживает назад, вперёд, обновление и переход на домашнюю страницу.

## Архитектурный принцип

Проект — небольшой модульный монолит. Даже на первом этапе интерфейс браузера отделён от загружаемой интернет-страницы, а управление браузером сосредоточено в Main Process.

```mermaid
flowchart TB
  U[Пользователь] --> R[Renderer: панель браузера]
  R --> P[Preload: ограниченный Browser API]
  P --> I[IPC Controller]
  I --> N[Navigation Service]
  N --> B[Browser Service]
  B --> V[Page WebContentsView]
  V --> C[Chromium]
  C --> W[Интернет-сайты]
  M[Window Manager] --> T[Toolbar WebContentsView]
  M --> V
  L[App Lifecycle] --> M
```

## Границы компонентов

- **App Lifecycle** (src/main/core) — запуск приложения и создание главного окна.
- **Window Manager** (src/main/window) — BaseWindow, панель браузера и отдельная область страницы.
- **Browser Service** (src/main/browser) — владеет Page WebContentsView, загружает URL и публикует состояние страницы.
- **Navigation Service** (src/main/navigation) — определяет, является ли ввод URL или поисковым запросом, и выполняет навигационные команды.
- **IPC Controller** (src/main/ipc) — принимает только определённые команды от доверенного Toolbar WebContents.
- **Preload** (src/preload) — публикует в Renderer только ограниченный объект window.legion.
- **Renderer** (src/renderer) — HTML/CSS/TypeScript панель с адресной строкой и кнопками.
- **Shared** (src/shared) — типы Browser API и имена IPC-каналов.

## Изоляция

Toolbar и сайт отображаются в отдельных WebContentsView.

Toolbar использует sandboxed Preload с contextIsolation: true, nodeIntegration: false и sandbox: true. Renderer не получает Node.js API.

Страница сайта не получает Preload и Node.js API; для неё включены contextIsolation, sandbox и webSecurity. Всплывающие окна в первой версии запрещены, а навигация ограничена HTTP/HTTPS.

## Навигация

- Домашняя страница: https://yandex.ru.
- Ввод веб-адреса открывает сайт. Для адресов без схемы используется HTTPS.
- Обычный текст отправляется в поиск Яндекса.
- Команды назад/вперёд доступны только при наличии соответствующей истории WebContents.

## Что не входит в этап 1

Вкладки, отдельные профили и сессии, прокси, закладки, история, загрузки, расширения и ИИ не добавляются до отдельных этапов разработки.
