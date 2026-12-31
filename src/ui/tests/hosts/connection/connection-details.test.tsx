import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TabHandle } from "@/app-api";
import type { ConnectionDetails } from "@/types/connection-details";

const m = vi.hoisted(() => ({
  get: vi.fn(async (): Promise<unknown[]> => []),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/connection-details-api", () => ({
  getConnectionDetails: m.get,
}));
vi.mock("@/components/bar-menu", () => ({
  BarMenuLine: () => null,
  BarMenuLabel: ({ children }: { children: React.ReactNode }) => (
    <h4>{children}</h4>
  ),
  BarMenuFacts: ({
    facts,
  }: {
    facts: Array<{ label: string; value: React.ReactNode }>;
  }) => (
    <dl>
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  ),
}));

import { BarConnectionDetails } from "@/hosts/connection/BarConnectionDetails";
import { ConnectionDetailsCard } from "@/hosts/connection/ConnectionDetailsCard";
import { connectionRows } from "@/hosts/connection/connection-rows";
import { weakness } from "@/lib/ssh-weak";

const details: ConnectionDetails = {
  id: "one",
  hostId: 1,
  purpose: "terminal",
  since: "2026-12-22T10:00:00.000Z",
  address: "10.0.0.1",
  port: 22,
  username: "root",
  serverVersion: "SSH-2.0-OpenSSH_10.0",
  keyExchange: "curve25519-sha256",
  hostKeyAlgorithm: "ssh-ed25519",
  hostKeyFingerprint: "SHA256:abc",
  cipher: { toServer: "aes256-ctr", toClient: "aes256-ctr" },
  mac: { toServer: "hmac-sha2-256", toClient: "hmac-sha2-256" },
  compression: { toServer: "none", toClient: "none" },
  login: ["publickey", "keyboard-interactive"],
  path: [],
};

const t = (key: string, options?: Record<string, unknown>) =>
  options ? `${key} ${Object.values(options).join(" ")}` : key;
const values = (value: ConnectionDetails) =>
  Object.fromEntries(connectionRows(t, value).map((row) => [row.key, row]));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("weakness", () => {
  it.each([
    ["kex", "diffie-hellman-group14-sha1", "sha1"],
    ["kex", "diffie-hellman-group-exchange-sha1", "sha1"],
    ["kex", "diffie-hellman-group14-sha256", null],
    ["kex", "curve25519-sha256@libssh.org", null],
    ["hostKey", "ssh-rsa", "sha1"],
    ["hostKey", "ssh-dss", "dss"],
    ["hostKey", "rsa-sha2-512", null],
    ["cipher", "3des-cbc", "oldCipher"],
    ["cipher", "arcfour256", "oldCipher"],
    ["cipher", "aes128-cbc", "cbc"],
    ["cipher", "aes256-gcm@openssh.com", null],
    ["cipher", "chacha20-poly1305@openssh.com", null],
    ["mac", "hmac-md5", "md5"],
    ["mac", "hmac-sha1-etm@openssh.com", "sha1"],
    ["mac", "hmac-sha2-256-96", "smallTag"],
    ["mac", "umac-64@openssh.com", "smallTag"],
    ["mac", "hmac-sha2-512", null],
  ] as const)("%s %s", (kind, name, expected) => {
    expect(weakness(kind, name)).toBe(expected);
  });
});

describe("connectionRows", () => {
  it("says a direct connection in plain values", () => {
    const rows = values(details);
    expect(rows.server.value).toBe("OpenSSH_10.0");
    expect(rows.cipher.value).toBe("aes256-ctr");
    expect(rows.compression.value).toBe("connectionDetails.off");
    expect(rows.login.value).toBe(
      "connectionDetails.login.publickey, connectionDetails.login.keyboard",
    );
    expect(rows.path.value).toBe("connectionDetails.direct");
    expect(Object.values(rows).some((row) => row.warning)).toBe(false);
  });

  it("marks weak choices and shows both directions and every hop", () => {
    const rows = values({
      ...details,
      cipher: { toServer: "aes128-cbc", toClient: "aes256-ctr" },
      mac: { toServer: "", toClient: "" },
      compression: { toServer: "zlib", toClient: "zlib" },
      login: ["custom"],
      path: [
        { kind: "proxy", name: "", address: "::1", port: 1080, login: [] },
        {
          kind: "jump",
          name: "bastion",
          address: "10.0.0.2",
          port: 2222,
          login: ["password"],
        },
        { kind: "provided", name: "", address: "", port: null, login: [] },
        { kind: "jump", name: "", address: "", port: null, login: [] },
      ],
    });
    expect(rows.cipher.value).toBe("aes128-cbc / aes256-ctr");
    expect(rows.cipher.warning).toBe("connectionDetails.weak.cbc");
    expect(rows.mac.value).toBe("connectionDetails.macInCipher");
    expect(rows.compression.value).toBe("zlib");
    expect(rows.login.value).toBe("custom");
    expect(rows["hop-0"].value).toBe("connectionDetails.proxy [::1]:1080");
    expect(rows["hop-1"].value).toBe(
      "bastion, 10.0.0.2:2222 | connectionDetails.login.password",
    );
    expect(rows["hop-2"].value).toBe("connectionDetails.provided");
    expect(rows["hop-3"].value).toBe("hostsPage.hiddenJump");
    expect(rows.path).toBeUndefined();
  });
});

describe("the menu and the card", () => {
  const handle = (value: ConnectionDetails | null) =>
    ({ connectionDetails: async () => value }) as unknown as TabHandle;

  it("shows the front terminal's connection in the menu", async () => {
    render(
      <BarConnectionDetails
        handle={handle({ ...details, keyExchange: "kex-sha1" })}
      />,
    );
    expect(await screen.findByText("kex-sha1")).toBeTruthy();
    expect(screen.getByText("connectionDetails.weak.sha1 |")).toBeTruthy();
    expect(m.get).not.toHaveBeenCalled();
  });

  it("shows nothing in the menu without details", async () => {
    const view = render(<BarConnectionDetails handle={handle(null)} />);
    await Promise.resolve();
    expect(view.container.textContent).toBe("");
  });

  it("lists each connection once, from tabs and from the server", async () => {
    m.get.mockResolvedValueOnce([
      details,
      { ...details, id: "two", purpose: "made-up", cipher: details.cipher },
    ]);
    render(<ConnectionDetailsCard hostId={1} handles={[handle(details)]} />);
    expect(await screen.findAllByText("aes256-ctr")).toHaveLength(2);
    expect(screen.getAllByText("connectionDetails.openedBy")).toHaveLength(2);
  });

  it("says when nothing is open, also when asking fails", async () => {
    m.get.mockRejectedValueOnce(new Error("offline"));
    render(<ConnectionDetailsCard hostId={1} handles={[null]} />);
    expect(await screen.findByText("connectionDetails.none")).toBeTruthy();
  });
});
