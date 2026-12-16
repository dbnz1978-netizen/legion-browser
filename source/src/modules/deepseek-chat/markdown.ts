export function renderMarkdown(content: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let textLines: string[] = [];
  let index = 0;

  const flushText = (): void => {
    if (!textLines.length) return;
    const text = trimOuterLines(textLines.join("\n"));
    textLines = [];
    if (!text) return;
    const block = document.createElement("div");
    block.className = "message-text";
    appendInline(block, text);
    fragment.appendChild(block);
  };

  while (index < lines.length) {
    const line = lines[index];
    const fence = line.match(/^\s*```(.*)$/);
    if (!fence) {
      textLines.push(line);
      index++;
      continue;
    }
    flushText();
    const language = fence[1].trim().split(/\s+/)[0] ?? "";
    index++;
    const codeLines: string[] = [];
    while (index < lines.length && !/^\s*```/.test(lines[index])) {
      codeLines.push(lines[index]);
      index++;
    }
    if (index < lines.length) index++;
    fragment.appendChild(createCodeBlock(codeLines.join("\n"), language));
  }
  flushText();
  return fragment;
}

function createCodeBlock(code: string, language: string): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "code-block is-collapsed";

  const head = document.createElement("div");
  head.className = "code-head";
  const label = document.createElement("span");
  label.className = "code-lang";
  label.textContent = language || "код";
  const actions = document.createElement("div");
  actions.className = "code-actions";

  const toggle = document.createElement("button");
  toggle.className = "code-action";
  toggle.type = "button";
  toggle.dataset.codeAction = "toggle";
  toggle.textContent = "Развернуть";
  const copy = document.createElement("button");
  copy.className = "code-action";
  copy.type = "button";
  copy.dataset.codeAction = "copy";
  copy.textContent = "Копировать";
  actions.append(toggle, copy);
  head.append(label, actions);

  const pre = document.createElement("pre");
  const codeElement = document.createElement("code");
  codeElement.textContent = code;
  pre.appendChild(codeElement);
  wrapper.append(head, pre);
  return wrapper;
}

function appendInline(parent: HTMLElement, text: string): void {
  let index = 0;
  let buffer = "";
  const flush = (): void => {
    if (!buffer) return;
    parent.appendChild(document.createTextNode(buffer));
    buffer = "";
  };

  while (index < text.length) {
    const char = text[index];
    if (char === "`") {
      const end = text.indexOf("`", index + 1);
      if (end > index + 1) {
        flush();
        const code = document.createElement("code");
        code.textContent = text.slice(index + 1, end);
        parent.appendChild(code);
        index = end + 1;
        continue;
      }
    }
    if (text.startsWith("**", index)) {
      const end = text.indexOf("**", index + 2);
      if (end > index + 2) {
        flush();
        const strong = document.createElement("strong");
        appendInline(strong, text.slice(index + 2, end));
        parent.appendChild(strong);
        index = end + 2;
        continue;
      }
    }
    if (
      char === "*" &&
      text[index + 1] !== "*" &&
      text[index + 1] !== " " &&
      text[index - 1] !== "*"
    ) {
      const end = text.indexOf("*", index + 1);
      if (end > index + 1 && text[end - 1] !== "\n") {
        flush();
        const em = document.createElement("em");
        appendInline(em, text.slice(index + 1, end));
        parent.appendChild(em);
        index = end + 1;
        continue;
      }
    }
    buffer += char;
    index++;
  }
  flush();
}

function trimOuterLines(value: string): string {
  return value.replace(/^\n+|\n+$/g, "");
}
