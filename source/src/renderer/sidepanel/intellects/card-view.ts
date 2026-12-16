import type { IntellectSummary } from "../../../shared/intellects-api.js";
import { createElement } from "./dom.js";

export function createIntellectCard(item: IntellectSummary): HTMLLIElement {
  const card = createElement("li", "intellect-card");
  card.dataset.intellectId = item.id;

  const main = createElement("button", "intellect-card-main");
  main.type = "button";
  main.setAttribute("aria-label", `Открыть чат: ${item.name}`);

  const avatar = createElement("span", "intellect-avatar");
  const initial = (item.name.trim()[0] || "A").toUpperCase();
  if (item.iconUrl) {
    avatar.classList.add("has-icon");
    const image = document.createElement("img");
    image.src = item.iconUrl;
    image.alt = "";
    image.addEventListener("error", () => {
      image.remove();
      avatar.classList.remove("has-icon");
      avatar.textContent = initial;
    });
    avatar.appendChild(image);
  } else {
    avatar.textContent = initial;
  }
  const text = createElement("span", "intellect-card-text");
  const name = createElement("span", "intellect-name");
  name.textContent = item.name;
  const provider = createElement("span", "intellect-provider");
  const version = item.moduleVersion ? ` · ${item.moduleVersion}` : "";
  provider.textContent = `${item.provider || item.moduleName}${version}`;
  text.append(name, provider);
  if (item.description) {
    const description = createElement("span", "intellect-description");
    description.textContent = item.description;
    text.appendChild(description);
  }
  const key = createElement(
    "span",
    `intellect-key${item.hasKey ? "" : " is-missing"}`
  );
  const keyLabel = document.createElement("span");
  keyLabel.textContent = "Ключ API:";
  const keyCode = createElement("span", "intellect-key-code");
  keyCode.textContent = item.hasKey
    ? `••••${item.keyHint || "••••"}`
    : "не задан";
  key.append(keyLabel, keyCode);
  text.appendChild(key);
  main.append(avatar, text);

  const menuButton = createElement("button", "intellect-menu-button");
  menuButton.type = "button";
  menuButton.title = "Действия";
  menuButton.setAttribute("aria-label", `Действия: ${item.name}`);
  menuButton.setAttribute("aria-haspopup", "menu");
  menuButton.setAttribute("aria-expanded", "false");
  menuButton.textContent = "⋮";

  const menu = createElement("div", "intellect-menu");
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.append(createMenuItem("Открыть чат", "open"));
  if (item.settingsLabel) {
    menu.append(createMenuItem(item.settingsLabel, "settings"));
  }
  menu.append(createMenuItem("Изменить", "edit"));
  const remove = createMenuItem("Удалить", "delete");
  remove.classList.add("is-danger");
  menu.append(remove);

  card.append(main, menuButton, menu);
  return card;
}

function createMenuItem(label: string, action: string): HTMLButtonElement {
  const button = createElement("button", "intellect-menu-item");
  button.type = "button";
  button.textContent = label;
  button.dataset.action = action;
  button.setAttribute("role", "menuitem");
  return button;
}
