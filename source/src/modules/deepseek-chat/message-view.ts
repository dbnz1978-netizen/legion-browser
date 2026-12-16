import { renderMarkdown } from "./markdown.js";
import { createFileVisual } from "./file-icons.js";
import type { ChatAttachment, ChatMessage } from "./types.js";
import {
  cacheHitPercent,
  createElement,
  formatFileSize,
  formatPercent,
  formatTokens
} from "./ui.js";

export function createMessageElement(message: ChatMessage): HTMLElement {
  const article = createElement(
    "article",
    `message message--${message.role}`
  );
  article.dataset.messageId = message.id;
  if (message.role === "user") {
    const bubble = createElement("div", "message-bubble");
    if (message.content) {
      const text = createElement("div", "message-text message-text--plain");
      text.textContent = message.content;
      bubble.appendChild(text);
    }
    if (message.attachments.length) {
      bubble.appendChild(createAttachmentList(message.attachments));
    }
    article.appendChild(bubble);
    return article;
  }

  if (message.reasoning) {
    const details = document.createElement("details");
    details.className = "reasoning-block";
    const summary = document.createElement("summary");
    summary.textContent = "Размышления";
    const body = createElement("div", "reasoning-content");
    body.textContent = message.reasoning;
    details.append(summary, body);
    article.appendChild(details);
  }

  const body = createElement("div", "message-body");
  if (message.content) {
    body.appendChild(renderMarkdown(message.content));
  } else if (message.status === "pending" || message.status === "streaming") {
    if (message.activity) {
      const note = createElement("div", "message-note");
      note.textContent = message.activity;
      body.appendChild(note);
    } else if (message.reasoning) {
      const note = createElement("div", "message-note");
      note.textContent = "Модель размышляет…";
      body.appendChild(note);
    } else {
      body.appendChild(createTypingIndicator());
    }
  } else if (message.status === "stopped") {
    const stopped = createElement("div", "message-note");
    stopped.textContent = "Ответ остановлен.";
    body.appendChild(stopped);
  }
  if (message.content && message.activity) {
    const note = createElement("div", "message-note");
    note.textContent = message.activity;
    body.appendChild(note);
  }
  if (body.childNodes.length) article.appendChild(body);

  if (message.error) {
    const error = createElement("div", "message-error");
    error.textContent = message.error;
    article.appendChild(error);
  }

  const footer = createMessageFooter(message);
  if (footer) article.appendChild(footer);
  return article;
}

function createMessageFooter(message: ChatMessage): HTMLElement | null {
  const parts: string[] = [];
  if (message.usage) {
    const usage = message.usage;
    parts.push(
      `Токены: ${formatTokens(usage.totalTokens)} (вход ${formatTokens(
        usage.promptTokens
      )}, ответ ${formatTokens(usage.completionTokens)}${
        usage.reasoningTokens > 0
          ? `, размышления ${formatTokens(usage.reasoningTokens)}`
          : ""
      })`
    );
    const cachePercent = cacheHitPercent(
      usage.cacheHitTokens,
      usage.cacheMissTokens
    );
    if (cachePercent !== null) {
      parts.push(`кэш ${formatPercent(cachePercent)}`);
    }
  }
  if (message.status === "stopped") parts.push("остановлено");
  if (message.status === "error") parts.push("ошибка");
  if (!parts.length) return null;
  const footer = createElement("div", "message-footer");
  footer.textContent = parts.join(" · ");
  return footer;
}

function createTypingIndicator(): HTMLElement {
  const wrapper = createElement("div", "message-typing");
  wrapper.append("Ожидание ответа");
  const dots = createElement("span", "typing-dots");
  for (let index = 0; index < 3; index++) {
    dots.appendChild(createElement("i"));
  }
  wrapper.appendChild(dots);
  return wrapper;
}

function createAttachmentList(attachments: ChatAttachment[]): HTMLElement {
  const list = createElement("div", "message-attachments");
  for (const attachment of attachments) {
    const visual = createFileVisual(
      attachment.name,
      attachment.previewUrl,
      attachment.kind
    );
    visual.setAttribute(
      "aria-label",
      `${attachment.name}, ${formatFileSize(attachment.size)}`
    );
    list.appendChild(visual);
  }
  return list;
}
