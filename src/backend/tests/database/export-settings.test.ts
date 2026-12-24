import { describe, expect, it } from "vitest";
import {
  isImportableSetting,
  selectExportableSettings,
} from "../../database/export-settings.js";

const rows = [
  { key: "allow_registration", value: "true" },
  { key: "audit_log_forward_token", value: "secret" },
  { key: "reset_code_alice", value: "123456" },
  { key: "temp_reset_token_alice", value: "abc" },
  { key: "user_dek_v3_u1", value: "{}" },
];

describe("selectExportableSettings", () => {
  it("gives a non-admin export no global settings", () => {
    expect(selectExportableSettings(rows, false)).toEqual([]);
  });

  it("never takes settings that belong to one server", () => {
    for (const key of [
      "plugin_signers",
      "plugins_developer_mode",
      "admin_host_bypass",
      "allow_password_login",
      "termix_last_version",
    ]) {
      expect(isImportableSetting(key)).toBe(false);
    }
    expect(isImportableSetting("password_min_length")).toBe(true);
  });

  it("keeps instance config for admins but drops secrets", () => {
    expect(selectExportableSettings(rows, true).map((r) => r.key)).toEqual([
      "allow_registration",
    ]);
  });
});
