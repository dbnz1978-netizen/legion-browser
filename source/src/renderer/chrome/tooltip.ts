const SHOW_DELAY_MS = 140;
const VIEWPORT_MARGIN = 8;
const TOOLTIP_GAP = 9;

export class TooltipView {
  private readonly root = document.createElement("div");
  private pendingTrigger: HTMLElement | null = null;
  private activeTrigger: HTMLElement | null = null;
  private showTimer: number | undefined;
  private pointerX = -1;
  private pointerY = -1;

  constructor() {
    this.root.className = "chrome-tooltip";
    this.root.setAttribute("role", "tooltip");
    document.body.append(this.root);

    document.addEventListener("pointerover", this.handlePointerOver);
    document.addEventListener("pointerout", this.handlePointerOut);
    document.addEventListener("pointercancel", this.handleDismiss);
    document.addEventListener("scroll", this.handleDismiss, true);
    window.addEventListener("blur", this.handleDismiss);
    window.addEventListener("resize", this.handleDismiss);
  }

  hide(): void {
    this.cancelPending();
    this.activeTrigger = null;
    this.root.classList.remove("is-visible");
  }

  refresh(): void {
    const triggerUnderPointer = this.triggerAtPointer();
    if (this.activeTrigger?.isConnected) {
      if (this.root.classList.contains("is-visible")) {
        const text = this.activeTrigger.dataset.tooltip?.trim();
        const tone = this.activeTrigger.dataset.tooltipTone ?? "";
        if (
          text &&
          (text !== this.root.textContent || tone !== this.root.dataset.tone)
        ) {
          this.show(this.activeTrigger);
        }
      }
      return;
    }
    if (this.activeTrigger && !this.activeTrigger.isConnected) {
      if (triggerUnderPointer) this.show(triggerUnderPointer);
      else this.hide();
      return;
    }
    if (this.pendingTrigger && !this.pendingTrigger.isConnected) {
      this.cancelPending();
      if (triggerUnderPointer) this.scheduleShow(triggerUnderPointer);
    }
  }

  private readonly handlePointerOver = (event: PointerEvent): void => {
    this.pointerX = event.clientX;
    this.pointerY = event.clientY;
    const trigger = this.findTrigger(event.target);
    if (!trigger || trigger === this.activeTrigger || trigger === this.pendingTrigger) {
      return;
    }
    this.scheduleShow(trigger);
  };

  private scheduleShow(trigger: HTMLElement): void {
    this.cancelPending();
    this.pendingTrigger = trigger;
    this.showTimer = window.setTimeout(() => {
      this.showTimer = undefined;
      const pending = this.pendingTrigger;
      this.pendingTrigger = null;
      if (!pending || !pending.isConnected) return;
      this.show(pending);
    }, SHOW_DELAY_MS);
  }

  private readonly handlePointerOut = (event: PointerEvent): void => {
    const trigger = this.findTrigger(event.target);
    if (!trigger) return;
    const related = event.relatedTarget;
    if (related instanceof Node && trigger.contains(related)) return;
    if (this.pendingTrigger === trigger) this.cancelPending();
    if (this.activeTrigger === trigger) this.hide();
  };

  private readonly handleDismiss = (): void => {
    this.hide();
  };

  private findTrigger(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;
    const trigger = target.closest<HTMLElement>("[data-tooltip]");
    return trigger && trigger.dataset.tooltip?.trim() ? trigger : null;
  }

  private triggerAtPointer(): HTMLElement | null {
    if (this.pointerX < 0 || this.pointerY < 0) return null;
    return this.findTrigger(
      document.elementFromPoint(this.pointerX, this.pointerY)
    );
  }

  private show(trigger: HTMLElement): void {
    const text = trigger.dataset.tooltip?.trim();
    if (!text) {
      this.hide();
      return;
    }

    this.activeTrigger = trigger;
    this.root.textContent = text;
    this.root.dataset.tone = trigger.dataset.tooltipTone ?? "";
    this.root.classList.remove("is-visible");

    const triggerRect = trigger.getBoundingClientRect();
    const tooltipRect = this.root.getBoundingClientRect();
    const left = clamp(
      triggerRect.left +
        triggerRect.width / 2 -
        tooltipRect.width / 2,
      VIEWPORT_MARGIN,
      window.innerWidth - tooltipRect.width - VIEWPORT_MARGIN
    );
    let top = triggerRect.top - tooltipRect.height - TOOLTIP_GAP;
    const below = top < VIEWPORT_MARGIN;
    if (below) top = triggerRect.bottom + TOOLTIP_GAP;
    top = clamp(
      top,
      VIEWPORT_MARGIN,
      window.innerHeight - tooltipRect.height - VIEWPORT_MARGIN
    );

    const arrowLeft = clamp(
      triggerRect.left + triggerRect.width / 2 - left,
      12,
      tooltipRect.width - 12
    );
    this.root.classList.toggle("is-below", below);
    this.root.style.left = `${Math.round(left)}px`;
    this.root.style.top = `${Math.round(top)}px`;
    this.root.style.setProperty("--arrow-left", `${Math.round(arrowLeft)}px`);
    this.root.classList.add("is-visible");
  }

  private cancelPending(): void {
    if (this.showTimer !== undefined) {
      window.clearTimeout(this.showTimer);
      this.showTimer = undefined;
    }
    this.pendingTrigger = null;
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(value, maximum));
}
