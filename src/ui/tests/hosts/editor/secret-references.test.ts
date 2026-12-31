import { describe, expect, it } from "vitest";
import {
  buildHostEditorPayload,
  createHostEditorForm,
} from "@/hosts/editor/host-form-data";
import { isSecretManagerReference } from "@/types/secret-reference";
import type { Host } from "@/types/ui-types";

const host = (extra: Partial<Host>) =>
  ({ id: "1", name: "h", ip: "h", port: 22, ...extra }) as Host;
const protocols = { enableSsh: true } as never;

describe("secret manager references in the host editor", () => {
  it("shows a saved reference and sends it back unchanged", () => {
    const form = createHostEditorForm(
      host({
        authType: "key",
        hasKey: true,
        hasKeyPassword: true,
        hasSudoPassword: true,
        secretRefs: {
          key: "op://v/i/key",
          keyPassword: "bws://id",
          sudoPassword: "vault://secret/a#sudo",
        },
      }),
    );
    expect(form.key).toBe("op://v/i/key");
    expect(form.keyPassword).toBe("bws://id");
    expect(buildHostEditorPayload(form, protocols)).toMatchObject({
      authType: "key",
      key: "op://v/i/key",
      keyPassword: "bws://id",
      sudoPassword: "vault://secret/a#sudo",
    });
  });

  it("leaves a credential's references with the credential", () => {
    const form = createHostEditorForm(
      host({
        authType: "credential",
        hasPassword: true,
        secretRefs: { password: "op://v/i/f" },
      }),
    );
    expect(form.password).toBe("existing_password");
  });

  it("knows a reference from a password", () => {
    expect(isSecretManagerReference("infisical://p/prod/NAME")).toBe(true);
    expect(isSecretManagerReference("https://not-a-secret")).toBe(false);
    expect(isSecretManagerReference(undefined)).toBe(false);
  });
});
