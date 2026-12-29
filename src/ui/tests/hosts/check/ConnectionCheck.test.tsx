import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Host } from "@/types/ui-types";
import type { CheckRun } from "../../../../types/host-check";

const mocks = vi.hoisted(() => ({
  hosts: [] as object[],
  electron: false,
  origin: "local",
  remoteId: 70 as number | null,
  local: { post: vi.fn(), get: vi.fn(), delete: vi.fn() },
  remote: { post: vi.fn(), get: vi.fn(), delete: vi.fn() },
  copy: vi.fn(async (_text: string) => true),
}));
vi.mock("@/registry/shell-bridge", () => ({
  useShellHosts: () => ({ hosts: mocks.hosts, loaded: true }),
}));
vi.mock("@/lib/electron", () => ({ isElectron: () => mocks.electron }));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: mocks.copy }));
vi.mock("@/api/client", () => ({ sshHostApi: mocks.local }));
vi.mock("@/api/connection-origin", () => ({
  resolveConnectionOrigin: async () => mocks.origin,
}));
vi.mock("@/api/remote-server-api", () => ({
  getRemoteCoreApi: () => mocks.remote,
  resolveRemoteHostId: async () => mocks.remoteId,
}));

import en from "@/locales/en.json";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { CheckButton } from "@/hosts/check/CheckButton";
import { openConnectionCheck } from "@/hosts/check/check-request";
import { ConnectionCheckDialog } from "@/hosts/check/ConnectionCheckDialog";
import { ConnectionCheck } from "@/hosts/check/ConnectionCheck";

const host = {
  id: "7",
  name: "web",
  ip: "web.lan",
  username: "secretuser",
  syncId: "s7",
} as unknown as Host;

const run = (over: Partial<CheckRun> = {}): CheckRun => ({
  id: "r1",
  part: "base",
  state: "done",
  hidden: false,
  knock: false,
  canGoThrough: false,
  canTrace: true,
  results: [
    {
      kind: "name",
      target: "host",
      state: "found",
      name: "web.lan",
      addresses: ["10.0.0.5"],
    },
    {
      kind: "port",
      target: "host",
      protocol: "ssh",
      port: 22,
      through: false,
      state: "refused",
      tries: [null, null, null],
      answer: null,
    },
    { kind: "ping", target: "host", state: "reply", ms: 1.5 },
  ],
  verdict: { code: "refused", target: "host", port: 22, protocol: "ssh" },
  ...over,
});
const failure = (status: number, data?: object) =>
  Object.assign(new Error("no"), {
    isAxiosError: true,
    response: { status, data },
  });
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const open = () => {
  const onClose = vi.fn();
  return {
    onClose,
    ...render(<ConnectionCheckDialog host={host} onClose={onClose} />),
  };
};

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: "en",
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
  mocks.hosts = [host];
  mocks.electron = false;
  mocks.origin = "local";
  mocks.remoteId = 70;
  mocks.copy.mockClear();
  for (const api of [mocks.local, mocks.remote]) {
    api.post.mockReset().mockResolvedValue({ data: run() });
    api.get.mockReset();
    api.delete.mockReset().mockResolvedValue({});
  }
});
afterEach(cleanup);

describe("connection check", () => {
  it("shows each result and ends with the likely cause", async () => {
    open();
    await screen.findByText(/nothing listens on port 22 of the host/);
    expect(mocks.local.post).toHaveBeenCalledWith("/db/host/7/check", {
      part: "base",
    });
    expect(screen.getByText("web.lan is 10.0.0.5")).toBeTruthy();
    expect(screen.getByText("Answered in 1.5 ms")).toBeTruthy();
    expect(document.body.textContent).not.toContain("connectionCheck.");
  });

  it("adds results as they come in", async () => {
    mocks.local.post.mockResolvedValue({
      data: run({ state: "running", results: [], verdict: null }),
    });
    mocks.local.get.mockResolvedValue({ data: run() });
    open();
    await screen.findByText("Checking");
    await screen.findByText(/nothing listens on port 22/, undefined, {
      timeout: 3000,
    });
    expect(mocks.local.get).toHaveBeenCalledWith("/db/host/7/check", {
      params: { run: "r1" },
    });
  });

  it("stops the run on Cancel and on close", async () => {
    mocks.local.post.mockResolvedValue({
      data: run({ state: "running", results: [], verdict: null }),
    });
    const stopped = { params: { run: "r1" } };
    const view = open();
    await waitFor(() => expect(mocks.local.post).toHaveBeenCalled());
    await act(async () => {});
    press("Cancel");
    await screen.findByText("The check was stopped.");
    expect(mocks.local.delete).toHaveBeenCalledWith(
      "/db/host/7/check",
      stopped,
    );
    press("Check again");
    await waitFor(() => expect(mocks.local.post).toHaveBeenCalledTimes(2));
    await act(async () => {});
    view.unmount();
    await waitFor(() => expect(mocks.local.delete).toHaveBeenCalledTimes(2));
  });

  it("copies plain text without the user name", async () => {
    open();
    await screen.findByText(/nothing listens on port 22/);
    press("Copy result");
    await waitFor(() => expect(mocks.copy).toHaveBeenCalled());
    const text = mocks.copy.mock.calls[0][0];
    expect(text).toContain("Check connection to web");
    expect(text).toContain("SSH port 22: Refused");
    expect(text).toContain("Ping: Answered in 1.5 ms");
    expect(text).toContain("The machine is up, but nothing listens");
    expect(text).not.toContain("secretuser");
  });

  it("asks for the path only on demand", async () => {
    open();
    await screen.findByText(/nothing listens on port 22/);
    mocks.local.post.mockResolvedValue({
      data: run({
        id: "r2",
        part: "path",
        verdict: null,
        results: [
          {
            kind: "path",
            target: "host",
            state: "reached",
            hops: ["10.0.0.1", null, "10.0.0.5"],
          },
        ],
      }),
    });
    press("Show the path");
    await screen.findByText("Reached at stop 3");
    expect(screen.getByText("1. 10.0.0.1")).toBeTruthy();
    expect(screen.getByText("2. no answer")).toBeTruthy();
    expect(screen.getByText(/nothing listens on port 22/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show the path" })).toBeNull();
  });

  it("leaves the path out where it can't run or may not be seen", async () => {
    mocks.local.post.mockResolvedValue({
      data: run({ hidden: true, canTrace: false }),
    });
    open();
    await screen.findByText(/addresses are left out/);
    expect(screen.queryByRole("button", { name: "Show the path" })).toBeNull();
  });

  it("goes through the jump hosts only when pressed", async () => {
    const jump = run().results.map((result) => ({
      ...result,
      target: "jump" as const,
    }));
    mocks.local.post.mockResolvedValue({
      data: run({
        canGoThrough: true,
        results: jump,
        verdict: { code: "jumpFine", target: "jump" },
      }),
    });
    open();
    await screen.findByText(/signs in to them, not to this host/);
    expect(mocks.local.post).toHaveBeenCalledTimes(1);
    mocks.local.post.mockResolvedValue({
      data: run({ id: "r2", part: "through" }),
    });
    press("Check from the jump hosts");
    await screen.findByText(/nothing listens on port 22 of the host/);
    expect(mocks.local.post).toHaveBeenLastCalledWith("/db/host/7/check", {
      part: "through",
    });
    expect(screen.getByText("First jump host")).toBeTruthy();
  });

  it.each([
    [failure(429), /Too many checks/],
    [failure(403, { error: "Not at night" }), /Not at night/],
    [failure(500), /could not start/],
  ])("says why it did not run %#", async (error, text) => {
    mocks.local.post.mockRejectedValue(error);
    open();
    await screen.findByText(text);
  });
});

describe("on the desktop app", () => {
  beforeEach(() => (mocks.electron = true));

  it("runs here for a host that connects from this device", async () => {
    open();
    await screen.findByText(/Checked from this device/);
    await screen.findByText(/nothing listens on port 22/);
    expect(mocks.remote.post).not.toHaveBeenCalled();
  });

  it("runs on the linked server for a host that connects from there", async () => {
    mocks.origin = "remote";
    open();
    await screen.findByText(/Checked from the linked server/);
    expect(mocks.remote.post).toHaveBeenCalledWith("/host/db/host/70/check", {
      part: "base",
    });
    expect(mocks.local.post).not.toHaveBeenCalled();
  });

  it("says when that server has no such host or is too old", async () => {
    mocks.origin = "remote";
    mocks.remoteId = null;
    const view = open();
    await screen.findByText(/it is not there/);
    view.unmount();
    mocks.remoteId = 70;
    mocks.remote.post.mockRejectedValue(failure(404));
    open();
    await screen.findByText(/too old/);
  });
});

describe("Check connection button", () => {
  it("opens the dialog, which stays when the button goes", async () => {
    const button = render(<CheckButton hostId={7} />);
    render(<ConnectionCheck />);
    press("Check connection");
    button.unmount();
    await screen.findByRole("dialog");
    act(() => openConnectionCheck(null));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows only for a saved host", () => {
    const { container } = render(
      <>
        <CheckButton hostId={8} />
        <CheckButton hostId={undefined} />
      </>,
    );
    expect(container.textContent).toBe("");
  });
});
