import type {
  KnowledgeApprovalCard,
  KnowledgeApprovalField
} from "../../shared/knowledge-approval.js";

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Не найден элемент #${id}.`);
  return element as T;
}

const approval = byId<HTMLElement>("approval");
const empty = byId<HTMLElement>("empty");
const actionBadge = byId<HTMLSpanElement>("action-badge");
const summary = byId<HTMLParagraphElement>("summary");
const meta = byId<HTMLParagraphElement>("meta");
const fieldsSection = byId<HTMLElement>("fields");
const fieldList = byId<HTMLDivElement>("field-list");
const diffSection = byId<HTMLElement>("diff");
const diffLines = byId<HTMLDivElement>("diff-lines");
const additions = byId<HTMLSpanElement>("additions");
const removals = byId<HTMLSpanElement>("removals");
const truncated = byId<HTMLParagraphElement>("truncated");
const applyButton = byId<HTMLButtonElement>("apply-button");
const cancelButton = byId<HTMLButtonElement>("cancel-button");

let request: KnowledgeApprovalCard | null = null;
let decided = false;

function formatValue(value: string): string {
  return value.length > 0 ? value : "—";
}

function renderField(field: KnowledgeApprovalField): HTMLElement {
  const block = document.createElement("div");
  block.className = "field";
  const name = document.createElement("span");
  name.className = "field-name";
  name.textContent = field.field;
  const before = document.createElement("div");
  before.className = "field-value";
  before.textContent = `Было: ${formatValue(field.before)}`;
  const after = document.createElement("div");
  after.className = "field-value";
  after.textContent = `Стало: ${formatValue(field.after)}`;
  block.append(name, before, after);
  return block;
}

function actionLabel(card: KnowledgeApprovalCard): string {
  const map: Record<string, string> = {
    create: "Создание",
    update: "Изменение",
    delete: "Удаление",
    revert: "Откат",
    promote: "Перенос"
  };
  return map[card.action] ?? card.action;
}

function render(card: KnowledgeApprovalCard): void {
  request = card;
  approval.hidden = false;
  empty.hidden = true;
  actionBadge.textContent = actionLabel(card);
  summary.textContent = card.summary || "Предлагается изменение записи базы знаний.";
  const tabLabel = card.sourceTabId ? ` · вкладка ${card.sourceTabId.slice(0, 8)}` : "";
  meta.textContent = `${card.layer} · ${card.recordId} · автор: ${card.author}${card.source ? ` · источник: ${card.source}` : ""}${tabLabel}`;
  fieldList.replaceChildren(...card.fields.map(renderField));
  fieldsSection.hidden = card.fields.length === 0;

  diffLines.replaceChildren();
  for (const hunk of card.hunks) {
    const block = document.createElement("div");
    block.className = "diff-hunk";
    for (const line of hunk.lines) {
      const row = document.createElement("div");
      row.className = `diff-line diff-line--${line.kind}`;
      const oldLn = document.createElement("span");
      oldLn.className = "ln";
      oldLn.textContent = line.oldLine === undefined ? "" : String(line.oldLine);
      const newLn = document.createElement("span");
      newLn.className = "ln";
      newLn.textContent = line.newLine === undefined ? "" : String(line.newLine);
      const sign = document.createElement("span");
      sign.className = "sign";
      sign.textContent = line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " ";
      const text = document.createElement("span");
      text.textContent = line.text;
      row.append(oldLn, newLn, sign, text);
      block.appendChild(row);
    }
    diffLines.appendChild(block);
  }
  diffSection.hidden = card.hunks.length === 0;
  additions.textContent = `+${card.additions}`;
  removals.textContent = `−${card.removals}`;
  truncated.hidden = !card.truncated;
  applyButton.disabled = false;
  cancelButton.disabled = false;
  applyButton.focus();
}

async function decide(approved: boolean): Promise<void> {
  if (!request || decided) return;
  decided = true;
  applyButton.disabled = true;
  cancelButton.disabled = true;
  try {
    await window.knowledgeApproval.decide(request.requestId, approved);
  } catch {
    applyButton.disabled = false;
    cancelButton.disabled = false;
    decided = false;
  }
}

applyButton.addEventListener("click", () => void decide(true));
cancelButton.addEventListener("click", () => void decide(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") void decide(false);
});

void window.knowledgeApproval
  .get()
  .then((card) => {
    if (card) render(card);
    else {
      approval.hidden = true;
      empty.hidden = false;
    }
  })
  .catch(() => {
    approval.hidden = true;
    empty.hidden = false;
  });
