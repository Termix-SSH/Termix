import { generateKeyPairSync } from "node:crypto";
import { createRequire } from "node:module";
import { sep } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const parserLoaded = () =>
  Object.keys(require.cache).some((file) =>
    file.includes(`${sep}node_modules${sep}sshpk${sep}`),
  );

describe("SSH key parser loading", () => {
  it("loads sshpk on the first key that needs it, not at import", async () => {
    const { preparePrivateKeyForSSH2 } =
      await import("../../utils/ssh-key-utils.js");
    expect(parserLoaded()).toBe(false);

    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const prepared = preparePrivateKeyForSSH2(pem).toString();

    expect(prepared).toContain("BEGIN OPENSSH PRIVATE KEY");
    expect(parserLoaded()).toBe(true);
  });
});
