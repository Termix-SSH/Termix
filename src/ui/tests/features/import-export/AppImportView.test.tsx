import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  waitFor,
  cleanup,
  fireEvent,
} from "@testing-library/react";

const i18n = vi.hoisted(() => ({
  t: (key: string, opts?: Record<string, unknown>) =>
    opts ? `${key}:${JSON.stringify(opts)}` : key,
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => i18n,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { AppImportView } from "@/features/import-export/AppImportView";

const host = (over: Record<string, unknown> = {}) => ({
  name: "web",
  ip: "10.0.0.1",
  port: 22,
  username: "",
  folder: [],
  connectionType: "ssh",
  hasPassword: false,
  ...over,
});

function setup(answers: Array<Record<string, unknown> | Error>) {
  const api = {
    post: vi.fn(async () => {
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return { data: next };
    }),
  };
  const onClose = vi.fn();
  render(
    <AppImportView
      api={api as never}
      onClose={onClose}
      onImported={() => {}}
    />,
  );
  const input = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  const pick = () =>
    fireEvent.change(input, {
      target: { files: [new File(["Host web"], "config")] },
    });
  return { api, onClose, pick };
}

const button = (label: string) =>
  screen.getByText(label, { exact: false }).closest("button")!;
const text = () => document.body.textContent!;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("AppImportView", () => {
  const warnings = [
    {
      name: "odd",
      code: "proxyCommand",
      detail: "ProxyCommand cloudflared access ssh --hostname %h",
    },
    { name: "web", code: "keyFile", detail: "~/.ssh/id_web" },
  ];
  const preview = {
    format: "sshconfig",
    hosts: [
      host({ via: ["bastion"], hasKey: true }),
      host({ name: "bastion", implied: true, existing: "Bastion" }),
      host({ name: "relay", implied: true }),
    ],
    skipped: [],
    warnings,
  };

  it("previews jump hosts and the lines it could not turn over", async () => {
    const { api, pick, onClose } = setup([
      preview,
      {
        success: 2,
        updated: 0,
        failed: 0,
        errors: [],
        notImported: [],
        warnings,
      },
    ]);
    pick();
    await waitFor(() => expect(text()).toContain("appImport.found"));
    expect(api.post).toHaveBeenCalledWith(
      "/app-import",
      expect.objectContaining({ format: "auto", preview: true }),
    );
    expect(text()).toContain('appImport.via:{"hosts":"bastion"}');
    expect(text()).toContain('appImport.existing:{"name":"Bastion"}');
    expect(text()).toContain("appImport.jumpHost");
    expect(text()).toContain(
      "ProxyCommand cloudflared access ssh --hostname %h",
    );
    expect(text()).not.toContain("appImport.defaultUsername");

    // The matched jump host is not added again.
    fireEvent.click(button('appImport.importCount:{"count":2}'));
    await waitFor(() => expect(screen.getByText("common.close")).toBeTruthy());
    expect(onClose).not.toHaveBeenCalled();
    expect(text()).toContain("cloudflared");
    fireEvent.click(button("common.close"));
    expect(onClose).toHaveBeenCalled();
  });

  it("asks for a username and closes after a clean import", async () => {
    const { pick, onClose } = setup([
      { format: "putty", hosts: [host()], skipped: [], warnings: [] },
      { success: 1, updated: 0, failed: 0, errors: [] },
    ]);
    pick();
    await waitFor(() => expect(text()).toContain("appImport.defaultUsername"));
    const save = button('appImport.importCount:{"count":1}');
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText("root"), {
      target: { value: "deploy" },
    });
    fireEvent.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("keeps the password field after a wrong password", async () => {
    const { pick } = setup([
      {
        format: "tabby",
        hosts: [host({ username: "a" })],
        skipped: [],
        warnings: [{ name: "Vault", code: "vault" }],
      },
      new Error("wrong"),
    ]);
    pick();
    await waitFor(() => expect(text()).toContain("appImport.password"));
    const field = document.querySelector("#app-import-password")!;
    fireEvent.change(field, { target: { value: "nope" } });
    fireEvent.click(button("appImport.unlock"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(document.querySelector("#app-import-password")).toBeTruthy();
  });

  it("keeps the newest preview when an older one answers late", async () => {
    let answerFirst: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      answerFirst = resolve;
    });
    const second = {
      format: "putty",
      hosts: [host({ name: "newest", username: "a" })],
      skipped: [],
    };
    const { api, pick } = setup([]);
    api.post
      .mockImplementationOnce(() => first as never)
      .mockImplementationOnce(async () => ({ data: second }));
    pick();
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    pick();
    await waitFor(() => expect(text()).toContain("newest"));
    await act(async () => {
      answerFirst({
        data: { ...second, hosts: [host({ name: "stale", username: "a" })] },
      });
      await first;
    });
    expect(text()).not.toContain("stale");
    expect(text()).toContain("newest");
  });

  it("says when the files are too big", async () => {
    const { api } = setup([]);
    const input = document.querySelector('input[type="file"]')!;
    const big = new File(["x"], "big.csv");
    Object.defineProperty(big, "size", { value: 30 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("appImport.tooLarge"),
    );
    expect(api.post).not.toHaveBeenCalled();
  });
});
