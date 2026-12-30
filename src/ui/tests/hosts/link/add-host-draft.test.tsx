import { Suspense, use } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { HostDraft, TabProps } from "@/app-api";

// Like the real form, which waits for code on its first load: React then
// throws the whole first render away and runs it again.
const code = vi.hoisted(() => ({ ready: Promise.resolve() }));
vi.mock("@/hosts/editor/HostEditView", () => ({
  HostEditView: ({ draft }: { draft?: HostDraft }) => {
    use(code.ready);
    return <p>address:{draft?.ip ?? ""}</p>;
  },
}));
vi.mock("@/hosts/editor/use-unsaved-guard", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUnsavedGuard: () => ({ setDirty: () => {} }),
}));
vi.mock("@/hosts/use-host-policy", () => ({
  useHostPolicy: () => ({ manualCreate: true }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../../shell/mock-shell")).mockShellContext(() => ({
    hosts: { list: [] },
    tabs: {},
  })),
}));

import { AddHostPage } from "@/hosts/editor/AddHostPage";
import { openHostLink } from "@/hosts/link/link-draft";
import { takePendingManageRequest } from "@/manage/manage-requests";

afterEach(cleanup);

const page = async () => {
  code.ready = new Promise((done) => setTimeout(done, 5));
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <AddHostPage {...({ tab: { id: "add-host" } } as TabProps)} />
      </Suspense>,
    );
  });
};

describe("add host page", () => {
  it("keeps a waiting draft when its first render is run again", async () => {
    openHostLink("termix://add-host#v=1&address=box.lan");
    await page();
    expect(await screen.findByText("address:box.lan")).toBeTruthy();
    expect(takePendingManageRequest()).toBeNull();
  });

  it("starts over for a link opened while it shows", async () => {
    await page();
    await screen.findByText("address:");
    await act(async () => {
      openHostLink("termix://add-host#v=1&address=second.lan");
    });
    expect(await screen.findByText("address:second.lan")).toBeTruthy();
  });
});
