import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  mobile: false,
  confirm: vi.fn(async (_ask: { description?: string }) => true),
  stepUp: vi.fn(async () => true),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  api: {
    getLoginChangePlan: vi.fn(),
    getLoginChanges: vi.fn(),
    getLoginChange: vi.fn(),
    lookAtLoginHost: vi.fn(),
    startLoginChange: vi.fn(),
    continueLoginChange: vi.fn(),
    stopLoginChange: vi.fn(),
    finishLoginChange: vi.fn(),
  },
}));

vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("react-i18next", () => {
  const t = (key: string, opts?: Record<string, unknown>) => {
    if (opts?.defaultValue === "") return key.includes("unknown") ? "" : key;
    return opts ? `${key} ${JSON.stringify(opts)}` : key;
  };
  return { useTranslation: () => ({ t }) };
});
vi.mock("@/api/login-change-api", () => m.api);
vi.mock("@/api/client", () => ({
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      readonly status?: number,
      readonly code?: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("@/auth/step-up", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requestStepUp: m.stepUp,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.mobile }));
vi.mock("@/jobs", () => ({ useAppJobs: () => [] }));

import { ApiError } from "@/api/client";
import type {
  LoginChange,
  LoginChangeHost,
  LoginChangePlan,
  PlanHost,
} from "@/api/login-change-api";
import { LoginChangePage } from "@/credential/change/LoginChangePage";

const host = (id: number, patch: Partial<PlanHost> = {}): PlanHost => ({
  id,
  name: `host-${id}`,
  address: `10.0.0.${id}:22`,
  username: "root",
  block: null,
  with: [],
  turn: 0,
  ...patch,
});
const plan = (patch: Partial<LoginChangePlan> = {}): LoginChangePlan => ({
  credentialId: 5,
  name: "Fleet",
  kind: "password",
  block: null,
  changeId: null,
  hosts: [host(1), host(2)],
  others: 0,
  ...patch,
});
const change = (
  hosts: [LoginChangeHost["state"], string?][],
  patch: Partial<LoginChange> = {},
): LoginChange => ({
  id: "c1",
  credentialId: 5,
  name: "Fleet",
  kind: "password",
  status: "ended",
  phase: "swapped",
  startedAt: "2026-12-23T00:00:00.000Z",
  endedAt: null,
  newCredentialId: null,
  oldCredentialId: null,
  hosts: hosts.map(([state, reason], index) => ({
    hostId: index + 1,
    name: `host-${index + 1}`,
    state,
    reason: reason ?? null,
  })),
  ...patch,
});
const refuse = (code: string, status = 403) => new ApiError("no", status, code);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const onBack = vi.fn();
const setup = (first = plan()) => {
  m.api.getLoginChangePlan.mockResolvedValue(first);
  return render(<LoginChangePage credentialId={5} onBack={onBack} />);
};
const typePassword = (value: string) =>
  fireEvent.change(screen.getByLabelText("loginChange.password"), {
    target: { value },
  });
const checkHosts = async () => {
  fireEvent.click(
    await screen.findByRole("button", { name: /^loginChange\.check / }),
  );
  return screen.findByRole("button", { name: /^loginChange\.change / });
};

beforeEach(() => {
  m.mobile = false;
  onBack.mockClear();
  for (const mock of Object.values(m.api)) mock.mockReset();
  for (const mock of Object.values(m.toast)) mock.mockClear();
  m.confirm.mockReset().mockResolvedValue(true);
  m.stepUp.mockReset().mockResolvedValue(true);
  m.api.getLoginChanges.mockResolvedValue([]);
  m.api.lookAtLoginHost.mockResolvedValue({ reason: null, warnings: [] });
  m.api.getLoginChange.mockResolvedValue(change([["done"], ["done"]]));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("picking hosts and the new login", () => {
  it("looks at every host before it can change anything", async () => {
    setup();
    const now = change([["waiting"], ["waiting"]], { status: "running" });
    m.api.startLoginChange.mockResolvedValue(now);
    m.api.getLoginChange.mockResolvedValue(now);
    const go = await checkHosts();
    expect(m.api.lookAtLoginHost.mock.calls).toEqual([
      [5, 1, "password"],
      [5, 2, "password"],
    ]);
    expect((go as HTMLButtonElement).disabled).toBe(true);
    typePassword("a new one");
    fireEvent.click(button(/^loginChange\.change /));
    await waitFor(() =>
      expect(m.api.startLoginChange).toHaveBeenCalledWith(5, {
        kind: "password",
        password: "a new one",
        hostIds: [1, 2],
        firstHostId: 1,
      }),
    );
    expect(await screen.findByText("loginChange.running")).toBeTruthy();
  });

  it("leaves out hosts it may not change, and ones with a problem", async () => {
    setup(plan({ hosts: [host(1), host(2), host(3, { block: "locked" })] }));
    m.api.lookAtLoginHost.mockImplementation(async (_id, hostId) =>
      hostId === 2
        ? { reason: "old-refused", warnings: [] }
        : { reason: null, warnings: ["lockout"] },
    );
    m.api.startLoginChange.mockResolvedValue(change([["done"]]));
    await checkHosts();
    expect(m.api.lookAtLoginHost).toHaveBeenCalledTimes(2);
    expect(screen.getByText("loginChange.reason.locked")).toBeTruthy();
    expect(screen.getByText("loginChange.reason.old-refused")).toBeTruthy();
    expect(screen.getByText("loginChange.warning.lockout")).toBeTruthy();
    typePassword("x");
    fireEvent.click(button(/^loginChange\.change /));
    await waitFor(() =>
      expect(m.api.startLoginChange.mock.calls[0][1].hostIds).toEqual([1]),
    );
  });

  it("looks again at a host picked after its problem was fixed", async () => {
    m.api.lookAtLoginHost.mockResolvedValueOnce({
      reason: "old-new-key",
      warnings: [],
    });
    setup(plan({ hosts: [host(1)] }));
    await checkHosts();
    const [, row] = screen.getAllByRole("checkbox");
    fireEvent.click(row);
    fireEvent.click(
      await screen.findByRole("button", { name: /^loginChange\.check / }),
    );
    await waitFor(() => expect(m.api.lookAtLoginHost).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("loginChange.ready")).toBeTruthy();
  });

  it("asks for the person's own password and says when it is wrong", async () => {
    setup();
    m.api.startLoginChange
      .mockRejectedValueOnce(refuse("PASSWORD_REQUIRED"))
      .mockRejectedValueOnce(refuse("WRONG_PASSWORD"))
      .mockResolvedValueOnce(change([["done"], ["done"]]));
    await checkHosts();
    typePassword("x");
    fireEvent.click(button(/^loginChange\.change /));
    const own = await screen.findByLabelText("loginChange.yourPassword");
    fireEvent.change(own, { target: { value: "mine" } });
    fireEvent.click(button(/^loginChange\.change /));
    expect(
      await screen.findByText("loginChange.error.WRONG_PASSWORD"),
    ).toBeTruthy();
    fireEvent.click(button(/^loginChange\.change /));
    await waitFor(() =>
      expect(m.api.startLoginChange).toHaveBeenCalledTimes(3),
    );
    expect(m.api.startLoginChange.mock.calls[2][1].currentPassword).toBe(
      "mine",
    );
  });

  it("asks for the second factor and shows other refusals", async () => {
    setup();
    m.api.startLoginChange
      .mockRejectedValueOnce(refuse("STEP_UP_REQUIRED"))
      .mockRejectedValueOnce(refuse("CHANGE_SAME_LOGIN", 409));
    await checkHosts();
    typePassword("x");
    fireEvent.click(button(/^loginChange\.change /));
    expect(
      await screen.findByText("loginChange.error.CHANGE_SAME_LOGIN"),
    ).toBeTruthy();
    expect(m.stepUp).toHaveBeenCalledTimes(1);
  });

  it("makes a key or takes a pasted one, and looks again for a new kind", async () => {
    setup();
    await checkHosts();
    m.api.getLoginChangePlan.mockResolvedValue(plan());
    m.api.startLoginChange.mockResolvedValue(change([["done"], ["done"]]));
    fireEvent.click(screen.getByRole("radio", { name: "loginChange.key" }));
    await waitFor(() =>
      expect(m.api.getLoginChangePlan).toHaveBeenLastCalledWith(5, "key"),
    );
    await checkHosts();
    expect(m.api.lookAtLoginHost).toHaveBeenLastCalledWith(5, 2, "key");
    fireEvent.click(
      screen.getByRole("radio", { name: "loginChange.pasteKey" }),
    );
    fireEvent.change(screen.getByLabelText("loginChange.privateKey"), {
      target: { value: "a key" },
    });
    fireEvent.click(button(/^loginChange\.change /));
    await waitFor(() =>
      expect(m.api.startLoginChange.mock.calls[0][1]).toMatchObject({
        kind: "key",
        privateKey: "a key",
      }),
    );
  });

  it("keeps the kind on screen when the hosts for the other did not load", async () => {
    setup();
    await checkHosts();
    m.api.getLoginChangePlan.mockRejectedValueOnce(refuse("NOPE", 500));
    const key = screen.getByRole("radio", { name: "loginChange.key" });
    fireEvent.click(key);
    await waitFor(() => expect(key.getAttribute("aria-checked")).toBe("false"));
    expect(screen.getByLabelText("loginChange.password")).toBeTruthy();
    expect(m.api.getLoginChangePlan).toHaveBeenLastCalledWith(5, "key");
  });

  it("keeps entries for one account together on a phone", async () => {
    m.mobile = true;
    setup(plan({ hosts: [host(1, { with: [2] }), host(2, { with: [1] })] }));
    fireEvent.click(await screen.findByLabelText("host-1"));
    expect(screen.getByLabelText("host-2").getAttribute("data-state")).toBe(
      "unchecked",
    );
  });

  it("says why a credential can't be changed at all", async () => {
    setup(plan({ block: "secret-manager" }));
    expect(
      await screen.findByText("loginChange.credential.secret-manager"),
    ).toBeTruthy();
  });

  it("goes back when the hosts can't be loaded", async () => {
    m.api.getLoginChangePlan.mockRejectedValue(new Error("off"));
    render(<LoginChangePage credentialId={5} onBack={onBack} />);
    await waitFor(() => expect(onBack).toHaveBeenCalled());
  });

  it("opens the change that runs, or the last one when asked", async () => {
    setup(plan({ changeId: "c1" }));
    expect(await screen.findByText(/^loginChange\.result/)).toBeTruthy();
    cleanup();
    m.api.getLoginChanges.mockResolvedValue([change([["done"]])]);
    setup();
    fireEvent.click(
      await screen.findByRole("button", { name: "loginChange.last" }),
    );
    expect(await screen.findByText(/^loginChange\.result/)).toBeTruthy();
  });
});

describe("a change that runs or ran", () => {
  const open = (now: LoginChange) => {
    m.api.getLoginChange.mockResolvedValue(now);
    return render(<LoginChangePage changeId="c1" onBack={onBack} />);
  };

  it.each([false, true])("says what each host has, phone %s", async (phone) => {
    m.mobile = phone;
    open(change([["done"], ["kept", "policy"]], { oldCredentialId: 9 }));
    expect(await screen.findByText("loginChange.reason.policy")).toBeTruthy();
    expect(screen.getByText(/^loginChange\.state\.kept/)).toBeTruthy();
    expect(screen.getByText(/^loginChange\.oldName/)).toBeTruthy();
    expect(button("loginChange.rest")).toBeTruthy();
  });

  it("stops after the hosts it is on", async () => {
    open(change([["changing"], ["waiting"]], { status: "running" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "loginChange.stop" }),
    );
    expect(await screen.findByText("loginChange.stopping")).toBeTruthy();
    expect(m.api.stopLoginChange).toHaveBeenCalledWith("c1");
  });

  it("keeps asking after a restart until every host is settled", async () => {
    vi.useFakeTimers();
    open(change([["unsure", "interrupted"]], { status: "interrupted" }));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(m.api.getLoginChange).toHaveBeenCalledTimes(1);
    m.api.getLoginChange.mockResolvedValue(change([["done"]]));
    await act(() => vi.advanceTimersByTimeAsync(3100));
    expect(m.api.getLoginChange).toHaveBeenCalledTimes(2);
    expect(screen.getByText("loginChange.state.done")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(m.api.getLoginChange).toHaveBeenCalledTimes(2);
  });

  it("goes on with the rest once the person proved who they are", async () => {
    open(change([["done"], ["kept", "timeout"]]));
    m.api.continueLoginChange
      .mockRejectedValueOnce(refuse("PASSWORD_REQUIRED"))
      .mockResolvedValueOnce(
        change([["done"], ["waiting"]], { status: "running" }),
      );
    const rest = await screen.findByRole("button", {
      name: "loginChange.rest",
    });
    fireEvent.click(rest);
    fireEvent.change(await screen.findByLabelText("loginChange.yourPassword"), {
      target: { value: "mine" },
    });
    fireEvent.click(button("loginChange.rest"));
    expect(await screen.findByText("loginChange.running")).toBeTruthy();
    expect(m.api.continueLoginChange).toHaveBeenLastCalledWith("c1", {
      currentPassword: "mine",
    });
  });

  it("finishes, and only forces it when a host is not sure", async () => {
    open(change([["done"]]));
    const finish = { name: "loginChange.finish" };
    fireEvent.click(await screen.findByRole("button", finish));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(m.api.finishLoginChange).toHaveBeenLastCalledWith("c1", false);
    cleanup();
    open(change([["unsure", "neither"]]));
    fireEvent.click(await screen.findByRole("button", finish));
    await waitFor(() =>
      expect(m.api.finishLoginChange).toHaveBeenLastCalledWith("c1", true),
    );
    expect(m.confirm.mock.calls[1][0].description).toContain("host-1");
  });

  it("does not finish when the person says no, and shows a refusal", async () => {
    open(change([["done"]]));
    m.confirm.mockResolvedValueOnce(false);
    const finish = { name: "loginChange.finish" };
    fireEvent.click(await screen.findByRole("button", finish));
    await waitFor(() => expect(m.confirm).toHaveBeenCalled());
    expect(m.api.finishLoginChange).not.toHaveBeenCalled();
    m.api.finishLoginChange.mockRejectedValue(refuse("CHANGE_RUNNING", 409));
    await waitFor(() =>
      expect((button("loginChange.finish") as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(button("loginChange.finish"));
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith(
        "loginChange.error.CHANGE_RUNNING",
      ),
    );
    expect(onBack).not.toHaveBeenCalled();
  });

  it("goes back when the change is finished already", async () => {
    m.api.getLoginChange.mockRejectedValue(refuse("NOT_FOUND", 404));
    render(<LoginChangePage changeId="c1" onBack={onBack} />);
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(m.toast.info).toHaveBeenCalledWith("loginChange.gone");
  });
});
