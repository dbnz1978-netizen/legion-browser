# Бенчмарк site.ask: расход токенов правого DeepSeek

Примечание: каталог `.dev-data/...` в записях ниже — временная копия данных
для dev-проверки; после проверки она удалена. Файлы состояния в релизе
находятся в `release/win-unpacked/data/`, в локальной `source/.dev-data` их нет.

## Базовая линия (до site.ask)

Дата: 16.12.2026.
Запрос пользователя: «Напиши GPT слово «привет», и посмотрим, что он ответит.»
Модель: `deepseek-flash`, effort: `high`.
Контекст сессии: 2 сообщения (новый чат), вкладка ChatGPT.

Итоговый usage последнего ответа:

- promptTokens: 271003
- completionTokens: 2041
- totalTokens: 273044
- reasoningTokens: 788
- cacheHitTokens: 242304
- cacheMissTokens: 28699

Файл состояния: `release/win-unpacked/data/intellects/e44deccf-2882-4903-9cc2-c4a659be53da/states/f9ffb484-0880-42d5-990d-e0483166c0f1.json`, сессия `fc9812e1-6836-4d75-b489-4fba4c7868b7`.

## После внедрения site.ask

Дата: 16.12.2026.
Тот же запрос, модель `deepseek-flash`, effort `high`, новый чат; проверка выполнена в dev-копии данных release с ChatGPT под входом.
Правый DeepSeek использовал `site.ask`; ChatGPT получил «привет» и ответил
«Привет! Рад тебя видеть.».

Итоговый usage ответа:

- promptTokens: 9019
- completionTokens: 146
- totalTokens: 9165
- reasoningTokens: 33
- cacheHitTokens: 8576
- cacheMissTokens: 443

Сравнение:

- totalTokens: 273044 → 9165, снижение на 263879 токенов (96,64%);
- promptTokens: 271003 → 9019;
- completionTokens: 2041 → 146;
- reasoningTokens: 788 → 33.

Файл состояния dev-копии: `.dev-data/intellects/e44deccf-2882-4903-9cc2-c4a659be53da/states/f9ffb484-0880-42d5-990d-e0483166c0f1.json`, сессия `8a26ee4f-d919-48de-8816-e13c5c0ed3b4`.

Ограничение сравнения: оба прогона выполнены с ChatGPT под входом; после базовой линии в том же чате появились сообщения от промежуточных проверок. Сравнивается стоимость оркестрации правого DeepSeek на одном и том же задании, а не идентичность ответов сайта. Отдельный ранний прогон без входа ChatGPT дал 9125 токенов.

## Повторная проверка после переноса профилей в data/sites

Дата: 16.12.2026.
Тот же запрос, модель `deepseek-flash`, effort `high`, новый чат; ChatGPT без входа.
Правый DeepSeek использовал `site.ask`; профиль ChatGPT загружен из
`data/sites/chatgpt/profile.json` (создан из шаблона), сайтовый `skill.md` —
из того же каталога.

Итоговый usage ответа:

- promptTokens: 9049
- completionTokens: 181
- totalTokens: 9230
- reasoningTokens: 40
- cacheHitTokens: 5120
- cacheMissTokens: 3929

Это подтверждает отсутствие регрессии после переноса: результат остаётся в
том же порядке, что и 9165/9125 токенов при прежней схеме хранения.
Файл состояния dev-копии: `.dev-data/intellects/e44deccf-2882-4903-9cc2-c4a659be53da/states/f9ffb484-0880-42d5-990d-e0483166c0f1.json`, сессия `dc1e992a-dd87-4377-90f1-fdf0a73a5fc4`.
