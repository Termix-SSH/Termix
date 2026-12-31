import { describe, expect, it } from "vitest";
import { sessionLogin } from "../../../features/remote-desktop/login-choice.js";

const saved = (authType: string, password: string) => ({
  authType,
  username: "deploy",
  password,
  fields: { domain: "corp" },
});

describe("sessionLogin", () => {
  it.each(["rdp", "vnc", "ard"] as const)(
    "asks for a %s login whose credential has no password",
    (protocol) => {
      expect(
        sessionLogin(protocol, saved("credential", ""), { canAsk: true }),
      ).toEqual({ ask: { username: "deploy", domain: "corp" } });
    },
  );

  it("connects with what was typed", () => {
    expect(
      sessionLogin("vnc", saved("credential", ""), {
        canAsk: true,
        promptedUsername: "",
        promptedPassword: "typed",
      }),
    ).toMatchObject({ username: "deploy", password: "typed" });
  });

  it("does not ask a client that cannot answer", () => {
    expect(sessionLogin("rdp", saved("credential", ""), {})).toMatchObject({
      username: "deploy",
      password: "",
      domain: "corp",
    });
  });

  it("does not ask when the host has its own login or a saved password", () => {
    for (const auth of [saved("direct", ""), saved("credential", "pw")]) {
      expect(sessionLogin("rdp", auth, { canAsk: true })).toMatchObject({
        password: auth.password,
      });
    }
  });
});
