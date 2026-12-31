/**
 * Live test against a real OpenBao or Vault with at least one KV secret.
 * Skipped unless these are set:
 *   TERMIX_BAO_URL    the server address
 *   TERMIX_BAO_TOKEN  a token that can read and list the secret
 *   TERMIX_BAO_PATH   where to start when the token may not list a whole mount
 */
import { describe, expect, it } from "vitest";
import {
  parseVaultReference,
  vaultProvider,
} from "../../../features/secret-sources/providers/hashicorp-vault.js";
import type { PluginFetch } from "../../../plugins/sdk/backend.js";
import type { PickItem } from "../../../features/secret-sources/providers/types.js";
import { safeOutboundFetch } from "../../../network/safe-outbound-fetch.js";

const URL_ = process.env.TERMIX_BAO_URL ?? "";

const fetch = ((url, init) =>
  safeOutboundFetch(
    url,
    { method: init?.method ?? "GET", headers: init?.headers, body: init?.body },
    [...(init?.allowPrivateHosts ?? [])],
  )) as PluginFetch;

const source = (allowedPrivateHosts: string[]) => ({
  baseUrl: URL_,
  credential: JSON.stringify({ token: process.env.TERMIX_BAO_TOKEN ?? "" }),
  allowedPrivateHosts,
});

describe.skipIf(!URL_)("OpenBao", () => {
  const open = () => source([new URL(URL_).hostname]);

  it("walks from a mount to a field and resolves its reference", async () => {
    const list = (path: string) =>
      vaultProvider.listItems(fetch, open(), { path, search: "" });
    const start = process.env.TERMIX_BAO_PATH ?? "";
    const queue: PickItem[] = await list(start);
    expect(queue.length).toBeGreaterThan(0);
    let item = queue.shift();
    while (item?.type === "folder") {
      queue.push(...(await list(item.path)));
      item = queue.shift();
    }
    const [field] = await vaultProvider.listFields!(fetch, open(), item!.path);
    const value = await vaultProvider.resolve(
      fetch,
      open(),
      parseVaultReference(field.reference)!,
    );
    expect(value.length).toBeGreaterThan(0);
  });

  it("is refused while an admin has not listed its private address", async () => {
    await expect(
      vaultProvider.resolve(
        fetch,
        source([]),
        parseVaultReference("vault://secret/x#y")!,
      ),
    ).rejects.toThrow();
  });
});
