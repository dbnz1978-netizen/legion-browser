import { createElement } from "./ui.js";

const ICON_BY_EXTENSION: Record<string, string> = {
  pdf: "file-pdf",
  doc: "file-document",
  docx: "file-document",
  odt: "file-document",
  rtf: "file-document",
  pages: "file-document",
  wpd: "file-document",
  xls: "file-spreadsheet",
  xlsx: "file-spreadsheet",
  ods: "file-spreadsheet",
  numbers: "file-spreadsheet",
  csv: "file-spreadsheet",
  tsv: "file-spreadsheet",
  ppt: "file-presentation",
  pptx: "file-presentation",
  odp: "file-presentation",
  key: "file-presentation",
  txt: "file-text",
  log: "file-text",
  nfo: "file-text",
  tex: "file-text",
  md: "file-markdown",
  markdown: "file-markdown",
  mdx: "file-markdown",
  js: "file-code",
  mjs: "file-code",
  cjs: "file-code",
  jsx: "file-code",
  ts: "file-code",
  tsx: "file-code",
  html: "file-code",
  htm: "file-code",
  xhtml: "file-code",
  css: "file-code",
  scss: "file-code",
  sass: "file-code",
  less: "file-code",
  py: "file-code",
  pyw: "file-code",
  java: "file-code",
  c: "file-code",
  h: "file-code",
  cpp: "file-code",
  cc: "file-code",
  cxx: "file-code",
  hpp: "file-code",
  cs: "file-code",
  go: "file-code",
  rs: "file-code",
  rb: "file-code",
  php: "file-code",
  pl: "file-code",
  lua: "file-code",
  sh: "file-code",
  bash: "file-code",
  zsh: "file-code",
  fish: "file-code",
  ps1: "file-code",
  bat: "file-code",
  cmd: "file-code",
  sql: "file-database",
  graphql: "file-data",
  gql: "file-data",
  vue: "file-code",
  svelte: "file-code",
  swift: "file-code",
  kt: "file-code",
  kts: "file-code",
  dart: "file-code",
  r: "file-code",
  scala: "file-code",
  clj: "file-code",
  ex: "file-code",
  exs: "file-code",
  erl: "file-code",
  hs: "file-code",
  json: "file-data",
  jsonc: "file-data",
  json5: "file-data",
  xml: "file-data",
  yaml: "file-data",
  yml: "file-data",
  toml: "file-data",
  ini: "file-data",
  cfg: "file-data",
  conf: "file-data",
  env: "file-data",
  zip: "file-archive",
  rar: "file-archive",
  "7z": "file-archive",
  tar: "file-archive",
  gz: "file-archive",
  tgz: "file-archive",
  bz2: "file-archive",
  bzip2: "file-archive",
  xz: "file-archive",
  lz: "file-archive",
  lzma: "file-archive",
  zst: "file-archive",
  cab: "file-archive",
  iso: "file-archive",
  mp3: "file-audio",
  wav: "file-audio",
  ogg: "file-audio",
  oga: "file-audio",
  m4a: "file-audio",
  flac: "file-audio",
  aac: "file-audio",
  opus: "file-audio",
  wma: "file-audio",
  aiff: "file-audio",
  aif: "file-audio",
  mid: "file-audio",
  midi: "file-audio",
  mp4: "file-video",
  m4v: "file-video",
  mkv: "file-video",
  mov: "file-video",
  avi: "file-video",
  webm: "file-video",
  wmv: "file-video",
  flv: "file-video",
  mpg: "file-video",
  mpeg: "file-video",
  "3gp": "file-video",
  ogv: "file-video",
  jpg: "file-image",
  jpeg: "file-image",
  png: "file-image",
  gif: "file-image",
  webp: "file-image",
  bmp: "file-image",
  tif: "file-image",
  tiff: "file-image",
  svg: "file-image",
  avif: "file-image",
  heic: "file-image",
  heif: "file-image",
  ico: "file-image",
  epub: "file-ebook",
  mobi: "file-ebook",
  azw: "file-ebook",
  azw3: "file-ebook",
  fb2: "file-ebook",
  djvu: "file-ebook",
  cbz: "file-ebook",
  cbr: "file-ebook",
  lit: "file-ebook",
  ttf: "file-font",
  ttc: "file-font",
  otf: "file-font",
  woff: "file-font",
  woff2: "file-font",
  eot: "file-font",
  db: "file-database",
  sqlite: "file-database",
  sqlite3: "file-database",
  mdb: "file-database",
  accdb: "file-database",
  dbf: "file-database",
  parquet: "file-database",
  orc: "file-database"
};

const ICON_BY_NAME: Record<string, string> = {
  dockerfile: "file-code",
  makefile: "file-code",
  readme: "file-text",
  license: "file-text",
  ".env": "file-data",
  ".gitignore": "file-text",
  ".gitattributes": "file-text",
  ".dockerignore": "file-code"
};

export function fileIconPath(name: string): string {
  const lower = name.toLowerCase().trim();
  const dot = lower.lastIndexOf(".");
  const extension = dot > 0 ? lower.slice(dot + 1) : "";
  const baseName = dot > 0 ? lower.slice(0, dot) : lower;
  const icon =
    ICON_BY_EXTENSION[extension] ??
    ICON_BY_NAME[baseName] ??
    "file-generic";
  return `./icons/${icon}.svg`;
}

export function createFileVisual(
  name: string,
  previewUrl = "",
  kind = ""
): HTMLElement {
  const visual = createElement("span", "file-visual");
  if (kind === "image" && previewUrl) {
    const image = document.createElement("img");
    image.className = "file-visual-image";
    image.src = previewUrl;
    image.alt = "";
    visual.classList.add("has-preview");
    visual.appendChild(image);
    return visual;
  }
  const icon = document.createElement("img");
  icon.className = "file-visual-icon";
  icon.src = fileIconPath(name);
  icon.alt = "";
  visual.appendChild(icon);
  return visual;
}
