export type TabKind = "saved" | "temporary";

export interface RightPanelContext {
  intellectId: string | null;
  moduleId: string | null;
  sessionId: string | null;
}

export function emptyRightPanelContext(): RightPanelContext {
  return { intellectId: null, moduleId: null, sessionId: null };
}

export function hasRightPanelContext(context: RightPanelContext): boolean {
  return Boolean(context.intellectId || context.sessionId || context.moduleId);
}
