import type { ChatSession } from "./types.js";
import { createElement, createIcon, formatSessionDate } from "./ui.js";

export function renderSessions(
  list: HTMLElement,
  empty: HTMLElement,
  sessions: ChatSession[],
  activeSessionId: string | null,
  locked: boolean
): void {
  const sorted = [...sessions].sort(
    (left, right) =>
      new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()
  );
  list.replaceChildren(
    ...sorted.map((session) =>
      createSessionItem(session, session.id === activeSessionId, locked)
    )
  );
  empty.hidden = sorted.length > 0;
}

function createSessionItem(
  session: ChatSession,
  active: boolean,
  locked: boolean
): HTMLElement {
  const item = createElement(
    "div",
    `session-item${active ? " is-active" : ""}`
  );
  item.dataset.sessionId = session.id;
  item.setAttribute("role", "listitem");

  const open = createElement("button", "session-open");
  open.type = "button";
  open.dataset.sessionAction = "open";
  open.disabled = locked;
  open.title = session.title;
  const title = createElement("span", "session-title");
  title.textContent = session.title;
  const meta = createElement("span", "session-meta");
  meta.textContent = `${formatSessionDate(session.updatedAt)} · ${session.messages.length} сообщ.`;
  open.append(title, meta);

  const rename = createElement("button", "session-action");
  rename.type = "button";
  rename.dataset.sessionAction = "rename";
  rename.title = "Переименовать";
  rename.setAttribute("aria-label", `Переименовать: ${session.title}`);
  rename.appendChild(createIcon("rename"));
  rename.disabled = locked;
  const remove = createElement("button", "session-action session-action--danger");
  remove.type = "button";
  remove.dataset.sessionAction = "delete";
  remove.title = "Удалить сессию";
  remove.setAttribute("aria-label", `Удалить: ${session.title}`);
  remove.appendChild(createIcon("close"));
  remove.disabled = locked;

  item.append(open, rename, remove);
  return item;
}
