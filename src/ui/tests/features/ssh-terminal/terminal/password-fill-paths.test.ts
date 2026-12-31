import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
import {
  fillPasswordAtPrompt,
  maybeOfferPasswordFill,
} from "../../../../features/ssh-terminal/terminal/session/password-fill";
import { getHostPassword } from "@/app-api";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getHostPassword: vi.fn(),
}));

const lookup = vi.mocked(getHostPassword);
const flush = () => new Promise((r) => setTimeout(r, 0));

function sent(socket: { send: ReturnType<typeof vi.fn> }) {
  return socket.send.mock.calls.map((c) => JSON.parse(c[0] as string));
}

beforeEach(() => {
  lookup.mockReset().mockResolvedValue(null);
});

afterEach(() => vi.useRealTimers());

describe("maybeOfferPasswordFill", () => {
  it("stays quiet when turned off or not at a prompt", async () => {
    const { session, confirm } = fixture({ password: "pw" });
    session.env.config.passwordPromptAutoFill = false;
    maybeOfferPasswordFill(session, "Password: ");
    session.env.config.passwordPromptAutoFill = true;
    maybeOfferPasswordFill(session, "hello");
    await flush();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("types the saved login password after a confirm", async () => {
    vi.useFakeTimers();
    const { session, socket, confirm } = fixture({ password: "pw" });
    confirm.mockResolvedValue(true);
    maybeOfferPasswordFill(session, "Pass");
    maybeOfferPasswordFill(session, "word: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent(socket)).toContainEqual({ type: "input", data: "pw\n" });
    // Only once while shown.
    maybeOfferPasswordFill(session, "Password: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(confirm).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15000);
    expect(session.passwordPromptShown).toBe(false);
  });

  it("asks the server to fill when the password lives there", async () => {
    vi.useFakeTimers();
    const { session, socket, confirm } = fixture({
      id: 7,
      hasPassword: true,
    });
    confirm.mockResolvedValue(true);
    maybeOfferPasswordFill(session, "Password: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(lookup).toHaveBeenCalledWith(7, "password");
    expect(lookup).toHaveBeenCalledWith(7, "sudoPassword");
    expect(sent(socket)).toContainEqual({
      type: "fill_password",
      kind: "login",
    });
    session.fillWaiters.shift()?.(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(session.passwordPromptShown).toBe(false);
  });

  it("leaves a sudo prompt alone unless sudo fill is on", async () => {
    const { session, confirm } = fixture({ sudoPassword: "sp" });
    session.lastCommand = "sudo ls";
    session.env.config.sudoPasswordAutoFill = false;
    maybeOfferPasswordFill(session, "[sudo] password for test: ");
    await flush();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("uses the sudo password for a sudo prompt", async () => {
    vi.useFakeTimers();
    const { session, socket, confirm } = fixture({
      sudoPassword: "sp",
      password: "pw",
    });
    session.lastCommand = "sudo ls";
    session.env.config.sudoPasswordAutoFill = true;
    confirm.mockResolvedValue(true);
    maybeOfferPasswordFill(session, "[sudo] password for test: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent(socket)).toContainEqual({ type: "input", data: "sp\n" });
  });

  it("looks up the sudo password first for a sudo prompt", async () => {
    vi.useFakeTimers();
    const { session, socket, confirm } = fixture({
      id: 3,
      hasSudoPassword: true,
    });
    session.lastCommand = "sudo ls";
    session.env.config.sudoPasswordAutoFill = true;
    confirm.mockResolvedValue(true);
    lookup.mockImplementation(async (_id, field) =>
      field === "sudoPassword" ? null : "pw",
    );
    maybeOfferPasswordFill(session, "[sudo] password for test: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(lookup.mock.calls.map((c) => c[1])).toEqual([
      "sudoPassword",
      "password",
    ]);
    expect(sent(socket)).toContainEqual({ type: "input", data: "pw\n" });
  });

  it("does nothing on a cancel", async () => {
    vi.useFakeTimers();
    const { session, socket, confirm } = fixture({ password: "pw" });
    confirm.mockResolvedValue(false);
    maybeOfferPasswordFill(session, "Password: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.send).not.toHaveBeenCalled();
  });

  it("offers a su password only from a saved host for that user", async () => {
    vi.useFakeTimers();
    const { session, socket, confirm } = fixture({ ip: "10.0.0.5" });
    session.lastCommand = "su admin";
    session.env.config.suPasswordAutoFill = false;
    maybeOfferPasswordFill(session, "Password: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(confirm).not.toHaveBeenCalled();

    session.env.config.suPasswordAutoFill = true;
    session.passwordPromptBuffer = "";
    maybeOfferPasswordFill(session, "Password: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(confirm).not.toHaveBeenCalled();

    session.env.savedHosts = [
      { id: 12, ip: "10.0.0.5", username: "admin" },
    ] as never;
    confirm.mockResolvedValue(true);
    lookup.mockResolvedValue("adminpw");
    maybeOfferPasswordFill(session, "Password: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(lookup).toHaveBeenCalledWith(12, "password");
    expect(sent(socket)).toContainEqual({ type: "input", data: "adminpw\n" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(session.passwordPromptShown).toBe(false);

    lookup.mockRejectedValueOnce(Error("gone"));
    maybeOfferPasswordFill(session, "Password: ");
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.send).toHaveBeenCalledTimes(1);
  });
});

describe("fillPasswordAtPrompt", () => {
  it("needs a prompt on screen", async () => {
    const { session } = fixture({ password: "pw" });
    session.passwordInput = false;
    expect(await fillPasswordAtPrompt(session)).toBe("no-prompt");
  });

  it("types the saved password", async () => {
    const { session, socket } = fixture({ password: "pw" });
    session.passwordInput = true;
    expect(await fillPasswordAtPrompt(session)).toBe("filled");
    expect(sent(socket)).toContainEqual({ type: "input", data: "pw\n" });
    socket.readyState = 3;
    expect(await fillPasswordAtPrompt(session)).toBe("no-prompt");
  });

  it("asks the server when there is no password here", async () => {
    vi.useFakeTimers();
    const { session, socket } = fixture({ id: 5 });
    session.passwordInput = true;
    const result = fillPasswordAtPrompt(session);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent(socket)).toContainEqual({
      type: "fill_password",
      kind: "login",
    });
    session.fillWaiters.shift()?.(false);
    expect(await result).toBe("no-password");

    const late = fillPasswordAtPrompt(session);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await late).toBe("no-password");
    expect(session.fillWaiters).toHaveLength(0);

    const filled = fillPasswordAtPrompt(session);
    await vi.advanceTimersByTimeAsync(0);
    session.fillWaiters.shift()?.(true);
    expect(await filled).toBe("filled");

    socket.readyState = 3;
    expect(await fillPasswordAtPrompt(session)).toBe("no-password");
  });

  it("answers su only with the target user's saved password", async () => {
    const { session, socket } = fixture({ ip: "10.0.0.5", password: "pw" });
    session.passwordInput = true;
    session.lastCommand = "su admin";
    expect(await fillPasswordAtPrompt(session)).toBe("no-password");
    session.env.savedHosts = [
      { id: 12, ip: "10.0.0.5", username: "admin" },
    ] as never;
    lookup.mockRejectedValueOnce(Error("x"));
    expect(await fillPasswordAtPrompt(session)).toBe("no-password");
    lookup.mockResolvedValueOnce("adminpw");
    expect(await fillPasswordAtPrompt(session)).toBe("filled");
    expect(sent(socket)).toContainEqual({ type: "input", data: "adminpw\n" });
  });
});
