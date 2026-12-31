import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Host } from "@/types/ui-types";

const apply = vi.hoisted(() =>
  vi.fn(async () => ({
    updated: 1,
    failed: 1,
    results: [
      { hostId: 1, name: "one", ok: true },
      { hostId: 2, name: "two", ok: false, code: "locked" },
    ],
  })),
);
vi.mock("@/api/ssh-host-management-api", () => ({ bulkEditSSHHosts: apply }));
vi.mock("@/hosts/editor/use-credential-options", () => ({
  useCredentialOptions: () => [{ id: "7", name: "Deploy", username: "d" }],
}));
vi.mock("@/settings/use-plugin-host-sections", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePluginHostSections: () => [{ id: "ssh-terminal" }],
}));
vi.mock("@/jobs", () => ({
  asLocalJob: (_key: string, work: () => unknown) => work(),
}));

import { BulkEditView } from "@/hosts/bulk/BulkEditView";

afterEach(cleanup);

const hosts = [
  { id: "1", name: "one", ip: "a" },
  { id: "2", name: "two", ip: "b" },
  { id: "3", name: "bastion", ip: "c" },
] as Host[];

describe("BulkEditView", () => {
  it("saves only what changed and shows a result per host", async () => {
    const onClose = vi.fn();
    render(
      <BulkEditView hostIds={["1", "2"]} hosts={hosts} onClose={onClose} />,
    );
    const save = () =>
      screen.getByRole("button", {
        name: /common\.save|^save$/i,
      }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    const inputs = document.querySelectorAll("input[type=number]");
    fireEvent.change(inputs[0], { target: { value: "2200" } });
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await screen.findByText("two");
    expect(apply).toHaveBeenCalledWith([1, 2], { port: 2200 });
    fireEvent.click(
      screen.getByRole("button", { name: /bulkEditForm\.done|^done$/i }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
