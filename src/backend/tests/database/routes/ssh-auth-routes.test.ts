import { describe, expect, it, vi } from "vitest";

vi.mock("../../../utils/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () => (_req: unknown, _res: unknown, next: () => void) =>
          next(),
    }),
  },
}));

import { registerSshAuthProvider } from "../../../hosts/connect/auth-provider-registry.js";
import { summarizeSshAuthProviders } from "../../../database/routes/ssh-auth-routes.js";

describe("summarizeSshAuthProviders", () => {
  it("marks an alias so pickers can hide it, and qualifies its keys", () => {
    const prepare = async () => ({ status: "ready" as const });
    const off = [
      registerSshAuthProvider({
        type: "ssh-cert",
        pluginId: "vault",
        labelKey: "hosts.filterAuthSshCert",
        descriptionKey: "editor.hint",
        prepare,
      }),
      registerSshAuthProvider({
        type: "stepca",
        pluginId: "vault",
        labelKey: "hosts.filterAuthSshCert",
        aliasOf: "ssh-cert",
        prepare,
      }),
    ];
    try {
      const summaries = summarizeSshAuthProviders();
      const target = summaries.find((s) => s.type === "ssh-cert");
      const alias = summaries.find((s) => s.type === "stepca");
      expect(target).toMatchObject({
        labelKey: "vault:hosts.filterAuthSshCert",
        descriptionKey: "vault:editor.hint",
        available: true,
      });
      expect(target).not.toHaveProperty("aliasOf");
      expect(alias).toMatchObject({ aliasOf: "ssh-cert", available: true });
      expect(summaries.find((s) => s.type === "password")).not.toHaveProperty(
        "aliasOf",
      );
    } finally {
      off.forEach((dispose) => dispose());
    }
  });
});
