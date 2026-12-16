export const PageErrorCode = {
  Unavailable: "PAGE_UNAVAILABLE",
  StaleRef: "STALE_REF",
  ElementNotFound: "ELEMENT_NOT_FOUND",
  NotInteractable: "NOT_INTERACTABLE",
  Timeout: "TIMEOUT",
  Navigation: "NAVIGATION_IN_PROGRESS",
  DialogOpen: "DIALOG_OPEN",
  NoDialog: "NO_DIALOG",
  Inactive: "PAGE_INACTIVE",
  TargetClosed: "TARGET_CLOSED",
  CdpError: "CDP_ERROR",
  InvalidInput: "INVALID_INPUT",
  Download: "DOWNLOAD_FAILED",
  FrameUnavailable: "FRAME_OFFSET_UNAVAILABLE",
  Cancelled: "CANCELLED"
} as const;

export class PageAutomationError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "PageAutomationError";
    this.code = code;
    this.details = details;
  }
}

export interface PageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageViewport {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  devicePixelRatio: number;
}

export interface PageFrameInfo {
  id: string;
  parentId?: string;
  url: string;
  name: string;
}

export interface PageDialogInfo {
  type: string;
  message: string;
  defaultPrompt?: string;
  url?: string;
}

export interface PageSnapshotElement {
  ref: string;
  key: string;
  role: string;
  name: string;
  text: string;
  tag: string;
  type?: string;
  value?: string;
  placeholder?: string;
  href?: string;
  disabled?: boolean;
  checked?: boolean;
  selected?: boolean;
  focused?: boolean;
  required?: boolean;
  readonly?: boolean;
  rect: PageRect;
  localRect: PageRect;
  inViewport: boolean;
  frameId: string;
  framePath: string[];
  frameOffsetAvailable: boolean;
  context?: string;
  clicked: boolean;
}

export interface PageSnapshot {
  tabId: string;
  pageKey: string;
  url: string;
  title: string;
  readyState: string;
  loading: boolean;
  viewport: PageViewport;
  frames: PageFrameInfo[];
  frameId: string;
  elements: PageSnapshotElement[];
  text: string;
  truncated: boolean;
  dialog: PageDialogInfo | null;
}

export interface PageDownloadInfo {
  id: string;
  tabId: string;
  url: string;
  fileName: string;
  path: string;
  state: string;
  bytes: number;
  startedAt: string;
  finishedAt?: string;
}

export interface PageEvent {
  type: string;
  timestamp: string;
  text: string;
  url?: string;
}

export interface PageScreenshotInfo {
  path: string;
  width: number;
  height: number;
  format: string;
  mimeType: string;
  bytes: number;
  sha256: string;
  mode: "viewport" | "full" | "element";
  imageBase64?: string;
}

export interface PageSnapshotOptions {
  tabId: string;
  frameId?: string;
  match?: string | string[];
  selector?: string;
  role?: string;
  onlyUnseen?: boolean;
  includeHidden?: boolean;
  limit?: number;
  signal?: AbortSignal;
}

export interface PageTarget {
  tabId: string;
  ref?: string;
  key?: string;
  selector?: string;
  match?: string | string[];
  frameId?: string;
  x?: number;
  y?: number;
}

export interface PageLocateResult {
  ref: string;
  key: string;
  frameId: string;
  localRect: PageRect;
  rect: PageRect;
  frameOffsetAvailable: boolean;
}

export type PageModifier = "Alt" | "Control" | "Meta" | "Shift";
