import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { HostDraft, TabProps } from "@/app-api";

vi.mock("@/hosts/editor/HostEditView", () => ({
  HostEditView: ({ draft }: { draft?: HostDraft }) => (
    <p>address:{draft?.ip ?? ""}</p>
  ),
}));
vi.mock("@/hosts/editor/HostEditPage", () => ({
  useUnsavedGuard: () => ({ setDirty: () => {} }),
}));
vi.mock("@/hosts/use-host-policy", () => ({
  useHostPolicy: () => ({ manualCreate: true }),
}));
vi.mock("@/shell/controller/ShellControllerProvider", () => ({
  useShellController: () => ({ hosts: { list: [] }, tabs: {} }),
}));

import { AddHostPage } from "@/hosts/editor/AddHostPage";
import { openHostLink } from "@/hosts/link/link-draft";
import { takePendingManageRequest } from "@/manage/manage-requests";

afterEach(cleanup);

const page = () =>
  render(
    <StrictMode>
      <AddHostPage {...({ tab: { id: "add-host" } } as TabProps)} />
    </StrictMode>,
  );

describe("add host page", () => {
  it("keeps a waiting draft when its first render is run again", () => {
    openHostLink("termix://add-host#v=1&address=box.lan");
    page();
    expect(screen.getByText("address:box.lan")).toBeTruthy();
    expect(takePendingManageRequest()).toBeNull();
  });

  it("starts over for a link opened while it shows", () => {
    page();
    act(() => {
      openHostLink("termix://add-host#v=1&address=second.lan");
    });
    expect(screen.getByText("address:second.lan")).toBeTruthy();
  });
});
