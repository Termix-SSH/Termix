import { describe, expect, it } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import {
  fallbackConsoleLook,
  useConsoleLook,
} from "@/features/docker/components/console-look";

describe("useConsoleLook", () => {
  it("uses the theme colors while the SSH terminal is off", async () => {
    document.documentElement.style.setProperty("--tmx-content", "#101010");
    document.documentElement.style.setProperty("--tmx-fg", "#f0f0f0");
    const { result } = renderHook(() =>
      useConsoleLook({ id: "1", name: "h", ip: "10.0.0.1", port: 22 }, "dark"),
    );
    await waitFor(() => expect(result.current).toEqual(fallbackConsoleLook()));
    expect(result.current.colors.cursor).toBe(result.current.colors.foreground);
  });
});
