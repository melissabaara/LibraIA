export const SIDEBAR_DEFAULT_WIDTH = 256;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 420;
export const SIDEBAR_COLLAPSE_THRESHOLD = 120;
export const SIDEBAR_RAIL_WIDTH = 40;
export const SIDEBAR_OPEN_DRAG_THRESHOLD = 40;

/** Width kept once the drag ends: between the minimum and maximum sizes. */
export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

/** Width while dragging: shrink past the minimum so the panel can be collapsed. */
export function dragSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_RAIL_WIDTH, Math.round(width)));
}

export function shouldCollapseSidebar(width: number): boolean {
  return width < SIDEBAR_COLLAPSE_THRESHOLD;
}
