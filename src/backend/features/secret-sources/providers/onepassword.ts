import {
  listConnectFields,
  listConnectItems,
  parseSecretReference,
  resolveConnectReference,
  testConnectSource,
  type ConnectSource,
  type SecretReference,
} from "../onepassword-connect.js";
import type { ProviderSource, SecretProvider } from "./types.js";

const connect = (source: ProviderSource): ConnectSource => ({
  baseUrl: source.baseUrl,
  token: source.credential,
  allowedPrivateHosts: source.allowedPrivateHosts,
});

/** 1Password Connect. op://<vault>/<item>[/<section>]/<field> */
export const onePasswordProvider: SecretProvider<SecretReference> = {
  kind: "onepassword-connect",
  scheme: "op",
  needsCredential: true,
  parseReference: parseSecretReference,
  resolve: (fetch, source, ref) =>
    resolveConnectReference(fetch, connect(source), ref),
  listItems: (fetch, source, query) =>
    listConnectItems(fetch, connect(source), query),
  listFields: (fetch, source, item) =>
    listConnectFields(fetch, connect(source), item),
  async test(fetch, source) {
    const vaults = await testConnectSource(fetch, connect(source));
    return `${vaults} vault${vaults === 1 ? "" : "s"} visible`;
  },
};
