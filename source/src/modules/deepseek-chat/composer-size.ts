export const COMPOSER_MIN_HEIGHT = 80;
export const COMPOSER_MAX_HEIGHT = 400;
export const COMPOSER_DEFAULT_HEIGHT = 88;

export function clampComposerHeight(value: number): number {
  if (!Number.isFinite(value)) return COMPOSER_DEFAULT_HEIGHT;
  return Math.min(
    COMPOSER_MAX_HEIGHT,
    Math.max(COMPOSER_MIN_HEIGHT, Math.round(value))
  );
}

export function composerViewportMaxHeight(): number {
  if (typeof window === "undefined") return COMPOSER_MAX_HEIGHT;
  return Math.max(
    COMPOSER_MIN_HEIGHT,
    Math.min(COMPOSER_MAX_HEIGHT, Math.round(window.innerHeight * 0.5))
  );
}
