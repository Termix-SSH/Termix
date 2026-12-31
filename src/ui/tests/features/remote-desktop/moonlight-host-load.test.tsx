import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostEditorMoonlightTab } from "@/features/remote-desktop/HostEditorMoonlightTab";
import type { HostEditorForm } from "@/features/remote-desktop/host-editor-shared";

const state = vi.hoisted(() => ({
  list: vi.fn(),
  // The real one is stable between renders.
  t: (key: string) => key,
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePermission: () => true,
  useTranslation: () => ({ t: state.t }),
}));
vi.mock("@/features/remote-desktop/moonlight-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  moonlightOrigin: async (origin: string) => origin,
  getMoonlightStatus: async () => ({ reachable: true }),
  listMoonlightPcs: state.list,
}));

afterEach(cleanup);

const tab = (connectionOrigin: "local" | "remote") => (
  <HostEditorMoonlightTab
    form={{ moonlightPort: 47989 } as unknown as HostEditorForm}
    setField={vi.fn()}
    address="10.0.0.9"
    connectionOrigin={connectionOrigin}
  />
);
const pc = (id: number, name: string) => ({
  id,
  name,
  address: name,
  paired: true,
  online: true,
});

describe("the Moonlight PC list", () => {
  it("keeps the newest server's answer when an older one is slower", async () => {
    const answers: ((list: unknown[]) => void)[] = [];
    state.list.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const view = render(tab("local"));
    await act(async () => {});
    view.rerender(tab("remote"));
    await act(async () => {});
    await act(async () => answers[1]([pc(2, "new-server")]));
    await act(async () => answers[0]([pc(1, "old-server")]));
    expect(
      screen.getByRole("option", { name: "new-server", hidden: true }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("option", { name: "old-server", hidden: true }),
    ).toBeNull();
  });
});
