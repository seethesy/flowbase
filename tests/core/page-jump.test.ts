import { describe, expect, it } from "vitest";
import { pageJumpShown } from "../../src/components/layout/page-jump";

describe("Back to top and Jump to bottom", () => {
  const screen = 800;
  it("show on a page four screens tall by how far each end is", () => {
    const height = screen * 4;
    expect(pageJumpShown(0, screen, height)).toEqual({ top: false, bottom: true });
    expect(pageJumpShown(screen * 1.5, screen, height)).toEqual({ top: true, bottom: true });
    expect(pageJumpShown(height - screen, screen, height)).toEqual({ top: true, bottom: false });
  });
  it("never show on a page two screens tall or shorter", () => {
    expect(pageJumpShown(0, screen, screen * 2)).toEqual({ top: false, bottom: false });
    expect(pageJumpShown(screen, screen, screen * 2)).toEqual({ top: false, bottom: false });
    expect(pageJumpShown(0, screen, screen * 0.5)).toEqual({ top: false, bottom: false });
  });
  it("show neither at exactly one screen from either end", () => {
    expect(pageJumpShown(screen, screen, screen * 3)).toEqual({ top: false, bottom: false });
  });
});
