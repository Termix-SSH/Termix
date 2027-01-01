import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSpeedMatches } from "@/sidebar/tree/use-speed-matches";

type Props = Parameters<typeof useSpeedMatches>[0];

/** Closes the search the way Escape does and returns the row it focused. */
function focusedAfterSearch(parentPath: string, openFolders: string[]) {
  const focusKey = vi.fn();
  let restore = () => {};
  const { result } = renderHook(() =>
    useSpeedMatches({
      search: {
        open: false,
        index: 0,
        inputRef: { current: null },
        close: () => {},
        onKeyDown: (...args: unknown[]) => {
          restore = args[3] as () => void;
        },
      } as unknown as Props["search"],
      enabled: true,
      rows: [
        {
          item: { id: 7, name: "web", ip: "", username: "" },
          depth: 0,
          parentPath,
        },
      ] as unknown as Props["rows"],
      query: "web",
      openFolders: new Set(openFolders),
      list: { current: null },
      virtualizer: {} as Props["virtualizer"],
      focusKey,
      openTab: vi.fn(),
      hostClickBehavior: "newTab" as Props["hostClickBehavior"],
    }),
  );
  result.current.boxProps.onKeyDown({} as never);
  restore();
  return focusKey.mock.calls[0]?.[0];
}

describe("focus after the speed search", () => {
  it("goes to a top level match", () => {
    expect(focusedAfterSearch("__root__", [])).toBe("__root__>host:7");
  });

  it("goes to a match in an open folder", () => {
    expect(focusedAfterSearch("Lab", ["Lab"])).toBe("Lab>host:7");
  });

  it("goes to the folder when it is closed", () => {
    expect(focusedAfterSearch("Lab", [])).toBe("folder:Lab");
  });
});
