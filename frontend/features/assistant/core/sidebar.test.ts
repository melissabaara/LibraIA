import { describe, expect, it } from "vitest";

import {
  clampSidebarWidth,
  dragSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_RAIL_WIDTH,
  shouldCollapseSidebar,
} from "./sidebar";

describe("conversation sidebar sizing", () => {
  it("keeps a released width between the minimum and maximum", () => {
    expect(clampSidebarWidth(50)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(300)).toBe(300);
    expect(clampSidebarWidth(999)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH);
  });

  it("lets a drag shrink down to the rail so the panel can close", () => {
    expect(dragSidebarWidth(100)).toBe(100);
    expect(dragSidebarWidth(10)).toBe(SIDEBAR_RAIL_WIDTH);
    expect(dragSidebarWidth(999)).toBe(SIDEBAR_MAX_WIDTH);
  });

  it("collapses only under the threshold", () => {
    expect(shouldCollapseSidebar(119)).toBe(true);
    expect(shouldCollapseSidebar(120)).toBe(false);
    expect(shouldCollapseSidebar(256)).toBe(false);
  });
});
