import { beforeEach, describe, expect, it, vi } from "vitest";

const moves = vi.hoisted(() => ({
  ldap: vi.fn(),
  opkssh: vi.fn(),
  identity: vi.fn(),
  recordings: vi.fn(),
  channels: vi.fn(),
  status: vi.fn(),
  forwarding: vi.fn(),
}));

vi.mock("../../upgrade/ldap-provider-migration.js", () => ({
  runLdapProviderMigration: moves.ldap,
}));
vi.mock("../../upgrade/opkssh-config-migration.js", () => ({
  runOpksshConfigMigration: moves.opkssh,
}));
vi.mock("../../upgrade/termix-identity-ca-migration.js", () => ({
  runTermixIdentityCaMigration: moves.identity,
}));
vi.mock("../../upgrade/session-recording-data-migration.js", () => ({
  runSessionRecordingDataMigration: moves.recordings,
}));
vi.mock("../../upgrade/notification-channel-migration.js", () => ({
  runNotificationChannelMigration: moves.channels,
}));
vi.mock("../../upgrade/host-status-settings-migration.js", () => ({
  runHostStatusSettingsMigration: moves.status,
}));
vi.mock("../../upgrade/audit-forwarding-migration.js", () => ({
  runAuditForwardingMigration: moves.forwarding,
}));

import { runPluginDataMoves } from "../../upgrade/plugin-data-moves.js";

describe("runPluginDataMoves", () => {
  beforeEach(() => vi.clearAllMocks());

  it("looks for recording files only when that feature starts", async () => {
    await runPluginDataMoves("docker");
    expect(moves.recordings).not.toHaveBeenCalled();
    await runPluginDataMoves("session-recording");
    expect(moves.recordings).toHaveBeenCalledTimes(1);
  });

  it("runs the other moves whichever feature starts", async () => {
    await runPluginDataMoves("docker");
    for (const [name, move] of Object.entries(moves)) {
      if (name !== "recordings") expect(move).toHaveBeenCalledTimes(1);
    }
  });
});
