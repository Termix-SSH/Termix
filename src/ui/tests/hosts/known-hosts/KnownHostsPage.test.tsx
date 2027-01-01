import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KnownHostRow } from "@/types/known-hosts";

const m = vi.hoisted(() => ({
  mobile: false,
  confirm: vi.fn(),
  list: vi.fn(),
  forget: vi.fn(),
  preview: vi.fn(),
  apply: vi.fn(),
  exportFile: vi.fn(),
  save: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/save-file", () => ({ saveFile: m.save }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { count?: number }) =>
      opts?.count === undefined ? key : `${key}:${opts.count}`,
  }),
}));
vi.mock("@/api/known-hosts-api", () => ({
  getKnownHosts: m.list,
  forgetKnownHosts: m.forget,
  previewKnownHosts: m.preview,
  importKnownHosts: m.apply,
  exportKnownHostsFile: m.exportFile,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.mobile }));

import { KnownHostsPage } from "@/hosts/known-hosts/KnownHostsPage";
import {
  addressOf,
  filterKnownHosts,
} from "@/hosts/known-hosts/known-hosts-view";

const row = (patch: Partial<KnownHostRow>): KnownHostRow => ({
  hostId: 1,
  name: "web",
  address: "10.0.0.1",
  port: 22,
  keyType: "ssh-ed25519",
  fingerprint: "SHA256:aaa",
  firstSeen: null,
  changedAt: null,
  changedCount: 0,
  trustedBy: null,
  canForget: true,
  exportable: true,
  ...patch,
});

const rows = [
  row({}),
  row({
    hostId: 2,
    name: "db",
    keyType: "ssh-rsa",
    fingerprint: "SHA256:bbb",
    changedCount: 1,
    canForget: false,
    exportable: false,
    trustedBy: "alice",
  }),
];

beforeEach(() => {
  // The app's Normal size; jsdom starts at 16px.
  document.documentElement.style.fontSize = "14px";
  m.mobile = false;
  vi.clearAllMocks();
  m.confirm.mockResolvedValue(true);
  m.list.mockResolvedValue(rows);
  m.forget.mockResolvedValue({ forgotten: [1], refused: [] });
});
afterEach(() => cleanup());

function chooseFile(content: string) {
  const file = new File([content], "known_hosts");
  file.text = async () => content;
  fireEvent.change(screen.getByTestId("known-hosts-file"), {
    target: { files: [file] },
  });
}

describe("known hosts view", () => {
  it("spells addresses and filters rows", () => {
    expect(addressOf({ address: "::1", port: 2222 })).toBe("[::1]:2222");
    expect(filterKnownHosts(rows, "BBB", "all")).toEqual([rows[1]]);
    expect(filterKnownHosts(rows, "alice", "all")).toEqual([rows[1]]);
    expect(filterKnownHosts(rows, "", "changed")).toEqual([rows[1]]);
    expect(filterKnownHosts(rows, "", "ssh-ed25519")).toEqual([rows[0]]);
    expect(filterKnownHosts(rows, "web", "changed")).toEqual([]);
  });
});

describe("KnownHostsPage", () => {
  it("fits a 1280 wide window, so the row menu stays on screen", async () => {
    render(<KnownHostsPage onBack={() => {}} />);
    await screen.findByText("web");
    // 1030px is left beside the sidebar; the checkbox and menu take 80.
    const width = screen.getByRole("table").style.minWidth;
    expect(Number(/(\d+)px/.exec(width)![1])).toBeLessThanOrEqual(950);
  });

  it("lists the keys and says which can't be exported", async () => {
    render(<KnownHostsPage onBack={() => {}} />);
    expect(await screen.findByText("web")).toBeTruthy();
    expect(screen.getByText("db")).toBeTruthy();
    expect(screen.getByText("knownHosts.dateUnknown")).toBeTruthy();
    expect(screen.getByText("knownHosts.notExportable")).toBeTruthy();
    expect(screen.getByText("knownHosts.exportMissing:1")).toBeTruthy();
  });

  it("forgets the selected keys after a confirm, only allowed ones", async () => {
    render(<KnownHostsPage onBack={() => {}} />);
    await screen.findByText("web");
    for (const box of screen.getAllByRole("checkbox").slice(1)) {
      fireEvent.click(box);
    }
    fireEvent.click(screen.getByText("knownHosts.forgetSelected:1"));
    await waitFor(() => expect(m.forget).toHaveBeenCalledWith([1]));
    expect(m.confirm).toHaveBeenCalled();
    await waitFor(() => expect(m.list).toHaveBeenCalledTimes(2));
  });

  it("previews a file and replaces a conflict only when ticked", async () => {
    m.preview.mockResolvedValue({
      rows: [
        {
          hostId: 1,
          name: "web",
          address: "10.0.0.1",
          port: 22,
          status: "conflict",
          keyType: "ssh-ed25519",
          fingerprint: "SHA256:new",
          storedKeyType: "ssh-ed25519",
          storedFingerprint: "SHA256:aaa",
          canImport: true,
        },
      ],
      skipped: [{ line: 3, reason: "revoked" }],
      unmatched: 2,
      truncated: false,
      revokedHosts: ["db"],
    });
    m.apply.mockResolvedValue({ added: 0, replaced: 1, kept: 0 });
    render(<KnownHostsPage onBack={() => {}} />);
    await screen.findByText("web");
    chooseFile("web ssh-ed25519 AAAA");

    const button = await screen.findByText("knownHosts.importCount:0");
    expect(button.closest("button")!.disabled).toBe(true);
    expect(screen.getByText("knownHosts.unmatched:2")).toBeTruthy();
    expect(screen.getByText("knownHosts.skippedLine")).toBeTruthy();
    expect(screen.getByText("knownHosts.revokedHosts")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByText("knownHosts.importCount:1"));
    await waitFor(() =>
      expect(m.apply).toHaveBeenCalledWith("web ssh-ed25519 AAAA", [1]),
    );
    await waitFor(() => expect(m.list).toHaveBeenCalledTimes(2));
  });

  it("saves the exported file and warns about missing keys", async () => {
    m.exportFile.mockResolvedValue({ content: "x\n", missing: 1 });
    render(<KnownHostsPage onBack={() => {}} />);
    await screen.findByText("web");
    fireEvent.click(screen.getByText("knownHosts.export"));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith("known_hosts", expect.any(Blob)),
    );
    expect(m.toast.warning).toHaveBeenCalled();
  });

  it("rejects a file that is too big and says when loading fails", async () => {
    m.list.mockRejectedValue(new Error("no"));
    render(<KnownHostsPage onBack={() => {}} />);
    expect(await screen.findByText("knownHosts.loadFailed")).toBeTruthy();
    chooseFile("a".repeat(1024 * 1024 + 1));
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith("knownHosts.fileTooBig"),
    );
    expect(m.preview).not.toHaveBeenCalled();
  });
});
