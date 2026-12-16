export const SIDE_PANEL_DEFAULT_WIDTH = 320;
export const SIDE_PANEL_MIN_WIDTH = 240;
export const SIDE_PANEL_MIN_PAGE_WIDTH = 360;

export function clampSidePanelWidth(value: number, windowWidth: number): number {
  if (!Number.isFinite(value)) return SIDE_PANEL_DEFAULT_WIDTH;
  const maxWidth = Math.max(
    SIDE_PANEL_MIN_WIDTH,
    windowWidth - SIDE_PANEL_MIN_PAGE_WIDTH
  );
  return Math.max(
    SIDE_PANEL_MIN_WIDTH,
    Math.min(maxWidth, Math.round(value))
  );
}
