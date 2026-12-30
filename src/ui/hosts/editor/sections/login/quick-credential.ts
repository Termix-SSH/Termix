import type { Host } from "@/types/ui-types";
import type { HostEditorForm } from "../../host-form-data";

export type SecretField = "password" | "key" | "keyPassword";

/** What was typed, else the saved one read back from the server. */
function secretOf(
  typed: string,
  marker: string,
  saved: boolean | undefined,
  read: () => Promise<unknown>,
) {
  if (typed && typed !== marker) return typed;
  return saved ? read() : null;
}

/** The new credential holding the login this host signs in with now. */
export async function quickCredentialData(
  name: string,
  method: string,
  form: HostEditorForm,
  host: Host | null,
  read: (field: SecretField) => Promise<unknown>,
): Promise<Record<string, unknown>> {
  const data: Record<string, unknown> = {
    name,
    username: form.username || null,
    folder: form.folder || null,
  };
  if (method === "password") {
    data.authType = "password";
    data.password = await secretOf(
      form.password,
      "existing_password",
      host?.hasPassword,
      () => read("password"),
    );
    return data;
  }
  data.authType = "key";
  data.key = await secretOf(form.key, "existing_key", host?.hasKey, () =>
    read("key"),
  );
  data.keyPassword = await secretOf(
    form.keyPassword,
    "existing_key_password",
    host?.hasKeyPassword,
    () => read("keyPassword"),
  );
  data.password =
    form.password && form.password !== "existing_password"
      ? form.password
      : null;
  return data;
}
