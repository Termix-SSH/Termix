import { describe, expect, it } from "vitest";
import {
  asksForPassword,
  credentialFormErrors,
  credentialPayload,
  credentialToForm,
  emptyCredentialForm,
  NO_SECRETS,
} from "@/credential/credential-form-data";
import type { Credential } from "@/types/ui-types";

const saved = {
  id: 3,
  name: "deploy",
  username: "root",
  folder: "prod",
  description: "main key",
  tags: ["a"],
  type: "key",
  publicKey: "ssh-ed25519 AAAA x",
  certPublicKey: "",
} as unknown as Credential;

describe("credentialToForm", () => {
  it("starts empty for a new credential", () => {
    expect(credentialToForm(null)).toEqual(emptyCredentialForm());
  });

  it("loads the plain fields and never a secret", () => {
    const form = credentialToForm(saved);
    expect(form).toMatchObject({
      name: "deploy",
      username: "root",
      folder: "prod",
      description: "main key",
      tags: ["a"],
      publicKey: "ssh-ed25519 AAAA x",
      password: "",
      key: "",
      passphrase: "",
    });
  });
});

describe("reminder and certificate", () => {
  it("round trips a reminder in days or as a date", () => {
    const days = credentialToForm({ ...saved, secretReminder: "90" });
    expect(days.reminder).toBe("90");
    expect(credentialPayload(days, NO_SECRETS, false).secretReminder).toBe(
      "90",
    );

    const date = credentialToForm({ ...saved, secretReminder: "2027-05-01" });
    expect(date).toMatchObject({
      reminder: "date",
      reminderDate: "2027-05-01",
    });
    expect(credentialPayload(date, NO_SECRETS, false).secretReminder).toBe(
      "2027-05-01",
    );
  });

  it("keeps the certificate when a key credential is edited", () => {
    const form = credentialToForm({ ...saved, certPublicKey: "cert line" });
    const body = credentialPayload(
      form,
      { ...NO_SECRETS, hasKey: true },
      false,
    );
    expect(body.certPublicKey).toBe("cert line");
  });
});

describe("credentialFormErrors", () => {
  it("needs a name and a user name, password or key", () => {
    expect(credentialFormErrors(emptyCredentialForm(), NO_SECRETS)).toEqual({
      name: "hosts.credentialNameRequired",
      secret: "hosts.credentialAuthRequired",
    });
  });

  it("takes a user name alone and asks for the password later", () => {
    const form = { ...emptyCredentialForm(), name: "x", username: "deploy" };

    expect(credentialFormErrors(form, NO_SECRETS)).toEqual({});
    expect(asksForPassword(form, NO_SECRETS)).toBe(true);
    expect(credentialPayload(form, NO_SECRETS, false)).toMatchObject({
      authType: "password",
      username: "deploy",
    });
    expect(asksForPassword({ ...form, password: "pw" }, NO_SECRETS)).toBe(
      false,
    );
    expect(asksForPassword({ ...form, key: "a key" }, NO_SECRETS)).toBe(false);
    expect(asksForPassword(form, { ...NO_SECRETS, hasKey: true })).toBe(false);
    expect(asksForPassword(form, { ...NO_SECRETS, hasPassword: true })).toBe(
      false,
    );
  });

  it("counts a stored secret as there", () => {
    const form = { ...emptyCredentialForm(), name: "x" };
    expect(credentialFormErrors(form, { ...NO_SECRETS, hasKey: true })).toEqual(
      {},
    );
    expect(
      credentialFormErrors(form, { ...NO_SECRETS, hasPassword: true }),
    ).toEqual({});
  });

  it("treats a cleared stored password as gone", () => {
    const form = {
      ...emptyCredentialForm(),
      name: "x",
      password: "",
      passwordChanged: true,
    };
    expect(
      credentialFormErrors(form, { ...NO_SECRETS, hasPassword: true }).secret,
    ).toBe("hosts.credentialAuthRequired");
  });
});

describe("credentialPayload", () => {
  it("sends every field for a new password credential", () => {
    const form = {
      ...emptyCredentialForm(),
      name: " web ",
      username: " admin ",
      password: "pw",
      localOnly: true,
    };
    expect(credentialPayload(form, NO_SECRETS, true)).toEqual({
      name: "web",
      username: "admin",
      folder: null,
      description: null,
      tags: [],
      authType: "password",
      publicKey: null,
      certPublicKey: null,
      secretReminder: null,
      password: "pw",
      key: null,
      keyPassword: null,
      localOnly: true,
    });
  });

  it("leaves stored secrets out when they were not touched", () => {
    const form = credentialToForm(saved);
    const body = credentialPayload(
      form,
      { hasPassword: true, hasKey: true, hasKeyPassword: true },
      false,
    );
    expect(body.authType).toBe("key");
    expect(body.publicKey).toBe("ssh-ed25519 AAAA x");
    expect(body).not.toHaveProperty("password");
    expect(body).not.toHaveProperty("key");
    expect(body).not.toHaveProperty("keyPassword");
    expect(body).not.toHaveProperty("localOnly");
  });

  it("sends a new key with its passphrase", () => {
    const form = {
      ...credentialToForm(saved),
      key: " -----BEGIN KEY----- ",
      passphrase: "pp",
    };
    const body = credentialPayload(form, NO_SECRETS, false);
    expect(body.key).toBe("-----BEGIN KEY-----");
    expect(body.keyPassword).toBe("pp");
  });

  it("clears the key when a key credential becomes a password one", () => {
    const form = {
      ...credentialToForm(saved),
      password: "pw",
      passwordChanged: true,
    };
    const body = credentialPayload(form, NO_SECRETS, false);
    expect(body).toMatchObject({
      authType: "password",
      key: null,
      password: "pw",
      publicKey: null,
    });
  });
});
