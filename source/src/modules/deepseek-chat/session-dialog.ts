import { byId } from "./ui.js";

export class SessionDialog {
  private readonly dialog = byId<HTMLDialogElement>("session-dialog");
  private readonly title = byId<HTMLHeadingElement>("session-dialog-title");
  private readonly text = byId<HTMLParagraphElement>("session-dialog-text");
  private readonly closeButton = byId<HTMLButtonElement>("session-dialog-close");
  private readonly cancelButton = byId<HTMLButtonElement>("session-dialog-cancel");
  private readonly form = byId<HTMLFormElement>("session-dialog-form");

  private resolver: ((confirmed: boolean) => void) | null = null;

  constructor() {
    this.closeButton.addEventListener("click", () => this.cancel());
    this.cancelButton.addEventListener("click", () => this.cancel());
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.complete(true);
    });
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.cancel();
    });
    this.dialog.addEventListener("close", () => {
      const resolver = this.resolver;
      if (!resolver) return;
      this.resolver = null;
      resolver(false);
    });
  }

  confirmDelete(sessionTitle: string): Promise<boolean> {
    this.title.textContent = "Удалить сессию?";
    this.text.textContent = `Сессия «${sessionTitle}» будет удалена. Это действие нельзя отменить.`;
    return new Promise<boolean>((resolve) => {
      this.resolver = resolve;
      this.dialog.showModal();
      this.cancelButton.focus();
    });
  }

  private cancel(): void {
    this.complete(false);
  }

  private complete(confirmed: boolean): void {
    const resolver = this.resolver;
    this.resolver = null;
    if (this.dialog.open) this.dialog.close();
    resolver?.(confirmed);
  }
}
