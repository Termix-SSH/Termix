import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setHostColors, useHostColor } from "@/sidebar/host-colors";
import { folderColor, tagColor } from "@/theme/tag-colors";

describe("tagColor", () => {
  it("knows its own colors and finds the nearest for a picked one", () => {
    expect(tagColor("#EF4444")?.id).toBe("red");
    expect(tagColor("#dc2626")?.id).toBe("red");
    expect(tagColor("#ff8800")?.id).toBe("orange");
    expect(tagColor("#d4c000")?.id).toBe("yellow");
    expect(tagColor("#14b8a6")?.id).toBe("green");
    expect(tagColor("#6366f1")?.id).toBe("blue");
    expect(tagColor("#ec4899")?.id).toBe("purple");
    expect(tagColor("#777777")?.id).toBe("gray");
    expect(tagColor("tomato")).toBeNull();
    expect(tagColor(null)).toBeNull();
  });

  it("draws a folder's own color from a token only when it is one of ours", () => {
    expect(folderColor("#ef4444")).toBe("var(--tmx-error)");
    expect(folderColor("#123456")).toBe("#123456");
  });
});

describe("host colors", () => {
  it("takes the host's color, else the nearest folder's", () => {
    const { result } = renderHook(() => [
      useHostColor(1)?.id,
      useHostColor("2")?.id,
      useHostColor(3)?.id,
      useHostColor(4)?.id,
      useHostColor(undefined),
    ]);
    act(() =>
      setHostColors(
        [
          { id: 1, color: "#22c55e", folder: "Prod" },
          { id: 2, folder: "Prod / Web / Edge" },
          { id: 3, folder: "Prod / Db" },
          { id: 4, folder: "Lab" },
        ],
        [
          { name: "Prod", color: "#ef4444" },
          { name: "Prod / Db", color: "#3b82f6" },
          // The default folder color marks nothing.
          { name: "Lab", color: "#f59145" },
        ],
      ),
    );
    expect(result.current).toEqual(["green", "red", "blue", undefined, null]);
  });
});
