import { vi } from "vitest";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest as manifestJson } from "../../../../backend/features/secret-sources/manifest.js";
import strings from "@/locales/en.json";

export const locales = strings.features["secret-sources"];
export const manifest = manifestJson as unknown as PluginManifest;

export function source(extra: Record<string, unknown> = {}) {
  return {
    id: "s1",
    name: "Bao",
    kind: "hashicorp-vault",
    baseUrl: "http://bao.test:8200",
    shared: false,
    owned: true,
    supported: true,
    ...extra,
  };
}

type Answers = Record<string, unknown>;

/** An API that answers by path, and throws for an Error value. */
export function apiStub(gets: Answers = {}, posts: Answers = {}) {
  const answer = (table: Answers, url: string) => {
    const path = url.split("?")[0];
    const data = table[url] ?? table[path];
    if (data instanceof Error) throw data;
    return { data: data ?? {} };
  };
  return {
    get: vi.fn(async (url: string) => answer(gets, url)),
    post: vi.fn(async (url: string, _body?: unknown) => answer(posts, url)),
    put: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  };
}

export const refusal = (data: Record<string, unknown>) =>
  Object.assign(new Error("refused"), { response: { data } });
