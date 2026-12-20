import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  hostOs,
  osLogoId,
  rememberHostOs,
  resetHostOs,
  useHostOs,
} from "@/hosts/host-os";

afterEach(() => {
  localStorage.clear();
  resetHostOs();
});

describe("host OS cache", () => {
  it("keeps the last OS a host reported across reloads", () => {
    rememberHostOs(9, "Debian GNU/Linux 13 (trixie)");
    resetHostOs();
    expect(hostOs(9)).toBe("Debian GNU/Linux 13 (trixie)");
    expect(hostOs(10)).toBeNull();
  });

  it("ignores empty and odd values", () => {
    rememberHostOs(1, "");
    rememberHostOs(1, null);
    rememberHostOs(1, 42);
    expect(hostOs(1)).toBeNull();
  });

  it("survives broken storage", () => {
    localStorage.setItem("termix_host_os_v1", "{not json");
    expect(hostOs(1)).toBeNull();
    localStorage.setItem("termix_host_os_v1", "[1,2]");
    resetHostOs();
    expect(hostOs(1)).toBeNull();
  });

  it("updates rows that show the host", () => {
    const { result } = renderHook(() => useHostOs(3));
    expect(result.current).toBeNull();
    act(() => rememberHostOs(3, "Ubuntu 24.04.1 LTS"));
    expect(result.current).toBe("Ubuntu 24.04.1 LTS");
  });

  it("maps OS names to logos", () => {
    expect(osLogoId("Ubuntu 24.04.1 LTS")).toBe("ubuntu");
    expect(osLogoId("Linux Mint 22")).toBe("mint");
    expect(osLogoId("Raspbian GNU/Linux 12")).toBe("raspberrypi");
    expect(osLogoId("Debian GNU/Linux 12")).toBe("debian");
    expect(osLogoId("Microsoft Windows Server 2022")).toBe("windows");
    expect(osLogoId("macOS 15.1")).toBe("apple");
    expect(osLogoId("Arch Linux")).toBe("arch");
    expect(osLogoId("Plan 9")).toBeNull();
    expect(osLogoId(null)).toBeNull();
  });
});
