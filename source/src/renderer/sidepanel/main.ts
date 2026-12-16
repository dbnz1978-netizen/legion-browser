import { setupIntellectManager } from "./intellects/manager.js";

const handleElement = document.getElementById("resize-handle");
if (!(handleElement instanceof HTMLElement)) {
  throw new Error("Не найден элемент изменения ширины бокового блока.");
}
const handle: HTMLElement = handleElement;
const widthElement = document.getElementById("left-width");
if (!(widthElement instanceof HTMLOutputElement)) {
  throw new Error("Не найден элемент ширины левой колонки.");
}
const widthValue: HTMLOutputElement = widthElement;
const adaptationButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".adaptation-button")
);

let activePointerId: number | null = null;
let dragStartScreenX = 0;
let dragStartWidth = 0;
let pendingWidth: number | null = null;
let frame = 0;

function renderWidth(width: number): void {
  const roundedWidth = Math.round(width);
  widthValue.textContent = `${roundedWidth} px`;
  for (const button of adaptationButtons) {
    const preset = Number(button.dataset.width);
    button.setAttribute("aria-pressed", String(preset === roundedWidth));
  }
}

function scheduleWidth(width: number): void {
  pendingWidth = width;
  if (frame !== 0) return;
  frame = window.requestAnimationFrame(() => {
    frame = 0;
    if (pendingWidth === null) return;
    const nextWidth = pendingWidth;
    pendingWidth = null;
    void window.legion.setSidePanelWidth(nextWidth).catch((error: unknown) => {
      console.error("Не удалось изменить ширину бокового блока:", error);
    });
  });
}

handle.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  activePointerId = event.pointerId;
  dragStartScreenX = event.screenX;
  dragStartWidth = window.innerWidth;
  handle.setPointerCapture(event.pointerId);
  document.body.classList.add("is-resizing");
  event.preventDefault();
});

handle.addEventListener("pointermove", (event) => {
  if (activePointerId !== event.pointerId) return;
  const width = dragStartWidth + (dragStartScreenX - event.screenX);
  scheduleWidth(width);
});

function finishResize(event: PointerEvent): void {
  if (activePointerId !== event.pointerId) return;
  activePointerId = null;
  if (handle.hasPointerCapture(event.pointerId)) {
    handle.releasePointerCapture(event.pointerId);
  }
  document.body.classList.remove("is-resizing");
}

handle.addEventListener("pointerup", finishResize);
handle.addEventListener("pointercancel", finishResize);

for (const button of adaptationButtons) {
  button.addEventListener("click", () => {
    const width = Number(button.dataset.width);
    if (!Number.isFinite(width)) return;
    void window.legion.setLeftColumnWidth(width).catch((error: unknown) => {
      console.error("Не удалось изменить ширину левой колонки:", error);
    });
  });
}

window.legion.onSidePanelLayoutChange((layout) => {
  renderWidth(layout.leftColumnWidth);
});

void window.legion.getSidePanelLayout().then(
  (layout) => renderWidth(layout.leftColumnWidth),
  (error: unknown) => {
    console.error("Не удалось получить ширину левой колонки:", error);
    }
);

setupIntellectManager();
