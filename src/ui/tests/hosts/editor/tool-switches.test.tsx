import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const host = (enableKey: string) => ({
  settings: { host: { enableKey, fields: [] } },
});
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/settings/use-plugin-host-sections", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePluginHostSections: () => [
    { id: "docker", name: "Docker", contributes: host("enableDocker") },
    {
      id: "session-recording",
      name: "Session recording",
      contributes: host("enableSessionRecording"),
    },
  ],
}));

import { useToolSwitches } from "@/hosts/editor/use-tool-switches";

it("leaves out features that are no tool to open on a host", () => {
  const { result } = renderHook(() => useToolSwitches());
  expect(result.current).toHaveLength(1);
  expect(JSON.stringify(result.current)).toContain("ocker");
});
