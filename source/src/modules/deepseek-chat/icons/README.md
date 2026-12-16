# Иконки файлов

SVG-иконки используются в чипах вложений и вложенных файлов. Для изображений
показывается квадратная миниатюра 26×26 px с закруглёнными углами; если её не
удалось получить, применяется `file-image.svg`. Для остальных файлов иконка
выбирается по расширению в `file-icons.ts`.

| Иконка | Форматы |
|---|---|
| `file-pdf.svg` | pdf |
| `file-document.svg` | doc, docx, odt, rtf, pages, wpd |
| `file-spreadsheet.svg` | xls, xlsx, ods, numbers, csv, tsv |
| `file-presentation.svg` | ppt, pptx, odp, key |
| `file-text.svg` | txt, log, nfo, tex |
| `file-markdown.svg` | md, markdown, mdx |
| `file-code.svg` | js, ts, jsx, tsx, html, css, py, java, c, cpp, cs, go, rs, rb, php, sh, ps1 и др. |
| `file-data.svg` | json, jsonc, json5, xml, yaml, yml, toml, ini, cfg, conf, env, graphql, gql |
| `file-archive.svg` | zip, rar, 7z, tar, gz, tgz, bz2, bzip2, xz, lz, lzma, zst, cab, iso |
| `file-audio.svg` | mp3, wav, ogg, oga, m4a, flac, aac, opus, wma, aiff, aif, mid, midi |
| `file-video.svg` | mp4, m4v, mkv, mov, avi, webm, wmv, flv, mpg, mpeg, 3gp, ogv |
| `file-image.svg` | jpg, jpeg, png, gif, webp, bmp, tif, tiff, svg, avif, heic, heif, ico |
| `file-ebook.svg` | epub, mobi, azw, azw3, fb2, djvu, cbz, cbr, lit |
| `file-font.svg` | ttf, ttc, otf, woff, woff2, eot |
| `file-database.svg` | sql, db, sqlite, sqlite3, mdb, accdb, dbf, parquet, orc |
| `file-generic.svg` | остальные файлы |

Полный список расширений и специальных имён (`dockerfile`, `makefile`,
`readme`, `license`, `.env`, `.gitignore`, `.gitattributes`, `.dockerignore`)
находится в `file-icons.ts`. Все иконки выполнены в палитре приложения: тонкие
сине-серые линии с цветовым акцентом категории.

`deepseek-mark.svg` — официальный знак DeepSeek, выделенный из
`https://github.com/deepseek-ai/DeepSeek-LLM/blob/main/images/logo.svg`
(цвет `#4D6BFE`). Он используется в приветственном блоке чата и, через
манифест `module.json`, в карточке интеллекта.
