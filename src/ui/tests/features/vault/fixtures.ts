import { vi } from "vitest";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest as manifestJson } from "../../../../backend/features/vault/manifest.js";
import strings from "@/locales/en.json";

export const locales = strings.features.vault;
export const manifest = manifestJson as unknown as PluginManifest;

export function profile(extra: Record<string, unknown> = {}) {
  return {
    id: 1,
    name: "Prod",
    provider: "openbao",
    vaultAddr: "https://bao.test:8200",
    vaultNamespace: null,
    oidcMount: "oidc",
    oidcRole: null,
    sshMount: "ssh-client-signer",
    sshRole: "admins",
    validPrincipals: null,
    keyType: "ssh-ed25519",
    fingerprint: null,
    provisioner: null,
    requireUsernamePrincipal: true,
    shared: false,
    owned: true,
    ...extra,
  };
}

export function apiStub(profiles: unknown[] = [profile()]) {
  return {
    get: vi.fn(async () => ({ data: profiles })),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  };
}
