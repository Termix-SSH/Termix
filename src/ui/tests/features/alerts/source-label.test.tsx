import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
    language: "en",
  }),
}));
vi.mock("@/hooks/use-installed-plugins", () => ({
  useInstalledPlugins: () => [{ id: "ip-kvm", name: "IP-KVM" }],
}));

import { useSourceLabel } from "@/features/alerts/format";

it("names an alert source like the rest of the app does", () => {
  const { result } = renderHook(() => useSourceLabel());
  expect(result.current("termix")).toBe("inbox.sourceTermix");
  expect(result.current("ip-kvm")).toBe("IP-KVM");
  expect(result.current("some-old-plugin")).toBe("Some old plugin");
});
