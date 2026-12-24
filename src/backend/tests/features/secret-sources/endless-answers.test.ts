import { describe, expect, it } from "vitest";
import { fetchSync } from "../../../features/secret-sources/bitwarden/vault-client.js";
import { fetchRootCertificate } from "../../../features/vault/step-ca-client.js";
import { startVaultOidc } from "../../../features/vault/vault-client.js";

const MB = 1024 * 1024;

/** An answer of 200 MB, and how much of it was read. */
function longAnswer() {
  const sent = { mb: 0 };
  const chunk = new Uint8Array(MB).fill(0x20);
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent.mb >= 200) return controller.close();
      sent.mb += 1;
      controller.enqueue(chunk);
    },
  });
  return { sent, fetch: async () => new Response(body) };
}

describe("a server someone picked that never stops sending", () => {
  it("Vault", async () => {
    const { sent, fetch } = longAnswer();
    await expect(
      startVaultOidc(
        fetch,
        { id: 1, vaultAddr: "https://vault.example", sshRole: "dev" },
        "https://termix.example/callback",
      ),
    ).rejects.toThrow(/exceeds/);
    expect(sent.mb).toBeLessThan(10);
  });

  it("step-ca", async () => {
    const { sent, fetch } = longAnswer();
    await expect(
      fetchRootCertificate({
        fetch,
        caUrl: "https://ca.example",
        fingerprint: "ab".repeat(32),
        allowedPrivateHosts: [],
      }),
    ).rejects.toThrow(/exceeds/);
    expect(sent.mb).toBeLessThan(10);
  });

  it("Bitwarden", async () => {
    const { sent, fetch } = longAnswer();
    await expect(
      fetchSync(
        fetch,
        { baseUrl: "https://vault.example", allowedPrivateHosts: [] },
        "token",
      ),
    ).rejects.toThrow(/exceeds/);
    expect(sent.mb).toBeLessThan(70);
  });
});
