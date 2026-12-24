import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
const toast = vi.hoisted(() => ({
  info: vi.fn(),
  dismiss: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { fixture } from "./session-fixture";
import { SessionPrompts } from "../../../../features/ssh-terminal/terminal/view/SessionPrompts";
import type { AgentSignRequest } from "../../../../../types/ssh-terminal/agent-prompts";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const text = (key: string) => `terminal.agentPrompt.${key}`;

function open() {
  const f = fixture();
  render(
    <SessionPrompts
      session={f.session}
      backgroundColor="black"
      inBroadcast={false}
    />,
  );
  const send = vi.spyOn(f.session, "send").mockReturnValue(true);
  const ask = (id: string, more: Partial<AgentSignRequest> = {}) =>
    act(() =>
      f.message("agent_sign_request", {
        data: {
          id,
          seconds: 60,
          keyName: "me@laptop",
          fingerprint: "SHA256:abc",
          purpose: { kind: "login", username: "root", hostKey: "SHA256:def" },
          ...more,
        },
      }),
    );
  return { f, ask, send };
}

describe("a server asks to use the forwarded key", () => {
  it("shows the key and what it is for, one question at a time", () => {
    const { ask, send } = open();
    ask("1");
    ask("2", { keyName: null, purpose: { kind: "data", namespace: "git" } });
    expect(
      screen.getByRole("alertdialog", { name: text("title") }),
    ).toBeTruthy();
    expect(screen.getByText("me@laptop")).toBeTruthy();
    expect(screen.getByText("SHA256:abc")).toBeTruthy();
    expect(screen.getByText(text("login"))).toBeTruthy();
    expect(screen.getByText(text("hostKey"))).toBeTruthy();

    fireEvent.click(screen.getByText(text("once")));
    expect(send).toHaveBeenLastCalledWith({
      type: "agent_sign_answer",
      data: { id: "1", answer: "once" },
    });
    expect(screen.queryByText("me@laptop")).toBeNull();
    expect(screen.getByText(text("data"))).toBeTruthy();
    fireEvent.click(screen.getByText(text("session")));
    expect(send).toHaveBeenLastCalledWith({
      type: "agent_sign_answer",
      data: { id: "2", answer: "session" },
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("refuses, says when it can't tell the purpose, and never takes the focus", () => {
    const { ask, send } = open();
    const before = document.activeElement;
    ask("1", { purpose: { kind: "unknown" } });
    expect(document.activeElement).toBe(before);
    expect(screen.getByText(text("unknown"))).toBeTruthy();
    fireEvent.click(screen.getByText(text("refuse")));
    expect(send).toHaveBeenLastCalledWith({
      type: "agent_sign_answer",
      data: { id: "1", answer: "refuse" },
    });
  });

  it("gives the focus back to the terminal once answered", async () => {
    const { f, ask } = open();
    const focus = vi.fn();
    f.session.term = { focus } as never;
    ask("1");
    expect(focus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(text("once")));
    await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce());
  });

  it("goes away when the server is done with it", () => {
    const { f, ask } = open();
    ask("1");
    act(() => f.message("agent_sign_done", { data: { id: "1" } }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("says so when the terminal is not in view", () => {
    const { f, ask } = open();
    f.session.props = { ...f.session.props, isVisible: false };
    ask("1");
    expect(toast.info).toHaveBeenCalledOnce();
    act(() => f.message("agent_sign_done", { data: { id: "1" } }));
    expect(toast.dismiss).toHaveBeenCalledWith("1");
  });
});
