import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SecondFactorUIProps } from "@/app-api";

const api = vi.hoisted(() => ({
  listStepUpFactors: vi.fn(async () => [{ id: "totp" }]),
  challengeStepUp: vi.fn(async () => null),
  verifyStepUp: vi.fn(async () => {}),
}));
const remote = vi.hoisted(() => ({ api: null as unknown }));
vi.mock("@/api/auth-methods-api", () => api);
vi.mock("@/lib/remote-server-api", () => ({
  getConnectedRemoteApi: async () => remote.api,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { ConnectVerifyPrompt } = await import("@/auth/StepUpPrompt");
const { asksForFactor } = await import("@/auth/step-up");
const { registerSecondFactor } = await import("@/plugin-host/auth-registry");

function Totp({ verify }: SecondFactorUIProps) {
  return <button onClick={() => void verify({ code: "1" })}>send code</button>;
}
let dispose: () => void;

beforeEach(() => {
  vi.clearAllMocks();
  remote.api = null;
  dispose = registerSecondFactor({
    id: "totp",
    titleKey: "totp.title",
    component: Totp,
  }) as unknown as () => void;
});
afterEach(() => {
  cleanup();
  dispose();
});

describe("asksForFactor", () => {
  it("knows only core's own connect check", () => {
    expect(
      asksForFactor({ requestTab: "connect-verify", requestKind: "verify" }),
    ).toBe(true);
    expect(
      asksForFactor({ requestTab: "other-plugin", requestKind: "verify" }),
    ).toBe(false);
    expect(asksForFactor({ requestTab: "connect-verify" })).toBe(false);
    expect(asksForFactor({})).toBe(false);
  });
});

describe("ConnectVerifyPrompt", () => {
  it("lets every waiting session go on after one factor", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const cancel = vi.fn();
    render(
      <>
        <ConnectVerifyPrompt onVerified={first} onCancel={cancel} />
        <ConnectVerifyPrompt onVerified={second} onCancel={cancel} />
      </>,
    );
    expect(screen.getAllByText("auth.stepUp.connect")).toHaveLength(2);
    fireEvent.click((await screen.findAllByText("send code"))[0]);
    await waitFor(() => expect(first).toHaveBeenCalledOnce());
    expect(second).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("proves it to the linked server on a linked desktop", async () => {
    remote.api = { linked: true };
    const verified = vi.fn();
    render(<ConnectVerifyPrompt onVerified={verified} onCancel={vi.fn()} />);
    fireEvent.click(await screen.findByText("send code"));
    await waitFor(() => expect(verified).toHaveBeenCalledOnce());
    expect(api.listStepUpFactors).toHaveBeenCalledWith(remote.api);
    expect(api.verifyStepUp).toHaveBeenCalledWith(
      "totp",
      { code: "1" },
      remote.api,
    );
  });

  it("only gives up the session it was cancelled in", async () => {
    const verified = vi.fn();
    const cancel = vi.fn();
    render(<ConnectVerifyPrompt onVerified={verified} onCancel={cancel} />);
    fireEvent.click(await screen.findByText("common.cancel"));
    expect(cancel).toHaveBeenCalledOnce();
    expect(verified).not.toHaveBeenCalled();
  });
});
